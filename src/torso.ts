// The trunk over the hips (docs/art/body-spec.md, section 19): the three bones of the spine share the bend between the pelvis and
// the chest, and the chest breathes, settles, counters the hips' tilt, follows the head and goes with the arms. What the numbers
// lean on: the CC0 clips of docs/art/body-rig-comparison.md. `TrunkLife` is pure (randomness injected); angles in radians,
// pitch forward, yaw to his left, roll raising his left side.
import * as THREE from 'three';
import type { ArmsPose } from './arms';
import type { Shift } from './legs';
import { noise } from './life';
import { bone } from './rig';

const DEG = Math.PI / 180;

/** how the chest is held against the floor, and each shoulder (his left, his right): raised, and brought forward */
export type TrunkPose = { pitch: number; yaw: number; roll: number; lift: [number, number]; fwd: [number, number] };
export const STRAIGHT: TrunkPose = { pitch: 0, yaw: 0, roll: 0, lift: [0, 0], fwd: [0, 0] };

/** how much of the way from the hips' attitude to the chest's each bone of the spine has gone: the hem's stays with the hips */
export const SHARES = [0.2, 0.65, 1] as const;
const SPINE = ['root', 'spine', 'chest'] as const;

export class TorsoRig {
  private readonly hips: THREE.Bone;
  private readonly spine: THREE.Bone[];
  private readonly at = new THREE.Quaternion();
  private readonly up = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  /** `all`: the body's bones, their rotations identity at rest */
  constructor(all: THREE.Bone[]) {
    const by = new Map(all.map((b) => [b.name, b]));
    this.hips = by.get(bone('hips'))!;
    this.spine = SPINE.map((n) => by.get(bone(n))!);
  }

  static fits(all: THREE.Bone[]) {
    const names = new Set(all.map((b) => b.name));
    return ['hips', ...SPINE].every((n) => names.has(bone(n)));
  }

  /** after the hips are set (src/legs.ts) */
  pose(p: TrunkPose) {
    const chest = this.at.setFromEuler(this.e.set(p.pitch, p.yaw, p.roll, 'YXZ'));
    this.up.copy(this.hips.quaternion);
    this.spine.forEach((b, i) => {
      const now = new THREE.Quaternion().slerpQuaternions(this.hips.quaternion, chest, SHARES[i]!);
      b.quaternion.copy(this.up).invert().multiply(now);
      this.up.copy(now);
    });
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
/** an arm raised to gesture brings its shoulder forward and up; both together open the chest */
const REACH = { yaw: 6 * DEG, roll: 1.8 * DEG, open: -2.5 * DEG };
/** how much of the chest's tip the head goes along with: the rest it keeps level */
export const HEAD_TIPS = 0.35;
/** the furthest the chest goes from where the head looks, with the pose's own turn: the neck is tested to 25 degrees */
const NECK = 25 * DEG;

/** 0 at rest to 1 with the lungs full, by where in the breath he is (0..1) */
export function breath(phase: number, inhale = BREATH.in) {
  const x = phase < inhale ? phase / inhale : 1 - (phase - inhale) / (1 - inhale);
  return x * x * (3 - 2 * x);
}

/** how much a hand is up and at work: 0 resting low, 1 at the chest */
const atWork = (y: number) => THREE.MathUtils.smoothstep(y, -530, -400);

export type TrunkInput = {
  hips: Shift;
  /** degrees the pose bends the chest against the hips */
  base?: { turn?: number; pitch?: number; roll?: number };
  /** radians the whole body is turned already (the pose's own turn) */
  turned?: number;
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
    const t = this.time, [l, r] = i.hands ? [atWork(i.hands.left.at[1]), atWork(i.hands.right.at[1])] : [0, 0];
    const goal = [
      this.way[0]! + DRIFT.pitch * noise(t * 0.5, 21) + REACH.open * Math.min(l, r),
      this.way[1]! + DRIFT.yaw * noise(t * 0.4, 22) + COUNTER.yaw * i.hips.yaw + FOLLOW * (i.head ?? 0) + REACH.yaw * (r - l),
      this.way[2]! + DRIFT.roll * noise(t * 0.45, 23) + COUNTER.roll * i.hips.roll + REACH.roll * (l - r),
      ...this.way.slice(3),
    ];
    if (!this.pos) [this.pos, this.vel] = [[...goal], goal.map(() => 0)];
    // critically damped, slower than the hips and the head: they lead and the chest comes after
    const w = i.speaking ? 5 : 3.2, e = Math.exp(-w * dt);
    goal.forEach((g, k) => {
      const off = this.pos![k]! - g, v = (this.vel[k]! + w * off) * dt;
      this.vel[k] = (this.vel[k]! - w * v) * e;
      this.pos![k] = g + (off + v) * e;
    });
    const [pitch, yaw, roll, ll, lr, fl, fr] = this.pos as [number, number, number, number, number, number, number];
    const full = breath(this.phase);
    const turned = i.turned ?? 0;
    return {
      pitch: base[0] + size * pitch + BREATH.pitch * full,
      yaw: THREE.MathUtils.clamp(base[1] + size * yaw, -NECK - turned, NECK - turned),
      roll: base[2] + size * roll,
      lift: [size * ll + BREATH.lift * full, size * lr + BREATH.lift * full],
      fwd: [size * fl + BREATH.fwd * full, size * fr + BREATH.fwd * full],
    };
  }
}
