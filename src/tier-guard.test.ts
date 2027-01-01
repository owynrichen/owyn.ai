import { describe, expect, it } from 'vitest';
import { tierGuard } from './tier-guard';

/** frames of `gap` ms for `ms`; what the guard said, when it said anything */
function run(guard: ReturnType<typeof tierGuard>, clock: { now: number }, ms: number, gap: number, busy = false) {
  const said: number[] = [];
  for (const end = clock.now + ms; clock.now < end; clock.now += gap) {
    const fps = guard.frame(clock.now, gap, busy);
    if (fps !== null) said.push(Math.round(fps));
  }
  return said;
}

describe('tierGuard', () => {
  it('says a picture that stays slow is slow, after two windows', () => {
    const g = tierGuard(), t = { now: 1 };
    expect(run(g, t, 9000, 40)).toEqual([]);
    expect(run(g, t, 2000, 40)).toEqual([25]);
  });

  it('does not count the start or what is loaded later, however slow', () => {
    const g = tierGuard(), t = { now: 1 };
    expect(run(g, t, 20_000, 300, true)).toEqual([]);
    // settling: still slow work right after
    expect(run(g, t, 4000, 300)).toEqual([]);
    expect(run(g, t, 20_000, 17)).toEqual([]);
  });

  it('leaves out single hitches and time away', () => {
    const g = tierGuard(), t = { now: 1 };
    run(g, t, 5000, 17);
    for (let i = 0; i < 10; i++) {
      expect(run(g, t, 1000, 17)).toEqual([]);
      t.now += 636;
      expect(g.frame(t.now, 636, false)).toBeNull();
      t.now += 5000;
      expect(g.frame(t.now, 5000, false)).toBeNull();
    }
  });

  it('wants the slow windows in a row, and starts over when told', () => {
    const g = tierGuard(), t = { now: 1 };
    run(g, t, 4100, 17);
    expect([run(g, t, 3000, 40), run(g, t, 3200, 17), run(g, t, 3000, 40)].flat()).toEqual([]);
    g.reset();
    expect(run(g, t, 9000, 40)).toEqual([]);
  });
});
