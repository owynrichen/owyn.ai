// How the lip-sync weights become the head's morph weights each frame: a spring with a speed limit for the jaw (it has
// mass), quick smoothing for lips and tongue, and layering on the face's expression. Pure, so the avatar and the
// lip-sync eval (tools/lipsync/eval.ts) drive the head identically.
import type { VisemeWeights } from './lipsync';

// expression shapes that fight articulation: they give way while the mouth is talking
const FIGHTS = ['jawOpen', 'mouthPressLeft', 'mouthPressRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'mouthLeft', 'mouthRight', 'mouthPucker', 'mouthFunnel', 'mouthClose'];
/** corners of an expression (kept through speech, except where the lips round or shut) */
const CORNERS = ['mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthDimpleLeft', 'mouthDimpleRight'];
/** the jawOpen that lipSeal = 1 cancels at the lips (SEAL_JAW in tools/blender/mouth_keys.py) */
export const SEAL_JAW = 0.4;
/** the jawOpen lipTuck is shaped for: the upper teeth rest on the lip there (TUCK_JAW in tools/blender/mouth_keys.py) */
export const TUCK_JAW = 0.1;
/** jaw spring stiffness (rad/s, critically damped) and top speed (jawOpen per second: about 0.25 m/s at the chin) */
const JAW_OMEGA = 100;
const JAW_SPEED = 8;

export class MouthDriver {
  private target: VisemeWeights = {};
  readonly current: VisemeWeights = {};
  private smoothMs = 18;
  private jawVelocity = 0;
  /** how open the mouth is (0..1) after the last step */
  speech = 0;

  setTarget(weights: VisemeWeights, smoothMs?: number) {
    if (smoothMs !== undefined) this.smoothMs = smoothMs;
    for (const k of Object.keys(this.target)) this.target[k] = 0;
    for (const [k, v] of Object.entries(weights)) this.target[k] = v;
  }

  /** Advances the smoothing by dt seconds. */
  step(dt: number): number {
    const a = this.smoothMs > 0 ? 1 - Math.exp(-(dt * 1000) / this.smoothMs) : 1;
    for (const k of Object.keys(this.target)) {
      if (k === 'jawOpen' && this.smoothMs > 0) continue;
      const c = this.current[k] ?? 0;
      this.current[k] = c + (this.target[k]! - c) * a;
    }
    if (this.smoothMs > 0 && 'jawOpen' in this.target) {
      // small steps keep the spring stable at any frame rate
      let x = this.current.jawOpen ?? 0;
      let v = this.jawVelocity;
      const n = Math.max(1, Math.ceil(dt * 240));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        v += (JAW_OMEGA * JAW_OMEGA * (this.target.jawOpen! - x) - 2 * JAW_OMEGA * v) * h;
        v = Math.max(-JAW_SPEED, Math.min(JAW_SPEED, v));
        x += v * h;
      }
      this.jawVelocity = v;
      this.current.jawOpen = Math.max(0, x);
    }
    // the seal corrective follows the jaw where it actually is, not where it was asked to go
    if (this.current.lipClosed !== undefined) {
      this.current.lipSeal = Math.min(1, this.current.lipClosed * (this.current.jawOpen ?? 0) / SEAL_JAW);
    }
    return (this.speech = Math.min(1, this.current.jawOpen ?? 0));
  }

  /**
   * Adds the mouth to the face's expression weights (`all`, changed in place): speech layers on the expression rather
   * than replacing it (a smile's corners stay). Returns the mouth weights as applied.
   */
  combine(all: Record<string, number>): VisemeWeights {
    const c = this.current;
    const talking = Math.min(1, Math.max(0, ...Object.values(c)) * 3);
    const narrow = Math.min(1, (c.mouthPucker ?? 0) + (c.mouthFunnel ?? 0) + (c.lipRound ?? 0) + (c.viseme_PP ?? 0) + (c.lipClosed ?? 0));
    for (const k of FIGHTS) if (all[k]) all[k] *= 1 - talking;
    for (const k of CORNERS) if (all[k]) all[k] *= 1 - 0.7 * narrow;
    for (const [k, v] of Object.entries(c)) all[k] = (all[k] ?? 0) + v;
    return c;
  }
}
