// Fetches the coach's voice model (Kokoro-82M v1.0, int8, Apache-2.0) into
// public/voice for the published web app; the Android app downloads it from
// there the first time the voice is turned on. Too big to commit.
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'voice', 'kokoro-v1.0.int8.onnx');
const URL = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx';
const SIZE = 92361271;

mkdirSync(dirname(out), { recursive: true });
if (existsSync(out) && statSync(out).size === SIZE) {
  console.log('[voice] model already here');
} else {
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`voice model: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(out));
  if (statSync(out).size !== SIZE) throw new Error('voice model: wrong size');
  console.log('[voice] model downloaded');
}
