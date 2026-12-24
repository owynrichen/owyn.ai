// Onset refinement for live tracks: word timings from the TTS are tens of ms off and the phonemes inside a word are
// spread by typical durations, so each onset is nudged to the nearest matching event in the audio's loudness (a rise for
// a vowel or a stop's release, a fall into a closure or a stop). Bilabial closures are centred separately
// (lipsync.ts closureShift).
import type { Viseme } from '../shared/protocol';
import type { Envelope } from './lipsync';

export type PhoneClass = 'bilabial' | 'stop' | 'fricative' | 'vowel' | 'other';
export const phoneClass = (p: string): PhoneClass =>
  /^(P|B|M)$/.test(p) ? 'bilabial' : /^(T|D|K|G)$/.test(p) ? 'stop' : /^(S|Z|SH|ZH|CH|JH|F|V|TH|DH)$/.test(p) ? 'fricative' : /^[AEIOU]/.test(p) ? 'vowel' : 'other';

/**
 * The shift (s) that moves an onset at `t` onto the clearest loudness rise (`dir` 1) or fall (-1) within `reach`,
 * preferring nearer ones; 0 where the envelope shows none, or does not cover it yet (null).
 */
export function onsetShift(env: Envelope, t: number, dir: 1 | -1, reach: number): number | null {
  let best = 0;
  let score = 0.1; // least change over 20 ms that counts, in envelope units
  for (let d = -reach; d <= reach + 1e-9; d += 1 / env.rate) {
    const a = env.at(t + d - 0.01);
    const b = env.at(t + d + 0.01);
    if (a === null || b === null) return null;
    const s = dir * (b - a) - Math.abs(d) * 2;
    if (s > score) {
      score = s;
      best = d;
    }
  }
  return best;
}

/**
 * Refined onset of item `i` (kept between its neighbours' aligned onsets), or null while the audio around it has not
 * arrived yet.
 */
export function refinedOnset(track: Viseme[], i: number, env: Envelope, reach: number): number | null {
  const v = track[i]!;
  const prev = track[i - 1];
  const kind = v.phoneme ? phoneClass(v.phoneme) : null;
  let shift: number | null = 0;
  // vowels and stops rise out of the sound before them; a fricative or stop after a vowel falls into its closure
  if (kind === 'vowel' && prev?.phoneme !== v.phoneme) shift = onsetShift(env, v.t, 1, reach);
  else if ((kind === 'stop' || kind === 'fricative') && prev?.phoneme && phoneClass(prev.phoneme) === 'vowel') shift = onsetShift(env, v.t, -1, reach);
  if (shift === null) return null;
  if (!shift) return v.t;
  const floor = prev ? prev.t + 0.02 : -Infinity;
  const ceil = (track[i + 1]?.t ?? Infinity) - 0.02;
  return Math.min(Math.max(ceil, v.t), Math.max(Math.min(floor, v.t), v.t + shift));
}

export function refineOnsets(track: Viseme[], env: Envelope, reach = 0.06): number[] {
  return track.map((v, i) => refinedOnset(track, i, env, reach) ?? v.t);
}
