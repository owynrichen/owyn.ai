import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { browLook, growBrows } from './brows';
import { HAIR_LOOK } from './hairlook';
import { KIND, RootMorph } from './strands';

/** A flat 16 x 10 cm face in quantised-style units with a key that lifts it by 1 cm, brow cards in two 4 x 1 cm patches, eyes behind it. */
function face(scale = 0.16) {
  const g = new THREE.PlaneGeometry(0.16 / scale, 0.1 / scale, 32, 20);
  const n = g.getAttribute('position').count;
  const up = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) up[3 * i + 1] = 0.01 / scale;
  g.morphAttributes.position = [new THREE.BufferAttribute(up, 3)];
  g.morphTargetsRelative = true;
  const head = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  head.scale.setScalar(scale);
  head.updateMatrixWorld();
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const side of [-1, 1]) for (let i = 0; i < 200; i++) {
    const x = side * (0.012 + (0.04 * (i % 20)) / 19), y = 0.015 + (0.01 * Math.floor(i / 20)) / 9, b = pos.length / 3;
    // one quad, root at the bottom of its tile (column 14)
    for (const [dx, dy, u, v] of [[-0.0005, 0, 0.88, 0.76], [0.0005, 0, 0.93, 0.76], [-0.0005, 0.005, 0.88, 0.99], [0.0005, 0.005, 0.93, 0.99]] as const) {
      pos.push(x + dx, y + dy, 0.001);
      uv.push(u, v);
    }
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const c = new THREE.BufferGeometry();
  c.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  c.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  c.setIndex(idx);
  const facial = new THREE.Mesh(c, new THREE.MeshStandardMaterial());
  facial.updateMatrixWorld();
  const eyes = [0.03, -0.03].map((x) => new THREE.Vector3(x / scale, 0, -0.013 / scale));
  return { head, facial, eyes, scale };
}

describe('brow strands', () => {
  const { head, facial, eyes, scale } = face();
  const set = growBrows(head, facial, eyes)!;

  it('grows both brows where the cards are, inner hairs up and outer hairs outward and down', () => {
    expect(set.count).toBeGreaterThan(1000);
    const m = new RootMorph(head, set);
    const angle = { inner: [] as number[], outer: [] as number[] };
    let left = 0;
    for (let i = 0; i < set.count; i++) {
      expect(set.kind[i]).toBe(KIND.brow);
      const a = m.point(i, 0).multiplyScalar(scale), b = m.point(i, 1).multiplyScalar(scale), side = Math.sign(a.x);
      expect(Math.abs(a.y - 0.02)).toBeLessThan(0.012);
      expect(b.z).toBeGreaterThan(0); // out of the skin
      if (side > 0) left++;
      const deg = (Math.atan2(b.y - a.y, (b.x - a.x) * side) * 180) / Math.PI;
      if (Math.abs(a.x) < 0.015) angle.inner.push(deg);
      if (Math.abs(a.x) > 0.046) angle.outer.push(deg);
    }
    const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
    expect(left / set.count).toBeCloseTo(0.5, 1);
    expect(mean(angle.inner)).toBeGreaterThan(35);
    expect(mean(angle.outer)).toBeLessThan(-25);
  });

  it('moves with the skin', () => {
    const m = new RootMorph(head, set);
    const a = m.point(5, 1).clone();
    m.update([1]);
    expect((m.point(5, 1).y - a.y) * scale).toBeCloseTo(0.01, 5);
  });

  it('thins by the density setting and gets thicker hairs above 1', () => {
    const mod = new Float32Array(3 * set.count);
    const shown = () => mod.filter((_, i) => i % 3 === 1 && mod[i]! > 0).length / set.count;
    browLook(set, { ...HAIR_LOOK, browDensity: 0.5 }, 1, mod);
    expect(shown()).toBeCloseTo(0.5, 1);
    browLook(set, { ...HAIR_LOOK, browDensity: 1.5, browLength: 1.2 }, 1, mod);
    expect(shown()).toBe(1);
    expect([mod[0], mod[1]].map((x) => +x!.toFixed(2))).toEqual([1.2, 1.5]);
  });

  it('leaves heads without brow and lash cards alone', () => {
    expect(growBrows(head, undefined, eyes)).toBeNull();
  });
});
