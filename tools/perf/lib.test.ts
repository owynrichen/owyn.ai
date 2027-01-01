import { describe, expect, it } from 'vitest';
import { cpuParts, frameStats, overBudget, partOf, table } from './lib.ts';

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
});
