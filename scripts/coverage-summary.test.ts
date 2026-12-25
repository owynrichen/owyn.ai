import { describe, expect, it } from 'vitest';
import { areaOf, summarize } from './coverage-summary.ts';

const count = (covered: number, total: number) => ({ covered, total });
const metrics = (covered: number, total: number) => ({
  lines: count(covered, total), statements: count(covered, total), functions: count(covered, total), branches: count(0, 0),
});

describe('coverage summary', () => {
  it('groups files into areas', () => {
    expect(areaOf('server/src/engines/x.ts')).toBe('server');
    expect(areaOf('src/App.ts')).toBe('src');
    expect(areaOf('src/scenedebug/panel.ts')).toBe('src/scenedebug');
    expect(areaOf('tools/lipsync/eval.ts')).toBe('tools/lipsync');
    expect(areaOf('tools/artpc.mjs')).toBe('tools');
    expect(areaOf('scripts/prod-env.ts')).toBe('scripts');
  });

  it('adds up each area and ends with the total', () => {
    const md = summarize({ total: metrics(3, 4), '/r/src/a.ts': metrics(1, 2), '/r/src/b.ts': metrics(2, 2) }, '/r');
    expect(md).toContain('| src | 75.0% | 75.0% | 75.0% | 100.0% |');
    expect(md.trimEnd().split('\n').at(-1)).toContain('**all**');
  });
});
