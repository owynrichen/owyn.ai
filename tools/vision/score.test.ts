import { describe, expect, it } from 'vitest';
import { bigEnough, casesFor, clearlyOver, hidden, interval, lightCases, missed, plainCases, random, rates, SIZES, table } from './score.ts';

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

  it('makes bad light of both kinds, repeatably, for one person or two', () => {
    const c = lightCases(random(1), 20);
    expect(c.map((k) => k.effect).filter((e) => e === 'dark')).toHaveLength(20);
    expect(c.every((k) => k.light!.gain > 0.03 && k.light!.gain < 1.05 && !k.second)).toBe(true);
    expect(lightCases(random(1), 20)).toEqual(c);
    expect(lightCases(random(1), 5, 'beside').every((k) => k.second === 'beside' && k.size >= 56)).toBe(true);
  });

  it('puts people in front of a plain wall and a window, and one alone up close', () => {
    const alone = plainCases(random(3));
    expect(alone.map((k) => [k.backdrop, k.effect === 'none', !!k.light?.window])).toEqual([['wall', true, false], ['wall', false, true], ['close', true, false], ['close', false, false]]);
    expect(alone.every((k) => (k.effect === 'none') === !k.light)).toBe(true);
    expect(plainCases(random(3))).toEqual(alone);
    expect(plainCases(random(3), 'beside').map((k) => [k.backdrop, k.second])).toEqual([['wall', 'beside'], ['wall', 'beside']]);
  });

  it('counts only the skin inside a drawn outline', () => {
    const face = { x: 0, y: 0, w: 100, h: 100 };
    const left = [{ x: -100, y: -100, w: 150, h: 300 }];
    expect(hidden(face, left)).toBeLessThan(0.6);
    expect(hidden(face, left, null, [[[5, 20], [40, 20], [40, 80], [5, 80]]])).toBe(1);
  });

  it('gives honest intervals', () => {
    expect(interval(0, 0)).toEqual([0, 1]);
    const [lo, hi] = interval(0, 300);
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThan(0.01);
    expect(interval(5, 10)[0]).toBeCloseTo(0.237, 2);
  });

  it('names a group only when it is clearly over the limit', () => {
    const row = (group: string, n: number, k: number) => ({ group, n, missed: k, people: 1, taken: n, missedTaken: k });
    expect(clearlyOver([row('fine', 1000, 5), row('unsure', 50, 1), row('worse', 350, 10)]).map((r) => r.group)).toEqual(['worse']);
    // misses in pictures that are refused don't count, and a group whose every picture is refused can't be judged
    expect(clearlyOver([{ ...row('dim', 350, 10), taken: 300, missedTaken: 0 }, { ...row('night', 9, 9), taken: 0, missedTaken: 0 }])).toEqual([]);
  });

  it('groups misses and prints them', () => {
    const rows = rates([{ missed: true, refused: true, person: 'a', g: '10' }, { missed: false, refused: false, person: 'a', g: '10' }, { missed: false, refused: false, person: 'b', g: ['9', '10'] }, { missed: true, refused: false, person: 'c', g: null }], (r) => r.g);
    expect(rows).toEqual([{ group: '9', n: 1, missed: 0, people: 1, taken: 1, missedTaken: 0 }, { group: '10', n: 3, missed: 1, people: 2, taken: 2, missedTaken: 0 }]);
    expect(table('Tone', rows).split('\n')[3]).toMatch(/^\| 10 \| 2 \| 3 \| 1 \| 33\.3% \(.* \| 0 of 2 \| 0\.0% \(/);
  });
});
