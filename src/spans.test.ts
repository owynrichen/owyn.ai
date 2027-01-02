import { afterEach, expect, it, vi } from 'vitest';
import { collect, span } from './spans';

afterEach(() => vi.useRealTimers());

it('times each part once, and nothing when nobody asks', () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const spend = (ms: number) => void vi.advanceTimersByTime(ms);
  const into = {};
  collect(into);
  expect(span('draw', () => (spend(3), span('hair', () => spend(5)), spend(1), 7))).toBe(7);
  span('hair', () => spend(2));
  expect(into).toEqual({ draw: 4, hair: 7 });
  collect(null);
  span('draw', () => spend(3));
  expect(into).toEqual({ draw: 4, hair: 7 });
});
