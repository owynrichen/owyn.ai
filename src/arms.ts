// The arms and hands of the body (docs/architecture/client.md, "Arms, hands and gestures"): two-bone IK for the arms, curls for
// the fingers, and keeping them out of the trunk and each other. Positions are face mm (origin between the eyes, eyes 60 mm
// apart, +y up, +z to the viewer, +x his left), in the body's rest space. What the hands are to do comes from src/gesture.ts.
import * as THREE from 'three';
import { bone } from './rig';

export type V = [number, number, number];
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;

/** Curl (radians) of each finger's three joints, thumb first, and how far the fingers fan out. */
export type Shape = { curl: number[][]; spread: number };
const shape = (thumb: number[], index: number[], middle = index, ring = middle, pinky = ring, spread = 0): Shape => ({ curl: [thumb, index, middle, ring, pinky], spread });
const FIST = [1.25, 1.5, 1.0], OUT = [0.03, 0.05, 0.03], FLAT = [-0.1, -0.1, -0.06];
export const SHAPES = {
  relaxed: shape([0.05, 0.08, 0.08], [0.08, 0.18, 0.1], [0.14, 0.24, 0.14], [0.2, 0.3, 0.18], [0.26, 0.34, 0.2]),
  // (the modelled hand is a little curled already: an open one is bent back past it)
  open: shape([-0.08, -0.05, -0.03], FLAT, FLAT, FLAT, FLAT, 0.08),
  offer: shape([-0.04, -0.02, 0], [-0.06, -0.04, 0], [-0.02, 0.02, 0.02], [0.02, 0.08, 0.05], [0.06, 0.12, 0.08], 0.05),
  pinch: shape([0.3, 0.35, 0.35], [0.45, 0.6, 0.4], [0.35, 0.5, 0.35], [0.5, 0.65, 0.4], [0.6, 0.75, 0.45]),
  point: shape([0.45, 0.5, 0.5], OUT, FIST, FIST, FIST),
  one: shape([0.55, 0.6, 0.6], OUT, FIST, FIST, FIST),
  two: shape([0.55, 0.6, 0.6], OUT, OUT, FIST, FIST, 0.08),
  three: shape([0.55, 0.6, 0.6], OUT, OUT, OUT, FIST, 0.07),
  four: shape([0.55, 0.6, 0.6], OUT, OUT, OUT, OUT, 0.06),
  clasp: shape([0.2, 0.3, 0.35], [0.55, 0.8, 0.5], [0.7, 0.9, 0.55], [0.75, 0.95, 0.6], [0.8, 1.0, 0.6]),
  // laid over the end of something, the fingers hanging down its front
  drape: shape([-0.02, 0.14, 0.12], [0.55, 0.66, 0.12], [0.48, 0.6, 0.12], [0.4, 0.55, 0.12], [0.36, 0.54, 0.12], -0.07),
  // laid down on something soft or round (his own thigh), the fingers following it
  lay: shape([-0.05, 0.3, 0.15], [-0.05, 0.42, 0.18], [-0.05, 0.48, 0.19], [-0.05, 0.5, 0.2], [-0.04, 0.52, 0.2], -0.05),
  // the heel of the hand on an edge, the fingers let down over it; and only their tips on something, lightly
  edge: shape([0.24, -0.25, 0.12], [0.02, 0.48, 0.05], [0.17, 0.66, 0.1], [0.36, 0.83, 0.2], [0.54, 1, 0.3], -0.06),
  touch: shape([-0.04, 0.32, 0.15], [0.18, 0.28, 0.1], [0.35, 0.45, 0.22], [0.52, 0.62, 0.34], [0.69, 0.79, 0.46], -0.06),
} satisfies Record<string, Shape>;
export type ShapeName = keyof typeof SHAPES;

/**
 * What one hand is to do, said for his left hand (x outward, to his left); the right hand mirrors it.
 * `at`: the wrist. `point`: from the wrist to the knuckles. `palm`: the way the palm faces.
 */
export type HandPose = { at: V; point: V; palm: V; curl: number[][]; spread: number; /** how far the elbow is held out from his side */ flare?: number;
  /** or which way it points from the line between shoulder and wrist */ pole?: V; /** or where it rests, as far as `leant` (0..1) */ elbow?: V; leant?: number;
  /** how much the hand stays with the set (a chair, a table) and with his hips (a pocket) rather than with his chest, 0..1 */ stays?: [number, number]; /** how much the elbow goes its own way though the hand stays with the set, 0..1 */ follow?: number };
export type ArmsPose = { left: HandPose; right: HandPose; /** shoulders lifted, 0..1 */ shrug: number;
  /** his left and right shoulder raised and brought forward besides, radians (src/torso.ts) */ lift?: [number, number]; fwd?: [number, number];
  /** how a clip holds each collarbone (src/motion.ts) */ clavicles?: [THREE.Quaternion, THREE.Quaternion]; /** 0..1 on a stressed syllable */ accent?: number };

const v3 = (a: V, side: number) => new THREE.Vector3(a[0] * side, a[1], a[2]);

/** an orientation from a main direction and a second one square to it (as far as they are) */
function frame(out: THREE.Quaternion, main: THREE.Vector3, other: THREE.Vector3) {
  const x = main.clone().normalize();
  const z = x.clone().cross(other);
  if (z.lengthSq() < 1e-10) z.copy(x).cross(new THREE.Vector3(0, 0, 1));
  z.normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z));
}
/** the turn that takes the pair (a0, b0) to (a, b) */
const turn = (a0: THREE.Vector3, b0: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) =>
  frame(new THREE.Quaternion(), a, b).multiply(frame(new THREE.Quaternion(), a0, b0).invert());

/** the part of `q` that turns about `axis` */
export function twistOf(q: THREE.Quaternion, axis: THREE.Vector3): THREE.Quaternion {
  const d = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  const t = new THREE.Quaternion(axis.x * d, axis.y * d, axis.z * d, q.w);
  return t.lengthSq() < 1e-12 ? t.identity() : t.normalize();
}

/** The trunk as seen from the front: how far forward it reaches at each place, with the clothes' room on it. */
export class Trunk {
  private z = new Map<number, number>();
  /** the furthest back it goes: where it falls away to, at its sides */
  private back = Infinity;
  private static key = (x: number, y: number) => (Math.round(x / 20) + 500) * 1000 + Math.round(y / 20) + 500;
  constructor(points: Iterable<V>, readonly clothes = 30) {
    for (const [x, y, z] of points) {
      if (Math.abs(x) > 185) continue; // past this it is the sleeves
      const k = Trunk.key(x, y);
      this.z.set(k, Math.max(this.z.get(k) ?? -1e9, z));
      this.back = Math.min(this.back, z);
    }
  }
  /** the furthest forward round one place of the grid */
  private node(i: number, j: number): number {
    let best = -Infinity;
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) best = Math.max(best, this.z.get((i + dx + 500) * 1000 + j + dy + 500) ?? -Infinity);
    return best;
  }

  /** the front of him at (x, y), without steps as (x, y) moves: what is kept off it must not jump. -Infinity beside him */
  front(x: number, y: number): number {
    const i = Math.floor(x / 20), j = Math.floor(y / 20), u = x / 20 - i, v = y / 20 - j;
    const at = [this.node(i, j), this.node(i + 1, j), this.node(i, j + 1), this.node(i + 1, j + 1)];
    if (at.every((z) => z === -Infinity)) return -Infinity;
    const [a, b, c, d] = at.map((z) => Math.max(z, this.back)) as [number, number, number, number];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v + this.clothes;
  }
}

/** how far a hand's flesh is from its wrist-to-finger line, mm */
const THICK = 20;
/** the least distance between the two wrists, mm */
const APART = 75;
/** the most the hand bends against the forearm, radians, and how much of a smaller bend asked for is taken */
const BEND = 0.6, EASE = 0.65;
/** a hand put down on something bends as far as that takes */
const PRESSED = 1.25;
/** how quickly what keeps an arm off him gives way to a new need for it, s (twice over: it starts and stops softly) */
const GIVES = 0.07;
type Eased = [number, number];
/** a value on its way to `to`: where it is `dt` later, from where it was (`was`; none yet: there at once) */
const eased = (was: Eased | undefined, to: number, dt: number | undefined): Eased => {
  if (!was || dt === undefined) return [to, to];
  const k = 1 - Math.exp(-dt / GIVES), first = was[0] + (to - was[0]) * k;
  return [first, was[1] + (first - was[1]) * k];
};
/**
 * How far an arm `long` reaches for something `far` away: near its full length it straightens ever more slowly, because an
 * elbow that is almost straight swings wide for a millimetre of the hand's.
 */
export function stretched(far: number, long: number) {
  const soft = 0.05 * long, from = 0.995 * long - soft;
  return far < from ? far : from + soft * (1 - Math.exp((from - far) / soft));
}
/** how finely an elbow's way out of his side is looked for */
const OUT_STEP = 0.25;
/** how far out an elbow is held when the pose doesn't say */
const FLARE = 0.7;
export const poleOf = (flare = FLARE): V => [flare, -0.7, -0.55];
/**
 * The shoulder girdle goes up with a raised arm (scapulohumeral rhythm, about one part in three of what the arm does past 30
 * degrees), and forward with a reaching one; a shrug lifts it too. Radians.
 */
const FREE = (30 * Math.PI) / 180, SHARE = 1 / 3, SHRUG = 0.12, LIFT = 0.32, REACH = 0.12;
export function girdle(side: number, arm: THREE.Vector3, shrug: number, out = new THREE.Quaternion(), more = 0, fwd = 0) {
  const d = arm.clone().normalize();
  const up = Math.acos(THREE.MathUtils.clamp(-d.y, -1, 1)), lift = Math.min(SHRUG * shrug + SHARE * Math.max(up - FREE, 0), LIFT) + more;
  const reach = REACH * Math.max(d.z, 0) + fwd;
  return out.setFromAxisAngle(Z, side * lift).multiply(new THREE.Quaternion().setFromAxisAngle(Y, -side * reach));
}
const DOWN = new THREE.Vector3(0, -1, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

/** `p` brought forward until a hand from there toward `point` is in front of him. */
export function clear(trunk: Trunk, p: THREE.Vector3, point: THREE.Vector3): THREE.Vector3 {
  const d = point.clone().normalize();
  for (const along of [0, 55, 100, 145]) {
    const q = p.clone().addScaledVector(d, along);
    const need = trunk.front(q.x, q.y) + THICK - q.z;
    if (need > 0) p.z += need;
  }
  return p;
}

/**
 * The pose in the chest's space: a hand that rests on the set stays there while the trunk moves over it, one in a pocket goes with
 * the hips. `chest`, `hips`: what each has done since rest, face mm, in the space of the set.
 */
export function anchored(pose: ArmsPose, chest: THREE.Matrix4, hips: THREE.Matrix4): ArmsPose {
  const back = chest.clone().invert(), withHips = back.clone().multiply(hips);
  const one = (h: HandPose, side: number): HandPose => {
    const [set, hip] = h.stays ?? [0, 0];
    if (set + hip < 1e-3) return h;
    const place = (v: V, direction: boolean): V => {
      const p = v3(v, side), q = p.clone().multiplyScalar(1 - set - hip);
      for (const [k, m] of [[set, back], [hip, withHips]] as const) if (k) q.addScaledVector(direction ? p.clone().transformDirection(m).multiplyScalar(p.length()) : p.clone().applyMatrix4(m), k);
      return [q.x * side, q.y, q.z];
    };
    const own = (v: V) => place(v, true).map((x, k) => x + (v[k]! - x) * (h.follow ?? 0)) as V;
    return { ...h, at: place(h.at, false), point: place(h.point, true), palm: place(h.palm, true), ...(h.pole && { pole: own(h.pole) }), ...(h.elbow && { elbow: place(h.elbow, false) }) };
  };
  return { ...pose, left: one(pose.left, 1), right: one(pose.right, -1) };
}

type Arm = {
  side: number;
  clavicle: THREE.Bone; upper: THREE.Bone; /** turns half as far as the upper arm, for the shoulder's flesh */ help: THREE.Bone | undefined; fore: THREE.Bone; twist: THREE.Bone; hand: THREE.Bone;
  fingers: THREE.Bone[][];
  /** at rest, mm */
  root: THREE.Vector3; shoulder: THREE.Vector3; elbow: THREE.Vector3; wrist: THREE.Vector3;
  /** at rest: the bend of the elbow, the hand's direction and its palm, and each finger's hinge and the palm's axis */
  bend: THREE.Vector3; point: THREE.Vector3; palm: THREE.Vector3; hinge: THREE.Vector3[];
  /** moving: how far the hand is brought forward off him, and the elbow held out of his side */
  push?: Eased; out?: Eased;
};

export class ArmRig {
  private constructor(private arms: Arm[], readonly trunk: Trunk) {}

  /**
   * `bones` as Mixamo names them (src/rig.ts), at rest; `mm`: a world position in face mm; `trunkPoints`: the shirt's points in
   * face mm. Null when the body has no hands.
   */
  static of(bones: THREE.Bone[], mm: (world: THREE.Vector3) => THREE.Vector3, trunkPoints: Iterable<V>): ArmRig | null {
    const by = new Map(bones.map((b) => [b.name, b]));
    const at = (b: THREE.Bone) => mm(b.getWorldPosition(new THREE.Vector3()));
    const arms: Arm[] = [];
    for (const [s, side] of [['L', 1], ['R', -1]] as const) {
      const named = ['clavicle', 'upperarm', 'forearm', 'twist', 'hand'].map((n) => by.get(bone(n + s)));
      const fingers = FINGERS.map((f) => [1, 2, 3].map((i) => by.get(bone(`${f}${i}${s}`))!));
      if (named.some((b) => !b) || fingers.flat().some((b) => !b)) return null;
      const [clavicle, upper, fore, twist, hand] = named as THREE.Bone[];
      const root = at(clavicle!), shoulder = at(upper!), elbow = at(fore!), wrist = at(hand!);
      const bend = elbow.clone().sub(shoulder).cross(wrist.clone().sub(elbow)).normalize();
      const joint = fingers.map((f) => f.map(at));
      const point = joint[2]![0]!.clone().sub(wrist).normalize();
      // the palm faces the way the fingers curl, the generic hand being a little curled
      const palm = joint[1]![0]!.clone().sub(wrist).cross(joint[4]![0]!.clone().sub(wrist)).normalize();
      const curled = joint.slice(1).reduce((n, j) => n.add(j[2]!.clone().sub(j[1]!).normalize().sub(j[1]!.clone().sub(j[0]!).normalize())), new THREE.Vector3());
      if (curled.dot(palm) < 0) palm.negate();
      const hinge = joint.map((j) => j[2]!.clone().sub(j[0]!).normalize().cross(palm).normalize());
      arms.push({ side, clavicle: clavicle!, upper: upper!, help: by.get(bone(`upperarmhelp${s}`)), fore: fore!, twist: twist!, hand: hand!, fingers, root, shoulder, elbow, wrist, bend, point, palm, hinge });
    }
    return new ArmRig(arms, new Trunk(trunkPoints));
  }

  /** where the arms hang as modelled */
  restPose(): ArmsPose {
    const one = (a: Arm): HandPose => {
      const m = (p: THREE.Vector3): V => [p.x * a.side, p.y, p.z];
      return { at: m(a.wrist), point: m(a.point), palm: m(a.palm), ...SHAPES.relaxed };
    };
    return { left: one(this.arms[0]!), right: one(this.arms[1]!), shrug: 0 };
  }

  /**
   * Where the wrists and elbows end up for a pose, mm (also the reach and the trunk applied). With `dt`, the time since the last
   * one (s), what keeps them off him comes and goes smoothly instead of all at once.
   */
  solve(pose: ArmsPose, dt?: number): Array<{ shoulder: THREE.Vector3; elbow: THREE.Vector3; wrist: THREE.Vector3; girdle: THREE.Quaternion }> {
    const wrists = this.arms.map((a) => {
      const p = a.side > 0 ? pose.left : pose.right;
      const at = v3(p.at, a.side), z = at.z;
      clear(this.trunk, at, v3(p.point, a.side));
      a.push = eased(a.push, at.z - z, dt);
      return at.setZ(z + a.push[1]);
    });
    // two hands never in one place
    const [l, r] = wrists as [THREE.Vector3, THREE.Vector3];
    const near = Math.max(APART - (l.x - r.x), 0) * (1 - THREE.MathUtils.smoothstep(Math.hypot(l.y - r.y, l.z - r.z), 70, 110));
    l.x += near / 2;
    r.x -= near / 2;
    return this.arms.map((a, i) => {
      let now!: Eased;
      const reach = () => {
        const shoulder = a.shoulder.clone().sub(a.root).applyQuaternion(q).add(a.root);
        const [up, low] = [a.elbow.distanceTo(a.shoulder), a.wrist.distanceTo(a.elbow)];
        const to = wrists[i]!.clone().sub(shoulder);
        const d = stretched(Math.max(to.length(), Math.abs(up - low) + 30), up + low);
        to.normalize();
        const wrist = shoulder.clone().addScaledVector(to, d);
        const along = (d * d + up * up - low * low) / (2 * d), off = Math.sqrt(Math.max(up * up - along * along, 0));
        let elbow!: THREE.Vector3;
        // the elbow hangs down, out (`flare`) and back; further out while it would be inside him
        const p = a.side > 0 ? pose.left : pose.right, square = (v: THREE.Vector3) => v.addScaledVector(to, -v.dot(to)).normalize();
        const leant = p.elbow ? (p.leant ?? 1) : 0, on = p.elbow && square(v3(p.elbow, a.side).sub(shoulder));
        const put = (out: number) => {
          const pole = square(v3(p.pole ?? poleOf(p.flare), a.side).add(new THREE.Vector3(a.side * out, 0, 0)));
          if (on) square(pole.lerp(on, leant));
          elbow = shoulder.clone().addScaledVector(to, along).addScaledVector(pole, off);
          return leant > 0.5 || Math.abs(elbow.x) > 215 || elbow.z > this.trunk.front(elbow.x, elbow.y) - this.trunk.clothes * 0.3;
        };
        // (only just as far out as it has to be: in whole steps it would jump as he moves)
        let good = 0;
        while (good < 2 && !put(good)) good += OUT_STEP;
        if (good > 0 && put(good))
          for (let k = 0, bad = good - OUT_STEP; k < 6; k++) put((bad + good) / 2) ? (good = (bad + good) / 2) : (bad = (bad + good) / 2);
        now = eased(a.out, good, dt);
        put(now[1]);
        return { shoulder, elbow, wrist };
      };
      // the girdle goes by where the arm ends up, which depends on where the girdle carries the shoulder: a few rounds settle it
      const own = a.side > 0 ? 0 : 1, more = pose.lift?.[own] ?? 0, fwd = pose.fwd?.[own] ?? 0;
      const held = pose.clavicles?.[own];
      const raise = (arm: THREE.Vector3, to = new THREE.Quaternion()) => (girdle(a.side, arm, pose.shrug, to, more, fwd), held ? to.multiply(held) : to);
      const q = raise(a.elbow.clone().sub(a.shoulder));
      let out = reach();
      for (let i = 0; i < 3; i++) {
        raise(out.elbow.clone().sub(out.shoulder), q);
        out = reach();
      }
      a.out = now;
      return { ...out, girdle: q };
    });
  }

  /** The shoulders alone, the arms hanging as modelled: for the close-up, which shows no more. */
  shoulders(lift: [number, number], fwd: [number, number], held?: [THREE.Quaternion, THREE.Quaternion]) {
    this.arms.forEach((a, i) => {
      girdle(a.side, DOWN, 0, a.clavicle.quaternion, lift[i], fwd[i]);
      if (held) a.clavicle.quaternion.multiply(held[i]!);
    });
  }

  /** Where a clip has a hand (its bones' own turns, src/motion.ts), said as the gestures say it: his left, the right mirrored. */
  read(side: 'L' | 'R', t: { clavicle: THREE.Quaternion; upperarm: THREE.Quaternion; forearm: THREE.Quaternion; hand: THREE.Quaternion }): Required<Pick<HandPose, 'at' | 'point' | 'palm' | 'pole'>> {
    const a = this.arms[side === 'L' ? 0 : 1]!, q = t.clavicle.clone();
    const on = (from: THREE.Vector3, joint: THREE.Vector3, next: THREE.Vector3) => next.clone().sub(joint).applyQuaternion(q).add(from);
    const shoulder = on(a.root, a.root, a.shoulder);
    q.multiply(t.upperarm);
    const elbow = on(shoulder, a.shoulder, a.elbow);
    q.multiply(t.forearm);
    const wrist = on(elbow, a.elbow, a.wrist);
    q.multiply(t.hand);
    const to = wrist.clone().sub(shoulder).normalize(), pole = elbow.sub(shoulder);
    pole.addScaledVector(to, -pole.dot(to));
    const own = (v: THREE.Vector3): V => [v.x * a.side, v.y, v.z];
    return { at: own(wrist), point: own(a.point.clone().applyQuaternion(q)), palm: own(a.palm.clone().applyQuaternion(q)), pole: own(pole.normalize()) };
  }

  /** The curl of each finger's joints for the turns of its bones (`thumb1L` ...). */
  curls(side: 'L' | 'R', turn: (name: string) => THREE.Quaternion): number[][] {
    const a = this.arms[side === 'L' ? 0 : 1]!;
    return FINGERS.map((f, n) => [1, 2, 3].map((i) => {
      const q = turn(`${f}${i}${side}`), h = a.hinge[n]!;
      return 2 * Math.atan2((q.x * h.x + q.y * h.y + q.z * h.z) * Math.sign(q.w || 1), Math.abs(q.w));
    }));
  }

  /** Sets the bones for a pose, said in the chest's own space (`anchored`); `dt` as for `solve`. */
  apply(pose: ArmsPose, dt?: number) {
    const solved = this.solve(pose, dt);
    this.arms.forEach((a, i) => {
      const p = a.side > 0 ? pose.left : pose.right, { shoulder, elbow, wrist, girdle: raised } = solved[i]!;
      const clav = a.clavicle.quaternion.copy(raised);
      const upDir = elbow.clone().sub(shoulder), lowDir = wrist.clone().sub(elbow);
      const bend = upDir.clone().cross(lowDir);
      // a nearly straight arm has no bend of its own to go by
      if (bend.length() < upDir.length() * lowDir.length() * 0.02) bend.copy(a.bend);
      const up0 = a.elbow.clone().sub(a.shoulder), low0 = a.wrist.clone().sub(a.elbow);
      const upper = turn(up0, a.bend, upDir, bend), fore = turn(low0, a.bend, lowDir, bend);
      a.upper.quaternion.copy(clav).invert().multiply(upper);
      // (half way between riding the girdle and going with the arm)
      a.help?.quaternion.identity().slerp(a.upper.quaternion, 0.5);
      a.fore.quaternion.copy(upper).invert().multiply(fore);
      // the hand, against the forearm: its twist is shared with the wrist's twist bone, its bend is limited
      const want = turn(a.point, a.palm, v3(p.point, a.side).normalize(), v3(p.palm, a.side).normalize());
      const rel = fore.clone().invert().multiply(want);
      const axis = low0.clone().normalize();
      const tw = twistOf(rel, axis), swing = rel.clone().multiply(tw.clone().invert());
      const angle = 2 * Math.acos(Math.min(1, Math.abs(swing.w)));
      // a wrist stays near straight: it takes part of the bend asked for, and never more than BEND (PRESSED on the set)
      const firm = p.stays?.[0] ?? 0, most = BEND + (PRESSED - BEND) * firm, part = EASE + (1 - EASE) * firm;
      if (angle > 1e-3) swing.slerp(new THREE.Quaternion(), 1 - (most * Math.tanh((angle * part) / most)) / angle);
      a.twist.quaternion.identity().slerp(tw, 0.6);
      a.hand.quaternion.copy(swing.multiply(tw));
      a.fingers.forEach((f, n) => {
        // fanned out from the middle finger, the thumb away from the palm's side
        const fan = n ? (n - 2.2) * p.spread : -1.6 * p.spread;
        const spread = new THREE.Quaternion().setFromAxisAngle(a.palm, fan * -a.side);
        f.forEach((bone, k) => {
          bone.quaternion.setFromAxisAngle(a.hinge[n]!, p.curl[n]![k]!);
          if (!k) bone.quaternion.premultiply(spread);
        });
      });
    });
  }
}
