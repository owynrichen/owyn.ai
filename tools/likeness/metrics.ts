// Pure metric code for the likeness suite (unit-tested in metrics.test.ts with synthetic inputs).
import {
  APERTURE, COLOR_PATCHES, FACE_OVAL, IOD, LID_BANDS, LOWER_LIP_INNER, LOWER_LIP_OUTER, REGIONS, UPPER_LIP_BAND,
  UPPER_LIP_INNER, UPPER_LIP_OUTER,
} from './regions';

export type Pt = [number, number];
export interface Img {
  w: number;
  h: number;
  data: Uint8Array | Uint8ClampedArray; // RGBA
}

// ---- landmarks -----------------------------------------------------------------------------------

export interface Sim2 {
  s: number;
  R: [[number, number], [number, number]];
  t: Pt;
}

/** Least-squares similarity (Umeyama) mapping src onto dst. */
export function umeyama2(src: Pt[], dst: Pt[]): Sim2 {
  const n = src.length;
  let msx = 0, msy = 0, mdx = 0, mdy = 0;
  for (let i = 0; i < n; i++) {
    msx += src[i]![0]; msy += src[i]![1]; mdx += dst[i]![0]; mdy += dst[i]![1];
  }
  msx /= n; msy /= n; mdx /= n; mdy /= n;
  let a = 0, b = 0, varS = 0; // a = sum(x.x' + y.y'), b = sum(x.y' - y.x')
  for (let i = 0; i < n; i++) {
    const sx = src[i]![0] - msx, sy = src[i]![1] - msy, dx = dst[i]![0] - mdx, dy = dst[i]![1] - mdy;
    a += sx * dx + sy * dy;
    b += sx * dy - sy * dx;
    varS += sx * sx + sy * sy;
  }
  const th = Math.atan2(b, a);
  const c = Math.cos(th), s0 = Math.sin(th);
  const s = Math.hypot(a, b) / Math.max(varS, 1e-12);
  return { s, R: [[c, -s0], [s0, c]], t: [mdx - s * (c * msx - s0 * msy), mdy - s * (s0 * msx + c * msy)] };
}

export function applySim(T: Sim2, p: Pt): Pt {
  return [T.s * (T.R[0][0] * p[0] + T.R[0][1] * p[1]) + T.t[0], T.s * (T.R[1][0] * p[0] + T.R[1][1] * p[1]) + T.t[1]];
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

export function aperture(lm: Pt[], side: 'R' | 'L') {
  const [u, l, a, b] = APERTURE[side];
  return dist(lm[u]!, lm[l]!) / Math.max(dist(lm[a]!, lm[b]!), 1e-9);
}

/** the eyes seen squarely enough to say how open they are: on a turned head the far one is narrowed to nothing, and its
 * opening over its width runs away (3.2 for an eye that measures 0.6 on the near side) */
export function eyesInView(lm: Pt[]): Array<'R' | 'L'> {
  const width = (s: 'R' | 'L') => dist(lm[APERTURE[s][2]]!, lm[APERTURE[s][3]]!);
  const wide = Math.max(width('R'), width('L'));
  return (['R', 'L'] as const).filter((s) => width(s) > 0.6 * wide);
}

export interface LandmarkScores {
  nme: number; // mean error / interocular, all 468 mesh points
  regions: Record<string, number>;
  apertureErr: number | null; // mean |aperture(render) - aperture(photo)| over the eyes in view (ratio units)
  apertureRatio: number | null; // mean aperture(render) / aperture(photo)
  perPoint: number[];
}

/** Similarity-align the render landmarks to the photo's, then normalised errors overall and per region. */
export function landmarkScores(photo: Pt[], render: Pt[], opts: { skipEyes?: boolean } = {}): LandmarkScores {
  const n = Math.min(468, photo.length, render.length);
  const T = umeyama2(render.slice(0, n), photo.slice(0, n));
  const al = render.slice(0, n).map((p) => applySim(T, p));
  const iod = dist(photo[IOD[0]]!, photo[IOD[1]]!);
  const perPoint = al.map((p, i) => dist(p, photo[i]!) / iod);
  const regions: Record<string, number> = {};
  for (const [k, idx] of Object.entries(REGIONS)) {
    if (opts.skipEyes && (k === 'eyes' || k === 'upperLids')) continue;
    regions[k] = mean(idx.map((i) => perPoint[i]!));
  }
  let apertureErr: number | null = null, apertureRatio: number | null = null;
  if (!opts.skipEyes) {
    const sides = eyesInView(photo).filter((s) => eyesInView(render).includes(s));
    if (!sides.length) return { nme: mean(perPoint), regions, apertureErr, apertureRatio, perPoint };
    apertureErr = mean(sides.map((s) => Math.abs(aperture(render, s) - aperture(photo, s))));
    apertureRatio = mean(sides.map((s) => aperture(render, s) / Math.max(aperture(photo, s), 1e-9)));
  }
  return { nme: mean(perPoint), regions, apertureErr, apertureRatio, perPoint };
}

// ---- masks -----------------------------------------------------------------------------------------

/** Even-odd scanline fill of a polygon (pixel centres). */
export function polygonMask(w: number, h: number, poly: Pt[]): Uint8Array {
  const m = new Uint8Array(w * h);
  const xs: number[] = [];
  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [x1, y1] = poly[i]!, [x2, y2] = poly[j]!;
      if (y1 <= yc !== y2 <= yc) xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k]! - 0.5)), b = Math.min(w - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = a; x <= b; x++) m[y * w + x] = 1;
    }
  }
  return m;
}

export function discMask(w: number, h: number, c: Pt, r: number, into = new Uint8Array(w * h)) {
  for (let y = Math.max(0, Math.floor(c[1] - r)); y <= Math.min(h - 1, Math.ceil(c[1] + r)); y++)
    for (let x = Math.max(0, Math.floor(c[0] - r)); x <= Math.min(w - 1, Math.ceil(c[0] + r)); x++)
      if ((x + 0.5 - c[0]) ** 2 + (y + 0.5 - c[1]) ** 2 <= r * r) into[y * w + x] = 1;
  return into;
}

export function and(a: Uint8Array, b: Uint8Array) {
  return a.map((v, i) => v & b[i]!);
}

export function iou(a: Uint8Array, b: Uint8Array) {
  let i = 0, u = 0;
  for (let k = 0; k < a.length; k++) {
    if (a[k] && b[k]) i++;
    if (a[k] || b[k]) u++;
  }
  return u ? i / u : 0;
}

export const ovalMask = (w: number, h: number, lm: Pt[]) => polygonMask(w, h, FACE_OVAL.map((i) => lm[i]!));

// ---- colour ----------------------------------------------------------------------------------------

const toLin = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

export function linToLab(r: number, g: number, b: number): [number, number, number] {
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export const srgbToLab = (r: number, g: number, b: number) => linToLab(toLin(r), toLin(g), toLin(b));

/** Mean linear RGB inside a mask. */
export function meanLin(img: Img, mask: Uint8Array): [number, number, number] | null {
  let r = 0, g = 0, b = 0, n = 0;
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k]) continue;
    r += toLin(img.data[4 * k]!); g += toLin(img.data[4 * k + 1]!); b += toLin(img.data[4 * k + 2]!); n++;
  }
  return n ? [r / n, g / n, b / n] : null;
}

export const deltaE = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

export interface ColorScores {
  globalDE: number; // face-oval mean, before white balance (baked light + tone)
  regions: Record<string, number>; // per patch after von-Kries normalising the render's oval mean to the photo's
}

export function colorScores(photo: Img, pLm: Pt[], render: Img, rLm: Pt[]): ColorScores | null {
  const { w, h } = photo;
  const po = meanLin(photo, ovalMask(w, h, pLm)), ro = meanLin(render, ovalMask(w, h, rLm));
  if (!po || !ro) return null;
  const gain = po.map((v, i) => v / Math.max(ro[i]!, 1e-6));
  const iodP = dist(pLm[IOD[0]]!, pLm[IOD[1]]!), iodR = dist(rLm[IOD[0]]!, rLm[IOD[1]]!);
  const regions: Record<string, number> = {};
  for (const [name, patches] of Object.entries(COLOR_PATCHES)) {
    const pm = new Uint8Array(w * h), rm = new Uint8Array(w * h);
    for (const [i, r] of patches) {
      discMask(w, h, pLm[i]!, r * iodP, pm);
      discMask(w, h, rLm[i]!, r * iodR, rm);
    }
    const pc = meanLin(photo, pm), rc = meanLin(render, rm);
    if (pc && rc) regions[name] = deltaE(linToLab(...pc), linToLab(rc[0] * gain[0]!, rc[1] * gain[1]!, rc[2] * gain[2]!));
  }
  return { globalDE: deltaE(linToLab(...po), linToLab(...ro)), regions };
}

// ---- edges -----------------------------------------------------------------------------------------

/** CIELAB L* per pixel. */
export function lightness(img: Img): Float32Array {
  const L = new Float32Array(img.w * img.h);
  for (let k = 0; k < L.length; k++) L[k] = srgbToLab(img.data[4 * k]!, img.data[4 * k + 1]!, img.data[4 * k + 2]!)[0];
  return L;
}

/** Sobel gradient magnitude (L* units per pixel). */
export function gradient(L: Float32Array, w: number, h: number): Float32Array {
  const G = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = (dx: number, dy: number) => L[(y + dy) * w + x + dx]!;
      const gx = p(1, -1) + 2 * p(1, 0) + p(1, 1) - p(-1, -1) - 2 * p(-1, 0) - p(-1, 1);
      const gy = p(-1, 1) + 2 * p(0, 1) + p(1, 1) - p(-1, -1) - 2 * p(0, -1) - p(1, -1);
      G[y * w + x] = Math.hypot(gx, gy) / 8;
    }
  return G;
}

export function percentile(G: Float32Array, mask: Uint8Array, q: number) {
  const v: number[] = [];
  for (let k = 0; k < mask.length; k++) if (mask[k]) v.push(G[k]!);
  if (!v.length) return NaN;
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor(q * v.length))]!;
}

export interface EdgeScore {
  render: number; // steepest step of the band's L* profile across the band (L* per px)
  photo: number;
  hardEdge: number; // max(0, log2(render / photo)): 0 = no sharper than the photo, 1 = twice as sharp
}

/**
 * Profile across a roughly horizontal band: mean L* per 1-px bin of the coordinate perpendicular to `angle`
 * (the eye line), then the steepest central difference. Averaging along the band cancels pore/stubble texture,
 * so what remains is a coherent line running along the band (e.g. a texture seam above the lip).
 */
export function profileStep(L: Float32Array, w: number, mask: Uint8Array, angle: number, minPx = 5) {
  const s = -Math.sin(angle), c = Math.cos(angle);
  const sums = new Map<number, [number, number]>();
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k]) continue;
    const x = k % w, y = (k - x) / w;
    const b = Math.round(s * x + c * y);
    const e = sums.get(b) ?? [0, 0];
    e[0] += L[k]!; e[1]++;
    sums.set(b, e);
  }
  const bins = [...sums.keys()].sort((a, b) => a - b);
  let best = 0;
  for (const b of bins) {
    const lo = sums.get(b - 1), hi = sums.get(b + 1);
    if (!lo || !hi || lo[1] < minPx || hi[1] < minPx) continue;
    best = Math.max(best, Math.abs(hi[0] / hi[1] - lo[0] / lo[1]) / 2);
  }
  return best;
}

export function edgeScore(Lr: Float32Array, rMask: Uint8Array, rAngle: number, Lp: Float32Array, pMask: Uint8Array, pAngle: number, w: number): EdgeScore {
  const r = profileStep(Lr, w, rMask, rAngle), p = profileStep(Lp, w, pMask, pAngle);
  return { render: r, photo: p, hardEdge: Math.max(0, Math.log2(Math.max(r, 0.05) / Math.max(p, 0.05))) };
}

/** Angle of the eye line (outer corners) in image coordinates. */
export const eyeLineAngle = (lm: Pt[]) => Math.atan2(lm[IOD[1]]![1] - lm[IOD[0]]![1], lm[IOD[1]]![0] - lm[IOD[0]]![0]);

export function bandMasks(w: number, h: number, lm: Pt[]) {
  const lids = new Uint8Array(w * h);
  for (const poly of LID_BANDS) polygonMask(w, h, poly.map((i) => lm[i]!)).forEach((v, k) => (lids[k] = lids[k]! | v));
  return { lids, upperLip: polygonMask(w, h, UPPER_LIP_BAND.map((i) => lm[i]!)) };
}

// ---- structure -------------------------------------------------------------------------------------

/** Mean SSIM over 8x8 windows whose centre is in the mask (greyscale L*, range 100). */
export function ssimMasked(A: Float32Array, B: Float32Array, w: number, h: number, mask: Uint8Array, win = 8) {
  const C1 = (0.01 * 100) ** 2, C2 = (0.03 * 100) ** 2;
  let sum = 0, n = 0;
  for (let y = 0; y + win <= h; y += win / 2)
    for (let x = 0; x + win <= w; x += win / 2) {
      if (!mask[(y + win / 2) * w + x + win / 2]) continue;
      let ma = 0, mb = 0;
      for (let j = 0; j < win; j++) for (let i = 0; i < win; i++) { ma += A[(y + j) * w + x + i]!; mb += B[(y + j) * w + x + i]!; }
      const N = win * win;
      ma /= N; mb /= N;
      let va = 0, vb = 0, cov = 0;
      for (let j = 0; j < win; j++)
        for (let i = 0; i < win; i++) {
          const a = A[(y + j) * w + x + i]! - ma, b = B[(y + j) * w + x + i]! - mb;
          va += a * a; vb += b * b; cov += a * b;
        }
      va /= N - 1; vb /= N - 1; cov /= N - 1;
      sum += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      n++;
    }
  return n ? sum / n : NaN;
}

// ---- aggregation / comparison -----------------------------------------------------------------------

/** Metric direction: -1 lower is better, +1 higher is better. */
export function direction(key: string): 1 | -1 {
  return /iou|ssim/i.test(key) || /^hairqa\..*\.(coverage|mean)$/.test(key) ? 1 : -1;
}

export function flatten(o: unknown, prefix = '', out: Record<string, number> = {}) {
  if (typeof o === 'number') out[prefix] = o;
  else if (o && typeof o === 'object')
    for (const [k, v] of Object.entries(o)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

export function aggregate(rows: Array<Record<string, number>>) {
  const keys = new Set(rows.flatMap((r) => Object.keys(r)));
  const out: Record<string, number> = {};
  for (const k of keys) {
    const v = rows.map((r) => r[k]).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    if (v.length) out[k] = mean(v);
  }
  return out;
}

export interface Delta {
  key: string;
  a: number;
  b: number;
  delta: number;
  rel: number;
  status: 'better' | 'worse' | 'same' | 'REGRESSION';
}

/** Compare aggregate metrics A -> B. A change counts when |rel| >= tol (relative) and >= abs; worse by >= 2 tol is a regression. */
export function compare(a: Record<string, number>, b: Record<string, number>, tol = 0.03, abs = 1e-3): Delta[] {
  return Object.keys(a)
    .filter((k) => k in b)
    .sort()
    .map((key) => {
      const x = a[key]!, y = b[key]!, delta = y - x, rel = delta / Math.max(Math.abs(x), 1e-9);
      const good = direction(key) * delta;
      let status: Delta['status'] = 'same';
      if (Math.abs(rel) >= tol && Math.abs(delta) >= abs) status = good > 0 ? 'better' : Math.abs(rel) >= 2 * tol ? 'REGRESSION' : 'worse';
      return { key, a: x, b: y, delta, rel, status };
    });
}

// ---- open mouth (render only: the photos are closed-mouth) -----------------------------------------

export interface MouthScores {
  innerLift: number; // L* of the band just inside the opening above the vermilion's: inner lips/mouth should not
  // be lighter than the lips (a skin-coloured inner lip is); 0 = fine
}

export function mouthScores(img: Img, lm: Pt[], bandFrac = 0.04): MouthScores | null {
  const { w, h } = img;
  const iod = dist(lm[IOD[0]]!, lm[IOD[1]]!);
  const a = eyeLineAngle(lm);
  const down: Pt = [-Math.sin(a) * bandFrac * iod, Math.cos(a) * bandFrac * iod];
  const P = (idx: number[]) => idx.map((i) => lm[i]!);
  const shift = (pts: Pt[], s: number) => pts.map((p) => [p[0] + s * down[0], p[1] + s * down[1]] as Pt);
  const verm = polygonMask(w, h, [...P(UPPER_LIP_OUTER), ...P(UPPER_LIP_INNER).reverse()]);
  polygonMask(w, h, [...P(LOWER_LIP_OUTER), ...P(LOWER_LIP_INNER).reverse()]).forEach((v, k) => (verm[k] = verm[k]! | v));
  const band = polygonMask(w, h, [...P(UPPER_LIP_INNER), ...shift(P(UPPER_LIP_INNER), 1).reverse()]);
  polygonMask(w, h, [...P(LOWER_LIP_INNER), ...shift(P(LOWER_LIP_INNER), -1).reverse()]).forEach((v, k) => (band[k] = band[k]! | v));
  const lv = meanLin(img, verm), bv = meanLin(img, band);
  if (!lv || !bv) return null;
  return {
    innerLift: Math.max(0, linToLab(...bv)[0] - linToLab(...lv)[0]),
  };
}

/**
 * Background seen through the mouth: pixels of the key (background) colour inside box [x0, y0, x1, y1] that are
 * enclosed by the head, i.e. not connected (4-neighbour) to the image border through key-coloured pixels.
 * Rendered against magenta, these are holes at the back of the mouth interior. Returns the pixel count.
 */
export function enclosedKeyPx(img: Img, box: [number, number, number, number], isKey = magenta): number {
  const { w, h, data } = img;
  const key = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) key[k] = isKey(data[4 * k]!, data[4 * k + 1]!, data[4 * k + 2]!) ? 1 : 0;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (k: number) => {
    if (key[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const k = stack.pop()!;
    const x = k % w;
    if (x > 0) push(k - 1);
    if (x < w - 1) push(k + 1);
    if (k >= w) push(k - w);
    if (k < w * (h - 1)) push(k + w);
  }
  let n = 0;
  const [x0, y0, x1, y1] = box.map((v) => Math.round(v));
  for (let y = Math.max(0, y0!); y < Math.min(h, y1!); y++)
    for (let x = Math.max(0, x0!); x < Math.min(w, x1!); x++) if (key[y * w + x] && !seen[y * w + x]) n++;
  return n;
}

/** Magenta (and magenta blended into antialiased edges), the suite's mouth-hole background. */
export function magenta(r: number, g: number, b: number) {
  return r - g > 90 && b - g > 90;
}

/** Per-image hair numbers from hair.py (face units: IOD, heights above the brow line). */
export interface HairNumbers {
  hairline: Record<string, number | null>; // keyed by x offset ('-0.6' .. '0.6')
  top: Record<string, number | null>;
  beard: Record<string, number>; // patch coverage 0..1 (moustache, chin, jaw, cheekLow, cheekHigh)
  colors?: Record<string, { lab: number[] } | null>; // median CIELAB of hair pixels per region
  realism?: Record<string, RealismStats | number | null>; // per region (hair.py realism()), plus beardEdgeWidth (IOD)
}

/** hair.py realism() statistics for one hair region (owyn-9ah.27). */
export interface RealismStats {
  coh: number; // structure-tensor coherence
  ori: number[]; // orientation histogram (8 bins, face frame)
  bands: number[]; // band-pass energy shares, 4 octaves
  lbp: number[]; // uniform LBP histogram (10 bins)
  cv: number; // luminance coefficient of variation
  hiFrag: number; // highlight blobs per highlight area
  hiRatio?: number; // p99 / median luminance (owyn-9ah.42)
  hiFrac2x?: number; // share of pixels above 2 x the median luminance
}

export const REALISM_REGIONS = ['scalp', 'beard', 'moustache', 'brows'] as const;

const chi2 = (a: number[], b: number[]) => 0.5 * a.reduce((s, x, i) => s + (x - b[i]!) ** 2 / (x + b[i]! + 1e-9), 0);

/** Photo vs render realism errors per region (0 = same statistics): coh |delta|, ori half-L1 (0..1), tex chi-square of
 * band energies + LBP, cv |delta|, hi |log2 ratio| of highlight fragmentation; edge: |log2| beard-edge width ratio;
 * realism: mean of the region errors present (a single trend number; the parts tell what moved). */
export function realismScores(photo: HairNumbers['realism'], render: HairNumbers['realism']): Record<string, number> {
  const out: Record<string, number> = {};
  if (!photo || !render) return out;
  const parts: number[] = [];
  for (const r of REALISM_REGIONS) {
    const p = photo[r] as RealismStats | null | undefined, q = render[r] as RealismStats | null | undefined;
    if (!p || !q || typeof p !== 'object' || typeof q !== 'object') continue;
    const e = {
      coh: Math.abs(p.coh - q.coh),
      ori: 0.5 * p.ori.reduce((s, x, i) => s + Math.abs(x - q.ori[i]!), 0),
      tex: chi2([...p.bands, ...p.lbp], [...q.bands, ...q.lbp]),
      cv: Math.abs(p.cv - q.cv),
      hi: Math.abs(Math.log2((q.hiFrag + 1e-3) / (p.hiFrag + 1e-3))),
    };
    for (const [k, v] of Object.entries(e)) out[`${r}.${k}`] = v;
    // highlight energy vs the photo (owyn-9ah.42), outside the realism sum: |log2| p99/median ratio, excess 2x share
    if (p.hiRatio && q.hiRatio) out[`${r}.hiEnergy`] = Math.abs(Math.log2(q.hiRatio / p.hiRatio));
    if (p.hiFrac2x !== undefined && q.hiFrac2x !== undefined) out[`${r}.hiExcess`] = Math.max(0, q.hiFrac2x - p.hiFrac2x);
    parts.push(e.coh + e.ori + e.tex + e.cv + 0.25 * e.hi);
  }
  const pw = photo.beardEdgeWidth, rw = render.beardEdgeWidth;
  if (typeof pw === 'number' && typeof rw === 'number' && pw > 0 && rw > 0) out.beardEdge = Math.abs(Math.log2(rw / pw));
  if (parts.length) out.realism = mean(parts);
  return out;
}

export interface HairScores {
  hairlineErr?: number; // |hairline/top ratio| difference, mean over x offsets present in both (pose-robust)
  beardCoverageErr?: number; // mean |coverage difference| over beard patches
  [realism: `real.${string}`]: number | undefined; // realismScores(), prefixed
  [colour: `colorDE.${string}`]: number | undefined; // hair colour delta E per region
}

/** Hairline and beard-coverage agreement between a photo and a render (lower is better). */
export function hairScores(photo: HairNumbers | null, render: HairNumbers | null): HairScores | null {
  if (!photo || !render) return null;
  const out: HairScores = {};
  const diffs: number[] = [];
  for (const [x, hp] of Object.entries(photo.hairline)) {
    const hr = render.hairline[x], tp = photo.top[x], tr = render.top[x];
    if (hp == null || hr == null || !tp || !tr) continue;
    diffs.push(Math.abs(hp / tp - hr / tr));
  }
  if (diffs.length) out.hairlineErr = mean(diffs);
  const bk = Object.keys(photo.beard).filter((k) => k in render.beard);
  if (bk.length) out.beardCoverageErr = mean(bk.map((k) => Math.abs(photo.beard[k]! - render.beard[k]!)));
  for (const [k, v] of Object.entries(realismScores(photo.realism, render.realism))) out[`real.${k}`] = v;
  // hair colour (owyn-9ah.42): CIELAB delta E of the median hair colour per region
  for (const r of ['scalp', 'beard', 'moustache'] as const) {
    const a = photo.colors?.[r]?.lab, b = render.colors?.[r]?.lab;
    if (a && b) out[`colorDE.${r}`] = deltaE(a, b);
  }
  return out;
}
