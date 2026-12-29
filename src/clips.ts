// Animation clips on the body (docs/architecture/client.md, "Skeleton and clips"): a clip made for a Mixamo rig, or for the
// Unreal-named rig of the CC0 libraries, is retargeted onto the body's bones (src/rig.ts) and played as the base layer, the
// page's own gestures (src/arms.ts) layered on top: an arm that gestures leaves the clip for as far as the gesture takes it.
// The arms, and how the chest moves about its average (added to src/torso.ts); hips and legs stay with the stance (src/legs.ts),
// neck and head with the head (src/body.ts).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { asset } from './assets';
import { CLIP_NAME } from './clips-name';
import { bone, shortBone } from './rig';

export { CLIP_NAME };
export const clipUrl = (name: string) => `/anims/${name.endsWith('.fbx') ? name : `${name}.glb`}`;
export type Source = { scene: THREE.Object3D; clip: THREE.AnimationClip };

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
/** Unreal's names (Quaternius's library, Mesh2Motion) by ours */
const UNREAL: Record<string, string> = {
  pelvis: 'hips', spine_01: 'root', spine_02: 'spine', spine_03: 'chest', neck_01: 'neck', Head: 'head', head: 'head',
  ...Object.fromEntries(['l', 'r'].flatMap((s) => {
    const S = s.toUpperCase();
    return [
      ...[['clavicle', 'clavicle'], ['upperarm', 'upperarm'], ['lowerarm', 'forearm'], ['hand', 'hand'], ['thigh', 'thigh'], ['calf', 'shin'], ['foot', 'foot'], ['ball', 'toe']].map(([a, b]) => [`${a}_${s}`, b + S]),
      ...FINGERS.flatMap((f) => [1, 2, 3].map((i) => [`${f}_0${i}_${s}`, `${f}${i}${S}`])),
    ];
  })),
};
/** the short name of a source's bone */
const ours = (name: string) => UNREAL[name] ?? shortBone(name.replace(':', ''));

/** the bones a base layer drives */
const ARMS = /^(clavicle|upperarm|forearm|hand|thumb|index|middle|ring|pinky)/;

/** the bone a limb's bone points at: rest poses differ there (a T-pose's arms against ours, hanging out) */
function toward(n: string) {
  const s = n.at(-1)!, stem = n.slice(0, -1);
  const next: Record<string, string> = { upperarm: 'forearm', forearm: 'hand', hand: 'middle1', thigh: 'shin', shin: 'foot' };
  if (next[stem]) return next[stem] + s;
  const finger = /^(\w+)([12])$/.exec(stem);
  return finger ? `${finger[1]}${+finger[2]! + 1}${s}` : null;
}

/** an orientation from where a bone points and, for a hand, the line across its knuckles */
function frame(dir: THREE.Vector3, across: THREE.Vector3) {
  const x = dir.clone().normalize(), z = x.clone().cross(across).normalize(), y = z.clone().cross(x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** where each bone is at rest, in the space of the skeleton's root */
function places(bones: THREE.Bone[]) {
  const out = new Map<string, THREE.Vector3>();
  const at = (b: THREE.Object3D): THREE.Vector3 => ((b.parent as THREE.Bone | null)?.isBone ? at(b.parent!).add(b.position) : b.position.clone());
  for (const b of bones) out.set(shortBone(b.name), at(b));
  return out;
}

/** how each target bone turns to lie as the source's does at rest */
function alignment(target: Map<string, THREE.Vector3>, source: Map<string, THREE.Vector3>, n: string): THREE.Quaternion {
  const to = toward(n);
  // the last joint of a finger goes with the one before
  if (!to || !target.has(to) || !source.has(to)) {
    const tip = /^(\w+)3([LR])$/.exec(n);
    return tip ? alignment(target, source, `${tip[1]}2${tip[2]}`) : new THREE.Quaternion();
  }
  const dir = (m: Map<string, THREE.Vector3>, a: string, b: string) => m.get(b)!.clone().sub(m.get(a)!);
  const s = n.at(-1)!;
  if (n === `hand${s}` && [target, source].every((m) => m.has(`index1${s}`) && m.has(`pinky1${s}`)))
    return frame(dir(source, n, to), dir(source, `index1${s}`, `pinky1${s}`)).multiply(frame(dir(target, n, to), dir(target, `index1${s}`, `pinky1${s}`)).invert());
  return new THREE.Quaternion().setFromUnitVectors(dir(target, n, to).normalize(), dir(source, n, to).normalize());
}

/**
 * The source's clip as rotations of the body's bones. `bones` are the body's, at rest with their rotations identity. The
 * source's file pose is taken as its rest (a T-pose in Mixamo's and the libraries' files).
 */
export function retarget({ scene, clip }: Source, bones: THREE.Bone[], fps = 30): THREE.AnimationClip {
  scene.updateMatrixWorld(true);
  const from = new Map<string, THREE.Object3D>();
  scene.traverse((o) => void (from.has(ours(o.name)) || from.set(ours(o.name), o)));
  const rest = new Map([...from].map(([n, o]) => [n, o.getWorldQuaternion(new THREE.Quaternion())]));
  const there = new Map([...from].map(([n, o]) => [n, o.getWorldPosition(new THREE.Vector3())]));
  const here = places(bones);
  const mapped = bones.filter((b) => from.has(shortBone(b.name)));
  const align = new Map(mapped.map((b) => [b, alignment(here, there, shortBone(b.name))]));
  const mixer = new THREE.AnimationMixer(scene), action = mixer.clipAction(clip).play();
  const n = Math.max(2, Math.round(clip.duration * fps) + 1), times = Float32Array.from({ length: n }, (_, i) => (clip.duration * i) / (n - 1));
  const values = new Map(mapped.map((b) => [b, new Float32Array(4 * n)]));
  const now = new THREE.Quaternion();
  times.forEach((t, i) => {
    // (short of the end: the mixer would start over there)
    mixer.setTime(Math.min(t, clip.duration - 1e-4));
    scene.updateMatrixWorld(true);
    const world = new Map<THREE.Object3D, THREE.Quaternion>();
    const of = (b: THREE.Object3D): THREE.Quaternion => {
      let q = world.get(b);
      if (q) return q;
      const short = shortBone(b.name), parent = (b.parent as THREE.Bone | null)?.isBone ? of(b.parent!) : new THREE.Quaternion();
      const a = align.get(b as THREE.Bone);
      q = a ? from.get(short)!.getWorldQuaternion(now).multiply(rest.get(short)!.clone().invert()).multiply(a).clone() : parent.clone();
      world.set(b, q);
      return q;
    };
    for (const b of mapped) {
      const parent = (b.parent as THREE.Bone | null)?.isBone ? of(b.parent!) : new THREE.Quaternion();
      parent.clone().invert().multiply(of(b)).toArray(values.get(b)!, 4 * i);
    }
  });
  action.stop();
  return new THREE.AnimationClip(clip.name, clip.duration, mapped.map((b) => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times as unknown as number[], values.get(b)! as unknown as number[])));
}

/** a gesture this far (radians) from rest has the arm altogether */
const TAKEN = 0.7;

/** A retargeted clip as the base under whatever else moves the arms. */
export class ClipLayer {
  private time = 0;
  private readonly tracks: Array<{ bone: THREE.Bone; at: THREE.Interpolant; side: string; neutral: THREE.Quaternion }>;
  private readonly helpers: Array<[THREE.Bone, THREE.Bone]>;
  private readonly spine: THREE.Interpolant[];
  private readonly mean = new THREE.Vector3();

  /** `neutral`: the bones as the page's own arms stand at rest; how far they are from it is how much they take over */
  constructor(private readonly clip: THREE.AnimationClip, bones: THREE.Bone[], neutral: Map<THREE.Bone, THREE.Quaternion>) {
    const by = new Map(bones.map((b) => [b.name, b]));
    this.tracks = clip.tracks.flatMap((t) => {
      const b = by.get(t.name.replace('.quaternion', ''));
      if (!b || !ARMS.test(shortBone(b.name))) return [];
      return [{ bone: b, at: (t as THREE.QuaternionKeyframeTrack).InterpolantFactoryMethodLinear(undefined as never), side: shortBone(b.name).at(-1)!, neutral: neutral.get(b)?.clone() ?? new THREE.Quaternion() }];
    });
    this.spine = ['hips', 'root', 'spine', 'chest'].flatMap((n) => {
      const t = clip.tracks.find((t) => t.name === `${bone(n)}.quaternion`);
      return t ? [(t as THREE.QuaternionKeyframeTrack).InterpolantFactoryMethodLinear(undefined as never)] : [];
    });
    for (let i = 0; i < 32; i++) this.mean.addScaledVector(this.attitude((clip.duration * i) / 32), 1 / 32);
    this.helpers = ['L', 'R'].flatMap((s) => {
      const upper = by.get(bone(`upperarm${s}`)), help = by.get(bone(`upperarmhelp${s}`));
      return upper && help ? [[help, upper] as [THREE.Bone, THREE.Bone]] : [];
    });
  }

  /** the chest's pitch, yaw and roll at `t` */
  private attitude(t: number) {
    const q = new THREE.Quaternion();
    for (const s of this.spine) q.multiply(new THREE.Quaternion().fromArray(s.evaluate(t) as unknown as number[]).normalize());
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    return new THREE.Vector3(e.x, e.y, e.z);
  }

  /** how the chest is off its average now: pitch, yaw, roll */
  chest() {
    return this.attitude(this.time).sub(this.mean);
  }

  /** after the arms have been posed: `posed` false where nothing else has set the bones this frame */
  apply(dt: number, posed = true) {
    this.time = (this.time + dt) % this.clip.duration;
    // each arm as one: by the furthest any of its long bones is from rest
    const taken: Record<string, number> = { L: 0, R: 0 };
    if (posed)
      for (const t of this.tracks) if (/^(upperarm|forearm|hand)/.test(shortBone(t.bone.name))) taken[t.side] = Math.max(taken[t.side]!, t.bone.quaternion.angleTo(t.neutral) / TAKEN);
    const q = new THREE.Quaternion();
    for (const t of this.tracks) {
      q.fromArray(t.at.evaluate(this.time) as unknown as number[]).normalize();
      if (posed) q.slerp(t.bone.quaternion, THREE.MathUtils.smoothstep(taken[t.side]!, 0, 1));
      t.bone.quaternion.copy(q);
    }
    for (const [help, upper] of this.helpers) help.quaternion.identity().slerp(upper.quaternion, 0.5);
  }

  /** the bones it drives, at rest again */
  reset() {
    for (const t of this.tracks) t.bone.quaternion.identity();
    for (const [help] of this.helpers) help.quaternion.identity();
  }
}

/** A clip's file: GLB, or FBX as Mixamo gives it (loaded only when asked for). */
export async function loadClip(name: string): Promise<Source> {
  const res = await fetch(asset(clipUrl(name)));
  if (!res.ok) throw new Error(`${clipUrl(name)}: ${res.status}`);
  return parseClip(name, await res.arrayBuffer());
}

export async function parseClip(name: string, data: ArrayBuffer): Promise<Source> {
  let scene: THREE.Object3D, clips: THREE.AnimationClip[];
  if (name.endsWith('.fbx')) {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    scene = new FBXLoader().parse(data, '');
    clips = scene.animations;
  } else {
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
    [scene, clips] = [gltf.scene, gltf.animations];
  }
  const clip = clips[0];
  if (!clip) throw new Error(`${name}: no animation in it`);
  return { scene, clip };
}
