import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LOD, lodReady, setLod } from './lod';

const MM = 0.001;
const sheet = (name: string) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2, 20, 20));
  m.name = name;
  m.updateMatrixWorld();
  return m;
};
const tris = (m: THREE.Mesh) => m.geometry.index!.count / 3;
const border = (m: THREE.Mesh) => {
  const p = m.geometry.getAttribute('position');
  return new Set([...m.geometry.index!.array].filter((i) => Math.max(Math.abs(p.getX(i)), Math.abs(p.getY(i))) > 0.0999));
};

beforeAll(async () => void (await lodReady));

describe('setLod', () => {
  it('thins the mesh per tier, keeps its open edges and vertices, and gives the full mesh back', () => {
    const m = sheet('shirt');
    const full = m.geometry.index!, vertices = m.geometry.getAttribute('position'), edge = border(m).size;
    setLod(m, 'mid', MM);
    const mid = tris(m);
    expect(mid).toBeLessThanOrEqual(full.count / 3 * LOD.mid.keep + 2);
    setLod(m, 'low', MM);
    expect(tris(m)).toBeLessThan(mid);
    expect(border(m).size).toBe(edge);
    expect(m.geometry.getAttribute('position')).toBe(vertices);
    setLod(m, 'high', MM);
    expect(m.geometry.index).toBe(full);
  });

  it('leaves alone what has its own levels', () => {
    for (const [name, tier] of [['hands-low', 'low'], ['jeans_hi', 'low'], ['jeans_lo', 'mid']] as const) {
      const m = sheet(name), before = tris(m);
      setLod(m, tier, MM);
      expect(tris(m), name).toBe(before);
    }
    const lo = sheet('jeans_lo'), before = tris(lo);
    setLod(lo, 'low', MM);
    expect(tris(lo)).toBeLessThan(before);
  });
});
