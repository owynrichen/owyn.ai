// Runs in the page for scripts/check-cover.ts: builds test frames from the evaluation pictures and covers them with the
// client's own code (src/vision). Pictures stay in this browser.
import { FloatType } from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { loadDetectors, type Detectors } from '../src/vision/detectors';
import { reach } from '../src/vision/fill';
import { areasOf, lightOf, lookFor, SCORES, shrink, type Finds } from '../src/vision/find';
import { tooDark } from '../src/vision/light';
import type { YunetFace } from '../src/vision/yunet';
import { clampBox, type Box } from '../src/vision/boxes';
import { random, type Case, type Light, type Truth } from '../tools/vision/score';

let d: Detectors;
const W = 1280;
const H = 720;

// real rooms and places (Poly Haven, CC0; public/scenes), empty and out of focus, as backgrounds
const PLACES = ['study', 'lebombo', 'music', 'hangar', 'hotel_room', 'music_hall_01', 'airfield', 'church_stairway'];
const rooms: OffscreenCanvas[] = [];
async function room(name: string): Promise<OffscreenCanvas> {
  const t = await new HDRLoader().setDataType(FloatType).loadAsync(`/scenes/hdri/${name}.hdr`);
  const { width, height, data } = t.image as unknown as { width: number; height: number; data: Float32Array };
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext('2d')!;
  const p = g.createImageData(width, height);
  const light = [...data].filter((_, i) => i % 4 === 1).sort((a, b) => a - b)[Math.floor(width * height * 0.5)]!;
  for (let i = 0; i < data.length; i++) p.data[i] = i % 4 === 3 ? 255 : 255 * ((data[i]! / light) * 0.6 / (1 + (data[i]! / light) * 0.6)) ** (1 / 2.2);
  g.putImageData(p, 0, 0);
  return c;
}

export async function start() {
  rooms.push(...(await Promise.all(PLACES.map(room))));
  d = await loadDetectors('/', SCORES);
}

async function picture(url: string): Promise<OffscreenCanvas> {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  c.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return c;
}

/** Where the face is in the clean picture: YuNet's best face over three sizes, and whether BlazeFace agrees. */
export async function truth(url: string): Promise<Truth> {
  const c = await picture(url);
  const all: Array<YunetFace & { k: number }> = [];
  for (const side of [320, 640, 1280]) {
    const s = shrink(c, side);
    const k = c.width / s.width;
    all.push(...(await d.yunet(s)).map((f) => ({ ...f, k })));
  }
  const best = all.sort((a, b) => b.score * Math.sqrt(b.w * b.k) - a.score * Math.sqrt(a.w * a.k))[0];
  if (!best) return { w: c.width, h: c.height, face: null, points: [], score: 0, agreed: false };
  const face = { x: best.x * best.k, y: best.y * best.k, w: best.w * best.k, h: best.h * best.k };
  const s = shrink(c, 512);
  const k = c.width / s.width;
  const agreed = d.blaze(s).some((b) => {
    const x = (b.x + b.w / 2) * k;
    const y = (b.y + b.h / 2) * k;
    return b.score > 0.6 && x > face.x && x < face.x + face.w && y > face.y && y < face.y + face.h;
  });
  return { w: c.width, h: c.height, face, points: best.points.map((p) => p * best.k), score: best.score, agreed };
}

const PRESETS: Partial<Record<Case['effect'], Light>> = {
  dark: { gain: 0.18, noise: 9, flare: 0, haze: 0, at: [0, 0] },
  backlit: { gain: 0.3, noise: 4, flare: 0.95, haze: 0.12, at: [0.15, 0.2] },
};

/** Dims a frame, or dims it and puts a bright window behind. */
export function badLight(c: OffscreenCanvas, { effect, light = PRESETS[effect] }: Case) {
  if (!light || effect === 'none') return;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const [w, h] = [c.width, c.height];
  const p = g.getImageData(0, 0, w, h);
  let seed = 7;
  const { noise, flare, haze, at, boost = 1, smooth = 0 } = light;
  const gain = light.window ? 1 : light.gain;
  for (let i = 0; i < p.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const n = ((seed / 0x7fffffff) * 2 - 1) * noise;
    for (let j = 0; j < 3; j++) p.data[i + j] = (p.data[i + j]! * gain + n) * boost;
  }
  g.putImageData(p, 0, 0);
  if (flare) {
    // a bright window behind and flare over everything
    const l = g.createRadialGradient(w * at[0], h * at[1], 0, w * at[0], h * at[1], w * 0.6);
    l.addColorStop(0, `rgba(255,250,235,${flare})`);
    l.addColorStop(1, `rgba(255,250,235,${haze})`);
    g.fillStyle = l;
    g.fillRect(0, 0, w, h);
  }
  if (smooth) {
    const sharp = new OffscreenCanvas(w, h);
    sharp.getContext('2d')!.drawImage(c, 0, 0);
    g.filter = `blur(${smooth}px)`;
    g.drawImage(sharp, 0, 0);
    g.filter = 'none';
  }
}

const CLOSE = 512;
const clamp = (v: number, least: number, most: number) => Math.min(most, Math.max(least, v));

/** A painted wall: one colour, a little brighter at one side. */
function wall(g: OffscreenCanvasRenderingContext2D, k: Case) {
  const pick = random(Math.floor(k.room * 1e6));
  const level = 40 + 205 * pick();
  const tint = [0, 1, 2].map(() => (pick() - 0.5) * 24);
  const colour = (by: number) => `rgb(${tint.map((t) => clamp(level * by + t, 0, 255)).join(' ')})`;
  const fall = 0.12 * pick();
  const l = g.createLinearGradient(0, 0, pick() < 0.5 ? W : 0, H);
  l.addColorStop(0, colour(1 + fall));
  l.addColorStop(1, colour(1 - fall));
  g.fillStyle = l;
  g.fillRect(0, 0, W, H);
  if (!k.light?.window) return;
  // a bright window with bars
  const [x, y, w, h] = [W * 0.6 * pick(), H * 0.3 * pick(), W * (0.25 + 0.5 * pick()), H * (0.4 + 0.5 * pick())];
  g.fillStyle = `rgb(${tint.map((t) => 245 + t / 2).join(' ')})`;
  g.fillRect(x, y, w, h);
  g.fillStyle = colour(0.4);
  for (const at of [0, 0.5, 1]) {
    g.fillRect(x + w * at - 5, y, 10, h);
    g.fillRect(x, y + h * at - 5, w, 10);
  }
}

const cut = new WeakMap<OffscreenCanvas, OffscreenCanvas>();
/** The person without what is behind them. */
function cutOut(c: OffscreenCanvas): OffscreenCanvas {
  const done = cut.get(c);
  if (done) return done;
  const m = d.people(shrink(c, 256));
  const alpha = new OffscreenCanvas(m.w, m.h);
  const p = new ImageData(m.w, m.h);
  m.data.forEach((v, i) => (p.data[i * 4 + 3] = 255 * clamp((v - 0.3) / 0.4, 0, 1)));
  alpha.getContext('2d')!.putImageData(p, 0, 0);
  const out = new OffscreenCanvas(c.width, c.height);
  const g = out.getContext('2d')!;
  g.drawImage(c, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  g.imageSmoothingQuality = 'high';
  g.drawImage(alpha, 0, 0, c.width, c.height);
  cut.set(c, out);
  return out;
}
/** Whether cutting out left the face: the outline model takes some people for background. */
function faceLeft(c: OffscreenCanvas, { face }: Truth): boolean {
  const small = shrink(cutOut(c), 256);
  const k = small.width / c.width;
  const b = clampBox({ x: face!.x * k, y: face!.y * k, w: face!.w * k, h: face!.h * k }, small.width, small.height);
  const { data } = small.getContext('2d')!.getImageData(Math.floor(b.x), Math.floor(b.y), Math.max(1, Math.round(b.w)), Math.max(1, Math.round(b.h)));
  return data.reduce((n, v, i) => n + (i % 4 === 3 && v > 128 ? 1 : 0), 0) > 0.8 * (data.length / 4);
}

/** A 1280x720 frame with the picture placed so its face is `size` px wide, plus the conditions of the case. */
export function frame(c: OffscreenCanvas, t: Truth, k: Case, onto?: OffscreenCanvas): { frame: OffscreenCanvas; face: Box; points: number[]; behind: Box | null } {
  const f = t.face!;
  if (k.backdrop === 'close') {
    const side = Math.min(2 * f.w, c.width, c.height);
    const [x, y] = [clamp(f.x + f.w / 2 - side / 2, 0, c.width - side), clamp(f.y + f.h / 2 - side / 2, 0, c.height - side)];
    const q = CLOSE / side;
    const near = new OffscreenCanvas(CLOSE, CLOSE);
    const g = near.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, x, y, side, side, 0, 0, CLOSE, CLOSE);
    badLight(near, k);
    return { frame: near, face: { x: (f.x - x) * q, y: (f.y - y) * q, w: f.w * q, h: f.h * q }, points: t.points.map((v, i) => (v - (i % 2 ? y : x)) * q), behind: null };
  }
  if (!k.size) {
    const whole = shrink(c, W);
    const q = whole.width / c.width;
    badLight(whole, k);
    return { frame: whole, face: { x: f.x * q, y: f.y * q, w: f.w * q, h: f.h * q }, points: t.points.map((v) => v * q), behind: null };
  }
  const scale = k.size / f.w;
  const out = onto ?? new OffscreenCanvas(W, H);
  const g = out.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  if (k.backdrop === 'wall') {
    c = cutOut(c);
    if (!onto) wall(g, k);
  } else {
    // a room round the picture: a hundred degrees of it, at eye height
    const place = rooms[Math.floor(k.room * rooms.length)]!;
    g.drawImage(place, ((k.room * 97) % 0.72) * place.width, 0.32 * place.height, 0.28 * place.width, 0.315 * place.height, 0, 0, W, H);
  }
  // the face near the middle, moved about by the case
  const [cx, cy] = [f.x + f.w / 2, f.y + f.h / 2];
  const px = W * (0.5 + 0.25 * k.at[0]!);
  const py = H * (0.5 + 0.12 * k.at[1]!);
  const m = new DOMMatrix().translate(px, py).rotate(k.turn).scale(scale).translate(-cx, -cy);
  // halve in steps first, or a small face is made of single pixels
  let src = c;
  let q = 1;
  while (scale / q < 0.5) {
    src = shrink(src, Math.max(src.width, src.height) / 2);
    q = src.width / c.width;
  }
  g.setTransform(m);
  if (k.light?.window) g.filter = `brightness(${k.light.gain})`;
  if (k.effect === 'blur') g.filter = `blur(${Math.max(1, k.size * 0.04)}px)`;
  g.drawImage(src, 0, 0, c.width, c.height);
  g.filter = 'none';
  // things in front of the face, in the picture's own coordinates
  let behind: Box | null = null;
  const eye = (i: number) => ({ x: t.points[i * 2]!, y: t.points[i * 2 + 1]! });
  if (k.effect === 'mask') {
    g.fillStyle = '#7fa8c9';
    g.beginPath();
    g.moveTo(f.x, eye(2).y - f.h * 0.08);
    g.lineTo(f.x + f.w, eye(2).y - f.h * 0.08);
    g.lineTo(f.x + f.w * 0.85, f.y + f.h);
    g.lineTo(f.x + f.w * 0.15, f.y + f.h);
    g.fill();
  }
  if (k.effect === 'sunglasses') {
    g.fillStyle = '#111';
    const r = Math.max(f.w * 0.17, Math.hypot(eye(1).x - eye(0).x, eye(1).y - eye(0).y) * 0.4);
    for (const i of [0, 1]) {
      g.beginPath();
      g.ellipse(eye(i).x, eye(i).y, r, r * 0.8, 0, 0, 7);
      g.fill();
    }
  }
  if (k.effect === 'object') {
    // a phone or cup over one side
    g.fillStyle = '#26282c';
    behind = { x: f.x + f.w * 0.55, y: f.y + f.h * 0.1, w: f.w * 0.6, h: f.h * 1.1 };
    g.fillRect(behind.x, behind.y, behind.w, behind.h);
    const [a, b] = [m.transformPoint({ x: behind.x, y: behind.y }), m.transformPoint({ x: behind.x + behind.w, y: behind.y + behind.h })];
    behind = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  badLight(out, k);
  const points = [];
  for (let i = 0; i < 10; i += 2) {
    const p = m.transformPoint({ x: t.points[i]!, y: t.points[i + 1]! });
    points.push(p.x, p.y);
  }
  const corners = [[f.x, f.y], [f.x + f.w, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h]].map(([x, y]) => m.transformPoint({ x: x!, y: y! }));
  // turned faces: the upright box round the turned one is too big, so use one of the same size about the same centre
  const mid = { x: corners.reduce((n, p) => n + p.x, 0) / 4, y: corners.reduce((n, p) => n + p.y, 0) / 4 };
  const side = k.turn ? Math.min(f.w, f.h) : 0;
  const [w, h] = [(side || f.w) * scale, (side || f.h) * scale];
  return { frame: out, face: { x: mid.x - w / 2, y: mid.y - h / 2, w, h }, points, behind };
}

const pictures = new Map<string, Promise<OffscreenCanvas>>();
export async function load(url: string) {
  if (!pictures.has(url)) {
    if (pictures.size > 3) pictures.delete(pictures.keys().next().value!);
    pictures.set(url, picture(url));
  }
  return pictures.get(url)!;
}

/** Share of the clothes (three faces wide, two high, under the chin) and of everything but the head that got covered. */
function hiddenBy(areas: Box[], face: Box, w: number, h: number) {
  const within = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
  const clothes = { x: face.x - face.w, y: face.y + face.h * 1.45, w: face.w * 3, h: face.h * 2 };
  const head = { x: face.x - face.w * 0.5, y: face.y - face.h * 0.6, w: face.w * 2, h: face.h * 1.8 };
  const share = (b: Box, skip?: Box) => {
    let [n, covered] = [0, 0];
    for (let i = 0; i < 1600; i++) {
      const x = b.x + (((i % 40) + 0.5) / 40) * b.w;
      const y = b.y + ((Math.floor(i / 40) + 0.5) / 40) * b.h;
      if (x < 0 || y < 0 || x >= w || y >= h || (skip && within(skip, x, y))) continue;
      n++;
      if (areas.some((a) => reach(a, x, y) <= 1)) covered++;
    }
    return n ? covered / n : 0;
  };
  return { clothes: share(clothes), rest: share({ x: 0, y: 0, w, h }, head) };
}

type Frame = ReturnType<typeof frame>;

/** Two people in one room, then the light: the second at the other side, or a head or so lower and right in front. */
function two(a: OffscreenCanvas, ta: Truth, b: OffscreenCanvas, tb: Truth, k: Case): [Frame, Frame] {
  const at = (size: number, x: number, y: number): Case => ({ ...k, size, at: [(x / W - 0.5) / 0.25, (y / H - 0.5) / 0.12], effect: 'none', light: k.light?.window ? k.light : undefined });
  const [x, y] = k.at;
  const draw = (f: Frame, g: Frame, r: [number, number, number, number]) => f.frame.getContext('2d')!.drawImage(g.frame, ...r, ...r);
  if (k.second === 'beside') {
    const first = frame(a, ta, at(k.size, W * 0.25, H * (0.5 + 0.12 * x)));
    const other = frame(b, tb, at(Math.round(56 * 3.2 ** k.room), W * 0.75, H * (0.5 + 0.12 * y)));
    draw(first, other, [W / 2, 0, W / 2, H]);
    badLight(first.frame, k);
    return [first, other];
  }
  const tall = (k.size * ta.face!.h) / ta.face!.w;
  const first = frame(a, ta, at(k.size, W / 2 + 200 * x, 110 + tall / 2));
  const other = frame(b, tb, at(k.size * (0.85 + 0.15 * y), W / 2 + 200 * x + k.size * 0.9 * (k.room * 2 - 1), 110 + tall * (2.1 + ((k.room * 7) % 1))), k.backdrop && first.frame);
  const left = Math.max(0, other.face.x - other.face.w * 0.5);
  const top = Math.max(0, other.face.y - other.face.h * 0.45);
  if (!k.backdrop) draw(first, other, [left, top, other.face.w * 2, H - top]);
  badLight(first.frame, k);
  return [first, other];
}

/** Whether the frame can be made: the faces must survive being cut out. */
export const usable = async (url: string, t: Truth, k: Case, next?: { url: string; t: Truth }) =>
  k.backdrop !== 'wall' || (faceLeft(await load(url), t) && (!k.second || faceLeft(await load(next!.url), next!.t)));

export const build = async (url: string, t: Truth, k: Case, next?: { url: string; t: Truth }): Promise<Frame[]> =>
  k.second ? two(await load(url), t, await load(next!.url), next!.t, k) : [frame(await load(url), t, k)];

const base64 = (b: ArrayLike<number>) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...Array.prototype.slice.call(b, i, i + 8192));
  return btoa(s);
};
/** Finds as plain text, for scripts/tune-cover.ts: the outline and the small grey copy at one byte a cell. */
export function packed({ mask, light, ...f }: Finds) {
  const grey = new Uint8Array(light.width * light.height).map((_, i) => Math.round(light.data[i * 4]! * 0.3 + light.data[i * 4 + 1]! * 0.59 + light.data[i * 4 + 2]! * 0.11));
  return { ...f, mask: { w: mask.w, h: mask.h, data: base64(Uint8Array.from(mask.data, (v) => (v > 0.5 ? Math.max(128, v * 255) : v * 255))) }, light: { width: light.width, height: light.height, grey: base64(grey) } };
}

/** `keep`: with everything found, to try other rules on. `taken`: as the client does it, so a picture refused for its light isn't looked at any further. */
export async function run(url: string, t: Truth, k: Case, next?: { url: string; t: Truth }, taken = false, keep = false) {
  const people = await build(url, t, k, next);
  const f = people[0]!;
  const t0 = performance.now();
  const refused = tooDark(lightOf(f.frame));
  const finds = refused && taken ? null : await lookFor(f.frame, d);
  const areas = finds ? areasOf(finds) : [];
  const ms = performance.now() - t0;
  // what lies outside the picture isn't in it
  const { width: w, height: h } = f.frame;
  const visible = people.map(({ face, points, behind }) => ({ face: clampBox(face, w, h), points: points.filter((_, i) => { const j = i - (i % 2); return points[j]! >= 0 && points[j]! < w && points[j + 1]! >= 0 && points[j + 1]! < h; }), behind })).filter((p) => p.face.w > 0 && p.face.h > 0);
  return { areas, people: refused && taken ? [] : visible, ms, refused, hidden: hiddenBy(areas, f.face, f.frame.width, f.frame.height), size: [w, h], finds: keep && finds ? packed(finds) : undefined };
}

export { d as detectors };
