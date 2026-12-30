// The three detectors that find what to cover: BlazeFace (faces), YuNet (faces) and a person segmenter (outlines).
// Self-hosted, on the CPU. Loading throws if any of them can't load: there is no partial set.
import { asset } from '../assets';
import { capSharedMemory } from '../wasm-memory';
import { FaceDetector, ImageSegmenter } from '@mediapipe/tasks-vision';
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { Found } from './boxes';
import { yunetFaces, yunetInput, type YunetFace } from './yunet';

/** How sure the segmenter is that each cell is a person, 0..1, row by row. */
export type Mask = { data: Float32Array; w: number; h: number };

export interface Detectors {
  blaze(c: OffscreenCanvas): Found[];
  yunet(c: OffscreenCanvas): Promise<YunetFace[]>;
  /** both with far lower scores, for a place where a face can't be ruled out */
  faint(c: OffscreenCanvas): Promise<{ blaze: Found[]; yunet: Found[] }>;
  people(c: OffscreenCanvas): Mask;
  close(): void;
}

export type Scores = { blaze: number; yunet: number; faint: number };

export async function loadDetectors(base: string, scores: Scores): Promise<Detectors> {
  const wasm = { wasmLoaderPath: asset(`${base}camera/wasm/vision_wasm_internal.js`), wasmBinaryPath: asset(`${base}camera/wasm/vision_wasm_internal.wasm`) };
  // single-threaded: no SharedArrayBuffer (the site isn't cross-origin isolated)
  ort.env.wasm.numThreads = 1;
  capSharedMemory();
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, location.href).href };
  const model = fetch(asset(`${base}vision/face_detection_yunet_2026may.onnx`)).then((r) => {
    if (!r.ok) throw new Error(`yunet ${r.status}`);
    return r.arrayBuffer();
  });
  model.catch(() => {}); // reported where it is awaited, below
  // one after the other: MediaPipe's loader hands its module over through a global
  const blazeFace = (minDetectionConfidence: number) =>
    FaceDetector.createFromOptions(wasm, {
      baseOptions: { modelAssetPath: asset(`${base}camera/blaze_face_short_range.tflite`), delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence,
    });
  const face = await blazeFace(scores.blaze);
  // one of its own: the lowest score also changes how the model merges the boxes it reports
  const faint = await blazeFace(scores.faint);
  const person = await ImageSegmenter.createFromOptions(wasm, {
    baseOptions: { modelAssetPath: asset(`${base}vision/selfie_segmenter.tflite`), delegate: 'CPU' },
    runningMode: 'IMAGE',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
  const yunet = await ort.InferenceSession.create(new Uint8Array(await model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });

  const detect = (by: FaceDetector, c: OffscreenCanvas): Found[] =>
    by.detect(c as unknown as HTMLCanvasElement).detections.flatMap((d) => {
      const b = d.boundingBox;
      return b ? [{ x: b.originX, y: b.originY, w: b.width, h: b.height, score: d.categories[0]?.score ?? 1 }] : [];
    });
  const run = async (c: OffscreenCanvas, least: number) => {
    const { data, W, H } = yunetInput(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    return yunetFaces(await yunet.run({ input: new ort.Tensor('float32', data, [1, 3, H, W]) }), W, least);
  };

  return {
    blaze: (c) => detect(face, c),
    yunet: (c) => run(c, scores.yunet),
    faint: async (c) => ({ blaze: detect(faint, c), yunet: await run(c, scores.faint) }),
    people(c) {
      const r = person.segment(c as unknown as HTMLCanvasElement);
      const m = r.confidenceMasks?.at(-1);
      if (!m) throw new Error('people: no mask');
      const mask = { data: m.getAsFloat32Array().slice(), w: m.width, h: m.height };
      r.close();
      return mask;
    },
    close() {
      face.close();
      faint.close();
      person.close();
      void yunet.release();
    },
  };
}
