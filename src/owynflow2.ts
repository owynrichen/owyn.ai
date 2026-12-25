// The fit before lipDrop, lipArch and lipCover (docs/architecture/lipsync-spec.md 5.2), for heads without those keys: what his
// mouth does on each sound and how it moves between them. Tongue, dominance and the f/v and ch/sh rules come from
// phonemeshapes.ts; owynshapes.ts is the first fit, kept for A/B.
import type { Flow } from './lipprofile';
import type { Shape } from './phonemeshapes';

export const FLOW2_SHAPES: Record<string, Pick<Shape, 'jaw' | 'lips'>> = {
  AA: { jaw: 0.35, lips: { upper: 0.21, lower: 0.21, spread: 0.1 } },
  AE: { jaw: 0.34, lips: { spread: 0.54, upper: 0.43, lower: 0.38 } },
  AH: { jaw: 0.32, lips: { upper: 0.29, lower: 0.29 } },
  AO: { jaw: 0.29, lips: { round: 0.58, pucker: 0.17 } },
  AW: { jaw: 0.47, lips: { upper: 0.28, lower: 0.29, spread: 0.11 } },
  AY: { jaw: 0.45, lips: { upper: 0.28, lower: 0.33, spread: 0.13 } },
  EH: { jaw: 0.26, lips: { spread: 0.44, upper: 0.48, lower: 0.38 } },
  ER: { jaw: 0.22, lips: { flare: 0.16 } },
  EY: { jaw: 0.27, lips: { spread: 0.56, upper: 0.46, lower: 0.33 } },
  IH: { jaw: 0.19, lips: { spread: 0.53, upper: 0.44, lower: 0.48 } },
  IY: { jaw: 0.18, lips: { spread: 0.85, upper: 0.66, lower: 0.68 } },
  OW: { jaw: 0.22, lips: { round: 0.59, pucker: 0.3 } },
  OY: { jaw: 0.27, lips: { round: 0.58, pucker: 0.2 } },
  UH: { jaw: 0.13, lips: { round: 0.22, pucker: 0.21 } },
  UW: { jaw: 0.15, lips: { pucker: 0.58 } },
  P: { jaw: 0.11, lips: { closed: 1 } },
  B: { jaw: 0.09, lips: { closed: 1 } },
  M: { jaw: 0.07, lips: { closed: 1 } },
  TH: { jaw: 0.15, lips: { upper: 0.22, lower: 0.26, spread: 0.12 } },
  DH: { jaw: 0.15, lips: { upper: 0.26, lower: 0.2 } },
  T: { jaw: 0.14, lips: { spread: 0.16, upper: 0.3, lower: 0.34 } },
  D: { jaw: 0.11, lips: { spread: 0.17, upper: 0.21, lower: 0.23 } },
  N: { jaw: 0.11, lips: { spread: 0.12, upper: 0.2, lower: 0.21 } },
  L: { jaw: 0.15, lips: { spread: 0.27, upper: 0.31, lower: 0.39 } },
  K: { jaw: 0.27, lips: { spread: 0.09, upper: 0.12, lower: 0.14 } },
  G: { jaw: 0.21, lips: { spread: 0.07, upper: 0.12, lower: 0.1 } },
  NG: { jaw: 0.17, lips: { spread: 0.12, upper: 0.25, lower: 0.26 } },
  S: { jaw: 0.02, lips: { spread: 0.34, upper: 0.39, lower: 0.47 } },
  Z: { jaw: 0.02, lips: { spread: 0.34, upper: 0.38, lower: 0.43 } },
  R: { jaw: 0.12, lips: { round: 0.22, flare: 0.07 } },
  W: { jaw: 0.11, lips: { round: 0.42, pucker: 0.95 } },
  Y: { jaw: 0.17, lips: { spread: 0.6, upper: 0.24, lower: 0.26 } },
};
export const FLOW2_STRESS = { 0: 0.6, 1: 1.05, 2: 0.77 };
export const FLOW2_SCHWA = 0.85;
export const FLOW2_ROUND_AHEAD = 2.13;
export const FLOW2: Flow = { jawSlow: 1.15, closeMs: 45, loudMs: 50, restDom: 0.46, parted: { jaw: 0.14, upper: 0.12, lower: 0.15 }, settleMs: 420, breathMs: 394, jawShut: 0.16 };
export const FLOW2_TIMING = { attackMs: 85, releaseMs: 85, envelope: 0.7 };
