// Runs in the page for scripts/check-cover.ts: builds test frames from the evaluation pictures and covers them with the
// client's own code (src/vision). Pictures stay in this browser.
import { loadDetectors, type Detectors } from '../src/vision/detectors';
import { findAreas, SCORES, shrink } from '../src/vision/find';
import type { YunetFace } from '../src/vision/yunet';
import type { Box } from '../src/vision/boxes';
import type { Case, Truth } from '../tools/vision/score';

let d: Detectors;
const W = 1280;
const H = 720;

export async function start() {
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

/** A 1280x720 frame with the picture placed so its face is `size` px wide, plus the conditions of the case. */
export function frame(c: OffscreenCanvas, t: Truth, k: Case): { frame: OffscreenCanvas; face: Box; points: number[]; behind: Box | null } {
  const f = t.face!;
  const scale = k.size / f.w;
  const out = new OffscreenCanvas(W, H);
  const g = out.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  // a blurred room round the picture
  g.filter = 'blur(40px)';
  g.drawImage(c, -80, -80, W + 160, H + 160);
  g.filter = 'none';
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
  if (k.effect === 'dark' || k.effect === 'backlit') {
    const p = g.getImageData(0, 0, W, H);
    let seed = 7;
    const [gain, noise] = k.effect === 'dark' ? [0.18, 9] : [0.3, 4];
    for (let i = 0; i < p.data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const n = ((seed / 0x7fffffff) * 2 - 1) * noise;
      for (let j = 0; j < 3; j++) p.data[i + j] = p.data[i + j]! * gain + n;
    }
    g.putImageData(p, 0, 0);
    if (k.effect === 'backlit') {
      // a bright window behind and flare over everything
      const l = g.createRadialGradient(W * 0.15, H * 0.2, 0, W * 0.15, H * 0.2, W * 0.6);
      l.addColorStop(0, 'rgba(255,250,235,0.95)');
      l.addColorStop(1, 'rgba(255,250,235,0.12)');
      g.fillStyle = l;
      g.fillRect(0, 0, W, H);
    }
  }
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

export async function run(url: string, t: Truth, k: Case) {
  const f = frame(await load(url), t, k);
  const t0 = performance.now();
  const areas = await findAreas(f.frame, d);
  return { areas, face: f.face, points: f.points, behind: f.behind, ms: performance.now() - t0 };
}

export { d as detectors };
