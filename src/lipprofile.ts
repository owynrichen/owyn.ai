// Whose way of speaking the mouth follows: the per-phoneme table and how stress and rounding work, selectable for A/B.
import type { LipSyncOptions } from './lipsync';
import { FLOW, FLOW_ROUND_AHEAD, FLOW_SCHWA, FLOW_SHAPES, FLOW_STRESS, FLOW_TIMING } from './owynflow';
import { FLOW2, FLOW2_ROUND_AHEAD, FLOW2_SCHWA, FLOW2_SHAPES, FLOW2_STRESS, FLOW2_TIMING } from './owynflow2';
import { FLOW3, FLOW3_ROUND_AHEAD, FLOW3_SCHWA, FLOW3_SHAPES, FLOW3_STRESS, FLOW3_TIMING } from './owynflow3';
import { OWYN_SCHWA, OWYN_SHAPES, OWYN_STRESS, OWYN_TIMING } from './owynshapes';
import { SHAPES, type Shape } from './phonemeshapes';

/** how a flowing mouth moves; without it each sound is a plateau with quick ramps (the first versions, for A/B) */
export type Flow = {
  /** the jaw's movements are this much longer than the lips' (attackMs + releaseMs) */
  jawSlow: number;
  /** half the length (ms) of the movement that shuts the lips or tucks the lower one */
  closeMs: number;
  /** loudness is averaged over this much either side (ms), so the jaw follows syllables */
  loudMs: number;
  /** how strongly the face between sounds pulls (a sound is 1) */
  restDom: number;
  /** the mouth in a short pause or where the voice breaks off: lips parted, not shut */
  parted: { jaw: number; upper: number; lower: number };
  /** a longer pause: the lips have come together after this long (ms) ... */
  settleMs: number;
  /** ... and part again this long before the next sound, for the breath (ms) */
  breathMs: number;
  /** how much of its opening the jaw gives up while the lips are shut on p/b/m: 0 = the lips do it alone */
  jawShut: number;
  /** how much of its opening the jaw gets for the quietest voice; the rest comes with loudness (default 0.25) */
  quiet?: number;
  /** how far the shapes that don't open the mouth (rounding, spreading, the lips coming down) are formed before and after the voice, 0..1 (default 0) */
  ready?: number;
  /** the lips press together in a long pause (0..1, default 0), and now and then he purses them */
  press?: number;
};

export type LipProfile = {
  shapes: Record<string, Shape>;
  /** how much of a vowel's jaw an unstressed (0), secondary (2) or stressed (1) syllable gets */
  stressJaw: Record<number, number>;
  /** a schwa's share of an unstressed vowel's jaw */
  schwa: number;
  /** rounding is prepared this much earlier than other shapes (times the attack) */
  roundAhead: number;
  /** how the mouth moves from sound to sound */
  flow?: Flow;
  /** the table to use on a head without lipDrop, lipArch and lipCover */
  without?: LipProfile;
  /** knobs this speaker needs different from DEFAULT_LIPSYNC (the server's LIP_* and the URL still win) */
  options?: Partial<Omit<LipSyncOptions, 'profile' | 'rig' | 'aligned'>>;
};

export const GENERIC: LipProfile = { shapes: SHAPES, stressJaw: { 0: 0.55, 1: 1.05, 2: 0.75 }, schwa: 0.8, roundAhead: 2.2 };

/** the first fit to Owyn's own mouth: his shapes, held and snapped between */
export const OWYN_1: LipProfile = {
  shapes: Object.fromEntries(Object.entries(SHAPES).map(([p, s]) => [p, { ...s, ...OWYN_SHAPES[p] }])),
  stressJaw: OWYN_STRESS,
  schwa: OWYN_SCHWA,
  // his lips start rounding about 70 ms before his jaw opens, where the generic mouth leads by 25; the loudness gate
  // keeps ours from starting that early after a pause (tools/lipsync/style.ts)
  roundAhead: 3.4,
  // both corners move equally when he talks: what is uneven about his mouth is there at rest, and in the head
  options: { ...OWYN_TIMING, asymmetry: 0.05 },
};

/** fitted to how his mouth moves, for the lip keys up to head-owyn-b10 */
export const OWYN_2: LipProfile = {
  shapes: Object.fromEntries(Object.entries(SHAPES).map(([p, s]) => [p, { ...s, ...FLOW2_SHAPES[p] }])),
  stressJaw: FLOW2_STRESS,
  schwa: FLOW2_SCHWA,
  roundAhead: FLOW2_ROUND_AHEAD,
  flow: FLOW2,
  options: { ...FLOW2_TIMING, asymmetry: 0.05 },
};

/** the same with those keys, before it was fitted in mm on the overlay (5.7), for A/B */
export const OWYN_3: LipProfile = {
  shapes: Object.fromEntries(Object.entries(SHAPES).map(([p, s]) => [p, { ...s, ...FLOW3_SHAPES[p] }])),
  stressJaw: FLOW3_STRESS,
  schwa: FLOW3_SCHWA,
  roundAhead: FLOW3_ROUND_AHEAD,
  flow: FLOW3,
  without: OWYN_2,
  options: { ...FLOW3_TIMING, asymmetry: 0.05 },
};

/** fitted to how his mouth moves as well as where it goes (tools/lipsync/fit.ts, measured by tools/lipsync/flow.ts) */
export const OWYN: LipProfile = {
  shapes: Object.fromEntries(Object.entries(SHAPES).map(([p, s]) => [p, { ...s, ...FLOW_SHAPES[p] }])),
  stressJaw: FLOW_STRESS,
  schwa: FLOW_SCHWA,
  roundAhead: FLOW_ROUND_AHEAD,
  flow: FLOW,
  without: OWYN_2,
  options: { ...FLOW_TIMING, asymmetry: 0.05 },
};

export const PROFILES: Record<string, LipProfile> = { owyn: OWYN, 'owyn-3': OWYN_3, 'owyn-2': OWYN_2, 'owyn-1': OWYN_1, generic: GENERIC };
export const DEFAULT_PROFILE = 'owyn';
