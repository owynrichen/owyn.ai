// How the mouth moves over time, ours against Owyn's (docs/architecture/lipsync-spec.md 4.3): his reading of the script
// through our client on the same audio and alignment, read as MediaPipe would read our head (response.ts), then the same
// temporal measurements on both curves: speed, smoothness, stillness, strokes, spectrum, lead and shape.
// Usage: npx tsx tools/lipsync/flow.ts [--profiles owyn,generic] [--model response-b11] [--opts '{"smoothMs":18}'] [--json <file>]
//   --render <head.glb>: measure clay renders of the whole reading instead of using the model (minutes)
// Inputs are private (fit.ts); only the aggregates printed here may leave the machine.
import { writeFileSync } from 'node:fs';
import { DEFAULT_LIPSYNC, type LipSyncOptions } from '../../src/lipsync.ts';
import { PROFILES } from '../../src/lipprofile.ts';
import { drive, loadReading, ours, type Reading } from './fit.ts';
import { FEATURES, featuresOf, loadResponse, measureFaces, type Feature } from './response.ts';

const EYE_MM = 34;
/** what a front view measures well on both faces; mm for the distances, 0..1 for the blendshapes */
export const CHANNELS = ['gap', 'chin', 'width', 'mouthPucker'] as const satisfies Feature[];
const unit = (f: Feature) => (f === 'gap' || f === 'chin' || f === 'width' || f === 'up' || f === 'outer' || f === 'corner' ? EYE_MM : 100);
const RATE = 60;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? NaN;

/** onto an even 60 Hz clock, then a zero-phase Gaussian low-pass (-3 dB at `hz`): the same for both faces */
export function even(t: number[], y: number[], hz = 9): number[] {
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i / RATE <= t.at(-1)!; i++) {
    const x = i / RATE;
    while (j < t.length - 2 && t[j + 1]! < x) j++;
    const u = Math.max(0, Math.min(1, (x - t[j]!) / (t[j + 1]! - t[j]!)));
    out.push(y[j]! + (y[j + 1]! - y[j]!) * u);
  }
  const s = (0.1325 / hz) * RATE;
  const n = Math.ceil(3 * s);
  const k = Array.from({ length: 2 * n + 1 }, (_, i) => Math.exp(-((i - n) ** 2) / (2 * s * s)));
  const sum = k.reduce((a, b) => a + b, 0);
  return out.map((_, i) => k.reduce((a, w, d) => a + w * out[Math.max(0, Math.min(out.length - 1, i + d - n))]!, 0) / sum);
}
const diff = (y: number[]) => y.map((_, i) => ((y[Math.min(y.length - 1, i + 1)]! - y[Math.max(0, i - 1)]!) * RATE) / 2);

/** share of the movement's power (of the velocity) in bands, Hz */
function spectrum(runs: number[][]): Record<string, number> {
  const bands: Array<[string, number, number]> = [['0-2', 0.3, 2], ['2-4', 2, 4], ['4-6', 4, 6], ['6-10', 6, 10]];
  const p = bands.map(() => 0);
  for (const y of runs) {
    const m = mean(y);
    for (let f = 0.3; f < 10; f += 0.1) {
      let a = 0, b = 0;
      y.forEach((v, i) => { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / y.length); a += (v - m) * w * Math.cos((2 * Math.PI * f * i) / RATE); b += (v - m) * w * Math.sin((2 * Math.PI * f * i) / RATE); });
      const k = bands.findIndex(([, lo, hi]) => f >= lo && f < hi);
      if (k >= 0) p[k]! += (a * a + b * b) / y.length;
    }
  }
  const total = p.reduce((x, y) => x + y, 0);
  return Object.fromEntries(bands.map(([n], i) => [n, p[i]! / total]));
}

/** movements between turning points of at least `least` (a landmark's jitter is smaller) */
export function strokes(y: number[], v: number[], least: number) {
  const turns: number[] = [0];
  let dir = 0;
  let ext = 0;
  for (let i = 1; i < y.length; i++) {
    if (dir >= 0 && y[i]! > y[ext]!) { ext = i; if (!dir && y[i]! - y[turns[0]!]! > least) dir = 1; } else if (dir <= 0 && y[i]! < y[ext]!) { ext = i; if (!dir && y[turns[0]!]! - y[i]! > least) dir = -1; } else if (dir && Math.abs(y[i]! - y[ext]!) > least) { turns.push(ext); dir = -dir; ext = i; }
  }
  if (dir) turns.push(ext);
  return turns.slice(1).map((b, i) => {
    const a = turns[i]!;
    const amp = Math.abs(y[b]! - y[a]!);
    const seg = v.slice(a, b + 1).map(Math.abs);
    const s = (b - a) / RATE;
    const top = Math.max(...seg);
    // the moving part of it: how long it takes from 10 % to 90 % of the way
    const at = (f: number) => { for (let k = a; k <= b; k++) if (Math.abs(y[k]! - y[a]!) >= f * amp) return k; return b; };
    return { amp, s, top, rise: (at(0.9) - at(0.1)) / RATE, peakiness: (top * s) / amp };
  }).filter((x) => x.s > 0);
}

/** spectral arc length (Balasubramanian 2012) of a speed profile: nearer 0 = smoother */
function sparc(v: number[]): number {
  const N = 512;
  const mag: number[] = [];
  const df = RATE / N;
  for (let k = 0; k * df <= 10; k++) {
    let a = 0, b = 0;
    v.forEach((x, i) => { const w = (2 * Math.PI * k * i) / N; a += Math.abs(x) * Math.cos(w); b += Math.abs(x) * Math.sin(w); });
    mag.push(Math.hypot(a, b));
  }
  const top = mag[0] || 1;
  let s = 0;
  for (let k = 1; k < mag.length; k++) s += Math.hypot(1 / (mag.length - 1), (mag[k]! - mag[k - 1]!) / top);
  return -s;
}

function corr(a: number[], b: number[]): number {
  const [x, y] = [mean(a), mean(b)];
  return mean(a.map((v, i) => (v - x) * (b[i]! - y))) / (sd(a) * sd(b) || 1);
}

/** mean distance after warping time by up to 100 ms, in his standard deviations (each line z-scored on its own mean) */
function dtw(a: number[], b: number[]): number {
  const [ma, sa, mb, sb] = [mean(a), sd(a) || 1, mean(b), sd(b) || 1];
  const x = a.map((v) => (v - ma) / sa);
  const y = b.map((v) => (v - mb) / sb);
  const w = Math.round(0.1 * RATE);
  let prev = new Map<number, [number, number]>([[-1, [0, 0]]]);
  for (let i = 0; i < x.length; i++) {
    const row = new Map<number, [number, number]>();
    for (let j = Math.max(0, i - w); j <= Math.min(y.length - 1, i + w); j++) {
      const c = Math.abs(x[i]! - y[j]!);
      const from = [prev.get(j - 1), prev.get(j), row.get(j - 1)].filter((p) => p !== undefined);
      if (!from.length) continue;
      const p = from.reduce((m, o) => (o[0] < m[0] ? o : m));
      row.set(j, [p[0] + c, p[1] + 1]);
    }
    prev = row;
  }
  const end = prev.get(y.length - 1)!;
  return end[0] / end[1];
}

/** the light smoothing his readings get when they are loaded (fit.ts), for ours too */
const asHis = (c: number[][]) => c.map((x, i) => x.map((v, k) => 0.2 * c[Math.max(0, i - 1)]![k]! + 0.6 * v + 0.2 * c[Math.min(c.length - 1, i + 1)]![k]!));

/**
 * MediaPipe's own jitter, taken from his pauses, laid over our curves: a perfectly steady curve would otherwise count as
 * stiller and smoother than a measured one.
 */
export function withJitter(r: Reading, c: number[][]): number[][] {
  const quiet = r.line.flatMap((l, i) => (l < 0 && i > 2 && i < r.line.length - 3 ? [i] : []));
  const noise = quiet.map((i) => r.his[i]!.map((x, k) => x - (r.his[i - 2]![k]! + r.his[i - 1]![k]! + x + r.his[i + 1]![k]! + r.his[i + 2]![k]!) / 5));
  // one real blink of movement must not count as jitter
  const cap = noise[0]!.map((_, k) => 3 * q(noise.map((n) => Math.abs(n[k]!)), 0.5));
  return c.map((x, i) => x.map((v, k) => v + Math.max(-cap[k]!, Math.min(cap[k]!, noise[i % noise.length]![k]!))));
}

export type Flow = Record<string, number>;
/** the curves on the 60 Hz clock and the frames of each run of speech */
export function prepare(r: Reading, c: number[][], f: Feature): { y: number[]; runs: Array<[number, number]>; quiet: number[] } {
  const t = r.rows.map((x) => x.t);
  const y = even(t, c.map((x) => x[FEATURES.indexOf(f)]! * unit(f)));
  const runs: Array<[number, number]> = [];
  const lines = Math.max(...r.line) + 1;
  for (let l = 0; l < lines; l++) {
    const idx = r.line.flatMap((v, i) => (v === l ? [i] : []));
    if (idx.length > 15) runs.push([Math.round(t[idx[0]!]! * RATE), Math.min(y.length - 1, Math.round(t[idx.at(-1)!]! * RATE))]);
  }
  const talking = new Set(runs.flatMap(([a, b]) => Array.from({ length: b - a + 25 }, (_, i) => a - 12 + i)));
  return { y, runs, quiet: y.flatMap((_, i) => (talking.has(i) ? [] : [i])) };
}

/** below this the point is still (mm/s, or blendshape %/s): above the measurement's own jitter */
const STILL: Partial<Record<Feature, number>> = { gap: 15, chin: 15, width: 12, mouthPucker: 60 };
const LEAST: Partial<Record<Feature, number>> = { gap: 1, chin: 1, width: 0.8, mouthPucker: 6 };

export function flow(r: Reading, c: number[][], f: Feature, his?: number[][]): Flow {
  const { y, runs, quiet } = prepare(r, c, f);
  const v = diff(y);
  const a = diff(v);
  const j = diff(a);
  const talk = runs.flatMap(([s, e]) => Array.from({ length: e - s + 1 }, (_, i) => s + i));
  const at = (x: number[]) => talk.map((i) => x[i]!);
  const speed = at(v).map(Math.abs);
  const rms = (x: number[]) => Math.sqrt(mean(x.map((z) => z * z)));
  const still = runs.flatMap(([s, e]) => {
    const out: number[] = [];
    let n = 0;
    for (let i = s; i <= e + 1; i++) {
      if (i <= e && Math.abs(v[i]!) < STILL[f]!) n++;
      else { if (n / RATE >= 0.08) out.push(n / RATE); n = 0; }
    }
    return out;
  });
  const st = runs.flatMap(([s, e]) => strokes(y.slice(s, e + 1), v.slice(s, e + 1), LEAST[f]!));
  const spec = spectrum(runs.map(([s, e]) => v.slice(s, e + 1)));
  const seconds = talk.length / RATE;
  const out: Flow = {
    'range (sd)': sd(at(y)),
    'speed mean': mean(speed),
    'speed p95': q(speed, 0.95),
    'accel rms': rms(at(a)),
    'jerk rms': rms(at(j)),
    'jitter in pauses: jerk rms': rms(quiet.map((i) => j[i]!)),
    'jerk / speed': rms(at(j)) / rms(at(v)),
    'smoothness (SPARC)': mean(runs.map(([s, e]) => sparc(v.slice(s, e + 1)))),
    'still, % of the time': mean(speed.map((x) => (x < STILL[f]! ? 100 : 0))),
    'held >= 80 ms, per s': still.length / seconds,
    'held, % of the time': (100 * still.reduce((x, z) => x + z, 0)) / seconds,
    'strokes per s': st.length / seconds,
    'stroke size': q(st.map((x) => x.amp), 0.5),
    'stroke ms': 1000 * q(st.map((x) => x.s), 0.5),
    '10-90 % of a stroke, ms': 1000 * q(st.map((x) => x.rise), 0.5),
    'top speed / mean speed in a stroke': q(st.map((x) => x.peakiness), 0.5),
    ...Object.fromEntries(Object.entries(spec).map(([k, x]) => [`power ${k} Hz, %`, 100 * x])),
  };
  if (his) {
    const h = prepare(r, his, f).y;
    let best = [-1, 0];
    for (let d = -12; d <= 12; d++) {
      const x = talk.map((i) => h[Math.max(0, Math.min(h.length - 1, i))]!);
      const z = talk.map((i) => y[Math.max(0, Math.min(y.length - 1, i + d))]!);
      const k = corr(x, z);
      if (k > best[0]!) best = [k, d];
    }
    out['r'] = corr(talk.map((i) => h[i]!), at(y));
    out['r at the best lag'] = best[0]!;
    out['lag (+ = ours late), ms'] = (best[1]! * 1000) / RATE;
    out['velocity r'] = corr(talk.map((i) => diffAt(h, i)), at(v));
    out['DTW distance'] = mean(runs.map(([s, e]) => dtw(h.slice(s, e + 1), y.slice(s, e + 1))));
    out['rmse'] = Math.sqrt(mean(talk.map((i) => (h[i]! - y[i]!) ** 2)));
  }
  return out;
}
const diffAt = (y: number[], i: number) => ((y[Math.min(y.length - 1, i + 1)]! - y[Math.max(0, i - 1)]!) * RATE) / 2;

if (process.argv[1]?.endsWith('flow.ts')) {
  const args = process.argv.slice(2);
  const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
  const r = loadReading();
  const m = loadResponse(opt('--model', 'response-b11'));
  const extra = JSON.parse(opt('--opts', '{}')) as Partial<LipSyncOptions>;
  const table: Record<string, Record<string, Flow>> = {};
  const curves: Record<string, number[][]> = { his: r.his };
  const render = args.includes('--render') ? opt('--render', '') : undefined;
  for (const p of opt('--profiles', 'owyn-1,owyn').split(',')) {
    const weights = drive(r, { ...DEFAULT_LIPSYNC, variation: 0, ...PROFILES[p]!.options, profile: PROFILES[p]!, ...extra });
    if (!render) curves[p] = withJitter(r, asHis(ours(m, weights)));
    else {
      const rows = await measureFaces(render, weights, `flow-${p}`);
      let last = m.neutral;
      curves[p] = asHis(rows.map((x) => (last = x ? featuresOf(x) : last).map((v, k) => v - m.neutral[k]!)));
    }
  }
  for (const f of CHANNELS) {
    table[f] = Object.fromEntries(Object.entries(curves).map(([k, c]) => [k, flow(r, c, f, k === 'his' ? undefined : r.his)]));
    const keys = Object.keys(Object.values(table[f]!).at(-1)!);
    console.log(`${f} (${unit(f) === EYE_MM ? 'mm' : '% of the blendshape'})`);
    console.table(Object.fromEntries(keys.map((k) => [k, Object.fromEntries(Object.entries(table[f]!).map(([p, x]) => [p, x[k] === undefined ? '' : +x[k]!.toPrecision(3)]))])));
  }
  if (args.includes('--json')) writeFileSync(opt('--json', ''), JSON.stringify(table, (_, x) => (typeof x === 'number' ? +x.toPrecision(3) : x), 1) + '\n');
}
