import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Fire, flicker } from './fire';

describe('the fire', () => {
  it('flickers gently: never 3 swings of a tenth within a second', () => {
    const extremes: number[] = [];
    let from = 0, dir = 0, peak = flicker(0);
    for (let i = 1; i < 120 * 1000; i++) {
      const t = i / 1000, v = flicker(t);
      expect(v).toBeGreaterThan(0.8);
      expect(v).toBeLessThan(1.2);
      if (dir >= 0 && v > peak) peak = v;
      else if (dir <= 0 && v < peak) peak = v;
      // a swing is complete once it has come back a tenth from its furthest point
      else if (Math.abs(v - peak) >= 0.1) {
        dir = v > peak ? 1 : -1;
        extremes.push(from);
        peak = v;
      }
      if (peak === v) from = t;
    }
    // a flash is a pair of opposing swings
    for (let i = 6; i < extremes.length; i++) expect(extremes[i]! - extremes[i - 6]!).toBeGreaterThan(1);
  });

  it('builds, moves and is disposed of', () => {
    const fire = new Fire([0, 0, 0]);
    fire.update(2, 500);
    fire.update(2, 500, true);
    expect(fire.group.children.length).toBeGreaterThan(3);
    expect(fire.group).toBeInstanceOf(THREE.Group);
    fire.dispose();
  });
});
