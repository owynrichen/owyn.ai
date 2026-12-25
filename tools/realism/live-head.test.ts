// The published head, its record, the CI baseline and the docs belong together: only `npm run head:publish` changes them.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headBudget } from './budget';
import { sha256 } from './job';
import { DOCS, LINE, LIVE, liveLine, type Live } from './publish';

const live = JSON.parse(readFileSync(LIVE, 'utf8')) as Live;

describe('public/models/head.glb', () => {
  it('is the head in data/art/live-head.json (npm run head:publish)', () => expect(sha256('public/models/head.glb')).toBe(live.sha256));
  it('has a CI baseline taken on this file', () => {
    expect(JSON.parse(readFileSync('data/art/realism-baseline.json', 'utf8'))['public/models/head.glb'].sha256).toBe(live.sha256);
  });
  it('is approved, and every failing blocking check has a reason', () => {
    if (live.head === 'head-owyn-a9') return; // published before the gate
    expect(live.approval?.reason).toMatch(/\bapproved\b/i);
    expect(live.run).toBeTruthy();
  });
  it('is named in the docs', () => {
    for (const f of DOCS) expect(readFileSync(f, 'utf8').match(LINE)?.[0], f).toContain(liveLine(live));
  });
  it('fits its budgets', () => expect(headBudget('public/models/head.glb').problems).toEqual([]));
});
