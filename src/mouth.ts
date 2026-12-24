// How the lip-sync weights become the head's morph weights each frame: anti-jitter smoothing, the ARKit fallback for
// heads without viseme keys, and how speech combines with the face's expression. Pure, so the avatar and the lip-sync
// eval (tools/lipsync/eval.ts) drive the head identically.
import { JAW, visemesToArkit, type VisemeWeights } from './lipsync';

// expression keys that fight the visemes; speech scales them down
const MOUTH_EXPRESSION = ['mouthSmileLeft', 'mouthSmileRight', 'mouthPressLeft', 'mouthPressRight', 'mouthRollLower', 'mouthRollUpper',
  'mouthShrugLower', 'mouthShrugUpper', 'mouthLeft', 'mouthRight', 'mouthPucker', 'mouthFunnel', 'mouthClose'];

export class MouthDriver {
  private target: VisemeWeights = {};
  readonly current: VisemeWeights = {};
  private smoothMs = 18;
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
      const c = this.current[k] ?? 0;
      this.current[k] = c + (this.target[k]! - c) * a;
    }
    let speech = this.current.jawOpen ?? 0;
    for (const [k, v] of Object.entries(this.current)) speech += (JAW[k] ?? 0) * v;
    return (this.speech = Math.min(1, speech));
  }

  /**
   * Adds the mouth to the face's expression weights (`all`, changed in place). `visemeKeys`: whether the head has
   * Oculus viseme keys. Returns the mouth weights as applied.
   */
  combine(all: Record<string, number>, visemeKeys: boolean): VisemeWeights {
    const lipsActive = Object.entries(this.current).some(([k, v]) => k.startsWith('viseme_') && v > 0.02);
    // expression shapes (a smile, pressed or rolled lips, the thinking pout, life's own jaw) fight the visemes:
    // while the lips are moving speech wins
    if (lipsActive) {
      const keep = Math.max(0, 1 - this.speech * 3);
      for (const k of MOUTH_EXPRESSION) if (all[k]) all[k] *= keep;
      if (all.jawOpen) all.jawOpen *= keep;
    }
    const mouth = visemeKeys ? this.current : visemesToArkit(this.current);
    for (const [k, v] of Object.entries(mouth)) all[k] = (all[k] ?? 0) + v;
    return mouth;
  }
}
