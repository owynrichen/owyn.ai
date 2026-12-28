import { describe, expect, it } from 'vitest';
import { diff } from './diff';

const img = (...px: number[]) => ({ width: px.length, height: 1, data: Uint8Array.from(px.flatMap((v) => [v, v, v, 255])) });

describe('parity diff', () => {
  it('counts only the pixels the target covers', () => {
    const d = diff(img(10, 100, 100), img(10, 0, 0), img(90, 101, 110));
    expect(d).toEqual({ pixels: 2, mean: 5.5, over2: 50, over8: 50 });
  });
  it('fails when the target is not in the picture', () => {
    expect(() => diff(img(1), img(1), img(1))).toThrow(/no pixel/);
  });
});
