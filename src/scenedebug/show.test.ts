import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bulbLevel, bulbs, CHASE_HZ, Show, showLight, SPOTS, spotAim } from './show';

/** times a second the value goes from low to high */
const rises = (f: (t: number) => number, seconds = 20) => {
  let n = 0, high = f(0) > 0.65;
  for (let i = 1; i <= seconds * 600; i++) {
    const v = f(i / 600);
    if (!high && v > 0.65) (n++, (high = true));
    else if (high && v < 0.5) high = false;
  }
  return n / seconds;
};

describe('the circus light show', () => {
  it('flashes no more than three times a second', () => {
    for (const b of bulbs()) expect(rises((t) => bulbLevel(b.index, t, b.hz))).toBeLessThanOrEqual(3);
    expect(CHASE_HZ).toBeLessThan(3);
    for (let i = 0; i < 3; i++) expect(bulbLevel(i, 0.2)).toBeGreaterThanOrEqual(0.3);
  });

  it('keeps the light on him moving slowly', () => {
    const a = new THREE.Color(), b = new THREE.Color();
    for (const id of ['fill', 'rim', 'rim2'] as const) {
      for (let t = 0; t < 30; t += 0.1) {
        showLight(id, t, a.set('#808080'));
        showLight(id, t + 0.1, b.set('#808080'));
        expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)).toBeLessThan(0.45);
      }
    }
  });

  it('sweeps its spots and holds them when time stands still', () => {
    for (const s of SPOTS) {
      expect(spotAim(s, 0).equals(spotAim(s, 0))).toBe(true);
      expect(spotAim(s, 0).distanceTo(spotAim(s, s.period / 4))).toBeGreaterThan(0.5);
    }
    const show = new Show();
    show.tint(new THREE.MeshBasicMaterial());
    show.update(1, 500, new THREE.Vector3(), false);
    show.dim(0.5);
    show.dispose();
  });
});
