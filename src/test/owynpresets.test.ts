import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCRIPT } from '../../tools/mirror/script';
import { cueFor, ExpressionDirector, findExpression } from '../expressions';
import { OWYN_PRESETS, OWYN_TAKE, owynPresetPlayer } from '../owynpresets';

afterEach(() => vi.useRealTimers());

describe("Owyn's debug presets", () => {
  it('has one preset for every item of the capture script, and nothing but key weights', () => {
    expect(OWYN_PRESETS.map((e) => e.id).sort()).toEqual(SCRIPT.map((i) => `owyn-${i.id}`).sort());
    for (const e of OWYN_PRESETS) {
      expect(e.label).toMatch(/^Owyn: /);
      for (const [k, w] of Object.entries(e.weights)) {
        expect(k, e.id).toMatch(/^(brow|cheek|eye|jaw|mouth|nose|lip)[A-Za-z]+$/);
        expect(w).toBeGreaterThanOrEqual(0.08);
        expect(w).toBeLessThanOrEqual(1);
      }
    }
    for (const [id, from, to] of OWYN_TAKE) {
      expect(SCRIPT.some((i) => i.id === id)).toBe(true);
      expect(to).toBeGreaterThan(from);
    }
  });

  it('winks with one eye shut and the other left alone', () => {
    for (const [id, side, other] of [['left', 'Left', 'Right'], ['right', 'Right', 'Left']]) {
      const { weights } = OWYN_PRESETS.find((p) => p.id === `owyn-wink-${id}`)!;
      expect(weights[`eyeBlink${side}`]).toBe(1);
      expect(Object.keys(weights).filter((k) => k.endsWith(other!))).toEqual([]);
    }
  });

  it('stays out of the library, so no trigger can play one', () => {
    expect(findExpression(OWYN_PRESETS[0]!.id)).toBeUndefined();
    expect(cueFor('Owyn: left smirk.')).toBeUndefined();
  });

  it('plays one preset on the face', () => {
    const director = new ExpressionDirector();
    const e = OWYN_PRESETS.find((p) => p.id === 'owyn-wide-smile')!;
    owynPresetPlayer(director).play(e);
    let seen = 0;
    for (let i = 0; i < 60; i++) seen = Math.max(seen, director.update(1 / 60, 'idle').morphs.mouthSmirkLeft ?? 0);
    expect(seen).toBeCloseTo(e.weights.mouthSmirkLeft!, 2);
  });

  it('plays the take in order, and stops', () => {
    vi.useFakeTimers();
    const fired: string[] = [];
    const director = new ExpressionDirector();
    const fire = director.fire.bind(director);
    director.fire = (e) => (fired.push(typeof e === 'string' ? e : e.id), fire(e));
    const owyn = owynPresetPlayer(director);
    owyn.playTake();
    vi.advanceTimersByTime(200_000);
    expect(fired).toEqual(OWYN_TAKE.map(([id]) => `owyn-${id}`));

    fired.length = 0;
    owyn.playTake();
    vi.advanceTimersByTime(1);
    owyn.stop();
    vi.advanceTimersByTime(200_000);
    expect(fired).toHaveLength(1);

    fired.length = 0;
    owyn.playTake();
    owyn.play(OWYN_PRESETS[3]!);
    vi.advanceTimersByTime(200_000);
    expect(fired).toEqual([OWYN_PRESETS[3]!.id]);
  });
});
