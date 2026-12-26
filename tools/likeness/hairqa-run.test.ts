import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hairQuality } from './hairqa-run';
import type { Img } from './metrics';
import { lookView } from './realism-run';

const S = 200;
let work: string;
beforeEach(() => (work = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-hairqa-'))));
afterEach(() => fs.rmSync(work, { recursive: true, force: true }));

/** face landmarks on a plane facing the camera, x to the subject's left, y up (m) */
const face = () => {
  const m: Array<number[] | null> = new Array(478).fill(null);
  const set = (ids: number[], x: number, y: number) => ids.forEach((i, k) => (m[i] = [x, y - k * 0.012, 0]));
  m[1] = [0, -0.01, 0.02];
  m[33] = [-0.03, 0.02, 0];
  m[263] = [0.03, 0.02, 0];
  m[61] = [-0.02, -0.03, 0];
  m[291] = [0.02, -0.03, 0];
  [70, 63, 105, 66, 107, 300, 293, 334, 296, 336].forEach((i) => (m[i] = [0, 0.035, 0]));
  set([162, 127, 234, 93, 132, 58], -0.07, 0.03);
  set([389, 356, 454, 323, 361, 288], 0.07, 0.03);
  m[172] = [-0.06, -0.06, 0];
  m[397] = [0.06, -0.06, 0];
  return m;
};
const noisy = (bald: boolean): Img => {
  const data = new Uint8Array(4 * S * S);
  for (let k = 0; k < S * S; k++) {
    const v = bald ? 150 : (k * 7919) % 11 < 7 ? 20 + (k % 40) : 150;
    data.set([v, v, v, 255], 4 * k);
  }
  return { w: S, h: S, data };
};

function setup() {
  const views = new Map<string, any>();
  return {
    views,
    render: async (view: any, file: string) => {
      views.set(file, view);
      fs.writeFileSync(file, '');
    },
    readPng: (f: string) => noisy(!!views.get(f).bald),
    camView: (yaw: number) => ({ ...lookView([0, 0, 0], yaw, 0, 0.3, S) }),
    model3d: face(),
    work,
  };
}

describe('hair quality pass', { timeout: 60_000 }, () => {
  it('measures scalp, beard, sideburns and flicker, and keeps only the first two sequence frames', async () => {
    const o = setup();
    const out = await hairQuality({ ...o, frames: 3 });
    expect(out['hairqa.beard.coverage']).toBeGreaterThan(0.3);
    expect(out['hairqa.beard.coverage']).toBeLessThan(1);
    expect(out['hairqa.scalp.sparkle']).toBeGreaterThanOrEqual(0);
    expect(out['hairqa.sideburnL.mean']).toBeGreaterThan(0);
    expect(out['hairqa.sideburnR.mean']).toBeGreaterThan(0);
    expect(out['hairqa.orbit.flicker']).toBeDefined();
    expect(out['hairqa.wind.ratio']).toBeDefined();
    expect(fs.readdirSync(work).filter((f) => f.startsWith('seq-') && /_2\.png$/.test(f))).toEqual([]);
    expect(fs.existsSync(path.join(work, 'seq-wind_1.png'))).toBe(true);
    // the wind sequence is deterministic: a fan and a clock stepping at 30 fps
    expect(o.views.get(path.join(work, 'seq-wind_1.png'))).toMatchObject({ wind: { strength: 1 }, time: 10 + 1 / 30 });
    expect(Object.keys(out).every((k) => k.startsWith('hairqa.'))).toBe(true);
  });

  it('skips the sequences without temporal frames and the regions without landmarks', async () => {
    const out = await hairQuality({ ...setup(), frames: 0, model3d: new Array(478).fill(null) });
    expect(out).toEqual({});
  });
});
