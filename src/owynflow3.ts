// The fit of docs/architecture/lipsync-spec.md 5.4 and 5.6, against MediaPipe's own units: what owynflow.ts starts from, kept for A/B.
import type { Flow } from './lipprofile';
import type { Shape } from './phonemeshapes';

export const FLOW3_SHAPES: Record<string, Pick<Shape, 'jaw' | 'lips'>> = {
  AA: { jaw: 0.46, lips: { lower: 0.12, drop: 0.52, cover: 0.17 } },
  AE: { jaw: 0.28, lips: { spread: 0.69, upper: 0.83, lower: 0.7, drop: 0.12, cover: 0.1 } },
  AH: { jaw: 0.27, lips: { upper: 0.52, lower: 0.53, drop: 0.35, cover: 0.15 } },
  AO: { jaw: 0.31, lips: { round: 0.41, pucker: 0.22, drop: 0.32, lower: 0.06, arch: 0.8 } },
  AW: { jaw: 0.55, lips: { upper: 0.15, lower: 0.29, spread: 0.21, drop: 0.33, cover: 0.26 } },
  AY: { jaw: 0.57, lips: { lower: 0.46, spread: 0.05, drop: 0.45 } },
  EH: { jaw: 0.23, lips: { spread: 0.18, upper: 0.78, lower: 0.55, drop: 0.07, cover: 0.18 } },
  ER: { jaw: 0.29, lips: { drop: 0.3, arch: 0.3 } },
  EY: { jaw: 0.28, lips: { spread: 0.55, upper: 0.45, lower: 0.62, drop: 0.36 } },
  IH: { jaw: 0.1, lips: { spread: 0.4, upper: 0.72, lower: 0.89, drop: 0.2 } },
  IY: { jaw: 0.14, lips: { spread: 0.87, upper: 0.95, lower: 0.95, drop: 0.05 } },
  OW: { jaw: 0.35, lips: { round: 0.41, pucker: 0.31, drop: 0.61, arch: 1 } },
  OY: { jaw: 0.29, lips: { round: 0.41, pucker: 0.24, drop: 0.32, lower: 0.06, arch: 0.8 } },
  UH: { jaw: 0.17, lips: { round: 0.15, pucker: 0.25, drop: 0.29, lower: 0.25, arch: 0.7 } },
  UW: { jaw: 0.18, lips: { pucker: 0.51, drop: 0.24, lower: 0.24, arch: 1 } },
  P: { jaw: 0.25, lips: { closed: 1 } },
  B: { jaw: 0.08, lips: { closed: 1 } },
  M: { jaw: 0.06, lips: { closed: 1 } },
  F: { jaw: 0.1, lips: { tuck: 1, drop: 0.15 } },
  V: { jaw: 0.1, lips: { tuck: 1, drop: 0.15 } },
  TH: { jaw: 0.15, lips: { upper: 0.06, lower: 0.27, spread: 0.11, drop: 0.2 } },
  DH: { jaw: 0.15, lips: { upper: 0.35, lower: 0.07, drop: 0.06 } },
  T: { jaw: 0.09, lips: { spread: 0.24, upper: 0.45, lower: 0.47 } },
  D: { jaw: 0.16, lips: { spread: 0.11, upper: 0.16, lower: 0.21, drop: 0.28 } },
  N: { jaw: 0.15, lips: { spread: 0.06, upper: 0.28 } },
  L: { jaw: 0.15, lips: { spread: 0.39, upper: 0.36, lower: 0.49 } },
  K: { jaw: 0.4, lips: { spread: 0.15, lower: 0.18, drop: 0.52, cover: 0.28 } },
  G: { jaw: 0.18, lips: { upper: 0.25, drop: 0.36 } },
  NG: { jaw: 0.18, lips: { upper: 0.33, lower: 0.36, drop: 0.07 } },
  S: { jaw: 0.02, lips: { spread: 0.41, upper: 0.48, lower: 0.47 } },
  Z: { jaw: 0.02, lips: { spread: 0.4, upper: 0.49, lower: 0.39 } },
  CH: { jaw: 0.03, lips: { flare: 1, drop: 0.06 } },
  JH: { jaw: 0.03, lips: { flare: 1, drop: 0.06 } },
  SH: { jaw: 0.03, lips: { flare: 1 } },
  ZH: { jaw: 0.03, lips: { flare: 1, drop: 0.06 } },
  R: { jaw: 0.25, lips: { round: 0.22, pucker: 0.1, drop: 0.43, lower: 0.04, arch: 0.35 } },
  W: { jaw: 0.14, lips: { round: 0.29, pucker: 1, drop: 0.65, lower: 0.47, arch: 1 } },
  Y: { jaw: 0.18, lips: { spread: 0.52, upper: 0.51, lower: 0.36 } },
};
export const FLOW3_STRESS = { 0: 0.6, 1: 1.05, 2: 0.81 };
export const FLOW3_SCHWA = 0.9;
export const FLOW3_ROUND_AHEAD = 2.19;
export const FLOW3: Flow = { jawSlow: 1.15, closeMs: 45, loudMs: 50, restDom: 0.35, parted: { jaw: 0.14, upper: 0.07, lower: 0.03 }, settleMs: 429, breathMs: 400, jawShut: 0 };
export const FLOW3_TIMING = { attackMs: 85, releaseMs: 85, envelope: 0.7 };
