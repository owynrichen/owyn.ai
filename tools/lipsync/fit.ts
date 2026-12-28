// Fits the lip-sync's per-phoneme table to how Owyn's mouth really moves (docs/architecture/lipsync-spec.md 5.1): his
// reading of the section 5 script goes through our client on the same audio and forced alignment, a model of how
// MediaPipe reads our head (response.ts) says what that would measure, and the table, stress and timing move until it
// matches what MediaPipe measured on him. Held towards where it starts (one take, 1-16 tokens per sound).
// It fits how the mouth moves too (speed, breaths, pauses: LipProfile.flow), starting from the fit before it (owynflow3.ts), against the overlay's
// millimetres: both faces read the same way, at his pose, from the same quiet moments (5.7).
// Usage: npx tsx tools/lipsync/fit.ts [--cv] [--prior 1] [--write]   prints the errors and the fitted profile
// Inputs (private, ~/.cache/owyn-ai/fit): script.json (MFA), script.wav, overlay-<head>.json (tools/overlay/run.ts --sample).
//   ffmpeg -i <reading.mp4> -vn -af aresample=async=1:first_pts=0 -ar 16000 -ac 1 -c:a pcm_s16le in/script.wav   (not
//     afconvert: it drops the audio track's late start); the script's text as in/script.txt ("Owyn" spelled Owen, no digits)
//   mfa align in english_us_arpa english_us_arpa out --output_format json --clean --single_speaker --beam 100 --retry_beam 400
//   npm run overlay -- --clips reading --heads b15 --numbers --sample 3400   (overlay-head-owyn-b15.json)
// flow.ts and style.ts still read the older reading.json and response-b11.json:
//   python tools/lipsync/reference.py <reading.mp4> reading.json;  npx tsx tools/lipsync/response.ts sample <head-owyn-b11.glb> 1800 response-b11
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_LIPSYNC, Envelope, FLARED, lipWeights, type LipSyncOptions } from '../../src/lipsync.ts';
import { OWYN_3, type LipProfile } from '../../src/lipprofile.ts';
import { MouthDriver } from '../../src/mouth.ts';
import type { LipShape, Shape } from '../../src/phonemeshapes.ts';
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
  /** the quiet frames both faces are measured from, where the overlay measured them; else each face's own rest */
  rest?: number[];
};

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;

export type Speech = Pick<Reading, 'phones' | 'track' | 'env' | 'seconds'> & { words: Array<{ word: string; start: number; end: number }> };

/** a recording of him as the client would hear it: MFA's alignment (JSON) and the 16 kHz mono WAV it was made from */
export function loadSpeech(alignment: string, wav: string): Speech {
  const j = JSON.parse(readFileSync(alignment, 'utf8')) as { tiers: Record<'phones' | 'words', { entries: Array<[number, number, string]> }> };
  const phones = j.tiers.phones.entries.map(([s, e, p]): [string, number, number] => [p, s, e]);
  const words = j.tiers.words.entries.filter((w) => w[2]).map(([start, end, word]) => ({ word, start, end }));
  const track = phonesToVisemes(phones.map(([phoneme, start, end]) => ({ phoneme, start, end })), words);
  const b = readFileSync(wav);
  const data = b.indexOf('data') + 8;
  const pcm = new Float32Array((b.length - data) >> 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(data + i * 2) / 32768;
  // a phone recording is quieter than the voice clone's clips: the same peak loudness as theirs (0.2 rms)
  const probe = new Envelope(16000);
  probe.add(pcm);
  const loud = [...probe.values].sort((x, y) => x - y)[Math.floor(probe.values.length * 0.99)]!;
  const env = new Envelope(16000);
  env.add(pcm.map((x) => (x * 0.2) / loud));
  return { phones, words, track, env, seconds: pcm.length / 16000 };
}

/**
 * The reading as the overlay sees it (tools/overlay/run.ts --sample), with its model of our head: both faces in mm at his pose, from the
 * same quiet moments. What fit() works on.
 */
export function loadOverlay(head: string): { r: Reading; m: Response } {
  const m = JSON.parse(readFileSync(`${CACHE}/overlay-${head}.json`, 'utf8')) as Response & { his: Array<number[] | null>; t: number[]; rest: number[] };
  const speech = loadSpeech(`${CACHE}/script.json`, `${CACHE}/script.wav`);
  let last = m.his.find((x) => x !== null)!;
  return { r: asReading(speech, m.t.map((t) => ({ t }) as Row), m.his.map((x) => (last = x ?? last)), m.rest), m };
}

export function loadReading(): Reading {
  const speech = loadSpeech(`${CACHE}/script.json`, `${CACHE}/script.wav`);
  const rows = (JSON.parse(readFileSync(`${CACHE}/reading.json`, 'utf8')) as Array<Row | null>).filter((r) => r !== null);
  return asReading(speech, rows, rows.map(featuresOf));
}

function asReading({ phones, words, track, env, seconds }: Speech, rows: Row[], f: number[][], quiet?: number[]): Reading {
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
  const rest = quiet?.map((i) => smooth[i]!) ?? rows.flatMap((r, i) => (words.some((w) => r.t > w.start - 0.35 && r.t < w.end + 0.35) ? [] : [smooth[i]!]));
  const neutral = FEATURES.map((_, k) => median(rest.map((x) => x[k]!)));
  return { phones, track, env, seconds, rows, his: smooth.map((x) => x.map((v, k) => v - neutral[k]!)), neutral, line, rest: quiet };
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
      driver.setTarget(lipWeights(r.track, t, { ...o, aligned: true, rig: 'lipkeys2' }, r.env), o.smoothMs, !!o.profile?.flow);
      driver.step(h);
    }
    const w: Record<string, number> = { mouthSmileLeft: 0.1, mouthSmileRight: 0.1 };
    driver.combine(w);
    out.push(w);
  }
  return out;
}

/** our mouth over its rest; `seen` keeps the readings of mouths already looked at */
export function ours(m: Response, weights: Array<Record<string, number>>, rest?: number[], seen?: Map<string, number[]>): number[][] {
  const y = weights.map((w) => {
    const v = vectorOf(w);
    const id = seen && v.map((x) => x.toFixed(6)).join();
    let p = id === undefined ? undefined : seen!.get(id);
    if (!p) {
      p = predict(m, v);
      if (id !== undefined) seen!.set(id, p);
    }
    return p;
  });
  const neutral = rest ? m.neutral.map((_, k) => median(rest.map((i) => y[i]![k]!))) : m.neutral;
  return y.map((x) => x.map((v, k) => v - neutral[k]!));
}

// what the fit listens to: the distances, which MediaPipe measures well on both faces, and its pucker
const WEIGHT: Partial<Record<(typeof FEATURES)[number], number>> = { gap: 1, width: 1, chin: 0.8, jawOpen: 0.3, mouthPucker: 0.6, corner: 1, upper: 1, lower: 1 };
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

/**
 * How much the fit cares that the mouth moves as far and as fast as his overall: least squares alone answers doubtful
 * timing with a smaller, slower mouth.
 */
const LIVELY = 0.6;
/** ... most of all the corners, which stay too still otherwise, and which MediaPipe under-reads on our clay */
const LIVELY_CORNER = 1.2;
/** half of the fit listens to how the mouth moves, not only where it is */
const SPEED = 0.45;

/** how much a sound's furthest point counts against a frame (0.6): what Owyn's notes were about */
const PEAKS = 2.2;

const isRule = (s: Shape) => !!(s.lips?.closed || s.lips?.tuck || (s.lips?.flare ?? 0) >= FLARED);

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
    if (!seen.has(ph)) continue;
    // how open the jaw stays behind shut lips does show
    if (s.lips?.closed) add(`${ph}.jaw`, s, 'jaw', 0.1, 0.04, 0.35);
    // ch/sh: how far the pushed-out lips come down and the jaw opens behind them, as far as the teeth still show and look shut (eval.ts)
    if ((s.lips?.flare ?? 0) >= FLARED) {
      s.lips!.drop ??= 0;
      add(`${ph}.drop`, s.lips!, 'drop', 0.2, 0, 0.09);
      add(`${ph}.jaw`, s, 'jaw', 0.2, 0.03, 0.24);
    }
    // f/v: the same for the upper lip over the teeth
    if (s.lips?.tuck) add(`${ph}.drop`, s.lips, 'drop', 0.2, 0, 0.18);
    if (isRule(s)) continue;
    // an open or rounded vowel's jaw is freer: the upper lip coming down over it has to be opened against
    add(`${ph}.jaw`, s, 'jaw', s.jaw >= 0.25 || s.lips?.arch ? 0.3 : 0.15, s.tongue?.forward ? 0.15 : 0.02, ph === 'W' ? 0.22 : 0.7); // a w that opens before its vowel puts the mouth ahead of the voice
    s.lips ??= {};
    const round = !!(s.lips.round || s.lips.pucker);
    for (const k of round ? (['drop', 'lower'] as const) : (['spread', 'upper', 'lower', 'drop', 'cover', 'wide'] as const)) s.lips[k] ??= 0;
    s.lips.down ??= 0;
    for (const k of Object.keys(s.lips)) if (k !== 'arch') add(`${ph}.${k}`, s.lips, k, 0.3, k === 'round' || k === 'pucker' ? 0.97 * (s.lips as Record<string, number>)[k]! : 0, k === 'wide' || k === 'down' ? 0.7 : ph === 'W' && k === 'lower' ? 0.3 : 1);
  }
  for (const k of ['0', '2']) add(`stress${k}`, p.stressJaw, k, 0.2, 0.3, k === '0' ? 0.6 : 1.2);
  add('schwa', p, 'schwa', 0.2, 0.4, 1.2);
  const flow = p.flow!;
  add('jawSlow', flow, 'jawSlow', 0.2, 0.8, 1.15);
  add('restDom', flow, 'restDom', 0.3, 0.35, 2);
  add('jawShut', flow, 'jawShut', 0.2, 0, 0.6);
  add('loudMs', flow, 'loudMs', 20, 50, 60);
  add('quiet', flow, 'quiet', 0.2, 0.25, 0.7);
  add('ready', flow, 'ready', 0.3, 0, 0.3);
  add('settleMs', flow, 'settleMs', 100, 150, 450);
  add('breathMs', flow, 'breathMs', 100, 150, 400);
  for (const k of ['jaw', 'upper', 'lower']) add(`parted.${k}`, flow.parted, k, 0.15, 0, k === 'jaw' ? 0.6 : 0.08);
  add('roundAhead', p, 'roundAhead', 0.5, 1, 4);
  // the limits keep what the sound asks for: closures in time, stressed syllables wider, no lag behind the voice
  // (eval.ts); rounding keeps what the fit before had, because a front view can't see the lips push out
  // not the overall lead: it can't be told from the phone's own sound-to-picture offset. How much earlier than the jaw he
  // rounds can (style.ts timing), and sets roundAhead by hand
  add('attackMs', o, 'attackMs', 20, 50, 85);
  add('releaseMs', o, 'releaseMs', 20, 50, 85);
  add('envelope', o, 'envelope', 0.2, 0.7, 1);
  return out;
}

/** what the fit starts from and is held towards: the fit before, in MediaPipe's own units (owynflow3.ts) */
const START: LipProfile = { ...OWYN_3, flow: { ...OWYN_3.flow!, quiet: 0.25, ready: 0, press: 1 } };
export function fresh(): { p: LipProfile; o: LipSyncOptions } {
  // the bilabials etc. share objects in the table: every phoneme gets its own
  const p: LipProfile = structuredClone({ ...START, shapes: Object.fromEntries(Object.entries(START.shapes).map(([k, v]) => [k, structuredClone(v)])) });
  return { p, o: { ...DEFAULT_LIPSYNC, ...p.options, variation: 0, profile: p } };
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
  // his is the frame furthest from rest, either way; ours the furthest in the same direction
  const down = tokens.map((at) => FEATURES.map((_, k) => { const v = at.map((i) => r.his[i]![k]!); return -Math.min(...v) > Math.max(...v); }));
  const extreme = (y: (i: number) => number[], n: number, k: number) => Math[down[n]![k] ? 'min' : 'max'](...tokens[n]!.map((i) => y(i)[k]!));
  const rate = (y: (i: number) => number[], i: number, k: number) => (y(i + 1)[k]! - y(i - 1)[k]!) / 2;
  const moves = idx.filter((i) => use[i - 1] && use[i + 1]);
  const sdv = SCORED.map((k) => Math.sqrt(moves.reduce((s, i) => s + rate((j) => r.his[j]!, i, k) ** 2, 0) / moves.length));
  const spreadOf = SCORED.map((k) => { const v = idx.map((i) => r.his[i]![k]!); const a = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / v.length); });
  const seen = new Map<string, number[]>();
  const residuals = () => {
    const p = ours(m, drive(sub, o), r.rest, seen);
    const out = new Float64Array((idx.length + moves.length + tokens.length + 2) * SCORED.length);
    const y: number[][] = [];
    let n = 0;
    for (const i of idx) {
      const at = (y[i] = p[i]!);
      SCORED.forEach((k, j) => { out[n++] = (0.6 * WEIGHT[FEATURES[k]!]! * (at[k]! - r.his[i]![k]!)) / sd[j]!; });
    }
    for (const i of moves) SCORED.forEach((k, j) => { out[n++] = (SPEED * WEIGHT[FEATURES[k]!]! * (rate((q) => y[q]!, i, k) - rate((q) => r.his[q]!, i, k))) / sdv[j]!; });
    const spread = (v: number[]) => { const a = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / v.length); };
    SCORED.forEach((k, j) => {
      const c = (FEATURES[k] === 'corner' ? LIVELY_CORNER : LIVELY) * WEIGHT[FEATURES[k]!]! * Math.sqrt(idx.length);
      out[n++] = c * (spread(idx.map((i) => y[i]![k]!)) / spreadOf[j]! - 1);
      out[n++] = c * (spread(moves.map((i) => rate((q) => y[q]!, i, k))) / sdv[j]! - 1);
    });
    tokens.forEach((_, q) => SCORED.forEach((k, j) => { out[n++] = (PEAKS * WEIGHT[FEATURES[k]!]! * (extreme((i) => y[i]!, q, k) - extreme((i) => r.his[i]!, q, k))) / sd[j]!; }));
    return out;
  };
  const priorCost = () => prior * params.reduce((s, q) => s + ((q.get() - q.prior) / q.scale) ** 2, 0);
  let e = residuals();
  let cost = e.reduce((s, x) => s + x * x, 0) + priorCost();
  let damp = 1;
  let stalled = 0;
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
    // one small step can be the damping's, not the end
    if (improved) stalled = 0;
    else if (++stalled > 1) break;
  }
  return { p, o, params };
}

if (process.argv[1]?.endsWith('fit.ts')) {
  const args = process.argv.slice(2);
  const prior = Number(args.includes('--prior') ? args[args.indexOf('--prior') + 1] : 10);
  const { r, m } = loadOverlay(args.includes('--head') ? args[args.indexOf('--head') + 1]! : 'head-owyn-b15');
  const speech = r.line.map((l) => l >= 0);
  // with the breath before a line and the settling after it
  const around = speech.map((_, i) => speech.slice(Math.max(0, i - 9), i + 10).some(Boolean));
  const generic = ours(m, drive(r, fresh().o), r.rest);
  console.log(`${speech.filter(Boolean).length} speech frames, ${new Set(r.line).size - 1} runs; profile as it is:`);
  console.table(errors(r.his, generic, speech));
  if (args.includes('--cv')) {
    // every line predicted by a table that never saw it
    const lines = [...new Set(r.line)].filter((l) => l >= 0);
    const held = generic.map((x) => x.slice());
    for (let f = 0; f < 5; f++) {
      const out = new Set(lines.filter((l) => l % 5 === f));
      const s = fit(r, m, r.line.map((l) => l >= 0 && !out.has(l)), prior);
      ours(m, drive(r, s.o), r.rest).forEach((x, i) => { if (out.has(r.line[i]!)) held[i] = x; });
    }
    console.log(`held-out lines (5-fold), prior ${prior}:`);
    console.table(errors(r.his, held, speech));
  }
  if (args.includes('--no-final')) process.exit(0);
  const s = fit(r, m, around, prior, true);
  console.log('fitted on every line:');
  console.table(errors(r.his, ours(m, drive(r, s.o), r.rest), speech));
  console.log(s.params.map((q) => `${q.name} ${q.prior.toFixed(2)}->${q.get().toFixed(2)}`).join('  '));
  if (!args.includes('--write')) process.exit(0);
  // a sound the script lacks takes after its nearest relative
  const shapes = s.p.shapes;
  const near = (to: string, from: string) => {
    const [g, x] = [START.shapes[from]!, shapes[from]!];
    const ratio = (a?: number, b?: number) => (b ? a! / b : 1);
    shapes[to]!.jaw *= ratio(x.jaw, g.jaw);
    for (const k of Object.keys(shapes[to]!.lips!) as Array<keyof LipShape>) shapes[to]!.lips![k]! *= ratio(x.lips![k], g.lips![k]);
  };
  near('OY', 'AO');
  shapes.ZH = structuredClone(shapes.JH!);
  const n = (v: number) => +v.toFixed(2);
  const rows = Object.entries(shapes).map(([ph, x]) =>
    `  ${ph}: { jaw: ${n(x.jaw)}, lips: { ${Object.entries(x.lips ?? {}).filter(([, v]) => v >= 0.03).map(([k, v]) => `${k}: ${n(v)}`).join(', ')} } },`);
  const f = s.p.flow!;
  const obj = (o: object): string => `{ ${Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'object' ? obj(v) : /Ms$/.test(k) ? Math.round(v) : n(v)}`).join(', ')} }`;
  writeFileSync('src/owynflow.ts', `// Generated by tools/lipsync/fit.ts --write from Owyn's reference reading (docs/architecture/lipsync-spec.md 5.7): what his
// mouth does on each sound and how it moves between them. Tongue, dominance and the f/v and ch/sh rules come from
// phonemeshapes.ts; owynshapes.ts (the first fit), owynflow2.ts (without the last three lip keys) and owynflow3.ts (the fit before) are kept for A/B and older heads.
import type { Flow } from './lipprofile';
import type { Shape } from './phonemeshapes';

export const FLOW_SHAPES: Record<string, Pick<Shape, 'jaw' | 'lips'>> = {
${rows.join('\n')}
};
export const FLOW_STRESS = { 0: ${n(s.p.stressJaw[0]!)}, 1: ${n(s.p.stressJaw[1]!)}, 2: ${n(s.p.stressJaw[2]!)} };
export const FLOW_SCHWA = ${n(s.p.schwa)};
export const FLOW_ROUND_AHEAD = ${n(s.p.roundAhead)};
export const FLOW: Flow = ${obj(f)};
export const FLOW_TIMING = { attackMs: ${Math.round(s.o.attackMs)}, releaseMs: ${Math.round(s.o.releaseMs)}, envelope: ${n(s.o.envelope)} };
`);
}
