import { describe, expect, it } from 'vitest';
import { gapsText, LEAST_FPS_LONG_HAIR, ratioStepper, tierGuard, TierLog } from './tier-guard';

/** frames of `gap` ms for `ms`; what the guard said, when it said anything */
function run(guard: ReturnType<typeof tierGuard>, clock: { now: number }, ms: number, gap: number, busy = false, least?: number) {
  const said: number[] = [];
  for (const end = clock.now + ms; clock.now < end; clock.now += gap) {
    const slow = guard.frame(clock.now, gap, busy, least);
    if (slow) said.push(Math.round(slow.fps));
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

  it('puts up with less where it is told to, and says what it saw', () => {
    const g = tierGuard(), t = { now: 1 };
    expect(g.last()).toBeNull();
    expect(run(g, t, 30_000, 33.4, false, LEAST_FPS_LONG_HAIR)).toEqual([]);
    expect(Math.round(g.last()!.fps)).toBe(30);
    expect(gapsText(g.last()!)).toBe('33.4/33.4/33.4 ms');
    expect(run(g, t, 9000, 40, false, LEAST_FPS_LONG_HAIR)).toEqual([25]);
  });
});

describe('TierLog', () => {
  it('keeps the first choice and the latest', () => {
    const log = new TierLog(3);
    for (let i = 0; i < 6; i++) log.add(i * 1000, `line ${i}`);
    expect(log.list()).toEqual(['0.0 s line 0', '4.0 s line 4', '5.0 s line 5']);
  });
});

describe('ratioStepper', () => {
  /** the ratios on the way from `at`, a frame every 16 ms */
  function steps(touch: boolean, at: number, full: number, hair: number) {
    const next = ratioStepper(touch), seen = [at];
    for (let now = 1000; now < 3000; now += 16) {
      const r = next(now, seen.at(-1)!, full, hair);
      if (r !== seen.at(-1)) seen.push(r);
    }
    return seen;
  }

  it('goes down with long hair and back up, in small steps', () => {
    expect(steps(true, 1.5, 1.5, 1)).toEqual([1.5, 1.375, 1.25]);
    expect(steps(true, 1.25, 1.5, 0)).toEqual([1.25, 1.375, 1.5]);
    expect(steps(false, 2, 2, 1)).toEqual([2, 1.875, 1.75, 1.625, 1.5]);
    expect(steps(false, 2, 2, 0.4)).toEqual([2, 1.875, 1.75]);
  });

  it('leaves alone what is no higher already', () => {
    expect(steps(false, 1, 1, 1)).toEqual([1]);
    expect(steps(true, 1.25, 1.25, 1)).toEqual([1.25]);
    expect(steps(false, 1.6, 1.6, 1)).toEqual([1.6, 1.5]);
  });
});
