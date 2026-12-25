import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MessageLimiter, TokenBucket, type MessageKind } from '../src/guard/rate.ts';

/** deterministic, so a failure repeats */
function random(seed: number) {
  return () => (seed = (seed * 48271) % 0x7fffffff) / 0x7fffffff;
}

describe('token bucket', () => {
  it('allows a burst, then the refill rate, and never saves up more than the burst', () => {
    let t = 0;
    const b = new TokenBucket({ perSecond: 10, burst: 5 }, () => t);
    const taken = (n: number) => Array.from({ length: n }, () => b.take()).filter(Boolean).length;
    expect(taken(8)).toBe(5);
    t += 300;
    expect(taken(8)).toBe(3);
    t += 3_600_000;
    expect(taken(8)).toBe(5);
    t -= 10_000; // the clock stepped back
    expect(b.full).toBe(false);
  });

  it.each([1, 7, 1234, 99991])('never lets through more than burst + rate x time, whatever the timing (seed %i)', (seed) => {
    const r = random(seed);
    let t = 0;
    const rate = { perSecond: 1 + Math.floor(r() * 200), burst: 1 + Math.floor(r() * 500) };
    const b = new TokenBucket(rate, () => t);
    let passed = 0;
    for (let i = 0; i < 20_000; i++) {
      if (r() < 0.1) t += Math.floor(r() * 200);
      if (b.take()) passed++;
      expect(passed).toBeLessThanOrEqual(rate.burst + (rate.perSecond * t) / 1000 + 1e-6);
    }
  });

  it.each([3, 42])('never limits a sender within the rate, jitter and stalls included (seed %i)', (seed) => {
    const r = random(seed);
    let t = 0;
    const b = new TokenBucket({ perSecond: 100, burst: 1000 }, () => t);
    let queued = 0;
    for (let i = 0; i < 20_000; i++) {
      t += 20; // one 20 ms audio frame made, held back now and then by the network for up to 15 s
      queued++;
      if (queued > 750 || r() > 0.005) for (; queued; queued--) expect(b.take()).toBe(true);
    }
  });
});

describe('message limiter', () => {
  const rates = { audio: { perSecond: 1, burst: 4 }, control: { perSecond: 1, burst: 2 } };
  const count = (allow: (k: MessageKind) => boolean, kind: MessageKind) => Array.from({ length: 20 }, () => allow(kind)).filter(Boolean).length;

  it('limits each connection and each visitor, per kind, and forgets refilled visitors', () => {
    let t = 0;
    const l = new MessageLimiter(rates, 2, () => t);
    expect(count(l.connection('a'), 'audio')).toBe(4);
    expect(count(l.connection('a'), 'audio')).toBe(4);
    expect(count(l.connection('a'), 'audio')).toBe(0);
    expect(count(l.connection('a'), 'control')).toBe(2);
    expect(count(l.connection('b'), 'audio')).toBe(4);
    l.sweep();
    expect(l.tracked).toBe(2);
    t += 60_000;
    l.sweep();
    expect(l.tracked).toBe(0);
  });
});

describe('alerts', () => {
  it('watches contained errors on a metric the server exports', () => {
    const rules = readFileSync(new URL('../../deploy/k8s/components/home/monitoring.yaml', import.meta.url), 'utf8');
    const metrics = readFileSync(new URL('../src/metrics.ts', import.meta.url), 'utf8');
    expect(rules).toContain('increase(owyn_contained_errors_total');
    for (const [name] of rules.matchAll(/owyn_[a-z_]+/g)) expect(metrics + readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')).toContain(name);
  });
});
