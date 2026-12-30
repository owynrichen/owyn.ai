// The real onnxruntime and YuNet where, as on an iPhone, no more than 1 GB of address space can be set aside.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { capSharedMemory, ORT_MAX_MB } from './wasm-memory';

const Real = WebAssembly.Memory;
const made: Array<{ memory: WebAssembly.Memory; maximum: number }> = [];
beforeEach(() => {
  made.length = 0;
  WebAssembly.Memory = class extends Real {
    constructor(d: WebAssembly.MemoryDescriptor) {
      const maximum = d.shared ? (d.maximum ?? 0) : 0;
      if (made.reduce((n, m) => n + m.maximum, maximum) > 16384) throw new RangeError('Out of memory');
      super(d);
      if (maximum) made.push({ memory: this, maximum });
    }
  };
});
afterEach(() => void (WebAssembly.Memory = Real));

const dist = createRequire(import.meta.url).resolve('onnxruntime-web/wasm').replace(/[^/]+$/, '');
let copies = 0;
/** On a copy of onnxruntime of its own, as every worker has. */
async function yunet() {
  const ort = (await import(/* @vite-ignore */ `${pathToFileURL(`${dist}ort.wasm.bundle.min.mjs`).href}?${++copies}`)) as typeof import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = readFileSync(`${dist}ort-wasm-simd-threaded.wasm`) as unknown as ArrayBuffer;
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync('public/vision/face_detection_yunet_2026may.onnx')), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return (side: number) => session.run({ input: new ort.Tensor('float32', new Float32Array(3 * side * side), [1, 3, side, side]) });
}

it('without the limit, onnxruntime fails as it did on the iPhone', async () => {
  await expect(yunet()).rejects.toThrow('no available backend found. ERR: [wasm] RangeError: Out of memory');
});

it('with it, four instances fit, and the largest picture is well within one', { timeout: 60_000 }, async () => {
  capSharedMemory();
  const run = await yunet();
  for (let i = 0; i < 3; i++) await yunet();
  expect(made.map((m) => m.maximum)).toEqual(new Array(4).fill(ORT_MAX_MB * 16));
  expect((await run(1280)).cls_8!.data).toHaveLength(160 * 160);
  expect(made[0]!.memory.buffer.byteLength).toBeLessThan((ORT_MAX_MB / 2) * 2 ** 20);
});

it('leaves unshared and smaller memory as asked', () => {
  capSharedMemory(64);
  expect(new WebAssembly.Memory({ initial: 1, maximum: 65536 })).toBeInstanceOf(Real);
  new WebAssembly.Memory({ initial: 1, maximum: 100, shared: true });
  expect(made.map((m) => m.maximum)).toEqual([100]);
});
