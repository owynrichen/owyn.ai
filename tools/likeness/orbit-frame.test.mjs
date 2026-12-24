import { describe, expect, it } from 'vitest';
import { orbitFrame } from './orbit-frame.mjs';

describe('orbit review framing', () => {
  it.each([0.5, 1, 2, 4])('fits all corners at zoom %s in portrait and landscape', (zoom) => {
    for (const aspect of [0.5, 1, 2]) {
      const min = [-0.3, -0.5, -0.2], max = [0.5, 0.4, 0.3];
      const { centre, z } = orbitFrame(min, max, 28, aspect, zoom);
      const tan = Math.tan(28 * Math.PI / 360);
      for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const pz of [min[2], max[2]]) {
        expect(Math.abs(x - centre[0]) / (z - pz)).toBeLessThan(tan * aspect);
        expect(Math.abs(y - centre[1]) / (z - pz)).toBeLessThan(tan);
      }
    }
  });
  it('zooms monotonically, caps at the closest complete fit, and rejects invalid zoom', () => {
    const args = [[-1, -1, -1], [1, 1, 1], 28, 1];
    expect(orbitFrame(...args, 0.5).z).toBeGreaterThan(orbitFrame(...args, 1).z);
    expect(orbitFrame(...args, 1).z).toBeGreaterThan(orbitFrame(...args, 2).z);
    expect(orbitFrame(...args, 4).z).toBe(orbitFrame(...args, 2).z);
    expect(() => orbitFrame(...args, 0)).toThrow();
  });
});
