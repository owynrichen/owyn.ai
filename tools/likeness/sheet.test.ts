import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import type { Pt } from './metrics';
import { heatColor, makeSheet } from './sheet';

const solid = (v: number) => ({ w: 20, h: 20, data: new Uint8Array(4 * 400).fill(v) });

describe('comparison sheet', () => {
  it('colours landmark error green to red', () => {
    expect(heatColor(0)).toEqual([0, 255, 0]);
    expect(heatColor(0.05)).toEqual([255, 255, 0]);
    expect(heatColor(1)).toEqual([255, 0, 0]);
    expect(heatColor(-1)).toEqual([0, 255, 0]);
  });

  it('lays out photo, render, overlay, clay and error panels', () => {
    const rLm: Pt[] = [[10, 10], [-50, -50]];
    const png = PNG.sync.read(makeSheet(solid(200), solid(100), solid(50), rLm, [1], [[2, 2]]));
    expect([png.width, png.height]).toEqual([100, 20]);
    const at = (panel: number, x: number, y: number) => [...png.data.subarray(4 * (y * 100 + panel * 20 + x), 4 * (y * 100 + panel * 20 + x) + 3)];
    expect([0, 1, 2, 3].map((p) => at(p, 5, 5)[0])).toEqual([200, 100, 150, 50]);
    expect(at(4, 10, 10)).toEqual([255, 0, 0]); // render landmark, coloured by its error
    expect(at(4, 2, 2)).toEqual([255, 255, 255]); // photo landmark
    expect(at(4, 18, 18)).toEqual([50, 50, 50]); // dimmed render elsewhere
  });
});
