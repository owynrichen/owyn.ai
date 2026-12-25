import { describe, expect, it } from 'vitest';
import { SKIN_LOOK } from '../../src/skin';
import { HAIR_LOOK } from '../../src/hairlook';
import { CHECKS, type Check, type Row } from '../likeness/checklist';
import { allChecks } from './job';
import { KNOBS, lookOf, movesCheck, settingsOf } from './knobs';
import { heldOutAgrees, judge, keyOf, nextStep, overPhotos, score, splitPhotos, startValues, stopReason, targets, type State } from './loop-lib';

const check = (id: string, over: Partial<Check>): Check => ({ id, what: '', value: () => 0, noise: 0.1, ...over });
const row = (c: Check, value: number | null): Row => ({ check: c, value, noise: 0.1, marginal: false, pass: value === null ? null : value >= (c.min ?? -Infinity) && value <= (c.max ?? Infinity) });
const pores = check('skin.pores', { min: -0.4, max: 0.5, block: true });
const tone = check('skin.regionTone', { max: 4 });
const guard = check('perc.lpips.skin', { max: 0.4, noise: 0.01 });
const rows = (p: number | null, t: number | null = 1, g: number | null = 0.3) => [row(pores, p), row(tone, t), row(guard, g)];

describe('knobs', () => {
  it('start where the client is, inside their range, and name real checks', () => {
    const ids = allChecks().map((c) => c.id);
    for (const [id, k] of Object.entries(KNOBS)) {
      expect(k.start, id).toBeGreaterThanOrEqual(k.min);
      expect(k.start, id).toBeLessThanOrEqual(k.max);
      for (const m of k.moves) expect(ids.some((c) => movesCheck({ ...k, moves: [m] }, c)), `${id} ${m}`).toBe(true);
      if (k.layer === 'shading') expect(k.start, id).toBe({ ...SKIN_LOOK, ...HAIR_LOOK }[k.name as keyof typeof HAIR_LOOK]);
    }
    // everything Owyn set himself is marked as his
    for (const k of Object.values(KNOBS)) if (k.name in HAIR_LOOK) expect(k.owyns).toBe(true);
  });
  it('turn into settings only where they differ', () => {
    const v = { ...startValues(['shading.rough', 'texture.detail', 'shading.detail']), 'shading.rough': 1.2, 'texture.detail': 1.4 };
    expect(lookOf(v)).toBe('rough:1.2');
    expect(settingsOf(v, 'texture')).toEqual([['detail', 1.4]]);
  });
});

describe('photos', () => {
  it('holds a third back', () => expect(splitPhotos(['c', 'a', 'b', 'd', 'e'])).toEqual({ tune: ['a', 'c', 'd'], held: ['b', 'e'] }));
  it('recomputes the per-photo numbers over a set: median of the realism ones, mean of the suite\'s', () => {
    const real = { a: { x: 1 }, b: { x: 5 }, c: { x: 2, gone: 1 }, d: { x: 9 } };
    const suite = { a: { metrics: { nme: 1 } }, b: { metrics: { nme: 3, other: 1 } }, c: {} };
    const all = { 'real.x': 0, 'real.fixed': 7, nme: 0 };
    expect(overPhotos(all, real, suite, ['a', 'b', 'c'])).toEqual({ 'real.x': 2, 'real.fixed': 7, nme: 2 });
    expect(overPhotos(all, real, suite, ['a', 'b'])['real.x']).toBe(3);
    expect(overPhotos(all, real, suite, ['zz'])).toEqual(all);
  });
});

describe('accepting a round', () => {
  it('needs the target to improve by more than twice its noise', () => {
    expect(judge(rows(-0.8), rows(-0.5), 'skin.pores').ok).toBe(true);
    expect(judge(rows(-0.8), rows(-0.65), 'skin.pores')).toMatchObject({ ok: false, reasons: [expect.stringContaining('less than twice')] });
  });
  it('refuses new failures, worse blocking checks, worse guards, lost measurements and a broken budget', () => {
    const why = (a: Row[], b: Row[], budget?: string[]) => judge(a, b, 'skin.pores', budget).reasons.join();
    expect(why(rows(-0.8), rows(-0.5, 4.1))).toBe('skin.regionTone passed and now fails');
    expect(why(rows(-0.8), rows(-0.5, 1, 0.33))).toContain('perc.lpips.skin got worse');
    expect(why(rows(-0.8), rows(-0.5, null))).toContain('no longer be measured');
    expect(why(rows(-0.8), rows(-0.5), ['7 MB'])).toBe('7 MB');
    expect(why(rows(-0.8), rows(-0.5, 3.9))).toBe(''); // a passing check that doesn't block may move inside its limits
    const r = judge(rows(0), rows(-0.35, 5), 'skin.regionTone');
    expect(r.reasons.join()).toContain('skin.pores got worse by 0.350');
    expect(r.broken).toBeCloseTo(3.5);
  });
  it('asks the Bayesian search for a lower total', () => {
    expect(score(rows(-0.8, 5))).toBeCloseTo(2 * 4 + 10);
    expect(judge(rows(-0.8), rows(-0.5), 'score').ok).toBe(true);
    expect(judge(rows(-0.8), rows(-0.75), 'score').reasons[0]).toContain('total shortfall');
  });
  it('listens to the held-out photos for what was aimed at and for the guards', () => {
    expect(heldOutAgrees(rows(-0.8), rows(-0.5), ['skin.pores'])).toEqual([]);
    expect(heldOutAgrees(rows(-0.5, 1, 0.3), rows(-0.8, 3, 0.35), ['skin.pores'])).toHaveLength(2);
    expect(heldOutAgrees([], rows(null), [])).toEqual([]);
  });
});

const state = (over: Partial<State> = {}): State => {
  const knobs = ['texture.detail', 'texture.even'];
  return {
    session: 's', head: 'h', sha256: 'x', layers: ['texture'], knobs, search: 'steps', limits: { rounds: 10, hours: 3, accepted: 3, rejected: 10 }, started: '', best: 0, since: 0,
    rounds: [{ n: 0, run: 'r0', values: startValues(knobs), parent: '', target: 'start', verdict: 'start', reasons: [], score: 0, broken: 0, checks: {} }], ...over,
  };
};
const rejected = (n: number, verdict: 'accepted' | 'rejected' = 'rejected') => ({ ...state().rounds[0]!, n, verdict, target: 'skin.pores' });

describe('the next round', () => {
  it('goes for the worst blocking check first', () => expect(targets(rows(-0.5, 9))).toEqual(['skin.pores', 'skin.regionTone']));
  it('steps one knob both ways, then further, and never repeats', () => {
    const s = state(), tried = new Set([keyOf(s.rounds[0]!.values)]), seen: number[] = [];
    for (;;) {
      const n = nextStep(s, rows(-0.8), tried);
      if (!n) break;
      expect(n.target).toBe('skin.pores');
      tried.add(keyOf(n.values));
      seen.push(n.values['texture.detail']!);
    }
    expect(seen).toEqual([1.2, 0.8, 1.4, 0.6]);
  });
  it('keeps the direction that worked, and moves to the next check when no knob is left', () => {
    const down = { ...rejected(1, 'accepted'), run: 'r1', parent: 'r0', values: { 'texture.detail': 0.8, 'texture.even': 0 } };
    expect(nextStep(state({ rounds: [state().rounds[0]!, down], best: 1 }), rows(-0.8), new Set())!.values['texture.detail']).toBe(0.6);
    expect(nextStep(state(), rows(0, 9), new Set())).toMatchObject({ target: 'skin.regionTone', values: { 'texture.even': 0.2 } });
    expect(nextStep(state(), rows(0), new Set())).toBeNull();
  });
});

describe('stopping', () => {
  const why = (rounds: State['rounds'], hours = 0, r = rows(-0.8), over: Partial<State> = {}) => stopReason(state({ rounds: [...state().rounds, ...rounds], ...over }), r, hours);
  it('at a pass, at a checkpoint and at every budget', () => {
    expect(why([])).toBeNull();
    expect(why([], 0, rows(0))).toContain('every blocking check passes');
    expect(why([1, 2, 3].map((n) => rejected(n, 'accepted')))).toContain("Owyn's turn");
    expect(why(Array.from({ length: 10 }, (_, i) => rejected(i + 1)))).toContain('10 rejected in a row');
    expect(why([rejected(1), rejected(2)], 0, rows(-0.8), { limits: { rounds: 2, hours: 3, accepted: 3, rejected: 10 } })).toContain('2 rounds');
    expect(why([rejected(1)], 3.1)).toContain('3 h');
    expect(why([1, 2, 3].map((n) => rejected(n, 'accepted')), 0, rows(-0.8), { since: 4 })).toBeNull();
  });
});

it('has limits on every check the loop scores', () => expect(CHECKS.length).toBeGreaterThan(40));
