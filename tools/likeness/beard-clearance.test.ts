import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

/** hair roots the fake grower returns: position at rest, strand kind and look length */
const h = vi.hoisted(() => ({ hairs: [] as Array<{ p: number[]; kind: number }>, noBeard: false, loaded: [] as string[], lips: true, args: [] as unknown[] }));

/** a lip slab: an upper row that stays and a lower row that jawOpen drops by 10 mm */
function headMesh() {
  const pos: number[] = [], delta: number[] = [];
  for (let x = -0.023; x <= 0.0231; x += 0.001)
    for (const [y, dy] of [[0.002, 0], [-0.002, -0.01]] as const) {
      pos.push(x, y, 0.1);
      delta.push(0, dy, 0);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.morphAttributes.position = [new THREE.Float32BufferAttribute(delta, 3)];
  g.morphTargetsRelative = true;
  const m = new THREE.Mesh(g);
  m.morphTargetDictionary = { jawOpen: 0 };
  return m;
}

vi.mock('../lipsync/geom.ts', async (original) => ({
  ...(await original<typeof import('../lipsync/geom.ts')>()),
  loadMeshes: async (f: string) => {
    h.loaded.push(f);
    return new Map([['head', headMesh()]]);
  },
}));
vi.mock('../../src/strands.ts', () => ({
  STRANDS_BY_TIER: { high: 100 },
  KIND: { fringe: 1, moustache: 2, beard: 0 },
  growStrands: (_head: unknown, _fh: unknown, count: number) => {
    h.args.push(count);
    return h.noBeard ? null : { count: h.hairs.length, kind: h.hairs.map((x) => x.kind) };
  },
  applyLook: (set: { count: number }, look: object, _n: number, mod: Float32Array) => {
    h.args.push(look);
    for (let i = 0; i < set.count; i++) mod.set([1, 1, 1], 3 * i);
  },
  RootMorph: class {
    update() {}
    point(i: number, _s: number, out: THREE.Vector3) {
      return out.fromArray(h.hairs[i]!.p);
    }
  },
}));

const run = (...args: string[]) => runScript(() => import('./beard-clearance'), args);

describe('beard clearance', () => {
  it('passes when no hair enters the mouth and reports the moustache height', async () => {
    h.hairs = [{ p: [0, 0.006, 0.101], kind: 2 }, { p: [0.001, 0, 0.101], kind: 1 }, { p: [0.001, 0, -0.1], kind: 0 }, { p: [0.5, 0, 0.1], kind: 0 }];
    const r = await run('head.glb');
    expect(r.code).toBe(0);
    expect(r.out).toContain('head.glb: 4 strands, 1 keys');
    expect(r.out).toContain('moustache above the upper lip edge, mm: rest 4.0');
    expect(r.out).toContain('hair in the mouth opening, mm (hairs over 0.5 mm): (rest) 0.0 (0)');
  });

  it('exits 1 when a hair sits in the open mouth, and takes --count, --look and --lips', async () => {
    h.hairs = [{ p: [0, -0.006, 0.101], kind: 0 }]; // clear at rest (below the lower lip), inside once the jaw drops
    h.loaded.length = h.args.length = 0;
    const r = await run('head.glb', '--count', '5', '--look', 'beardLength:1.2', '--lips', 'ref.glb');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/jawOpen [1-9]\.\d \(1\)/);
    expect(h.loaded).toEqual(['head.glb', 'ref.glb']);
    expect(h.args[0]).toBe(5);
    expect(h.args[1]).toMatchObject({ beardLength: 1.2 });
  });

  it('fails on a head without beard maps', async () => {
    h.noBeard = true;
    expect((await run('head.glb')).error?.message).toBe('no beard maps on this head');
    h.noBeard = false;
  });
});
