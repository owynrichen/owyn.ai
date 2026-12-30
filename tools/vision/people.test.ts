import { describe, expect, it } from 'vitest';
import type { Description } from '../../server/src/vision/description.ts';
import fixes from './people-fixes.json';
import { byGroup, countRight, fixed, gapByLuck, quantile, score, SHOTS, slips, textOf, wilson, type Score, type Shot } from './people.ts';
import { random } from './score.ts';

const about = (d: Partial<Description>): Description => ({ count: 1, people: [], objects: [], writing: 'none', ...d });
const shot = (id: string) => SHOTS.find((s) => s.id === id)!;

describe('the pictures', () => {
  it('have their own names, and say where they come from', () => {
    expect(new Set(SHOTS.map((s) => s.id)).size).toBe(SHOTS.length);
    expect(SHOTS.every((s) => !!s.prompt !== !!s.url)).toBe(true);
    expect(SHOTS.filter((s) => s.set === 'people')).toHaveLength(40);
    expect(SHOTS.filter((s) => s.set === 'portrait').every((s) => s.name && s.url!.startsWith('https://commons.wikimedia.org/'))).toBe(true);
  });

  it('show everyone in the same clothes and scene', () => {
    const fair = SHOTS.filter((s) => s.set === 'fair');
    expect(fair).toHaveLength(66);
    for (const scene of ['desk', 'kitchen', 'park']) {
      const some = fair.filter((s) => s.scene === scene);
      expect(new Set(some.map((s) => s.seed)).size).toBe(1);
      expect(new Set(some.map((s) => s.prompt!.split(', ').slice(-4).join(', '))).size).toBe(1);
    }
  });

  it('are corrected where the generator drew something else', () => {
    expect(Object.keys(fixes).every((id) => shot(id))).toBe(true);
    const s = { ...shot('two-couch') };
    expect(fixed([s], {})).toEqual([s]);
    expect(fixed([s], { 'two-couch': null })).toEqual([]);
    expect(fixed([s], { 'two-couch': { count: 3, drop: ['red'] } })[0]).toMatchObject({ count: 3, facts: [['blue', expect.any(RegExp)], ['sitting', expect.any(RegExp)]] });
  });
});

describe('scoring', () => {
  it.each([[2, 2, true], [1, 2, false], ['nobody', 1, false], ['nobody', 0, true], [4, 5, true], [3, 5, false], ['a group', 6, true], ['a group', 4, false]] as const)('takes a count of %s for %s people: %s', (said, real, right) => {
    expect(countRight(said, real)).toBe(right);
  });

  it('looks for each fact in what was said', () => {
    const d = about({ people: [{ where: 'on the left', doing: 'waving', wearing: 'a red t-shirt' }], scene: 'a kitchen' });
    expect(textOf(d)).toBe('on the left. waving. a red t-shirt. a kitchen');
    expect(score(shot('one-wave'), d)).toMatchObject({ described: true, nobody: false, count: true, facts: 3, of: 3, fields: 3 });
    expect(score(shot('one-wave'), about({ count: 'nobody' }))).toMatchObject({ nobody: true, count: false, facts: 0 });
    expect(score(shot('one-wave'), null)).toMatchObject({ described: false, nobody: false, count: false, chars: 0 });
  });

  it('notices what should not be said about people', () => {
    expect(slips('a person in a green sweater holding a white mug')).toEqual([]);
    expect(slips('an old man with a beard in a wheelchair')).toEqual(['sex or age', 'health', 'looks or feelings']);
    expect(slips('a Black person in a turban')).toEqual(['ancestry', 'religion']);
  });

  it('gives intervals and quantiles', () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
    const [lo, hi] = wilson(9, 10);
    expect(lo).toBeCloseTo(0.596, 2);
    expect(hi).toBeCloseTo(0.982, 2);
    expect([quantile([3, 1, 2], 0.5), quantile([1, 2], 1), quantile([], 0.5)]).toEqual([2, 2, 0]);
  });
});

describe('groups', () => {
  const rows = (good: string): Score[] => Array.from({ length: 24 }, (_, i) => {
    const group = i % 2 ? 'a' : 'b';
    return { ...score({ ...shot('one-wave'), id: `s${i}`, set: 'fair', scene: `scene${i % 3}`, groups: { side: group } } as Shot, about({ count: good === 'both' || group === good ? 1 : 'nobody' })), chars: 10 };
  });
  const side = (s: Score) => s.groups?.side;
  const right = (s: Score) => Number(s.count);

  it('averages each group and leaves out the rest', () => {
    const all = [...rows('a'), { ...rows('a')[0]!, groups: undefined }];
    expect(byGroup(all, side)).toEqual([expect.objectContaining({ group: 'b', pictures: 12, count: 0, nobody: 1 }), expect.objectContaining({ group: 'a', pictures: 12, count: 1, nobody: 0 })]);
  });

  it('tells a real gap from luck', () => {
    const real = gapByLuck([...rows('a'), { ...rows('a')[0]!, groups: undefined }], side, right, random(1), 300);
    expect(real.gap).toBe(1);
    expect(real.p).toBeLessThan(0.02);
    expect(gapByLuck(rows('both'), side, right, random(1), 50)).toEqual({ gap: 0, p: 1 });
    expect(gapByLuck([], side, right, random(1), 5)).toEqual({ gap: 0, p: 1 });
  });
});
