// The fitting step of the wardrobe (docs/art/wardrobe.md): the head and body GLBs joined exactly as the page joins them
// (src/body.ts), in face mm (origin between the eyes, eyes 60 mm apart, +y up, +z forward). Garments, hats and glasses are
// built on what this returns, so a new head or body is followed by running tools/wardrobe/build.ts again.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { eyesTo60 } from '../../src/eyespan.ts';
import { joinBody, parseBody, skinHead, stillRing } from '../../src/body.ts';
import { measureNeck } from '../../src/orbit-frame.ts';
import { bone, shortBone } from '../../src/rig.ts';
import { loadMeshes, worldDelta, worldPos } from '../lipsync/geom.ts';

export type V = [number, number, number];
export type Tri = [number, number, number];
export type Surf = { P: V[]; F: Tri[] };

const TRUNK: [string, string | null][] = [['root', null], ['spine', 'root'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'], ['clavicle.L', 'chest'], ['upperarm.L', 'clavicle.L'], ['upperarmhelp.L', 'clavicle.L'], ['clavicle.R', 'chest'], ['upperarm.R', 'clavicle.R'], ['upperarmhelp.R', 'clavicle.R']];
// forearms, hands and fingers, as tools/blender/body_arms.py names them
const ARMS = ['L', 'R'].flatMap((s): [string, string][] => [
  [`forearm.${s}`, `upperarm.${s}`], [`twist.${s}`, `forearm.${s}`], [`hand.${s}`, `forearm.${s}`],
  ...['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap((f) => [1, 2, 3].map((i): [string, string] => [`${f}${i}.${s}`, i > 1 ? `${f}${i - 1}.${s}` : `hand.${s}`])),
]);
export const BONES = [...TRUNK, ...ARMS].map(([b]) => b);
export const PARENTS = [...TRUNK, ...ARMS].map(([, p]) => p);
/** the bones of a hand: nothing is worn that moves with them */
export const HAND_BONES = BONES.flatMap((b, i) => (/^(hand|thumb|index|middle|ring|pinky)/.test(b) ? [i] : []));
/** the bones an arm moves with */
export const ARM_BONES = BONES.flatMap((b, i) => (/^(upperarm|forearm|twist|hand|thumb|index|middle|ring|pinky)/.test(b) ? [i] : []));
// three.js drops the dots from node names
export const BONE_KEYS = BONES.map((b) => b.replace('.', ''));

/** the bones of the lower body (tools/blender/legs_build.py), hips first */
export const LEG_BONES = ['hips', 'thigh.L', 'shin.L', 'foot.L', 'toe.L', 'thigh.R', 'shin.R', 'foot.R', 'toe.R'];
export const LEG_PARENTS = [null, 'hips', 'thigh.L', 'shin.L', 'foot.L', 'hips', 'thigh.R', 'shin.R', 'foot.R'];
export type Legs = { form: Surf; W: number[][]; joints: Record<string, V>; floor: number };

/** the lower-body form, moved as the body is when it is joined to this head (`chest`: the joined chest bone, face mm) */
async function legsForm(file: string, bodyFile: string, mm: (a: ArrayLike<number>, i: number) => V, chest: V): Promise<Legs> {
  const bonesOf = (m: THREE.Mesh) => (m as THREE.SkinnedMesh).skeleton.bones;
  const at = (b: THREE.Object3D) => mm(b.getWorldPosition(new THREE.Vector3()).toArray(), 0);
  const mesh = (await loadMeshes(file)).get('legs')!;
  const was = at(bonesOf((await loadMeshes(bodyFile)).get('shirt')!).find((b) => b.name === bone('chest'))!);
  const off = chest.map((v, k) => v - was[k]!) as V;
  const moved = (p: V) => p.map((v, k) => v + off[k]!) as V;
  const pos = worldPos(mesh), idx = mesh.geometry.index!;
  const P = Array.from({ length: pos.length / 3 }, (_, i) => moved(mm(pos, i)));
  const si = mesh.geometry.getAttribute('skinIndex'), sw = mesh.geometry.getAttribute('skinWeight');
  const names = bonesOf(mesh).map((b) => shortBone(b.name));
  const keys = LEG_BONES.map((b) => b.replace('.', ''));
  const W = P.map((_, i) => {
    const w = new Array<number>(LEG_BONES.length).fill(0);
    for (let k = 0; k < 4; k++) if (sw.getComponent(i, k)) w[keys.indexOf(names[si.getComponent(i, k)]!)]! += sw.getComponent(i, k);
    return w;
  });
  return {
    form: { P, F: Array.from({ length: idx.count / 3 }, (_, t) => [0, 1, 2].map((k) => idx.getX(3 * t + k)) as Tri) },
    W,
    joints: Object.fromEntries(bonesOf(mesh).map((b) => [shortBone(b.name), moved(at(b))])),
    floor: Math.min(...P.map((p) => p[1])),
  };
}

export async function fit(headFile = 'public/models/head.glb', bodyFile = 'public/models/body.glb', legsFile = 'tools/wardrobe/legs-form.glb') {
  const meshes = await loadMeshes(headFile);
  let root: THREE.Object3D = meshes.get('head')!;
  while (root.parent) root = root.parent;
  const centre = (n: string) => new THREE.Box3().setFromObject(meshes.get(n)!).getCenter(new THREE.Vector3());
  const [l, r] = [centre('eye-L'), centre('eye-R')];
  const eyeMid = l.clone().add(r).multiplyScalar(0.5), unit = (l.distanceTo(r) * eyesTo60(meshes.get('head'))) / 60;
  const mm = (a: ArrayLike<number>, i: number): V => [(a[3 * i]! - eyeMid.x) / unit, (a[3 * i + 1]! - eyeMid.y) / unit, (a[3 * i + 2]! - eyeMid.z) / unit];
  const surf = (m: THREE.Mesh, pos = worldPos(m)): Surf => {
    const idx = m.geometry.index!;
    return { P: Array.from({ length: pos.length / 3 }, (_, i) => mm(pos, i)), F: Array.from({ length: idx.count / 3 }, (_, t) => [0, 1, 2].map((k) => idx.getX(3 * t + k)) as Tri) };
  };
  const head = surf(meshes.get('head')!);
  const eyes = ['eye-L', 'eye-R'].map((n) => surf(meshes.get(n)!));
  const headMesh = meshes.get('head')!;
  /** the head with one face key at full weight */
  const keyed = (key: string): V[] => {
    const d = worldDelta(headMesh, key);
    return d ? head.P.map((p, i) => [p[0] + d[3 * i]! / unit, p[1] + d[3 * i + 1]! / unit, p[2] + d[3 * i + 2]! / unit]) : head.P;
  };
  const keys = Object.keys(headMesh.morphTargetDictionary ?? {});

  const scalpAttr = headMesh.geometry.getAttribute('_shellscalp');
  const scalp = head.P.map((_, i) => (scalpAttr ? scalpAttr.getX(i) : 0));

  // ---- the body, joined as in the client
  stillRing(root, unit);
  const pivot = new THREE.Group(), holder = new THREE.Group(), headBone = new THREE.Bone(), scene = new THREE.Scene();
  pivot.add(holder);
  holder.add(headBone);
  scene.add(pivot);
  const skinned = skinHead(root, headBone)!;
  holder.add(root);
  scene.updateMatrixWorld(true);
  skinned.bind(skinned.skeleton, skinned.matrixWorld.clone());
  const { neck } = measureNeck(skinned);
  holder.position.copy(neck).negate();
  pivot.position.copy(neck);
  scene.updateMatrixWorld(true);
  const buf = readFileSync(bodyFile);
  const body = joinBody(await parseBody(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) as ArrayBuffer), skinned, headBone, eyeMid, unit);
  if (!body) throw new Error('the body does not fit this head');
  scene.add(body.group);
  scene.updateMatrixWorld(true);
  body.skeleton.update();
  const names = body.skeleton.bones.map((b) => (b === headBone ? 'head' : shortBone(b.name)));
  const rest = (m: THREE.SkinnedMesh) => {
    const v = new THREE.Vector3(), n = m.geometry.getAttribute('position').count, out = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).toArray(out, 3 * i);
    const si = m.geometry.getAttribute('skinIndex'), sw = m.geometry.getAttribute('skinWeight');
    const W = Array.from({ length: n }, (_, i) => {
      const w = new Array<number>(BONES.length).fill(0);
      for (let k = 0; k < 4; k++) w[BONE_KEYS.indexOf(names[si.getComponent(i, k)]!)]! += sw.getComponent(i, k);
      return w;
    });
    return { ...surf(m, out), W };
  };
  const shirt = rest(body.shirt), neckAndArms = rest(body.skin);
  // the hands' meshes start half way down the forearm: one skin with the rest, for the sleeves
  const hand = body.hands.high ? rest(body.hands.high) : { P: [] as V[], F: [] as Tri[], W: [] as number[][] };
  const n0 = neckAndArms.P.length;
  // (the two are quantised each on its own: their shared edge is made the same again)
  const seam = hand.P.map((p) => neckAndArms.P.find((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.6) ?? p);
  const skin = { P: [...neckAndArms.P, ...seam], F: [...neckAndArms.F, ...hand.F.map((t) => t.map((i) => i + n0) as Tri)], W: [...neckAndArms.W, ...hand.W] };
  const band = body.shirt.geometry.getAttribute('_band');
  const bones = Object.fromEntries(body.skeleton.bones.map((b, i) => [names[i]!, b === headBone ? [0, 0, 0] as V : mm(b.getWorldPosition(new THREE.Vector3()).toArray(), 0)]));
  const legs = await legsForm(legsFile, bodyFile, mm, bones.chest!);
  // the bone names as the GLB writes them (three.js drops the dots)
  return { joined: { body, skinned, bone: headBone, eyeMid }, unit, eyeMid: eyeMid.toArray() as V, neck: neck.toArray() as V, head, scalp, eyes, keys, keyed, shirt, skin, band: Array.from({ length: shirt.P.length }, (_, i) => band.getX(i)), boneAt: bones, boneNames: names, legs };
}
