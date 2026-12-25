import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

/** brow hairs: height of their tip above the skin (mm); lashes: distance from the eye centre (mm) at root and along */
const h = vi.hoisted(() => ({ set: null as null | { kind: number[]; p2: number[] }, hairs: [] as Array<(s: number) => number[]> }));

const EYE = 0.012; // eyeball radius, m
function meshes() {
  const plane = new THREE.PlaneGeometry(0.12, 0.06, 24, 12); // skin in front of the eyes, through z = 12.5 mm
  plane.translate(0, 0, EYE + 0.0005);
  plane.morphAttributes.position = [new THREE.Float32BufferAttribute(new Float32Array(plane.attributes.position!.count * 3), 3)];
  plane.morphTargetsRelative = true;
  const head = new THREE.Mesh(plane);
  head.name = 'head';
  head.morphTargetDictionary = { eyeBlinkLeft: 0 };
  const eyes = [-0.03, 0.03].map((x) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(EYE, 16, 16));
    e.position.x = x;
    e.updateMatrixWorld(true);
    return e;
  });
  return new Map<string, THREE.Mesh>([['head', head], ['eye-L', eyes[0]!], ['eye-R', eyes[1]!]]);
}

vi.mock('../lipsync/geom.ts', () => ({ loadMeshes: async () => meshes() }));
vi.mock('../../src/brows.ts', () => ({
  growBrows: () => (h.set ? { count: h.set.kind.length, kind: Int32Array.from(h.set.kind), p2: Float32Array.from(h.set.p2) } : null),
}));
vi.mock('../../src/strands.ts', () => ({
  KIND: { brow: 1, lash: 2 },
  RootMorph: class {
    update() {}
    point(i: number, s: number, out: THREE.Vector3) {
      return out.fromArray(h.hairs[i]!(s));
    }
  },
}));

const skin = EYE + 0.0005;
const brow = (mm: number) => (_s: number) => [0.03, 0.01, skin + mm / 1000];
/** an upper lash leaving the eye surface, `mm` above the skin at its outer half */
const lash = (rootR: number, mm: number) => (s: number) => (s === 0 || s < 0.5 ? [0.03, 0, rootR] : [0.03, 0, skin + mm / 1000]);
const run = (...args: string[]) => runScript(() => import('./brow-check'), args);

describe('brow check', () => {
  it('passes brows on the skin and lashes outside it', async () => {
    h.set = { kind: [1, 2], p2: [0, 0, 0, 0, 0, 1] };
    h.hairs = [brow(0.5), lash(EYE, 2)];
    const r = await run('h.glb', '--all');
    expect(r.code).toBe(0);
    expect(r.out).toContain('h.glb: 2 strands (1 brow)');
    expect(r.out).toContain('(rest)');
    expect(r.out).toContain('blink + raise');
    expect(r.out).not.toContain('<-');
  });

  it('exits 1 naming sunk brows, floating brows, lashes in the eye and lashes under the lid', async () => {
    h.set = { kind: [1, 2], p2: [0, 0, 0, 0, 0, 1] };
    h.hairs = [brow(-4), (s) => (s < 0.5 ? [0.03, 0, EYE - 0.003] : [0.03, 0, skin - 0.002])];
    const r = await run('h.glb');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/<- sunk, eye, lid/);
    h.hairs = [brow(4), lash(EYE, 2)];
    expect((await run('h.glb')).out).toMatch(/<- lift/);
  });

  it('fails on a head without brows', async () => {
    h.set = null;
    expect((await run('h.glb')).error?.message).toBe('no brows or lashes on this head');
  });
});
