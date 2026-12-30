// Silero VAD off the main thread (src/silero.ts). Self-hosted: the WASM (a hashed asset) and model (/vad/) come from this origin,
// and only the 16 kHz frames the voice input already captures come in; probabilities go back. Nothing leaves the device.
import { asset } from './assets';
import * as ort from 'onnxruntime-web/wasm';
// emitted by Vite as a content-hashed asset on this origin (no CDN); the JS glue is bundled into this worker
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { SileroModel } from './silero';
import { capSharedMemory } from './wasm-memory';

export type SileroIn = { type: 'init'; base: string } | { type: 'pcm'; pcm: ArrayBuffer } | { type: 'reset' };
export type SileroOut =
  | { type: 'ready'; loadMs: number; backend: string }
  | { type: 'error'; message: string }
  | { type: 'prob'; prob: number; end: number; ms: number };

const post = (m: SileroOut) => (self as unknown as { postMessage(m: SileroOut): void }).postMessage(m);
let model: SileroModel | null = null;
let chain: Promise<unknown> = Promise.resolve(); // windows are scored in order

self.onmessage = (e: MessageEvent<SileroIn>) => {
  const m = e.data;
  if (m.type === 'init') void init(m.base);
  else if (m.type === 'reset') chain = chain.then(() => model?.reset());
  else if (m.type === 'pcm') {
    const pcm = new Int16Array(m.pcm);
    chain = chain.then(async () => {
      if (!model) return;
      for (const r of await model.feed(pcm)) post({ type: 'prob', prob: r.prob, end: r.end, ms: model.lastMs });
    }).catch((err) => post({ type: 'error', message: String(err) }));
  }
};

async function init(base: string) {
  const t0 = performance.now();
  try {
    // single-threaded WASM SIMD: no SharedArrayBuffer (the site isn't cross-origin isolated), no proxy worker
    ort.env.wasm.numThreads = 1;
    capSharedMemory();
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, location.href).href };
    const res = await fetch(asset(`${base}silero_vad_v5.onnx`));
    if (!res.ok) throw new Error(`model ${res.status}`);
    model = await SileroModel.create(ort, new Uint8Array(await res.arrayBuffer()));
    // warm up (the first run compiles kernels), then start clean
    await model.window(new Float32Array(512));
    model.reset();
    post({ type: 'ready', loadMs: Math.round(performance.now() - t0), backend: 'wasm-simd-1t' });
  } catch (err) {
    post({ type: 'error', message: String(err) });
  }
}
