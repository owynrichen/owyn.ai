// How Owyn speaks, from his reference reading: aggregates only (never per-frame data), written to
// tools/lipsync/owyn-speech.json, next to the same numbers for our mouth on the same audio. Method: lipsync-spec.md 5.1.
// Usage: npx tsx tools/lipsync/style.ts
import { writeFileSync } from 'node:fs';
import { DEFAULT_LIPSYNC } from '../../src/lipsync.ts';
import { GENERIC, OWYN_1 as OWYN } from '../../src/lipprofile.ts';
import { drive, errors, loadReading, ours } from './fit.ts';
import { FEATURES, loadResponse } from './response.ts';

/** mm between the inner eye corners on the head built from him: turns MediaPipe's eye-distance units into mm */
export const EYE_MM = 34;
export const STYLE = 'tools/lipsync/owyn-speech.json';
const K = Object.fromEntries(FEATURES.map((f, i) => [f, i])) as Record<(typeof FEATURES)[number], number>;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a: number[]) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))]!;
const n = (x: number, d = 2) => (Number.isFinite(x) ? +x.toFixed(d) : null);
const corr = (a: number[], b: number[]) => { const [x, y] = [mean(a), mean(b)]; return mean(a.map((v, i) => (v - x) * (b[i]! - y))) / (sd(a) * sd(b)); };

const r = loadReading();
const t = r.rows.map((x) => x.t);
const at = (y: number[], s: number) => { let i = t.findIndex((v) => v > s); if (i < 1) i = i < 0 ? t.length - 1 : 1; const u = (s - t[i - 1]!) / (t[i]! - t[i - 1]!); return y[i - 1]! + (y[i]! - y[i - 1]!) * Math.min(1, Math.max(0, u)); };
const phones = r.phones.filter(([p]) => /^[A-Z]+\d?$/.test(p));

type Curves = number[][];
function perPhone(c: Curves) {
  const rows: Record<string, number[][]> = {};
  const col = (k: number) => c.map((x) => x[k]!);
  const [gap, width, chin, pucker, jaw] = [K.gap, K.width, K.chin, K.mouthPucker, K.jawOpen].map(col) as [number[], number[], number[], number[], number[]];
  const others = (['mouthRollLower', 'mouthRollUpper', 'mouthPressLeft', 'mouthSmileLeft', 'mouthFunnel'] as const).map((k) => col(K[k]));
  for (const [p, s, e] of phones) {
    const w = (y: number[]) => Array.from({ length: 13 }, (_, i) => at(y, s - 0.02 + ((e - s + 0.04) * i) / 12));
    const g = w(gap);
    const mid = (y: number[]) => mean(w(y));
    (rows[p] ??= []).push([Math.max(...g) * EYE_MM, Math.min(...g) * EYE_MM, mean(g) * EYE_MM, Math.min(...w(width)) * EYE_MM, mid(width) * EYE_MM, Math.max(...w(chin)) * EYE_MM, Math.max(...w(jaw)), Math.max(...w(pucker)), mid(pucker), ...others.map(mid), (e - s) * 1000, g.indexOf(Math.max(...g)) / 12]);
  }
  const names = ['gapPeak', 'gapMin', 'gapMean', 'widthMin', 'widthMean', 'chinPeak', 'jawOpenPeak', 'puckerPeak', 'puckerMean', 'rollLower', 'rollUpper', 'press', 'smile', 'funnel', 'ms', 'peakAt'];
  return Object.fromEntries(Object.keys(rows).sort().filter((p) => rows[p]!.length >= 2).map((p) => [p, { n: rows[p]!.length, ...Object.fromEntries(names.map((k, i) => [k, n(mean(rows[p]!.map((x) => x[i]!)), i < 6 ? 1 : k === 'ms' ? 0 : 2)])) }]));
}

function timing(c: Curves) {
  const gap = c.map((x) => x[K.gap]!);
  const width = c.map((x) => x[K.width]!);
  const closure: number[] = [], open: number[] = [], round: number[] = [];
  const fine = (y: number[], a: number, b: number) => Array.from({ length: Math.round((b - a) / 0.004) + 1 }, (_, i) => [a + i * 0.004, at(y, a + i * 0.004)] as const);
  phones.forEach(([p, s, e], i) => {
    const prev = phones[i - 1];
    if (/^[PBM]$/.test(p)) {
      // centre of the lowest part of the gap: is the picture in step with the sound?
      const w = fine(gap, s - 0.08, e + 0.08);
      const lo = Math.min(...w.map((x) => x[1]));
      const low = w.filter((x) => x[1] < lo + 0.02);
      if (lo < 0.06) closure.push((mean(low.map((x) => x[0])) - (s + e) / 2) * 1000);
    }
    const half = (y: number[], a: number, b: number, sign: number, least: number) => {
      const w = fine(y, a, b);
      const v = w.map((x) => x[1] * sign);
      const top = v.indexOf(Math.max(...v));
      const base = Math.min(...v.slice(0, top + 1));
      if (top < 1 || v[top]! - base < least) return NaN;
      let j = top;
      while (j > 0 && v[j]! > (v[top]! + base) / 2) j--;
      return w[j]![0];
    };
    if (/1$/.test(p) && prev && s - prev[2] < 0.05) open.push((half(gap, s - 0.15, e, 1, 0.08) - s) * 1000);
    if (/^(OW1|UW1|AO1|W)$/.test(p)) round.push((half(width, s - 0.25, e, -1, 0.06) - s) * 1000);
  });
  const f = (a: number[]) => { const b = a.filter(Number.isFinite); return { n: b.length, median: n(q(b, 0.5), 0), iqr: [n(q(b, 0.25), 0), n(q(b, 0.75), 0)] }; };
  return { 'closure centre vs sound ms': f(closure), 'opening half-way vs vowel onset ms': f(open), 'rounding half-way vs onset ms': f(round) };
}

function stress(c: Curves) {
  const gap = c.map((x) => x[K.gap]!);
  const v: Record<string, number[]> = { s: [], u: [] };
  for (const [p, s, e] of phones) if (/\d$/.test(p)) v[p.endsWith('0') ? 'u' : 's']!.push(Math.max(...[0, 0.25, 0.5, 0.75, 1].map((k) => at(gap, s + (e - s) * k))) * EYE_MM);
  return { stressedMm: n(mean(v.s!), 1), unstressedMm: n(mean(v.u!), 1), ratio: n(mean(v.s!) / mean(v.u!)) };
}

const talk = r.rows.flatMap((_, i) => (r.line[i]! >= 0 ? [i] : []));
const quiet = r.rows.flatMap((_, i) => (r.line[i]! < 0 ? [i] : []));
const pick = (f: (i: number) => number, idx = talk) => idx.map(f);
function range(c: Curves) {
  const g = pick((i) => c[i]![K.gap]! * EYE_MM);
  const w = pick((i) => c[i]![K.width]! * EYE_MM);
  return { gapMm: { p50: n(q(g, 0.5), 1), p90: n(q(g, 0.9), 1), p99: n(q(g, 0.99), 1) }, widthMm: { p5: n(q(w, 0.05), 1), p50: n(q(w, 0.5), 1), p95: n(q(w, 0.95), 1) } };
}

// corners in the head's frame, without what the head's turn does to them
const restOf = (f: (i: number) => number) => q(pick(f, quiet), 0.5);
const free = (f: (i: number) => number) => {
  const y = pick(f).map((v) => v - restOf(f));
  const yaw = pick((i) => r.rows[i]!.rot[0]!).map((v, _i, a) => v - mean(a));
  const b = mean(y.map((v, i) => (v - mean(y)) * yaw[i]!)) / mean(yaw.map((v) => v * v));
  return y.map((v, i) => (v - b * yaw[i]!) * EYE_MM);
};
const [Lx, Ly, Rx, Ry] = [free((i) => r.rows[i]!.cornerL[0]!), free((i) => r.rows[i]!.cornerL[1]!), free((i) => -r.rows[i]!.cornerR[0]!), free((i) => r.rows[i]!.cornerR[1]!)];
const motion = (x: number[], y: number[]) => Math.hypot(sd(x), sd(y));
const pair = (k: string) => { const a = mean(pick((i) => r.rows[i]!.bs[`${k}Left`]!)); const b = mean(pick((i) => r.rows[i]!.bs[`${k}Right`]!)); return { left: n(a, 3), right: n(b, 3) }; };

// brows and head around stressed vowels, against the same measure at evenly spread times in speech
const brow = r.rows.map((x) => ((x.browL + x.browR) / 2) * EYE_MM);
const pitch = r.rows.map((x) => x.rot[1]!);
const lift = (y: number[], s: number) => { const w = Array.from({ length: 11 }, (_, i) => at(y, s - 0.1 + i * 0.04)); return Math.max(...w) - at(y, s - 0.25); };
const beats = phones.filter(([p]) => /1$/.test(p)).map(([, s]) => s);
const base = talk.filter((_, i) => i % 9 === 0).map((i) => t[i]!);
const speechS = phones.reduce((s, [, a, b]) => s + b - a, 0);
const vowels = phones.filter(([p]) => /\d$/.test(p)).length;

const model = loadResponse();
const curves = (profile: typeof GENERIC) => ours(model, drive(r, { ...DEFAULT_LIPSYNC, variation: 0, ...profile.options, profile }));
const [gen, own] = [curves(GENERIC), curves(OWYN)];
const report = {
  note: 'Aggregates of one 52.7 s reading (MediaPipe Face Landmarker, IMAGE mode; lengths over his resting face, mm at 34 mm between the inner eye corners). No per-frame data.',
  range: { owyn: range(r.his), generic: range(gen), fitted: range(own) },
  stress: { owyn: stress(r.his), generic: stress(gen), fitted: stress(own) },
  timing: { owyn: timing(r.his), generic: timing(gen), fitted: timing(own) },
  asymmetry: { cornerMotionMm: { left: n(motion(Lx, Ly)), right: n(motion(Rx, Ry)) }, meanCornerRaiseMm: { left: n(-mean(Ly)), right: n(-mean(Ry)) }, 'left share of corner motion': n(motion(Lx, Ly) / (motion(Lx, Ly) + motion(Rx, Ry))), smile: pair('mouthSmile'), press: pair('mouthPress'), dimple: pair('mouthDimple'), lowerDown: pair('mouthLowerDown'), browOuterUp: pair('browOuterUp') },
  brows: { sdMm: n(sd(pick((i) => brow[i]!))), p5p95Mm: n(q(pick((i) => brow[i]!), 0.95) - q(pick((i) => brow[i]!), 0.05)), quietSdMm: n(sd(pick((i) => brow[i]!, quiet))), 'lift at stressed vowels mm': n(mean(beats.map((s) => lift(brow, s)))), 'lift at any time mm': n(mean(base.map((s) => lift(brow, s)))), 'share of frames raised over 0.5': n(mean(pick((i) => (r.rows[i]!.bs.browInnerUp! > 0.5 ? 1 : 0)))), leftRightR: n(corr(pick((i) => r.rows[i]!.browL), pick((i) => r.rows[i]!.browR))) },
  head: { yawSd: n(sd(pick((i) => r.rows[i]!.rot[0]!)), 1), pitchSd: n(sd(pick((i) => pitch[i]!)), 1), rollSd: n(sd(pick((i) => r.rows[i]!.rot[2]!)), 1), rollMean: n(mean(pick((i) => r.rows[i]!.rot[2]!)), 1), 'speed deg/s': n(mean(talk.filter((i) => i > 2).map((i) => Math.hypot(...[0, 1, 2].map((k) => r.rows[i]!.rot[k]! - r.rows[i - 3]!.rot[k]!)) / (t[i]! - t[i - 3]!))), 1), 'pitch swing at stressed vowels deg': n(mean(beats.map((s) => Math.abs(at(pitch, s + 0.12) - at(pitch, s - 0.15))))), 'pitch swing at any time deg': n(mean(base.map((s) => Math.abs(at(pitch, s + 0.12) - at(pitch, s - 0.15))))) },
  rate: { 'syllables per second of speech': n(vowels / speechS, 1), 'speech share of the reading': n(speechS / (phones.at(-1)![2] - phones[0]![1])) },
  error: { generic: errors(r.his, gen, r.line.map((l) => l >= 0)), fitted: errors(r.his, own, r.line.map((l) => l >= 0)) },
  phones: { owyn: perPhone(r.his), generic: perPhone(gen), fitted: perPhone(own) },
};
writeFileSync(STYLE, JSON.stringify(report, null, 1).replace(/\n {4,}/g, ' ').replace(/\n {3}\}/g, ' }') + '\n');
const { phones: table, ...rest } = report;
console.log(JSON.stringify(rest, null, 1).replace(/\n {3,}/g, ' '));
console.table(Object.fromEntries(Object.keys(table.owyn).map((p) => { const [a, b, c] = [table.owyn[p]!, table.generic[p]!, table.fitted[p]!] as never as Array<Record<string, number>>; return [p, { n: a!.n, gap: `${a!.gapPeak} | ${b!.gapPeak} | ${c!.gapPeak}`, min: `${a!.gapMin} | ${b!.gapMin} | ${c!.gapMin}`, width: `${a!.widthMin} | ${b!.widthMin} | ${c!.widthMin}`, pucker: `${a!.puckerPeak} | ${b!.puckerPeak} | ${c!.puckerPeak}`, peakAt: `${a!.peakAt} | ${b!.peakAt}` }]; })));
