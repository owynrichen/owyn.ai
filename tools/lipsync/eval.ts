// The lip-sync eval (docs/architecture/lipsync-spec.md section 4): drives a head exactly as the client does (track ->
// src/lipsync.ts -> src/mouth.ts, 60 fps on the audio clock) and measures the lips on the head's geometry against the
// audio and its forced alignment (tools/lipsync/align.ts). No rendering, no photos.
// Usage: npx tsx tools/lipsync/eval.ts [--head public/models/head.glb] [--out <dir>] [--opts '{"gain":1}']
//   --out: also writes metrics.json and one CSV of per-frame weights and measurements per clip
//   --expr <id|all>[:gain]: hold that expression (src/expressions.json) through every clip, at gain x its measured
//     weights; `all` runs each one in turn and prints the metrics side by side
//   --pulls <json>: with these changes to its keys (the scene editor's Face pulls)
//   Also printed: how far this head was from Owyn's own videos when the overlay last measured it (tools/overlay/run.ts --record)
//   --clips a,b: only these; --profile owyn|owyn-1|generic: whose way of speaking (src/lipprofile.ts, default owyn)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_LIPSYNC, Envelope, lipWeights, rigOf, type LipSyncOptions } from '../../src/lipsync.ts';
import { PROFILES } from '../../src/lipprofile.ts';
import { EXPRESSIONS_LIBRARY, findExpression } from '../../src/expressions.ts';
import { MouthDriver } from '../../src/mouth.ts';
import { ALIGNMENTS, type Alignments } from './align.ts';
import { decodeAll, loadClips, type Clip } from './audio.ts';
import { loadLandmarks, POSES, type Pose } from './landmarks.ts';

export const FPS = 60;
/** the face while speaking (src/life.ts EXPRESSIONS.speaking): speech layers on it */
const EXPRESSION: Record<string, number> = { mouthSmileLeft: 0.1, mouthSmileRight: 0.1, browInnerUp: 0.05 };
/** lip gap (mm over neutral) that reads as closed */
export const CLOSED = 1;
/** F/V as a viewer sees it: the upper incisors rest on the lower lip (mm), enough of them shows, for long enough (s) */
const TUCKED = (p: Pose) => p.bite <= 1 && p.show >= 1.5;
const TUCK_SEEN = 0.06;
/** CH/SH/ZH/JH: lips out, a flat opening narrower than neutral, over teeth that are together and visible */
const FLARED = (p: Pose) => p.protr >= 3 && p.square >= 0.75 && p.width >= 0.62 && p.width <= 0.9 && p.jaw <= 2 && p.show >= 1.5;

export type Frame = { t: number; w: Record<string, number>; p: Pose };

export function simulate(clip: Clip, pcm: Float32Array, rate: number, o: LipSyncOptions, pose: (w: Record<string, number>) => Pose, expression?: Record<string, number>): Frame[] {
  const env = new Envelope(rate);
  env.add(pcm);
  const driver = new MouthDriver();
  const frames: Frame[] = [];
  for (let t = -0.1; t < pcm.length / rate + 0.3; t += 1 / FPS) {
    driver.setTarget(lipWeights(clip.track, t, { ...o, aligned: clip.set === 'prebaked' }, env), o.smoothMs, !!o.profile?.flow);
    driver.step(1 / FPS);
    const w: Record<string, number> = { ...EXPRESSION };
    driver.combine(w, expression);
    frames.push({ t, w, p: pose(w) });
  }
  return frames;
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a: number[]) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
const max = (a: number[]) => a.reduce((x, y) => Math.max(x, y), -Infinity);
const min = (a: number[]) => a.reduce((x, y) => Math.min(x, y), Infinity);

export function envelopeRms(pcm: Float32Array, rate: number): number[] {
  const out: number[] = [];
  for (let t = -0.1; t < pcm.length / rate + 0.3; t += 1 / FPS) {
    const a = Math.max(0, Math.round((t - 0.015) * rate));
    const b = Math.min(pcm.length, Math.round((t + 0.015) * rate));
    let s = 0;
    for (let i = a; i < b; i++) s += pcm[i]! ** 2;
    out.push(b > a ? Math.sqrt(s / (b - a)) : 0);
  }
  return out;
}

/** best correlation of `y` (the mouth) with the loudness over lags of +-200 ms; positive lag = mouth late */
function correlate(env: number[], y: number[]): { r: number; lag: number } {
  let best = { r: NaN, lag: NaN };
  for (let ms = -200; ms <= 200; ms += 5) {
    const k = (ms / 1000) * FPS;
    const ys = env.map((_, i) => {
      const x = Math.max(0, Math.min(y.length - 1, i + k));
      const j = Math.floor(x);
      return y[j]! + (y[Math.min(y.length - 1, j + 1)]! - y[j]!) * (x - j);
    });
    const [mx, my] = [mean(env), mean(ys)];
    let sxy = 0, sxx = 0, syy = 0;
    env.forEach((x, i) => {
      sxy += (x - mx) * (ys[i]! - my);
      sxx += (x - mx) ** 2;
      syy += (ys[i]! - my) ** 2;
    });
    // a mouth that never moves (a hummed "hmm") has no lag to measure
    if (syy / env.length < 0.05) continue;
    const r = sxy / Math.sqrt(sxx * syy || 1);
    if (!(best.r >= r)) best = { r, lag: ms };
  }
  return best;
}

export type Tokens = {
  closure: Array<{ hit: number; err: number }>;
  ff: Array<{ dist: number; bite: number; show: number; held: number }>;
  ch: Array<{ ok: boolean; square: number; jaw: number }>;
  round: Array<{ width: number; protr: number }>;
  stress: { s: number[]; u: number[]; sj: number[]; uj: number[] };
  peaks: Record<string, number[]>;
};

export function measureClip(frames: Frame[], phones: Array<[string, number, number]>, env: number[]) {
  const win = (s: number, e: number, pad: number) => frames.filter((f) => f.t >= s - pad && f.t <= e + pad);
  const tokens: Tokens = { closure: [], ff: [], ch: [], round: [], stress: { s: [], u: [], sj: [], uj: [] }, peaks: {} };
  for (const [ph, s, e] of phones) {
    const p = ph.replace(/\d$/, '');
    const stress = ph.match(/\d$/)?.[0];
    const c = (s + e) / 2;
    if (p === 'P' || p === 'B' || p === 'M') {
      const hit = win(s, e, 0.025).some((f) => f.p.gap <= CLOSED) ? 1 : 0;
      // the closed run nearest the closure's centre, within +-80 ms of the phone
      const w = win(s, e, 0.08);
      const runs: Array<[number, number]> = [];
      w.forEach((f, i) => {
        if (f.p.gap > CLOSED) return;
        if (i && w[i - 1]!.p.gap <= CLOSED) runs.at(-1)![1] = f.t;
        else runs.push([f.t, f.t]);
      });
      const run = runs.sort((a, b) => Math.abs((a[0] + a[1]) / 2 - c) - Math.abs((b[0] + b[1]) / 2 - c))[0];
      tokens.closure.push({ hit, err: run ? ((run[0] + run[1]) / 2 - c) * 1000 : NaN });
    }
    const at = frames.reduce((a, b) => (Math.abs(b.t - c) < Math.abs(a.t - c) ? b : a));
    if (p === 'F' || p === 'V') {
      // the longest run of tucked frames
      let run = 0;
      let held = 0;
      for (const f of win(s, e, 0.03)) held = Math.max(held, (run = TUCKED(f.p) ? run + 1 / FPS : 0));
      tokens.ff.push({ dist: min(win(s, e, 0.025).map((f) => f.p.teethDist)), bite: at.p.bite, show: at.p.show, held });
    }
    if (p === 'CH' || p === 'SH' || p === 'ZH' || p === 'JH') tokens.ch.push({ ok: FLARED(at.p), square: at.p.square, jaw: at.p.jaw });
    if (p === 'OW' || p === 'UW' || p === 'UH' || p === 'AO' || p === 'W') {
      const w = win(s, e, 0.03);
      tokens.round.push({ width: min(w.map((f) => f.p.width)), protr: max(w.map((f) => f.p.protr)) });
    }
    const w = win(s, e, 0);
    if (!w.length || p === 'sil' || p === 'sp' || p === 'spn' || p === '') continue;
    const peak = max(w.map((f) => f.p.aperture));
    (tokens.peaks[p] ??= []).push(peak);
    if (stress !== undefined) {
      const jaw = max(w.map((f) => f.p.jaw));
      (stress === '1' ? tokens.stress.s : tokens.stress.u).push(peak);
      (stress === '1' ? tokens.stress.sj : tokens.stress.uj).push(jaw);
    }
  }
  const ap = frames.map((f) => f.p.aperture);
  const jaw = frames.map((f) => f.p.jaw);
  const vel = jaw.slice(1).map((v, i) => (v - jaw[i]!) * FPS);
  const acc = vel.slice(1).map((v, i) => (v - vel[i]!) * FPS);
  const jerk = acc.slice(1).map((v, i) => (v - acc[i]!) * FPS);
  const peakE = max(env);
  const silent = frames.filter((_, i) => env[i]! < peakE * 0.03).map((f) => f.p.aperture);
  const open = correlate(env, ap);
  const jawC = correlate(env, jaw);
  return {
    tokens,
    open,
    jawC,
    violations: vel.filter((v) => Math.abs(v) > 300).length,
    seconds: frames.length / FPS,
    jerk: Math.sqrt(mean(jerk.map((x) => x * x))) / 1000,
    silent: mean(silent) / Math.max(1e-6, max(ap)),
    asym: mean(frames.map((f) => f.p.asym).filter(Number.isFinite)),
  };
}

export type Summary = Record<string, number>;

export function summarise(rows: ReturnType<typeof measureClip>[]): Summary {
  const closure = rows.flatMap((r) => r.tokens.closure);
  const ff = rows.flatMap((r) => r.tokens.ff);
  const ch = rows.flatMap((r) => r.tokens.ch);
  const round = rows.flatMap((r) => r.tokens.round);
  const st = (k: 's' | 'u' | 'sj' | 'uj') => rows.flatMap((r) => r.tokens.stress[k]);
  const peaks: Record<string, number[]> = {};
  for (const r of rows) for (const [p, v] of Object.entries(r.tokens.peaks)) (peaks[p] ??= []).push(...v);
  const lags = rows.map((r) => r.open.lag).filter(Number.isFinite);
  const pct = (a: boolean[]) => mean(a.map(Number)) * 100;
  const n = (x: number, d = 2) => +x.toFixed(d);
  return {
    'closure p/b/m closed %': n(pct(closure.map((c) => !!c.hit)), 1),
    'closure centre |err| ms': n(mean(closure.map((c) => Math.abs(c.err)).filter(Number.isFinite)), 1),
    'closure centre within 25 ms %': n(pct(closure.map((c) => Math.abs(c.err) <= 25 && !!c.hit)), 1),
    'f/v tucked, seen >= 60 ms %': n(pct(ff.map((f) => f.held >= TUCK_SEEN - 1e-6)), 1),
    'f/v incisors to lip mm (mid-phone)': n(mean(ff.map((f) => f.bite))),
    'f/v upper teeth shown mm': n(mean(ff.map((f) => f.show))),
    'f/v any lip vertex within 2 mm % (old)': n(pct(ff.map((f) => f.dist <= 2)), 1),
    'ch/sh/zh/jh flared %': n(pct(ch.map((c) => c.ok)), 1),
    'ch/sh squareness': n(mean(ch.map((c) => c.square).filter(Number.isFinite))),
    'ch/sh jaw mm': n(mean(ch.map((c) => c.jaw))),
    'rounded width % of neutral': n(mean(round.map((r) => r.width)) * 100, 1),
    'rounded protrusion mm': n(mean(round.map((r) => r.protr))),
    'aperture r': n(mean(rows.map((r) => r.open.r).filter(Number.isFinite))),
    'aperture lag ms (mean)': n(mean(lags), 1),
    'aperture |lag| ms': n(mean(lags.map(Math.abs)), 1),
    'clips with |lag| <= 20 ms %': n(pct(lags.map((l) => Math.abs(l) <= 20)), 0),
    'jaw r': n(mean(rows.map((r) => r.jawC.r).filter(Number.isFinite))),
    'stressed/unstressed aperture': n(mean(st('s')) / mean(st('u'))),
    'stressed/unstressed jaw': n(mean(st('sj')) / mean(st('uj'))),
    'jaw velocity violations /s': n(rows.reduce((a, r) => a + r.violations, 0) / rows.reduce((a, r) => a + r.seconds, 0)),
    'jaw jerk rms m/s3': n(mean(rows.map((r) => r.jerk)), 1),
    'silent aperture % of peak': n(mean(rows.map((r) => r.silent).filter(Number.isFinite)) * 100, 1),
    // not p/b/m: the opening in a shut sound is its neighbours', and closure is measured above
    'same-phoneme peak spread %': n(mean(Object.entries(peaks).filter(([p, v]) => !/^[PBM]$/.test(p) && v.length >= 4 && mean(v) > 1).map(([, v]) => v).map((v) => sd(v) / mean(v))) * 100, 1),
    'lip asymmetry %': n(mean(rows.map((r) => r.asym).filter(Number.isFinite)) * 100, 1),
    'tokens p/b/m': closure.length,
    'tokens f/v': ff.length,
    'tokens ch/sh/zh/jh': ch.length,
    'tokens rounded': round.length,
  };
}

type VideoRun = { sha256: string; profile: string; modes: { lips: { measures: Record<string, Record<string, number | null>> } } };
/** the overlay's averages for exactly this head file and way of speaking, by clip */
export function againstVideo(headFile: string, profile: string, file = 'tools/lipsync/owyn-video.json'): Record<string, VideoRun['modes']['lips']['measures']> {
  if (!existsSync(file)) return {};
  const hash = createHash('sha256').update(readFileSync(headFile)).digest('hex');
  const { runs } = JSON.parse(readFileSync(file, 'utf8')) as { runs: Record<string, VideoRun> };
  return Object.fromEntries(Object.entries(runs).filter(([, r]) => r.sha256 === hash && r.profile === profile).map(([k, r]) => [k.split('/')[0]!, r.modes.lips.measures]));
}

if (process.argv[1]?.endsWith('eval.ts')) {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const headFile = opt('--head') ?? 'public/models/head.glb';
  const out = opt('--out');
  const profile = PROFILES[opt('--profile') ?? 'owyn']!;
  const o: LipSyncOptions = { ...DEFAULT_LIPSYNC, ...profile.options, profile, ...(opt('--opts') ? JSON.parse(opt('--opts')!) : {}) };
  const only = opt('--clips')?.split(',');
  const align: Alignments = JSON.parse(readFileSync(ALIGNMENTS, 'utf8'));
  const clips = loadClips().filter((c) => align[c.id] && (!only || only.includes(c.id)));
  const audio = await decodeAll(clips);
  const head = await loadLandmarks(headFile, opt('--pulls'));
  const { loadMeshes } = await import('./geom.ts');
  const keys = (await loadMeshes(headFile)).get('head')!.morphTargetDictionary!;
  o.rig = rigOf((k) => k in keys);
  const expr = opt('--expr');
  if (expr) {
    const [name = '', gain] = expr.split(':');
    const list = name === 'all' ? EXPRESSIONS_LIBRARY : [findExpression(name)!];
    const table: Record<string, Summary> = {};
    for (const e of [null, ...list]) {
      const w = e && Object.fromEntries(Object.entries(e.weights).map(([k, v]) => [k, v * (Number(gain) || 1)]));
      const ms = clips.map((c) => measureClip(simulate(c, audio.get(c.id)!.pcm, audio.get(c.id)!.rate, o, head.pose, w ?? undefined), align[c.id]!, envelopeRms(audio.get(c.id)!.pcm, audio.get(c.id)!.rate)));
      table[e?.id ?? '(none)'] = summarise(ms);
    }
    const keys = Object.keys(table['(none)']!).filter((k) => /closure|f\/v|ch\/sh|rounded|aperture r|jaw r|lag|silent/.test(k));
    console.log(`${headFile} (rig ${o.rig}): ${clips.length} clips, expression held at ${gain || 1} x measured`);
    for (const k of keys) console.log(k.padEnd(42), Object.entries(table).map(([id, t]) => `${id} ${t[k]}`).join(' | '));
    if (out) mkdirSync(out, { recursive: true });
    if (out) writeFileSync(`${out}/expressions.json`, JSON.stringify({ head: headFile, gain: Number(gain) || 1, table }, null, 1) + '\n');
    process.exit(0);
  }
  const rows: Array<{ clip: Clip; m: ReturnType<typeof measureClip> }> = [];
  if (out) mkdirSync(out, { recursive: true });
  for (const c of clips) {
    const a = audio.get(c.id)!;
    const frames = simulate(c, a.pcm, a.rate, o, head.pose);
    rows.push({ clip: c, m: measureClip(frames, align[c.id]!, envelopeRms(a.pcm, a.rate)) });
    if (!out) continue;
    const keys = [...new Set(frames.flatMap((f) => Object.keys(f.w)))].sort();
    writeFileSync(`${out}/${c.id}.csv`, ['t', ...POSES, ...keys].join(',') + '\n' +
      frames.map((f) => [f.t.toFixed(3), ...POSES.map((k) => f.p[k].toFixed(3)), ...keys.map((k) => (f.w[k] ?? 0).toFixed(3))].join(',')).join('\n') + '\n');
  }
  const summary = Object.fromEntries((['all', 'live', 'prebaked'] as const).map((set) => [set, summarise(rows.filter((r) => set === 'all' || r.clip.set === set).map((r) => r.m))]));
  console.log(`${headFile} (rig ${o.rig}): ${clips.length} clips; landmarks ${JSON.stringify(head.info)}`);
  console.table(Object.fromEntries(Object.keys(summary.all!).map((k) => [k, { all: summary.all![k], live: summary.live![k], prebaked: summary.prebaked![k] }])));
  const video = againstVideo(headFile, opt('--profile') ?? 'owyn');
  for (const [clip, measures] of Object.entries(video)) {
    console.log(`against Owyn's video "${clip}", mm:`);
    console.table(measures);
  }
  if (out) {
    const clipRows = rows.map((r) => ({ clip: r.clip.id, lag: r.m.open.lag, r: +r.m.open.r.toFixed(2) }));
    writeFileSync(`${out}/metrics.json`, JSON.stringify({ head: headFile, summary, video, clips: clipRows }, null, 1) + '\n');
  }
}
