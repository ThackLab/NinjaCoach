// Speaks a coach line with the Kokoro voice under Node (onnxruntime-web's wasm
// build, single thread, as on a phone) and writes it to a WAV file.
// Run with VOICE_DIR=<folder with kokoro-v1.0.int8.onnx and am_michael.bin>.
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { Kokoro, SAMPLE_RATE, sentences, toPhonemes } from '../lib/voice/kokoro';

function wav(samples: Float32Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => b.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767, 44 + i * 2));
  return b;
}

it.skipIf(!process.env.VOICE_DIR)('the coach speaks', { timeout: 300_000 }, async () => {
  const dir = process.env.VOICE_DIR!;
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  const k = new Kokoro({
    ort,
    model: readFileSync(`${dir}/kokoro-v1.0.int8.onnx`).buffer as ArrayBuffer,
    voice: readFileSync(`${dir}/am_michael.bin`).buffer as ArrayBuffer,
  });
  const line =
    'Knight f3 is a blunder. It lets them fork your king and rook. Instead, bishop takes f7, check, wins a pawn and keeps your attack going.';
  console.log('phonemes:', await toPhonemes(sentences(line)[0]));
  const t0 = Date.now();
  await k.ready();
  console.log('model ready in', Date.now() - t0, 'ms');
  const parts: Float32Array[] = [];
  for (const s of sentences(line)) {
    const t = Date.now();
    const a = await k.speak(s);
    console.log(`"${s}" -> ${(a.length / SAMPLE_RATE).toFixed(1)}s of speech in ${((Date.now() - t) / 1000).toFixed(1)}s`);
    parts.push(a);
  }
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  writeFileSync(`${dir}/node-michael.wav`, wav(all, SAMPLE_RATE));
});
