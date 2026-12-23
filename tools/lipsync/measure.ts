// Offline lip-sync check on the real filler clips (Owyn's voice, public/fillers/): decodes each MP3 in headless
// Chromium, runs the old pipeline (grapheme track, 60 ms crossfade, per-frame smoothing) and the new one (phoneme
// track, src/lipsync.ts coarticulation + envelope, time-based smoothing) at 60 fps, and measures them against the
// audio itself:
//   lag      the shift (ms) that best correlates mouth openness with the loudness envelope (+ = mouth late)
//   PP err   for each p/b/m: when viseme_PP peaks minus when the audio is quietest in that closure (ms)
//   PP min   mouth openness at the audio's closure, as a share of the clip's widest opening (0 = shut)
//   PP max   the strongest viseme_PP weight reached
//   silent   mean openness where the audio is silent (share of widest)
// Usage: npx tsx tools/lipsync/measure.ts [--before old-manifest.json] [--latency ms]
//   --before: the old run's manifest (its grapheme tracks); default: rebuilt from the stored word timings
//   --opts '{"anticipationMs":40}': LipSyncOptions overrides for the new pipeline
//   --latency: device output latency the old player didn't compensate (it drew the mouth that much early)
import { existsSync, readFileSync } from 'node:fs';
import type { FillerManifest } from '../../shared/fillers.ts';
import type { Viseme } from '../../shared/protocol.ts';
import { DEFAULT_LIPSYNC, Envelope, JAW, lipWeights } from '../../src/lipsync.ts';
import { legacyGraphemes, legacySample } from '../fillers/legacy.ts';

const MP3_DELAY = 0.025;
const FPS = 60;
const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const latency = Number(opt('--latency') ?? 0) / 1000;
const LIP = { ...DEFAULT_LIPSYNC, ...(opt('--opts') ? JSON.parse(opt('--opts')!) : {}) };
const manifest: FillerManifest = JSON.parse(readFileSync('public/fillers/manifest.json', 'utf8'));
const before: FillerManifest | null = opt('--before') ? JSON.parse(readFileSync(opt('--before')!, 'utf8')) : null;

function findChrome() {
  if (process.env.OWYN_CHROME) return process.env.OWYN_CHROME;
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(mac)) return mac;
  for (const linux of ['/usr/bin/google-chrome', '/usr/bin/chromium']) if (existsSync(linux)) return linux;
  return undefined; // playwright's own
}

async function decodeAll(files: string[]): Promise<Record<string, { rate: number; pcm: number[] }>> {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: findChrome() });
  const page = await browser.newPage();
  const out: Record<string, { rate: number; pcm: number[] }> = {};
  for (const f of files) {
    const b64 = readFileSync(`public/fillers/${f}`).toString('base64');
    out[f] = await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const ctx = new OfflineAudioContext(1, 22050, 22050);
      const buf = await ctx.decodeAudioData(bytes.buffer);
      return { rate: buf.sampleRate, pcm: Array.from(buf.getChannelData(0)) };
    }, b64);
  }
  await browser.close();
  return out;
}

/** old track rebuilt from word timings: graphemes spread evenly over each word, silence at word ends */
function legacyTrack(words: NonNullable<FillerManifest['clips'][0]['words']>): Viseme[] {
  const out: Viseme[] = [];
  for (const w of words) {
    const g = legacyGraphemes(w.word);
    const step = (w.end - w.start) / Math.max(1, w.word.length);
    for (const [i, , v] of g) {
      if (out.at(-1)?.viseme === v) continue;
      out.push({ t: w.start + i * step, viseme: v, weight: v === 'viseme_sil' ? 0 : /_(aa|E|I|O|U)$/.test(v) ? 1 : 0.7 });
    }
    out.push({ t: w.end, viseme: 'viseme_sil', weight: 0 });
  }
  return out;
}

const openness = (w: Record<string, number>) => Object.entries(w).reduce((n, [k, v]) => n + (k === 'jawOpen' ? v : (JAW[k] ?? 0) * v), 0);

type Frame = { t: number; open: number; pp: number };
function simulate(sample: (t: number) => Record<string, number>, dur: number, smooth: (cur: number, target: number) => number): Frame[] {
  const cur: Record<string, number> = {};
  const frames: Frame[] = [];
  for (let t = -0.1; t < dur + 0.3; t += 1 / FPS) {
    const target = sample(t);
    for (const k of new Set([...Object.keys(cur), ...Object.keys(target)])) cur[k] = smooth(cur[k] ?? 0, target[k] ?? 0);
    frames.push({ t, open: openness(cur), pp: cur.viseme_PP ?? 0 });
  }
  return frames;
}

function rmsTrack(pcm: number[], rate: number, hop = 0.005, win = 0.02): Array<{ t: number; e: number }> {
  const out: Array<{ t: number; e: number }> = [];
  for (let t = 0; t < pcm.length / rate; t += hop) {
    const a = Math.max(0, Math.round((t - win / 2) * rate));
    const b = Math.min(pcm.length, Math.round((t + win / 2) * rate));
    let s = 0;
    for (let i = a; i < b; i++) s += pcm[i]! ** 2;
    out.push({ t, e: Math.sqrt(s / Math.max(1, b - a)) });
  }
  return out;
}

function interp(frames: Frame[], t: number, key: 'open' | 'pp'): number {
  const i = Math.floor((t + 0.1) * FPS);
  const a = frames[Math.max(0, Math.min(frames.length - 1, i))]!;
  const b = frames[Math.max(0, Math.min(frames.length - 1, i + 1))]!;
  const f = Math.min(1, Math.max(0, (t - a.t) * FPS));
  return a[key] + (b[key] - a[key]) * f;
}

function metrics(frames: Frame[], env: Array<{ t: number; e: number }>, pps: Array<[number, number]>) {
  const peakE = Math.max(...env.map((x) => x.e));
  const maxOpen = Math.max(1e-6, ...frames.map((f) => f.open));
  // lag: correlation of openness(t + lag) with envelope(t)
  let best = { lag: 0, r: -2 };
  for (let lag = -0.2; lag <= 0.2001; lag += 0.005) {
    const xs = env.map((x) => x.e);
    const ys = env.map((x) => interp(frames, x.t + lag, 'open'));
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    xs.forEach((x, i) => {
      sxy += (x - mx) * (ys[i]! - my);
      sxx += (x - mx) ** 2;
      syy += (ys[i]! - my) ** 2;
    });
    // a mouth that never moves (a hummed "hmm" is all lips-closed) has no lag to measure
    if (syy < 1e-6) break;
    const r = sxy / Math.sqrt(sxx * syy || 1);
    if (r > best.r) best = { lag, r };
  }
  const ppErr: number[] = [];
  const ppMin: number[] = [];
  const ppMax: number[] = [];
  for (const [s, e] of pps) {
    const win = env.filter((x) => x.t >= s - 0.04 && x.t <= e + 0.04);
    if (!win.length) continue;
    const quiet = win.reduce((a, b) => (b.e < a.e ? b : a));
    // only real closures: the audio must dip well below the speech around it (not a hummed "mm")
    const ctxMax = Math.max(...env.filter((x) => Math.abs(x.t - quiet.t) < 0.2).map((x) => x.e));
    if (quiet.e > ctxMax * 0.35) continue;
    const around = frames.filter((f) => f.t >= quiet.t - 0.15 && f.t <= quiet.t + 0.15);
    // centre of the closure plateau (frames within 80% of the peak, contiguous with it)
    const peak = around.reduce((a, b) => (b.pp > a.pp ? b : a));
    let i0 = around.indexOf(peak);
    let i1 = i0;
    while (i0 > 0 && around[i0 - 1]!.pp >= peak.pp * 0.8) i0--;
    while (i1 < around.length - 1 && around[i1 + 1]!.pp >= peak.pp * 0.8) i1++;
    ppErr.push(((around[i0]!.t + around[i1]!.t) / 2 - quiet.t) * 1000);
    ppMin.push(interp(frames, quiet.t, 'open') / maxOpen);
    ppMax.push(Math.max(...around.map((f) => f.pp)));
  }
  const silent = env.filter((x) => x.e < peakE * 0.03).map((x) => interp(frames, x.t, 'open') / maxOpen);
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const moved = best.r > -2;
  return { lagMs: moved ? Math.round(best.lag * 1000) : NaN, r: moved ? +best.r.toFixed(2) : NaN, ppErrMs: Math.round(mean(ppErr)), ppAbsErrMs: Math.round(mean(ppErr.map(Math.abs))), ppMin: +mean(ppMin).toFixed(2), ppMax: +mean(ppMax).toFixed(2), silent: +mean(silent).toFixed(2), n: ppErr.length };
}

const clips = manifest.clips.filter((c) => c.kind !== 'breath' && c.words?.length);
const audio = await decodeAll(clips.map((c) => c.file));
const rows: Array<Record<string, string | number>> = [];
const totals = { before: [] as ReturnType<typeof metrics>[], after: [] as ReturnType<typeof metrics>[] };
for (const c of clips) {
  const { rate, pcm } = audio[c.file]!;
  const dur = pcm.length / rate;
  const env = rmsTrack(pcm, rate);
  // the player's envelope skips the decoder priming, as the player does
  const lipEnv = new Envelope(rate);
  lipEnv.add(Float32Array.from(pcm.slice(Math.round(MP3_DELAY * rate))));
  // bilabial segments in buffer time, from the new (phoneme) track
  const pps: Array<[number, number]> = [];
  c.visemes.forEach((v, i) => {
    if (v.viseme === 'viseme_PP') pps.push([v.t + MP3_DELAY, (c.visemes[i + 1]?.t ?? v.t + 0.08) + MP3_DELAY]);
  });
  const oldTrack = before?.clips.find((b) => b.id === c.id)?.visemes ?? legacyTrack(c.words!);
  // old: no latency compensation (mouth early by `latency`), 0.35 per-frame smoothing, jawOpen = sum of JAW
  const oldFrames = simulate(
    (t) => {
      const w = legacySample(oldTrack, t - MP3_DELAY + latency);
      return { ...w, jawOpen: Math.min(1, Object.entries(w).reduce((n, [k, v]) => n + (JAW[k] ?? 0) * v, 0)) };
    },
    dur,
    (cur, target) => cur + (target - cur) * 0.35,
  );
  const a = 1 - Math.exp(-1000 / FPS / LIP.smoothMs);
  const newFrames = simulate((t) => lipWeights(c.visemes, t - MP3_DELAY, LIP, lipEnv), dur, (cur, target) => cur + (target - cur) * a);
  const b = metrics(oldFrames, env, pps);
  const n = metrics(newFrames, env, pps);
  totals.before.push(b);
  totals.after.push(n);
  rows.push({ clip: c.id, pp: n.n, 'lag ms': `${b.lagMs} -> ${n.lagMs}`, r: `${b.r} -> ${n.r}`, 'PP err ms': `${b.ppErrMs} -> ${n.ppErrMs}`, 'PP min': `${b.ppMin} -> ${n.ppMin}`, 'PP max': `${b.ppMax} -> ${n.ppMax}`, silent: `${b.silent} -> ${n.silent}` });
}
if (!args.includes('--quiet')) console.table(rows);
const avg = (xs: ReturnType<typeof metrics>[], k: keyof ReturnType<typeof metrics>) => {
  const v = xs.map((x) => x[k] as number).filter((x) => Number.isFinite(x));
  return +(v.reduce((p, q) => p + q, 0) / v.length).toFixed(2);
};
const summary: Record<string, string> = {};
for (const k of ['lagMs', 'r', 'ppErrMs', 'ppAbsErrMs', 'ppMin', 'ppMax', 'silent'] as const) summary[k] = `${avg(totals.before, k)} -> ${avg(totals.after, k)}`;
console.log(`latency assumed for the old player: ${latency * 1000} ms`);
console.table(summary);
