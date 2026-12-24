// Face detection off the main thread: MediaPipe BlazeFace (short range) on downscaled frames sent as ImageBitmaps.
// Everything runs here, in the browser. The WASM and model are self-hosted (/camera/), and this worker refuses any
// request that isn't same-origin, so nothing (frames, detections, usage stats) can leave the device from here.
// With several people in view the main thread asks for mouth movement on some frames (`mouths`): the Face Landmarker
// (loaded on first use, up to 3 faces) runs on the same frame and only a centre and a mouth-openness number per face
// come back (speaker.ts); no landmarks, no blendshapes, nothing that identifies anyone.
import { FaceDetector, FaceLandmarker } from '@mediapipe/tasks-vision';
import { mouthOpenness } from './speaker';

export type Mouth = { cx: number; cy: number; open: number };
export type WorkerIn = { type: 'init'; base: string } | { type: 'frame'; bitmap: ImageBitmap; ts: number; mouths?: boolean };
export type WorkerOut =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'faces'; ts: number; ms: number; faces: Array<{ x: number; y: number; w: number; h: number; score: number }>; mouths?: Mouth[]; lmMs?: number };

const scope = self as unknown as {
  importScripts: (...urls: string[]) => void;
  fetch: typeof fetch;
  postMessage: (m: WorkerOut) => void;
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null;
};

const sameOrigin = (url: string | URL) => new URL(String(url), location.href).origin === location.origin;
const realFetch = scope.fetch.bind(self);
scope.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : input;
  return sameOrigin(url) ? realFetch(input, init) : Promise.reject(new Error('camera worker: blocked off-origin request'));
};
const realOpen = XMLHttpRequest.prototype.open as (this: XMLHttpRequest, ...a: unknown[]) => void;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...a: unknown[]) {
  if (!sameOrigin(a[1] as string)) throw new Error('camera worker: blocked off-origin request');
  realOpen.apply(this, a);
} as typeof XMLHttpRequest.prototype.open;

// module workers have no importScripts; MediaPipe's loader is a classic script that defines a global factory
scope.importScripts = (...urls: string[]) => {
  for (const u of urls) {
    const x = new XMLHttpRequest();
    x.open('GET', u, false);
    x.send();
    if (x.status !== 200) throw new Error(`camera worker: ${u} ${x.status}`);
    (0, eval)(x.responseText);
  }
};

let detector: FaceDetector | null = null;
let base = '';
let landmarker: FaceLandmarker | null = null;
let landmarkerLoading: Promise<void> | null = null;
let landmarkerFailed = false;

function loadLandmarker() {
  landmarkerLoading ??= FaceLandmarker.createFromOptions(
    { wasmLoaderPath: `${base}wasm/vision_wasm_internal.js`, wasmBinaryPath: `${base}wasm/vision_wasm_internal.wasm` },
    { baseOptions: { modelAssetPath: `${base}face_landmarker.task`, delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: 3, minFaceDetectionConfidence: 0.5 },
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
        { wasmLoaderPath: `${m.base}wasm/vision_wasm_internal.js`, wasmBinaryPath: `${m.base}wasm/vision_wasm_internal.wasm` },
        {
          baseOptions: { modelAssetPath: `${m.base}blaze_face_short_range.tflite`, delegate: 'CPU' },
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
      if (m.mouths && faces.length > 1 && !landmarkerFailed) {
        if (!landmarker) loadLandmarker();
        else {
          const t1 = performance.now();
          const r = landmarker.detectForVideo(bitmap, m.ts);
          mouths = r.faceLandmarks.map((pts) => {
            let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
            for (const p of pts) {
              x0 = Math.min(x0, p.x);
              x1 = Math.max(x1, p.x);
              y0 = Math.min(y0, p.y);
              y1 = Math.max(y1, p.y);
            }
            return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, open: mouthOpenness(pts, W / H) };
          });
          lmMs = performance.now() - t1;
        }
      }
      scope.postMessage({ type: 'faces', ts: m.ts, ms, faces, ...(mouths ? { mouths, lmMs } : {}) });
    } catch (err) {
      scope.postMessage({ type: 'error', message: String((err as Error)?.message ?? err) });
    } finally {
      bitmap.close();
    }
  }
};
