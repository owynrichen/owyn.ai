// Gaze: one `lookAt(target)` drives both eyes (ARKit eyeLook* keys + eye node rotation) and the head. The target is
// a world-space point: today the viewer's position nudged by mouse/touch; later a face found by the camera
// (owyn-cfg.4) can call the same API. Eyes move in quick saccades, the head follows slowly and takes part of the turn.

export type Vec3 = { x: number; y: number; z: number };

export type GazePose = {
  /** radians; positive yaw turns toward +x (the head's left), positive pitch looks up */
  headYaw: number;
  headPitch: number;
  eyeYaw: number;
  eyePitch: number;
  /** ARKit eyeLook* weights */
  morphs: Record<string, number>;
};

const DEG = Math.PI / 180;
const HEAD_SHARE = 0.4;
const HEAD_MAX_YAW = 25 * DEG;
const HEAD_MAX_PITCH = 15 * DEG;
const EYE_MAX_YAW = 30 * DEG;
const EYE_MAX_PITCH = 22 * DEG;
const SACCADE_MIN = 1.5 * DEG; // smaller errors are held (fixation), larger ones trigger a saccade

const clamp = (v: number, a: number) => Math.max(-a, Math.min(a, v));
const approach = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

/** Eye-look morph weights for an eye rotation (both eyes move together). */
export function eyeLookMorphs(yaw: number, pitch: number): Record<string, number> {
  const h = Math.min(1, Math.abs(yaw) / EYE_MAX_YAW);
  const v = Math.min(1, Math.abs(pitch) / EYE_MAX_PITCH);
  const toLeft = yaw > 0; // toward +x: the left eye looks out, the right eye looks in
  return {
    eyeLookOutLeft: toLeft ? h : 0,
    eyeLookInRight: toLeft ? h : 0,
    eyeLookInLeft: toLeft ? 0 : h,
    eyeLookOutRight: toLeft ? 0 : h,
    eyeLookUpLeft: pitch > 0 ? v : 0,
    eyeLookUpRight: pitch > 0 ? v : 0,
    eyeLookDownLeft: pitch < 0 ? v : 0,
    eyeLookDownRight: pitch < 0 ? v : 0,
  };
}

/** Yaw/pitch (radians) from `from` toward `to`, in a frame where the face looks down +z. */
export function anglesTo(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  return { yaw: Math.atan2(dx, Math.max(1e-6, dz)), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

export class Gaze {
  private target: Vec3 | null = null;
  /** extra offset (radians) on top of the target: idle wander, "thinking" look-away */
  offsetYaw = 0;
  offsetPitch = 0;
  private headYaw = 0;
  private headPitch = 0;
  private eyeYaw = 0;
  private eyePitch = 0;
  private eyeGoalYaw = 0;
  private eyeGoalPitch = 0;
  /** set when a saccade starts; the face can blink on big ones */
  lastSaccade = 0;

  /** Looks at a world-space point (null = straight ahead). */
  lookAt(target: Vec3 | null) {
    this.target = target;
  }

  /** Advances by dt seconds. `eyes` is the midpoint between the eyes in the same space as the target. */
  update(dt: number, eyes: Vec3, now = 0): GazePose {
    const a = this.target ? anglesTo(eyes, this.target) : { yaw: 0, pitch: 0 };
    const yaw = a.yaw + this.offsetYaw;
    const pitch = a.pitch + this.offsetPitch;
    const headYawGoal = clamp(yaw * HEAD_SHARE, HEAD_MAX_YAW);
    const headPitchGoal = clamp(pitch * HEAD_SHARE, HEAD_MAX_PITCH);
    this.headYaw = approach(this.headYaw, headYawGoal, 2.5, dt);
    this.headPitch = approach(this.headPitch, headPitchGoal, 2.5, dt);
    // eyes cover what the head doesn't, in saccades: hold until the error is noticeable, then jump
    const wantYaw = clamp(yaw - this.headYaw, EYE_MAX_YAW);
    const wantPitch = clamp(pitch - this.headPitch, EYE_MAX_PITCH);
    if (Math.hypot(wantYaw - this.eyeGoalYaw, wantPitch - this.eyeGoalPitch) > SACCADE_MIN) {
      if (Math.hypot(wantYaw - this.eyeGoalYaw, wantPitch - this.eyeGoalPitch) > 10 * DEG) this.lastSaccade = now;
      this.eyeGoalYaw = wantYaw;
      this.eyeGoalPitch = wantPitch;
    }
    this.eyeYaw = approach(this.eyeYaw, this.eyeGoalYaw, 30, dt);
    this.eyePitch = approach(this.eyePitch, this.eyeGoalPitch, 30, dt);
    return {
      headYaw: this.headYaw,
      headPitch: this.headPitch,
      eyeYaw: this.eyeYaw,
      eyePitch: this.eyePitch,
      morphs: eyeLookMorphs(this.eyeYaw, this.eyePitch),
    };
  }
}
