import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

const h = vi.hoisted(() => ({ review: '' }));
vi.mock('node:child_process', () => ({ execFileSync: () => Buffer.from(JSON.stringify({ dev: { review: h.review } })) }));

const script = fileURLToPath(new URL('./checklist.ts', import.meta.url));
const run = (...args: string[]) => runScript(() => import('./checklist'), args, script);
const put = (id: string, aggregate: object, extra: object = {}, realism?: object) => {
  const dir = path.join(h.review, 'likeness-tests', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ glbSha256: id[0], aggregate, ...extra }));
  if (realism) fs.writeFileSync(path.join(dir, 'realism.json'), JSON.stringify(realism));
  return path.join(dir, 'results.json');
};
beforeEach(() => (h.review = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-check-'))));
afterEach(() => fs.rmSync(h.review, { recursive: true, force: true }));

describe('checklist command', () => {
  it('prints a table per head and fails when a blocking check is unmeasured', async () => {
    put('a1', { nme: 0.05, 'real.beard.neutral.front.strandCoh': 0.2 }, { label: 'headA' }, { spread: { 'perc.lpips.skin': [0, 0.001, 0.002] } });
    const file = put('a2', { nme: 0.07 }, { label: 'headA' });
    const r = await run('a1', file);
    expect(r.code).toBe(1);
    expect(r.out).toContain('| Check | Limit | Noise | headA |');
    expect(r.out).toMatch(/`shape\.nme`.*\| 0\.06/);
    expect(r.out).toContain('✗ 0.20');
    expect(r.out).toContain('perc.lpips.skin');
    expect(r.out).toMatch(/headA: \d+ pass, \d+ fail/);
  });

  it('prints JSON with --json', async () => {
    put('b1', { nme: 0.01 }, { glb: 'head.glb' });
    const r = await run('b1', '--json');
    const [head] = JSON.parse(r.out);
    expect(head.head).toBe('head.glb');
    expect(head.rows.find((x: any) => x.id === 'shape.nme')).toMatchObject({ value: 0.01, pass: true });
  });
});
