import { afterEach, describe, expect, it, vi } from 'vitest';
import { comparable, facingPoints, gpuArgs, jitter, retry } from './stable';

afterEach(() => vi.restoreAllMocks());

describe('graphics card', () => {
  it('is pinned on a Mac, and only there', () => {
    const on = (platform: string, which?: string) => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue(platform as NodeJS.Platform);
      return gpuArgs(which);
    };
    expect(on('darwin')).toEqual(['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--force_low_power_gpu']);
    expect(on('darwin', 'high')).toContain('--force_high_performance_gpu');
    expect(on('darwin', 'any')).toHaveLength(3);
    expect(on('linux')).toHaveLength(2);
    expect(() => gpuArgs('fast')).toThrow('low, high or any');
  });

  it('says why two runs are not comparable', () => {
    const a = { suite: 2, gpu: 'Intel', renderer: 'GPU', shading: 'v2' };
    expect(comparable(a, { ...a })).toEqual([]);
    expect(comparable(a, { ...a, gpu: 'AMD' })[0]).toContain('Intel and AMD');
    expect(comparable(a, { renderer: 'GPU', shading: 'v1' })).toHaveLength(2);
    expect(comparable({ renderer: 'GPU' }, { renderer: 'SwiftShader' })[0]).toContain('GPU and SwiftShader');
  });
});

describe('model landmarks', () => {
  const front = { R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]] };
  const side = { R: [[0, 0, -1], [0, -1, 0], [-1, 0, 0]] };
  it('come from the first view that sees the skin squarely enough, never from a surface turned away', () => {
    const p = facingPoints([
      { view: front, hits: [[1, 1, 1, 0, 0, 1], [2, 2, 2, 0.95, 0, 0.3], [3, 3, 3, 0.99, 0, 0.1], null] },
      { view: side, hits: [null, [4, 4, 4, 0.8, 0, 0.6], [5, 5, 5, 0, 1, 0.2], null] },
    ]);
    expect(p.slice(0, 5)).toEqual([[1, 1, 1], [4, 4, 4], null, null, null]);
    expect(p).toHaveLength(478);
  });

  it('are nudged repeatably, by a fraction of a millimetre', () => {
    const p = Array.from({ length: 400 }, () => [0, 0, 0] as number[] | null);
    p[7] = null;
    expect(jitter(p, 0)).toBe(p);
    const a = jitter(p, 3);
    expect(a).toEqual(jitter(p, 3));
    expect(a).not.toEqual(jitter(p, 4));
    expect(a[7]).toBeNull();
    const all = a.flatMap((x) => x ?? []);
    const sd = Math.sqrt(all.reduce((n, x) => n + x * x, 0) / all.length);
    expect(sd * 1000).toBeGreaterThan(0.25);
    expect(sd * 1000).toBeLessThan(0.35);
  });
});

describe('the share', () => {
  it('gets another try, then the error comes through', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let n = 0;
    expect(retry(() => { if (++n < 3) throw new Error('EIO'); return n; }, 3, 1)).toBe(3);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(() => retry(() => { throw new Error('gone'); }, 2, 1)).toThrow('gone');
  });
});
