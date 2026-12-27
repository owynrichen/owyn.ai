import { describe, expect, it } from 'vitest';
import { bigEnough, casesFor, clearlyOver, hidden, interval, missed, random, rates, SIZES, table } from './score.ts';

const face = { x: 100, y: 100, w: 40, h: 50 };
const points = [112, 118, 128, 118, 120, 130, 113, 140, 127, 140];

describe('scoring covered faces', () => {
  it('a face is missed when a feature or more than a fifth of it shows', () => {
    expect(missed(face, points, [{ x: 90, y: 90, w: 60, h: 70 }])).toBe(false);
    expect(missed(face, points, [])).toBe(true);
    // an eye peeps out
    expect(missed(face, points, [{ x: 117, y: 85, w: 60, h: 90 }])).toBe(true);
    // the features are covered, the rest isn't
    expect(missed(face, points, [{ x: 109, y: 112, w: 22, h: 32 }])).toBe(true);
    // that eye is behind something
    expect(missed(face, points, [{ x: 117, y: 85, w: 60, h: 90 }], { x: 90, y: 90, w: 28, h: 70 })).toBe(false);
    expect(hidden(face, [], { x: 0, y: 0, w: 1000, h: 1000 })).toBe(1);
    expect(hidden(face, [{ x: 0, y: 0, w: 1000, h: 1000 }])).toBe(1);
  });

  it('tries every size plain, and every effect and turn near and far, repeatably', () => {
    const c = casesFor(random(1));
    expect(c.slice(0, SIZES.length + 1).map((k) => k.size)).toEqual([0, ...SIZES]);
    expect([0, 16, 40].map((size) => bigEnough({ ...c[0]!, size }))).toEqual([true, false, true]);
    expect(c.filter((k) => k.size === 64 && k.effect !== 'none')).toHaveLength(6);
    expect(new Set(c.map((k) => Math.abs(k.turn)))).toEqual(new Set([0, 30, 60, 90]));
    expect(casesFor(random(1))).toEqual(c);
    expect(casesFor(random(2))).not.toEqual(c);
  });

  it('gives honest intervals', () => {
    expect(interval(0, 0)).toEqual([0, 1]);
    const [lo, hi] = interval(0, 300);
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThan(0.01);
    expect(interval(5, 10)[0]).toBeCloseTo(0.237, 2);
  });

  it('names a group only when it is clearly over the limit', () => {
    const row = (group: string, n: number, k: number) => ({ group, n, missed: k, people: 1 });
    expect(clearlyOver([row('fine', 1000, 5), row('unsure', 50, 1), row('worse', 350, 10)]).map((r) => r.group)).toEqual(['worse']);
  });

  it('groups misses and prints them', () => {
    const rows = rates([{ missed: true, person: 'a', g: '10' }, { missed: false, person: 'a', g: '10' }, { missed: false, person: 'b', g: '9' }, { missed: true, person: 'c', g: null }], (r) => r.g);
    expect(rows).toEqual([{ group: '9', n: 1, missed: 0, people: 1 }, { group: '10', n: 2, missed: 1, people: 1 }]);
    expect(table('Tone', rows).split('\n')[3]).toMatch(/^\| 10 \| 1 \| 2 \| 1 \| 50\.0% \(/);
  });
});
