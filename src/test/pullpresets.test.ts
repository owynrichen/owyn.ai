import { describe, expect, it } from 'vitest';
import { parsePulls } from '../facepulls';
import { builtins, midway, PRESETS_KEY, PresetStore } from '../pullpresets';

const store = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('face pull presets', () => {
  it('has his, b9, video match and midpoint for b10 and b9', () => {
    for (const head of ['head-owyn-b12', 'head-owyn-b10', 'head-owyn-b9']) {
      const all = builtins(head);
      expect(all.map((p) => p.id)).toEqual(['owyn', 'b9', 'video', 'mid']);
      for (const p of all) expect(parsePulls(p.pulls)).toEqual(p.pulls);
    }
    expect(builtins('head-owyn-b10')[0]!.pulls).toEqual({});
    expect(builtins('head-owyn-b9')[1]!.pulls).toEqual({});
    expect(builtins('other').map((p) => p.id)).toEqual(['plain']);
  });

  it('takes the midpoint value by value, defaults counted', () => {
    expect(midway({ a: { out: 4, strength: 2 } }, { b: { reach: 1.5 }, a: {} })).toEqual({ a: { out: 2, strength: 1.5 }, b: { reach: 1.25 } });
    expect(midway({ a: { out: 4 } }, { a: { out: -4 } })).toEqual({});
  });

  it('saves, matches, renames, deletes and keeps them per head', () => {
    const s = store();
    const p = new PresetStore(s);
    const pulls = { mouthSmileLeft: { out: 3 } };
    p.save('head-owyn-b10', ' mine ', pulls);
    expect(p.match('head-owyn-b10', pulls)?.name).toBe('mine');
    expect(p.match('head-owyn-b10', {})?.id).toBe('owyn');
    expect(p.match('head-owyn-b10', { jawOpen: { up: 1 } })).toBeUndefined();
    expect(new PresetStore(s).list('head-owyn-b10').at(-1)).toMatchObject({ id: 'user:mine', pulls });
    expect(new PresetStore(s).list('head-owyn-b9').some((x) => x.name === 'mine')).toBe(false);
    p.save('head-owyn-b10', 'two', {});
    expect(() => p.rename('head-owyn-b10', 'two', 'mine')).toThrow(/already/);
    expect(() => p.rename('head-owyn-b10', 'two', 'Video match')).toThrow(/built-in/);
    expect(() => p.save('head-owyn-b10', 'x'.repeat(41), {})).toThrow(/name/);
    p.rename('head-owyn-b10', 'two', 'three');
    p.delete('head-owyn-b10', 'three');
    p.delete('head-owyn-b10', 'mine');
    expect(s.m.has(PRESETS_KEY)).toBe(false);
  });

  it('exports and imports, and refuses a bad file without changing anything', () => {
    const p = new PresetStore(store());
    p.save('h', 'a', { jawOpen: { up: 1 } });
    const q = new PresetStore(store());
    expect(q.import('h', p.export('h'))).toBe(1);
    expect(q.list('h').map((x) => x.name)).toContain('a');
    const before = q.export('h');
    for (const bad of ['{}', '{"v":1,"presets":{}}', '{"v":1,"presets":[{"name":""}]}', '{"v":1,"presets":[{"name":"b","pulls":{"nope":{}}}]}', '{"v":1,"presets":[{"name":"As it came","pulls":{}}]}'])
      expect(() => q.import('h', bad)).toThrow();
    expect(q.export('h')).toBe(before);
  });

  it('survives broken storage', () => {
    const s = store();
    s.m.set(PRESETS_KEY, 'junk');
    expect(new PresetStore(s).list('h')).toHaveLength(1);
    s.m.set(PRESETS_KEY, '{"v":1,"heads":{"h":[{}]}}');
    expect(new PresetStore(s).list('h')).toHaveLength(1);
    s.m.set(PRESETS_KEY, '{"v":2}');
    expect(new PresetStore(s).list('h')).toHaveLength(1);
    const full = new PresetStore({ getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} });
    expect(() => full.save('h', 'a', {})).not.toThrow();
    expect(() => new PresetStore().list('h')).not.toThrow();
  });
});
