// Emphasis from the track's stressed syllables: a brow pulse on stressed vowels of content words (stress 1 on the
// wire), now and then with a small head nod, never on every syllable; and Owyn's own raised brows on a phrase. A pure function of the track and the audible
// time, so replies and pre-baked clips behave alike.
import type { Viseme } from '../shared/protocol';
import type { Envelope } from './lipsync';

export type Prosody = { brow: number; nod: number; /** a whole raise of the brows on a phrase, 0..1 */ lift: number };
export const NO_PROSODY: Prosody = { brow: 0, nod: 0, lift: 0 };

/** seconds between emphasised syllables, and between nods */
const BROW_GAP = 0.7;
const NOD_GAP = 1.8;

export type Beat = { t: number; nod: boolean };

/** The syllables to emphasise, in order (appending to the track never changes earlier ones). */
export function beats(track: Viseme[]): Beat[] {
  const out: Beat[] = [];
  let lastNod = -Infinity;
  for (let i = 0; i < track.length; i++) {
    const v = track[i]!;
    if (v.stress !== 1 || (out.length && v.t - out.at(-1)!.t < BROW_GAP)) continue;
    const nod = v.t - lastNod >= NOD_GAP;
    if (nod) lastNod = v.t;
    out.push({ t: v.t, nod });
  }
  return out;
}

/** smooth rise over `up` seconds before `peak`, fall over `down` after it */
function pulse(t: number, peak: number, up: number, down: number): number {
  const d = t < peak ? (peak - t) / up : (t - peak) / down;
  return d >= 1 ? 0 : 1 - d * d * (3 - 2 * d);
}

/**
 * How Owyn raises his brows when he talks (docs/architecture/lipsync-spec.md 5.4): seldom, but all the way, on the first
 * word after a short pause inside what he's saying, or late in a long stretch without one. Not at the start of a line.
 */
const PAUSE = [0.08, 0.95] as const;
/** after a pause longer than this the raise is smaller */
const LONG_PAUSE = 0.5;
const LONG_STRETCH = 1.9;
/** none this soon after a line starts (s) */
const LINE_START = 1;
/** seconds between raises */
const LIFT_GAP = 1.2;
/** up quickly, held through the word or two, down slower (s) */
const LIFT = { ahead: 0.12, up: 0.2, hold: 0.45, down: 0.4 };

/** only a word said with weight carries the raise: loudness over its first 0.3 s, none below the first, all of it from the second */
const LIFT_LOUD = [0.32, 0.42] as const;

export type Lift = { t: number; size: number };

export function lifts(track: Viseme[]): Lift[] {
  const out: Lift[] = [];
  let since = track[0]?.t ?? 0;
  let line = since;
  const add = (t: number, size: number) => {
    if (!out.length || t - out.at(-1)!.t >= LIFT_GAP) out.push({ t, size });
  };
  for (let i = 1; i < track.length; i++) {
    const [p, v] = [track[i - 1]!, track[i]!];
    if (v.viseme === 'viseme_sil') continue;
    if (p.viseme === 'viseme_sil') {
      since = v.t;
      const pause = v.t - p.t;
      if (i === 1 || pause > PAUSE[1]) line = v.t;
      else if (pause >= PAUSE[0] && v.t - line >= LINE_START) {
        add(v.t, pause > LONG_PAUSE ? 0.75 : 1);
      }
    } else if (v.stress === 1 && p.phoneme !== v.phoneme && v.t - since >= LONG_STRETCH) {
      add(v.t, 1);
      since = v.t;
    }
  }
  return out;
}

function liftAt(l: Lift, t: number): number {
  const u = t - l.t + LIFT.ahead;
  if (u <= 0 || u >= LIFT.up + LIFT.hold + LIFT.down) return 0;
  const x = u < LIFT.up ? u / LIFT.up : u > LIFT.up + LIFT.hold ? (LIFT.up + LIFT.hold + LIFT.down - u) / LIFT.down : 1;
  return l.size * x * x * (3 - 2 * x);
}

/** how much of a raise the voice supports; all of it where its loudness isn't known */
function weightOf(l: Lift, env?: Envelope | null): number {
  let sum = 0;
  let n = 0;
  for (let u = 0; env && u < 0.3; u += 0.02) {
    const e = env.at(l.t + u);
    if (e !== null) { sum += e; n++; }
  }
  if (!n) return 1;
  const x = Math.min(1, Math.max(0, (sum / n - LIFT_LOUD[0]) / (LIFT_LOUD[1] - LIFT_LOUD[0])));
  return x * x * (3 - 2 * x);
}

/** The brow keys for this frame's emphasis. */
export function browMorphs(p: Prosody): Record<string, number> {
  return {
    // the pulse is about 1 mm: his own brows hardly follow the single stress. A raise is 5-6 mm, his 5-9
    browInnerUp: p.brow * 0.11 + p.lift * 0.5,
    browOuterUpLeft: p.brow * 0.08 + p.lift * 0.68,
    browOuterUpRight: p.brow * 0.065 + p.lift * 0.62,
    browDownLeft: p.lift * 0.14,
    browDownRight: p.lift * 0.12,
  };
}

const cache = new WeakMap<Viseme[], { n: number; beats: Beat[]; lifts: Lift[] }>();

/** Brow and nod activation (0..1) at `t`; a quieter syllable emphasises less. */
export function prosodyAt(track: Viseme[], t: number, env?: Envelope | null): Prosody {
  let c = cache.get(track);
  if (!c || c.n !== track.length) cache.set(track, (c = { n: track.length, beats: beats(track), lifts: lifts(track) }));
  let brow = 0;
  let nod = 0;
  for (const b of c.beats) {
    if (b.t > t + 0.3) break;
    if (b.t < t - 0.6) continue;
    const loud = env ? Math.max(0.4, env.at(b.t + 0.08) ?? 1) : 1;
    brow = Math.max(brow, loud * pulse(t, b.t + 0.05, 0.2, 0.4));
    if (b.nod) nod = Math.max(nod, loud * pulse(t, b.t + 0.12, 0.22, 0.34));
  }
  let lift = 0;
  for (const l of c.lifts) {
    const a = liftAt(l, t);
    if (a > lift) lift = Math.max(lift, a * weightOf(l, env));
  }
  return { brow, nod, lift };
}
