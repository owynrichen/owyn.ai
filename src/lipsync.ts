// Timed phonemes -> mouth weights, for any head. Three channels with their own coarticulation (phonemeshapes.ts says
// what each sound wants): the jaw, the lips and the tongue. Each timed item becomes a segment (until the next) with a
// dominance curve that rises before it and falls after it; overlapping segments blend by dominance (Cohen-Massaro), so
// short consonants shade the vowels around them. Rounding starts early (anticipatory), bilabials shut the lips whatever
// surrounds them, the tongue is free while the lips are busy. As in JALI, the audio scales jaw and lips separately: loud
// speech drops the jaw further, and the lips keep their shape when it is quiet. A profile with `flow` replaces the
// dominance plateaus with bell-shaped movements and keeps the lips parted through short pauses (flowChannels). A rig turns the channels into the
// head's morph targets.
import type { Viseme } from '../shared/protocol';
import { SEAL_JAW, TUCK_JAW } from './mouth';
import type { LipShape, TongueShape } from './phonemeshapes';
import { shapeOf } from './phonemeshapes';
import { DEFAULT_PROFILE, GENERIC, PROFILES, type Flow, type LipProfile } from './lipprofile';
import { refinedOnset } from './timing';

export type VisemeWeights = Record<string, number>;

/**
 * `lipkeys`: the head has separate lip and tongue keys (tools/blender/mouth_keys.py); `lipkeys2`: also lipDrop, lipArch and
 * lipCover (tools/blender/lip_keys.py); `arkit`: the ARKit mouth keys.
 */
export type Rig = 'arkit' | 'lipkeys' | 'lipkeys2';
export const rigOf = (has: (key: string) => boolean): Rig =>
  !(has('lipClosed') && has('lipTuck') && has('lipRound')) ? 'arkit' : has('lipDrop') && has('lipArch') && has('lipCover') ? 'lipkeys2' : 'lipkeys';

export type LipSyncOptions = {
  /** mouth leads the audio by this much (speech motor anticipation; also hides display latency) */
  anticipationMs: number;
  /** dominance rise before / fall after a segment */
  attackMs: number;
  releaseMs: number;
  /** jaw activation (JALI's JA): scales how far the jaw opens */
  jaw: number;
  /** lip activation (LI): scales the lip shapes */
  lips: number;
  /** how much the loudness envelope scales the jaw: 0 = ignore audio, 1 = fully envelope-driven */
  envelope: number;
  /** overall gain on both */
  gain: number;
  /** per-frame smoothing time constant in the avatar (anti-jitter) */
  smoothMs: number;
  /** left/right imbalance of the lips (0 = perfectly symmetric) */
  asymmetry: number;
  /** how much the same sound differs from one time to the next */
  variation: number;
  /** how far a phoneme onset may move to meet the audio (src/timing.ts); 0 = the track's timing as is */
  refineMs: number;
  /** strength of the brow pulses and nods on stressed syllables (src/prosody.ts); 0 = off */
  prosody: number;
  /** extra audio output latency to assume beyond what the AudioContext reports (Bluetooth may need ~150) */
  latencyMs: number;
  /** the track was forced-aligned offline (pre-baked clips): no onset or closure snapping */
  aligned?: boolean;
  /** which keys the head has */
  rig?: Rig;
  /** how the speaker says each sound (src/lipprofile.ts); default generic */
  profile?: LipProfile;
};

export const DEFAULT_LIPSYNC: LipSyncOptions = {
  anticipationMs: 5,
  attackMs: 50,
  releaseMs: 65,
  jaw: 1,
  lips: 1,
  envelope: 0.85,
  gain: 1,
  smoothMs: 18,
  asymmetry: 0.15,
  variation: 0.1,
  refineMs: 60,
  prosody: 1,
  latencyMs: 0,
};

/** Loudness envelope of a clip or turn: RMS per `rate` Hz frame, appended as audio arrives. */
export class Envelope {
  readonly rate = 100;
  values: number[] = [];
  /** per frame: the share of high frequencies (RMS of the sample differences over RMS), a voice-effort cue */
  tilts: number[] = [];
  private tiltSum = 0;
  private voiced = 0;
  private carry: number[] = [];
  private peak = 0.08;
  constructor(public sampleRate: number) {}

  add(samples: Float32Array) {
    const per = Math.round(this.sampleRate / this.rate);
    let acc = this.carry;
    for (let i = 0; i < samples.length; i++) {
      acc.push(samples[i]!);
      if (acc.length === per) {
        let s = 0;
        let d = 0;
        for (let k = 0; k < acc.length; k++) {
          s += acc[k]! * acc[k]!;
          if (k) d += (acc[k]! - acc[k - 1]!) ** 2;
        }
        const rms = Math.sqrt(s / per);
        const tilt = s > 0 ? Math.sqrt(d / s) : 0;
        this.values.push(rms);
        this.tilts.push(tilt);
        if (rms > 0.02) {
          this.tiltSum += tilt;
          this.voiced++;
        }
        if (rms > this.peak) this.peak = rms;
        acc = [];
      }
    }
    this.carry = acc;
  }

  /** 0..1 loudness at t seconds (relative to the turn's running peak), or null past the known audio */
  at(t: number): number | null {
    const x = t * this.rate;
    const i = Math.floor(x);
    if (i < 0) return 0;
    if (i + 1 >= this.values.length) return null;
    const v = this.values[i]! + (this.values[i + 1]! - this.values[i]!) * (x - i);
    // gate the noise floor, then a gentle curve so mid-loud speech already opens well
    return Math.min(1, Math.max(0, (v - 0.008) / (this.peak * 0.7)) ** 0.6);
  }

  /** loudness at t as a bell-weighted average over +-`half` seconds: syllables without the ripple of single frames */
  smooth(t: number, half: number): number | null {
    const from = Math.max(0, Math.ceil((t - half) * this.rate));
    const to = Math.min(this.values.length - 1, Math.floor((t + half) * this.rate));
    if (t * this.rate + 1 >= this.values.length || !this.values.length) return null;
    let sum = 0;
    let total = 0;
    for (let i = from; i <= to; i++) {
      const w = 1 + Math.cos((Math.PI * (i / this.rate - t)) / half);
      sum += w * Math.min(1, Math.max(0, (this.values[i]! - 0.008) / (this.peak * 0.7)) ** 0.6);
      total += w;
    }
    return total ? sum / total : 0;
  }

  /** brightness at t relative to the voice's own average, -1..1 (0 where unknown) */
  brightness(t: number): number {
    const v = this.tilts[Math.floor(t * this.rate)];
    const mean = this.tiltSum / this.voiced;
    return v === undefined || !this.voiced ? 0 : Math.max(-1, Math.min(1, v / mean - 1));
  }
}

/** Envelope of a whole decoded clip (decoders drop the MP3 priming themselves). */
export function envelopeOf(buf: { sampleRate: number; getChannelData(c: number): Float32Array }): Envelope {
  const e = new Envelope(buf.sampleRate);
  e.add(buf.getChannelData(0));
  return e;
}

/**
 * Where the lips really close for a bilabial due around [start, end]: the quietest point of the audio within
 * `reach` of its centre, if the audio dips clearly there (alignment timings are often 30-60 ms off). Returns the
 * shift to apply (seconds), 0 when the envelope doesn't cover it or shows no clear dip.
 */
export function closureShift(env: Envelope, start: number, end: number, reach = 0.08): number {
  const c = (start + end) / 2;
  let best = c;
  let lo = Infinity;
  let hi = 0;
  for (let t = c - reach; t <= c + reach + 1e-9; t += 1 / env.rate) {
    const e = env.at(t);
    if (e === null) return 0;
    // prefer points near the predicted centre on ties
    const score = e + Math.abs(t - c) * 0.3;
    if (score < lo) {
      lo = score;
      best = t;
    }
    hi = Math.max(hi, e);
  }
  const dip = env.at(best) ?? 1;
  return hi > 0.15 && dip < hi * 0.5 ? best - c : 0;
}

function dominance(t: number, start: number, end: number, attack: number, release: number): number {
  if (t < start) {
    const d = (start - t) / attack;
    return d >= 1.6 ? 0 : Math.exp(-d * d * 2);
  }
  if (t > end) {
    const d = (t - end) / release;
    return d >= 1.6 ? 0 : Math.exp(-d * d * 2);
  }
  return 1;
}

/** how much of a movement towards something (a bell-shaped speed, `before` + `after` seconds long) is done at `u` seconds from its middle */
function reached(u: number, before: number, after: number): number {
  if (u <= -before) return 0;
  if (u >= after) return 1;
  const h = u < 0 ? before : after;
  const area = (x: number) => x + Math.sin(Math.PI * x) / Math.PI;
  return (u < 0 ? before * (1 + area(u / h)) : before + after * area(u / h)) / (before + after);
}

/**
 * A segment's pull at `t` in a flowing profile: each boundary is one smooth movement, so neighbours always add up to 1,
 * a long sound is reached and held, and a short one is passed through on an arc (Cohen-Massaro's undershoot) instead of
 * being jumped to and parked on.
 */
const pull = (t: number, start: number, end: number, before: number, after: number) =>
  reached(t - start, before, after) - reached(t - end, before, after);

const onsets = new WeakMap<Viseme, number>();
/** an item's onset, snapped to the audio once it has arrived (cached per item) */
function onset(track: Viseme[], i: number, env: Envelope | null | undefined, o: LipSyncOptions): number {
  const v = track[i]!;
  if (!env || o.aligned || !(o.refineMs > 0)) return v.t;
  let t = onsets.get(v);
  if (t === undefined) {
    const r = refinedOnset(track, i, env, o.refineMs / 1000);
    if (r === null) return v.t;
    onsets.set(v, (t = r));
  }
  return t;
}

/** a stable pseudo-random number in -1..1 for a track item */
function jitter(v: Viseme): number {
  const x = Math.sin(v.t * 913.7 + v.viseme.length * 31.1 + (v.phoneme?.charCodeAt(0) ?? 0)) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/** F/V hold the tuck at least this long (s): shorter ones in quick speech would be gone before they're seen */
const TUCK_HOLD = 0.08;
/** half the length (s) of the tuck's own movement: quick, so it doesn't eat into the sound before it */
const TUCK_MOVE = 0.04;
/** the same for ch/sh */
const FLARE_MOVE = 0.065;
/** a flare from here on is ch/sh's own (r and er only borrow a little) */
export const FLARED = 0.7;
const LIP_KEYS = ['round', 'pucker', 'spread', 'flare', 'upper', 'lower', 'drop', 'arch', 'cover', 'wide', 'down'] as const;

/** the lip shapes that belong to rounding, and start as early */
const ROUNDS = new Set<string>(['round', 'pucker', 'arch']);
/** the lip shapes that don't open the mouth: they can be ready before the voice */
const SILENT = new Set<string>(['round', 'pucker', 'arch', 'spread', 'drop', 'wide', 'down']);

/** `pause`: what the lips do in a long pause: press together, purse */
export type Channels = { jaw: number; lips: Required<LipShape>; tongue: Required<TongueShape>; pause?: { press: number; purse: number } };

/** The three channels at `t` seconds of the track's audible clock, or null when the mouth is at rest. */
export function lipChannels(track: Viseme[], t: number, o: LipSyncOptions = DEFAULT_LIPSYNC, env?: Envelope | null): Channels | null {
  if (!track.length) return null;
  const { shapes, stressJaw, schwa, roundAhead, flow } = o.profile ?? GENERIC;
  if (flow) return flowChannels(track, t, o, env);
  const tt = t + o.anticipationMs / 1000;
  const attack = Math.max(0.005, o.attackMs / 1000);
  const release = Math.max(0.005, o.releaseMs / 1000);
  // first segment that may still matter
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.t < tt - 1.6 * release - 0.5) lo = mid + 1;
    else hi = mid;
  }
  const lips: Required<LipShape> = { round: 0, pucker: 0, spread: 0, flare: 0, upper: 0, lower: 0, drop: 0, arch: 0, cover: 0, wide: 0, down: 0, closed: 0, tuck: 0 };
  const tongue: Required<TongueShape> = { tip: 0, forward: 0, back: 0 };
  let jaw = 0;
  let jawTotal = 0;
  let lipTotal = 0;
  let roundTotal = 0;
  for (let i = Math.max(0, lo - 1); i < track.length; i++) {
    const v = track[i]!;
    if (v.t > tt + 1.6 * attack * roundAhead + 0.1) break;
    // a segment ends at the next item (a trailing one ends after a short hold)
    let start = onset(track, i, env, o);
    let end = track[i + 1] ? onset(track, i + 1, env, o) : v.t + 0.1;
    const shape = shapeOf(v, shapes);
    if (shape?.lips?.closed && env && o.envelope > 0 && !o.aligned) {
      // centre the closure on the audio's dip, at least 50 ms long
      const shift = closureShift(env, start, end);
      const pad = Math.max(0, 0.05 - (end - start)) / 2;
      start += shift - pad;
      end += shift + pad;
    }
    if (shape?.lips?.tuck) {
      const pad = Math.max(0, TUCK_HOLD - (end - start)) / 2;
      start -= pad;
      end += pad;
    }
    const raw = dominance(tt, start, end, attack, release);
    const rounds = !!(shape?.lips?.round || shape?.lips?.pucker);
    const early = rounds ? dominance(tt, start, end, attack * roundAhead, release) : raw;
    if (!raw && !early) continue;
    if (!shape) {
      // silence pulls the mouth closed, weakly
      jawTotal += raw * 0.5;
      lipTotal += raw * 0.5;
      roundTotal += raw * 0.5;
      continue;
    }
    const vary = 1 + o.variation * jitter(v);
    const vowel = v.stress !== undefined;
    // HH carries the next vowel's shape lightly; unstressed syllables round and spread a little less too
    const size = v.phoneme === 'HH' ? 0.5 : vowel ? 0.6 + 0.4 * v.weight : 1;
    const jawValue = shape.jaw * vary * (vowel ? (stressJaw[v.stress!] ?? 1) * (v.stress === 0 && v.phoneme === 'AH' ? schwa : 1) : size);
    const dj = raw * (shape.jawDom ?? 1);
    jaw += dj * jawValue;
    jawTotal += dj;
    const dl = raw * (shape.lipDom ?? 1);
    lipTotal += dl;
    const dr = early * (shape.lipDom ?? 1);
    roundTotal += rounds ? dr : dl;
    const l = shape.lips;
    if (l) {
      for (const k of LIP_KEYS) if (l[k]) lips[k] += (ROUNDS.has(k) ? dr : dl) * l[k]! * size * vary;
      // closures are all or nothing: the lips meet, whatever surrounds them
      if (l.closed) lips.closed = Math.max(lips.closed, raw);
      if (l.tuck) lips.tuck = Math.max(lips.tuck, raw);
    }
    const g = shape.tongue;
    if (g) for (const k of Object.keys(g) as Array<keyof TongueShape>) tongue[k] = Math.max(tongue[k], raw * g[k]! * Math.min(1, vary));
  }
  if (jawTotal <= 0 && lipTotal <= 0 && roundTotal <= 0) return null;
  // normalise only when segments overlap (a lone segment ramps in and out on its own curve)
  jaw /= Math.max(1, jawTotal);
  for (const k of LIP_KEYS) lips[k] /= Math.max(1, ROUNDS.has(k) ? roundTotal : lipTotal);

  // the audio: louder speech drops the jaw further, silence keeps the mouth shut; the lips only need a voice, and
  // shape more with effort (loudness and brightness). Closures are left alone, and the CH/SH flare nearly so: they're
  // quiet by nature. The mouth may open ahead of the sound (anticipation) and closes only once the sound has stopped.
  let ja = o.jaw * o.gain;
  let li = o.lips * o.gain;
  let flare = li;
  const e1 = env ? env.at(t) : null;
  const e2 = env ? env.at(tt) : null;
  if (o.envelope > 0 && (e1 !== null || e2 !== null)) {
    const e = Math.max(e1 ?? 0, e2 ?? 0);
    const gate = Math.min(1, e / 0.12);
    ja *= gate * (1 - o.envelope + o.envelope * Math.min(1.35, 0.25 + 1.2 * e));
    // CH and JH start silent, with the lips already out
    flare *= Math.max(gate, 0.85);
    li *= gate * (1 + 0.12 * Math.max(-1, Math.min(1, env!.brightness(t) + e - 0.6)));
  }
  jaw = Math.min(1, jaw * ja);
  for (const k of LIP_KEYS) lips[k] = Math.min(1, lips[k] * (k === 'flare' ? flare : li));
  return settle(jaw, lips, tongue);
}

/** what the lip shapes do to each other */
function settle(jaw: number, lips: Required<LipShape>, tongue: Required<TongueShape>): Channels {
  // rounding and spreading pull opposite ways; a shut or tucked mouth does nothing else
  lips.spread *= 1 - Math.min(1, lips.round + lips.pucker);
  const busy = Math.max(lips.closed, lips.tuck);
  // pursed lips part a little: a closure between rounded vowels flattens them
  const unround = (1 - 0.95 * lips.closed) * (1 - 0.6 * lips.tuck);
  lips.upper *= 1 - busy;
  lips.lower *= 1 - busy;
  lips.spread *= 1 - busy;
  lips.round *= unround;
  lips.pucker *= unround;
  lips.flare *= 1 - busy;
  // nothing to overhang or to cover with the lips shut or tucked; the corners come up to meet for p/b/m
  lips.arch *= 1 - busy;
  lips.cover *= 1 - busy;
  lips.drop *= 1 - lips.closed;
  lips.wide *= 1 - busy;
  lips.down *= 1 - lips.closed;
  lips.tuck *= 1 - lips.closed;
  return { jaw, lips, tongue };
}

const ease = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};

/**
 * How far the lips are parted (0..1) when no sound is being made: fully inside a phrase; in a pause they come together
 * and part again for the breath before the next phrase, which in a short pause leaves no time to shut at all.
 */
function parting(track: Viseme[], t: number, flow: Flow): number {
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.t <= t) lo = mid + 1;
    else hi = mid;
  }
  const v = track[lo - 1];
  if (v && v.viseme !== 'viseme_sil') return 1;
  const next = track[lo];
  // he shuts his mouth when he's done, and leaves it shut after p/b/m
  const shut = !next || /^[PBM]$/.test(track[lo - 2]?.phoneme ?? '');
  const after = v && !shut ? 1 - ease((t - v.t) / (flow.settleMs / 1000)) : 0;
  // no breath through the mouth before an m or a hum
  const hum = next?.phoneme === 'M' || (next?.phoneme === 'HH' && track[lo + 1]?.phoneme === 'M');
  const ahead = next && !hum ? ease(1 - (next.t - t) / (flow.breathMs / 1000)) : 0;
  return Math.max(after, ahead);
}

/** a pause inside what he says this long (s) presses his lips together; every third one of at least the second, he purses them */
const PRESS_PAUSE = 0.8;
const PURSE_PAUSE = 1.2;
/** longer than this (s) he isn't pausing but done, or making a face */
const LONGEST_PAUSE = 3;
/** not at once after the voice, and gone in time for the breath: how long both take (s) */
const PRESS_AFTER = 0.2;
const PRESS_EASE = 0.3;
const pauses = new WeakMap<Viseme[], { n: number; found: Array<{ from: number; to: number; purse: boolean }> }>();

/** pressed or pursed lips at `t`, 0..1; none while it isn't known when he goes on */
function pausing(track: Viseme[], t: number, flow: Flow): { press: number; purse: number } | undefined {
  let c = pauses.get(track);
  if (c?.n !== track.length) {
    c = { n: track.length, found: [] };
    let long = 0;
    for (let i = 1; i < track.length - 1; i++) {
      const [from, to] = [track[i]!.t, track[i + 1]!.t];
      if (track[i]!.viseme !== 'viseme_sil' || to - from < PRESS_PAUSE || to - from > LONGEST_PAUSE) continue;
      c.found.push({ from, to, purse: to - from >= PURSE_PAUSE && ++long % 3 === 0 });
    }
    pauses.set(track, c);
  }
  for (const p of c.found) {
    if (t <= p.from || t >= p.to) continue;
    // he opens again just before the next word
    const x = Math.min(ease((t - p.from - PRESS_AFTER) / PRESS_EASE), ease((p.to - 0.12 - t) / PRESS_EASE)) * flow.press!;
    return x > 0 ? { press: x, purse: p.purse ? x : 0 } : undefined;
  }
  return undefined;
}

/** lipChannels for a profile with `flow`: the same sounds and rules, moved between continuously. */
function flowChannels(track: Viseme[], t: number, o: LipSyncOptions, env?: Envelope | null): Channels | null {
  const { shapes, stressJaw, schwa, roundAhead, flow } = o.profile as LipProfile & { flow: Flow };
  const tt = t + o.anticipationMs / 1000;
  const before = Math.max(0.01, o.attackMs / 1000);
  const after = Math.max(0.01, o.releaseMs / 1000);
  const [jawBefore, jawAfter] = [before * flow.jawSlow, after * flow.jawSlow];
  const roundBefore = before * roundAhead;
  const shut = flow.closeMs / 1000;
  const reach = Math.max(before, after, jawBefore, jawAfter, roundBefore, shut) + 0.1;
  let lo = 0;
  let hi = track.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.t < tt - reach) lo = mid + 1;
    else hi = mid;
  }
  const lips: Required<LipShape> = { round: 0, pucker: 0, spread: 0, flare: 0, upper: 0, lower: 0, drop: 0, arch: 0, cover: 0, wide: 0, down: 0, closed: 0, tuck: 0 };
  const tongue: Required<TongueShape> = { tip: 0, forward: 0, back: 0 };
  let jaw = 0;
  let teeth = 0;
  // before the first sound, after the last and in pauses the parted or resting lips pull, a little weaker than a sound
  const pause = flow.press ? pausing(track, tt, flow) : undefined;
  const open = parting(track, tt, flow) * (1 - (pause?.press ?? 0));
  const share = { jaw: 0, lips: 0, round: 0 };
  const total = { jaw: 0, lips: 0, round: 0 };
  for (let i = Math.max(0, lo - 1); i < track.length; i++) {
    const v = track[i]!;
    if (v.t > tt + reach) break;
    const start = onset(track, i, env, o);
    const end = Math.max(start, track[i + 1] ? onset(track, i + 1, env, o) : v.t + 0.1);
    const shape = shapeOf(v, shapes);
    const l = shape?.lips;
    if (shape) {
      // ch/sh must be out over shut teeth by its middle, however short: quicker, and started early enough
      const quick = (l?.flare ?? 0) >= FLARED;
      const early = quick ? Math.max(0, FLARE_MOVE - (end - start) / 2) : 0;
      const wj = quick ? pull(tt, start - early, end + early, FLARE_MOVE, FLARE_MOVE) : pull(tt, start, end, jawBefore, jawAfter);
      const wl = quick ? wj : pull(tt, start, end, before, after);
      if (quick && wj > teeth) teeth = wj;
      const wr = l?.round || l?.pucker ? pull(tt, start, end, roundBefore, after) : wl;
      const vary = 1 + o.variation * jitter(v);
      const vowel = v.stress !== undefined;
      // h is a breath through the next vowel's mouth, already most of the way open; before a hum it goes through the nose
      const size = v.phoneme === 'HH' ? (track[i + 1]?.phoneme === 'M' ? 0 : 0.75) : vowel ? 0.6 + 0.4 * v.weight : 1;
      const stress = vowel ? (stressJaw[v.stress!] ?? 1) * (v.stress === 0 && v.phoneme === 'AH' ? schwa : 1) : size;
      const insist = quick ? 1.6 : 1;
      const dj = wj * (shape.jawDom ?? 1) * insist;
      const dl = wl * (shape.lipDom ?? 1) * insist;
      const dr = wr * (shape.lipDom ?? 1);
      share.jaw += wj; share.lips += wl; share.round += wr;
      total.jaw += dj; total.lips += dl; total.round += dr;
      jaw += dj * shape.jaw * vary * stress;
      if (l) for (const k of LIP_KEYS) if (l[k]) lips[k] += (ROUNDS.has(k) ? dr : dl) * l[k]! * size * vary;
      const g = shape.tongue;
      // the tongue is quick, and must arrive however short the sound
      if (g) {
        const m = Math.max(0, shut - (end - start) / 2);
        const w = pull(tt, start - m, end + m, shut, shut);
        for (const k of Object.keys(g) as Array<keyof TongueShape>) tongue[k] = Math.max(tongue[k], w * g[k]! * Math.min(1, vary));
      }
    }
    if (l?.closed || l?.tuck) {
      // shut lips and the f/v tuck are always reached: the movement starts early enough to arrive by the middle
      let [a, b] = [start, end];
      const hold = l.tuck ? TUCK_HOLD : 0;
      if (l.closed && env && o.envelope > 0 && !o.aligned) {
        const shift = closureShift(env, start, end);
        a += shift;
        b += shift;
      }
      const half = l.tuck ? Math.min(shut, TUCK_MOVE) : shut;
      const pad = Math.max(0, half + hold / 2 - (b - a) / 2);
      const w = pull(tt, a - pad, b + pad, half, half);
      if (l.closed) lips.closed = Math.max(lips.closed, w);
      else lips.tuck = Math.max(lips.tuck, w);
    }
  }
  if (share.jaw + share.lips + share.round + lips.closed + lips.tuck + open + (pause?.press ?? 0) <= 1e-4) return null;
  const parted = (k: string) => open * ((flow.parted as Record<string, number>)[k] ?? 0);
  const blend = (k: string, sum: number, c: keyof typeof share) => {
    const rest = Math.max(0, 1 - share[c]) * flow.restDom;
    return (sum + rest * parted(k)) / (total[c] + rest || 1);
  };
  jaw = blend('jaw', jaw, 'jaw');
  jaw *= 1 - 0.75 * teeth;
  for (const k of LIP_KEYS) lips[k] = blend(k, lips[k], ROUNDS.has(k) ? 'round' : 'lips');

  let ja = o.jaw * o.gain;
  let li = o.lips * o.gain;
  let gate = 1;
  const quiet = flow.quiet ?? 0.25;
  const e = env && o.envelope > 0 ? env.smooth(tt, flow.loudMs / 1000) : null;
  if (e !== null) {
    // the voice breaking off leaves the lips parted; it doesn't slam them. Heard over a longer stretch than the
    // loudness: the silence inside a t, k or ch is part of the sound
    const voice = ease((env!.smooth(tt, (2 * flow.loudMs) / 1000) ?? e) / 0.15);
    // CH and JH start silent, with the lips already out
    gate = Math.max(voice, teeth * 0.85);
    ja *= 1 - o.envelope + o.envelope * Math.min(1.35, quiet + (1.45 - quiet) * e);
    li *= 1 + 0.12 * Math.max(-1, Math.min(1, e - 0.6));
  }
  jaw = Math.min(1, jaw * ja * gate + parted('jaw') * (1 - gate));
  for (const k of LIP_KEYS) {
    const g = SILENT.has(k) ? gate + (1 - gate) * (flow.ready ?? 0) : gate;
    lips[k] = Math.min(1, lips[k] * li * g + parted(k) * (1 - g));
  }
  return { ...settle(jaw, lips, tongue), ...(pause && { pause }) };
}

/** A head's morph weights for the channels. */
export function rigWeights(c: Channels, o: LipSyncOptions = DEFAULT_LIPSYNC): VisemeWeights {
  const w: VisemeWeights = {};
  const add = (k: string, v: number) => {
    if (v > 0.002) w[k] = Math.min(1, (w[k] ?? 0) + v);
  };
  // a face is never quite even: the left side works a little harder
  const pair = (k: string, v: number) => {
    add(`${k}Left`, v * (1 + o.asymmetry));
    add(`${k}Right`, v * (1 - o.asymmetry));
  };
  const l = c.lips;
  let jaw = c.jaw;
  if (o.rig === 'lipkeys' || o.rig === 'lipkeys2') {
    jaw *= 1 - (o.profile?.flow?.jawShut ?? 0.55) * l.closed;
    // the lip meets the teeth at one jaw height only, however open the vowels around it or quiet the sound
    jaw += (TUCK_JAW - jaw) * l.tuck;
    add('lipRound', l.round);
    add('mouthPucker', l.pucker * 0.6);
    add('lipSpread', l.spread);
    add('lipFlare', l.flare);
    add('lipUpperUp', l.upper);
    add('lipLowerDown', l.lower);
    if (o.rig === 'lipkeys2') {
      add('lipDrop', l.drop);
      add('lipArch', l.arch);
      add('lipCover', l.cover);
      // nothing of the lips' own moves the corners without the rest of the lip: the smile's and the frown's keys do
      pair('mouthSmile', l.wide);
      pair('mouthFrown', l.down);
    }
    add('lipClosed', l.closed * 1.15);
    // the corrective that keeps the lips together over an open jaw
    add('lipSeal', l.closed * jaw / SEAL_JAW);
    add('lipTuck', l.tuck);
    add('tongueTipUp', c.tongue.tip);
    add('tongueTipForward', c.tongue.forward);
    add('tongueBack', c.tongue.back);
  } else {
    // the lips ride on the jaw here, so it gives way to them
    jaw *= (1 - 0.85 * l.closed) * (1 - 0.7 * l.tuck);
    add('mouthPucker', l.pucker * 0.6 + l.round * 0.35 + l.flare * 0.1);
    add('mouthFunnel', l.round * 0.45 + l.flare * 0.53 + l.pucker * 0.1);
    pair('mouthStretch', l.spread * 0.55);
    pair('mouthSmile', l.spread * 0.15);
    pair('mouthUpperUp', l.upper * 0.5 + l.tuck * 0.35);
    pair('mouthLowerDown', l.lower * 0.5);
    add('mouthShrugUpper', l.flare * 0.2);
    add('viseme_PP', l.closed);
    add('mouthRollLower', l.tuck * 0.9);
    pair('mouthPress', l.tuck * 0.45);
    add('tongueOut', c.tongue.forward * 0.22);
  }
  if (c.pause) {
    // his mouth widens as it presses; pursed, the lower lip pushes the upper one up
    const { press, purse } = c.pause;
    for (const side of ['Left', 'Right']) {
      add(`mouthPress${side}`, press * 0.4);
      add(`mouthSmile${side}`, purse * 0.4);
    }
    add('mouthShrugLower', purse * 0.8);
    add('mouthShrugUpper', purse * 0.35);
  }
  add('jawOpen', jaw);
  // one side leads: its corner and upper lip pull a touch more, and the jaw drifts that way
  const open = Math.min(1, jaw * 2.5) * o.asymmetry * (1 - l.closed);
  add('mouthDimpleLeft', open * 1.5);
  add('mouthSmileLeft', open * 0.7);
  add('mouthUpperUpLeft', open);
  add('jawLeft', open * 0.3);
  return w;
}

/**
 * Mouth weights at `t` seconds of the track's audible clock, for the head's rig. `env` is the loudness envelope of the
 * same audio (optional).
 */
export function lipWeights(track: Viseme[], t: number, o: LipSyncOptions = DEFAULT_LIPSYNC, env?: Envelope | null): VisemeWeights {
  // a table that counts on keys the head lacks gives way to the one made without them
  const profile = o.rig !== 'lipkeys2' && o.profile?.without ? o.profile.without : o.profile;
  const c = lipChannels(track, t, profile === o.profile ? o : { ...o, profile }, env);
  return c ? rigWeights(c, o) : {};
}

/**
 * Lip-sync knobs from /api/config (`voice.lip*`) and, in debug, URL params: ?lipProfile=owyn|owyn-3|owyn-2|owyn-1|generic (whose table; it
 * also sets the defaults of the knobs it was fitted with) ?lipAhead= ?lipAttack= ?lipRelease=
 * ?lipJaw= ?lipLips= ?lipAsym= ?lipVary= ?lipEnv= ?lipGain= ?lipSmooth= ?lipRefine=
 * ?lipLatency= (ms, or a factor).
 */
export function lipSyncOptions(cfg: Partial<Record<string, number | string>>, params: URLSearchParams | null): LipSyncOptions {
  const profile = PROFILES[params?.get('lipProfile') || cfg.lipProfile || DEFAULT_PROFILE] ?? PROFILES[DEFAULT_PROFILE]!;
  const o: LipSyncOptions = { ...DEFAULT_LIPSYNC, ...profile.options, profile };
  const map: Array<[Exclude<keyof LipSyncOptions, 'aligned' | 'rig' | 'profile'>, string, string]> = [
    ['anticipationMs', 'lipAnticipationMs', 'lipAhead'],
    ['attackMs', 'lipAttackMs', 'lipAttack'],
    ['releaseMs', 'lipReleaseMs', 'lipRelease'],
    ['jaw', 'lipJaw', 'lipJaw'],
    ['lips', 'lipLips', 'lipLips'],
    ['asymmetry', 'lipAsymmetry', 'lipAsym'],
    ['variation', 'lipVariation', 'lipVary'],
    ['envelope', 'lipEnvelope', 'lipEnv'],
    ['gain', 'lipGain', 'lipGain'],
    ['smoothMs', 'lipSmoothMs', 'lipSmooth'],
    ['refineMs', 'lipRefineMs', 'lipRefine'],
    ['prosody', 'lipProsody', 'lipProsody'],
    ['latencyMs', 'lipLatencyMs', 'lipLatency'],
  ];
  for (const [k, cfgKey, param] of map) {
    const p = params?.get(param);
    const v = p != null && p !== '' ? Number(p) : cfg[cfgKey];
    if (typeof v === 'number' && Number.isFinite(v)) o[k] = v;
  }
  return o;
}
