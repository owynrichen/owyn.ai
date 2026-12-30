// How he stands or sits in each scene (config/poses.json, docs/art/scene-poses.md). A pose says how high his eyes are above the
// floor, how the trunk is turned and leans under a head that stays where it is, where the feet go, where the hands rest and
// which of them may talk. Pure: no DOM, randomness injected. src/avatar.ts applies it.
import poses from '../config/poses.json';
import type { ShapeName, V } from './arms';
import type { MotionDef } from './motion';

/**
 * a hand's place, said for his left hand (x outward, face mm from the eyes); the right mirrors it. With a `contact`, a named place
 * on a prop (src/props.ts), `at` is counted from there, and the elbow rests on the one `lean` names, `leanOff` away.
 */
export type Key = { at: V; contact?: string; lean?: string; leanOff?: V; /** where the elbow rests, once the props stand (`placed`) */ elbow?: V; point: V; palm: V; shape: ShapeName; flare: number; /** 0..1: its elbow is not fixed with the hand but goes with his chest, the clip and a little drift of its own */ follow?: number; /** what the hand stays with as he moves: the set, his hips, half with them (hanging); else his chest */ on?: 'set' | 'hips' | 'loose' };
/** a foot against where it stands at rest: metres out from the middle, forward, lifted; degrees turned out; radians of heel */
export type FootDef = { out?: number; fwd?: number; turn?: number; lift?: number; heel?: number; /** in the air: degrees toes down, and where the knee points (out, up, forward) */ toe?: number; knee?: [number, number, number] };

export type PoseDef = {
  /** what it is, for the docs and the debug overlay */
  label: string;
  /** the animation clips under it (public/anims/motion.json, src/motion.ts); hands and feet not placed here are the clip's */
  clip?: MotionDef;
  /** he sits: his hems go over his lap, his hips stay on the seat */
  seated?: boolean;
  /** metres from the floor to the eyes, where he isn't standing: the floor comes up to him */
  eye?: number;
  /** degrees the trunk is turned (to his left), pitched (forward) and rolled, under a head that keeps facing the visitor */
  turn?: number;
  pitch?: number;
  roll?: number;
  /** degrees the chest is turned, pitched and rolled against the hips, shared along the spine */
  spine?: { turn?: number; pitch?: number; roll?: number };
  /** where the hips are against rest: metres (to his left, up, forward), degrees tipped (his left side up), turned and pitched forward */
  hips?: { x?: number; y?: number; z?: number; roll?: number; turn?: number; pitch?: number };
  /** how much his weight shifts with the feet kept in place, 1 as when standing free; none when seated */
  shift?: number;
  /** how much his trunk moves by itself (src/torso.ts), 1 as usual */
  life?: number;
  /** degrees added to the head: down, and tipped */
  nod?: number;
  tip?: number;
  /** feet held where they are put (his left, his right); without, they stand as the clip has them and step now and then (src/legs.ts) */
  feet?: [FootDef, FootDef];
  /** metres he rises and falls on his heels */
  bounce?: number;
  /** ways to hold the hands when not using them (his left, his right), changed now and then; `clip`: as the clip has them */
  rests?: Array<[string, string]>;
  /** hands that stay on their place: no gesture takes them */
  held?: [boolean, boolean];
  /** how big the gestures are, 1 as usual */
  gesture?: number;
  /** degrees of slow settling of the trunk */
  sway?: number;
  /** a bow when the horn honks */
  bow?: boolean;
  /**
   * things he touches, stands at or holds (src/props.ts). Standing ones: where, metres from under his eyes (x to his left, z to
   * the viewer), and degrees turned. With `hand`, the thing is in that hand; a level one is turned by `turn` and `tilt`.
   */
  /** metres he stands above the set's floor, on a dais among the props */
  lift?: number;
  props?: Array<{ id: string; at?: [number, number]; turn?: number; tilt?: number; hand?: 'left' | 'right' }>;
  /** degrees he leans forward while the visitor talks */
  listen?: number;
  /** he rubs his hands now and then when he isn't talking */
  rub?: boolean;
};

/** A key with its contacts looked up: `where` gives them in face mm from the eyes. Its contact missing, null. */
export function placed(k: Key, side: 1 | -1, where: (contact: string) => V | null): Key | null {
  const at = (name: string, off: V): V | null => {
    const c = where(name);
    return c && [c[0] * side + off[0], c[1] + off[1], c[2] + off[2]];
  };
  const hand = k.contact ? at(k.contact, k.at) : k.at, elbow = k.lean ? at(k.lean, k.leanOff ?? [0, 40, 0]) : null;
  return hand && { ...k, at: hand, ...(elbow && { elbow }) };
}

const file = poses as unknown as { hands: Record<string, Key>; poses: Record<string, PoseDef> };
export const HANDS: Record<string, Key> = file.hands;
export const POSE_DEFS: Record<string, PoseDef> = file.poses;
export const POSE_NAME = /^[\w-]{1,40}$/;

/**
 * The pose of a scene: `asked` (the `pose` setting) wins, `off` for none; a scene without one of its own stands as the
 * default does.
 */
export function poseFor(scene: string | null, asked: string | null = null): PoseDef | null {
  if (asked === 'off') return null;
  return POSE_DEFS[asked ?? scene ?? 'default'] ?? POSE_DEFS.default!;
}

const RAD = Math.PI / 180;
/** s between settlings, and how long one takes */
const SETTLE = [15, 40] as const, EASE = 2.2;
/** s of a bow, and how far down it goes (degrees) */
const BOW = 2.6, BOW_DEEP = 24;

export type Trunk = { turn: number; pitch: number; roll: number; nod: number; tip: number; bounce: number; bow: number; rub: number };
export const UPRIGHT: Trunk = { turn: 0, pitch: 0, roll: 0, nod: 0, tip: 0, bounce: 0, bow: 0, rub: 0 };

/** face mm between the wrists: hands this close rub each other, and further apart than that they are only held out to the fire */
const TOGETHER = [130, 200] as const;

/** Both hands rubbing (`rub`, -1..1): one up as the other goes down. Hands that are apart are left still. */
export function rubbed(at: [V, V], rub: number): [V, V] {
  const [l, r] = at, apart = Math.hypot(l[0] + r[0], l[1] - r[1], l[2] - r[2]), x = Math.min(Math.max((TOGETHER[1] - apart) / (TOGETHER[1] - TOGETHER[0]), 0), 1);
  const k = rub * x * x * (3 - 2 * x);
  return [1, -1].map((s, i) => [at[i]![0] - 14 * k * k, at[i]![1] + 16 * k * s, at[i]![2] + 22 * k * s]) as [V, V];
}

/** The trunk's life on top of a pose: a slow settling now and then, the bounce, a bow. */
export class PoseLife {
  private time = 0;
  private wait = 6;
  private from = [0, 0];
  private to = [0, 0];
  private t = EASE;
  private bowing = BOW;
  private leant = 0;
  private quiet = 1;
  constructor(private random: () => number = Math.random) {}

  bow() {
    this.bowing = 0;
  }

  /** angles in radians, `bounce` in metres, `shrug` 0..1; `still`: the pose alone (reduced motion) */
  update(dt: number, pose: PoseDef, still: boolean, listening = false, speaking = false): Trunk {
    const base = { turn: (pose.turn ?? 0) * RAD, pitch: (pose.pitch ?? 0) * RAD, roll: (pose.roll ?? 0) * RAD, nod: (pose.nod ?? 0) * RAD, tip: (pose.tip ?? 0) * RAD };
    if (still) return { ...base, bounce: 0, bow: 0, rub: 0 };
    this.time += dt;
    this.leant += ((listening ? (pose.listen ?? 0) : 0) * RAD - this.leant) * (1 - Math.exp(-dt / 0.7));
    this.quiet += ((speaking ? 0 : 1) - this.quiet) * (1 - Math.exp(-dt / 0.2));
    const k = () => {
      const x = Math.min(this.t / EASE, 1);
      return x * x * (3 - 2 * x);
    };
    const at = (i: number) => this.from[i]! + (this.to[i]! - this.from[i]!) * k();
    if ((this.wait -= dt) <= 0) {
      this.from = [at(0), at(1)];
      this.to = [this.random() * 2 - 1, this.random() * 2 - 1];
      this.t = 0;
      this.wait = SETTLE[0] + (SETTLE[1] - SETTLE[0]) * this.random();
    }
    this.t += dt;
    const sway = (pose.sway ?? 0) * RAD;
    const bowing = (this.bowing = Math.min(this.bowing + dt, BOW));
    return {
      turn: base.turn + at(0) * sway * 2,
      pitch: base.pitch + this.leant,
      roll: base.roll + at(1) * sway * 0.6,
      nod: base.nod,
      tip: base.tip,
      bounce: (pose.bounce ?? 0) * Math.abs(Math.sin(this.time * Math.PI * 1.1)),
      bow: bowing < BOW ? BOW_DEEP * RAD * Math.sin((Math.PI * bowing) / BOW) ** 2 : 0,
      // for three seconds in every eleven
      rub: pose.rub ? this.quiet * Math.sin(this.time * Math.PI * 3) * Math.max(0, Math.sin(Math.min((this.time % 11) / 3, 1) * Math.PI)) : 0,
    };
  }
}
