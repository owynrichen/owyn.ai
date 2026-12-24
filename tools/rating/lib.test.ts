import { describe, expect, it } from 'vitest';
import { agreement, consistency, makePairs, page, scores, selectViews, toRating, viewsOf, type Run, type Session } from './lib.ts';

let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const run = (id: string): Run => ({ id, head: `head-${id}`, glbSha256: id.repeat(8), shading: 'v2', renderer: 'GPU' });
const uuid = '5707B484-4998-4F11-A2D2-55AF16B09262';

describe('rating sheet', () => {
  it('maps work files to views, preferring the realism renders', () => {
    const full = ['model_0.png', 'real-front_rgb.png', 'model_30.png', `${uuid}_render.png`, `${uuid}_clay.png`, `${uuid}.png`];
    expect(viewsOf([full]).get('front')).toBe('real-front_rgb.png');
    const views = viewsOf([full, ['model_0.png', 'model_30.png', `${uuid}_render.png`]]);
    expect(Object.fromEntries(views)).toEqual({ front: 'model_0.png', yaw30: 'model_30.png', [`photo:${uuid}`]: `${uuid}_render.png` });
    expect(selectViews([...views.keys()], ['q34', 'photos'])).toEqual(['yaw30', `photo:${uuid}`]);
  });

  it('balances run pairs and sides, and repeats some later with the sides swapped', () => {
    for (let i = 0; i < 50; i++) {
      const pairs = makePairs(3, Array.from({ length: 12 }, (_, v) => `v${v}`), 40, random);
      expect(pairs).toHaveLength(40);
      const unique = pairs.filter((p) => p.of === undefined);
      expect(new Set(unique.map((p) => `${p.a} ${p.b} ${p.view}`)).size).toBe(34);
      expect(unique.filter((p) => p.a === 0 && p.b === 1).length).toBeGreaterThanOrEqual(11);
      pairs.forEach((p, at) => {
        if (p.of === undefined) return;
        expect(p.of).toBeLessThan(at);
        expect(pairs[p.of]).toMatchObject({ a: p.a, b: p.b, view: p.view, flip: !p.flip });
      });
    }
  });

  it('keeps run ids out of the page', () => {
    const s: Session = { session: 's1', date: '', topics: ['skin'], runs: [run('a'), run('b')], pairs: [{ a: 0, b: 1, view: 'front', flip: false }] };
    const html = page(s, [['img/x.png', 'img/y.png']]);
    expect(html).not.toContain('head-a');
    expect(html).not.toMatch(/https?:/);
    expect(html).toContain('img/x.png');
  });
});

describe('rating results', () => {
  const session: Session = {
    session: 's1', date: '2026-01-01', topics: ['skin'], runs: [run('a'), run('b')],
    pairs: [{ a: 0, b: 1, view: 'front', flip: false }, { a: 0, b: 1, view: 'front', flip: true, of: 0 }],
  };
  // left clearly, then right slightly with the sides swapped: head a both times
  const rating = toRating(session, { '0': { skin: -2, nonsense: 1 }, '1': { skin: 1, real: 9 } });

  it('stores numbers only, turned to "prefers b"', () => {
    expect(rating.answers.map((x) => [x.q, x.v, x.left])).toEqual([['skin', -2, 'a'], ['skin', -1, 'b']]);
  });

  it('scores heads and measures consistency', () => {
    const skin = scores([rating]).skin!;
    expect(skin.map((s) => s.head)).toEqual(['head-a@aaaaaaaa', 'head-b@bbbbbbbb']);
    expect(skin[0]!.score).toBeGreaterThan(0);
    expect(skin[0]!.score + skin[1]!.score).toBeCloseTo(0);
    expect(consistency([rating])).toEqual({ n: 1, same: 1 });
  });

  it('counts when a metric prefers the same head', () => {
    const metrics = (sat: number) => ({ values: { 'real.sat.cheek.log2': sat, 'real.albedo.asymDE': 2 }, spread: {} });
    const out = agreement([rating], new Map([['a', metrics(0.05)], ['b', metrics(0.8)]]));
    expect(out).toEqual([{ q: 'skin', check: 'skin.saturation', n: 2, agree: 2 }]);
  });
});
