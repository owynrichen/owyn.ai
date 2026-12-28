import { describe, expect, it } from 'vitest';
import { boxMean, components, coverageUniformity, hairMask, highlightEnergy, pathContinuity, sparkle, temporalFlicker } from './hairqa';
import type { Img } from './metrics';

const W = 200, H = 200, MM = 0.5; // 100 x 100 mm
const full = () => new Uint8Array(W * H).fill(1);
// a regular strand-like pattern: 1 px dark lines every 2 px (50 % coverage, uniform at any window >= 2 mm)
const stripes = () => Uint8Array.from({ length: W * H }, (_, k) => ((k % W) % 2 === 0 ? 1 : 0));
const img = (f: (x: number, y: number) => number[]): Img => {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...f(x, y), 255], 4 * (y * W + x));
  return { w: W, h: H, data };
};

describe('hair quality metrics', () => {
  it('finds hair by differencing with the bald render', () => {
    const bald = img(() => [180, 170, 160]);
    const hair = img((x) => (x < 100 ? [90, 60, 40] : [180, 170, 160]));
    const m = hairMask(hair, bald);
    expect(m[10]).toBe(1);
    expect(m[150]).toBe(0);
  });

  it('box mean and components', () => {
    const a = new Uint8Array(W * H);
    a[5 * W + 5] = a[5 * W + 6] = a[50 * W + 50] = 1;
    expect(boxMean(a, W, H, 0)[5 * W + 5]).toBe(1);
    expect(components(a, W, H).size.slice(1).sort()).toEqual([1, 2]);
  });

  it('coverage uniformity: even hair has a low CV, a bald patch raises it and shows as a gap', () => {
    const even = coverageUniformity(stripes(), full(), W, H, MM)!;
    expect(even.coverage).toBeCloseTo(0.5, 1);
    expect(even.cv['15']!).toBeLessThan(0.05);
    expect(even.gapMm2).toBeLessThan(1);
    const patchy = stripes();
    for (let y = 70; y < 110; y++) for (let x = 70; x < 110; x++) patchy[y * W + x] = 0; // a 20 x 20 mm bald patch
    const p = coverageUniformity(patchy, full(), W, H, MM)!;
    expect(p.cv['15']!).toBeGreaterThan(even.cv['15']! + 0.05);
    expect(p.gapMm2).toBeGreaterThan(300);
  });

  it('leaves the skin between sparse hairs in front of the hairline out of the envelope (owyn-9ah.86)', () => {
    // a solid head of hair below row 80, a fine hair every 8 mm in the 20 mm in front of it
    const hair = Uint8Array.from({ length: W * H }, (_, k) => {
      const x = k % W, y = (k - x) / W;
      return y >= 80 ? x % 2 === 0 ? 1 : 0 : y >= 40 && x % 16 === 0 ? 1 : 0;
    });
    expect(coverageUniformity(hair, full(), W, H, MM, 12)!.gapMm2).toBeGreaterThan(100);
    expect(coverageUniformity(hair, full(), W, H, MM, 12, true)!.gapMm2).toBeLessThan(15);
    // a bald patch inside the mass still counts
    for (let y = 120; y < 160; y++) for (let x = 70; x < 110; x++) hair[y * W + x] = 0;
    expect(coverageUniformity(hair, full(), W, H, MM, 12, true)!.gapMm2).toBeGreaterThan(300);
  });

  it('highlight energy: a few hot pixels raise the ratio and the above-2x share', () => {
    const hair = full();
    const flat = new Float32Array(W * H).fill(0.1);
    const e0 = highlightEnergy(flat, hair)!;
    expect(e0.ratio).toBeCloseTo(1);
    expect(e0.frac2x).toBe(0);
    const hot = flat.slice();
    for (let k = 0; k < hot.length; k += 20) hot[k] = 0.5; // 5 %
    const e1 = highlightEnergy(hot, hair)!;
    expect(e1.ratio).toBeCloseTo(5);
    expect(e1.frac2x).toBeCloseTo(0.05, 2);
  });

  it('sparkle counts isolated specks, not a highlight band', () => {
    const hair = full();
    const L = new Float32Array(W * H).fill(40);
    for (let y = 0; y < H; y++) for (let x = 90; x < 110; x++) L[y * W + x] = 70; // a 10 mm band
    expect(sparkle(L, hair, W, H, MM)).toBe(0);
    for (let i = 0; i < 25; i++) L[(10 + 7 * (i % 5)) * W + 10 + 7 * Math.floor(i / 5)] = 90; // 25 single-pixel specks
    expect(sparkle(L, hair, W, H, MM)).toBeCloseTo(25 / 100, 2); // per cm² (100 cm² of hair)
  });

  it('sideburn continuity: a gap along the path is a dip and a gap count', () => {
    const hair = full();
    const path: [number, number][] = [[100, 20], [100, 180]];
    expect(pathContinuity(hair, W, H, path, MM)!.dip).toBeCloseTo(0);
    for (let y = 90; y < 110; y++) for (let x = 80; x < 120; x++) hair[y * W + x] = 0; // a 10 mm gap
    const c = pathContinuity(hair, W, H, path, MM)!;
    expect(c.dip).toBeGreaterThan(0.9);
    expect(c.gaps).toBe(1);
  });

  it('temporal flicker separates shimmer from smooth motion', () => {
    const masks = [full(), full(), full()];
    const ramp = (s: number) => Float32Array.from({ length: W * H }, (_, k) => 40 + 0.1 * ((k % W) + s));
    const smooth = temporalFlicker([ramp(0), ramp(5), ramp(10)], masks, W, H, MM)!;
    expect(smooth.ratio).toBeLessThan(0.1);
    const noise = (seed: number) => Float32Array.from({ length: W * H }, (_, k) => 40 + 10 * (((Math.sin((k + seed) * 12.9898) * 43758.5453) % 1 + 1) % 1));
    const shimmer = temporalFlicker([noise(0), noise(1), noise(2)], masks, W, H, MM)!;
    expect(shimmer.flicker).toBeGreaterThan(2);
    expect(shimmer.ratio).toBeGreaterThan(0.8);
  });
});
