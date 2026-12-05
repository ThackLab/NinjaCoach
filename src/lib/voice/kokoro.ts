// The coach's voice: Kokoro-82M (Apache-2.0), a small neural text-to-speech
// model, run on the phone with onnxruntime-web, speaking as "Michael".
// Text becomes speech sounds with espeak-ng (the phonemizer package), then
// token ids from Kokoro's vocabulary; the model turns those, with the voice's
// style vector, into 24 kHz audio. The text handling follows kokoro-js.
import { phonemize as espeak } from 'phonemizer';
import { VOCAB } from './vocab';

import { SAMPLE_RATE } from './text';

export { SAMPLE_RATE };
const STYLE_DIM = 256;
const MAX_TOKENS = 510;

/** What the engine needs from the outside: the model and voice bytes, and an onnx runtime. */
export interface KokoroDeps {
  model: ArrayBuffer;
  voice: ArrayBuffer;
  ort: typeof import('onnxruntime-web');
}

function normalise(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[^\S \n]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/(?<=\d)-(?=\d)/g, ' to ')
    .trim();
}

const PUNCT = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g;

/** Text to Kokoro's speech sounds (American English). */
export async function toPhonemes(text: string): Promise<string> {
  const t = normalise(text);
  const parts: { punct: boolean; text: string }[] = [];
  let last = 0;
  for (const m of t.matchAll(PUNCT)) {
    if (last < m.index!) parts.push({ punct: false, text: t.slice(last, m.index) });
    if (m[0].length) parts.push({ punct: true, text: m[0] });
    last = m.index! + m[0].length;
  }
  if (last < t.length) parts.push({ punct: false, text: t.slice(last) });
  const spoken = (await Promise.all(parts.map(async (p) => (p.punct ? p.text : (await espeak(p.text, 'en-us')).join(' '))))).join('');
  return spoken
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z')
    .replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di')
    .trim();
}

export function toTokens(phonemes: string): number[] {
  const ids: number[] = [];
  for (const ch of phonemes) {
    const id = VOCAB[ch];
    if (id !== undefined) ids.push(id);
  }
  return ids.slice(0, MAX_TOKENS - 2);
}

export class Kokoro {
  private session: import('onnxruntime-web').InferenceSession | null = null;
  private voice: Float32Array;
  private names: { tokens: string; style: string; speed: string; out: string } | null = null;
  constructor(private deps: KokoroDeps) {
    this.voice = new Float32Array(deps.voice);
  }

  async ready() {
    if (this.session) return;
    this.session = await this.deps.ort.InferenceSession.create(new Uint8Array(this.deps.model), { executionProviders: ['wasm'] });
    // The model's inputs are called tokens or input_ids depending on how it was exported.
    const ins = this.session.inputNames;
    this.names = {
      tokens: ins.find((n) => n === 'tokens' || n === 'input_ids') ?? ins[0],
      style: ins.find((n) => n === 'style') ?? ins[1],
      speed: ins.find((n) => n === 'speed') ?? ins[2],
      out: this.session.outputNames[0],
    };
  }

  /** Speech for one sentence (or a few), as 24 kHz samples. */
  async speak(text: string, speed = 1): Promise<Float32Array> {
    await this.ready();
    const ids = toTokens(await toPhonemes(text));
    if (!ids.length) return new Float32Array(0);
    const { Tensor } = this.deps.ort;
    const at = STYLE_DIM * Math.min(ids.length, 509);
    const style = this.voice.slice(at, at + STYLE_DIM);
    const feeds = {
      [this.names!.tokens]: new Tensor('int64', BigInt64Array.from([0, ...ids, 0].map(BigInt)), [1, ids.length + 2]),
      [this.names!.style]: new Tensor('float32', style, [1, STYLE_DIM]),
      [this.names!.speed]: new Tensor('float32', Float32Array.from([speed]), [1]),
    };
    const out = await this.session!.run(feeds);
    return out[this.names!.out].data as Float32Array;
  }
}

export { sentences } from './text';
