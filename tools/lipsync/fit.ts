// Fits the lip-sync's per-phoneme table to how Owyn's mouth really moves (docs/architecture/lipsync-spec.md 5.1): his
// reading of the section 5 script goes through our client on the same audio and forced alignment, a model of how
// MediaPipe reads our head (response.ts) says what that would measure, and the table, stress and timing move until it
// matches what MediaPipe measured on him. Regularised towards the generic table (one take, 1-16 tokens per sound).
// Usage: npx tsx tools/lipsync/fit.ts [--cv] [--prior 1]   prints the errors and the fitted profile
// Inputs (private, ~/.cache/owyn-ai/fit): reading.json (reference.py), script.json (MFA), script.wav, response.json.
//   ffmpeg -i <reading.mp4> -vn -af aresample=async=1:first_pts=0 -ar 16000 -ac 1 -c:a pcm_s16le in/script.wav   (not
//     afconvert: it drops the audio track's late start); the script's text as in/script.txt ("Owyn" spelled Owen, no digits)
//   mfa align in english_us_arpa english_us_arpa out --output_format json --clean --single_speaker --beam 100 --retry_beam 400
//   python tools/lipsync/reference.py <reading.mp4> reading.json;  npx tsx tools/lipsync/response.ts sample <head-owyn-a10.glb>
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_LIPSYNC, Envelope, lipWeights, type LipSyncOptions } from '../../src/lipsync.ts';
import { GENERIC, type LipProfile } from '../../src/lipprofile.ts';
import { MouthDriver } from '../../src/mouth.ts';
import { SHAPES, type LipShape, type Shape } from '../../src/phonemeshapes.ts';
import { phonesToVisemes } from '../../server/src/engines/visemes.ts';
import type { Viseme } from '../../shared/protocol.ts';
import { CACHE, FEATURES, featuresOf, loadResponse, predict, vectorOf, type Response, type Row } from './response.ts';

export type Reading = {
  phones: Array<[string, number, number]>;
  track: Viseme[];
  env: Envelope;
  seconds: number;
  rows: Row[];
  /** his readings over his resting face, lightly smoothed */
  his: number[][];
  neutral: number[];
  /** the script line each frame belongs to, -1 in the pauses */
  line: number[];
};

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;

export function loadReading(): Reading {
  const j = JSON.parse(readFileSync(`${CACHE}/script.json`, 'utf8')) as { tiers: Record<'phones' | 'words', { entries: Array<[number, number, string]> }> };
  const phones = j.tiers.phones.entries.map(([s, e, p]): [string, number, number] => [p, s, e]);
  const words = j.tiers.words.entries.filter((w) => w[2]).map(([start, end, word]) => ({ word, start, end }));
  const track = phonesToVisemes(phones.map(([phoneme, start, end]) => ({ phoneme, start, end })), words);
  const b = readFileSync(`${CACHE}/script.wav`);
  const data = b.indexOf('data') + 8;
  const pcm = new Float32Array((b.length - data) >> 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(data + i * 2) / 32768;
  // a phone recording is quieter than the voice clone's clips: the same peak loudness as theirs (0.2 rms)
  const probe = new Envelope(16000);
  probe.add(pcm);
  const loud = [...probe.values].sort((x, y) => x - y)[Math.floor(probe.values.length * 0.99)]!;
  const env = new Envelope(16000);
  env.add(pcm.map((x) => (x * 0.2) / loud));
  const rows = (JSON.parse(readFileSync(`${CACHE}/reading.json`, 'utf8')) as Array<Row | null>).filter((r) => r !== null);
  const f = rows.map(featuresOf);
  const smooth = f.map((_, i) => f[0]!.map((_, k) => {
    const [a, m, z] = [f[Math.max(0, i - 1)]![k]!, f[i]![k]!, f[Math.min(f.length - 1, i + 1)]![k]!];
    return 0.2 * a + 0.6 * m + 0.2 * z;
  }));
  // lines: runs of speech with less than 0.75 s between them, i.e. about the script's lines
  const line = rows.map(() => -1);
  let n = -1;
  let last = -9;
  for (const w of words) {
    if (w.start - last > 0.75) n++;
    last = w.end;
    rows.forEach((r, i) => { if (r.t >= w.start - 0.15 && r.t <= w.end + 0.15) line[i] = n; });
  }
  const rest = rows.flatMap((r, i) => (words.some((w) => r.t > w.start - 0.35 && r.t < w.end + 0.35) ? [] : [smooth[i]!]));
  const neutral = FEATURES.map((_, k) => median(rest.map((x) => x[k]!)));
  return { phones, track, env, seconds: pcm.length / 16000, rows, his: smooth.map((x) => x.map((v, k) => v - neutral[k]!)), neutral, line };
}

/** the driven weights at his frames' times */
export function drive(r: Reading, o: LipSyncOptions): Array<Record<string, number>> {
  const driver = new MouthDriver();
  const out: Array<Record<string, number>> = [];
  const dt = 1 / 60;
  let t = r.rows[0]!.t - 0.2;
  for (const row of r.rows) {
    while (t < row.t - 1e-6) {
      const h = Math.min(dt, row.t - t);
      t += h;
      driver.setTarget(lipWeights(r.track, t, { ...o, aligned: true, rig: 'lipkeys' }, r.env), o.smoothMs);
      driver.step(h);
    }
    const w: Record<string, number> = { mouthSmileLeft: 0.1, mouthSmileRight: 0.1 };
    driver.combine(w);
    out.push(w);
  }
  return out;
}

export const ours = (m: Response, weights: Array<Record<string, number>>) => weights.map((w) => predict(m, vectorOf(w)).map((v, k) => v - m.neutral[k]!));

// what the fit listens to: the distances, which MediaPipe measures well on both faces, and its pucker
const WEIGHT: Partial<Record<(typeof FEATURES)[number], number>> = { gap: 1, width: 1, outer: 0.5, up: 0.4, chin: 0.6, jawOpen: 0.5, mouthPucker: 0.8 };
const SCORED = FEATURES.flatMap((f, k) => (WEIGHT[f] ? [k] : []));

export function errors(his: number[][], mine: number[][], use: boolean[]) {
  return Object.fromEntries(FEATURES.map((f, k) => {
    const a = his.flatMap((h, i) => (use[i] ? [h[k]!] : []));
    const b = mine.flatMap((h, i) => (use[i] ? [h[k]!] : []));
    const [ma, mb] = [a, b].map((x) => x.reduce((s, v) => s + v, 0) / x.length) as [number, number];
    let ab = 0, aa = 0, bb = 0, se = 0;
    a.forEach((v, i) => { ab += (v - ma) * (b[i]! - mb); aa += (v - ma) ** 2; bb += (b[i]! - mb) ** 2; se += (v - b[i]!) ** 2; });
    return [f, { rmse: +Math.sqrt(se / a.length).toFixed(4), r: +(ab / Math.sqrt(aa * bb || 1)).toFixed(2), 'his sd': +Math.sqrt(aa / a.length).toFixed(3), 'our sd': +Math.sqrt(bb / a.length).toFixed(3), bias: +(mb - ma).toFixed(3) }];
  }));
}

const isRule = (s: Shape) => !!(s.lips?.closed || s.lips?.tuck || s.lips?.flare === 1);

type Param = { name: string; get(): number; set(v: number): void; prior: number; scale: number; lo: number; hi: number };

function parameters(p: LipProfile, o: LipSyncOptions, seen: Set<string>): Param[] {
  const out: Param[] = [];
  const add = (name: string, obj: object, key: string, scale: number, lo: number, hi: number) => {
    const x = obj as Record<string, number>;
    out.push({ name, get: () => x[key]!, set: (v) => { x[key] = v; }, prior: x[key]!, scale, lo, hi });
  };
  for (const [ph, s] of Object.entries(p.shapes)) {
    // closures, tucks and the CH/SH flare are rules: a front view can't see how far the lips push out. Nor can it see the
    // tongue pass the teeth on TH, which needs jawOpen 0.15
    if (!seen.has(ph) || isRule(s)) continue;
    add(`${ph}.jaw`, s, 'jaw', 0.15, s.tongue?.forward ? 0.15 : 0.02, 0.7);
    // a mouth that stays wide through open vowels and dentals
    if (s.lips && !s.lips.round && !s.lips.pucker && !s.lips.flare) s.lips.spread ??= 0;
    for (const k of Object.keys(s.lips ?? {})) add(`${ph}.${k}`, s.lips!, k, 0.3, 0, 1);
  }
  for (const k of ['0', '2']) add(`stress${k}`, p.stressJaw, k, 0.2, 0.3, 1.2);
  add('schwa', p, 'schwa', 0.2, 0.4, 1.2);
  // not the overall lead: it can't be told from the phone's own sound-to-picture offset. How much earlier than the jaw he
  // rounds can (style.ts timing), and sets roundAhead by hand
  add('attackMs', o, 'attackMs', 20, 25, 140);
  add('releaseMs', o, 'releaseMs', 20, 25, 160);
  add('envelope', o, 'envelope', 0.2, 0, 1);
  return out;
}

export function fresh(): { p: LipProfile; o: LipSyncOptions } {
  // the bilabials etc. share objects in the table: every phoneme gets its own
  const p: LipProfile = structuredClone({ ...GENERIC, shapes: Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, structuredClone(v)])) });
  return { p, o: { ...DEFAULT_LIPSYNC, variation: 0, profile: p } };
}

/** Gauss-Newton with a prior: residuals over the frames in `use`, plus how far each parameter is from the generic one */
export function fit(r: Reading, m: Response, use: boolean[], prior: number, log = false) {
  const { p, o } = fresh();
  const params = parameters(p, o, new Set(r.phones.map(([x]) => x.replace(/\d$/, ''))));
  const idx = use.flatMap((u, i) => (u ? [i] : []));
  const sub = { ...r, rows: r.rows };
  const sd = SCORED.map((k) => Math.sqrt(idx.reduce((s, i) => s + r.his[i]![k]! ** 2, 0) / idx.length));
  // each sound's extremes, wherever in it they fall: frame errors alone would flatten what is only mistimed
  const tokens = r.phones.flatMap(([ph, s, e]) => {
    if (!/^[A-Z]+\d?$/.test(ph)) return [];
    const at = idx.filter((i) => r.rows[i]!.t >= s - 0.02 && r.rows[i]!.t <= e + 0.02);
    return at.length ? [at] : [];
  });
  const extreme = (y: (i: number) => number[], at: number[], k: number) => {
    const v = at.map((i) => y(i)[k]!);
    return FEATURES[k] === 'width' || FEATURES[k] === 'up' ? Math.min(...v) : Math.max(...v);
  };
  const residuals = () => {
    const w = drive(sub, o);
    const out = new Float64Array((idx.length + tokens.length) * SCORED.length);
    const y: number[][] = [];
    let n = 0;
    for (const i of idx) {
      const p = (y[i] = predict(m, vectorOf(w[i]!)).map((v, k) => v - m.neutral[k]!));
      SCORED.forEach((k, j) => { out[n++] = (0.6 * WEIGHT[FEATURES[k]!]! * (p[k]! - r.his[i]![k]!)) / sd[j]!; });
    }
    for (const at of tokens) SCORED.forEach((k, j) => { out[n++] = (1.3 * WEIGHT[FEATURES[k]!]! * (extreme((i) => y[i]!, at, k) - extreme((i) => r.his[i]!, at, k))) / sd[j]!; });
    return out;
  };
  const priorCost = () => prior * params.reduce((s, q) => s + ((q.get() - q.prior) / q.scale) ** 2, 0);
  let e = residuals();
  let cost = e.reduce((s, x) => s + x * x, 0) + priorCost();
  let damp = 1;
  for (let it = 0; it < 8; it++) {
    const J = params.map((q) => {
      const v = q.get();
      const h = q.scale * 0.15 * (v + q.scale * 0.15 > q.hi ? -1 : 1);
      q.set(v + h);
      const d = residuals();
      q.set(v);
      return d.map((x, i) => ((x - e[i]!) / h) * q.scale);
    });
    const N = params.length;
    const A = J.map((a) => J.map((b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; }));
    const g = J.map((a, i) => { let s = prior * (params[i]!.get() - params[i]!.prior) / params[i]!.scale; for (let k = 0; k < a.length; k++) s += a[k]! * e[k]!; return s; });
    const before = params.map((q) => q.get());
    let improved = false;
    for (let tries = 0; tries < 5; tries++) {
      const M = A.map((row, i) => [...row.map((x, j) => x + (i === j ? prior + damp * (x + 1) * 0.1 : 0)), -g[i]!]);
      for (let c = 0; c < N; c++) {
        let piv = c;
        for (let i = c + 1; i < N; i++) if (Math.abs(M[i]![c]!) > Math.abs(M[piv]![c]!)) piv = i;
        [M[c], M[piv]] = [M[piv]!, M[c]!];
        for (let i = c + 1; i < N; i++) { const k = M[i]![c]! / M[c]![c]!; if (k) for (let j = c; j <= N; j++) M[i]![j]! -= k * M[c]![j]!; }
      }
      const x = new Array<number>(N).fill(0);
      for (let i = N - 1; i >= 0; i--) { let s = M[i]![N]!; for (let j = i + 1; j < N; j++) s -= M[i]![j]! * x[j]!; x[i] = s / M[i]![i]!; }
      params.forEach((q, i) => q.set(Math.max(q.lo, Math.min(q.hi, before[i]! + x[i]! * q.scale))));
      const e2 = residuals();
      const c2 = e2.reduce((s, v) => s + v * v, 0) + priorCost();
      if (c2 < cost) {
        improved = cost - c2 > cost * 0.001;
        e = e2; cost = c2; damp = Math.max(0.05, damp / 3);
        break;
      }
      params.forEach((q, i) => q.set(before[i]!));
      damp *= 4;
    }
    if (log) console.log(`  iteration ${it + 1}: cost ${cost.toFixed(0)}`);
    if (!improved) break;
  }
  return { p, o, params };
}

if (process.argv[1]?.endsWith('fit.ts')) {
  const args = process.argv.slice(2);
  const prior = Number(args.includes('--prior') ? args[args.indexOf('--prior') + 1] : 10);
  const r = loadReading();
  const m = loadResponse();
  const speech = r.line.map((l) => l >= 0);
  const generic = ours(m, drive(r, fresh().o));
  console.log(`${speech.filter(Boolean).length} speech frames, ${new Set(r.line).size - 1} runs; generic table:`);
  console.table(errors(r.his, generic, speech));
  if (args.includes('--cv')) {
    // every line predicted by a table that never saw it
    const lines = [...new Set(r.line)].filter((l) => l >= 0);
    const held = generic.map((x) => x.slice());
    for (let f = 0; f < 5; f++) {
      const out = new Set(lines.filter((l) => l % 5 === f));
      const s = fit(r, m, r.line.map((l) => l >= 0 && !out.has(l)), prior);
      ours(m, drive(r, s.o)).forEach((x, i) => { if (out.has(r.line[i]!)) held[i] = x; });
    }
    console.log(`held-out lines (5-fold), prior ${prior}:`);
    console.table(errors(r.his, held, speech));
  }
  if (args.includes('--no-final')) process.exit(0);
  const s = fit(r, m, speech, prior, true);
  console.log('fitted on every line:');
  console.table(errors(r.his, ours(m, drive(r, s.o)), speech));
  console.log(s.params.map((q) => `${q.name} ${q.prior.toFixed(2)}->${q.get().toFixed(2)}`).join('  '));
  if (!args.includes('--write')) process.exit(0);
  // a sound the script lacks takes after its nearest relative
  const shapes = s.p.shapes;
  const near = (to: string, from: string) => {
    const [g, x] = [SHAPES[from]!, shapes[from]!];
    const ratio = (a?: number, b?: number) => (b ? a! / b : 1);
    shapes[to]!.jaw *= ratio(x.jaw, g.jaw);
    for (const k of Object.keys(shapes[to]!.lips!) as Array<keyof LipShape>) shapes[to]!.lips![k]! *= ratio(x.lips![k], g.lips![k]);
  };
  near('OY', 'AO');
  const n = (v: number) => +v.toFixed(2);
  const rows = Object.entries(shapes).filter(([, x]) => !isRule(x)).map(([ph, x]) =>
    `  ${ph}: { jaw: ${n(x.jaw)}, lips: { ${Object.entries(x.lips ?? {}).filter(([, v]) => v >= 0.03).map(([k, v]) => `${k}: ${n(v)}`).join(', ')} } },`);
  writeFileSync('src/owynshapes.ts', `// Generated by tools/lipsync/fit.ts --write from Owyn's reference reading (docs/architecture/lipsync-spec.md 5.1): what his
// mouth does on each sound. Tongue, dominance and the p/b/m, f/v and ch/sh rules come from phonemeshapes.ts.
import type { Shape } from './phonemeshapes';

export const OWYN_SHAPES: Record<string, Pick<Shape, 'jaw' | 'lips'>> = {
${rows.join('\n')}
};
export const OWYN_STRESS = { 0: ${n(s.p.stressJaw[0]!)}, 1: ${n(s.p.stressJaw[1]!)}, 2: ${n(s.p.stressJaw[2]!)} };
export const OWYN_SCHWA = ${n(s.p.schwa)};
export const OWYN_TIMING = { attackMs: ${Math.round(s.o.attackMs)}, releaseMs: ${Math.round(s.o.releaseMs)}, envelope: ${n(s.o.envelope)} };
`);
}
