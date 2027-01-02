import { describe, expect, it } from 'vitest';
import { cpuParts, frameStats, overBudget, paceStats, partOf, table } from './lib.ts';

describe('perf numbers', () => {
  it('sums up frame gaps', () => {
    const s = frameStats([10, 20, 40, 60]);
    expect(s).toMatchObject({ frames: 4, mean: 32.5, p95: 60, p99: 60, over33: 2, over50: 1 });
    expect(frameStats([])).toMatchObject({ mean: 0, p95: 0 });
  });

  it('knows the part of the page a file is', () => {
    expect(partOf('http://x/src/strands.ts?v=1')).toBe('hair and strands');
    expect(partOf('http://x/src/cloth.ts')).toBe('cloth');
    expect(partOf('http://x/node_modules/three/x.js')).toBeNull();
  });

  it('gives a sample to the nearest of the page\'s files', () => {
    const node = (id: number, functionName: string, url: string, children: number[] = []) => ({ id, callFrame: { functionName, url }, children });
    const nodes = [
      node(1, '(root)', '', [2, 7, 8, 9]),
      node(2, 'loop', '/src/avatar.ts', [3, 4]),
      node(3, 'step', '/src/cloth.ts', [5]),
      node(4, 'render', '/deps/three.js'),
      node(5, 'set', '/deps/three.js'),
      node(7, '(idle)', ''),
      node(8, '(garbage collector)', ''),
      node(9, 'native', ''),
    ];
    const samples = [2, 3, 4, 5, 7, 8, 9];
    const parts = cpuParts({ nodes, samples, timeDeltas: samples.map(() => 1000) });
    expect(parts).toEqual({ 'rendering (ours)': 1, cloth: 2, 'renderer (three.js)': 1, 'garbage collection': 1, other: 1 });
    expect(cpuParts({ nodes: [] })).toEqual({});
  });

  it('says what is over a tier\'s budget, and writes a table', () => {
    expect(overBudget({ tier: 'high', p95: 40, cpu: 1 })).toEqual(['p95 40 > 16.7']);
    expect(overBudget({ tier: 'low' })).toEqual([]);
    expect(table(['a', 'b'], [[1, 2]])).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');
  });

  it('says how long pictures were up and how far his movement was from that', () => {
    const p = 1000 / 60, at = (i: number) => 5000 + i * p;
    const draw = (starts: number[], cost: number, clock = (i: number) => at(starts[i]!)) => starts.map((s, i) => ({ at: at(s), start: at(s), end: at(s) + 3, done: at(s) + cost, clock: clock(i) }));
    const even = paceStats(draw([0, 2, 4, 6, 8, 10], 20), [0, 1, 2].map(at));
    expect(even).toMatchObject({ fps: 30, at60: { refreshes: { 2: '100%' }, uneven: '0%', off: 0 }, at120: { refreshes: { 4: '100%' } } });
    const odd = paceStats(draw([0, 1, 3, 4, 6, 7], 20, (i) => i * 1.4 * p));
    expect(odd.at60.refreshes).toEqual({ 1: '60%', 2: '40%' });
    expect(parseInt(odd.at60.uneven)).toBeGreaterThan(70);
    expect(odd.at60.off).toBeGreaterThan(7);
  });
});
