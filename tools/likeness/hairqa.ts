// Hair-quality metrics on clay-skin renders with the shipped hair (owyn-9ah.42; docs/art/likeness-tests.md
// "Hair quality"). Every input here is a render (clay skin, synthetic hair atlas) or numbers: no photo pixels.
// Scale: `mmPx` millimetres per pixel at the head (the suite's cameras know it). Hair is found by differencing the
// render with hair against the same view with all hair hidden (`hairMask`), so the clay colour never matters.
import type { Img, Pt } from './metrics';

/** 1 where the two renders differ (summed |dRGB| > thr): the pixels hair covers. */
export function hairMask(withHair: Img, bald: Img, thr = 24): Uint8Array {
  const m = new Uint8Array(withHair.w * withHair.h);
  for (let k = 0; k < m.length; k++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d += Math.abs(withHair.data[4 * k + c]! - bald.data[4 * k + c]!);
    m[k] = d > thr ? 1 : 0;
  }
  return m;
}

/** Relative luminance (linear, 0..1) per pixel. */
export function luminance(img: Img): Float32Array {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const Y = new Float32Array(img.w * img.h);
  for (let k = 0; k < Y.length; k++) Y[k] = 0.2126 * lin(img.data[4 * k]!) + 0.7152 * lin(img.data[4 * k + 1]!) + 0.0722 * lin(img.data[4 * k + 2]!);
  return Y;
}

/** Box mean of `a` with radius r px (summed-area table); out-of-image samples are left out. */
export function boxMean(a: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  const S = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += a[y * w + x]!;
      S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1]! + row;
    }
  }
  const out = new Float32Array(w * h);
  const R = Math.max(0, Math.round(r));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
      const s = S[y1 * (w + 1) + x1]! - S[y0 * (w + 1) + x1]! - S[y1 * (w + 1) + x0]! + S[y0 * (w + 1) + x0]!;
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Binary dilation (op 'max') or erosion ('min') with a square of radius r px (two box passes). */
export function morph(m: Uint8Array, w: number, h: number, r: number, op: 'max' | 'min'): Uint8Array {
  const b = boxMean(m, w, h, r);
  const out = new Uint8Array(m.length);
  for (let k = 0; k < m.length; k++) out[k] = op === 'max' ? (b[k]! > 1e-6 ? 1 : 0) : b[k]! > 1 - 1e-6 ? 1 : 0;
  return out;
}

/** 4-connected components of a binary mask: label per pixel (0 = background) and component sizes (index = label). */
export function components(m: Uint8Array, w: number, h: number): { label: Int32Array; size: number[] } {
  const label = new Int32Array(m.length);
  const size = [0];
  const stack: number[] = [];
  for (let k = 0; k < m.length; k++) {
    if (!m[k] || label[k]) continue;
    const id = size.length;
    let n = 0;
    label[k] = id;
    stack.push(k);
    while (stack.length) {
      const p = stack.pop()!;
      n++;
      const x = p % w, y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && m[q] && !label[q]) {
          label[q] = id;
          stack.push(q);
        }
      }
    }
    size.push(n);
  }
  return { label, size };
}

/** Fills the holes of a binary mask (background not connected to the image border). */
export function fillHoles(m: Uint8Array, w: number, h: number): Uint8Array {
  const bg = new Uint8Array(m.length);
  for (let k = 0; k < m.length; k++) bg[k] = m[k] ? 0 : 1;
  const { label } = components(bg, w, h);
  const outside = new Set<number>();
  for (let x = 0; x < w; x++) outside.add(label[x]!).add(label[(h - 1) * w + x]!);
  for (let y = 0; y < h; y++) outside.add(label[y * w]!).add(label[y * w + w - 1]!);
  const out = new Uint8Array(m.length);
  for (let k = 0; k < m.length; k++) out[k] = m[k] || (label[k] && !outside.has(label[k]!)) ? 1 : 0;
  return out;
}

export interface Uniformity {
  cv: Record<string, number>; // coefficient of variation of window coverage, keyed by window size ('2', '5', '15' mm)
  coverage: number; // mean hair coverage over the interior
  gapMm2: number; // largest connected uncovered patch inside the interior, mm²
}

/**
 * Coverage uniformity of `hair` inside `region`: the region's hair envelope (hair closed over `closeMm`, enclosed holes
 * of any size filled, so bald patches count) eroded by 2 mm;
 * coverage = box mean of the hair mask in windows of 2, 5 and 15 mm whose centre lies in that interior (grid step half
 * a window); CV = std / mean. Null if the interior is too small for a 15 mm window. With `body`, the envelope starts
 * from the hair's mass only (hair where a 2 mm radius is at least 40 % hair): the sparse fine hairs in front of the
 * hairline don't pull the forehead's skin into it (owyn-9ah.86).
 */
export function coverageUniformity(hair: Uint8Array, region: Uint8Array, w: number, h: number, mmPx: number, closeMm = 6, body = false): Uniformity | null {
  const inR = new Uint8Array(hair.length);
  for (let k = 0; k < inR.length; k++) inR[k] = hair[k]! & region[k]!;
  const rc = closeMm / mmPx;
  let mass = inR;
  if (body) {
    const near = boxMean(inR, w, h, 2 / mmPx);
    mass = Uint8Array.from(inR, (v, k) => (v && near[k]! >= 0.4 ? 1 : 0));
  }
  let env = morph(morph(mass, w, h, rc, 'max'), w, h, rc, 'min');
  env = fillHoles(env, w, h);
  for (let k = 0; k < env.length; k++) env[k] = env[k]! & region[k]!;
  env = morph(env, w, h, 2 / mmPx, 'min');
  let n = 0, cov = 0;
  for (let k = 0; k < env.length; k++) if (env[k]) { n++; cov += hair[k]!; }
  if (n * mmPx * mmPx < 15 * 15) return null;
  const cv: Record<string, number> = {};
  for (const mm of [2, 5, 15]) {
    const r = mm / 2 / mmPx;
    const B = boxMean(hair, w, h, r);
    const step = Math.max(1, Math.round(r));
    const vals: number[] = [];
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (env[y * w + x]) vals.push(B[y * w + x]!);
    if (vals.length < 3) continue;
    const mu = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / vals.length);
    cv[String(mm)] = mu > 0 ? sd / mu : 0;
  }
  // a gap is skin with (almost) no hair within 1 mm, not the space between neighbouring strands
  const near = boxMean(hair, w, h, 0.5 / mmPx);
  const gaps = new Uint8Array(hair.length);
  for (let k = 0; k < gaps.length; k++) gaps[k] = env[k] && near[k]! < 0.1 ? 1 : 0;
  const { size } = components(gaps, w, h);
  return { cv, coverage: cov / n, gapMm2: Math.max(0, ...size.slice(1)) * mmPx * mmPx };
}

export interface Highlights {
  ratio: number; // p99 / median luminance of hair pixels
  frac2x: number; // share of hair pixels brighter than 2 x the median
  peakMean: number; // max / mean luminance
}

/** Highlight energy of the hair pixels (linear luminance). */
export function highlightEnergy(Y: Float32Array, hair: Uint8Array): Highlights | null {
  const v: number[] = [];
  for (let k = 0; k < Y.length; k++) if (hair[k]) v.push(Y[k]!);
  if (v.length < 50) return null;
  v.sort((a, b) => a - b);
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * v.length))]!;
  const med = Math.max(q(0.5), 1e-6);
  const mu = v.reduce((a, b) => a + b, 0) / v.length;
  return { ratio: q(0.99) / med, frac2x: v.filter((x) => x > 2 * med).length / v.length, peakMean: v[v.length - 1]! / Math.max(mu, 1e-6) };
}

/**
 * Sparkle: isolated highlight specks per cm² of hair. A speck is a connected set of hair pixels at least `dL` L*
 * brighter than their 1.5 mm neighbourhood and above the hair's 80th percentile, no larger than 1 mm²; a highlight
 * band (a large connected bright area) is not sparkle.
 */
export function sparkle(L: Float32Array, hair: Uint8Array, w: number, h: number, mmPx: number, dL = 12): number | null {
  let nHair = 0;
  const vals: number[] = [];
  for (let k = 0; k < L.length; k++) if (hair[k]) { nHair++; vals.push(L[k]!); }
  if (nHair * mmPx * mmPx < 25) return null;
  vals.sort((a, b) => a - b);
  const p80 = vals[Math.floor(0.8 * vals.length)]!;
  const B = boxMean(L, w, h, 1.5 / mmPx);
  const bright = new Uint8Array(L.length);
  for (let k = 0; k < L.length; k++) bright[k] = hair[k] && L[k]! > p80 && L[k]! - B[k]! > dL ? 1 : 0;
  const { size } = components(bright, w, h);
  const maxPx = 1 / (mmPx * mmPx);
  const specks = size.slice(1).filter((s) => s <= maxPx).length;
  return specks / ((nHair * mmPx * mmPx) / 100);
}

export interface Continuity {
  mean: number; // mean coverage along the path
  dip: number; // 1 - min / median of the coverage profile (smoothed over 2 mm)
  gaps: number; // runs below half the median coverage longer than 2 mm
}

/** Hair coverage along a polyline (px) in discs of `rMm`, every 0.5 mm: the sideburn from the temple to the jaw. Each
 * step takes its best disc within `reachMm` to either side: a band of skin all the way across is a gap, hair that runs
 * a few mm beside the line (which follows the face's outline, partly over the ear) is not. */
export function pathContinuity(hair: Uint8Array, w: number, h: number, path: Pt[], mmPx: number, rMm = 3, reachMm = 0): Continuity | null {
  const B = boxMean(hair, w, h, rMm / mmPx);
  const prof: number[] = [];
  const stepPx = 0.5 / mmPx;
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [path[i]!, path[i + 1]!];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 0; s < len; s += stepPx) {
      const x = Math.round(a[0] + ((b[0] - a[0]) * s) / len), y = Math.round(a[1] + ((b[1] - a[1]) * s) / len);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      let best = B[y * w + x]!;
      for (let o = -reachMm; o <= reachMm; o++) {
        const u = x + Math.round(o / mmPx);
        if (u >= 0 && u < w) best = Math.max(best, B[y * w + u]!);
      }
      prof.push(best);
    }
  }
  if (prof.length < 10) return null;
  const k = Math.max(1, Math.round(2 / 0.5 / 2));
  const sm = prof.map((_, i) => {
    const seg = prof.slice(Math.max(0, i - k), i + k + 1);
    return seg.reduce((a, b) => a + b, 0) / seg.length;
  });
  const sorted = [...sm].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)]!;
  let gaps = 0, run = 0;
  for (const v of sm) {
    if (v < 0.5 * med) run++;
    else { if (run * 0.5 > 2) gaps++; run = 0; }
  }
  if (run * 0.5 > 2) gaps++;
  return { mean: prof.reduce((a, b) => a + b, 0) / prof.length, dip: med > 0 ? 1 - sorted[0]! / med : 1, gaps };
}

export interface Flicker {
  flicker: number; // mean |frame-to-frame change of the high-pass L*| over hair pixels (L* units)
  motion: number; // same for the low-pass L* (coherent movement)
  ratio: number; // flicker / (motion + flicker): 1 = all shimmer, 0 = all smooth motion
}

/**
 * Temporal stability of a frame sequence (same size, consecutive): split L* into a 1.5 mm box low-pass and the
 * high-pass rest; average the absolute frame-to-frame differences of each over pixels that are hair in both frames.
 */
export function temporalFlicker(frames: Float32Array[], masks: Uint8Array[], w: number, h: number, mmPx: number): Flicker | null {
  if (frames.length < 2) return null;
  const lo = frames.map((L) => boxMean(L, w, h, 1.5 / mmPx));
  let hf = 0, lf = 0, n = 0;
  for (let t = 1; t < frames.length; t++) {
    const [A, B, la, lb, ma, mb] = [frames[t - 1]!, frames[t]!, lo[t - 1]!, lo[t]!, masks[t - 1]!, masks[t]!];
    for (let k = 0; k < A.length; k++) {
      if (!ma[k] || !mb[k]) continue;
      hf += Math.abs(B[k]! - lb[k]! - (A[k]! - la[k]!));
      lf += Math.abs(lb[k]! - la[k]!);
      n++;
    }
  }
  if (!n) return null;
  return { flicker: hf / n, motion: lf / n, ratio: hf / (hf + lf + 1e-9) };
}

export interface Shape {
  /** hair seen outside the bare head's silhouette, cm² */
  silhouetteCm2: number;
  /** that area per length of the head's outline: how far the hair stands off on average, mm */
  volumeMm: number;
  /** lowest hair below the top of the head, mm */
  dropMm: number;
  /** widest row of hair over the widest row of the head */
  widthRatio: number;
}

/** Silhouette of long hair against the bare head (`head` = 1 where the render without hair is not background). */
export function hairShape(hair: Uint8Array, head: Uint8Array, w: number, h: number, mmPx: number): Shape | null {
  let outside = 0, outline = 0, top = h, low = -1, hairW = 0, headW = 0;
  for (let y = 0; y < h; y++) {
    let a = w, b = -1, c = w, d = -1;
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (head[k]) {
        top = Math.min(top, y);
        (c = Math.min(c, x)), (d = x);
        if (x === 0 || y === 0 || x === w - 1 || !head[k - 1] || !head[k + 1] || !head[k - w]) outline++;
      }
      if (hair[k]) {
        low = y;
        (a = Math.min(a, x)), (b = x);
        if (!head[k]) outside++;
      }
    }
    hairW = Math.max(hairW, b - a + 1);
    headW = Math.max(headW, d - c + 1);
  }
  if (!outline || low < 0) return null;
  return { silhouetteCm2: (outside * mmPx * mmPx) / 100, volumeMm: (outside / outline) * mmPx, dropMm: (low - top) * mmPx, widthRatio: hairW / headW };
}

/**
 * How much the strands turn within a coil's width: 1 - the coherence of the luminance gradients' orientation over
 * windows of `windowMm`, on hair pixels. Straight locks are near 0, curls and coils clearly higher.
 */
export function curlReadability(L: ArrayLike<number>, hair: Uint8Array, w: number, h: number, mmPx: number, windowMm = 16): number | null {
  const n = w * h;
  const xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      if (!hair[k] || !hair[k - 1] || !hair[k + 1] || !hair[k - w] || !hair[k + w]) continue;
      const gx = L[k + 1]! - L[k - 1]!, gy = L[k + w]! - L[k - w]!;
      xx[k] = gx * gx;
      yy[k] = gy * gy;
      xy[k] = gx * gy;
    }
  }
  const r = windowMm / 2 / mmPx;
  const [a, b, c] = [boxMean(xx, w, h, r), boxMean(yy, w, h, r), boxMean(xy, w, h, r)];
  let sum = 0, weight = 0;
  for (let k = 0; k < n; k++) {
    if (!hair[k]) continue;
    const e = a[k]! + b[k]!;
    sum += Math.hypot(a[k]! - b[k]!, 2 * c[k]!);
    weight += e;
  }
  return weight > 0 ? 1 - sum / weight : null;
}
