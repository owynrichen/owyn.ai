import { afterEach, describe, expect, it, vi } from 'vitest';
import { frameTime, Pacer, showTime } from './pacer';

afterEach(() => vi.useRealTimers());

/**
 * A screen of `hz` and a graphics chip that takes `cost` ms a picture, one at a time, the browser calling at each refresh.
 * Returns the refreshes each picture was up for and how far he moved with it, ms, over the last part of `seconds`.
 */
async function play(p: Pacer, hz: number, cost: (t: number) => number, seconds: number) {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout'] });
  const from = performance.now(), step = 1000 / hz;
  let free = 0, clock = 0;
  const up: number[] = [], moved: number[] = [];
  let shown = 0;
  for (let i = 1; i < seconds * hz; i++) {
    const now = from + i * step;
    await vi.advanceTimersByTimeAsync(Math.max(0, now - performance.now()));
    if (!p.call(now)) continue;
    const done = Math.max(now, free) + cost(now);
    free = done;
    p.sent(performance.now(), new Promise((r) => setTimeout(r, done - now)));
    const at = Math.ceil((done - from) / step - 1e-6);
    up.push(at - shown);
    moved.push(1000 * (p.clock - clock));
    shown = at;
    clock = p.clock;
  }
  return { up, moved };
}

describe('Pacer', () => {
  it('draws at every refresh what keeps up', async () => {
    const p = new Pacer(), { up, moved } = await play(p, 60, () => 9, 5);
    expect(p.every).toBe(1);
    expect(p.free).toBeNull();
    expect(new Set(up.slice(5))).toEqual(new Set([1]));
    for (const m of moved.slice(5)) expect(m).toBeCloseTo(16.67, 0);
  });

  it('draws evenly what cannot, and moves him by the time each picture is up', async () => {
    const p = new Pacer(), { up, moved } = await play(p, 60, () => 23.6, 9);
    expect(p.every).toBe(2);
    expect(new Set(up.slice(-120))).toEqual(new Set([2]));
    for (const m of moved.slice(-120)) expect(m).toBeCloseTo(33.3, 0);
    expect(p.free).toBeLessThan(33);
    expect(p.free).toBeGreaterThan(20);
  });

  it('sees it where the browser calls as soon as a picture is done, as Safari does', () => {
    const p = new Pacer();
    let t = 1000;
    for (let i = 0; i < 60; i++) p.call((t += 16 + (i % 2)));
    for (let i = 0; i < 120 && p.every === 1; i++) p.call((t += 21 + 2 * (i % 3)));
    expect(p.every).toBe(2);
    expect(p.free).toBeCloseTo(23, 0);
  });

  it('learns the screen: every third refresh of a 120 Hz one', async () => {
    const p = new Pacer(), { up } = await play(p, 120, () => 21, 9);
    expect(1000 / p.refresh).toBeCloseTo(120);
    expect(p.every).toBe(3);
    expect(new Set(up.slice(-120))).toEqual(new Set([3]));
  });

  it('goes back up once the picture is lighter, and not for good on one that is not', async () => {
    const p = new Pacer(), heavy = await play(p, 60, (t) => (t < 9000 ? 23.6 : 9), 40);
    expect(heavy.up.slice(0, 400)).toContain(2);
    expect(p.every).toBe(1);
    expect(p.free).toBeNull();
    const q = new Pacer(), { up } = await play(q, 60, () => 23.6, 120);
    expect(q.every).toBe(2);
    // tries cost little: nearly all pictures are up equally long
    expect(up.slice(200).filter((n) => n !== 2).length / up.length).toBeLessThan(0.06);
  });

  it('never has more than six pictures waiting, and gives up on lost ones', () => {
    const p = new Pacer(), never = new Promise(() => {});
    let drawn = 0;
    for (let i = 1; i < 40; i++) if (p.call(1000 + i * 16.67)) drawn++, p.sent(1000 + i * 16.67, never);
    expect(drawn).toBe(6);
    expect(p.held).toBe(33);
    for (let i = 40; i < 80; i++) if (p.call(1000 + i * 16.67)) drawn++;
    expect(drawn).toBeGreaterThan(6);
  });

  it('draws freely what cannot do 30 a second, without going back and forth', async () => {
    const p = new Pacer();
    await play(p, 60, () => 40, 6);
    expect(p.every).toBe(1);
    expect(p.free).toBeNull();
    // just misses the beat of 30
    const q = new Pacer(), { up } = await play(q, 60, () => 35.5, 60);
    expect(up.slice(-300).filter((n) => n > 3)).toEqual([]);
    expect(up.length).toBeGreaterThan(1500);
  });

  it('takes seldom calls for a slower screen only where the graphics chip is not behind', () => {
    const calls = (waiting: number) => {
      const p = new Pacer();
      for (let i = 1; i < 120; i++) {
        const now = 1000 + i * 33.33;
        p.call(now);
        if (i % 20 === 1) for (let k = 0; k < waiting; k++) p.sent(now + k / 10, new Promise(() => {}));
      }
      return Math.round(1000 / p.refresh);
    };
    expect(calls(0)).toBe(30); // a power saver
    expect(calls(3)).toBe(60);
  });

  it('keeps a beat it can hold though the calls are unsteady', () => {
    const p = new Pacer();
    let t = 1000;
    for (let i = 0; i < 200 && p.every === 1; i++) p.call((t += 22));
    expect(p.every).toBe(2);
    for (let i = 0; i < 400; i++) p.call((t += [23, 17, 22, 12][i % 4]!));
    expect(p.every).toBe(2);
  });

  it('does not judge loading, starts over for another tier and can be off', () => {
    const run = (p: Pacer, busy = false) => {
      let most = 1;
      for (let t = 1000, i = 0; i < 200; i++) p.call((t += i % 2 ? 17 : 34), busy), (most = Math.max(most, p.every));
      return most;
    };
    const p = new Pacer();
    expect(run(p, true)).toBe(1);
    expect(run(p)).toBe(2);
    p.changed();
    p.reset();
    expect([p.every, p.free]).toEqual([1, null]);
    p.steady = false;
    expect(run(p)).toBe(1);
  });
});

describe('frameTime', () => {
  it('is the picture being made, or now', () => {
    const now = performance.now() / 1000;
    showTime(now + 0.5);
    expect(frameTime()).toBe(now + 0.5);
    showTime(now - 5);
    expect(frameTime()).toBeCloseTo(now, 1);
  });
});
