import { describe, expect, it } from 'vitest';
import { FIXED_VIEWS, lookView, realismRenders, type RealView } from './realism-run';

const model3d = () => {
  const m: Array<number[] | null> = new Array(478).fill(null);
  for (const [, ids] of FIXED_VIEWS) for (const i of ids) m[i] = [(i % 7) / 1000, (i % 5) / 1000, 0.1];
  for (const i of [17, 152, 434, 397, 214, 172]) m[i] ??= [0, -0.05, 0.1];
  return m;
};
const photo = (jaw: number) => ({ view: { w: 100, h: 80, fullW: 200, fullH: 160, offX: 10, offY: 5, fy: 300 }, blend: { jawOpen: jaw }, lm: [[1, 2]] });
const pose = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 1], dist_m: 0.6, yaw_deg: 3 };

describe('lookView', () => {
  it('points at the target with the requested field across the image', () => {
    const v = lookView([0.1, 0.2, 0.3], 40, 10, 0.2, 500);
    const q = v.R.map((r, i) => r[0]! * 0.1 + r[1]! * 0.2 + r[2]! * 0.3 + v.t[i]!);
    expect(q[0]).toBeCloseTo(0);
    expect(q[1]).toBeCloseTo(0);
    expect(q[2]).toBeCloseTo(0.6);
    expect(v.fy).toBeCloseTo((500 * 0.6) / 0.2);
  });
});

describe('realism renders', () => {
  it('renders fixed views, parallax and photo poses, with the passes each needs', async () => {
    const shots: Array<{ view: any; file: string }> = [];
    const site: string[] = [];
    const out = await realismRenders({
      render: async (view, file) => void shots.push({ view, file }),
      site: async (_v, file) => void site.push(file),
      skinPoints: async (_v, pts) => pts.map((_, i) => (i % 2 ? null : [0, 0, 0.1, 0, 0, 1])),
      model3d: model3d(), photos: { a: photo(0.5), b: photo(0) }, poses: { a: pose, b: pose }, work: '/w', px: 300,
    });
    const fixed = out.fixed as any, pairs = out.pairs as any, parallax = out.parallax as any;
    expect(Object.keys(fixed)).toEqual(FIXED_VIEWS.map(([n]) => n));
    expect(Object.keys(fixed.front.files)).toEqual(['rgb', 'skin', 'clayhair', 'claybald', 'albedo', 'normal']);
    expect(Object.keys(fixed['cu-eyes'].files)).toEqual(['clayhair', 'claybald', 'albedo', 'normal']);
    expect(Object.keys(fixed.below.files)).toEqual(['clayhair', 'claybald']);
    expect(fixed.front.mmPx).toBeCloseTo(280 / 300);
    expect(site.every((f) => f.includes('real-site-'))).toBe(true);
    expect(parallax.front.points).toHaveLength(98); // the rays that hit
    expect(pairs.a).toMatchObject({ k: 2, size: 200, yaw: 3 });
    expect(pairs.a.mmPx).toBeCloseTo(600 / 600);
    const bald = shots.find((s) => s.file === '/w/real-a_skin.png')!.view;
    expect(bald).toMatchObject({ bald: true, w: 200, h: 160, offX: 20, fy: 600, morphs: { jawOpen: 0.5 } });
    expect(shots.find((s) => s.file === '/w/real-b_rgb.png')!.view.morphs).toBeUndefined();
  });

  it('leaves out views whose landmarks were not found, and the site renders without a site page', async () => {
    const none = await realismRenders({ render: async () => {}, site: null, skinPoints: async () => [], model3d: new Array(478).fill(null), photos: {}, poses: {}, work: '/w' });
    expect(none).toEqual({ fixed: {}, parallax: {}, pairs: {} });
    const m: Array<number[] | null> = new Array(478).fill(null);
    m[6] = [0, 0, 0.1];
    const one = await realismRenders({ render: async (_v: RealView | object) => {}, site: null, skinPoints: async () => [], model3d: m, photos: {}, poses: {}, work: '/w' });
    expect((one.fixed as any).front.site).toBeNull();
  });
});
