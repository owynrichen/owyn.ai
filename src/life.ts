// Idle life and state expression: blinks, breathing, head micro-motion, idle eye wander, and the listening /
// thinking / speaking states shown on the face (ARKit keys and small head poses), never in UI.
import type { ConvState } from './state';
import type { Gaze } from './gaze';

export type LifeFrame = {
  morphs: Record<string, number>;
  /** radians, added to the gaze head pose */
  headYaw: number;
  headPitch: number;
  headRoll: number;
  /** metres, breathing/lean offsets */
  headY: number;
  headZ: number;
};

const DEG = Math.PI / 180;

/** Per-state expression targets (ARKit names). */
const EXPRESSIONS: Record<ConvState, Record<string, number>> = {
  intro: { mouthSmileLeft: 0.08, mouthSmileRight: 0.08 },
  idle: { mouthSmileLeft: 0.12, mouthSmileRight: 0.12 },
  // attentive: brows up a little, eyes a little wider, slight smile
  hearing: { browInnerUp: 0.25, browOuterUpLeft: 0.1, browOuterUpRight: 0.1, eyeWideLeft: 0.15, eyeWideRight: 0.15, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 },
  // considering: brows draw in, lips press, eyes squint a touch
  thinking: { browDownLeft: 0.2, browDownRight: 0.2, browInnerUp: 0.15, mouthPressLeft: 0.25, mouthPressRight: 0.25, eyeSquintLeft: 0.15, eyeSquintRight: 0.15, mouthLeft: 0.1 },
  speaking: { mouthSmileLeft: 0.1, mouthSmileRight: 0.1, browInnerUp: 0.05 },
};

/** Deterministic smooth noise in -1..1 (sum of sines), so motion never repeats visibly. */
export function noise(t: number, seed: number): number {
  return (Math.sin(t * 0.73 + seed) * 0.5 + Math.sin(t * 1.37 + seed * 2.1) * 0.3 + Math.sin(t * 2.91 + seed * 3.7) * 0.2);
}

export class FaceLife {
  private t = 0;
  private nextBlink = 1.5;
  private blinkStart = -1;
  private doubleBlink = false;
  private expr: Record<string, number> = {};
  private nextWander = 0;
  private wanderYaw = 0;
  private wanderPitch = 0;
  private state: ConvState = 'intro';
  private stateSince = 0;
  private lastSaccadeSeen = 0;

  constructor(private rand: () => number = Math.random) {}

  setState(s: ConvState) {
    if (s === this.state) return;
    this.state = s;
    this.stateSince = this.t;
    // people blink when their attention shifts
    if (this.blinkStart < 0 && this.rand() < 0.6) this.blinkStart = this.t;
  }

  /** `speech` is the current mouth openness 0..1 while Owyn talks (drives emphasis nods and brow raises). */
  update(dt: number, gaze: Gaze, speech = 0): LifeFrame {
    this.t += dt;
    const t = this.t;
    const s = this.state;
    const morphs: Record<string, number> = {};

    // blinks: 2-6 s apart (less while thinking, more while talking), 160 ms each, sometimes doubled
    if (gaze.lastSaccade > this.lastSaccadeSeen) {
      this.lastSaccadeSeen = gaze.lastSaccade;
      if (this.blinkStart < 0 && this.rand() < 0.35) this.blinkStart = t;
    }
    if (this.blinkStart < 0 && t >= this.nextBlink) this.blinkStart = t;
    let blink = 0;
    if (this.blinkStart >= 0) {
      const p = (t - this.blinkStart) / 0.16;
      if (p >= 1) {
        this.blinkStart = this.doubleBlink ? t + 0.08 : -1;
        this.doubleBlink = !this.doubleBlink && this.rand() < 0.15;
        const base = s === 'thinking' ? 4 : s === 'speaking' ? 2.2 : 3;
        this.nextBlink = t + base * (0.6 + this.rand() * 0.9);
      } else if (p > 0) {
        blink = p < 0.4 ? p / 0.4 : 1 - (p - 0.4) / 0.6; // fast close, slower open
      }
    }
    morphs.eyeBlinkLeft = blink;
    morphs.eyeBlinkRight = blink;

    // expression: ease toward the state's targets
    const goal = EXPRESSIONS[s];
    for (const k of new Set([...Object.keys(this.expr), ...Object.keys(goal)])) {
      const c = this.expr[k] ?? 0;
      this.expr[k] = c + ((goal[k] ?? 0) - c) * (1 - Math.exp(-4 * dt));
      morphs[k] = this.expr[k]!;
    }
    if (s === 'speaking') {
      morphs.browInnerUp = (morphs.browInnerUp ?? 0) + speech * 0.25;
      morphs.browOuterUpLeft = speech * 0.15;
      morphs.browOuterUpRight = speech * 0.15;
    }

    // eye wander: idle glances; thinking looks up and away; hearing holds eye contact
    if (t >= this.nextWander) {
      const r = () => this.rand() * 2 - 1;
      if (s === 'thinking') {
        this.wanderYaw = (this.rand() < 0.5 ? -1 : 1) * (8 + this.rand() * 8) * DEG;
        this.wanderPitch = (6 + this.rand() * 6) * DEG;
        this.nextWander = t + 1.2 + this.rand() * 1.5;
      } else if (s === 'hearing') {
        this.wanderYaw = r() * 1.2 * DEG;
        this.wanderPitch = r() * 0.8 * DEG;
        this.nextWander = t + 0.6 + this.rand() * 1.2;
      } else {
        const glance = this.rand() < 0.2;
        this.wanderYaw = r() * (glance ? 12 : 3) * DEG;
        this.wanderPitch = r() * (glance ? 5 : 2) * DEG;
        this.nextWander = t + (glance ? 0.8 : 0.5 + this.rand() * 2.5);
      }
    }
    gaze.offsetYaw = this.wanderYaw;
    gaze.offsetPitch = this.wanderPitch;

    // head: slow drift, breathing, a listening tilt and lean, emphasis nods while talking
    const since = t - this.stateSince;
    const lean = s === 'hearing' ? Math.min(1, since * 2) : 0;
    const breath = Math.sin(t * 2 * Math.PI * 0.23); // ~14 breaths/min
    const amp = s === 'speaking' ? 1.6 : 1;
    return {
      morphs,
      headYaw: noise(t * 0.5, 1) * 1.5 * DEG * amp,
      headPitch: noise(t * 0.5, 2) * 1 * DEG * amp + breath * 0.4 * DEG - speech * 2.5 * DEG - lean * 2 * DEG,
      headRoll: noise(t * 0.4, 3) * 1 * DEG + lean * 4 * DEG,
      headY: breath * 0.0015,
      headZ: lean * 0.01,
    };
  }
}
