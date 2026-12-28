// Face detection off the main thread: MediaPipe BlazeFace (short range) on downscaled frames sent as ImageBitmaps.
// Everything runs here, in the browser. The WASM and model are self-hosted (/camera/), and this worker refuses any
// request that isn't same-origin, so nothing (frames, detections, usage stats) can leave the device from here.
// With several people in view the main thread asks for mouth movement on some frames (`mouths`): the Face Landmarker
// (loaded on first use, up to 3 faces) runs on the same frame and only a centre and a mouth-openness number per face
// come back (speaker.ts). In mirror mode (`mirror`, mirror.ts) the same pass also gives each face's expression
// (blendshapes) and head angles, for the page to copy. No landmarks, nothing that identifies anyone, nothing kept.
import { asset } from '../assets';
import { FaceDetector, FaceLandmarker } from '@mediapipe/tasks-vision';
import { mouthOpenness } from './speaker';
import { headAngles } from './head-angles';
import type { FaceReading } from './mirror';
import { guardNetwork } from './worker-net';

export type Mouth = { cx: number; cy: number; open: number };
export type WorkerIn = { type: 'init'; base: string } | { type: 'frame'; bitmap: ImageBitmap; ts: number; mouths?: boolean; mirror?: boolean };
export type Expression = FaceReading & { cx: number; cy: number };
export type WorkerOut =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'faces'; ts: number; ms: number; faces: Array<{ x: number; y: number; w: number; h: number; score: number }>; mouths?: Mouth[]; expressions?: Expression[]; lmMs?: number };

const scope = self as unknown as { postMessage: (m: WorkerOut) => void; onmessage: ((e: MessageEvent<WorkerIn>) => void) | null };
guardNetwork('camera worker');

let detector: FaceDetector | null = null;
let base = '';
let landmarker: FaceLandmarker | null = null;
let landmarkerLoading: Promise<void> | null = null;
let landmarkerFailed = false;

/** the landmarker was asked for blendshapes and head matrices too */
let expressive = false;
/** faces it looks for: more than are there costs a search on every frame */
let faceCount = 3;
const EXPRESSIVE = { outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true };

function loadLandmarker(mirror: boolean, numFaces: number) {
  expressive ||= mirror;
  faceCount = numFaces;
  landmarkerLoading ??= FaceLandmarker.createFromOptions(
    { wasmLoaderPath: asset(`${base}wasm/vision_wasm_internal.js`), wasmBinaryPath: asset(`${base}wasm/vision_wasm_internal.wasm`) },
    { baseOptions: { modelAssetPath: asset(`${base}face_landmarker.task`), delegate: 'CPU' }, runningMode: 'VIDEO', numFaces, minFaceDetectionConfidence: 0.5, ...(expressive ? EXPRESSIVE : {}) },
  ).then(
    (l) => void (landmarker = l),
    (err) => {
      landmarkerFailed = true;
      scope.postMessage({ type: 'error', message: `landmarker: ${String((err as Error)?.message ?? err)}` });
    },
  );
}

scope.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    base = m.base;
    try {
      detector = await FaceDetector.createFromOptions(
        { wasmLoaderPath: asset(`${m.base}wasm/vision_wasm_internal.js`), wasmBinaryPath: asset(`${m.base}wasm/vision_wasm_internal.wasm`) },
        {
          baseOptions: { modelAssetPath: asset(`${m.base}blaze_face_short_range.tflite`), delegate: 'CPU' },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.6,
        },
      );
      scope.postMessage({ type: 'ready' });
    } catch (err) {
      scope.postMessage({ type: 'error', message: String((err as Error)?.message ?? err) });
    }
    return;
  }
  if (m.type === 'frame') {
    const { bitmap } = m;
    try {
      if (!detector) return;
      const t0 = performance.now();
      const res = detector.detectForVideo(bitmap, m.ts);
      const W = bitmap.width;
      const H = bitmap.height;
      const faces = res.detections
        .filter((d) => d.boundingBox)
        .map((d) => {
          const b = d.boundingBox!;
          // keypoints (normalised): right eye, left eye, nose tip, ...; the nose's offset from the eyes' midpoint, in
          // eye distances, is a rough head yaw (0 = facing the camera) for attract mode's "facing the screen" check
          const [re, le, nose] = d.keypoints ?? [];
          const eyeDist = re && le ? Math.abs(le.x - re.x) : 0;
          const yaw = re && le && nose && eyeDist > 1e-3 ? Math.max(-1, Math.min(1, (nose.x - (re.x + le.x) / 2) / eyeDist)) : undefined;
          return { x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H, score: d.categories[0]?.score ?? 0, ...(yaw === undefined ? {} : { yaw }) };
        });
      const ms = performance.now() - t0;
      let mouths: Mouth[] | undefined;
      let lmMs: number | undefined;
      let expressions: Expression[] | undefined;
      const wantMouths = !!m.mouths && faces.length > 1;
      const wantMirror = !!m.mirror && faces.length > 0;
      if ((wantMouths || wantMirror) && !landmarkerFailed) {
        const numFaces = faces.length > 1 ? 3 : 1;
        if (!landmarker) loadLandmarker(wantMirror, numFaces);
        else {
          if ((wantMirror && !expressive) || numFaces !== faceCount) {
            expressive ||= wantMirror;
            faceCount = numFaces;
            await landmarker.setOptions({ numFaces, ...(expressive ? EXPRESSIVE : {}) });
          }
          const t1 = performance.now();
          const r = landmarker.detectForVideo(bitmap, m.ts);
          const boxes = r.faceLandmarks.map((pts) => {
            let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
            for (const p of pts) {
              x0 = Math.min(x0, p.x);
              x1 = Math.max(x1, p.x);
              y0 = Math.min(y0, p.y);
              y1 = Math.max(y1, p.y);
            }
            return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, open: mouthOpenness(pts, W / H) };
          });
          if (wantMouths) mouths = boxes;
          if (wantMirror)
            expressions = boxes.flatMap(({ cx, cy }, i) => {
              const shapes = r.faceBlendshapes?.[i]?.categories;
              const matrix = r.facialTransformationMatrixes?.[i]?.data;
              return shapes && matrix ? [{ cx, cy, blendshapes: Object.fromEntries(shapes.map((c) => [c.categoryName, c.score])), ...headAngles(matrix) }] : [];
            });
          lmMs = performance.now() - t1;
        }
      }
      scope.postMessage({ type: 'faces', ts: m.ts, ms, faces, ...(mouths ? { mouths } : {}), ...(expressions ? { expressions } : {}), ...(lmMs === undefined ? {} : { lmMs }) });
    } catch (err) {
      scope.postMessage({ type: 'error', message: String((err as Error)?.message ?? err) });
    } finally {
      bitmap.close();
    }
  }
};
