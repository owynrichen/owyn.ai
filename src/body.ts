// The upper body under the head (docs/art/body-spec.md; automatic in modelled rooms). A separate GLB with the skeleton
// (tools/blender/body_build.py: `body` = neck and arms, `shirt`, and the
// hands with their forearms once per quality tier) is joined to whichever head is shown:
//  - the head mesh is skinned, but every point above the beard's edge and the nape's hair stays fixed to the head bone, so hair,
//    beard and eyes hang from the head exactly as without a body;
//  - each neck point below gets a share of the head's movement (1 at the beard, 0 under the collar), worked out over both
//    meshes as one surface. The points of the head's open edge have the same place, share, bones and normal on both sides,
//    so they cannot separate.
// Everything here is plain geometry; src/avatar.ts loads, poses and lights it.
import { asset } from './assets';
import * as THREE from 'three';
import { bone as rigBone } from './rig';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const BODY_URL = '/models/body.glb';

export async function fetchBody(url = BODY_URL): Promise<ArrayBuffer> {
  const res = await fetch(asset(url));
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) throw new Error('no GLB at ' + url);
  return res.arrayBuffer();
}

/** A fresh copy of the body each time: joining changes it. */
export const parseBody = async (data: ArrayBuffer) => (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.slice(0), '')).scene;

/** how much of the head's turn the neck bone takes */
export const NECK_PART = 0.4;
/** mm (eyes 60 mm apart): keys fade out toward the ring over FADE, the body meets the ring over SNAP, points above KEEP below the eyes never bend */
const FADE = 25, SNAP = 30, KEEP = 90;
/** points of the ring: heads from another mesh have no body */
export const RING = 54;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

/** World positions of a mesh at rest. */
function worldRest(mesh: THREE.Mesh) {
  const p = mesh.geometry.getAttribute('position'), v = new THREE.Vector3(), out = new Float32Array(3 * p.count);
  for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
  return out;
}

/** Points at the same place as one: which welded point each vertex is, and how many there are. */
function weld(p: Attr) {
  const seen = new Map<string, number>();
  const of = Int32Array.from({ length: p.count }, (_, i) => {
    const k = `${p.getX(i)},${p.getY(i)},${p.getZ(i)}`;
    return seen.get(k) ?? (seen.set(k, seen.size), seen.size - 1);
  });
  return { of, count: seen.size };
}

function trianglesOf(mesh: THREE.Mesh, of: Int32Array) {
  const idx = mesh.geometry.index!;
  return Int32Array.from({ length: idx.count }, (_, i) => of[idx.getX(i)]!);
}

/** The head's lower open edge in order, as the vertices at each point; null if it isn't the usual one. `at`: world positions. */
export function neckRing(mesh: THREE.Mesh, at = worldRest(mesh)): number[][] | null {
  const { of, count } = weld(mesh.geometry.getAttribute('position'));
  const tris = trianglesOf(mesh, of);
  const uses = new Map<number, number>();
  for (let t = 0; t < tris.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = tris[t + e]!, b = tris[t + ((e + 1) % 3)]!;
      if (a !== b) uses.set(Math.min(a, b) * count + Math.max(a, b), (uses.get(Math.min(a, b) * count + Math.max(a, b)) ?? 0) + 1);
    }
  const next = new Map<number, number[]>();
  for (const [k, n] of uses) {
    if (n !== 1) continue;
    const a = Math.floor(k / count), b = k % count;
    for (const [x, y] of [[a, b], [b, a]] as const) next.set(x, [...(next.get(x) ?? []), y]);
  }
  const verts: number[][] = Array.from({ length: count }, () => []);
  of.forEach((w, i) => verts[w]!.push(i));
  let best: number[] | null = null, low = Infinity;
  const seen = new Set<number>();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = [s];
    seen.add(s);
    for (;;) {
      const n = next.get(loop.at(-1)!)!.find((k) => !seen.has(k));
      if (n === undefined) break;
      seen.add(n);
      loop.push(n);
    }
    const y = loop.reduce((a, w) => a + at[3 * verts[w]![0]! + 1]!, 0) / loop.length;
    if (loop.length === RING && y < low) [best, low] = [loop, y];
  }
  return best && best.map((w) => verts[w]!);
}

/** Fades every face key to nothing at the neck's edge, on the head and its beard cards: the body there stands still. */
export function stillRing(root: THREE.Object3D, unit: number) {
  root.updateMatrixWorld(true);
  const head = root.getObjectByName('head') as THREE.Mesh | undefined;
  if (!head?.isMesh) return false;
  const at = worldRest(head), ring = neckRing(head, at);
  if (!ring) return false;
  const pts = ring.map((v) => new THREE.Vector3().fromArray(at, 3 * v[0]!)), p = new THREE.Vector3();
  const done = new Set<Attr>();
  for (const name of ['head', 'facial-hair']) {
    const mesh = root.getObjectByName(name) as THREE.Mesh | undefined;
    if (!mesh?.isMesh) continue;
    const w = worldRest(mesh);
    const near: Array<[number, number]> = [];
    for (let i = 0; i < w.length / 3; i++) {
      const d = Math.min(...pts.map((q) => q.distanceToSquared(p.fromArray(w, 3 * i)))) ** 0.5 / unit;
      if (d < FADE) near.push([i, d < 0.01 ? 0 : smooth(0, FADE, d)]);
    }
    for (const a of mesh.geometry.morphAttributes.position ?? []) {
      if (done.has(a)) continue;
      done.add(a);
      for (const [i, k] of near) a.setXYZ(i, a.getX(i) * k, a.getY(i) * k, a.getZ(i) * k);
    }
  }
  return true;
}

/** Replaces the `head` mesh by a skinned one that follows `bone` rigidly (before anything holds on to the mesh). */
export function skinHead(root: THREE.Object3D, bone: THREE.Bone): THREE.SkinnedMesh | null {
  const old = root.getObjectByName('head') as THREE.Mesh | undefined;
  if (!old?.isMesh || !old.parent) return null;
  const mesh = new THREE.SkinnedMesh(old.geometry, old.material);
  THREE.Mesh.prototype.copy.call(mesh, old, false);
  for (const c of [...old.children]) mesh.add(c);
  old.parent.add(mesh);
  old.removeFromParent();
  const n = old.geometry.getAttribute('position').count;
  old.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(4 * n), 4));
  old.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: 4 * n }, (_, i) => (i % 4 ? 0 : 1)), 4));
  // the same bounds as a plain mesh has (all keys at once): framing and culling don't change
  old.geometry.computeBoundingBox();
  old.geometry.computeBoundingSphere();
  mesh.boundingBox = old.geometry.boundingBox!.clone();
  mesh.boundingSphere = old.geometry.boundingSphere!.clone();
  mesh.bind(new THREE.Skeleton([bone], [new THREE.Matrix4()]), new THREE.Matrix4());
  return mesh;
}

/** Fits ring b's points to ring a's: b's index for each point of a (both in order, any start, either way round). */
export function matchRings(a: THREE.Vector3[], b: THREE.Vector3[]): number[] {
  const n = a.length;
  const mean = (l: THREE.Vector3[]) => l.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(n);
  const d = mean(b).sub(mean(a)), p = new THREE.Vector3();
  let best: number[] = [], least = Infinity;
  for (const dir of [1, -1])
    for (let s = 0; s < n; s++) {
      const of = a.map((_, i) => (((s + dir * i) % n) + n) % n);
      const e = a.reduce((t, q, i) => t + p.copy(b[of[i]!]!).sub(d).distanceToSquared(q), 0);
      if (e < least) [best, least] = [of, e];
    }
  return best;
}

/** Smooth values on a mesh graph with some points fixed: each free one is the mean of its neighbours, near ones counting more. */
export function spread(edges: Array<[number, number, number]>, value: Float32Array, fixed: Uint8Array, rounds = 500) {
  const free = [...fixed.keys()].filter((i) => !fixed[i]);
  const near = new Map<number, Array<[number, number]>>(free.map((i) => [i, []]));
  for (const [a, b, w] of edges) {
    near.get(a)?.push([b, w]);
    near.get(b)?.push([a, w]);
  }
  for (let r = 0; r < rounds; r++) {
    let move = 0;
    for (const i of free) {
      let s = 0, t = 0;
      for (const [j, w] of near.get(i)!) {
        s += w * value[j]!;
        t += w;
      }
      if (!t) continue;
      const v = s / t;
      move = Math.max(move, Math.abs(v - value[i]!));
      value[i] = v;
    }
    if (move < 1e-5) break;
  }
  return value;
}

/** Bones and weights of a point with share `s` of the head's movement, on top of its own `base` weights; the four largest. */
export function neckWeights(s: number, base: ArrayLike<number>, neck: number, head: number): Array<[number, number]> {
  const h = Math.max(0, (s - NECK_PART) / (1 - NECK_PART)), n = s < NECK_PART ? s / NECK_PART : 1 - h;
  const w = Array.from(base, (v) => v * (1 - h - n));
  w[neck]! += n;
  w[head]! += h;
  const top = w.map((v, i) => [i, v] as [number, number]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4).filter(([, v]) => v > 1e-6);
  const sum = top.reduce((a, [, v]) => a + v, 0);
  return top.map(([i, v]) => [i, v / sum]);
}

/** the hands' meshes in the GLB, by quality tier; a body without them has none */
export const HANDS = { high: 'hands', mid: 'hands-mid', low: 'hands-low' } as const;

export type BodyParts = { group: THREE.Group; skin: THREE.SkinnedMesh; shirt: THREE.SkinnedMesh; hands: Partial<Record<keyof typeof HANDS, THREE.SkinnedMesh>>; skeleton: THREE.Skeleton; neck: THREE.Bone; neckRest: THREE.Matrix4; /** the chest at rest, undone */ chestBack: THREE.Matrix4; ring: number[][]; shares: Float32Array };

/**
 * Joins a freshly parsed body GLB to a head at rest (its head bone at the identity). `unit`: metres per face mm, `eyeMid` between
 * the eyes. Returns null when they don't fit together; the head then stays as it is.
 */
export function joinBody(gltf: THREE.Object3D, head: THREE.SkinnedMesh, headBone: THREE.Bone, eyeMid: THREE.Vector3, unit: number): BodyParts | null {
  gltf.updateMatrixWorld(true);
  const skin = gltf.getObjectByName('body') as THREE.SkinnedMesh | undefined, shirt = gltf.getObjectByName('shirt') as THREE.SkinnedMesh | undefined;
  const headAt = worldRest(head), ring = neckRing(head, headAt);
  const order = skin?.geometry.getAttribute('_ring'), still = skin?.geometry.getAttribute('_still');
  if (!skin?.isSkinnedMesh || !shirt?.isSkinnedMesh || !ring || !order || !still) return null;
  const at = (a: Float32Array, i: number) => new THREE.Vector3().fromArray(a, 3 * i);
  const bones = skin.skeleton.bones, ids = Object.fromEntries(bones.map((b, i) => [b.name, i]));
  const [iNeck, iHead] = [ids[rigBone('neck')], ids[rigBone('head')]];
  if (iNeck === undefined || iHead === undefined) return null;

  // plain floats in the head mesh's own space, so the skin shader's pores and regions go on across the edge
  const toLocal = head.matrixWorld.clone().invert();
  const place = (mesh: THREE.SkinnedMesh) => {
    const rest = new Float32Array(3 * mesh.geometry.getAttribute('position').count), v = new THREE.Vector3();
    mesh.skeleton.update();
    for (let i = 0; i < rest.length / 3; i++) mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).toArray(rest, 3 * i);
    return rest;
  };
  const pos = place(skin), cloth = place(shirt);
  shoulderWeights(skin, pos, eyeMid, unit, bones);
  shoulderWeights(shirt, cloth, eyeMid, unit, bones);
  const hands = Object.entries(HANDS).flatMap(([tier, name]) => {
    const mesh = gltf.getObjectByName(name) as THREE.SkinnedMesh | undefined;
    return mesh?.isSkinnedMesh ? [{ tier, mesh, at: place(mesh) }] : [];
  });
  const mine: number[] = [];
  for (let i = 0; i < order.count; i++) if (Math.round(order.getX(i))) mine[Math.round(order.getX(i)) - 1] = i;
  if (mine.filter((i) => i !== undefined).length !== RING) return null;

  // onto this head: the whole body by the mean offset, then the edge exactly, fading out below
  const goal = ring.map((v) => at(headAt, v[0]!));
  const of = matchRings(mine.map((i) => at(pos, i)), goal);
  const off = mine.reduce((s, i, k) => s.add(goal[of[k]!]!).sub(at(pos, i)), new THREE.Vector3()).divideScalar(RING);
  for (const a of [pos, cloth, ...hands.map((h) => h.at)]) for (let i = 0; i < a.length; i++) a[i]! += off.getComponent(i % 3);
  const from = mine.map((i) => at(pos, i)), gap = from.map((p, k) => goal[of[k]!]!.clone().sub(p));
  const far = new Float32Array((2 * pos.length) / 3); // the nearest vertex of the head's edge, and mm to it
  for (let i = 0; i < pos.length / 3; i++) {
    const p = at(pos, i), d = new THREE.Vector3();
    let sum = 0, least = Infinity, which = 0;
    from.forEach((q, k) => {
      const r = q.distanceTo(p) / unit;
      if (r < least) [least, which] = [r, ring[of[k]!]![0]!];
      const w = 1 / Math.max(r, 1e-3) ** 4;
      d.addScaledVector(gap[k]!, w);
      sum += w;
    });
    far.set([which, least], 2 * i);
    p.addScaledVector(d, (1 - smooth(0, SNAP, least)) / sum).toArray(pos, 3 * i);
  }
  mine.forEach((i, k) => goal[of[k]!]!.toArray(pos, 3 * i));

  // ---- shares over the head's neck and the body's as one surface
  const hw = weld(head.geometry.getAttribute('position')), tris = trianglesOf(head, hw.of);
  const total = hw.count + pos.length / 3;
  const where = new Float32Array(3 * total), value = new Float32Array(total), fixed = new Uint8Array(total);
  const base: Array<Float32Array | null> = Array(total).fill(null);
  const beard = head.geometry.getAttribute('_beard');
  const nodeOf = Int32Array.from({ length: pos.length / 3 }, (_, i) => hw.count + i);
  mine.forEach((i, k) => (nodeOf[i] = hw.of[ring[of[k]!]![0]!]!));
  hw.of.forEach((w, i) => {
    where.set(headAt.subarray(3 * i, 3 * i + 3), 3 * w);
    value[w] = 1;
    if (headAt[3 * i + 1]! > eyeMid.y - KEEP * unit) fixed[w] = 1;
  });
  for (let t = 0; beard && t < tris.length; t += 3) {
    const v = [0, 1, 2].map((k) => head.geometry.index!.getX(t + k));
    if (v.some((i) => beard.getX(i) > 0)) for (let k = 0; k < 3; k++) fixed[tris[t + k]!] = 1;
  }
  const si = skin.geometry.getAttribute('skinIndex'), sw = skin.geometry.getAttribute('skinWeight');
  nodeOf.forEach((n, i) => {
    where.set(pos.subarray(3 * i, 3 * i + 3), 3 * n);
    const b = new Float32Array(bones.length);
    for (let k = 0; k < 4; k++) b[si.getComponent(i, k)]! += sw.getComponent(i, k);
    base[n] = b;
    if (still.getX(i) > 0.99) [value[n], fixed[n]] = [0, 1];
  });
  const joined = [...tris, ...Array.from({ length: skin.geometry.index!.count }, (_, i) => nodeOf[skin.geometry.index!.getX(i)]!)];
  const edges = new Map<number, [number, number, number]>();
  for (let t = 0; t < joined.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = joined[t + e]!, b = joined[t + ((e + 1) % 3)]!;
      if (a === b || (fixed[a] && fixed[b])) continue;
      const k = Math.min(a, b) * total + Math.max(a, b);
      if (!edges.has(k)) edges.set(k, [a, b, 1 / Math.max(at(where, a).distanceTo(at(where, b)), 1e-5)]);
    }
  spread([...edges.values()], value, fixed);
  const shares = value.map((v) => smooth(0, 1, v));
  nodeOf.forEach((n, i) => (shares[n]! *= 1 - smooth(0, 1, still.getX(i))));

  // the head's own points have no weights below the neck: they take the nearest edge point's
  const edgeNodes = mine.map((i) => nodeOf[i]!);
  const baseAt = (n: number) =>
    base[n] ?? base[edgeNodes.reduce((a, b) => (at(where, b).distanceToSquared(at(where, n)) < at(where, a).distanceToSquared(at(where, n)) ? b : a))]!;
  const rigid: Array<[number, number]> = [[iHead, 1]];
  const setWeights = (g: THREE.BufferGeometry, node: Int32Array) => {
    const idx = new Uint16Array(4 * node.length), wt = new Float32Array(4 * node.length);
    const cache = new Map<number, Array<[number, number]>>();
    node.forEach((n, i) => {
      let w = cache.get(n);
      if (!w) cache.set(n, (w = shares[n]! >= 1 ? rigid : neckWeights(shares[n]!, baseAt(n), iNeck, iHead)));
      w.forEach(([b, v], k) => {
        idx[4 * i + k] = b;
        wt[4 * i + k] = v;
      });
    });
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
  };
  setWeights(head.geometry, hw.of);
  setWeights(skin.geometry, nodeOf);

  // ---- one skeleton: the head bone is the head's own pivot
  const group = new THREE.Group();
  group.name = 'body-rig';
  for (const b of bones) if (!(b.parent as THREE.Bone | null)?.isBone) {
    b.position.add(off);
    group.add(b);
  }
  bones[iHead]!.removeFromParent();
  bones[iHead] = headBone;
  group.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones, bones.map((b, i) => (i === iHead ? new THREE.Matrix4() : b.matrixWorld.clone().invert())));

  const local = (a: Float32Array) => {
    const v = new THREE.Vector3(), out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 3) v.fromArray(a, i).applyMatrix4(toLocal).toArray(out, i);
    return new THREE.BufferAttribute(out, 3);
  };
  for (const [mesh, a] of [[skin, pos], [shirt, cloth], ...hands.map((h) => [h.mesh, h.at] as const)] as const) {
    mesh.removeFromParent();
    mesh.geometry.setAttribute('position', local(a));
    mesh.geometry.deleteAttribute('normal'); // stored in bytes, too coarse to add up in
    mesh.geometry.computeVertexNormals();
    // a unit-length normal survives the head's (even) scale; three's own normal matrix handles the rest
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(head.matrixWorld);
    mesh.matrixWorldNeedsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    mesh.bind(skeleton, head.matrixWorld.clone());
  }
  evenNormals(head, ring, skin, mine, of);
  // which vertex of the head's edge is nearest, and how far (mm): its colour and shade go on below it (src/skin.ts bakeBody)
  skin.geometry.setAttribute('ringFar', new THREE.BufferAttribute(far, 2));
  head.bind(skeleton, head.matrixWorld.clone());
  return { group, skin, shirt, hands: Object.fromEntries(hands.map((h) => [h.tier, h.mesh])), skeleton, neck: bones[iNeck]!, neckRest: bones[iNeck]!.matrixWorld.clone(), chestBack: bones[iNeck]!.parent!.matrixWorld.clone().invert(), ring, shares: Float32Array.from(nodeOf, (n) => shares[n]!) };
}

/**
 * where weights are evened out, mm: below the eyes, out from the middle (the neck keeps its own), and near a shoulder joint:
 * further down the arm the seam with the hands' mesh would open
 */
const SHOULDERS = { below: 125, out: 50, near: 200, rounds: 30 };
/**
 * the collarbone's part of what the chest has over the shoulders: from this share of the way out to the joint to that, at most so
 * much, gone this far (mm) below the joint. As the CC0 base body has it (docs/art/body-rig-comparison.md)
 */
const GIRDLE = { from: 0.6, to: 1, most: 0.6, below: 70 };
/** how far down the upper arm its helper bone takes over from it, as a share of its length */
export const HELPED = [0.05, 0.6] as const;

/**
 * The generic body's weights make a shoulder that caves in when the arm is raised, and change from trunk to arm within a couple
 * of cm. Here, in the file's own pose: near the joint the upper arm's weight goes to a helper bone that turns half as far
 * (src/arms.ts), and then over shoulders, trapezius and armpits each point takes the mean of its neighbours, round by round, so
 * the line from neck to arm stays one smooth curve. Garments are weighted from the result (tools/wardrobe/fit.ts). `at`: the
 * mesh's points' world places.
 */
function shoulderWeights(mesh: THREE.SkinnedMesh, at: Float32Array, eyeMid: THREE.Vector3, unit: number, bones: THREE.Bone[]) {
  const id = (name: string) => bones.findIndex((b) => b.name === rigBone(name));
  const world = (i: number) => bones[i]!.getWorldPosition(new THREE.Vector3());
  const arms = ['L', 'R'].map((s) => ({ girdle: id(`clavicle${s}`), upper: id(`upperarm${s}`), help: id(`upperarmhelp${s}`), fore: id(`forearm${s}`) })).filter((a) => a.upper >= 0 && a.help >= 0 && a.fore >= 0);
  const chest = id('chest');
  if (!arms.length) return;
  const middle = (world(arms[0]!.upper).x + world(arms.at(-1)!.upper).x) / 2;
  const g = mesh.geometry, { of, count } = weld(new THREE.BufferAttribute(at, 3)), tris = trianglesOf(mesh, of);
  const near = Array.from({ length: count }, () => new Set<number>()), free = new Uint8Array(count);
  for (let t = 0; t < tris.length; t += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (a !== b) near[tris[t + a]!]!.add(tris[t + b]!);
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  let weights = Array.from({ length: count }, () => new Map<number, number>());
  const p = new THREE.Vector3();
  of.forEach((n, i) => {
    p.fromArray(at, 3 * i);
    const near = arms.some((a) => p.distanceTo(world(a.upper)) < SHOULDERS.near * unit);
    free[n] = near && p.y < eyeMid.y - SHOULDERS.below * unit && Math.abs(p.x - middle) > SHOULDERS.out * unit ? 1 : 0;
    const w = (weights[n] = new Map<number, number>());
    for (let k = 0; k < 4; k++) if (sw.getComponent(i, k)) w.set(si.getComponent(i, k), (w.get(si.getComponent(i, k)) ?? 0) + sw.getComponent(i, k));
    // the muscle between neck and shoulder hangs from the collarbone, more so the further out, or it stays behind as the shoulder rises
    const over = arms.find((a) => (p.x - middle) * (world(a.upper).x - middle) > 0), onChest = w.get(chest) ?? 0;
    if (over && onChest) {
      const joint = world(over.upper), out = Math.abs(p.x - middle) / Math.abs(joint.x - middle);
      const k = GIRDLE.most * smooth(GIRDLE.from, GIRDLE.to, out) * smooth(joint.y - GIRDLE.below * unit, joint.y, p.y);
      w.set(chest, onChest * (1 - k));
      w.set(over.girdle, (w.get(over.girdle) ?? 0) + onChest * k);
    }
    for (const a of arms) {
      const v = w.get(a.upper);
      if (!v) continue;
      const from = world(a.upper), along = world(a.fore).sub(from);
      const k = 1 - smooth(HELPED[0], HELPED[1], p.clone().sub(from).dot(along) / along.lengthSq());
      w.set(a.upper, v * (1 - k));
      w.set(a.help, v * k);
    }
  });
  for (let r = 0; r < SHOULDERS.rounds; r++)
    weights = weights.map((w, n) => {
      if (!free[n] || !near[n]!.size) return w;
      const out = new Map([...w].map(([b, v]) => [b, v / 2]));
      for (const j of near[n]!) for (const [b, v] of weights[j]!) out.set(b, (out.get(b) ?? 0) + v / 2 / near[n]!.size);
      return out;
    });
  const idx = new Uint16Array(4 * of.length), wt = new Float32Array(4 * of.length);
  of.forEach((n, i) => {
    const top = [...weights[n]!].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, [, v]) => s + v, 0);
    top.forEach(([b, v], k) => {
      idx[4 * i + k] = b;
      wt[4 * i + k] = v / sum;
    });
  });
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
}

/** The same normal on both sides of the edge (area weighted over both meshes), in every face key. */
function evenNormals(head: THREE.Mesh, ring: number[][], skin: THREE.Mesh, mine: number[], of: number[]) {
  const sums = ring.map(() => new THREE.Vector3());
  const add = (mesh: THREE.Mesh, point: Map<number, number>) => {
    const p = mesh.geometry.getAttribute('position'), idx = mesh.geometry.index!;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let t = 0; t < idx.count; t += 3) {
      const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const hit = v.map((i) => point.get(i)).filter((k) => k !== undefined);
      if (!hit.length) continue;
      a.fromBufferAttribute(p, v[0]!);
      b.fromBufferAttribute(p, v[1]!).sub(a);
      c.fromBufferAttribute(p, v[2]!).sub(a);
      b.cross(c);
      for (const k of hit) sums[k]!.add(b);
    }
  };
  add(head, new Map(ring.flatMap((v, k) => v.map((i) => [i, k] as const))));
  add(skin, new Map(mine.map((i, k) => [i, of[k]!])));
  const hn = head.geometry.getAttribute('normal'), sn = skin.geometry.getAttribute('normal');
  ring.forEach((v, k) => {
    const n = sums[k]!.normalize();
    for (const i of v) hn.setXYZ(i, n.x, n.y, n.z);
    // read back: the head's normals may be stored in bytes
    n.fromBufferAttribute(hn, v[0]!);
    const i = mine[of.indexOf(k)]!;
    sn.setXYZ(i, n.x, n.y, n.z);
  });
  hn.needsUpdate = true;
  for (const m of new Set(head.geometry.morphAttributes.normal ?? [])) for (const v of ring) for (const i of v) m.setXYZ(i, 0, 0, 0);
}

const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), move = new THREE.Vector3(), none = new THREE.Vector3();
const m0 = new THREE.Matrix4();
/** a turn `q` about the point `c`, then a move by `t` */
function about(out: THREE.Matrix4, c: THREE.Vector3, q: THREE.Quaternion, t: THREE.Vector3) {
  move.copy(c).applyQuaternion(q).negate().add(c).add(t);
  return out.compose(move, q, one);
}

/** Per frame: the whole body turned (`orbit`) about `centre` (the head's pivot at rest) and moved by `shift`. */
export function placeBody(b: BodyParts, centre: THREE.Vector3, orbit: THREE.Quaternion, shift = none) {
  b.group.matrixAutoUpdate = false;
  about(b.group.matrix, centre, orbit, shift);
  b.group.updateMatrixWorld(true);
}

/**
 * Then, with the hips and the spine posed: the head goes where the chest carries it, turned as `pivot` already is, and the neck
 * bone takes its part of what the head does beyond the chest. `pivot` comes in as if there were no body.
 */
export function poseNeck(b: BodyParts, pivot: THREE.Object3D, centre: THREE.Vector3) {
  const { neck } = b;
  neck.parent!.updateWorldMatrix(true, false);
  carried.multiplyMatrices(neck.parent!.matrixWorld, b.chestBack);
  const chest = qc.setFromRotationMatrix(carried), own = tv.copy(pivot.position).sub(centre), to = tw.copy(centre).applyMatrix4(carried);
  q0.copy(chest).invert().multiply(pivot.quaternion); // the head's own turn
  q1.identity().slerp(q0, NECK_PART).premultiply(chest);
  about(m0, centre, q1, move2.copy(to).sub(centre).addScaledVector(own, NECK_PART));
  pivot.position.copy(to).add(own);
  neck.matrixAutoUpdate = false;
  neck.matrix.copy(neck.parent!.matrixWorld).invert().multiply(m0).multiply(b.neckRest);
  neck.updateMatrixWorld(true);
}
const carried = new THREE.Matrix4(), qc = new THREE.Quaternion(), tv = new THREE.Vector3(), tw = new THREE.Vector3(), move2 = new THREE.Vector3();

/** Both, for a body whose spine stays as it is. */
export function poseBody(b: BodyParts, pivot: THREE.Object3D, centre: THREE.Vector3, orbit: THREE.Quaternion) {
  placeBody(b, centre, orbit);
  poseNeck(b, pivot, centre);
}
