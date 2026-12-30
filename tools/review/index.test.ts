import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({ review: '' }));
vi.mock('node:child_process', () => ({
  execFileSync: (cmd: string) =>
    cmd === 'bd' ? JSON.stringify([{ id: 'x-1', title: 'Review a', status: 'open', labels: ['review'] }, { id: 'x-2', title: 'Old', status: 'closed', labels: ['review'] }]) : JSON.stringify({ dev: { review: h.review } }),
}));
const run = () => runScript(() => import('./index'));
beforeEach(() => (h.review = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-idx-'))));
afterEach(() => {
  fs.rmSync(h.review, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('review:index', () => {
  it('writes index.html with the pending and done counts, finding the share through art-share', async () => {
    const r = await run();
    expect(r.code).toBe(0);
    expect(r.out).toContain('1 pending, 1 done');
    expect(fs.readFileSync(path.join(h.review, 'index.html'), 'utf8')).toContain('Waiting for review (1)');
    expect(fs.readFileSync(path.join(h.review, 'done.html'), 'utf8')).toContain('Done (1)');
  });

  it('exits 1 when the folder is missing', async () => {
    vi.stubEnv('OWYN_REVIEW_DIR', path.join(h.review, 'gone'));
    const r = await run();
    expect(r.code).toBe(1);
    expect(r.err).toContain('mount the share');
  });
});
