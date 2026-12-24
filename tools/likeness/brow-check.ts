// Do the client's brow and lash strands (src/brows.ts) stay on the face and out of the eyes? Geometry only: no rendering,
// no photos. For every face key at full weight, plus blinks combined with them:
//   sunk / lift  how far a brow hair goes under the skin, and how far its middle floats above it (mm, worst 1 %)
//   eye          how deep a lash gets into the eyeball (mm, worst hair; 0 = clear)
//   lid          share of upper lashes whose outer half lies under the skin (%)
// Usage: npx tsx tools/likeness/brow-check.ts public/models/<id>.glb [--all]   (exits 1 past the limits below)
import * as THREE from 'three';
import { loadMeshes } from '../lipsync/geom.ts';
import { growBrows } from '../../src/brows.ts';
import { KIND, RootMorph } from '../../src/strands.ts';

const LIMIT = { sunk: 1.25, lift: 1.5, eye: 0.2, lid: 6 };
const file = process.argv[2] ?? 'public/models/head.glb';
const meshes = await loadMeshes(file), head = meshes.get('head')!;
const eyes = ['eye-L', 'eye-R'].map((n) => meshes.get(n)!);
const centre = eyes.map((e) => head.worldToLocal(e.getWorldPosition(new THREE.Vector3())));
const mm = 1000 * head.scale.x;
const radius = eyes.map((e) => {
  e.geometry.computeBoundingBox();
  const b = e.geometry.boundingBox!.clone().applyMatrix4(e.matrixWorld);
  return ((b.max.x - b.min.x) / 2) * 1000;
});
const set = growBrows(head, meshes.get('facial-hair'), centre);
if (!set) throw new Error('no brows or lashes on this head');
const morph = new RootMorph(head, set);
const idx = head.geometry.index!, pos = head.geometry.getAttribute('position'), moves = head.geometry.morphAttributes.position!;
const names = Object.keys(head.morphTargetDictionary!);
// skin triangles around the eyes and brows
const tris: number[] = [];
for (let t = 0; t < idx.count; t += 3) {
  const p = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(t));
  if (p.z > centre[0]!.z - 25 / mm && centre.some((c) => c.distanceTo(p) * mm < 48)) tris.push(t);
}
const vs = [...new Set(tris.flatMap((t) => [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)]))];
const P = new Float32Array(3 * pos.count);
const CELL = 4 / mm;

const both = (k: string) => [`${k}Left`, `${k}Right`];
const poses: Array<[string, Record<string, number>]> = [['(rest)', {}], ...names.map((n) => [n, { [n]: 1 }] as [string, Record<string, number>])];
const mix = (label: string, ...ks: string[]) => poses.push([label, Object.fromEntries(ks.map((k) => [k, 1]))]);
mix('blink', ...both('eyeBlink'));
mix('blink + raise', ...both('eyeBlink'), 'browInnerUp', ...both('browOuterUp'));
mix('blink + frown', ...both('eyeBlink'), ...both('browDown'));
mix('raise', 'browInnerUp', ...both('browOuterUp'));
mix('wide + raise', ...both('eyeWide'), 'browInnerUp', ...both('browOuterUp'));
mix('squint + frown', ...both('eyeSquint'), ...both('browDown'));
poses.push(['half blink', Object.fromEntries(both('eyeBlink').map((k) => [k, 0.5]))]);

let failed = false;
const rows = poses.map(([label, on]) => {
  const w = names.map((n) => on[n] ?? 0);
  morph.update(w);
  for (const v of vs) for (let k = 0; k < 3; k++) P[3 * v + k] = pos.getComponent(v, k) + w.reduce((a, x, m) => (x ? a + x * moves[m]!.getComponent(v, k) : a), 0);
  // skin height map over x, y
  const grid = new Map<string, number[]>();
  for (const t of tris) {
    const i = [0, 1, 2].map((k) => idx.getX(t + k)), xs = i.map((v) => P[3 * v]!), ys = i.map((v) => P[3 * v + 1]!);
    for (let gx = Math.floor(Math.min(...xs) / CELL); gx <= Math.max(...xs) / CELL; gx++)
      for (let gy = Math.floor(Math.min(...ys) / CELL); gy <= Math.max(...ys) / CELL; gy++) (grid.get(`${gx},${gy}`) ?? grid.set(`${gx},${gy}`, []).get(`${gx},${gy}`)!).push(t);
  }
  const tri = new THREE.Triangle(), n = new THREE.Vector3(), q = new THREE.Vector3();
  /** signed distance to the skin (mm, + outside) */
  const above = (p: THREE.Vector3) => {
    let d = Infinity, s = 0;
    const gx = Math.floor(p.x / CELL), gy = Math.floor(p.y / CELL);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const t of grid.get(`${gx + i},${gy + j}`) ?? []) {
      tri.a.fromArray(P, 3 * idx.getX(t)); tri.b.fromArray(P, 3 * idx.getX(t + 1)); tri.c.fromArray(P, 3 * idx.getX(t + 2));
      const e = tri.closestPointToPoint(p, q).distanceTo(p);
      if (e < d - 1e-7) [d, s] = [e, q.sub(p).dot(tri.getNormal(n)) > 0 ? -1 : 1];
    }
    return s * d * mm;
  };
  const sunk: number[] = [], lift: number[] = [];
  let eye = 0, under = 0, upper = 0;
  const p = new THREE.Vector3(), a = new THREE.Vector3();
  for (let i = 0; i < set.count; i++) {
    if (set.kind[i] === KIND.brow) {
      const hs = [0.5, 1].map((s) => above(morph.point(i, s, p)));
      sunk.push(-Math.min(...hs));
      lift.push(hs[0]!);
      continue;
    }
    morph.point(i, 0, a);
    const e = centre[0]!.distanceTo(a) < centre[1]!.distanceTo(a) ? 0 : 1;
    for (const s of [0.25, 0.5, 0.75, 1]) eye = Math.max(eye, radius[e]! - morph.point(i, s, p).distanceTo(centre[e]!) * mm);
    if (set.p2[3 * i + 2]! <= 0) continue;
    upper++;
    if (above(morph.point(i, 0.6, p)) < -0.3 && above(morph.point(i, 1, p)) < -0.3) under++;
  }
  const worst = (x: number[]) => x.sort((u, v) => u - v)[Math.floor(0.99 * x.length)] ?? 0;
  const r = { sunk: Math.max(worst(sunk), 0), lift: worst(lift), eye, lid: upper ? (100 * under) / upper : 0 };
  const bad = (Object.keys(LIMIT) as Array<keyof typeof LIMIT>).filter((k) => r[k] > LIMIT[k]);
  if (bad.length) failed = true;
  return { label, r, bad };
});
console.log(`${file}: ${set.count} strands (${set.kind.filter((k) => k === KIND.brow).length} brow), eye radius ${radius.map((r) => r.toFixed(1)).join(' / ')} mm`);
const all = process.argv.includes('--all');
const f = (x: number) => x.toFixed(2).padStart(6);
for (const { label, r, bad } of rows) if (all || bad.length || !names.includes(label) || /^(eye|brow)/.test(label)) console.log(`${label.padEnd(18)} sunk ${f(r.sunk)}  lift ${f(r.lift)}  eye ${f(r.eye)}  lid ${f(r.lid)} %${bad.length ? `  <- ${bad.join(', ')}` : ''}`);
process.exit(failed ? 1 : 0);
