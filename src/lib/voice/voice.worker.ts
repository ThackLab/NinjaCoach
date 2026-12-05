// The coach's voice engine, in its own thread so making speech never freezes
// the screen. It does one job at a time, in the order the app sends them.
import { Kokoro } from './kokoro';

let engine: Kokoro | null = null;

type In = { type: 'init'; model: ArrayBuffer; voice: ArrayBuffer; wasmPaths: string } | { type: 'speak'; id: number; text: string; speed: number };

self.onmessage = async (e: MessageEvent<In>) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.wasmPaths = msg.wasmPaths;
      ort.env.wasm.numThreads = 1;
      engine = new Kokoro({ ort: ort as unknown as typeof import('onnxruntime-web'), model: msg.model, voice: msg.voice });
      await engine.ready();
      self.postMessage({ type: 'ready' });
    } else if (msg.type === 'speak') {
      if (!engine) throw new Error('voice not loaded');
      const audio = await engine.speak(msg.text, msg.speed);
      self.postMessage({ type: 'audio', id: msg.id, audio }, { transfer: [audio.buffer] });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: (msg as { id?: number }).id, error: err instanceof Error ? err.message : String(err) });
  }
};
