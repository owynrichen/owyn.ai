import { afterEach, describe, expect, it } from 'vitest';
import { EXPRESSIONS_LIBRARY, ExpressionPlayer, findExpression, type Expression } from '../expressions';
import { ExpressionTuning, TUNING_KEY } from '../expressiontune';

const run = (p: ExpressionPlayer, secs: number) => Array.from({ length: Math.round(secs * 60) }, () => p.update(1 / 60)).at(-1)!;
const smile = (p: ExpressionPlayer, secs: number) => run(p, secs).morphs.mouthSmileLeft ?? 0;
const warm = findExpression('warm')!;
const peak = warm.weights.mouthSmileLeft! * warm.level;

function memory() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const library = () => structuredClone(EXPRESSIONS_LIBRARY) as Expression[];

describe('held expressions', () => {
  it('add up, follow the overall strength and let go on stop all', () => {
    const p = new ExpressionPlayer();
    p.held.warm = 1;
    expect(smile(p, 2)).toBeCloseTo(peak, 3);
    p.held.grin = 0.5;
    const grin = findExpression('grin')!;
    const both = peak + grin.weights.mouthSmileLeft! * grin.level * 0.5;
    expect(smile(p, 2)).toBeCloseTo(both, 3);
    p.strength = 0.5;
    expect(smile(p, 0.1)).toBeCloseTo(both / 2, 3);
    p.stopAll();
    expect(smile(p, 2)).toBe(0);
  });

  it('layer on a played one, and keep the head still with reduced motion', () => {
    const p = new ExpressionPlayer();
    p.reducedMotion = true;
    p.held.warm = 1;
    p.play('warm');
    const f = run(p, 1.5);
    expect(f.morphs.mouthSmileLeft).toBeCloseTo(peak * 2, 2);
    expect(f.yaw).toBe(0);
  });
});

describe('hold and loop', () => {
  it('freezes a hand-played expression at its peak until released', () => {
    const p = new ExpressionPlayer();
    p.freeze = true;
    p.play('warm', 1, 0, true);
    expect(smile(p, 20)).toBeCloseTo(peak, 3);
    p.freeze = false;
    expect(smile(p, 10)).toBe(0);
  });

  it('loops until something else replaces it', () => {
    const p = new ExpressionPlayer();
    p.loop = true;
    p.play('warm', 1, 0, true);
    run(p, 10);
    expect(p.current).toBe('warm');
    p.play('confused');
    run(p, 10);
    expect(p.current).toBe(null);
  });

  it('leaves automatic expressions alone', () => {
    const p = new ExpressionPlayer();
    p.freeze = p.loop = true;
    p.play('warm');
    expect(smile(p, 10)).toBe(0);
  });
});

describe('expression tuning', () => {
  const tuned: ExpressionTuning[] = [];
  afterEach(() => tuned.splice(0).forEach((t) => t.reset()));

  it('copies only what changed and reads it back', () => {
    const t = new ExpressionTuning(library(), memory());
    expect(t.export()).toBe('{"v":1,"expressions":{}}');
    t.setLevel('warm', 1.1);
    t.setWeight('grin', 'jawOpen', 0.2);
    t.setWeight('grin', 'noSuchKey', 0.2);
    expect(t.export()).toBe('{"v":1,"expressions":{"warm":{"level":1.1},"grin":{"weights":{"jawOpen":0.2}}}}');
    const other = new ExpressionTuning(library(), memory());
    other.setLevel('sad', 1);
    other.import(t.export());
    expect(other.export()).toBe(t.export()); // an import replaces the tuning
    t.setLevel('warm', warm.level);
    expect(t.diff().expressions.warm).toBeUndefined();
  });

  it('rejects a bad paste and changes nothing', () => {
    const t = new ExpressionTuning(library(), memory());
    t.setLevel('warm', 1);
    const before = t.export();
    for (const bad of ['nope', '{"v":2,"expressions":{}}', '{"v":1,"expressions":{"nope":{}}}', '{"v":1,"expressions":{"grin":{"level":9}}}', '{"v":1,"expressions":{"grin":{"weights":{"toString":0.1}}}}'])
      expect(() => t.import(bad), bad).toThrow();
    expect(t.export()).toBe(before);
  });

  it('persists, ignores what the library no longer has, and applies to the player', () => {
    const storage = memory();
    storage.setItem(TUNING_KEY, '{"v":1,"expressions":{"gone":{"level":1},"warm":{"level":0.4,"weights":{"gone":1}}}}');
    const t = new ExpressionTuning(EXPRESSIONS_LIBRARY, storage);
    tuned.push(t);
    const p = new ExpressionPlayer();
    p.play('warm');
    expect(smile(p, 1)).toBeCloseTo(warm.weights.mouthSmileLeft! * 0.4, 3);
    t.setLevel('grin', 1);
    expect(JSON.parse(storage.m.get(TUNING_KEY)!)).toEqual({ v: 1, expressions: { warm: { level: 0.4 }, grin: { level: 1 } } });
    t.reset();
    expect(storage.m.has(TUNING_KEY)).toBe(false);
  });
});
