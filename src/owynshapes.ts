// The first fit (profile `owyn-1`, kept for A/B and as the start of the current one, owynflow.ts), from Owyn's reference reading (docs/architecture/lipsync-spec.md 5.1): what his
// mouth does on each sound. Tongue, dominance and the p/b/m, f/v and ch/sh rules come from phonemeshapes.ts.
import type { Shape } from './phonemeshapes';

export const OWYN_SHAPES: Record<string, Pick<Shape, 'jaw' | 'lips'>> = {
  AA: { jaw: 0.4, lips: { upper: 0.28, lower: 0.27, spread: 0.09 } },
  AE: { jaw: 0.37, lips: { spread: 0.48, upper: 0.39, lower: 0.35 } },
  AH: { jaw: 0.34, lips: { upper: 0.28, lower: 0.26, spread: 0.06 } },
  AO: { jaw: 0.38, lips: { round: 0.61, pucker: 0.18 } },
  AW: { jaw: 0.5, lips: { upper: 0.31, lower: 0.3, spread: 0.05 } },
  AY: { jaw: 0.48, lips: { upper: 0.35, lower: 0.36, spread: 0.07 } },
  EH: { jaw: 0.26, lips: { spread: 0.44, upper: 0.48, lower: 0.33 } },
  ER: { jaw: 0.19, lips: { flare: 0.23 } },
  EY: { jaw: 0.28, lips: { spread: 0.54, upper: 0.46, lower: 0.32 } },
  IH: { jaw: 0.17, lips: { spread: 0.57, upper: 0.41, lower: 0.44 } },
  IY: { jaw: 0.16, lips: { spread: 0.87, upper: 0.62, lower: 0.59 } },
  OW: { jaw: 0.26, lips: { round: 0.62, pucker: 0.32 } },
  OY: { jaw: 0.36, lips: { round: 0.61, pucker: 0.21 } },
  UH: { jaw: 0.13, lips: { round: 0.23, pucker: 0.22 } },
  UW: { jaw: 0.09, lips: { pucker: 0.61 } },
  TH: { jaw: 0.15, lips: { upper: 0.29, lower: 0.26, spread: 0.05 } },
  DH: { jaw: 0.15, lips: { upper: 0.3, lower: 0.24 } },
  T: { jaw: 0.13, lips: { spread: 0.16, upper: 0.27, lower: 0.29 } },
  D: { jaw: 0.1, lips: { spread: 0.17, upper: 0.24, lower: 0.26 } },
  N: { jaw: 0.13, lips: { spread: 0.15, upper: 0.25, lower: 0.25 } },
  L: { jaw: 0.13, lips: { spread: 0.21, upper: 0.29, lower: 0.31 } },
  K: { jaw: 0.26, lips: { spread: 0.11, upper: 0.19, lower: 0.25 } },
  G: { jaw: 0.21, lips: { spread: 0.09, upper: 0.16, lower: 0.18 } },
  NG: { jaw: 0.16, lips: { spread: 0.12, upper: 0.21, lower: 0.22 } },
  S: { jaw: 0.02, lips: { spread: 0.4, upper: 0.47, lower: 0.51 } },
  Z: { jaw: 0.02, lips: { spread: 0.39, upper: 0.47, lower: 0.49 } },
  R: { jaw: 0.05, lips: { round: 0.23, flare: 0.26 } },
  W: { jaw: 0.1, lips: { round: 0.44, pucker: 1 } },
  Y: { jaw: 0.13, lips: { spread: 0.6, upper: 0.22, lower: 0.23 } },
};
export const OWYN_STRESS = { 0: 0.59, 1: 1.05, 2: 0.73 };
export const OWYN_SCHWA = 0.81;
export const OWYN_TIMING = { attackMs: 54, releaseMs: 56, envelope: 0.77 };
