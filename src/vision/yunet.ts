// YuNet (MIT, OpenCV Zoo) pre- and post-processing: picture pixels in, face boxes out. Runs on onnxruntime-web, which
// the page already ships for the voice detector.
import { nms, type Found } from './boxes';

const STRIDES = [8, 16, 32] as const;

/** RGBA to the planar BGR the model wants. Its input must be a multiple of 32; the rest is black. */
export function yunetInput(rgba: Uint8ClampedArray, w: number, h: number) {
  const W = Math.ceil(w / 32) * 32;
  const H = Math.ceil(h / 32) * 32;
  const n = W * H;
  const data = new Float32Array(3 * n);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w * 4, o = y * W; x < w; x++, i += 4, o++) {
      data[o] = rgba[i + 2]!;
      data[n + o] = rgba[i + 1]!;
      data[2 * n + o] = rgba[i]!;
    }
  }
  return { data, W, H };
}

export type YunetFace = Found & { /** right eye, left eye, nose, mouth corners: x, y pairs */ points: number[] };

/** Model outputs (`cls_8`, `obj_8`, `bbox_8`, `kps_8`, ...) to face boxes in input pixels. */
export function yunetFaces(out: Record<string, { data: unknown }>, W: number, minScore: number): YunetFace[] {
  const faces: YunetFace[] = [];
  for (const s of STRIDES) {
    const [cls, obj, bbox, kps] = ['cls', 'obj', 'bbox', 'kps'].map((k) => out[`${k}_${s}`]!.data as Float32Array) as [Float32Array, Float32Array, Float32Array, Float32Array];
    const cols = W / s;
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i]!)) * Math.min(1, Math.max(0, obj[i]!)));
      // a NaN score or box means a broken run, which must not pass for "no faces"
      if (Number.isNaN(score)) throw new Error('yunet: bad output');
      if (score < minScore) continue;
      const c = i % cols;
      const r = Math.floor(i / cols);
      const w = Math.exp(bbox[i * 4 + 2]!) * s;
      const h = Math.exp(bbox[i * 4 + 3]!) * s;
      const points = Array.from({ length: 10 }, (_, k) => (kps[i * 10 + k]! + (k % 2 ? r : c)) * s);
      faces.push({ x: (c + bbox[i * 4]!) * s - w / 2, y: (r + bbox[i * 4 + 1]!) * s - h / 2, w, h, score, points });
    }
  }
  return nms(faces, 0.3);
}
