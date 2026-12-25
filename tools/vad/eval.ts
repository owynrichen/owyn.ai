// Offline VAD evaluation: synthetic scenes built from real speech (Owyn's filler clips and macOS `say` sentences,
// tools/vad/fixtures.ts) plus synthetic room noise, music and Owyn's own voice leaking back at -20 dB, run through
// the real VoiceInput (src/voice.ts) with the energy VAD and with Silero (src/silero.ts, onnxruntime-web WASM in
// Node). Reports false starts, missed starts, premature ends, start and end-of-speech latency, and Silero's CPU cost.
//   npx tsx tools/vad/eval.ts [--sweep] [--write]   (--write saves the scene WAVs to tools/vad/.cache/scenes/)
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { SileroModel, SILERO_WINDOW } from '../../src/silero';
import { DEFAULT_VAD, type VadOptions } from '../../src/vad';
import { VoiceInput, type SpeechScorer } from '../../src/voice';
import { buildFixtures, CACHE, load, RATE, writeWav } from './fixtures';

const FRAME = 320;
const PREROLL_MS = 300;

type Utt = { start: number; end: number; label: string }; // seconds, first and last voiced sample of the clean speech
type Scene = { name: string; x: Float32Array; utts: Utt[]; owner: [number, number][] };

// deterministic noise
let seed = 1;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

const rmsOf = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
};

/** First and last 10 ms block of a clean clip above -35 dB of its loudest block. */
function voicedBounds(x: Float32Array): [number, number] {
  const B = 160;
  const e: number[] = [];
  for (let i = 0; i + B <= x.length; i += B) e.push(rmsOf(x, i, i + B));
  const thr = Math.max(...e) * 10 ** (-35 / 20);
  const first = e.findIndex((v) => v > thr);
  let last = e.length - 1;
  while (last > 0 && e[last]! <= thr) last--;
  return [first * B, (last + 1) * B];
}

class Builder {
  x: Float32Array;
  utts: Utt[] = [];
  owner: [number, number][] = [];
  t = 0;
  constructor(seconds: number) {
    this.x = new Float32Array(Math.round(seconds * RATE));
  }
  silence(s: number) {
    this.t += Math.round(s * RATE);
  }
  /** One utterance: clips (normalised to `peak`) joined by `gap` seconds of silence. */
  say(clips: Float32Array[], gap: number, label: string, peak = 0.4) {
    let first = -1;
    let last = 0;
    for (const [k, c] of clips.entries()) {
      const [a, b] = voicedBounds(c);
      const seg = c.subarray(a, b);
      let m = 0;
      for (const v of seg) m = Math.max(m, Math.abs(v));
      const g = peak / Math.max(m, 1e-6);
      if (this.t + seg.length > this.x.length) break;
      for (let i = 0; i < seg.length; i++) this.x[this.t + i]! += seg[i]! * g;
      if (first < 0) first = this.t;
      this.t += seg.length;
      last = this.t;
      if (k < clips.length - 1) this.t += Math.round(gap * RATE);
    }
    this.utts.push({ start: first / RATE, end: last / RATE, label });
  }
  /** Adds `y` from `at` seconds (no ground-truth speech: noise or echo). */
  mix(y: Float32Array, at = 0, gain = 1) {
    const o = Math.round(at * RATE);
    for (let i = 0; i < y.length && o + i < this.x.length; i++) this.x[o + i]! += y[i]! * gain;
  }
}

const white = (n: number, level: number) => Float32Array.from({ length: n }, () => gauss() * level);

/** Pink-ish room noise: white through a one-pole low-pass, plus a 50 Hz hum. */
function room(n: number, level: number) {
  const y = new Float32Array(n);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    lp += (gauss() - lp) * 0.05;
    y[i] = lp * level * 4 + Math.sin((2 * Math.PI * 50 * i) / RATE) * level * 0.3;
  }
  return y;
}

/** Synthetic music: a chord progression of harmonic tones, a bass line, a kick and hi-hats at 110 bpm. */
function music(n: number, level: number) {
  const y = new Float32Array(n);
  const chords = [
    [220, 277.2, 329.6],
    [196, 246.9, 293.7],
    [174.6, 220, 261.6],
    [196, 246.9, 311.1],
  ];
  const beat = Math.round((60 / 110) * RATE);
  for (let i = 0; i < n; i++) {
    const bar = Math.floor(i / (beat * 4)) % chords.length;
    const t = i / RATE;
    let v = 0;
    for (const f of chords[bar]!) for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * f * h * t) / (h * h);
    v *= 0.15;
    v += Math.sin(2 * Math.PI * (chords[bar]![0]! / 2) * t) * 0.25;
    const inBeat = i % beat;
    v += Math.sin(2 * Math.PI * 60 * (inBeat / RATE)) * Math.exp(-inBeat / (0.05 * RATE)) * 0.6; // kick
    const half = (i + beat / 2) % beat;
    v += gauss() * Math.exp(-half / (0.015 * RATE)) * 0.15; // hi-hat
    y[i] = v * level;
  }
  return y;
}

function scenes(): Scene[] {
  const owyn = load('owyn-').map((c) => c.x);
  const sentences = load('say-').map((c) => c.x);
  const slow = [0, 1, 2].map((i) => load(`slow-${i}-`).map((c) => c.x)).filter((p) => p.length);
  const speech = [...sentences, ...owyn.filter((c) => c.length > 0.8 * RATE)];
  if (!speech.length) throw new Error('no fixtures: run on macOS with Chrome, see tools/vad/fixtures.ts');
  const out: Scene[] = [];

  // 1. quiet room: sentences and Owyn's phrases, 3 s apart
  {
    seed = 1;
    const b = new Builder(80);
    b.silence(2);
    for (const [i, s] of speech.entries()) {
      b.say([s], 0, `utt${i}`, 0.25 + rand() * 0.3);
      b.silence(2.5 + rand());
    }
    b.mix(room(b.x.length, 0.002));
    out.push({ name: 'quiet room', x: b.x, utts: b.utts, owner: [] });
  }
  // 2. music in the room (speech ~10 dB above it); 10 s of music alone first
  {
    seed = 2;
    const b = new Builder(90);
    b.silence(10);
    for (const [i, s] of speech.entries()) {
      b.say([s], 0, `utt${i}`, 0.35);
      b.silence(3 + rand());
    }
    const m = music(b.x.length, 1);
    b.mix(m, 0, 0.028 / rmsOf(m)); // speech rms ~0.09: music ~10 dB below
    b.mix(room(b.x.length, 0.002));
    out.push({ name: 'music', x: b.x, utts: b.utts, owner: [] });
  }
  // 3. noisy cafe-ish: room noise ~15 dB below speech plus loud bursts (door, cups)
  {
    seed = 3;
    const b = new Builder(80);
    b.silence(4);
    for (const [i, s] of speech.entries()) {
      b.say([s], 0, `utt${i}`, 0.35);
      b.silence(2 + rand() * 2);
    }
    b.mix(room(b.x.length, 0.012));
    for (let t = 3; t < 78; t += 7.3) b.mix(white(Math.round(0.12 * RATE), 0.15).map((v, i) => v * Math.exp(-i / 600)), t);
    out.push({ name: 'noise + clatter', x: b.x, utts: b.utts, owner: [] });
  }
  // 4. Owyn's own voice leaking back from the speaker at -20 dB (and a poor echo canceller's -12 dB) while he talks
  //    (barge-in mode); the visitor talks over him in every other block
  for (const db of [20, 12]) {
    seed = 4;
    const b = new Builder(150);
    const echo = new Float32Array(Math.round(8 * RATE));
    for (let p = 0, k = 0; p < echo.length; k++) {
      const c = owyn[k % owyn.length]!;
      echo.set(c.subarray(0, Math.min(c.length, echo.length - p)), p);
      p += c.length + Math.round(0.15 * RATE);
    }
    const g = 0.4 / echo.reduce((m, v) => Math.max(m, Math.abs(v)), 0) / 10 ** (db / 20); // relative to a 0.4 peak
    const owner: [number, number][] = [];
    for (let blk = 0; blk < 15; blk++) {
      const at = 1 + blk * 9.5;
      owner.push([at, at + 8]);
      if (blk % 3 !== 0) {
        // the visitor talks over him; the player stops ~0.4 s later (the VAD's barge-in delay), so the echo stops too
        const v0 = at + 2 + rand() * 2;
        b.t = Math.round(v0 * RATE);
        b.say([speech[blk % speech.length]!], 0, `barge${blk}`, 0.35);
        b.mix(echo.subarray(0, Math.round((v0 + 0.4 - at) * RATE)), at, g);
      } else b.mix(echo, at, g);
    }
    b.mix(room(b.x.length, 0.002));
    out.push({ name: `echo -${db} dB (barge-in)`, x: b.x, utts: b.utts, owner });
  }
  // 5. slow talkers: phrases with 0.5-0.9 s pauses inside one utterance
  if (slow.length) {
    seed = 5;
    const b = new Builder(90);
    b.silence(2);
    for (let r = 0; r < 3; r++)
      for (const [i, p] of slow.entries()) {
        b.say(p, 0.5 + r * 0.2, `slow${i}-${0.5 + r * 0.2}s`, 0.35);
        b.silence(3);
      }
    b.mix(room(b.x.length, 0.002));
    out.push({ name: 'slow talker (0.5/0.7/0.9 s pauses)', x: b.x, utts: b.utts, owner: [] });
  }
  return out;
}

// a plain loop: Int16Array.from with a mapper is ~20x slower, and every config of a sweep converts every scene
function toPcm16(x: Float32Array) {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767);
  return out;
}

/** Replays precomputed window probabilities in step with the frames fed (as the worker would, with no lag). */
class Replay implements SpeechScorer {
  ready = true;
  failed = false;
  onScore: ((p: number, end: number) => void) | null = null;
  private fed = 0;
  private k = 0;
  constructor(private probs: Float32Array) {}
  feed(pcm: Int16Array) {
    this.fed += pcm.length;
    while ((this.k + 1) * SILERO_WINDOW <= this.fed && this.k < this.probs.length) {
      this.onScore?.(this.probs[this.k]!, (this.k + 1) * SILERO_WINDOW);
      this.k++;
    }
  }
  reset() {}
}

type Result = { falseStarts: number; falseBarge: number; missed: number; premature: number; clipped: number; startLat: number[]; endLat: number[]; utts: number };

function run(scene: Scene, probs: Float32Array | null, vad: Partial<VadOptions>): Result {
  const events: { t: number; kind: 'start' | 'end' }[] = [];
  let t = 0;
  const v = new VoiceInput({
    sendAudio: () => true,
    sendEnd: () => true,
    sendCancel: () => {},
    onSpeechStart: () => events.push({ t, kind: 'start' }),
    onSpeechEnd: () => events.push({ t, kind: 'end' }),
    prerollMs: PREROLL_MS,
    vad,
  });
  v.setMode('handsfree');
  if (probs) v.setScorer(new Replay(probs));
  const pcm = toPcm16(scene.x);
  let interruptedAt = -1;
  for (let i = 0; i + FRAME <= pcm.length; i += FRAME) {
    t = (i + FRAME) / RATE;
    const range = scene.owner.find(([a, b]) => t >= a && t < b);
    // a barge-in stops Owyn: the rest of that block isn't "Owyn speaking" any more
    if (range && events.length && events.at(-1)!.kind === 'start' && events.at(-1)!.t >= range[0]) interruptedAt = range[0];
    v.ownerSpeaking = !!range && interruptedAt !== range[0];
    v.frame(pcm.subarray(i, i + FRAME));
  }
  const r: Result = { falseStarts: 0, falseBarge: 0, missed: 0, premature: 0, clipped: 0, startLat: [], endLat: [], utts: scene.utts.length };
  for (const e of events.filter((e) => e.kind === 'start')) {
    if (scene.utts.some((u) => e.t >= u.start - 0.05 && e.t <= u.end + 0.3)) continue;
    if (scene.owner.some(([a, b]) => e.t >= a && e.t < b)) r.falseBarge++;
    else r.falseStarts++;
  }
  for (const u of scene.utts) {
    const st = events.find((e) => e.kind === 'start' && e.t >= u.start - 0.05 && e.t <= u.end + 0.3);
    if (!st) {
      if (process.env.VAD_DEBUG) console.log('  missed', scene.name, probs ? 'silero' : 'energy', u.label, u.start.toFixed(2), u.end.toFixed(2), events.filter((e) => Math.abs(e.t - u.start) < 15).map((e) => `${e.kind}@${e.t.toFixed(2)}`).join(' '));
      r.missed++;
      continue;
    }
    r.startLat.push((st.t - u.start) * 1000);
    if (st.t - PREROLL_MS / 1000 > u.start) r.clipped++;
    const ends = events.filter((e) => e.kind === 'end' && e.t > st.t);
    r.premature += ends.filter((e) => e.t < u.end).length;
    const fin = ends.find((e) => e.t >= u.end);
    if (fin) r.endLat.push((fin.t - u.end) * 1000);
  }
  return r;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};

async function sileroProbs(model: SileroModel, x: Float32Array, times: number[]) {
  model.reset();
  const pcm = toPcm16(x);
  const probs: number[] = [];
  for (let i = 0; i + SILERO_WINDOW <= pcm.length; i += SILERO_WINDOW) {
    for (const r of await model.feed(pcm.subarray(i, i + SILERO_WINDOW))) {
      probs.push(r.prob);
      times.push(model.lastMs);
    }
  }
  return Float32Array.from(probs);
}

function summarise(all: Result[]) {
  const sum = (k: keyof Result) => all.reduce((a, r) => a + (r[k] as number), 0);
  const startLat = all.flatMap((r) => r.startLat);
  const endLat = all.flatMap((r) => r.endLat);
  return {
    falseStarts: sum('falseStarts'),
    falseBarge: sum('falseBarge'),
    missed: `${sum('missed')}/${sum('utts')}`,
    premature: sum('premature'),
    clipped: sum('clipped'),
    startMs: `${Math.round(pct(startLat, 0.5))}/${Math.round(pct(startLat, 0.9))}`,
    endMs: `${Math.round(pct(endLat, 0.5))}/${Math.round(pct(endLat, 0.9))}`,
  };
}

await buildFixtures();
ort.env.wasm.numThreads = 1;
const model = await SileroModel.create(ort, readFileSync(join(import.meta.dirname, '..', '..', 'public', 'vad', 'silero_vad_v5.onnx')));
const all = scenes();
const times: number[] = [];
const probs = new Map<Scene, Float32Array>();
for (const s of all) probs.set(s, await sileroProbs(model, s.x, times));
if (process.argv.includes('--write')) {
  mkdirSync(join(CACHE, 'scenes'), { recursive: true });
  for (const s of all) writeWav(join(CACHE, 'scenes', `${s.name.replace(/[^a-z0-9]+/gi, '-')}.wav`), s.x);
}

const warm = times.slice(20);
console.log(`Silero v5, onnxruntime-web ${ort.env.versions.web} WASM SIMD 1 thread (Node ${process.versions.node}): ` +
  `${(warm.reduce((a, b) => a + b, 0) / warm.length).toFixed(2)} ms mean, ${pct(warm, 0.95).toFixed(2)} ms p95, ${pct(warm, 0.999).toFixed(2)} ms p99.9 per 32 ms window (${warm.length} windows)\n`);

console.log('per scene: falseStarts falseBarge missed premature clipped startMs(p50/p90 from speech onset) endMs(p50/p90 after the last word)');
for (const s of all) {
  for (const kind of ['energy', 'silero'] as const) {
    const r = run(s, kind === 'silero' ? probs.get(s)! : null, {});
    console.log(`${s.name.padEnd(36)} ${kind.padEnd(7)} ${JSON.stringify(summarise([r]))}`);
  }
}
console.log('\ntotals (defaults):');
for (const kind of ['energy', 'silero'] as const) console.log(`  ${kind.padEnd(7)} ${JSON.stringify(summarise(all.map((s) => run(s, kind === 'silero' ? probs.get(s)! : null, {}))))}`);

if (process.argv.includes('--sweep')) {
  console.log('\nsweep (all scenes):');
  const grid: [string, Partial<VadOptions>][] = [];
  for (const hangoverMs of [300, 400, 500]) for (const extendMs of [0, 200, 300]) grid.push([`hangover ${hangoverMs}+${extendMs}`, { hangoverMs, extendMs }]);
  for (const prob of [0.4, 0.5, 0.6]) for (const neuralStartMs of [60, 100, 160]) grid.push([`prob ${prob} start ${neuralStartMs}`, { prob, neuralStartMs }]);
  for (const bargeProb of [0.7, 0.85, 0.95]) for (const bargeMs of [160, 240, 320]) grid.push([`barge ${bargeProb} ${bargeMs}`, { bargeProb, bargeMs }]);
  for (const negProb of [0.2, 0.35, 0.5]) grid.push([`negProb ${negProb}`, { negProb }]);
  for (const [label, o] of grid) {
    const kinds = 'prob' in o || 'bargeProb' in o || 'negProb' in o ? (['silero'] as const) : (['energy', 'silero'] as const);
    for (const kind of kinds) console.log(`  ${label.padEnd(24)} ${kind.padEnd(7)} ${JSON.stringify(summarise(all.map((s) => run(s, kind === 'silero' ? probs.get(s)! : null, { ...DEFAULT_VAD, ...o }))))}`);
  }
}
