import { describe, expect, it } from 'vitest';
import { curlReadability, hairShape } from './hairqa';

const W = 120;
const disc = (r: number, cy = 50) => Uint8Array.from({ length: W * W }, (_, k) => (Math.hypot((k % W) - 60, Math.floor(k / W) - cy) <= r ? 1 : 0));

describe('long hair shape', () => {
  it('measures what stands outside the head, how far down it hangs and how wide it is', () => {
    const head = disc(25);
    const none = hairShape(disc(20), head, W, W, 2)!;
    expect(none.silhouetteCm2).toBe(0);
    const poof = hairShape(disc(35), head, W, W, 2)!;
    expect(poof.volumeMm).toBeGreaterThan(18);
    expect(poof.widthRatio).toBeCloseTo(71 / 51, 2);
    expect(poof.dropMm).toBeGreaterThan(none.dropMm);
    expect(hairShape(new Uint8Array(W * W), head, W, W, 2)).toBeNull();
  });

  it('reads curls higher than straight strands', () => {
    const hair = new Uint8Array(W * W).fill(1);
    const img = (f: (x: number, y: number) => number) => Float32Array.from({ length: W * W }, (_, k) => f(k % W, Math.floor(k / W)));
    const straight = curlReadability(img((x) => Math.sin(x)), hair, W, W, 1)!;
    const curly = curlReadability(img((x, y) => Math.sin(x + 3 * Math.sin(y / 2))), hair, W, W, 1)!;
    expect(straight).toBeLessThan(0.02);
    expect(curly).toBeGreaterThan(0.2);
    expect(curlReadability(img(() => 1), hair, W, W, 1)).toBeNull();
  });
});
