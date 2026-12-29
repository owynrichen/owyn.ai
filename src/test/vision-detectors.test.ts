import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDetectors } from '../vision/detectors';
import { FakeCanvas } from './fake-canvas';

const m = vi.hoisted(() => ({
  options: [] as unknown[],
  detections: [] as unknown[],
  masks: [] as unknown[],
  closed: 0,
  tensors: [] as unknown[][],
}));
vi.mock('@mediapipe/tasks-vision', () => ({
  FaceDetector: { createFromOptions: async (_w: unknown, o: unknown) => (m.options.push(o), { detect: () => ({ detections: m.detections }), close: () => m.closed++ }) },
  ImageSegmenter: { createFromOptions: async (_w: unknown, o: unknown) => (m.options.push(o), { segment: () => ({ confidenceMasks: m.masks, close: () => m.closed++ }), close: () => m.closed++ }) },
}));
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.wasm?url', () => ({ default: '/assets/ort.wasm' }));
vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: {} },
  Tensor: class {
    constructor(...a: unknown[]) {
      m.tensors.push(a);
    }
  },
  InferenceSession: {
    create: async () => ({
      run: async () => Object.fromEntries([8, 16, 32].flatMap((s) => [['cls', 1], ['obj', 1], ['bbox', 4], ['kps', 10]].map(([k, d]) => [`${k}_${s}`, { data: new Float32Array((64 / s) * (32 / s) * (d as number)) }]))),
      release: () => m.closed++,
    }),
  },
}));

const fetched = vi.fn(async (_u: unknown) => new Response(new Blob(['x'])));
beforeEach(() => {
  Object.assign(m, { options: [], detections: [], masks: [], closed: 0, tensors: [] });
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal('location', { href: 'https://owyn.example/' });
});
const canvas = () => new FakeCanvas(64, 20) as unknown as OffscreenCanvas;

describe('loadDetectors', () => {
  it('loads all three from this site, on the CPU, and maps what they return', async () => {
    const d = await loadDetectors('/', { blaze: 0.4, yunet: 0.6, faint: 0.1 });
    expect(m.options).toEqual([
      expect.objectContaining({ minDetectionConfidence: 0.4, baseOptions: { modelAssetPath: '/camera/blaze_face_short_range.tflite', delegate: 'CPU' } }),
      expect.objectContaining({ minDetectionConfidence: 0.1 }),
      expect.objectContaining({ outputConfidenceMasks: true, baseOptions: { modelAssetPath: '/vision/selfie_segmenter.tflite', delegate: 'CPU' } }),
    ]);
    expect(fetched).toHaveBeenCalledWith('/vision/face_detection_yunet_2026may.onnx');
    m.detections = [{ boundingBox: { originX: 1, originY: 2, width: 3, height: 4 }, categories: [{ score: 0.7 }] }, { boundingBox: { originX: 1, originY: 2, width: 3, height: 4 }, categories: [] }, { categories: [] }];
    expect(d.blaze(canvas())).toEqual([{ x: 1, y: 2, w: 3, h: 4, score: 0.7 }, { x: 1, y: 2, w: 3, h: 4, score: 1 }]);
    expect(await d.yunet(canvas())).toEqual([]);
    expect(await d.faint(canvas())).toEqual({ blaze: d.blaze(canvas()), yunet: [] });
    expect(m.tensors[0]![2]).toEqual([1, 3, 32, 64]);
    const data = new Float32Array([0, 1]);
    m.masks = [{ width: 2, height: 1, getAsFloat32Array: () => data }];
    expect(d.people(canvas())).toEqual({ data, w: 2, h: 1 });
    d.close();
    expect(m.closed).toBe(5);
  });

  it('is an error, not an empty room, when a model is missing or gives no outline', async () => {
    const d = await loadDetectors('/', { blaze: 0.4, yunet: 0.6, faint: 0.1 });
    expect(() => d.people(canvas())).toThrow('no mask');
    fetched.mockResolvedValueOnce(new Response('', { status: 404 }));
    await expect(loadDetectors('/', { blaze: 0.4, yunet: 0.6, faint: 0.1 })).rejects.toThrow('yunet 404');
  });
});
