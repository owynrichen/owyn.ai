// Viseme track -> mouth weights with coarticulation, for any head. Each timed viseme becomes a segment (until the next
// item) with a dominance curve that rises `attackMs` before it and falls `releaseMs` after it; overlapping segments
// blend by dominance (Cohen-Massaro style), so short consonants shade the vowels around them instead of popping.
// Bilabials (PP) dominate strongly and suppress the jaw and the other shapes, so the lips really meet on p/b/m.
// The audio's loudness envelope (when known) scales how far the mouth opens and keeps it shut in silence.
import type { Viseme } from '../shared/protocol';
import { refinedOnset } from './timing';

export type VisemeWeights = Record<string, number>;

export type LipSyncOptions = {
  /** mouth leads the audio by this much (speech motor anticipation; also hides display latency) */
  anticipationMs: number;
  /** dominance rise before / fall after a segment */
  attackMs: number;
  releaseMs: number;
  /** extra dominance of bilabials (PP) and labiodentals (FF) over their neighbours */
  closureDominance: number;
  /** jawOpen added on top of the viseme shapes (0 = viseme keys only; they usually include the jaw already) */
  jaw: number;
  /** how much the loudness envelope scales opening: 0 = ignore audio, 1 = fully envelope-driven */
  envelope: number;
  /** overall opening gain on the blended shapes (coarticulation averages vowels down; this restores their size) */
  gain: number;
  /** per-frame smoothing time constant in the avatar (anti-jitter) */
  smoothMs: number;
  /** how far a phoneme onset may move to meet the audio (src/timing.ts); 0 = the track's timing as is */
  refineMs: number;
  /** the track was forced-aligned offline (pre-baked clips): no onset or closure snapping */
  aligned?: boolean;
  /** strength of the brow pulses and nods on stressed syllables (src/prosody.ts); 0 = off */
  prosody: number;
  /** extra audio output latency to assume beyond what the AudioContext reports (Bluetooth may need ~150) */
  latencyMs: number;
};

export const DEFAULT_LIPSYNC: LipSyncOptions = {
  anticipationMs: 10,
  attackMs: 60,
  releaseMs: 90,
  closureDominance: 4,
  jaw: 0.25,
  envelope: 0.6,
  gain: 1.25,
  smoothMs: 18,
  refineMs: 60,
  prosody: 1,
  latencyMs: 0,
};

/** how far each viseme opens the jaw (ARKit jawOpen) */
export const JAW: Record<string, number> = {
  viseme_aa: 0.7, viseme_O: 0.5, viseme_E: 0.35, viseme_I: 0.25, viseme_U: 0.25, viseme_RR: 0.2, viseme_CH: 0.2,
  viseme_DD: 0.15, viseme_kk: 0.2, viseme_nn: 0.1, viseme_SS: 0.08, viseme_TH: 0.12, viseme_FF: 0.05, viseme_PP: 0,
};

const CLOSURE = new Set(['viseme_PP', 'viseme_FF']);
// tongue consonants barely show on the lips: the surrounding vowels shape the mouth through them
const WEAK = new Set(['viseme_DD', 'viseme_kk', 'viseme_nn', 'viseme_SS', 'viseme_RR']);

/** Loudness envelope of a clip or turn: RMS per `rate` Hz frame, appended as audio arrives. */
export class Envelope {
  readonly rate = 100;
  values: number[] = [];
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
        for (const v of acc) s += v * v;
        const rms = Math.sqrt(s / per);
        this.values.push(rms);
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

/**
 * Mouth weights at `t` seconds of the track's audible clock: viseme_* blended by dominance plus `jawOpen`. `env` is
 * the loudness envelope of the same audio (optional).
 */
export function lipWeights(track: Viseme[], t: number, o: LipSyncOptions = DEFAULT_LIPSYNC, env?: Envelope | null): VisemeWeights {
  const w: VisemeWeights = {};
  if (!track.length) return w;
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
  let total = 0;
  let closure = 0;
  let jaw = 0;
  for (let i = Math.max(0, lo - 1); i < track.length; i++) {
    const v = track[i]!;
    if (v.t > tt + 1.6 * attack) break;
    // a segment ends at the next item (a trailing one ends after a short hold)
    let start = onset(track, i, env, o);
    let end = track[i + 1] ? onset(track, i + 1, env, o) : v.t + 0.1;
    if (v.viseme === 'viseme_PP' && env && o.envelope > 0 && !o.aligned) {
      // centre the closure on the audio's dip, at least 50 ms long
      const shift = closureShift(env, start, end);
      const pad = Math.max(0, 0.05 - (end - start)) / 2;
      start += shift - pad;
      end += shift + pad;
    }
    const raw = dominance(tt, start, end, attack, release);
    if (!raw) continue;
    // closures dominate their neighbours; silence pulls the mouth closed but more weakly (and has no shape)
    const d = raw * (CLOSURE.has(v.viseme) ? o.closureDominance : v.viseme === 'viseme_sil' || WEAK.has(v.viseme) ? 0.5 : 1);
    total += d;
    if (v.viseme === 'viseme_sil' || v.weight <= 0) continue;
    w[v.viseme] = (w[v.viseme] ?? 0) + d * v.weight;
    jaw += d * v.weight * (JAW[v.viseme] ?? 0);
    // inside a bilabial the lips are shut, whatever surrounds it; its attack/release shape the approach
    if (v.viseme === 'viseme_PP') closure = Math.max(closure, raw * v.weight);
  }
  if (total <= 0) return {};
  // normalise only when shapes overlap (a lone segment ramps in and out on its own curve)
  const norm = Math.max(1, total);
  for (const k of Object.keys(w)) w[k]! /= norm;
  jaw /= norm;
  // lips closed: nothing else may open the mouth
  if (closure > 0) {
    for (const k of Object.keys(w)) if (k !== 'viseme_PP') w[k]! *= 1 - closure;
    jaw *= 1 - closure;
    w.viseme_PP = Math.max(w.viseme_PP ?? 0, closure);
  }
  // loudness: louder audio opens wider, silence stays closed (bilabials are left alone: they're quiet by nature).
  // The mouth may open ahead of the sound (anticipation) and closes only once the sound has stopped.
  const e1 = o.envelope > 0 && env ? env.at(t) : null;
  const e2 = o.envelope > 0 && env ? env.at(tt) : null;
  if (e1 !== null || e2 !== null) {
    const e = Math.max(e1 ?? 0, e2 ?? 0);
    const gate = Math.min(1, e / 0.12);
    const k = gate * (1 - o.envelope + o.envelope * Math.min(1.2, 0.3 + e));
    for (const key of Object.keys(w)) if (key !== 'viseme_PP' && key !== 'viseme_FF') w[key]! *= k;
    jaw *= k;
  }
  if (o.gain !== 1) {
    for (const key of Object.keys(w)) if (key !== 'viseme_PP') w[key] = Math.min(1, w[key]! * o.gain);
    jaw *= o.gain;
  }
  if (o.jaw > 0 && jaw > 0) w.jawOpen = Math.min(1, jaw * o.jaw / 0.7);
  for (const k of Object.keys(w)) if (w[k]! < 0.002) delete w[k];
  return w;
}

/**
 * Lip-sync knobs from /api/config (`voice.lip*`) and, in debug, URL params: ?lipAhead= ?lipAttack= ?lipRelease=
 * ?lipJaw= ?lipEnv= ?lipGain= ?lipSmooth= ?lipRefine=
 * ?lipLatency= (ms, or 0..1 for jaw/env).
 */
export function lipSyncOptions(cfg: Partial<Record<string, number>>, params: URLSearchParams | null): LipSyncOptions {
  const o = { ...DEFAULT_LIPSYNC };
  const map: Array<[Exclude<keyof LipSyncOptions, 'aligned'>, string, string]> = [
    ['anticipationMs', 'lipAnticipationMs', 'lipAhead'],
    ['attackMs', 'lipAttackMs', 'lipAttack'],
    ['releaseMs', 'lipReleaseMs', 'lipRelease'],
    ['jaw', 'lipJaw', 'lipJaw'],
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
    if (v != null && Number.isFinite(v)) o[k] = v;
  }
  return o;
}

/**
 * For heads without Oculus viseme keys: approximate each viseme with ARKit blendshapes. Used by the avatar only when
 * the loaded head lacks `viseme_aa`.
 */
export const VISEME_TO_ARKIT: Record<string, Record<string, number>> = {
  viseme_PP: { mouthClose: 0.6, mouthPressLeft: 0.4, mouthPressRight: 0.4, mouthRollLower: 0.2 },
  viseme_FF: { mouthRollLower: 0.6, mouthUpperUpLeft: 0.2, mouthUpperUpRight: 0.2, jawOpen: 0.05 },
  viseme_TH: { jawOpen: 0.15, tongueOut: 0.3 },
  viseme_DD: { jawOpen: 0.15, mouthShrugUpper: 0.1 },
  viseme_kk: { jawOpen: 0.2, mouthStretchLeft: 0.15, mouthStretchRight: 0.15 },
  viseme_CH: { jawOpen: 0.15, mouthFunnel: 0.5, mouthShrugUpper: 0.2 },
  viseme_SS: { jawOpen: 0.05, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
  viseme_nn: { jawOpen: 0.1, mouthShrugUpper: 0.1 },
  viseme_RR: { jawOpen: 0.15, mouthFunnel: 0.3, mouthPucker: 0.2 },
  viseme_aa: { jawOpen: 0.6, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2 },
  viseme_E: { jawOpen: 0.35, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
  viseme_I: { jawOpen: 0.2, mouthSmileLeft: 0.3, mouthSmileRight: 0.3 },
  viseme_O: { jawOpen: 0.45, mouthFunnel: 0.6 },
  viseme_U: { jawOpen: 0.15, mouthPucker: 0.8 },
};

/** Expands viseme_* weights into ARKit ones (other keys pass through). */
export function visemesToArkit(w: VisemeWeights): VisemeWeights {
  const out: VisemeWeights = {};
  for (const [k, v] of Object.entries(w)) {
    const m = VISEME_TO_ARKIT[k];
    if (!m) out[k] = Math.max(out[k] ?? 0, v);
    else for (const [a, x] of Object.entries(m)) out[a] = (out[a] ?? 0) + x * v;
  }
  return out;
}
