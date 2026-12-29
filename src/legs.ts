// The legs under him (docs/art/body-spec.md, section 17): the body skeleton's hips and legs (src/rig.ts), how he stands
// (weight from leg to leg, small steps and heel lifts, the feet planted otherwise), and the shadow under his shoes.
// Positions are world metres with the head at rest.
import { blobMaterial } from './blob-shadow';
import * as THREE from 'three';
import { noise } from './life';
import { bone, shortBone } from './rig';

/** a foot against where it stands at rest: moved (x to his left, z forward), turned (to his left), lifted, the heel raised */
export type Foot = { x: number; z: number; yaw: number; lift: number; heel: number;
  /** a foot in the air: toes down (radians), and which way its knee goes (`side` to his left, `up`, `ahead`) */ toe?: number; knee?: [number, number, number] };
/** the hips against where they are at rest, and the two feet (his left, his right) */
export type Shift = { x: number; y: number; z: number; roll: number; yaw: number; feet: [Foot, Foot]; /** how a clip holds the pelvis (src/motion.ts) */ pelvis?: THREE.Quaternion };
const foot = (): Foot => ({ x: 0, z: 0, yaw: 0, lift: 0, heel: 0 });
export const STILL: Shift = { x: 0, y: 0, z: 0, roll: 0, yaw: 0, feet: [foot(), foot()] };

/** how far his hips go to one side (metres), and how long he stays; quicker while he talks */
const REACH = 0.058, HOLD = [4, 9] as const, TAKES = 1.5, LIVELY = 0.65;
/** how far the pelvis tips up over the standing leg, and turns (radians) */
const ROLL = 0.095, YAW = 0.09;
/** how long a step takes, how high the foot comes, and between steps */
const STEP = 0.75, RISE = 0.045, PACE = [6, 14] as const;
/** where a foot may go from where it stands at rest: out from the middle, forward, and turned out */
const OUT = [-0.012, 0.085], AHEAD = [-0.06, 0.08], TURN = [-0.08, 0.3];

const ease = (k: number) => k * k * (3 - 2 * k);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Where his weight is and where his feet are: now on one leg, now on the other, now a step. */
export class Stance {
  private from = 0;
  private to = 0;
  private t = TAKES;
  private wait = 3;
  private pace = 5;
  private feet: [Foot, Foot] = [foot(), foot()];
  private step: { i: 0 | 1; from: Foot; to: Foot; t: number } | null = null;
  /** how far up on its toes the idle foot is */
  private tip = 0;
  private toes = false;
  private time = 0;
  constructor(private random: () => number = Math.random) {}

  private range(r: readonly number[]) {
    return r[0]! + (r[1]! - r[0]!) * this.random();
  }

  private shift(to: number) {
    this.from = this.at();
    this.to = to;
    this.t = 0;
    this.wait = this.range(HOLD);
    this.toes = this.random() < 0.45;
  }

  update(dt: number, still: boolean, lively = false): Shift {
    if (still) return STILL;
    const speed = lively ? 1 / LIVELY : 1;
    this.time += dt;
    this.wait -= dt * speed;
    this.pace -= dt * speed;
    if (this.wait <= 0 && !this.step) {
      // usually over to the other leg, sometimes back to both
      const side = this.to > 0 ? -1 : this.to < 0 ? 1 : this.random() < 0.5 ? -1 : 1;
      this.shift(this.to && this.random() < 0.2 ? 0 : side * (0.65 + 0.35 * this.random()));
    }
    this.t += dt;
    const w = this.at();
    // a step, with the foot he isn't standing on, once his weight is off it
    if (this.pace <= 0 && !this.step && this.t > TAKES && Math.abs(w) > 0.5) {
      const i = w > 0 ? 1 : 0, out = i ? -1 : 1, now = this.feet[i];
      const x = this.range(OUT);
      this.step = { i, t: 0, from: { ...now, heel: this.tip * clamp(Math.abs(w) * 2 - 0.6, 0, 1) }, to: { x: out * x, z: this.range(AHEAD), yaw: out * this.range(TURN), lift: 0, heel: 0 } };
      this.tip = 0;
      this.toes = false;
      this.pace = this.range(PACE);
    }
    const feet = [{ ...this.feet[0] }, { ...this.feet[1] }] as [Foot, Foot];
    if (this.step) {
      const { i, from, to } = this.step;
      this.step.t += dt;
      const k = Math.min(this.step.t / STEP, 1), over = ease(clamp((k - 0.15) / 0.75, 0, 1)), up = Math.sin(Math.PI * clamp((k - 0.1) / 0.85, 0, 1));
      feet[i] = {
        x: from.x + (to.x - from.x) * over, z: from.z + (to.z - from.z) * over, yaw: from.yaw + (to.yaw - from.yaw) * over,
        lift: RISE * up,
        // the heel leaves the floor first and is down again before the step ends
        heel: from.heel * (1 - over) + 0.32 * Math.sin(Math.PI * clamp(k / 0.85, 0, 1)),
      };
      if (k >= 1) {
        this.feet[i] = { ...to };
        feet[i] = { ...to };
        this.step = null;
      }
    } else {
      // the idle leg rests on the ball of its foot now and then
      const idle = w > 0 ? 1 : 0;
      const want = this.toes && Math.abs(this.to) > 0.5 ? 0.28 : 0;
      this.tip += (want - this.tip) * (1 - Math.exp(-4 * dt));
      feet[idle]!.heel = this.tip * clamp(Math.abs(w) * 2 - 0.6, 0, 1);
    }
    const x = (feet[0].x + feet[1].x) / 2, z = (feet[0].z + feet[1].z) / 2, wide = feet[0].x - feet[1].x;
    const sway = Math.sin(this.time * 0.9) * 0.004;
    // over the standing leg, a little lower (the knees give), lower still with the feet apart
    return {
      x: x + REACH * w + sway,
      y: -0.003 - 0.007 * Math.min(Math.abs(w), 1) - 0.07 * Math.max(wide, 0) - (lively ? 0.002 * (1 - Math.cos(this.time * 2.1)) : 0),
      z: z * 0.6,
      roll: ROLL * w,
      yaw: YAW * w,
      feet,
    };
  }

  /**
   * With his feet kept where a pose puts them (`planted`): the weight goes from one to the other by `size` of what it does
   * standing free, and no foot leaves the floor.
   */
  lean(dt: number, on: Shift, size: number, lively = false): Shift {
    this.step = null;
    this.pace = PACE[1];
    this.toes = false;
    const s = this.update(dt, false, lively), w = this.at() * size;
    const mid = (this.feet[0].x + this.feet[1].x) / 2;
    return { ...on, x: on.x + (s.x - mid) * size, y: on.y - 0.007 * Math.abs(w), roll: on.roll + ROLL * w, yaw: on.yaw + YAW * w };
  }

  private at() {
    return this.from + (this.to - this.from) * ease(Math.min(this.t / TAKES, 1));
  }
}

/** the ankle above the floor when no floor is set, and how far the ball of the foot is ahead of it (metres) */
const ANKLE = 0.085, BALL = 0.15;

/**
 * How the body sits over its feet (world metres, within its turn): leaning by `lean` about `about` (the neck), moved by
 * `move`, the floor under him `raise` above where he would stand (a seated man's comes up to him).
 */
export type Placed = { lean: THREE.Quaternion; about: THREE.Vector3; move: THREE.Vector3; raise: number };
const PLACED: Placed = { lean: new THREE.Quaternion(), about: new THREE.Vector3(), move: new THREE.Vector3(), raise: 0 };

/** feet put and kept where a pose says (src/pose.ts), the hips as at rest */
export function planted(feet: ReadonlyArray<{ out?: number; fwd?: number; turn?: number; lift?: number; heel?: number; toe?: number; knee?: [number, number, number] }>): Shift {
  const [l, r] = [0, 1].map((i) => {
    const f = feet[i] ?? {}, side = i ? -1 : 1;
    return { x: side * (f.out ?? 0), z: f.fwd ?? 0, yaw: (side * (f.turn ?? 0) * Math.PI) / 180, lift: f.lift ?? 0, heel: f.heel ?? 0, ...(f.toe !== undefined && { toe: (f.toe * Math.PI) / 180 }), ...(f.knee && { knee: [side * f.knee[0], f.knee[1], f.knee[2]] as [number, number, number] }) };
  }) as [Foot, Foot];
  return { x: 0, y: -0.004 - 0.05 * Math.max(l.x - r.x - 0.1, 0), z: 0, roll: 0, yaw: 0, feet: [l, r] };
}

/** a foot hanging in the air (a crossed leg's) bobs from the ankle, now more, now less; the others stay */
export function dangling(s: Shift, t: number): Shift {
  const much = 0.5 + 0.5 * noise(t * 0.4, 61);
  return { ...s, feet: s.feet.map((f) => (f.toe === undefined ? f : { ...f, toe: f.toe + 0.11 * much * noise(t * 1.9, 62), lift: f.lift + 0.006 * noise(t * 0.9, 63), x: f.x + 0.007 * noise(t * 0.6, 64) })) as [Foot, Foot] };
}

/** a pose's own place for the hips (metres, degrees) on top */
export function withHips(s: Shift, h?: { x?: number; y?: number; z?: number; roll?: number; turn?: number; pitch?: number }): Shift {
  if (!h) return s;
  const d = Math.PI / 180;
  return { ...s, x: s.x + (h.x ?? 0), y: s.y + (h.y ?? 0), z: s.z + (h.z ?? 0), roll: s.roll + (h.roll ?? 0) * d, yaw: s.yaw + (h.turn ?? 0) * d, ...(h.pitch && { pelvis: new THREE.Quaternion().setFromAxisAngle(SIDE, h.pitch * d) }) };
}

/** the bones this moves, hips first, by their short names */
const NAMES = ['hips', 'thighL', 'shinL', 'footL', 'toeL', 'thighR', 'shinR', 'footR', 'toeR'];

export class LegRig {
  /** the shadows under him, and what else hangs on these bones */
  readonly group = new THREE.Group();
  private readonly bones: THREE.Bone[];
  private readonly rest: THREE.Vector3[];
  private readonly local: Array<[THREE.Bone, THREE.Vector3]>;
  private readonly shadows: THREE.Mesh[] = [];
  private floor: number | null = null;

  /** `all`: the body's bones, at rest, their rotations identity; the hips' place is in the body's space */
  constructor(all: THREE.Bone[]) {
    const by = new Map(all.map((b) => [b.name, b]));
    this.bones = NAMES.map((n) => by.get(bone(n))!);
    this.group.name = 'leg-rig';
    this.group.matrixAutoUpdate = false;
    this.local = this.bones.map((b) => [b, b.position.clone()]);
    const rest: THREE.Vector3[] = [];
    this.bones.forEach((b, i) => rest.push(b.position.clone().add(i ? rest[NAMES.indexOf(shortBone(b.parent!.name))]! : new THREE.Vector3())));
    this.rest = rest;
  }

  /** the bones back as they were */
  reset() {
    for (const [b, at] of this.local) {
      b.position.copy(at);
      b.quaternion.identity();
    }
  }

  /** A soft shadow where the soles meet the floor at height `y`: darkest under each shoe, fainter round both. */
  shadow(y: number) {
    this.floor = y;
    for (const m of this.shadows.splice(0)) {
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    const blob = (x: number, z: number, wide: number, deep: number, dark: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(wide, deep).rotateX(-Math.PI / 2),
        blobMaterial(dark, 1.6),
      );
      m.name = 'contact-shadow';
      m.position.set(x, y, z);
      m.renderOrder = -1;
      this.group.add(m);
      this.shadows.push(m);
    };
    const [l, r] = [this.rest[3]!, this.rest[7]!];
    for (const a of [l, r]) blob(a.x, a.z + 0.07, 0.26, 0.46, 0.85);
    blob((l.x + r.x) / 2, l.z + 0.04, 1.1, 0.8, 0.45);
  }

  /**
   * Stands him as `s` says: the hips moved and tipped, each foot where it is put, the knees giving to suit. Returns how far the
   * hips really moved (lower than asked where a leg wouldn't reach), for what is carried on them.
   */
  pose(s: Shift, at: Placed = PLACED): THREE.Vector3 {
    const bones = this.bones;
    const hips = bones[0]!;
    hips.quaternion.setFromAxisAngle(UP, s.yaw).multiply(q.setFromAxisAngle(FWD, s.roll));
    if (s.pelvis) hips.quaternion.multiply(s.pelvis);
    hips.position.copy(this.rest[0]!).add(tmp.set(s.x, s.y, s.z));
    const feet = [1, 5].map((first, i) => {
      const f = s.feet[i]!, a0 = this.rest[first + 2]!;
      const turn = new THREE.Quaternion().setFromAxisAngle(UP, f.yaw);
      const tip = new THREE.Quaternion().setFromAxisAngle(SIDE, f.heel);
      // a raised heel turns about the ball of the foot, which stays where it was
      const ball = new THREE.Vector3(0, -(this.floor === null ? ANKLE : a0.y - this.floor), BALL);
      const free = f.toe !== undefined;
      if (free) tip.setFromAxisAngle(SIDE, f.toe!);
      const ankle = (free ? ball.set(0, 0, 0) : ball.clone().negate().applyQuaternion(tip).add(ball)).applyQuaternion(turn).add(a0).add(tmp.set(f.x, f.lift + at.raise, f.z));
      // the trunk leans over the feet: they are put where they are on the floor, then taken into the body's space
      ankle.sub(at.about).sub(at.move).applyQuaternion(back.copy(at.lean).invert()).add(at.about);
      return { ankle, turn: back.clone().multiply(turn).multiply(tip) };
    });
    // never a leg stretched past itself: the hips come down to it
    [1, 5].forEach((first, i) => {
      const [h0, k0, a0] = [this.rest[first]!, this.rest[first + 1]!, this.rest[first + 2]!];
      const long = (k0.distanceTo(h0) + a0.distanceTo(k0)) * 0.9995;
      const off = h0.clone().sub(this.rest[0]!).applyQuaternion(hips.quaternion);
      const hip = off.clone().add(hips.position), ankle = feet[i]!.ankle;
      const flat = (hip.x - ankle.x) ** 2 + (hip.z - ankle.z) ** 2;
      const high = ankle.y + Math.sqrt(Math.max(long * long - flat, 0));
      if (hip.y > high) hips.position.y -= hip.y - high;
    });
    [1, 5].forEach((first, i) => {
      const [h0, k0, a0] = [this.rest[first]!, this.rest[first + 1]!, this.rest[first + 2]!];
      const { ankle, turn } = feet[i]!;
      const hip = h0.clone().sub(this.rest[0]!).applyQuaternion(hips.quaternion).add(hips.position);
      const knee = solveKnee(hip, ankle, h0, k0, a0, s.feet[i]!.yaw, s.feet[i]!.knee);
      const thigh = new THREE.Quaternion().setFromUnitVectors(k0.clone().sub(h0).normalize(), knee.clone().sub(hip).normalize());
      const shin = new THREE.Quaternion().setFromUnitVectors(a0.clone().sub(k0).normalize(), ankle.clone().sub(knee).normalize());
      bones[first]!.quaternion.copy(hips.quaternion).invert().multiply(thigh);
      bones[first + 1]!.quaternion.copy(thigh).invert().multiply(shin);
      bones[first + 2]!.quaternion.copy(shin).invert().multiply(turn);
      // the toes stay flat on the floor under a raised heel
      if (s.feet[i]!.toe !== undefined) bones[first + 3]!.quaternion.identity();
      else bones[first + 3]!.quaternion.copy(turn).invert().multiply(q.copy(at.lean).invert()).multiply(tmpQ.setFromAxisAngle(UP, s.feet[i]!.yaw));
    });
    // the shadows go with the feet, fainter under a foot in the air, and stay flat on the floor however the body leans
    const inv = back.copy(at.lean).invert();
    this.shadows.forEach((m, i) => {
      const f = s.feet[i];
      const a0 = this.rest[i === 1 ? 7 : 3]!;
      if (f) {
        m.position.set(a0.x + f.x, this.floor ?? 0, a0.z + 0.07 + f.z);
        m.quaternion.copy(inv).multiply(tmpQ.setFromAxisAngle(UP, f.yaw));
        (m.material as THREE.ShaderMaterial).uniforms.dark!.value = 0.85 * Math.max(1 - 8 * f.lift, 0);
      } else {
        m.position.set((this.rest[3]!.x + this.rest[7]!.x + s.feet[0].x + s.feet[1].x) / 2, this.floor ?? 0, this.rest[3]!.z + 0.04 + (s.feet[0].z + s.feet[1].z) / 2);
        m.quaternion.copy(inv);
      }
      m.position.sub(at.about).sub(at.move).applyQuaternion(inv).add(at.about);
    });
    return hips.position.clone().sub(this.rest[0]!);
  }
}

const back = new THREE.Quaternion(), tmpQ = new THREE.Quaternion();
const tmp = new THREE.Vector3(), q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0), FWD = new THREE.Vector3(0, 0, 1);

/**
 * The knee between `hip` and `ankle`, with the lengths of the bones at rest (`h0`, `k0`, `a0`). It bends forwards, the way
 * the foot points (`yaw`), never in towards the other one, unless told which `way`.
 */
export function solveKnee(hip: THREE.Vector3, ankle: THREE.Vector3, h0: THREE.Vector3, k0: THREE.Vector3, a0 = ankle, yaw = 0, way?: [number, number, number]): THREE.Vector3 {
  const upper = k0.distanceTo(h0), lower = a0.distanceTo(k0);
  const to = ankle.clone().sub(hip), d = Math.min(to.length(), upper + lower - 1e-6);
  to.normalize();
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  // where the knee stands out of the straight leg at rest, mostly forwards
  const line = a0.clone().sub(h0).normalize(), out = k0.clone().sub(h0);
  out.addScaledVector(line, -out.dot(line));
  out.z += 0.1;
  out.applyAxisAngle(UP, yaw);
  if (way) out.set(...way);
  out.addScaledVector(to, -out.dot(to)).normalize();
  return hip.clone().addScaledVector(to, along).addScaledVector(out, Math.sqrt(Math.max(upper * upper - along * along, 0)));
}
