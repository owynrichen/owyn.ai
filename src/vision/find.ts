// Where to cover: every face either detector finds, faces the camera tracked in the last second, and the top of anyone
// whose face wasn't found. Finding too much is cheap, missing a face isn't, so the scores are low and nothing here
// votes a face out. Tuned and measured with tools/vision (docs/architecture/vision-spec.md, "Miss rate").
import { clampBox, grow, nms, tiles, type Box, type Found } from './boxes';
import type { Detectors, Mask, Scores } from './detectors';

/** The lowest score each detector reports. */
export const SCORES: Scores = { blaze: 0.3, yunet: 0.4 };
/** BlazeFace needs a little more on the plain picture, where its false finds would hide clothes and held things. */
const BLAZE_PLAIN = 0.4;
/** How much wider and taller than the found face the cover is. */
export const GROW = 0.4;
/** YuNet sees faces of about 10 to 300 px, so it looks at the picture in several sizes (long side, px). */
export const YUNET_SIDES = [320, 1280];
const EVEN_SIDE = 640;
const SIDEWAYS_SIDE = 480;
const PERSON = 0.5;
/** a person smaller than this share of the picture is left to the face detectors */
const MIN_PERSON = 0.01;

export type Area = Box & { by: 'face' | 'recent' | 'person' | 'tap' };

/** Copies part of a picture (all of it by default) onto a new canvas, `side` px on the long side at most. */
export function shrink(src: OffscreenCanvas, side: number, from: Box = { x: 0, y: 0, w: src.width, h: src.height }): OffscreenCanvas {
  const k = Math.min(1, side / Math.max(from.w, from.h));
  const c = new OffscreenCanvas(Math.max(1, Math.round(from.w * k)), Math.max(1, Math.round(from.h * k)));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, from.x, from.y, from.w, from.h, 0, 0, c.width, c.height);
  return c;
}

const place = <T extends Found>(b: T, k: number, at = { x: 0, y: 0 }): Found => ({ x: at.x + b.x * k, y: at.y + b.y * k, w: b.w * k, h: b.h * k, score: b.score });

/** BlazeFace's box stops at the eyebrows; this one reaches the hairline, as YuNet's does. */
const withForehead = (b: Found): Found => ({ ...b, y: b.y - b.h * 0.25, h: b.h * 1.25 });

/**
 * Evens out light in place: each spot is compared with its surroundings, so a face in shadow or against a window has
 * as much contrast as one in good light.
 */
export function evenLight(p: { data: Uint8ClampedArray; width: number; height: number }): void {
  const { data, width: w, height: h } = p;
  const r = Math.max(4, Math.round(Math.max(w, h) / 16));
  // running sums of brightness and its square, for the mean and spread of any box in constant time
  const W = w + 1;
  const sum = new Float64Array(W * (h + 1));
  const squares = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let [a, b] = [0, 0];
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11;
      a += v;
      b += v * v;
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1]! + a;
      squares[(y + 1) * W + x + 1] = squares[y * W + x + 1]! + b;
    }
  }
  const box = (s: Float64Array, x0: number, y0: number, x1: number, y1: number) => s[y1 * W + x1]! - s[y0 * W + x1]! - s[y1 * W + x0]! + s[y0 * W + x0]!;
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      const n = (x1 - x0) * (y1 - y0);
      const mean = box(sum, x0, y0, x1, y1) / n;
      const spread = Math.sqrt(Math.max(0, box(squares, x0, y0, x1, y1) / n - mean * mean));
      const gain = 50 / Math.max(6, spread);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = 120 + (data[i + k]! - mean) * gain;
    }
  }
}

/** The picture turned a quarter, clockwise or not, and boxes found in it turned back. */
function quarterTurn(c: OffscreenCanvas, clockwise: boolean) {
  const r = new OffscreenCanvas(c.height, c.width);
  const g = r.getContext('2d', { willReadFrequently: true })!;
  g.setTransform(0, clockwise ? 1 : -1, clockwise ? -1 : 1, 0, clockwise ? c.height : 0, clockwise ? 0 : c.width);
  g.drawImage(c, 0, 0);
  const back = (b: Found): Found => ({ x: clockwise ? b.y : c.width - b.y - b.h, y: clockwise ? c.height - b.x - b.w : b.x, w: b.h, h: b.w, score: b.score });
  return { turned: r, back };
}

export async function findFaces(frame: OffscreenCanvas, d: Detectors): Promise<Found[]> {
  const { width: W, height: H } = frame;
  const found: Found[] = [];
  // BlazeFace's input is 128 px: the whole picture for near faces, then overlapping parts of it for far ones
  for (const t of [{ x: 0, y: 0, w: W, h: H }, ...tiles(W, H, Math.min(W, H) / 2)]) {
    const c = shrink(frame, 256, t);
    found.push(...d.blaze(c).filter((b) => b.score >= BLAZE_PLAIN).map((b) => withForehead(place(b, t.w / c.width, t))));
  }
  for (const side of YUNET_SIDES) {
    const c = shrink(frame, side);
    found.push(...(await d.yunet(c)).map((b) => place(b, W / c.width)));
  }
  // both again with the light evened out, for shadow, backlight and dark rooms
  const even = shrink(frame, EVEN_SIDE);
  const g = even.getContext('2d')!;
  const p = g.getImageData(0, 0, even.width, even.height);
  evenLight(p);
  g.putImageData(p, 0, 0);
  const half = shrink(even, EVEN_SIDE / 2);
  found.push(...(await d.yunet(even)).map((b) => place(b, W / even.width)), ...d.blaze(half).map((b) => withForehead(place(b, W / half.width))));
  // someone lying down, or a phone held sideways
  const small = shrink(frame, SIDEWAYS_SIDE);
  for (const clockwise of [true, false]) {
    const { turned, back } = quarterTurn(small, clockwise);
    found.push(...(await d.yunet(turned)).map((b) => place(back(b), W / small.width)));
  }
  return nms(found, 0.7);
}

/**
 * People in the outline whose face wasn't found: the top of each, as wide as they are and nearly as tall as that, which
 * holds the head whether they fill the picture or stand far back. `faces` are in mask cells.
 */
export function headsWithoutFaces(mask: Mask, faces: Box[]): Box[] {
  const { w, h } = mask;
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) {
    if (Number.isNaN(mask.data[i]!)) throw new Error('people: bad output');
    on[i] = mask.data[i]! > PERSON ? 1 : 0;
  }
  // a found face accounts for the body under and around it
  for (const f of faces) {
    const x0 = Math.max(0, Math.floor(f.x - f.w));
    const x1 = Math.min(w, Math.ceil(f.x + 2 * f.w));
    for (let y = Math.max(0, Math.floor(f.y - f.h * 0.5)); y < h; y++) on.fill(0, y * w + x0, y * w + Math.max(x0, x1));
  }
  const heads: Box[] = [];
  const stack: number[] = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s]) continue;
    let [n, x0, x1, y0, y1] = [0, w, 0, h, 0];
    on[s] = 0;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      n++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < on.length && on[j]) {
          on[j] = 0;
          stack.push(j);
        }
      }
    }
    if (n < MIN_PERSON * w * h) continue;
    const width = x1 - x0 + 1;
    heads.push({ x: x0, y: y0, w: width, h: Math.min(y1 - y0 + 1, width * 0.9) });
  }
  return heads;
}

/** Everything to cover in a picture, already grown. `recent`: faces tracked in the last second, in picture pixels. */
export async function findAreas(frame: OffscreenCanvas, d: Detectors, recent: Box[] = []): Promise<Area[]> {
  const { width: W, height: H } = frame;
  const faces = await findFaces(frame, d);
  const small = shrink(frame, 256);
  const mask = d.people(small);
  const [kx, ky] = [W / mask.w, H / mask.h];
  const known = [...faces, ...recent].map((b) => ({ x: b.x / kx, y: b.y / ky, w: b.w / kx, h: b.h / ky }));
  const heads = headsWithoutFaces(mask, known).map((b) => ({ x: b.x * kx, y: b.y * ky, w: b.w * kx, h: b.h * ky }));
  const area = (by: Area['by'], by2: number) => (b: Box): Area => ({ ...clampBox(grow(b, by2), W, H), by });
  return [...faces.map(area('face', GROW)), ...recent.map(area('recent', GROW)), ...heads.map(area('person', 0.2))].filter((a) => a.w > 0 && a.h > 0);
}
