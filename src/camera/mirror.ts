// Mirror mode: the visitor's expression (the Face Landmarker's blendshapes and head pose, worked out on this device)
// as weights for his own face keys, as in a mirror, smoothed and limited so it stays his face. Pure; nothing is stored.

/** One reading of the watched face, from the camera's point of view (detector.worker.ts). Radians. */
export type FaceReading = { blendshapes: Record<string, number>; yaw: number; pitch: number; roll: number };

export type MirrorFrame = { morphs: Record<string, number>; yaw: number; pitch: number; roll: number };

/** `dz`: what a resting face reads, taken off; then `gain`, never past `max` */
type Limit = { dz: number; gain: number; max: number };
const limit = (dz: number, gain: number, max: number): Limit => ({ dz, gain, max });
const pair = (name: string, l: Limit) => ({ [`${name}Left`]: l, [`${name}Right`]: l });

// eyeLook* (he keeps looking at the visitor) and mouthClose (only means something with a jaw) are not copied
export const LIMITS: Record<string, Limit> = {
  ...pair('mouthSmile', limit(0.08, 1.15, 0.75)),
  ...pair('mouthFrown', limit(0.05, 1, 0.55)),
  ...pair('mouthDimple', limit(0.08, 0.6, 0.35)),
  ...pair('mouthStretch', limit(0.1, 0.7, 0.35)),
  ...pair('mouthPress', limit(0.2, 0.6, 0.35)),
  ...pair('mouthUpperUp', limit(0.15, 0.7, 0.4)),
  ...pair('mouthLowerDown', limit(0.15, 0.7, 0.4)),
  mouthLeft: limit(0.08, 0.8, 0.5),
  mouthRight: limit(0.08, 0.8, 0.5),
  mouthPucker: limit(0.2, 0.8, 0.55),
  mouthFunnel: limit(0.08, 0.8, 0.5),
  mouthRollLower: limit(0.2, 0.6, 0.35),
  mouthRollUpper: limit(0.2, 0.6, 0.35),
  mouthShrugLower: limit(0.2, 0.6, 0.35),
  mouthShrugUpper: limit(0.2, 0.6, 0.35),
  jawOpen: limit(0.03, 1.1, 0.55),
  jawLeft: limit(0.08, 0.7, 0.35),
  jawRight: limit(0.08, 0.7, 0.35),
  jawForward: limit(0.15, 0.6, 0.3),
  browInnerUp: limit(0.1, 1, 0.8),
  ...pair('browOuterUp', limit(0.08, 1, 0.75)),
  ...pair('browDown', limit(0.15, 0.8, 0.6)),
  ...pair('eyeSquint', limit(0.4, 0.8, 0.45)),
  ...pair('eyeWide', limit(0.08, 1, 0.55)),
  // only a clear blink or wink: half-lowered lids would look drunk, and his own blinks carry on
  ...pair('eyeBlink', limit(0.35, 1.8, 1)),
  cheekPuff: limit(0.1, 0.8, 0.5),
  ...pair('noseSneer', limit(0.15, 0.7, 0.4)),
};

/** head turn limits and share copied, radians */
export const HEAD_LIMITS = { yaw: { gain: 0.7, max: 0.26 }, pitch: { gain: 0.6, max: 0.17 }, roll: { gain: 0.8, max: 0.19 } };
/** smoothing time constants, seconds; blinks are quick */
const TAU = 0.09, TAU_BLINK = 0.035, TAU_HEAD = 0.16, TAU_GATE = 0.12;
const PITCH_REST_S = 10;
/** a face not read for this long lets go (readings come a few times a second on a slow phone) */
export const STALE_S = 0.8;

/** what speech owns: while he talks only the corners of the mouth are still copied */
const YIELDS = /^(jaw|mouth(?!Smile|Frown|Dimple))/;

/** The same key on the other side of the face. */
export const otherSide = (k: string) => (k.endsWith('Left') ? `${k.slice(0, -4)}Right` : k.endsWith('Right') ? `${k.slice(0, -5)}Left` : k);

/**
 * A reading as his face should show it: a mirror (their left is his right). `flipX` is the camera setting: true for a
 * raw camera image; false when the image arrives already mirrored, which has done the swap.
 */
export function mirrorReading(r: FaceReading, flipX = true): MirrorFrame {
  const morphs: Record<string, number> = {};
  for (const [name, v] of Object.entries(r.blendshapes)) {
    const l = LIMITS[name];
    if (!l || !Number.isFinite(v)) continue;
    const w = Math.min(l.max, (Math.max(0, v - l.dz) / (1 - l.dz)) * l.gain);
    morphs[flipX ? otherSide(name) : name] = w;
  }
  const side = flipX ? -1 : 1;
  const head = (v: number, { gain, max }: { gain: number; max: number }) => (Number.isFinite(v) ? Math.max(-max, Math.min(max, v * gain)) : 0);
  return { morphs, yaw: head(side * r.yaw, HEAD_LIMITS.yaw), pitch: head(r.pitch, HEAD_LIMITS.pitch), roll: head(side * r.roll, HEAD_LIMITS.roll) };
}

export class Mirror {
  on = false;
  private target: MirrorFrame | null = null;
  private age = 0;
  private readonly current: MirrorFrame = { morphs: {}, yaw: 0, pitch: 0, roll: 0 };
  private mouth = 1;
  /** the chin as the camera sees it at ease (it sits above or below the eyes); follows slowly */
  private pitch0: number | null = null;

  feed(r: FaceReading, flipX = true) {
    if (!this.on) return;
    this.pitch0 ??= r.pitch;
    this.pitch0 += (r.pitch - this.pitch0) * (1 - Math.exp(-this.age / PITCH_REST_S));
    this.target = mirrorReading({ ...r, pitch: r.pitch - this.pitch0 }, flipX);
    this.age = 0;
  }

  /** `speaking`: lip-sync has the mouth. `reduced` (motion): the face is copied, the head stays put. */
  update(dt: number, speaking: boolean, reduced = false): MirrorFrame {
    this.age += dt;
    if (!this.on || this.age > STALE_S) this.target = null;
    if (!this.on || this.age > PITCH_REST_S) this.pitch0 = null;
    const t = this.target;
    const c = this.current;
    const ease = (from: number, to: number, tau: number) => from + (to - from) * (1 - Math.exp(-dt / tau));
    this.mouth = ease(this.mouth, speaking ? 0 : 1, TAU_GATE);
    for (const k of new Set([...Object.keys(c.morphs), ...Object.keys(t?.morphs ?? {})])) {
      const v = ease(c.morphs[k] ?? 0, t?.morphs[k] ?? 0, k.startsWith('eyeBlink') ? TAU_BLINK : TAU);
      if (v < 0.002 && !t?.morphs[k]) delete c.morphs[k];
      else c.morphs[k] = v;
    }
    c.yaw = ease(c.yaw, reduced ? 0 : (t?.yaw ?? 0), TAU_HEAD);
    c.pitch = ease(c.pitch, reduced ? 0 : (t?.pitch ?? 0), TAU_HEAD);
    c.roll = ease(c.roll, reduced ? 0 : (t?.roll ?? 0), TAU_HEAD);
    const morphs = Object.fromEntries(Object.entries(c.morphs).map(([k, v]) => [k, YIELDS.test(k) ? v * this.mouth : v]));
    return { morphs, yaw: c.yaw, pitch: c.pitch, roll: c.roll };
  }
}
