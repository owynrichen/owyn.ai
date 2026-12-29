// Whole-body motion from animation clips (docs/architecture/client.md, "Motion from clips"): Quaternius's CC0 standing and seated
// clips, already on this skeleton (tools/body/motion.ts writes public/anims/motion.json), carry the pelvis, spine, shoulders and
// arms, and everything else is laid over them: the pose of the scene, weight, breath, gestures, hands and feet kept on what they
// touch. A loop is a couple of seconds long, so it is played at a wandering pace and strength. Pure (randomness injected).
import * as THREE from 'three';
import { asset } from './assets';
import type { Shape } from './arms';
import { noise } from './life';
import { bone } from './rig';

export const MOTION_URL = '/anims/motion.json';

/** the bones a clip moves; legs and feet are placed by IK (src/legs.ts), neck and head by the head (src/body.ts) */
export const MOVED = ['hips', 'root', 'spine', 'chest', ...['L', 'R'].flatMap((s) => ['clavicle', 'upperarm', 'forearm', 'hand'].map((b) => b + s))];
export type Side = 'L' | 'R';

/** where a foot is on average: metres out from the middle and forward of the hips' place, against rest; degrees turned out */
export type ClipFoot = { out: number; fwd: number; turn: number };
/** a clip on this skeleton: per frame the hips' move since rest (metres) and each bone's own turn (quaternions) */
export type Clip = { seconds: number; frames: number; hips: Float32Array; turns: Record<string, Float32Array>; curls: [number[][], number[][]]; feet: [ClipFoot, ClipFoot] };
export type Clips = Record<string, Clip>;

/** the file: 16-bit numbers in base64, hips in tenths of a millimetre, turns as x, y, z of a quaternion whose w is positive */
type File = { bones: string[]; clips: Record<string, { seconds: number; frames: number; hips: string; turns: string; curls: Clip['curls']; feet: Clip['feet'] }> };
const HIPS_STEP = 1e-4, TURN_STEP = 1 / 32767;

const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const shorts = (s: string) => new Int16Array(bytes(s).buffer);
const text = (a: Int16Array) => {
  let s = '';
  for (const b of new Uint8Array(a.buffer)) s += String.fromCharCode(b);
  return btoa(s);
};

export function encode(clips: Clips): File {
  return {
    bones: MOVED,
    clips: Object.fromEntries(Object.entries(clips).map(([name, c]) => {
      const turns = new Int16Array(c.frames * MOVED.length * 3);
      for (let f = 0, k = 0; f < c.frames; f++)
        for (const b of MOVED) {
          const [x, y, z, w] = c.turns[b]!.subarray(4 * f, 4 * f + 4) as unknown as [number, number, number, number];
          for (const v of [x, y, z]) turns[k++] = Math.round(((w < 0 ? -v : v) / TURN_STEP));
        }
      return [name, { seconds: +c.seconds.toFixed(4), frames: c.frames, hips: text(Int16Array.from(c.hips, (v) => Math.round(v / HIPS_STEP))), turns: text(turns), curls: c.curls, feet: c.feet }];
    })),
  };
}

export function decode(file: File): Clips {
  return Object.fromEntries(Object.entries(file.clips).map(([name, c]) => {
    const raw = shorts(c.turns), turns: Clip['turns'] = Object.fromEntries(file.bones.map((b) => [b, new Float32Array(4 * c.frames)]));
    for (let f = 0, k = 0; f < c.frames; f++)
      for (const b of file.bones) {
        const [x, y, z] = [raw[k++]! * TURN_STEP, raw[k++]! * TURN_STEP, raw[k++]! * TURN_STEP];
        turns[b]!.set([x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))], 4 * f);
      }
    return [name, { ...c, hips: Float32Array.from(shorts(c.hips), (v) => v * HIPS_STEP), turns }];
  }));
}

export async function loadMotion(): Promise<Clips> {
  const res = await fetch(asset(MOTION_URL));
  if (!res.ok) throw new Error(`${MOTION_URL}: ${res.status}`);
  return decode((await res.json()) as File);
}

/** Frames of a clip retargeted onto the body (src/clips.ts). */
export function fromClip(clip: THREE.AnimationClip, curls: Clip['curls'], feet: Clip['feet'], fps = 20): Clip {
  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const track = (name: string, size: number, none: number[]) => {
    const t = clip.tracks.find((x) => x.name === name);
    const at = t && (size === 4 ? (t as THREE.QuaternionKeyframeTrack).InterpolantFactoryMethodLinear(undefined as never) : (t as THREE.VectorKeyframeTrack).InterpolantFactoryMethodLinear(undefined as never));
    const out = new Float32Array(size * frames);
    for (let f = 0; f < frames; f++) out.set(at ? (at.evaluate((clip.duration * f) / (frames - 1)) as unknown as number[]) : none, size * f);
    return out;
  };
  return { seconds: clip.duration, frames, hips: track(`${bone('hips')}.position`, 3, [0, 0, 0]), turns: Object.fromEntries(MOVED.map((b) => [b, track(`${bone(b)}.quaternion`, 4, [0, 0, 0, 1])])), curls, feet };
}

/** one moment of a clip */
export type Moment = { hips: THREE.Vector3; turns: Record<string, THREE.Quaternion> };
const blank = (): Moment => ({ hips: new THREE.Vector3(), turns: Object.fromEntries(MOVED.map((b) => [b, new THREE.Quaternion()])) });

const q0 = new THREE.Quaternion(), v0 = new THREE.Vector3();
export function sample(c: Clip, t: number, out = blank()): Moment {
  const x = ((((t / c.seconds) % 1) + 1) % 1) * (c.frames - 1), f = Math.min(Math.floor(x), c.frames - 2), k = x - f;
  out.hips.fromArray(c.hips, 3 * f).lerp(v0.fromArray(c.hips, 3 * f + 3), k);
  for (const b of MOVED) {
    const a = c.turns[b]!;
    out.turns[b]!.fromArray(a, 4 * f).normalize().slerp(q0.fromArray(a, 4 * f + 4).normalize(), k);
  }
  return out;
}

/** the average moment: how the clip holds him */
export function mean(c: Clip): Moment {
  const out = blank(), sums = Object.fromEntries(MOVED.map((b) => [b, [0, 0, 0, 0]])), n = 24;
  const now = blank();
  for (let i = 0; i < n; i++) {
    sample(c, (c.seconds * i) / n, now);
    out.hips.addScaledVector(now.hips, 1 / n);
    for (const b of MOVED) {
      const q = now.turns[b]!, s = sums[b]!, sign = q.x * s[0]! + q.y * s[1]! + q.z * s[2]! + q.w * s[3]! < 0 ? -1 : 1;
      [q.x, q.y, q.z, q.w].forEach((v, k) => (s[k]! += sign * v));
    }
  }
  for (const b of MOVED) out.turns[b]!.fromArray(sums[b]!).normalize();
  return out;
}

/** which clips a scene is built on, and how much of them it takes */
export type MotionDef = { idle: string; talk?: string; /** 0..1 of how the clip holds him */ posture?: number; /** of how it moves him, 1 as animated */ size?: number;
  /** of how its silent clip holds his arms, against hanging loose (src/gesture.ts) */ arms?: number; /** of how far apart it puts his feet */ stride?: number };

/** What the clips have him do now. Attitudes are against the floor. */
export type Carriage = {
  /** metres the hips are off their average, and the pelvis's attitude */
  hips: THREE.Vector3; pelvis: THREE.Quaternion;
  /** the attitudes of the three spine bones */
  spine: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
  /** each collarbone against the chest, and the arm hanging from it */
  arms: Record<Side, { clavicle: THREE.Quaternion; upperarm: THREE.Quaternion; forearm: THREE.Quaternion; hand: THREE.Quaternion; shape: Shape }>;
};

/** a second or so of the pace and strength the loop is played with, and how long he takes from one clip to another (s) */
const PACE = { least: 0.62, most: 0.98 }, STRENGTH = { least: 0.7, most: 1.35 }, TURN_OVER = 0.55;

export class MotionLayer {
  private time = 0;
  private at = { idle: 0, talk: 0 };
  private talking = 0;
  private readonly idle: Clip;
  private readonly talk: Clip;
  private readonly means: { idle: Moment; talk: Moment };
  private readonly now = { idle: blank(), talk: blank() };
  private readonly out = blank();
  /** how he is held on average when silent: what the pose is measured from */
  readonly held: Carriage;
  readonly feet: Clip['feet'];

  constructor(clips: Clips, private readonly def: MotionDef, random: () => number = Math.random) {
    this.idle = clips[def.idle] ?? Object.values(clips)[0]!;
    this.talk = clips[def.talk ?? def.idle] ?? this.idle;
    this.means = { idle: mean(this.idle), talk: mean(this.talk) };
    const [l, r] = this.idle.feet, k = def.stride ?? 1, mid = (l.fwd + r.fwd) / 2;
    this.feet = [l, r].map((f) => ({ out: f.out * k, fwd: mid + (f.fwd - mid) * k, turn: f.turn * k })) as Clip['feet'];
    this.time = random() * 60;
    this.at = { idle: random() * this.idle.seconds, talk: random() * this.talk.seconds };
    this.held = this.carriage(this.means.idle, 0);
  }

  update(dt: number, i: { speaking?: boolean; still?: boolean; size?: number }): Carriage {
    if (i.still) return this.held;
    this.time += dt;
    this.talking += ((i.speaking ? 1 : 0) - this.talking) * (1 - Math.exp(-dt / TURN_OVER));
    const wander = (r: { least: number; most: number }, rate: number, seed: number) => r.least + (r.most - r.least) * (0.5 + 0.5 * noise(this.time * rate, seed));
    this.at.idle += dt * wander(PACE, 0.31, 31);
    this.at.talk += dt * wander(PACE, 0.43, 32);
    const size = (this.def.size ?? 1) * (i.size ?? 1) * wander(STRENGTH, 0.23, 33);
    const k = this.talk === this.idle ? 0 : this.talking * this.talking * (3 - 2 * this.talking);
    const part = (which: 'idle' | 'talk') => {
      const m = sample(this[which], this.at[which], this.now[which]), avg = this.means[which];
      m.hips.sub(avg.hips).multiplyScalar(size);
      for (const b of MOVED) q0.copy(m.turns[b]!), m.turns[b]!.copy(avg.turns[b]!).slerp(q0, size);
      return m;
    };
    const a = part('idle');
    const out = this.out;
    out.hips.copy(a.hips);
    for (const b of MOVED) out.turns[b]!.copy(a.turns[b]!);
    if (k > 1e-3) {
      const b = part('talk');
      out.hips.lerp(b.hips, k);
      for (const n of MOVED) out.turns[n]!.slerp(b.turns[n]!, k);
    }
    return this.carriage(out, k);
  }

  private carriage(m: Moment, k: number): Carriage {
    const p = this.def.posture ?? 1, own = (b: string) => m.turns[b]!;
    const up = own('hips').clone(), pelvis = new THREE.Quaternion().slerp(up, p);
    const spine = ['root', 'spine', 'chest'].map((b) => new THREE.Quaternion().slerp(up.multiply(own(b)), p)) as Carriage['spine'];
    const arm = (s: Side, i: 0 | 1) => {
      const [a, b] = [this.idle.curls[i], this.talk.curls[i]];
      // (fingers are never still either)
      const curl = a.map((f, n) => f.map((v, j) => v + (b[n]![j]! - v) * k + 0.05 * noise(this.time * 0.8 + n * 0.35, 40 + i)));
      return { clavicle: own(`clavicle${s}`), upperarm: own(`upperarm${s}`), forearm: own(`forearm${s}`), hand: own(`hand${s}`), shape: { curl, spread: 0.03 } };
    };
    return { hips: m === this.means.idle ? new THREE.Vector3() : m.hips, pelvis, spine, arms: { L: arm('L', 0), R: arm('R', 1) } };
  }
}
