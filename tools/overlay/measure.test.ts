import { describe, expect, it } from 'vitest';
import { byPhone, byTake, compare, dropMisreads, lift, liftAll, measure, MEASURES, medianFace, movement, project, quantile, rank, restFrames, restShapes, type Measures, type Pt } from './measure.ts';

const cam = { fy: 900, w: 1080, h: 720 };
const a = 0.2;
/** looking at the head from the front, turned by `a` */
const pose = { R: [[Math.cos(a), 0, -Math.sin(a)], [0, -1, 0], [-Math.sin(a), 0, -Math.cos(a)]], t: [0.01, 0.1, 0.6] };
const zeros = Object.fromEntries(MEASURES.map((k) => [k, 0])) as Measures;
const m = (over: Partial<Measures>) => ({ ...zeros, ...over });

describe('head coordinates', () => {
  it('lays a pixel back on the head point that made it, whatever the pose', () => {
    const q = [0.03, 0.07, 0.11];
    const [x, y] = lift(project(q, pose, cam), pose, cam, q[2]!);
    expect(x).toBeCloseTo(30);
    expect(y).toBeCloseTo(70);
    expect(liftAll([project(q, pose, cam)], pose, cam, [])[0]).not.toEqual([x, y]); // another depth, another place
  });

  it('measures outward and upward the same on both sides', () => {
    const f: Pt[] = Array.from({ length: 478 }, () => [0, 0]);
    f[291] = [30, 5];
    f[61] = [-26, 3];
    f[13] = [0, 4];
    f[14] = [0, -3];
    expect(measure(f)).toMatchObject({ cornerOut: 28, cornerUp: 4, lipGap: 7, cornerSkew: 2 });
  });
});

describe('misreads', () => {
  it('drops the frame where the face jumps, not one that moves', () => {
    const face = (dx: number): Pt[] => Array.from({ length: 478 }, () => [dx, 0]);
    expect(dropMisreads([face(0), face(2), null, face(1), face(80)]).map((f) => f?.[0]![0])).toEqual([0, 2, undefined, 1, undefined]);
  });
});

describe('rest', () => {
  const bs = Array.from({ length: 50 }, (_, i) => (i === 3 ? null : { mouthSmileLeft: i < 40 ? 0.1 : 0.9, eyeBlinkLeft: i % 2 }));
  it('is each shape’s low value, and the quietest frames ignore blinks', () => {
    expect(restShapes(bs).mouthSmileLeft).toBe(0.1);
    const quiet = restFrames(bs, 0.5);
    expect(quiet.every((i) => i < 40 && i !== 3)).toBe(true);
    expect(restShapes([null])).toEqual({});
  });
  it('turns faces into movement from the median rest', () => {
    const rest = medianFace([m({ cornerUp: 1 }), m({ cornerUp: 2 }), m({ cornerUp: 9 })]);
    expect(movement([m({ cornerUp: 5 }), null], rest).map((x) => x?.cornerUp)).toEqual([3, undefined]);
    expect(quantile([], 0.5)).toBeNaN();
  });
});

describe('comparison', () => {
  const his = Array.from({ length: 90 }, (_, i) => Math.sin(i / 5));
  it('reports size, bias and delay', () => {
    const c = compare(his.slice(3), his.slice(0, -3).map((x) => x / 2 + 1), 30);
    expect(c['lag ms']).toBe(100);
    expect(c['range, % of his']).toBeGreaterThan(45);
    expect(c['range, % of his']).toBeLessThan(55);
    expect(c.bias).toBeCloseTo(1, 0);
    expect(compare(his, his.slice(2).concat([0, 0]), 30)['lag ms']).toBe(-67);
  });
  it('has nothing to say about a curve that never moves', () => {
    expect(compare([1, 1], [2, 2])).toMatchObject({ r: null, rmse: 1 });
  });

  const curve = Array.from({ length: 60 }, (_, i) => m({ cornerUp: i >= 30 ? 10 : 0, lipGap: 1 }));
  const flat = Array.from({ length: 60 }, (_, i) => (i === 40 ? null : m({ lipGap: 1 })));
  it('ranks spans by how far off they are for his range, with the measures that are', () => {
    const g = rank(curve, flat, [{ t0: 0, t1: 0.5, label: 'still' }, { t0: 1.1, t1: 1.9, label: 'smile' }, { t0: 5, t1: 6, label: 'after the end' }], ['cornerUp', 'lipGap'], 30);
    expect(g.map((x) => x.label)).toEqual(['smile', 'still']);
    expect(g[0]!.top[0]).toEqual({ measure: 'cornerUp', his: 10, ours: 0, gap: -10 });
    expect(g[0]!.score).toBeCloseTo(0.71);
  });
  it('averages per phoneme, stress and silence aside', () => {
    const p = byPhone(curve, flat, [['AA1', 0.1, 0.3], ['AA0', 1.5, 1.51], ['sil', 0, 0.1], ['M', 9, 9.1]], 30);
    expect(Object.keys(p)).toEqual(['AA']);
    expect(p.AA).toMatchObject({ n: 2, cornerUp: -5 });
  });
  it('takes each expression at its strongest', () => {
    const bs = curve.map((x, i) => (i === 50 ? null : { mouthSmileLeft: x.cornerUp / 10, eyeLookInLeft: 1 }));
    expect(byTake(curve, flat, bs, [['grin', 0, 2]], 30).grin).toMatchObject({ his: { cornerUp: 10 }, ours: { cornerUp: 0 } });
  });
});
