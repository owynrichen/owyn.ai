import { describe, expect, it } from 'vitest';
import { cameraEnvConfigFrom, cameraEnvPlan, dirToCamera, equirectDir, luminance, normaliseGain, smoothAlpha, tintToward, type RGB } from '../camera/env-math';

const norm = (v: { x: number; y: number; z: number }) => {
  const l = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

describe('camera env mapping', () => {
  it('equirect centre-right texel (u = 0.75) points toward the viewer (+z), v = 1 is up', () => {
    const d = equirectDir(0.75, 0.5);
    expect(d.z).toBeCloseTo(1);
    expect(equirectDir(0.3, 1).y).toBeCloseTo(1);
  });

  it('straight ahead is the image centre, full weight', () => {
    const p = dirToCamera({ x: 0, y: 0, z: 1 }, 60, 4 / 3, true);
    expect(p).toEqual({ u: 0.5, v: 0.5, w: 1 });
  });

  it("Owyn's left (+x) is the camera image's right... mirrored: the visitor on his left appears on the image's left", () => {
    // camera looks +z like Owyn: its right is -x, so +x lands on the image's left (u < 0.5)
    expect(dirToCamera(norm({ x: 0.3, y: 0, z: 1 }), 60, 4 / 3, true).u).toBeLessThan(0.5);
    // an already mirrored image (camflip=0) puts it on the right
    expect(dirToCamera(norm({ x: 0.3, y: 0, z: 1 }), 60, 4 / 3, false).u).toBeGreaterThan(0.5);
  });

  it('below (the visitor\'s shirt, lighting the chin) is the bottom of the image', () => {
    expect(dirToCamera(norm({ x: 0, y: -0.3, z: 1 }), 60, 4 / 3, true).v).toBeGreaterThan(0.5);
  });

  it('the frame edge is reached at half the FOV and clamps beyond it', () => {
    const t = Math.tan(Math.PI / 6);
    expect(dirToCamera(norm({ x: -t, y: 0, z: 1 }), 60, 4 / 3, true).u).toBeCloseTo(1);
    expect(dirToCamera(norm({ x: -3, y: 0, z: 1 }), 60, 4 / 3, true).u).toBe(1);
  });

  it('weight fades to 0 at the side horizon and behind', () => {
    expect(dirToCamera({ x: 1, y: 0, z: 0 }, 60, 4 / 3, true).w).toBe(0);
    expect(dirToCamera({ x: 0, y: 0, z: -1 }, 60, 4 / 3, true).w).toBe(0);
    expect(dirToCamera(norm({ x: 1, y: 0, z: 0.2 }), 60, 4 / 3, true).w).toBeGreaterThan(0);
  });
});

describe('camera env normalisation', () => {
  const after = (mean: RGB) => {
    const g = normaliseGain(mean);
    return mean.map((c, i) => c * g[i]!) as RGB;
  };

  it('brings a normal room to the target luminance', () => {
    expect(luminance(after([0.2, 0.2, 0.2]))).toBeCloseTo(0.3);
  });

  it('clamps the gain: a dark room is lifted at most 4x, a bright one dimmed at most 2x', () => {
    expect(luminance(after([0.01, 0.01, 0.01]))).toBeCloseTo(0.04);
    expect(luminance(after([2, 2, 2]))).toBeCloseTo(1);
  });

  it('mostly removes a colour cast but keeps some', () => {
    const orange: RGB = [0.4, 0.2, 0.08];
    const out = after(orange);
    const ratio = (c: RGB) => c[0] / c[2];
    expect(ratio(out)).toBeLessThan(ratio(orange) * 0.6);
    expect(ratio(out)).toBeGreaterThan(1);
  });

  it('a red patch stays red relative to a neutral room (the chin picks up a red shirt)', () => {
    const g = normaliseGain([0.2, 0.2, 0.2]);
    const shirt = [0.5, 0.05, 0.05].map((c, i) => c * g[i]!);
    expect(shirt[0]! / shirt[1]!).toBeCloseTo(10);
  });

  it('tints a light toward the room without changing its luminance, gently', () => {
    const key: RGB = [1, 0.91, 0.84];
    const t = tintToward(key, [0.1, 0.3, 0.1], 0.3);
    expect(luminance(t)).toBeCloseTo(luminance(key));
    expect(t[1] / t[0]).toBeGreaterThan(key[1] / key[0]);
    expect(t[1] / t[0]).toBeLessThan((key[1] / key[0]) * 1.3);
    expect(tintToward(key, [0.1, 0.3, 0.1], 0)).toEqual(key.map((c) => expect.closeTo(c, 6)));
  });

  it('smooths over time', () => {
    expect(smoothAlpha(Infinity, 1)).toBe(1);
    expect(smoothAlpha(0.5, 1.2)).toBeCloseTo(0.34, 2);
  });
});

describe('camera env config', () => {
  it('auto by default, strength 0.75, off on the low tier unless forced', () => {
    const c = cameraEnvConfigFrom(new URLSearchParams(''));
    expect(c).toEqual({ mode: 'auto', strength: 0.75 });
    expect(cameraEnvPlan(c, 'high')).toEqual({ on: true, hz: 2 });
    expect(cameraEnvPlan(c, 'mid')).toEqual({ on: true, hz: 1 });
    expect(cameraEnvPlan(c, 'low').on).toBe(false);
    expect(cameraEnvPlan(cameraEnvConfigFrom(new URLSearchParams('camenv=1')), 'low').on).toBe(true);
    expect(cameraEnvPlan(cameraEnvConfigFrom(new URLSearchParams('camenv=0')), 'high').on).toBe(false);
    expect(cameraEnvConfigFrom(new URLSearchParams('camenvk=3')).strength).toBe(1);
  });
});
