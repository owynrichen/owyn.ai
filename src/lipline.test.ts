import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { lipLine, lipsMeet } from './lipline';

describe('the shade along the lip line', () => {
  // two rows of lip vertices 1 mm apart, a second row 4 mm away on each side, and a brow
  const pts = [...[-20, -10, 0, 10, 20].flatMap((x) => [[x, 0.5], [x, -0.5], [x, 4.5], [x, -4.5]]), [0, 60]];
  const mesh = (keys: string[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(([x, y]) => [x! / 1000, y! / 1000, 0]), 3));
    const delta = (f: (y: number) => number) => new THREE.Float32BufferAttribute(pts.flatMap(([, y]) => [0, f(y!) / 1000, 0]), 3);
    const all: Record<string, THREE.BufferAttribute> = { jawOpen: delta((y) => (y < 0 ? -20 : 0)), lipClosed: delta((y) => (y > 50 ? 0 : 1)) as THREE.BufferAttribute };
    g.morphAttributes.position = keys.map((k) => all[k]!);
    const m = new THREE.Mesh(g);
    m.morphTargetDictionary = Object.fromEntries(keys.map((k, i) => [k, i]));
    return m;
  };
  it('is found between the lips and strongest in the corners', () => {
    const l = lipLine(mesh(['jawOpen', 'lipClosed']), 0.06)!;
    const at = (x: number, y: number) => { const i = pts.findIndex((p) => p[0] === x && p[1] === y); return [l[2 * i]!, l[2 * i + 1]!]; };
    expect(at(0, 0.5)[0]).toBeCloseTo(1);
    expect(at(0, 4.5)[0]).toBeLessThan(0.05);
    expect(at(0, 60)[0]).toBe(0);
    expect(at(0, 0.5)[1]).toBe(0);
    expect(at(20, -0.5)[1]).toBeCloseTo(1);
  });
  it('is absent on heads without lip keys', () => {
    expect(lipLine(mesh(['jawOpen']), 0.06)).toBeNull();
    expect(lipLine(mesh(['jawOpen', 'lipClosed']), 0)).toBeNull();
  });
  it('goes as the lips part, but stays under an arched upper lip', () => {
    expect(lipsMeet({})).toBe(1);
    expect(lipsMeet({ jawOpen: 0.4 })).toBe(0);
    expect(lipsMeet({ jawOpen: 0.4, lipClosed: 1 })).toBe(1);
    expect(lipsMeet({ jawOpen: 0.4, lipArch: 1 })).toBeCloseTo(0.75);
  });
});
