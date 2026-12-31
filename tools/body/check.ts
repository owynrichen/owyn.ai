// The body's neck joint in numbers (docs/art/body-spec.md, section 12): the head and body GLBs joined and posed exactly as the client
// does it (src/body.ts), every face key at full weight in every head pose. Geometry only: no rendering, no textures.
// Usage: npx tsx tools/body/check.ts [head.glb] [body.glb]      exits 1 when a limit is missed
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { applyLook, growStrands, STRANDS_BY_TIER } from '../../src/strands.ts';
import { HAIR_LOOK } from '../../src/hairlook.ts';
import { joinBody, neckRing, parseBody, poseBody, skinHead, stillRing } from '../../src/body.ts';
import { STRAIGHT, TorsoRig } from '../../src/torso.ts';
import { eyesTo60 } from '../../src/eyespan.ts';
import { measureNeck } from '../../src/orbit-frame.ts';
import { loadMeshes } from '../lipsync/geom.ts';

const [headFile = 'public/models/head.glb', bodyFile = 'public/models/body.glb'] = process.argv.slice(2);
// (the last: the chest bent under the head too, degrees forward, to his left, his left side up)
const POSES: Array<[name: string, turn: number, nod: number, roll: number, chest?: [number, number, number]]> = [
  ['rest', 0, 0, 0], ['turn 25', 25, 0, 0], ['turn -25', -25, 0, 0], ['nod 15', 0, 15, 0], ['up 15', 0, -15, 0], ['turn 25 nod 15', 25, 15, 0], ['turn -25 up 15', -25, -15, 0], ['roll 8', 0, 0, 8],
  ['chest forward', 0, 0, 0, [13, 0, 0]], ['chest back', 0, 0, 0, [-8, 0, 0]], ['reclined', 5, 5, 0, [-18, 4, -2]], ['chest turned and tipped', 0, 5, 0, [3, 20, 6]], ['against it', 12, 0, -3, [3, -13, 6]],
];

const plain = await loadMeshes(headFile);
let root: THREE.Object3D = plain.get('head')!;
while (root.parent) root = root.parent;
const eye = (n: string) => new THREE.Box3().setFromObject(plain.get(n)!).getCenter(new THREE.Vector3());
const [l, r] = [eye('eye-L'), eye('eye-R')];
const eyeMid = l.clone().add(r).multiplyScalar(0.5), unit = (l.distanceTo(r) * eyesTo60(plain.get('head'))) / 60;
// how far the keys move the edge as the file has them
const worst = (m: THREE.Mesh, pts: number[]) => {
  let out = ['', 0] as [string, number];
  for (const [k, i] of Object.entries(m.morphTargetDictionary!)) {
    const a = m.geometry.morphAttributes.position![i]!, s = m.matrixWorld.getMaxScaleOnAxis() / unit;
    const d = Math.max(...pts.map((v) => Math.hypot(a.getX(v), a.getY(v), a.getZ(v)))) * s;
    if (d > out[1]) out = [k, d];
  }
  return out;
};

const set = growStrands(plain.get('head')!, plain.get('facial-hair'), STRANDS_BY_TIER.high);
const edge = neckRing(plain.get('head')!)!;
if (!edge) throw new Error('this head has no neck edge a body fits');
const asBuilt = worst(plain.get('head')!, edge.flat());
stillRing(root, unit);
const pivot = new THREE.Group(), holder = new THREE.Group(), bone = new THREE.Bone(), scene = new THREE.Scene();
pivot.add(holder);
holder.add(bone);
scene.add(pivot);
const head = skinHead(root, bone)!;
holder.add(root);
scene.updateMatrixWorld(true);
head.bind(head.skeleton, head.matrixWorld.clone());
const { neck } = measureNeck(head);
holder.position.copy(neck).negate();
pivot.position.copy(neck);
scene.updateMatrixWorld(true);
const buf = readFileSync(bodyFile);
const body = joinBody(await parseBody(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) as ArrayBuffer), head, bone, eyeMid, unit);
if (!body) throw new Error('the body does not fit this head');
scene.add(body.group);

const v = new THREE.Vector3(), w = new THREE.Vector3();
const world = (m: THREE.Mesh) => {
  const n = m.geometry.getAttribute('position').count, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).toArray(out, 3 * i);
  return out;
};
const torso = new TorsoRig(body.skeleton.bones);
const pose = (turn: number, nod: number, roll: number, [pitch, yaw, tip]: [number, number, number] = [0, 0, 0]) => {
  const d = THREE.MathUtils.degToRad;
  pivot.rotation.set(d(nod), d(turn), d(roll), 'YXZ');
  pivot.position.copy(neck);
  torso.pose({ ...STRAIGHT, pitch: d(pitch), yaw: d(yaw), roll: d(tip) });
  scene.updateMatrixWorld(true);
  poseBody(body, pivot, neck, new THREE.Quaternion());
  scene.updateMatrixWorld(true);
  body.skeleton.update();
};
const order = body.skin.geometry.getAttribute('_ring');
const mine = Array.from({ length: order.count }, (_, i) => i).filter((i) => Math.round(order.getX(i)));
const gapOf = () => {
  const pts = edge.map((q) => q.map((i) => head.getVertexPosition(i, v.clone()).applyMatrix4(head.matrixWorld)));
  return Math.max(...mine.map((i) => {
    body.skin.getVertexPosition(i, v).applyMatrix4(body.skin.matrixWorld);
    return Math.min(...pts.map((q) => Math.max(...q.map((p) => p.distanceTo(v)))));
  })) / unit;
};

/** cross-sections of the bending part: the volume between the head's lowest rigid points and the collar, from the closed surface's flux */
const joint = (() => {
  const tri: Array<[0 | 1, number]> = [];
  const hw = head.geometry.getAttribute('skinWeight'), hs = head.geometry.getAttribute('skinIndex'), hi = head.geometry.index!;
  const iHead = body.skeleton.bones.indexOf(bone);
  const bends = (i: number) => !(hs.getX(i) === iHead && hw.getX(i) > 0.999);
  for (let t = 0; t < hi.count; t++) if ([0, 1, 2].some((k) => bends(hi.getX(t - (t % 3) + k)))) tri.push([0, hi.getX(t)]);
  const bi = body.skin.geometry.index!;
  // the arms' skin is no part of the neck
  const p = world(body.skin);
  for (let t = 0; t < bi.count; t++) if ([0, 1, 2].every((k) => Math.abs(p[3 * bi.getX(t - (t % 3) + k)]! - eyeMid.x) < 130 * unit)) tri.push([1, bi.getX(t)]);
  return tri;
})();
const measure = (P: [Float32Array, Float32Array]) => {
  const at = (k: number, o: THREE.Vector3) => o.fromArray(P[joint[k]![0]], 3 * joint[k]![1]);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const len: number[] = [], areas: number[] = [], nrm: THREE.Vector3[] = [];
  for (let t = 0; t < joint.length; t += 3) {
    at(t, a); at(t + 1, b); at(t + 2, c);
    len.push(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    areas.push(n.length());
    nrm.push(n.normalize());
  }
  return { len, areas, nrm };
};
/** girth-like size: mean distance of the ring's points from their middle */
const ringSize = (P: Float32Array) => {
  const q = edge.map((e) => new THREE.Vector3().fromArray(P, 3 * e[0]!)), m = q.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(q.length);
  return q.reduce((s, p) => s + p.distanceTo(m), 0) / q.length;
};

pose(0, 0, 0);
const restHead = world(head), restSkin = world(body.skin), rest = measure([restHead, restSkin]), size0 = ringSize(restHead);
const keys = Object.keys(head.morphTargetDictionary!);
// what of the head is not rigid any more, and whether hair hangs on it
const wt = head.geometry.getAttribute('skinWeight'), ix = head.geometry.getAttribute('skinIndex'), iHead = body.skeleton.bones.indexOf(bone);
const loose = Array.from({ length: wt.count }, (_, i) => i).filter((i) => !(ix.getX(i) === iHead && wt.getX(i) > 0.999));
const looseSet = new Set(loose);
let rooted = 0;
if (set) {
  const mod = new Float32Array(3 * set.count);
  applyLook(set, { ...HAIR_LOOK, beardNeckline: 60 }, set.count, mod);
  for (let i = 0; i < set.count; i++) if (mod[3 * i + 1] && [0, 1, 2].some((k) => looseSet.has(set.verts[set.tri[3 * i + k]!]!))) rooted++;
}
const beard = head.geometry.getAttribute('_beard');
const shells = beard ? loose.filter((i) => beard.getX(i) > 0).length : 0;

/**
 * Skin through the shirt (mm): each neck point near the cloth, against the closest place on it. Closest places on the neck hole's edge
 * don't count (skin above the collar), and the band is left out: its inner side faces the neck.
 */
const poke = (() => {
  const band = body.shirt.geometry.getAttribute('_band'), idx = body.shirt.geometry.index!;
  const tris: number[] = [], open = new Map<string, [number, number]>();
  for (let t = 0; t < idx.count; t += 3) {
    const q = [0, 1, 2].map((k) => idx.getX(t + k));
    if (q.some((i) => band.getX(i) > 0.5)) continue;
    tris.push(...q);
    q.forEach((i, k) => {
      const j = q[(k + 1) % 3]!, id = `${Math.min(i, j)},${Math.max(i, j)}`;
      if (!open.delete(id)) open.set(id, [i, j]);
    });
  }
  const near = Array.from({ length: restSkin.length / 3 }, (_, i) => i).filter((i) => Math.abs(restSkin[3 * i]! - eyeMid.x) < 130 * unit);
  return () => {
    const S = world(body.shirt), out = { mm: 0, where: '' }, hit = new THREE.Vector3(), best = new THREE.Vector3(), n = new THREE.Vector3();
    const at = (i: number) => new THREE.Vector3().fromArray(S, 3 * i);
    const faces = Array.from({ length: tris.length / 3 }, (_, t) => new THREE.Triangle(at(tris[3 * t]!), at(tris[3 * t + 1]!), at(tris[3 * t + 2]!)));
    const rim = [...open.values()].map(([i, j]) => new THREE.Line3(at(i), at(j)));
    for (const [name, P, only] of [['head', world(head), loose], ['neck', world(body.skin), near]] as const) {
      for (const i of only) {
        v.fromArray(P, 3 * i);
        let d = 15 * unit, f: THREE.Triangle | null = null;
        for (const t of faces) {
          if (t.a.distanceTo(v) > 45 * unit) continue;
          t.closestPointToPoint(v, hit);
          if (hit.distanceTo(v) < d) [d, f] = [hit.distanceTo(v), (best.copy(hit), t)];
        }
        if (!f || rim.some((l) => l.closestPointToPoint(best, true, hit).distanceTo(best) < 0.5 * unit)) continue;
        const side = w.copy(v).sub(best).dot(f.getNormal(n)) / unit;
        if (side > out.mm) Object.assign(out, { mm: side, where: `${name} ${[v.x - eyeMid.x, v.y - eyeMid.y, v.z - eyeMid.z].map((c) => Math.round(c / unit)).join(',')}` });
      }
    }
    return out;
  };
})();

console.log(`head ${headFile}: keys move the edge by up to ${asBuilt[1].toFixed(2)} mm (${asBuilt[0]}); after the client's fade ${worst(head, edge.flat())[1].toFixed(4)} mm`);
console.log(`points of the head that bend: ${loose.length} of ${wt.count}; beard shell points among them ${shells}, beard strands rooted on them (neckline at its lowest) ${rooted}`);
let bad = shells + rooted;
for (const [name, turn, nod, roll, chest] of POSES) {
  pose(turn, nod, roll, chest);
  let gap = 0, key = 'rest';
  for (const k of ['', ...keys]) {
    head.morphTargetInfluences!.fill(0);
    if (k) head.morphTargetInfluences![head.morphTargetDictionary![k]!] = 1;
    const g = gapOf();
    if (g > gap) [gap, key] = [g, k || 'rest'];
  }
  head.morphTargetInfluences!.fill(0);
  const H = world(head), M = measure([H, world(body.skin)]);
  // everything that is not in the bending part: where the plain, rigid head would be
  let rigid = 0;
  for (let i = 0; i < restHead.length / 3; i++) {
    if (looseSet.has(i)) continue;
    v.fromArray(restHead, 3 * i).applyMatrix4(bone.matrixWorld);
    rigid = Math.max(rigid, v.distanceTo(w.fromArray(H, 3 * i)) / unit);
  }
  const ratio = M.len.map((x, i) => x / rest.len[i]!).sort((a, b) => a - b), q = (f: number) => ratio[Math.floor(f * (ratio.length - 1))]!.toFixed(2);
  const flipped = M.nrm.filter((n, i) => n.dot(w.copy(rest.nrm[i]!).applyQuaternion(pivot.quaternion)) < 0 && n.dot(rest.nrm[i]!) < 0).length;
  const p = poke();
  bad += Number(gap > 0.05) + Number(rigid > 0.05) + Number(p.mm > 0.5) + flipped;
  console.log(`${name.padEnd(15)} gap ${gap.toFixed(4)} mm (${key})  rigid part off ${rigid.toFixed(4)}  edges x${q(0.01)}..x${q(0.99)}  area ${(M.areas.reduce((a, b) => a + b, 0) / rest.areas.reduce((a, b) => a + b, 0)).toFixed(3)}  ring size ${(ringSize(H) / size0).toFixed(3)}  flipped ${flipped}  through the shirt ${p.mm.toFixed(1)} mm ${p.where}`);
}
process.exit(bad ? 1 : 0);
