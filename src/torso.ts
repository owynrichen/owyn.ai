// The trunk over the hips (docs/art/body-spec.md, section 19): the three bones of the spine share the bend between the pelvis and
// the chest, and the chest breathes, settles, counters the hips' tilt, follows the head and goes with the arms. What the numbers
// lean on: the CC0 clips of docs/art/body-rig-comparison.md. `TrunkLife` is pure (randomness injected); angles in radians,
// pitch forward, yaw to his left, roll raising his left side.
import * as THREE from 'three';
import type { ArmsPose, HandPose } from './arms';
import type { Shift } from './legs';
import { noise } from './life';
import { bone } from './rig';

const DEG = Math.PI / 180;

/** how the chest is held against the floor, and each shoulder (his left, his right): raised, and brought forward */
export type TrunkPose = { pitch: number; yaw: number; roll: number; lift: [number, number]; fwd: [number, number] };
export const STRAIGHT: TrunkPose = { pitch: 0, yaw: 0, roll: 0, lift: [0, 0], fwd: [0, 0] };

/** how a clip has the trunk: attitudes of the pelvis and the spine's bones (src/motion.ts) */
type Held = { pelvis: THREE.Quaternion; spine: THREE.Quaternion[] };

/** how much of the way from the hips' attitude to the chest's each bone of the spine has gone: the hem's stays with the hips */
export const SHARES = [0.2, 0.65, 1] as const;
const SPINE = ['root', 'spine', 'chest'] as const;

export class TorsoRig {
  private readonly hips: THREE.Bone;
  private readonly hipsAt = new THREE.Vector3();
  private readonly joints: THREE.Vector3[];
  private readonly spine: THREE.Bone[];
  private readonly at = new THREE.Quaternion();
  private readonly up = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  /** `all`: the body's bones, their rotations identity at rest */
  constructor(all: THREE.Bone[]) {
    const by = new Map(all.map((b) => [b.name, b]));
    this.hips = by.get(bone('hips'))!;
    this.spine = SPINE.map((n) => by.get(bone(n))!);
    this.hipsAt.copy(this.hips.position);
    let up = this.hipsAt;
    this.joints = this.spine.map((b) => (up = up.clone().add(b.position)));
  }

  static fits(all: THREE.Bone[]) {
    const names = new Set(all.map((b) => b.name));
    return ['hips', ...SPINE].every((n) => names.has(bone(n)));
  }

  /** each bone's attitude: from the hips' own (without the clip's) to the chest's, over how the clip has it (src/motion.ts) */
  private attitudes(p: TrunkPose, hips: THREE.Quaternion, clip?: Held) {
    const chest = this.at.setFromEuler(this.e.set(p.pitch, p.yaw, p.roll, 'YXZ'));
    return SHARES.map((k, i) => {
      const now = new THREE.Quaternion().slerpQuaternions(hips, chest, k);
      return clip ? now.multiply(clip.spine[i]!) : now;
    });
  }

  /** after the hips are set (src/legs.ts); `own`: the part of their attitude that isn't the clip's */
  pose(p: TrunkPose, clip?: Held, own?: THREE.Quaternion) {
    this.up.copy(this.hips.quaternion);
    this.attitudes(p, own ?? this.hips.quaternion, clip).forEach((now, i) => {
      this.spine[i]!.quaternion.copy(this.up).invert().multiply(now);
      this.up.copy(now);
    });
  }

  /** The hips themselves, where there are no legs to stand them on (the close-up). */
  setHips(moved: THREE.Vector3, turn: THREE.Quaternion) {
    this.hips.position.copy(this.hipsAt).add(moved);
    this.hips.quaternion.copy(turn);
  }

  /** How far the hips have to move for `point` (the neck, in the body's space at rest) to stay where it is with the trunk held so. */
  under(point: THREE.Vector3, p: TrunkPose, hips: THREE.Quaternion, clip?: Held): THREE.Vector3 {
    const all = [clip ? hips.clone().multiply(clip.pelvis) : hips, ...this.attitudes(p, hips, clip)];
    const at = [this.hipsAt, ...this.joints, point], out = point.clone().sub(this.hipsAt);
    all.forEach((q, i) => out.sub(at[i + 1]!.clone().sub(at[i]!).applyQuaternion(q)));
    return out;
  }
}

/** breaths a second, the share of one that is breathing in, and what a breath does: the chest comes up and back, the shoulders rise */
const BREATH = { rate: 0.23, waiting: 0.17, in: 0.4, pitch: -1.3 * DEG, lift: 2.4 * DEG, fwd: -1 * DEG };
/** he settles into another way of standing this often (s), by up to so much */
const SETTLE = [6, 14] as const;
const WAYS = { pitch: [-2.5 * DEG, 4.5 * DEG], yaw: 8 * DEG, roll: 2.6 * DEG, lift: 2 * DEG, fwd: 3 * DEG };
/** never quite still in between */
const DRIFT = { pitch: 0.7 * DEG, yaw: 1.4 * DEG, roll: 0.8 * DEG };
/** the chest against the hips: it tips and turns the other way, as people standing on one leg do */
const COUNTER = { roll: -0.65, yaw: -0.8 };
/** the chest's part of where the head turns (measured on his videos, 0.20-0.28: docs/art/body-spec.md, section 2) */
const FOLLOW = 0.25;
/**
 * The trunk goes with the arms: a hand reaching forward takes its shoulder and that side of the chest along, a raised one lifts
 * them, both out wide open the chest and draw the shoulders back, both in front round it. On top of the collarbone's own part in
 * the arm's lift (`girdle`, src/arms.ts).
 */
const REACH = { yaw: 10 * DEG, roll: 3.2 * DEG, open: -5 * DEG, lean: 2.5 * DEG, lift: 6 * DEG, fwd: 10 * DEG, back: 8 * DEG };
/** a stressed syllable goes through him: the chest dips into it and the shoulders with it */
const STRESS = { pitch: 1.5 * DEG, lift: 1.6 * DEG };
/** how much of the chest's tip the head goes along with: the rest it keeps level */
export const HEAD_TIPS = 0.35;
/** the furthest the chest goes from where the head looks, with the pose's own turn: the neck is tested to 25 degrees */
const NECK = 25 * DEG;

/** 0 at rest to 1 with the lungs full, by where in the breath he is (0..1) */
export function breath(phase: number, inhale = BREATH.in) {
  const x = phase < inhale ? phase / inhale : 1 - (phase - inhale) / (1 - inhale);
  return x * x * (3 - 2 * x);
}

/** what a hand is doing, each 0..1: up, reaching forward, out to its side; one resting on the set is doing nothing */
function atWork(h: HandPose | undefined) {
  if (!h) return { up: 0, fwd: 0, out: 0 };
  const free = 1 - (h.stays?.[0] ?? 0), up = free * THREE.MathUtils.smoothstep(h.at[1], -600, -330);
  return { up, fwd: up * THREE.MathUtils.smoothstep(h.at[2], 70, 300), out: up * THREE.MathUtils.smoothstep(h.at[0], 150, 320) };
}

export type TrunkInput = {
  hips: Shift;
  /** degrees the pose bends the chest against the hips */
  base?: { turn?: number; pitch?: number; roll?: number };
  /** radians the whole body is turned already (the pose's own turn) */
  turned?: number;
  /** radians the clip turns the chest besides */
  clip?: number;
  /** where the head looks, radians, to his left */
  head?: number;
  hands?: ArmsPose;
  /** how much of all this, 1 as usual */
  size?: number;
  speaking?: boolean;
  waiting?: boolean;
  /** the pose alone, nothing moving */
  still?: boolean;
};

const N = 7;

export class TrunkLife {
  private time = 0;
  private phase = 0;
  private wait = 4;
  private way = new Array<number>(N).fill(0);
  private pos: number[] | null = null;
  private vel = new Array<number>(N).fill(0);
  constructor(private random: () => number = Math.random) {}

  private settle() {
    const r = () => this.random() * 2 - 1;
    const [lo, hi] = WAYS.pitch;
    // mostly to the other side from where he was
    const side = this.way[1]! > 0 ? -1 : 1;
    this.way = [lo! + (hi! - lo!) * this.random(), side * (0.35 + 0.65 * this.random()) * WAYS.yaw, r() * WAYS.roll, r() * WAYS.lift, r() * WAYS.lift, r() * WAYS.fwd, r() * WAYS.fwd];
    this.wait = SETTLE[0] + (SETTLE[1] - SETTLE[0]) * this.random();
  }

  update(dt: number, i: TrunkInput): TrunkPose {
    const base = [i.base?.pitch ?? 0, i.base?.turn ?? 0, i.base?.roll ?? 0].map((v) => v * DEG) as [number, number, number];
    if (i.still) {
      this.pos = null;
      return { ...STRAIGHT, pitch: base[0], yaw: base[1], roll: base[2] };
    }
    const size = i.size ?? 1;
    this.time += dt;
    this.phase = (this.phase + dt * (i.waiting ? BREATH.waiting : BREATH.rate)) % 1;
    if ((this.wait -= dt * (i.speaking ? 1.5 : 1)) <= 0) this.settle();
    const t = this.time, l = atWork(i.hands?.left), r = atWork(i.hands?.right), wide = Math.min(l.out, r.out);
    const goal = [
      this.way[0]! + DRIFT.pitch * noise(t * 0.5, 21) + REACH.open * wide + REACH.lean * Math.min(l.fwd, r.fwd) * (1 - wide),
      this.way[1]! + DRIFT.yaw * noise(t * 0.4, 22) + COUNTER.yaw * i.hips.yaw + FOLLOW * (i.head ?? 0) + REACH.yaw * (r.fwd - l.fwd + 0.4 * (l.out - r.out)),
      this.way[2]! + DRIFT.roll * noise(t * 0.45, 23) + COUNTER.roll * i.hips.roll + REACH.roll * (l.up - r.up),
      this.way[3]! + REACH.lift * l.up, this.way[4]! + REACH.lift * r.up,
      this.way[5]! + REACH.fwd * l.fwd - REACH.back * l.out, this.way[6]! + REACH.fwd * r.fwd - REACH.back * r.out,
    ];
    if (!this.pos) [this.pos, this.vel] = [[...goal], goal.map(() => 0)];
    // critically damped, slower than the hips and the head: they lead and the chest comes after
    goal.forEach((g, k) => {
      // (the shoulders sooner than the chest: they start the arm's way)
      const w = (i.speaking ? 5 : 3.2) * (k > 2 ? 1.7 : 1), e = Math.exp(-w * dt);
      const off = this.pos![k]! - g, v = (this.vel[k]! + w * off) * dt;
      this.vel[k] = (this.vel[k]! - w * v) * e;
      this.pos![k] = g + (off + v) * e;
    });
    const [pitch, yaw, roll, ll, lr, fl, fr] = this.pos as [number, number, number, number, number, number, number];
    const full = breath(this.phase);
    const turned = (i.turned ?? 0) + (i.clip ?? 0), stress = i.hands?.accent ?? 0;
    return {
      pitch: base[0] + size * pitch + BREATH.pitch * full + size * STRESS.pitch * stress,
      yaw: THREE.MathUtils.clamp(base[1] + size * yaw, -NECK - turned, NECK - turned),
      roll: base[2] + size * roll,
      lift: [size * (ll + STRESS.lift * stress) + BREATH.lift * full, size * (lr + STRESS.lift * stress) + BREATH.lift * full],
      fwd: [size * fl + BREATH.fwd * full, size * fr + BREATH.fwd * full],
    };
  }
}
