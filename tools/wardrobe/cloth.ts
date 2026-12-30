// The cloth layer (src/cloth.ts) in numbers: what comes through each garment that has cloth while he stands and shifts his
// weight, and in the scenes' standing poses, with cloth off and on; and what a frame of it costs here. Geometry only.
//   npx tsx tools/wardrobe/cloth.ts
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import poses from '../../config/poses.json' with { type: 'json' };
import { hangCloth, type Cloth } from '../../src/cloth.ts';
import { LegRig, planted, Stance, STILL, withHips, type Shift } from '../../src/legs.ts';
import { PLAIN_WEAR } from '../../src/wardrobe.ts';
import { STRAIGHT, TorsoRig, type TrunkPose } from '../../src/torso.ts';
import { extrasOf, hangGarment, loadPieces } from '../../src/wear.ts';
import { fit } from './fit.ts';

type Worn = { name: string; root: THREE.Object3D; lower: boolean };
/** cells round him: degrees, and face mm of height */
const CELL = { turn: 3, high: 12 };

/** He, standing on the page's leg rig in one outfit, with cloth or without. */
export async function dressed(outfit: string) {
  const f = await fit(), { body, skinned, eyeMid } = f.joined, frame = { eyeMid, unit: f.unit };
  const legs = new LegRig(body.skeleton.bones), torso = new TorsoRig(body.skeleton.bones), worn: Worn[] = [];
  for (const p of await loadPieces({ ...PLAIN_WEAR, outfit }, true, true)) {
    const ring = extrasOf(p).ringMean as [number, number, number];
    const root = hangGarment(p, body, skinned, new THREE.Vector3(...ring));
    body.group.add(root);
    worn.push({ name: p.name, root, lower: p.lower === true });
  }
  if (worn.every((w) => w.lower)) worn.push({ name: 'shirt', root: body.shirt, lower: false });
  let cloths: Cloth[] = [];
  return {
    body, frame, worn, legs,
    pose(s: Shift = STILL, trunk: TrunkPose = STRAIGHT) {
      legs.reset();
      legs.pose(s);
      torso.pose(trunk);
      body.group.updateMatrixWorld(true);
    },
    /** the cloth on `name` (or on all he wears) */
    hang(tier: 'high' | 'mid' | 'low' = 'high', name?: string) {
      for (const c of cloths) c.takeOff();
      return (cloths = hangCloth(worn.filter((w) => !name || w.lower || w.name === name), body.skeleton, frame, tier));
    },
    bare() {
      for (const c of cloths.splice(0)) c.takeOff();
    },
    meshes: (name: string) => {
      const out: THREE.SkinnedMesh[] = [];
      worn.find((w) => w.name === name)!.root.traverse((o) => void ((o as THREE.SkinnedMesh).isSkinnedMesh && !o.name.endsWith('_lo') && out.push(o as THREE.SkinnedMesh)));
      return out;
    },
    /** a mesh's points now, face mm from the eyes at rest */
    places(mesh: THREE.SkinnedMesh) {
      mesh.skeleton.update();
      return Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) => mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).sub(eyeMid).divideScalar(f.unit));
    },
  };
}
export type Dressed = Awaited<ReturnType<typeof dressed>>;

/** cells of angle and height round his hips where something under `name` (below `top`, face mm) is further out than it, by more than `by` mm */
export function poking(d: Dressed, name: string, under: string, top: number, by = 1): number {
  const hips = d.body.skeleton.bones[0]!.getWorldPosition(new THREE.Vector3()).sub(d.frame.eyeMid).divideScalar(d.frame.unit);
  const cell = (p: THREE.Vector3) => `${Math.round((Math.atan2(p.x - hips.x, p.z - hips.z) * 180) / Math.PI / CELL.turn)},${Math.round(p.y / CELL.high)}`;
  const out = (p: THREE.Vector3) => Math.hypot(p.x - hips.x, p.z - hips.z);
  const spread = (meshes: THREE.SkinnedMesh[], keep: (a: number, b: number) => number) => {
    const far = new Map<string, number>();
    for (const mesh of meshes) {
      const P = d.places(mesh), idx = mesh.geometry.index!;
      for (let t = 0; t < idx.count; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => P[idx.getX(t + k)]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
        if (Math.min(a.y, b.y, c.y) > top || Math.abs(a.x) > 215) continue;
        const n = Math.min(6, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 6));
        for (let i = 0; i <= n; i++)
          for (let j = 0; j <= n - i; j++) {
            const p = a.clone().multiplyScalar((n - i - j) / n).addScaledVector(b, i / n).addScaledVector(c, j / n), k = cell(p);
            far.set(k, far.has(k) ? keep(far.get(k)!, out(p)) : out(p));
          }
      }
    }
    return far;
  };
  const cloth = spread(d.meshes(name).filter((m) => !/sleeve|seam|button/.test(m.name)), Math.max), below = spread(d.meshes(under), Math.max);
  let count = 0;
  for (const [k, r] of below) if (cloth.has(k) && r > cloth.get(k)! + by) count++;
  return count;
}

/** how he stands: shifting about for a while, then the scenes' poses on planted feet */
export function* stances(seconds = 40): Generator<{ name: string; shift: Shift; dt: number; trunk?: TrunkPose }> {
  let s = 7;
  const random = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const stance = new Stance(random);
  for (let t = 0; t < seconds * 60; t++) {
    const s = t / 60, shift = stance.update(1 / 60, false), pelvis = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.05 + 0.17 * Math.sin(0.9 * s), 0.05 * Math.sin(0.7 * s), 0.05 * Math.sin(1.1 * s)));
    yield { name: 'standing', shift: { ...shift, pelvis }, dt: 1 / 60, trunk: { ...STRAIGHT, pitch: -0.06 + 0.18 * Math.sin(1.3 * s), yaw: 0.17 * Math.sin(0.8 * s), roll: 0.07 * Math.sin(1.7 * s) } };
  }
  for (const [name, p] of Object.entries(poses.poses as unknown as Record<string, { seated?: boolean; feet?: never; hips?: never }>)) {
    if (p.seated || !p.feet || name === 'hangar') continue;
    for (let t = 0; t < 60; t++) yield { name, shift: withHips(planted(p.feet), p.hips), dt: 1 / 60 };
  }
}

export const CASES = [
  { outfit: 'royal', name: 'coat-royal-skirt', under: 'breeches-royal', top: -660 },
  { outfit: 'suit', name: 'jacket-suit', under: 'trousers-suit', top: -550 },
  { outfit: 'tshirt', name: 'shirt', under: 'jeans', top: -570 },
  { outfit: 'casual', name: 'overshirt', under: 'chinos', top: -580 },
  { outfit: 'flight', name: 'jacket-flight', under: 'trousers-flight', top: -580 },
  { outfit: 'bridge', name: 'jacket-field', under: 'jeans-worn', top: -580 },
  { outfit: 'doublet', name: 'doublet', under: 'breeches-doublet', top: -580 },
  { outfit: 'clown', name: 'clown-suit', under: 'trousers-clown', top: -580 },
];

/** the mean cells poking through per kind of stance, without cloth and with it, and milliseconds a frame */
export async function measure(c: (typeof CASES)[number], tier: 'high' | 'mid', seconds = 40) {
  const d = await dressed(c.outfit), rows: Record<string, { off: number; on: number; n: number }> = {};
  let points = 0, ms = 0, frames = 0;
  for (const on of [false, true]) {
    d.pose();
    d.bare();
    const cloth = on ? d.hang(tier, c.name)[0]! : null;
    points = cloth?.points ?? points;
    let i = 0;
    for (const { name, shift, dt, trunk } of stances(seconds)) {
      d.pose(shift, trunk);
      const t0 = performance.now();
      cloth?.step(dt);
      if (on) ms += performance.now() - t0, frames++;
      if (i++ % 60 !== 59) continue;
      const row = (rows[name] ??= { off: 0, on: 0, n: 0 });
      row[on ? 'on' : 'off'] += poking(d, c.name, c.under, c.top);
      if (!on) row.n++;
    }
  }
  d.bare();
  return { points, ms: ms / frames, rows: Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, { off: r.off / r.n, on: r.on / r.n }])) };
}

/** three.js and the page's loaders without a browser: files from public/, no pictures */
export function offline() {
  THREE.TextureLoader.prototype.load = () => new THREE.Texture();
  globalThis.fetch = async (url) => new Response(new Uint8Array(readFileSync(`public${String(url).split('?')[0]}`)), { headers: { 'content-type': 'model/gltf-binary' } });
}

if (process.argv[1]?.endsWith('wardrobe/cloth.ts')) {
  offline();
  for (const tier of ['high', 'mid'] as const)
    for (const c of CASES) {
      const r = await measure(c, tier);
      console.log(`${c.name} (${tier}, ${r.points} points): ${r.ms.toFixed(3)} ms a frame; cells poking through, off -> on: ${Object.entries(r.rows).map(([k, v]) => `${k} ${v.off.toFixed(1)} -> ${v.on.toFixed(1)}`).join(', ')}`);
    }
}
