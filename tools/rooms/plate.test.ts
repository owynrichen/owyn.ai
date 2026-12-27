import { describe, expect, it } from 'vitest';
import { PROJECTED as ROOMS } from '../../src/scenedebug/rooms';
import { crop, diskBlur, encode, neutral } from './plate';

describe('room plate', () => {
  it('samples the equirect where the room looks', () => {
    // red grows to the right across the source
    const src = { width: 360, height: 180, rgb: new Float32Array(360 * 180 * 3) };
    for (let i = 0; i < 360 * 180; i++) src.rgb[i * 3] = i % 360;
    const c = crop(src, { ...ROOMS.hangar!, rotation: 90 }, 11, 7);
    expect(c.rgb[(3 * 11 + 5) * 3]).toBeCloseTo(179.5, 0); // centre: half way round
    expect(c.rgb[(3 * 11 + 10) * 3]!).toBeGreaterThan(c.rgb[(3 * 11) * 3]!);
  });

  it('blurs a point into a disk of the same light and leaves a flat picture alone', () => {
    const img = { width: 21, height: 21, rgb: new Float32Array(21 * 21 * 3) };
    img.rgb[(10 * 21 + 10) * 3] = 81;
    const b = diskBlur(img, 4);
    expect(b.rgb.reduce((s, v) => s + v, 0)).toBeCloseTo(81, 0);
    expect(b.rgb[(10 * 21 + 14) * 3]!).toBeGreaterThan(0);
    expect(b.rgb[(14 * 21 + 14) * 3]).toBe(0);
    const flat = diskBlur({ width: 5, height: 5, rgb: new Float32Array(75).fill(2) }, 3);
    expect([...new Set(flat.rgb)]).toEqual([2]);
    expect(diskBlur(img, 0).rgb).toBe(img.rgb);
  });

  it('tone maps as the page does and encodes sRGB', () => {
    expect(neutral([0.5, 0.5, 0.5])[0]).toBeCloseTo(0.46);
    expect(neutral([0.02, 0.02, 0.02])[0]).toBeCloseTo(6.25 * 0.0004);
    const bright = neutral([8, 4, 2]);
    expect(Math.max(...bright)).toBeLessThanOrEqual(1);
    const px = encode({ width: 2, height: 1, rgb: new Float32Array([0, 0, 0, 100, 100, 100]) }, 1);
    expect([...px.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
    expect(px[4]).toBeGreaterThan(250);
  });
});
