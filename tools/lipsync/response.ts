// How MediaPipe sees our head's mouth: a smooth model (kernel ridge regression) from the lip channels to its readings,
// from clay renders of random mouths, so the fit (fit.ts) can compare our mouth with Owyn's without rendering.
// Usage: npx tsx tools/lipsync/response.ts sample <head.glb> [n] [name]   (renders, measures, writes
//   ~/.cache/owyn-ai/fit/<name>.json; name: `response`, the a10 model the table was fitted with, or `response-b5` for flow.ts)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Measures } from '../overlay/measure.ts';
import { renderFaces } from './face.ts';

export const CACHE = `${homedir()}/.cache/owyn-ai/fit`;
export const PYTHON = `${homedir()}/.cache/owyn-ai/likeness-py/bin/python`;
/** a head's lip channels, as the driver applies them */
export const KEYS = ['jawOpen', 'lipRound', 'mouthPucker', 'lipSpread', 'lipFlare', 'lipUpperUp', 'lipLowerDown', 'lipClosed', 'lipTuck', 'lipDrop', 'lipArch', 'lipCover', 'mouthSmileLeft', 'mouthFrownLeft'] as const;
export const FEATURES = ['gap', 'width', 'outer', 'up', 'chin', 'jawOpen', 'mouthPucker', 'mouthRollLower', 'mouthRollUpper', 'mouthPressLeft', 'mouthSmileLeft', 'mouthFunnel', 'corner', 'upper', 'lower'] as const;
export type Feature = (typeof FEATURES)[number];
export type Row = { t: number; bs: Record<string, number>; rot: number[]; pos: number[]; cornerL: number[]; cornerR: number[]; browL: number; browR: number; browIn: number } & Record<'gap' | 'width' | 'outer' | 'up' | 'chin' | 'corner' | 'upper' | 'lower', number>;
/** the same features from what the overlay measured (mm on the head, up is positive): in units of the inner eye corners' distance */
export const EYE_MM = 34;
export const featuresOfOverlay = (mm: Measures, bs: Record<string, number>): number[] => {
  const d: Partial<Record<Feature, number>> = { gap: mm.lipGap, width: mm.width, outer: mm.upperLip - mm.lowerLip, up: -mm.upperLip, chin: -mm.chin, corner: mm.cornerUp, upper: mm.upperLip, lower: mm.lowerLip };
  return FEATURES.map((f) => (f in d ? d[f]! / EYE_MM : bs[f]!));
};
export const featuresOf = (r: Row) => FEATURES.map((f) => (f in r ? (r as never as Record<string, number>)[f]! : r.bs[f]!));

export function measureFaces(head: string, weights: Array<Record<string, number>>, name: string): Promise<Array<Row | null>> {
  return renderFaces(head, weights, `${CACHE}/${name}`).then(() => {
    execFileSync(PYTHON, ['tools/lipsync/reference.py', `${CACHE}/${name}`, `${CACHE}/${name}.json`], { stdio: ['ignore', 'inherit', 'ignore'] });
    return JSON.parse(readFileSync(`${CACHE}/${name}.json`, 'utf8'));
  });
}

// lengths over which the readings change: the jaw matters most near shut
const SCALE = [0.25, 1, 1, 1.4, 1, 1.2, 1.2, 0.8, 0.8, 1.2, 1.2, 1.2, 1.2, 1.2];
const kernel = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let d = 0; // a model made before a key existed doesn't know it
  for (let i = 0; i < a.length; i++) d += ((a[i]! - b[i]!) / SCALE[i]!) ** 2;
  return 1 / (1 + d / 2); // rational quadratic: smooth, with long tails
};
export const vectorOf = (w: Record<string, number>) => KEYS.map((k) => Math.min(1, w[k] ?? 0));

export type Response = { x: number[][]; alpha: number[][]; mean: number[]; neutral: number[] };
export const loadResponse = (name = 'response'): Response => JSON.parse(readFileSync(`${CACHE}/${name}.json`, 'utf8'));
export function predict(m: Response, v: number[]): number[] {
  const out = m.mean.slice();
  for (let i = 0; i < m.x.length; i++) {
    const k = kernel(m.x[i]!, v);
    const a = m.alpha[i]!;
    for (let f = 0; f < out.length; f++) out[f]! += k * a[f]!;
  }
  return out;
}

/** solves (K + l I) A = Y by Cholesky */
export function train(x: number[][], y: number[][], noise = 0.01): Omit<Response, 'neutral'> {
  const n = x.length;
  const mean = y[0]!.map((_, f) => y.reduce((s, r) => s + r[f]!, 0) / n);
  const L = x.map((a, i) => Float64Array.from({ length: n }, (_, j) => kernel(a, x[j]!) + (i === j ? noise : 0)));
  for (let j = 0; j < n; j++) {
    for (let i = j; i < n; i++) {
      let s = L[i]![j]!;
      for (let k = 0; k < j; k++) s -= L[i]![k]! * L[j]![k]!;
      L[i]![j] = i === j ? Math.sqrt(s) : s / L[j]![j]!;
    }
  }
  const alpha = x.map(() => new Array<number>(mean.length).fill(0));
  mean.forEach((m, f) => {
    const z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = y[i]![f]! - m;
      for (let k = 0; k < i; k++) s -= L[i]![k]! * z[k]!;
      z[i] = s / L[i]![i]!;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = z[i]!;
      for (let k = i + 1; k < n; k++) s -= L[k]![i]! * alpha[k]![f]!;
      alpha[i]![f] = s / L[i]![i]!;
    }
  });
  return { x, alpha, mean };
}

/** sometimes moves both corners of `w` out or down as well */
export function corners(w: Record<string, number>, rnd: () => number) {
  if (rnd() < 0.4) w.mouthSmileLeft = w.mouthSmileRight = 0.1 + 0.7 * rnd();
  if (rnd() < 0.4) w.mouthFrownLeft = w.mouthFrownRight = 0.8 * rnd();
}

/** `n` mouths anywhere the lip channels go (the first ten at rest), and the random numbers they came from */
export function randomMouths(n: number): [Array<Record<string, number>>, () => number] {
  let seed = 1;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const mouths = Array.from({ length: n }, (_, i) => {
    const w: Record<string, number> = { mouthSmileLeft: 0.1, mouthSmileRight: 0.1 };
    if (i < 10) return w; // the face at rest
    w.jawOpen = 0.6 * rnd() ** 1.6;
    // a few lip actions at a time, as in speech
    for (const k of KEYS.slice(1)) if (!/Left$/.test(k) && rnd() < 0.35) w[k] = rnd() * (k === 'mouthPucker' ? 0.6 : 1);
    // the arch goes with rounding, never with shut lips
    if (w.lipArch && !w.lipRound) w.lipRound = rnd();
    if (w.lipClosed) delete w.lipArch;
    if (w.lipClosed) w.lipSeal = Math.min(1, w.lipClosed * w.jawOpen / 0.4);
    corners(w, rnd);
    return w;
  });
  return [mouths, rnd];
}

if (process.argv[2] === 'sample') {
  const head = process.argv[3]!;
  const n = Number(process.argv[4] ?? 1500);
  const name = process.argv[5] ?? 'response';
  const [weights] = randomMouths(n);
  const rows = await measureFaces(head, weights, `${name}-frames`);
  const ok = rows.flatMap((r, i) => (r ? [{ x: vectorOf(weights[i]!), y: featuresOf(r) }] : []));
  const test = ok.filter((_, i) => i % 8 === 7);
  const fit = train(ok.filter((_, i) => i % 8 !== 7).map((r) => r.x), ok.filter((_, i) => i % 8 !== 7).map((r) => r.y));
  console.table(Object.fromEntries(FEATURES.map((f, k) => {
    const m = test.reduce((s, r) => s + r.y[k]!, 0) / test.length;
    const ss = test.reduce((s, r) => s + (r.y[k]! - m) ** 2, 0);
    const se = test.reduce((s, r) => s + (r.y[k]! - predict({ ...fit, neutral: [] }, r.x)[k]!) ** 2, 0);
    return [f, { sd: +Math.sqrt(ss / test.length).toFixed(3), rmse: +Math.sqrt(se / test.length).toFixed(3), r2: +(1 - se / ss).toFixed(2) }];
  })));
  writeFileSync(`${CACHE}/${name}.json`, JSON.stringify({ ...train(ok.map((r) => r.x), ok.map((r) => r.y)), neutral: featuresOf(rows[0]!) }));
}
