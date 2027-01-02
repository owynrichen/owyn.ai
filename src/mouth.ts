// How the lip-sync weights become the head's morph weights each frame: a spring with a speed limit for the jaw (it has
// mass), quick smoothing (a quick spring in a flowing profile) for lips and tongue, and layering on the face's
// expression. Pure, so the avatar and the lip-sync eval (tools/lipsync/eval.ts) drive the head identically.
import type { VisemeWeights } from './lipsync';

// expression shapes that fight articulation: they give way while the mouth is talking
const FIGHTS = ['jawOpen', 'mouthPressLeft', 'mouthPressRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
  'mouthShrugUpper', 'mouthLeft', 'mouthRight', 'mouthPucker', 'mouthFunnel', 'mouthClose', 'lipBite', 'lipRollLower', 'lipRollUpper'];
/** corners of an expression (kept through speech, except where the lips round or shut) */
const CORNERS = ['mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthSmirkLeft', 'mouthSmirkRight'];
/** the jawOpen that lipSeal = 1 cancels at the lips (SEAL_JAW in tools/blender/mouth_keys.py) */
export const SEAL_JAW = 0.4;
/** the jawOpen lipTuck is shaped for: the upper teeth rest on the lip there (TUCK_JAW in tools/blender/mouth_keys.py) */
export const TUCK_JAW = 0.1;
/** expression mouth keys that stay (smaller) through speech: the corners */
const HELD = /^mouth(Smile|Smirk|Frown|Dimple|Stretch)/;
/** expression keys that move the mouth at all (the rest, brows, eyes and cheeks, never give way) */
const MOUTHY = /^(mouth|jaw|tongue|lip(Bite|Roll|Curl))/;
/** what the lips do in a pause (src/lipsync.ts): not talking, and gone when an expression has the face */
const PAUSE = /^mouth(Press|Shrug|Smile)/;
/** how fast the expression's mouth gives way to speech, and comes back after it (ms) */
const TALK_IN = 40;
const TALK_OUT = 350;
/** jaw spring stiffness (rad/s, critically damped) and top speed (jawOpen per second: about 0.25 m/s at the chin) */
const JAW_OMEGA = 100;
const JAW_SPEED = 8;

export class MouthDriver {
  private target: VisemeWeights = {};
  readonly current: VisemeWeights = {};
  private smoothMs = 18;
  private jawVelocity = 0;
  private flowing = false;
  private velocity: VisemeWeights = {};
  /** how open the mouth is (0..1) after the last step */
  speech = 0;
  /** 0..1: how much he is talking, held over the short pauses (the expression's mouth gives way by it) */
  private talk = 0;

  /** `flowing`: the lips get the jaw's kind of spring too, so they ease into a movement instead of jerking off */
  setTarget(weights: VisemeWeights, smoothMs?: number, flowing = false) {
    this.flowing = flowing;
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
      if (this.flowing && this.smoothMs > 0) {
        // critically damped, solved exactly so any frame rate is stable; its delay equals the plain smoothing's
        const w = 2000 / this.smoothMs;
        const d = c - this.target[k]!;
        const m = (this.velocity[k] ?? 0) + w * d;
        const f = Math.exp(-w * dt);
        this.current[k] = Math.max(0, this.target[k]! + (d + m * dt) * f);
        this.velocity[k] = (m - w * (d + m * dt)) * f;
      } else this.current[k] = c + (this.target[k]! - c) * a;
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
    const now = this.talking();
    this.talk += (now - this.talk) * (1 - Math.exp(-(dt * 1000) / (now > this.talk ? TALK_IN : TALK_OUT)));
    return (this.speech = Math.min(1, this.current.jawOpen ?? 0));
  }

  /** 0..1: is a sound being made with the mouth */
  private talking(): number {
    return Math.min(1, Object.entries(this.current).reduce((m, [k, v]) => (PAUSE.test(k) ? m : Math.max(m, v)), 0) * 3);
  }

  /**
   * Adds the mouth to the face's expression weights (`all`, changed in place): speech layers on the expression rather
   * than replacing it (a smile's corners stay). Returns the mouth weights as applied.
   */
  combine(all: Record<string, number>, expression?: Record<string, number>): VisemeWeights {
    const c = this.current;
    const talking = this.talking();
    const narrow = Math.min(1, (c.mouthPucker ?? 0) + (c.mouthFunnel ?? 0) + (c.lipRound ?? 0) + (c.lipArch ?? 0) * 0.5 + (c.viseme_PP ?? 0) + (c.lipClosed ?? 0));
    for (const k of FIGHTS) if (all[k]) all[k] *= 1 - talking;
    for (const k of CORNERS) if (all[k]) all[k] *= 1 - 0.7 * narrow;
    if (expression) this.layer(all, expression, narrow);
    const busy = Math.max(0, ...Object.values(expression ?? {}));
    const pause = 1 - Math.min(1, 3 * busy) * (1 - talking);
    for (const [k, v] of Object.entries(c)) all[k] = (all[k] ?? 0) + v * (PAUSE.test(k) ? pause : 1);
    return c;
  }

  /**
   * An expression (src/expressions.ts) on top: brows, eyes and cheeks as they are; its mouth yields to speech. Shut
   * lips (p/b/m), the f/v tuck and the ch/sh flare take the mouth completely; otherwise the corners keep two thirds
   * (less when rounding) and everything else waits for him to stop talking.
   */
  private layer(all: Record<string, number>, expression: Record<string, number>, narrow: number) {
    const c = this.current;
    const lock = Math.min(1, 1.6 * Math.max(c.lipClosed ?? 0, c.viseme_PP ?? 0, c.lipTuck ?? 0, c.viseme_FF ?? 0, c.lipFlare ?? 0, c.viseme_CH ?? 0));
    const corners = (1 - 0.35 * this.talk) * (1 - lock) * (1 - Math.min(1, 1.4 * narrow));
    const others = (1 - this.talk) * (1 - lock);
    for (const [k, v] of Object.entries(expression)) all[k] = (all[k] ?? 0) + v * (!MOUTHY.test(k) ? 1 : HELD.test(k) ? corners : others);
  }
}
