// The coach's voice in the app. The Kokoro model and Michael's voice are
// downloaded once (kept in the phone's cache after that) and run in a worker
// thread, so the screen never freezes. The worker gets one sentence at a time:
// what's being said now first, then what's coming up, then lines prepared in
// the background. Every sentence made is saved, so it's never made twice.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createStore, get, set } from 'idb-keyval';
import { isAndroidApp } from '../platform';
import { sentences, SAMPLE_RATE } from './text';

const MODEL = 'kokoro-v1.0.int8.onnx';
const VOICE = 'am_michael.bin';
/** Where the model lives: next to the web app; the Android app fetches it from the web app's address. */
const BASE = isAndroidApp ? 'https://thacklab.github.io/NinjaCoach/voice/' : new URL('voice/', document.baseURI).href;
const CACHE = 'ninjacoach-voice';
const SPEED = 1.05;
/** Saved speech, by sentence (the version in the key makes old audio go when the voice changes). */
const clips = createStore('ninjacoach-voice-audio', 'clips');
const key = (s: string) => `michael1|${s}`;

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
        if (on) void startVoice().catch(() => undefined);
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
  if (!res.ok || !res.body) throw new Error(`couldn't download it (${res.status})`);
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
    await cache?.put(url, new Response(buf.slice()));
  } catch {
    // No room to keep it: it will download again next time.
  }
  return buf.buffer;
}

// ---------------------------------------------------------------- the worker and its queue

let worker: Worker | null = null;
let ready: Promise<void> | null = null;

interface Job {
  text: string;
  priority: number;
  resolve: (a: Float32Array) => void;
  reject: (e: Error) => void;
}
const queue: Job[] = [];
const pending = new Map<string, Promise<Float32Array>>();
let busy: { id: number; job: Job } | null = null;
let nextId = 1;

function pump() {
  if (busy || !worker || !queue.length) return;
  queue.sort((a, b) => a.priority - b.priority);
  const job = queue.shift()!;
  busy = { id: nextId++, job };
  worker.postMessage({ type: 'speak', id: busy.id, text: job.text, speed: SPEED });
}

/** Downloads (once) and loads the voice. */
export function startVoice(): Promise<void> {
  ready ??= (async () => {
    const st = useVoice.setState;
    try {
      st({ status: 'downloading', progress: 0, error: '' });
      const [model, voice] = await Promise.all([fetchCached(BASE + MODEL, (p) => st({ progress: p })), fetchCached(BASE + VOICE)]);
      st({ status: 'loading' });
      worker = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' });
      await new Promise<void>((resolve, reject) => {
        // Loading takes a while on a phone, but not forever.
        const slow = setTimeout(() => reject(new Error('it took too long to load')), 180000);
        worker!.onerror = (e) => {
          e.preventDefault();
          clearTimeout(slow);
          if (useVoice.getState().status === 'ready') voiceDied();
          else reject(new Error('the phone ran out of room for it'));
        };
        worker!.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'ready') {
            clearTimeout(slow);
            resolve();
          } else if (m.type === 'error' && m.id === undefined) {
            clearTimeout(slow);
            reject(new Error(m.error));
          } else if ((m.type === 'audio' || m.type === 'error') && busy && m.id === busy.id) {
            const { job } = busy;
            busy = null;
            if (m.type === 'audio') job.resolve(m.audio as Float32Array);
            else job.reject(new Error(m.error));
            pump();
          }
        };
        worker!.postMessage({ type: 'init', model, voice, wasmPaths: new URL('ort/', document.baseURI).href }, [model, voice]);
      });
      st({ status: 'ready' });
    } catch (e) {
      ready = null;
      worker?.terminate();
      worker = null;
      st({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  })();
  return ready;
}

/** The worker crashed: whatever was waiting for speech gets an error (so the words show instead); a tap starts it again. */
function voiceDied() {
  const gone = new Error('the voice stopped');
  busy?.job.reject(gone);
  busy = null;
  for (const j of queue.splice(0)) j.reject(gone);
  worker?.terminate();
  worker = null;
  ready = null;
  useVoice.setState({ status: 'error', error: 'it stopped' });
}

export const voiceReady = () => useVoice.getState().status === 'ready';

const toPcm = (a: Float32Array) => Int16Array.from(a, (x) => Math.max(-1, Math.min(1, x)) * 32767).buffer;
const fromPcm = (b: ArrayBuffer) => Float32Array.from(new Int16Array(b), (x) => x / 32767);

/**
 * Speech for one sentence: saved audio if there is some, otherwise made by
 * the worker (0 = being said now, 1 = coming up, 2 = background) and saved.
 */
function clip(sentence: string, priority: number): Promise<Float32Array> {
  const p = pending.get(sentence);
  if (p) {
    // Already on its way: if it's needed sooner now, move it up the queue.
    const q = queue.find((j) => j.text === sentence);
    if (q && priority < q.priority) q.priority = priority;
    return p;
  }
  const made = (async () => {
    try {
      const saved = await get<ArrayBuffer>(key(sentence), clips);
      if (saved) return fromPcm(saved);
    } catch {
      // Not saved: make it.
    }
    await startVoice();
    const audio = await new Promise<Float32Array>((resolve, reject) => {
      queue.push({ text: sentence, priority, resolve, reject });
      pump();
    });
    try {
      await set(key(sentence), toPcm(audio), clips);
    } catch {
      // Storage full: fine, it's only a cache.
    }
    return audio;
  })();
  pending.set(sentence, made);
  void made.finally(() => pending.delete(sentence)).catch(() => undefined);
  return made;
}

/** Starts making these lines now (for what's coming up next). */
export function prefetch(lines: string[], priority = 1) {
  if (!voiceReady()) return;
  for (const l of lines) for (const s of sentences(l)) void clip(s, priority).catch(() => undefined);
}

let preparing = Promise.resolve();
/** Makes and saves the audio for these lines in the background. */
export function prepareLines(lines: string[]): Promise<void> {
  preparing = preparing.then(async () => {
    if (!voiceReady()) return;
    for (const line of lines)
      for (const s of sentences(line)) {
        try {
          await clip(s, 2);
        } catch {
          return;
        }
      }
  });
  return preparing;
}

// ---------------------------------------------------------------- playing it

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
    const stop = () => {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    };
    src.onended = () => {
      signal?.removeEventListener('abort', stop);
      if (playing === src) playing = null;
      resolve();
    };
    signal?.addEventListener('abort', stop);
    src.start();
  });
}

/** Says a coach line; resolves when it has been said (or stopped). */
export async function say(text: string, signal?: AbortSignal): Promise<void> {
  const parts = sentences(text);
  const audio = parts.map((s) => clip(s, 0));
  for (const a of audio) {
    if (signal?.aborted) return;
    // If a sentence is slow to make, don't hold everything up: the caller shows the words instead.
    let late: ReturnType<typeof setTimeout> | undefined;
    const samples = await Promise.race([
      a,
      new Promise<never>((_, reject) => (late = setTimeout(() => reject(new Error('too slow')), 30000))),
    ]).finally(() => clearTimeout(late));
    if (signal?.aborted) return;
    await play(samples, signal);
  }
}

export function stopSpeaking() {
  try {
    playing?.stop();
  } catch {
    /* nothing playing */
  }
}
