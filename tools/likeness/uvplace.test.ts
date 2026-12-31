import { describe, expect, it } from 'vitest';
import { placeOf } from './uvplace.ts';

const attr = (v: number[][]) => ({ getX: (i: number) => v[i]![0]!, getY: (i: number) => v[i]![1]!, getZ: (i: number) => v[i]![2]! });
const index = (v: number[]) => ({ count: v.length, getX: (i: number) => v[i]! });
const tex = attr([[0, 0], [1, 0], [0, 1], [0, 0], [1, 0], [0, 1], [0, 0], [0, 0], [0, 0]]);
// a triangle in front, the same texels again 20 mm behind it, and one without any texture area
const pos = attr([[0, 0, 0], [0.004, 0, 0], [0, 0.004, 0], [0, 0, -0.02], [0.004, 0, -0.02], [0, 0.004, -0.02], [0, 0, 0], [1, 0, 0], [0, 1, 0]]);

describe('placeOf', () => {
  it('follows the skin to where it is now', () => {
    const p = placeOf([0.25, 0.5], [0, 0.001, 0], pos, tex, index([0, 1, 2, 3, 4, 5, 6, 7, 8]))!;
    [0.001, 0.002, 0].forEach((x, i) => expect(p[i]).toBeCloseTo(x, 6));
  });
  it('takes the nearer of two surfaces with the same texels, and nothing far away', () => {
    expect(placeOf([0.25, 0.5], [0, 0, -0.019], pos, tex, index([0, 1, 2, 3, 4, 5]))![2]).toBeCloseTo(-0.02, 6);
    expect(placeOf([0.25, 0.5], [0, 0, 0.1], pos, tex, index([0, 1, 2, 3, 4, 5]))).toBeNull();
    expect(placeOf([2, 2], [0, 0, 0], pos, tex, index([0, 1, 2]))).toBeNull();
  });
});
