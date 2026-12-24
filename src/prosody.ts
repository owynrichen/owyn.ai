// Emphasis from the track's stressed syllables: a brow pulse on stressed vowels of content words (stress 1 on the
// wire), now and then with a small head nod, never on every syllable. A pure function of the track and the audible
// time, so replies and pre-baked clips behave alike.
import type { Viseme } from '../shared/protocol';
import type { Envelope } from './lipsync';

export type Prosody = { brow: number; nod: number };
export const NO_PROSODY: Prosody = { brow: 0, nod: 0 };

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

const cache = new WeakMap<Viseme[], { n: number; beats: Beat[] }>();

/** Brow and nod activation (0..1) at `t`; a quieter syllable emphasises less. */
export function prosodyAt(track: Viseme[], t: number, env?: Envelope | null): Prosody {
  let c = cache.get(track);
  if (!c || c.n !== track.length) cache.set(track, (c = { n: track.length, beats: beats(track) }));
  let brow = 0;
  let nod = 0;
  for (const b of c.beats) {
    if (b.t > t + 0.3) break;
    if (b.t < t - 0.6) continue;
    const loud = env ? Math.max(0.4, env.at(b.t + 0.08) ?? 1) : 1;
    brow = Math.max(brow, loud * pulse(t, b.t + 0.05, 0.2, 0.4));
    if (b.nod) nod = Math.max(nod, loud * pulse(t, b.t + 0.12, 0.22, 0.34));
  }
  return { brow, nod };
}
