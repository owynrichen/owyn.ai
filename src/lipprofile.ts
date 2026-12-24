// Whose way of speaking the mouth follows: the per-phoneme table and how stress and rounding work, selectable for A/B.
import type { LipSyncOptions } from './lipsync';
import { OWYN_SCHWA, OWYN_SHAPES, OWYN_STRESS, OWYN_TIMING } from './owynshapes';
import { SHAPES, type Shape } from './phonemeshapes';

export type LipProfile = {
  shapes: Record<string, Shape>;
  /** how much of a vowel's jaw an unstressed (0), secondary (2) or stressed (1) syllable gets */
  stressJaw: Record<number, number>;
  /** a schwa's share of an unstressed vowel's jaw */
  schwa: number;
  /** rounding is prepared this much earlier than other shapes (times the attack) */
  roundAhead: number;
  /** knobs this speaker needs different from DEFAULT_LIPSYNC (the server's LIP_* and the URL still win) */
  options?: Partial<Omit<LipSyncOptions, 'profile' | 'rig' | 'aligned'>>;
};

export const GENERIC: LipProfile = { shapes: SHAPES, stressJaw: { 0: 0.55, 1: 1.05, 2: 0.75 }, schwa: 0.8, roundAhead: 2.2 };

/** fitted to Owyn's own mouth (tools/lipsync/fit.ts) */
export const OWYN: LipProfile = {
  shapes: Object.fromEntries(Object.entries(SHAPES).map(([p, s]) => [p, { ...s, ...OWYN_SHAPES[p] }])),
  stressJaw: OWYN_STRESS,
  schwa: OWYN_SCHWA,
  // his lips start rounding about 70 ms before his jaw opens, where the generic mouth leads by 25; the loudness gate
  // keeps ours from starting that early after a pause (tools/lipsync/style.ts)
  roundAhead: 3.4,
  // both corners move equally when he talks: what is uneven about his mouth is there at rest, and in the head
  options: { ...OWYN_TIMING, asymmetry: 0.05 },
};

export const PROFILES: Record<string, LipProfile> = { owyn: OWYN, generic: GENERIC };
export const DEFAULT_PROFILE = 'owyn';
