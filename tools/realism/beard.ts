// The beard measures of tools/likeness/realism.py (measure_beard, measure_parallax) in TypeScript, for the CI smoke:
// no Python, no photos. Inputs are clay renders with and without hair. Numbers are close to the Python ones but not
// identical (no OpenCV), so they are only compared with this module's own baselines.
import { components, hairMask, morph } from '../likeness/hairqa';
import { lightness, type Img } from '../likeness/metrics';

type Field = Float32Array;

/** Separable Gaussian, edges mirrored without repeating the border pixel (OpenCV's default). */
export function gaussian(a: ArrayLike<number>, w: number, h: number, sigma: number): Field {
  const r = Math.max(1, Math.ceil(3 * sigma));
  const k = Float64Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((x, y) => x + y, 0);
  k.forEach((v, i) => (k[i] = v / sum));
  const mirror = (i: number, n: number) => {
    const p = 2 * n - 2;
    const j = ((i % p) + p) % p;
    return j < n ? j : p - j;
  };
  const pass = (src: ArrayLike<number>, n: number, lines: number, step: number, stride: number) => {
    const out = new Float32Array(w * h);
    const line = new Float64Array(n + 2 * r);
    for (let l = 0; l < lines; l++) {
      for (let i = -r; i < n + r; i++) line[i + r] = src[l * stride + mirror(i, n) * step]!;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < k.length; j++) s += k[j]! * line[i + j]!;
        out[l * stride + i * step] = s;
      }
    }
    return out;
  };
  return pass(pass(a, w, h, 1, w), h, w, w, 1);
}

const count = (m: Uint8Array) => m.reduce((a, b) => a + b, 0);
const meanIn = (a: ArrayLike<number>, m: Uint8Array) => {
  let s = 0, n = 0;
  for (let k = 0; k < m.length; k++) if (m[k]) { s += a[k]!; n++; }
  return s / n;
};
const close = (m: Uint8Array, w: number, h: number, r: number) => morph(morph(m, w, h, r, 'max'), w, h, r, 'min');
const BANDS = { fine: [0.35, 0.7], pore: [0.7, 1.4], mid: [1.4, 2.8] } as const; // sigma pairs, mm

/** RMS of band-passed L* inside `m` (normalised convolution: nothing leaks in from outside). */
export function bands(L: Field, m: Uint8Array, w: number, h: number, mmPx: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (count(m) < 200) return out;
  const mu = meanIn(L, m);
  const inside = Float32Array.from(L, (v, k) => (m[k] ? v - mu : 0));
  const blur = (s: number) => {
    const n = gaussian(inside, w, h, s), d = gaussian(m, w, h, s);
    return n.map((v, k) => v / Math.max(d[k]!, 1e-3));
  };
  for (const [name, [s0, s1]] of Object.entries(BANDS)) {
    if (s0 / mmPx < 0.6) continue;
    const a = blur(s0 / mmPx), b = blur(s1 / mmPx);
    out[name] = Math.sqrt(meanIn(a.map((v, k) => (v - b[k]!) ** 2), m));
  }
  return out;
}

/** Structure-tensor coherence over 2 mm at the 0.25 mm scale: 1 = parallel strands, felt or speckle ~ 0.2-0.3. */
export function coherence(L: Field, m: Uint8Array, w: number, h: number, mmPx: number): number | null {
  if (count(m) < 2000) return null;
  const s = Math.max(0.25 / mmPx, 0.6);
  const mu = meanIn(L, m);
  // the region's edge is no structure: outside is filled with the mean before differentiating
  const I = gaussian(L.map((v, k) => (m[k] ? v : mu)), w, h, s);
  const inner = morph(m, w, h, Math.floor(3 * s) + 1, 'min');
  const xx = new Float32Array(w * h), yy = new Float32Array(w * h), xy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      if (!inner[k]) continue;
      const gx = I[k - w + 1]! + 2 * I[k + 1]! + I[k + w + 1]! - I[k - w - 1]! - 2 * I[k - 1]! - I[k + w - 1]!;
      const gy = I[k + w - 1]! + 2 * I[k + w]! + I[k + w + 1]! - I[k - w - 1]! - 2 * I[k - w]! - I[k - w + 1]!;
      xx[k] = gx * gx; yy[k] = gy * gy; xy[k] = gx * gy;
    }
  const [a, b, c] = [xx, yy, xy].map((f) => gaussian(f, w, h, 1 / mmPx));
  let num = 0, den = 0, n = 0;
  for (let k = 0; k < inner.length; k++) {
    if (!inner[k]) continue;
    num += Math.hypot(a![k]! - b![k]!, 2 * c![k]!);
    den += a![k]! + b![k]!;
    n++;
  }
  return n < 500 ? null : num / Math.max(den, 1e-6);
}

/** The beard's cheek edge in a close-up: transition width (mm), separate specks per cm2 in it, teeth (mm RMS). Teeth are
 * read on the cheek only, 5 mm and more past the mouth corner (`lm` 61 / 291): beside it the contour jumps from the
 * moustache's top down to the cheek's edge. */
export function edgeQuality(m: Uint8Array, w: number, h: number, mmPx: number, lm?: Array<number[] | null>): Record<string, number> {
  const c = gaussian(m, w, h, 1 / mmPx);
  const xs: number[] = [], w10: number[] = [], w90: number[] = [], y50: number[] = [];
  for (let x = Math.floor(0.1 * w); x < Math.floor(0.9 * w); x += 3) {
    let y9 = -1;
    for (let y = Math.floor(0.15 * h) + 1; y < h; y++) if (c[y * w + x]! > 0.9) { y9 = y; break; }
    if (y9 < 0) continue;
    let up = y9 - 1;
    while (up >= 0 && c[up * w + x]! >= 0.1) up--;
    if (up < 0 || y9 - up > 25 / mmPx) continue;
    let half = up;
    while (half < y9 && c[half * w + x]! <= 0.5) half++;
    xs.push(x); w10.push(up); w90.push(y9); y50.push(half);
  }
  if (xs.length < 40) return {};
  const band = new Uint8Array(w * h);
  xs.forEach((x, i) => {
    for (let y = w10[i]!; y < w90[i]!; y++) band.fill(1, y * w + x, y * w + x + 3);
  });
  // 8-connected blobs, as the Python measure
  const blobs = sizes8(m.map((v, k) => v & band[k]!), w, h);
  const specks = blobs.filter((s) => s * mmPx * mmPx < 0.15).length;
  const corner = [lm?.[61], lm?.[291]]
    .filter((p): p is number[] => !!p && p[0]! >= 0 && p[0]! < w)
    .sort((a, b) => Math.abs(b[0]! - w / 2) - Math.abs(a[0]! - w / 2))[0];
  const cheek = (x: number) => !corner || (corner[0]! < w / 2 ? x > corner[0]! + 5 / mmPx : x < corner[0]! - 5 / mmPx);
  const y = y50.filter((_, i) => cheek(xs[i]!)).map((v) => v * mmPx);
  const k = Math.max(3, Math.floor(10 / (3 * mmPx)) | 1);
  const rough = y.map((v, i) => {
    let s = 0;
    for (let j = -(k >> 1); j <= k >> 1; j++) s += y[Math.max(0, Math.min(y.length - 1, i + j))]!;
    return (v - s / k) ** 2;
  });
  const width = w90.map((v, i) => v - w10[i]!).sort((a, b) => a - b);
  return {
    edgeWidthMm: width[width.length >> 1]! * mmPx,
    edgeSpecks: specks / ((count(band) * mmPx * mmPx) / 100),
    edgeJagMm: Math.sqrt(rough.reduce((a, b) => a + b, 0) / rough.length),
  };
}

function sizes8(m: Uint8Array, w: number, h: number): number[] {
  const seen = new Uint8Array(m.length);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let k = 0; k < m.length; k++) {
    if (!m[k] || seen[k]) continue;
    let n = 0;
    seen[k] = 1;
    stack.push(k);
    while (stack.length) {
      const p = stack.pop()!;
      n++;
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const q = p + dy * w + dx;
          if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && m[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    sizes.push(n);
  }
  return sizes;
}

/** Outer contour (8-connected Moore tracing) of the largest blob of `m`, in order. */
export function outline(m: Uint8Array, w: number, h: number): Array<[number, number]> {
  const { label, size } = components(m, w, h);
  const main = size.indexOf(Math.max(...size.slice(1)));
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === main;
  const start = label.indexOf(main);
  if (main < 1 || start < 0) return [];
  const around = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const;
  const sx = start % w, sy = (start - sx) / w;
  let [x, y, from] = [sx, sy, 4];
  let first = -1;
  const out: Array<[number, number]> = [];
  for (let guard = 0; guard < 8 * w * h; guard++) {
    let d = -1;
    for (let i = 1; i <= 8; i++) {
      const j = (from + i) % 8;
      if (at(x + around[j]![0], y + around[j]![1])) { d = j; break; }
    }
    if (d < 0) return [[x, y]];
    if (x === sx && y === sy) {
      if (d === first) break;
      if (first < 0) first = d;
    }
    out.push([x, y]);
    x += around[d]![0];
    y += around[d]![1];
    from = (d + 4) % 8;
  }
  return out;
}

export interface Shot { a: Img; b: Img; mmPx: number } // with hair, without (clay)
export interface FixedShot extends Shot { lm: Array<number[] | null> } // anchors projected to pixels

/** Silhouette of the chin with the beard against the bald one: thickness and high-pass roughness along the contour. */
export function silhouette(s: FixedShot, name: 'profile' | 'below'): Record<string, number> {
  const { a, b, mmPx, lm } = s;
  const { w, h } = a;
  const notBg = (img: Img, bg: number[]) => {
    const m = new Uint8Array(w * h);
    for (let k = 0; k < m.length; k++) m[k] = Math.abs(img.data[4 * k]! - bg[0]!) + Math.abs(img.data[4 * k + 1]! - bg[1]!) + Math.abs(img.data[4 * k + 2]! - bg[2]!) > 12 ? 1 : 0;
    return m;
  };
  const corner = 4 * (2 * w + 2);
  const bg = [b.data[corner]!, b.data[corner + 1]!, b.data[corner + 2]!];
  const head = close(notBg(b, bg), w, h, 2);
  const full = close(notBg(a, bg), w, h, 1).map((v, k) => v | head[k]!);
  const chin = lm[152], lip = lm[17];
  if (!chin || !lip) return {};
  const edge: Array<[number, number]> = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (head[k] && !(head[k - 1] && head[k + 1] && head[k - w] && head[k + w])) edge.push([x, y]);
    }
  // chin contour: within 28 mm of the chin point, and below the lower lip in profile
  const t = outline(full, w, h)
    .filter(([x, y]) => Math.hypot(x - chin[0]!, y - chin[1]!) * mmPx < 28 && (name !== 'profile' || y > lip[1]! + 6 / mmPx))
    .map(([x, y]) => (head[y * w + x] ? 0 : Math.sqrt(edge.reduce((d, [u, v]) => Math.min(d, (u - x) ** 2 + (v - y) ** 2), Infinity)) * mmPx));
  if (t.length < 30) return {};
  const k = Math.floor(6 / mmPx);
  const rough = t.map((v, i) => {
    let s2 = 0;
    for (let j = -k; j <= k; j++) s2 += t[Math.max(0, Math.min(t.length - 1, i + j))]!;
    return v - s2 / (2 * k + 1);
  });
  const mu = rough.reduce((x, y) => x + y, 0) / rough.length;
  const sorted = [...t].sort((x, y) => x - y);
  return {
    [`${name}.thickMm`]: sorted[sorted.length >> 1]!,
    [`${name}.roughMm`]: Math.sqrt(rough.reduce((x, y) => x + (y - mu) ** 2, 0) / rough.length),
  };
}

/** The beard inside a cheek-edge close-up: coverage, strand coherence, relief, edge and the shadow beside it. */
export function closeUp({ a, b, mmPx, lm }: Shot & { lm?: FixedShot['lm'] }): Record<string, number> {
  const { w, h } = a;
  const m = hairMask(a, b);
  const L = lightness(a), Lb = lightness(b);
  const core = morph(close(m, w, h, 4), w, h, 7, 'min');
  const jaw = core.map((v, k) => (k > w * h * 0.5 ? v : 0));
  if (count(jaw) < 2000) return {};
  const out: Record<string, number> = { coverage: meanIn(m, jaw), lumVsClay: meanIn(L, jaw) - meanIn(Lb, jaw), ...edgeQuality(m, w, h, mmPx, lm) };
  for (const [k, v] of Object.entries(bands(L, jaw, w, h, mmPx))) out[`relief.${k}`] = v;
  const coh = coherence(L, jaw, w, h, mmPx);
  if (coh !== null) out.strandCoh = coh;
  const near = morph(m, w, h, 1, 'max'), wide = morph(m, w, h, Math.floor(3 / mmPx) + 1, 'max');
  const skin = near.map((v, k) => (!v && wide[k] ? 1 : 0));
  if (count(skin) > 500) out.contactShadowDL = meanIn(Lb.map((v, k) => v - L[k]!), skin);
  return out;
}

/** The chin from the front (the mouth close-up), where the shells carry the beard alone. */
export function chinFront({ a, b, mmPx, lm }: FixedShot): Record<string, number> {
  const { w, h } = a;
  if (!lm[17]) return {};
  const y0 = lm[17][1]! + 4 / mmPx;
  const chin = close(hairMask(a, b), w, h, 4).map((v, k) => (Math.floor(k / w) > y0 ? v : 0));
  const L = lightness(a);
  const coh = coherence(L, chin, w, h, mmPx);
  if (coh === null) return {};
  return { strandCoh: coh, ...Object.fromEntries(Object.entries(bands(L, chin, w, h, mmPx)).map(([k, v]) => [`relief.${k}`, v])) };
}

export interface Parallax { a: Img; b: Img; bald: Img; mmPx: number; points: number[][][] } // [pa, pb, ua, ub] per grid point

/** Normalised cross-correlation of the (2r+1)^2 patch of `a` at (x,y) against `b` within +-s of (u,v). */
function match(a: Field, b: Field, w: number, x: number, y: number, u: number, v: number, r: number, s: number) {
  const n = (2 * r + 1) ** 2;
  const t = new Float64Array(n);
  let mean = 0;
  for (let j = -r, i = 0; j <= r; j++) for (let d = -r; d <= r; d++, i++) mean += t[i] = a[(y + j) * w + x + d]!;
  mean /= n;
  let tt = 0;
  for (let i = 0; i < n; i++) tt += (t[i] = t[i]! - mean) ** 2;
  let best = -Infinity, dx = 0, dy = 0;
  for (let oy = -s; oy <= s; oy++)
    for (let ox = -s; ox <= s; ox++) {
      let sum = 0, sq = 0, dot = 0;
      for (let j = -r, i = 0; j <= r; j++) {
        let k = (v + oy + j) * w + u + ox - r;
        for (let d = -r; d <= r; d++, i++, k++) {
          const q = b[k]!;
          sum += q; sq += q * q; dot += q * t[i]!;
        }
      }
      const score = dot / Math.sqrt(tt * (sq - (sum * sum) / n) || 1);
      if (score > best) [best, dx, dy] = [score, ox, oy];
    }
  return { score: best, dx, dy };
}

/** Apparent height of the beard over the skin under a small head turn (mm), from matched 5 mm patches. */
export function parallaxHeight(views: Parallax[]): Record<string, number> {
  const hs: number[] = [];
  let n = 0;
  for (const view of views) {
    const { mmPx, points } = view;
    const { w, h } = view.a;
    const m = hairMask(view.a, view.bald);
    const a = gaussian(lightness(view.a), w, h, 1), b = gaussian(lightness(view.b), w, h, 1);
    const r = Math.floor(2.5 / mmPx), s = Math.floor(2 / mmPx);
    for (const [pa, pb, ua, ub] of points as Array<[number[], number[], number[], number[]]>) {
      const [x, y, u, v] = [pa[0]!, pa[1]!, pb[0]!, pb[1]!].map(Math.round) as [number, number, number, number];
      if (Math.min(x, y, u, v) < r + s + 1 || Math.max(x, y, u, v) > w - r - s - 2) continue;
      let hair = 0;
      for (let j = -r; j < r; j++) for (let d = -r; d < r; d++) hair += m[(y + j) * w + x + d]!;
      if (hair / (4 * r * r) < 0.85) continue;
      const unit = [ub[0]! - ua[0]! - (pb[0]! - pa[0]!), ub[1]! - ua[1]! - (pb[1]! - pa[1]!)]; // px per mm of height
      if (Math.hypot(unit[0]!, unit[1]!) < 0.5) continue;
      n++;
      const found = match(a, b, w, x, y, u, v, r, s);
      if (found.score < 0.5) continue;
      const d = [found.dx + (u - pb[0]!) - (x - pa[0]!), found.dy + (v - pb[1]!) - (y - pa[1]!)];
      hs.push((d[0]! * unit[0]! + d[1]! * unit[1]!) / (unit[0]! ** 2 + unit[1]! ** 2));
    }
  }
  if (n < 10) return {};
  hs.sort((x, y) => x - y);
  return { 'parallax.heightMm': hs[hs.length >> 1] ?? 0, 'parallax.lock': hs.length / n };
}
