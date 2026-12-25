import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Check } from '../likeness/checklist';

const h = vi.hoisted(() => ({ calls: [] as string[][], suite: 2 }));
vi.mock('node:child_process', () => ({
  execFileSync: (cmd: string, args: string[]) => {
    h.calls.push([cmd, ...args]);
    const run = args[args.indexOf('--run-id') + 1]!;
    const dir = path.join(process.env.OWYN_REVIEW_DIR!, 'likeness-tests', run);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ runId: run, date: 'd', glb: 'x.glb', glbSha256: 's', suite: h.suite, gpu: 'G', aggregate: { nme: 0.0512345, 'real.perc.lpips.skin': 0.5 } }));
    fs.writeFileSync(path.join(dir, 'realism.json'), JSON.stringify({ spread: { 'perc.lpips.skin': [0.1, 0.2, 0.4] } }));
    return Buffer.from('');
  },
}));
import { addHistory, alike, allChecks, changes, codeHash, entryOf, findHead, latest, readHistory, runSuite, sources, withLock, type Entry } from './job';
import { bands } from './noise';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-job-'));
  h.calls.length = 0;
  h.suite = 2;
  vi.stubEnv('OWYN_REVIEW_DIR', dir);
  vi.stubEnv('OWYN_REALISM_CACHE', path.join(dir, 'cache'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});
const entry = (run: string, over: Partial<Entry> = {}): Entry => ({ run, date: run, head: 'a', sha256: 's', suite: 2, gpu: 'G', code: 'c', checks: {}, metrics: {}, ...over });

describe('what a run was measured with', () => {
  it('covers the renderer and everything it imports, and changes with it', () => {
    const files = sources().map((f) => path.relative(process.cwd(), f));
    for (const f of ['src/skin.ts', 'src/strands.ts', 'src/hairlook.ts', 'tools/likeness/realism.py', 'tools/likeness/run.ts']) expect(files).toContain(f);
    expect(files.some((f) => f.includes('.test.'))).toBe(false);
    const code = codeHash();
    expect(code).toMatch(/^[0-9a-f]{16}$/);
    expect(codeHash()).toBe(code);
  });
});

describe('history', () => {
  it('adds each run once, in order of date', () => {
    const f = path.join(dir, 'x/history.jsonl');
    expect(readHistory(f)).toEqual([]);
    expect(addHistory(f, [entry('2'), entry('1')])).toBe(2);
    expect(addHistory(f, [entry('2'), entry('3')])).toBe(1);
    expect(addHistory(f, [])).toBe(0);
    expect(readHistory(f).map((e) => e.run)).toEqual(['1', '2', '3']);
    expect(latest(readHistory(f), alike(entry('x')))!.run).toBe('3');
    expect(latest(readHistory(f), alike(entry('x', { look: 'rough:1' })))).toBeUndefined();
  });

  it('stores ids and numbers of a run, with the photo limits applied', () => {
    const at = runSuite({ glb: '/g.glb', run: 'r1', label: 'L', look: 'rough:2' });
    expect(h.calls[0]).toEqual(expect.arrayContaining(['--realism', '--gpu', '--no-history', '--look', 'rough:2']));
    const e = entryOf(at, 'code');
    expect(e).toMatchObject({ run: 'r1', head: 'x', sha256: 's', suite: 2, gpu: 'G', code: 'code' });
    expect(e.checks['shape.nme']).toEqual([0.0512, true]);
    expect(e.checks['perc.lpips.skin']).toEqual([0.5, false]);
    expect(e.checks['beard.height']).toEqual([null, null]);
    expect(e).not.toHaveProperty('look');
    h.suite = 1;
    expect(() => runSuite({ glb: '/g.glb', run: 'r2', label: 'L' })).toThrow('not made by this suite');
  });
});

describe('changes', () => {
  const c = (id: string, over: Partial<Check>): Check => ({ id, what: '', value: () => 0, noise: 0.1, ...over });
  const checks = [c('min', { min: 1, block: true }), c('ratio', { min: -0.5, max: 0.5 })];
  const one = (id: string, a: [number | null, boolean | null], b: [number | null, boolean | null]) => changes({ [id]: a }, { [id]: b }, checks)[0]?.status;
  it('counts only moves beyond the noise, in the right direction', () => {
    expect(one('min', [2, true], [1.85, true])).toBe('same');
    expect(one('min', [2, true], [1.7, true])).toBe('worse');
    expect(one('min', [2, true], [2.3, true])).toBe('better');
    expect(one('ratio', [-0.4, true], [0.1, true])).toBe('better');
    expect(one('ratio', [0, true], [-0.3, true])).toBe('worse');
  });
  it('reports a flipped verdict unless it is within the noise', () => {
    expect(one('min', [1.05, true], [0.99, false])).toBe('same');
    expect(one('min', [1.1, true], [0.95, false])).toBe('fails');
    expect(one('min', [0.95, false], [1.1, true])).toBe('passes');
    expect(one('min', [null, null], [1, true])).toBeUndefined();
  });
  it('knows every check a run can have', () => {
    const ids = allChecks().map((x) => x.id);
    expect(ids).toContain('perc.lpips.skin');
    expect(ids).toContain('skin.pores');
  });
});

describe('one job at a time', () => {
  it('refuses a second job, takes over a dead one, and lets go afterwards', async () => {
    const file = path.join(dir, 'cache/realism.lock');
    await withLock(async () => {
      expect(fs.readFileSync(file, 'utf8')).toBe(String(process.pid));
      await expect(withLock(() => 1)).rejects.toThrow('another realism job');
    });
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, '99999999');
    expect(await withLock(() => 5)).toBe(5);
    await expect(withLock(() => { throw new Error('x'); })).rejects.toThrow('x');
    expect(fs.existsSync(file)).toBe(false);
  });
});

it('finds a head by path or short name', () => {
  const models = path.join(dir, '../export/models');
  const glb = path.join(dir, 'z.glb');
  fs.writeFileSync(glb, '');
  expect(findHead(glb, dir)).toBe(glb);
  expect(findHead('head', dir)).toMatch(/public\/models\/head\.glb$/);
  expect(() => findHead('zz9', dir)).toThrow(models.slice(-10));
});

it('takes the largest difference of the pairs as the noise band', () => {
  expect(bands([[{ a: 1, b: 2, only: 1 }, { a: 1.1234, b: 2 }], [{ a: 1 }, { a: 0.7 }]])).toEqual({ a: 0.3, b: 0 });
});
