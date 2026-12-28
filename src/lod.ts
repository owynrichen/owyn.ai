// Levels of detail for the body and what hangs on it: the same vertices (so bones, normals and colours stay), fewer triangles,
// made in the browser from the full mesh when a tier first needs it. Open edges stay as they are, so the neck's seam, hems and
// cuffs don't move. See docs/art/body-spec.md, "Levels of detail".
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import type { Tier } from './skin';

export const lodReady: Promise<unknown> = MeshoptSimplifier.ready;

/** triangles kept at best, and how far the surface may move for it (face mm; eyes 60 apart) */
export const LOD = { mid: { keep: 0.6, error: 1.5 }, low: { keep: 0.25, error: 6 } } as const;

/** hands come with their own three meshes; `_hi`/`_lo` trousers: `_lo` is the middle tier's already */
const keeps = (name: string, tier: Tier) => tier === 'high' || name.startsWith('hands') || name.endsWith('_hi') || (tier === 'mid' && name.endsWith('_lo'));

const floats = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  const out = new Float32Array(3 * a.count);
  for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], 3 * i);
  return out;
};

function simplified(g: THREE.BufferGeometry, full: THREE.BufferAttribute, keep: number, error: number) {
  // the shirt's neck band (`_band`) stays whole: it is the edge one looks at. The normals count too, so folds don't facet
  const band = g.getAttribute('_band');
  const lock = band ? Uint8Array.from({ length: band.count }, (_, i) => (band.getX(i) > 0 ? 1 : 0)) : null;
  const [index] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(full.array), floats(g.getAttribute('position')), 3, floats(g.getAttribute('normal')), 3, [error, error, error], lock, 3 * Math.floor((full.count / 3) * keep), error, ['LockBorder', 'ErrorAbsolute']);
  return new THREE.BufferAttribute(index, 1);
}

/** Gives every mesh under `root` the triangles of `tier`. `mm`: world metres per face mm. */
export function setLod(root: THREE.Object3D, tier: Tier, mm: number) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh, g = mesh.geometry;
    if (!mesh.isMesh || !g.index) return;
    const made = (g.userData.lod ??= { high: g.index }) as Partial<Record<Tier, THREE.BufferAttribute>>;
    const want = keeps(mesh.name, tier) ? 'high' : tier;
    if (want !== 'high') made[want] ??= simplified(g, made.high!, LOD[want].keep, (LOD[want].error * mm) / mesh.matrixWorld.getMaxScaleOnAxis());
    if (g.index !== made[want]) g.setIndex(made[want]!);
  });
}
