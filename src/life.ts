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

/** What the face is doing inside the thinking state, by time since the visitor stopped talking. */
export type ThinkPhase = 'heard' | 'thinking' | 'considering';
/**
 * seconds: the acknowledgement lasts HEARD (it starts on the client VAD's provisional pause, ~150-200 ms after the
 * visitor stops, and may be taken back if they go on); the look-away starts at LOOK_AWAY; past CONSIDER the look
 * turns slower and more inward
 */
export const HEARD = 0.45;
export const LOOK_AWAY = 0.3;
export const CONSIDER = 2.5;

export function thinkPhase(since: number): ThinkPhase {
  return since < HEARD ? 'heard' : since < CONSIDER ? 'thinking' : 'considering';
}

/** 0 -> 1 -> 0 over p in 0..1, smooth at both ends. */
const bump = (p: number) => (p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p) ** 2);
/** 0 -> 1 eased over p in 0..1. */
const ease = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

/** One turn's randomised thinking style, so consecutive turns don't look the same. */
type ThinkStyle = { ack: 'brows' | 'inhale'; ackGain: number; side: 1 | -1; up: number; tilt: number; squint: number; pull: 'mouthLeft' | 'mouthRight' };

/** Per-state expression targets (ARKit names). */
const EXPRESSIONS: Record<ConvState, Record<string, number>> = {
  intro: { mouthSmileLeft: 0.08, mouthSmileRight: 0.08 },
  idle: { mouthSmileLeft: 0.12, mouthSmileRight: 0.12 },
  // attentive: brows up a little, eyes a little wider, slight smile
  hearing: { browInnerUp: 0.25, browOuterUpLeft: 0.1, browOuterUpRight: 0.1, eyeWideLeft: 0.15, eyeWideRight: 0.15, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 },
  // considering: brows draw in (a readable furrow on a phone), lips press, eyes squint a touch
  thinking: { browDownLeft: 0.32, browDownRight: 0.32, browInnerUp: 0.12, mouthPressLeft: 0.32, mouthPressRight: 0.32, eyeSquintLeft: 0.18, eyeSquintRight: 0.18, mouthLeft: 0.08 },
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
  private style: ThinkStyle | null = null;
  private lastAck: ThinkStyle['ack'] | null = null;
  private lean = 0;
  /** the thinking layer as it was when thinking ended, fading out (no snap on a resume or when the reply starts) */
  private thinkOut: { morphs: Record<string, number>; pitch: number; yaw: number; roll: number; y: number; k: number } | null = null;
  private thinkLeftAt = -10;

  constructor(private rand: () => number = Math.random) {}

  setState(s: ConvState) {
    if (s === this.state) return;
    if (this.state === 'thinking') this.thinkLeftAt = this.t;
    this.state = s;
    this.stateSince = this.t;
    if (s === 'thinking') {
      // re-entered soon after a resume (the visitor paused mid-sentence again): a smaller, backchannel-sized nod
      this.style = this.pickStyle(this.t - this.thinkLeftAt < 2 ? 0.5 : 1);
      this.nextWander = this.t;
    }
    if (s === 'hearing') this.nextWander = this.t; // straight back to eye contact
    if (s === 'speaking') {
      // eye contact returns as the reply starts, and holds for a moment
      this.wanderYaw = this.wanderPitch = 0;
      this.nextWander = this.t + 1 + this.rand() * 0.8;
    }
    // people blink when their attention shifts
    if (this.blinkStart < 0 && this.rand() < 0.6) this.blinkStart = this.t;
  }

  /** The thinking sub-phase (null outside thinking). */
  get phase(): ThinkPhase | null {
    return this.state === 'thinking' ? thinkPhase(this.t - this.stateSince) : null;
  }

  private pickStyle(ackGain = 1): ThinkStyle {
    // always a nod, with a brow flash or an inhale, alternating between turns
    const ack = this.lastAck === 'brows' ? 'inhale' : this.lastAck === 'inhale' ? 'brows' : this.rand() < 0.5 ? 'brows' : 'inhale';
    this.lastAck = ack;
    const side = this.rand() < 0.5 ? -1 : 1;
    return {
      ack,
      ackGain,
      side,
      up: 0.4 + this.rand() * 0.6, // how far up (vs sideways) the look-away goes
      tilt: (2 + this.rand() * 2.5) * DEG * (this.rand() < 0.7 ? side : -side),
      squint: 0.12 + this.rand() * 0.15,
      pull: this.rand() < 0.5 ? 'mouthLeft' : 'mouthRight',
    };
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
        const base = s === 'thinking' ? 3.4 : s === 'speaking' ? 2.2 : 3;
        this.nextBlink = t + base * (0.6 + this.rand() * 0.9);
      } else if (p > 0) {
        blink = p < 0.4 ? p / 0.4 : 1 - (p - 0.4) / 0.6; // fast close, slower open
      }
    }
    morphs.eyeBlinkLeft = blink;
    morphs.eyeBlinkRight = blink;

    // expression: ease toward the state's targets
    const goal = EXPRESSIONS[s];
    // into and out of thinking fast enough to read (~110 ms time constant), the other states more gently
    const rate = s === 'thinking' || s === 'hearing' ? 9 : 4;
    for (const k of new Set([...Object.keys(this.expr), ...Object.keys(goal)])) {
      const c = this.expr[k] ?? 0;
      this.expr[k] = c + ((goal[k] ?? 0) - c) * (1 - Math.exp(-rate * dt));
      morphs[k] = this.expr[k]!;
    }
    const since = t - this.stateSince;
    let think = s === 'thinking' && this.style ? this.thinkLayer(since, this.style) : null;
    if (think) this.thinkOut = { ...think, k: 1 };
    else if (this.thinkOut) {
      const o = this.thinkOut;
      o.k *= Math.exp(-dt / 0.12);
      if (o.k < 0.01) this.thinkOut = null;
      else think = { morphs: Object.fromEntries(Object.entries(o.morphs).map(([k, v]) => [k, v * o.k])), pitch: o.pitch * o.k, yaw: o.yaw * o.k, roll: o.roll * o.k, y: o.y * o.k };
    }
    if (think) for (const [k, v] of Object.entries(think.morphs)) morphs[k] = (morphs[k] ?? 0) + v;
    if (s === 'speaking') {
      morphs.browInnerUp = (morphs.browInnerUp ?? 0) + speech * 0.25;
      morphs.browOuterUpLeft = speech * 0.15;
      morphs.browOuterUpRight = speech * 0.15;
    }

    // eye wander: idle glances; thinking looks up and away; hearing holds eye contact
    if (t >= this.nextWander) {
      const r = () => this.rand() * 2 - 1;
      if (s === 'thinking' && this.style) {
        const st = this.style;
        const ph = thinkPhase(t - this.stateSince);
        if (ph === 'heard') {
          // eye contact while acknowledging, then a clear look up and to one side from LOOK_AWAY
          if (t - this.stateSince < LOOK_AWAY) {
            this.wanderYaw = this.wanderPitch = 0;
            this.nextWander = this.stateSince + LOOK_AWAY + this.rand() * 0.06;
          } else this.thinkAway(st, r);
        } else if (ph === 'thinking') {
          this.thinkAway(st, r);
          this.nextWander = t + 0.7 + this.rand() * 1.2;
        } else {
          // considering: slow alternation, a glance back toward the visitor, then away (often the other side)
          const back = Math.abs(this.wanderYaw) > 3 * DEG && this.rand() < 0.45;
          if (back) {
            this.wanderYaw = r() * 1.5 * DEG;
            this.wanderPitch = r() * 1 * DEG;
            this.nextWander = t + 0.5 + this.rand() * 0.5;
          } else {
            if (this.rand() < 0.4) st.side = st.side === 1 ? -1 : 1;
            this.wanderYaw = st.side * (8 + this.rand() * 10) * DEG;
            this.wanderPitch = (this.rand() < 0.6 ? 4 + this.rand() * 8 : -(2 + this.rand() * 3)) * DEG;
            this.nextWander = t + 1.6 + this.rand() * 1.6;
          }
        }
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
    // the listening lean eases in and out (an abrupt release would read as a jerk, or cancel the nod)
    this.lean += ((s === 'hearing' ? 1 : 0) - this.lean) * (1 - Math.exp(-(s === 'hearing' ? 2.5 : 1.5) * dt));
    const lean = this.lean;
    const breath = Math.sin(t * 2 * Math.PI * 0.23); // ~14 breaths/min
    const amp = s === 'speaking' ? 1.6 : 1;
    return {
      morphs,
      headYaw: noise(t * 0.5, 1) * 1.5 * DEG * amp + (think?.yaw ?? 0),
      headPitch: noise(t * 0.5, 2) * 1 * DEG * amp + breath * 0.4 * DEG - speech * 2.5 * DEG - lean * 2 * DEG + (think?.pitch ?? 0),
      headRoll: noise(t * 0.4, 3) * 1 * DEG + lean * 4 * DEG + (think?.roll ?? 0),
      headY: breath * 0.0015 + (think?.y ?? 0),
      headZ: lean * 0.01,
    };
  }

  /** Up and to one side (people look away to think), big enough to read on a phone; small re-fixations on that side. */
  private thinkAway(st: ThinkStyle, r: () => number) {
    this.wanderYaw = st.side * (9 + this.rand() * 6) * (1.2 - st.up * 0.4) * DEG;
    this.wanderPitch = (5 + st.up * 8 + r() * 1.5) * DEG;
    this.nextWander = this.t + 0.7 + this.rand() * 1.2;
  }

  /** The thinking sub-phases on top of the base thinking expression: acknowledgement, look-away, considering. */
  private thinkLayer(since: number, st: ThinkStyle) {
    const m: Record<string, number> = {};
    let pitch = 0;
    let yaw = 0;
    let roll = 0;
    let y = 0;
    // "heard you": from the provisional end of speech, a nod (sized for a phone screen) with a brow flash or an inhale
    const a = since / HEARD;
    const g = st.ackGain;
    pitch -= bump(a) * 5 * DEG * g;
    if (st.ack === 'brows') {
      const b = bump(a * 1.1) * g;
      m.browInnerUp = b * 0.55;
      m.browOuterUpLeft = m.browOuterUpRight = b * 0.45;
      m.eyeWideLeft = m.eyeWideRight = b * 0.2;
    } else {
      // an inhale: lips part, the head rises a little (the chest and shoulders will carry it once there is a body)
      const b = bump(a * 0.9) * g;
      m.jawOpen = b * 0.1;
      m.mouthShrugUpper = b * 0.12;
      m.browInnerUp = b * 0.2;
      y += b * 0.003;
    }
    // look-away styling ramps in with the look-away: squint, pressed and pulled "hmm" lips, a tilt toward that side
    const w = ease((since - LOOK_AWAY * 0.8) / 0.35);
    m.eyeSquintLeft = st.squint * w;
    m.eyeSquintRight = st.squint * w * 0.8;
    m[st.pull] = 0.15 * w;
    m.mouthRollLower = 0.08 * w;
    roll += st.tilt * w;
    yaw += st.side * 3 * DEG * w;
    // considering: a slower, inward "hmm" mouth (lips rolled and pressed), one brow working, the chin up a touch
    const c = ease((since - CONSIDER) / 1.2);
    if (c > 0) {
      const slow = 0.5 + 0.5 * noise(since * 0.6, 7);
      m.mouthRollLower = (m.mouthRollLower ?? 0) + 0.12 * c;
      m.mouthShrugLower = 0.15 * c * slow;
      m.mouthPressLeft = m.mouthPressRight = 0.12 * c;
      m[st.side > 0 ? 'browDownRight' : 'browDownLeft'] = 0.15 * c;
      m.browInnerUp = (m.browInnerUp ?? 0) + 0.12 * c * slow;
      pitch += 1.5 * DEG * c * slow;
      roll += st.tilt * 0.4 * c;
    }
    return { morphs: m, pitch, yaw, roll, y };
  }
}
