import { describe, expect, it } from 'vitest';
import { SCRIPT } from '../mirror/script.ts';
import { MEASURES, type Measures } from './measure.ts';
import { apart, bestFrame, closest, keysOf, mix, rows, STATES, yawOf } from './states.ts';

const at = (m: Partial<Measures> = {}) => ({ ...Object.fromEntries(MEASURES.map((k) => [k, 0])), ...m }) as Measures;
const state = (id: string) => STATES.find((s) => s.id === id)!;

describe('states', () => {
  it('knows every item it takes from the capture, once', () => {
    const ids = new Set(SCRIPT.map((i) => i.id));
    for (const s of STATES) if (s.item) expect(ids).toContain(s.item);
    expect(new Set(STATES.map((s) => s.id)).size).toBe(STATES.length);
    expect(STATES.every((s) => !s.score || s.min !== undefined)).toBe(true);
  });

  it('finds the strongest moment, not one misread frame, and not a blink', () => {
    const mm: Array<Measures | null> = Array.from({ length: 40 }, () => at());
    mm[5] = at({ cornerUp: 30, cornerOut: 30 });
    for (const i of [19, 20, 21]) mm[i] = at({ cornerUp: 5, cornerOut: 4 });
    for (const i of [29, 30, 31]) mm[i] = at({ cornerUp: 9, cornerOut: 9, lids: -6 });
    mm[35] = null;
    expect(bestFrame(state('shut-smile'), mm)).toEqual({ frame: 20, score: 4.5 });
    expect(bestFrame(state('shut-smile'), mm, 22, 27)!.score).toBe(0);
    expect(bestFrame(state('blink'), mm)!.frame).toBe(30);
    expect(bestFrame(state('squint'), mm)!.frame).toBe(30);
    expect(bestFrame(state('grin'), [null, null])).toBeNull();
  });

  it('tells the smiles, smirks and other faces apart', () => {
    const score = (id: string, m: Partial<Measures>) => state(id).score!(at(m));
    const grin = { cornerUp: 7, cornerOut: 7, lipGap: 10 }, shut = { cornerUp: 6, cornerOut: 5 };
    expect(score('grin', grin)).toBeGreaterThan(score('grin', shut));
    expect(score('shut-smile', shut)).toBeGreaterThan(score('shut-smile', grin));
    expect(score('smile', { ...shut, lipGap: 4 })).toBeGreaterThan(score('smile', grin) - 3);
    expect(score('smirk-left', { cornerSkew: 4 })).toBe(4);
    expect(score('smirk-right', { cornerSkew: -4 })).toBe(4);
    expect(score('frown', { browIn: -4 })).toBe(4);
    expect(score('brows', { browIn: 6, browOut: 6 })).toBe(6);
    expect(score('wide', { lids: 3 })).toBe(3);
    expect(score('half-left', { lids: -2.5 })).toBe(2.5);
    expect(score('half-left', { lids: -5 })).toBe(0);
    expect(score('pucker', { width: -9 })).toBe(9);
    expect(score('jaw-open', { lipGap: 12 })).toBe(12);
  });

  it('uses the nearest older keys on a head without the new ones', () => {
    const old = (k: string) => !/^(lipBite|noseFlare)/.test(k);
    expect(keysOf(state('lip-bite'), old)).toEqual(['mouthRollLower']);
    expect(mix(state('lip-bite'), () => true, 0.8, 0.1)).toEqual({ lipBite: 0.8, jawOpen: 0.1 });
    expect(mix(state('nostrils'), old, 1)).toEqual({});
    expect(mix(state('jaw-open'), () => true, 0.5, 0.2)).toEqual({ jawOpen: 0.5 });
  });

  it('matches the strength on what the face moves, the weaker of two alike', () => {
    const s = state('frown');
    const his = at({ browIn: -4, browOut: -4, width: 9 });
    const tries = [null, at({ browIn: -2, browOut: -2 }), at({ browIn: -4, browOut: -3.98 }), at({ browIn: -4, browOut: -4 }), at({ browIn: -8, browOut: -8 })];
    expect(closest(s, his, tries)).toBe(2);
    expect(apart(s, his, tries[4]!)).toBe(4);
  });

  it('lists what differs, the last head\'s largest miss first', () => {
    expect(rows(at({ width: 10, cornerUp: 5, chin: 0.2 }), [at({ width: 9 }), at({ width: 9, cornerUp: 1 })])).toEqual([['cornerUp', 5, 0, 1], ['width', 10, 9, 9]]);
  });

  it('reads how far a head is turned, his left positive', () => {
    const turn = (deg: number) => { const a = (deg * Math.PI) / 180; return [[Math.cos(a), 0, Math.sin(a)], [0, -1, 0], [Math.sin(a), 0, -Math.cos(a)]]; };
    expect(yawOf(turn(0))).toBeCloseTo(0);
    expect(yawOf(turn(40))).toBeCloseTo(40);
    expect(yawOf(turn(-50))).toBeCloseTo(-50);
  });
});
