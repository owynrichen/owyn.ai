// Stiff collars (src/collar.ts) on a made-up ring of flaps round a neck bone.
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { COLLARS, Flap, hangCollars } from './collar';

const DEF = { stiff: 400, damp: 12, wind: 0.6, loose: 6, in: 1 };
const UNIT = 0.001;

/** a standing ring of 40 points, sewn at the top and free below, on a bone at the middle */
function ring(open = false) {
  const n = 40, pos: number[] = [], flap: number[] = [];
  for (const [y, k, r] of [[0.02, 0, 0.06], [0, 1, 0.07]] as const)
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n, front = open && Math.cos(a) > 0.7;
      pos.push(r * Math.sin(a), y, r * Math.cos(a));
      flap.push(front ? 0 : k);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(4 * 2 * n), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(Float32Array.from({ length: 4 * 2 * n }, (_, i) => (i % 4 ? 0 : 1)), 4));
  g.setAttribute('_flap', new THREE.BufferAttribute(new Float32Array(flap), 1));
  const bone = new THREE.Bone(), mesh = new THREE.SkinnedMesh(g);
  const root = new THREE.Group();
  root.add(bone, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([bone]));
  const turn = (yaw: number) => {
    bone.rotation.y = yaw;
    root.updateMatrixWorld(true);
  };
  const rest = Float32Array.from(pos);
  /** the furthest a point has moved before skinning, metres */
  const moved = () => rest.reduce((m, v, i) => Math.max(m, Math.abs((g.getAttribute('position').array[i] as number) - v)), 0);
  return { mesh, root, turn, moved, rest, n };
}
const run = (f: Flap, frames: number, wind: Parameters<Flap['step']>[1] = null) => {
  for (let i = 0; i < frames; i++) f.step(1 / 60, wind);
};

describe('collar', () => {
  test('still, it is the skinned collar', () => {
    const c = ring(), f = new Flap(DEF, [c.mesh], UNIT);
    expect(f.points).toBeGreaterThan(8);
    run(f, 30);
    expect(c.moved()).toBeLessThan(1e-5);
  });

  test('it gives a little as his head turns, never further than it may, and settles', () => {
    const c = ring(), f = new Flap(DEF, [c.mesh], UNIT);
    run(f, 2);
    let most = 0;
    for (let i = 1; i <= 20; i++) {
      c.turn(i * 0.04);
      run(f, 1);
      most = Math.max(most, c.moved());
    }
    expect(most).toBeGreaterThan(2e-4);
    expect(most).toBeLessThan(DEF.loose * UNIT * 1.01);
    // the sewn edge stays
    const at = c.mesh.geometry.getAttribute('position').array;
    for (let i = 0; i < 3 * c.n; i++) expect(at[i]).toBe(c.rest[i]);
    run(f, 120);
    expect(c.moved()).toBeLessThan(2e-4);
  });

  test('wind moves it, a cut does not swing it, and taking it off puts it back', () => {
    const c = ring(true), f = new Flap(DEF, [c.mesh], UNIT, 120);
    run(f, 30, { dir: { x: 1, y: 0, z: 0 }, strength: 1, gust: 0.5, t: 1 });
    expect(c.moved()).toBeGreaterThan(2e-4);
    c.turn(Math.PI);
    run(f, 1);
    expect(c.moved()).toBeLessThan(1e-5);
    run(f, 1, { dir: { x: 0, y: 0, z: -1 }, strength: 1, gust: 0, t: 2 });
    f.takeOff();
    expect(c.moved()).toBe(0);
  });

  test('only what has an entry and free points, and none on the low tier', () => {
    const c = ring(), worn = [{ name: 'jacket-suit', root: c.root }, { name: 'tie', root: c.root }, { name: 'shirt-dress', root: new THREE.Group() }];
    expect(Object.keys(COLLARS)).toContain('jacket-suit');
    expect(hangCollars(worn, UNIT, 'high')).toHaveLength(1);
    expect(hangCollars(worn, UNIT, 'mid')).toHaveLength(1);
    expect(hangCollars(worn, UNIT, 'low')).toEqual([]);
  });
});
