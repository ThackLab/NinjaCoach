// The coach's voice in the app: downloads the Kokoro model and Michael's
// voice once (kept in the phone's cache after that), speaks coach lines
// sentence by sentence (making the next while the last plays), and prepares
// lines ahead of time, saving the audio, so a walkthrough can talk at once.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createStore, get, set } from 'idb-keyval';
import { isAndroidApp } from '../platform';
import type { Kokoro } from './kokoro';
import { sentences, SAMPLE_RATE } from './text';

const MODEL = 'kokoro-v1.0.int8.onnx';
const VOICE = 'am_michael.bin';
/** Where the model lives: next to the web app; the Android app fetches it from the web app's address. */
const BASE = isAndroidApp ? 'https://thacklab.github.io/NinjaCoach/voice/' : new URL('voice/', document.baseURI).href;
const CACHE = 'ninjacoach-voice';
const clips = createStore('ninjacoach-voice-audio', 'clips');

type Status = 'off' | 'downloading' | 'loading' | 'ready' | 'error';

interface VoiceState {
  /** You want the coach to talk (and the model downloaded). */
  enabled: boolean;
  status: Status;
  /** Download progress, 0..1. */
  progress: number;
  error: string;
  setEnabled: (on: boolean) => void;
}

export const useVoice = create<VoiceState>()(
  persist(
    (setState) => ({
      enabled: false,
      status: 'off',
      progress: 0,
      error: '',
      setEnabled: (on) => {
        setState({ enabled: on });
        if (on) void startVoice();
      },
    }),
    { name: 'ninjacoach.voice', partialize: (s) => ({ enabled: s.enabled }) },
  ),
);

/** Fetches a file, from the cache when it's there, reporting progress for big ones. */
async function fetchCached(url: string, onProgress?: (p: number) => void): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(url);
    if (hit) return await hit.arrayBuffer();
  } catch {
    cache = null;
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Couldn't download the voice (${res.status})`);
  const total = +(res.headers.get('content-length') ?? 0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress?.(got / total);
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  try {
    await cache?.put(url, new Response(buf));
  } catch {
    // No room to keep it: it will download again next time.
  }
  return buf.buffer;
}

let engine: Promise<Kokoro> | null = null;

/** Downloads (once) and loads the voice. */
export function startVoice(): Promise<Kokoro> {
  engine ??= (async () => {
    const st = useVoice.setState;
    try {
      st({ status: 'downloading', progress: 0, error: '' });
      const [model, voice] = await Promise.all([fetchCached(BASE + MODEL, (p) => st({ progress: p })), fetchCached(BASE + VOICE)]);
      st({ status: 'loading' });
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.wasmPaths = new URL('ort/', document.baseURI).href;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      const { Kokoro } = await import('./kokoro');
      const k = new Kokoro({ ort: ort as unknown as typeof import('onnxruntime-web'), model, voice });
      await k.ready();
      st({ status: 'ready' });
      return k;
    } catch (e) {
      engine = null;
      st({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  })();
  return engine;
}

export const voiceReady = () => useVoice.getState().status === 'ready';

/** Speech for one sentence: saved audio if it was prepared, otherwise made now (and saved). */
async function clip(sentence: string): Promise<Float32Array> {
  try {
    const saved = await get<ArrayBuffer>(sentence, clips);
    if (saved) {
      const pcm = new Int16Array(saved);
      return Float32Array.from(pcm, (x) => x / 32767);
    }
  } catch {
    // No saved audio: make it.
  }
  const k = await startVoice();
  const audio = await k.speak(sentence, 1.05);
  try {
    await set(sentence, Int16Array.from(audio, (x) => Math.max(-1, Math.min(1, x)) * 32767).buffer, clips);
  } catch {
    // Storage full: fine, it's only a cache.
  }
  return audio;
}

let ctx: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;

/** Call from a tap, so the phone lets the app play sound. */
export function unlockAudio() {
  ctx ??= new AudioContext();
  void ctx.resume();
}

function play(samples: Float32Array, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!samples.length || signal?.aborted) return resolve();
    ctx ??= new AudioContext();
    const buf = ctx.createBuffer(1, samples.length, SAMPLE_RATE);
    buf.copyToChannel(Float32Array.from(samples), 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    playing = src;
    const done = () => {
      signal?.removeEventListener('abort', stop);
      if (playing === src) playing = null;
      resolve();
    };
    const stop = () => {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    };
    src.onended = done;
    signal?.addEventListener('abort', stop);
    src.start();
  });
}

/** Says a coach line; resolves when it has been said (or stopped). */
export async function say(text: string, signal?: AbortSignal): Promise<void> {
  const parts = sentences(text);
  let next = parts.length ? clip(parts[0]) : null;
  for (let i = 0; i < parts.length; i++) {
    if (signal?.aborted) return;
    const audio = await next!;
    next = i + 1 < parts.length ? clip(parts[i + 1]) : null;
    await play(audio, signal);
  }
}

export function stopSpeaking() {
  try {
    playing?.stop();
  } catch {
    /* nothing playing */
  }
}

let preparing = Promise.resolve();
/** Makes and saves the audio for these lines in the background, one at a time. */
export function prepareLines(lines: string[]): Promise<void> {
  preparing = preparing.then(async () => {
    if (!voiceReady()) return;
    for (const line of lines)
      for (const s of sentences(line)) {
        try {
          if (!(await get(s, clips))) await clip(s);
        } catch {
          return;
        }
      }
  });
  return preparing;
}
