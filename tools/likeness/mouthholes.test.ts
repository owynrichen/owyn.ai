import { describe, expect, it } from 'vitest';
import type { Img } from './metrics';
import { MOUTH_STATES, mouthHoles, mouthView } from './mouthholes';

const model3d = () => {
  const m: Array<number[] | null> = new Array(478).fill(null);
  m[61] = [-0.02, 0, 0.1];
  m[291] = [0.02, 0, 0.1];
  m[0] = [0, 0.008, 0.1];
  m[17] = [0, -0.008, 0.1];
  return m;
};
const image = (hole: boolean): Img => {
  const data = new Uint8Array(4 * 384 * 384).fill(128);
  // a magenta patch enclosed by grey, at the image centre (where the camera looks: the mouth)
  if (hole) for (let y = 190; y < 194; y++) for (let x = 190; x < 194; x++) data.set([255, 0, 255, 255], 4 * (y * 384 + x));
  return { w: 384, h: 384, data };
};

describe('mouth holes', () => {
  it('aims the camera at the mouth centre from the given angle', () => {
    const v = mouthView([0, 0, 0.1], 0, 0);
    // the target lands on the principal point, 0.4 m away
    expect(v.R[2]![0]! * 0 + v.R[2]![2]! * 0.1 + v.t[2]!).toBeCloseTo(0.4);
    expect(v.R[0]![2]! * 0.1 + v.t[0]!).toBeCloseTo(0);
    expect(mouthView([0, 0, 0.1], 30, 10).R[0]![0]).toBeCloseTo(Math.cos(Math.PI / 6));
  });

  it('counts background seen inside the mouth per open state, against a magenta background with hair hidden', async () => {
    const views: any[] = [];
    const render = async (v: object, file: string) => void views.push({ ...v, file });
    const out = await mouthHoles({ render, readPng: () => image(true), model3d: model3d(), work: '/w', clay: true });
    const open = Object.keys(MOUTH_STATES).filter((s) => s !== 'closed');
    expect(Object.keys(out).sort()).toEqual(open.map((s) => `mouth.${s}.holePx`).sort());
    expect(out['mouth.aa.holePx']).toBeGreaterThan(0);
    // 8 angles x (textured + clay) per open state
    expect(views).toHaveLength(open.length * 16);
    expect(views[0]).toMatchObject({ background: 0xff00ff, hideHair: true, cullHeadBack: true });
    expect(views.filter((v) => v.clay)).toHaveLength(open.length * 8);
  });

  it('finds nothing on a closed surface, and skips heads without lip landmarks', async () => {
    const render = async () => {};
    const none = await mouthHoles({ render, readPng: () => image(false), model3d: model3d(), work: '/w' });
    expect(Object.values(none)).toEqual([0, 0, 0]);
    expect(await mouthHoles({ render, readPng: () => image(true), model3d: new Array(478).fill(null), work: '/w' })).toEqual({});
  });
});
