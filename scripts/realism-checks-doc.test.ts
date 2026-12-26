import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BASELINE, DOC, documented, familyOf, render, smokeKeys } from '../tools/likeness/checks-doc';
import { EXPLAIN, FAMILIES, SMOKE } from '../tools/likeness/checks-explained';
import { RULES } from '../tools/realism/compare';
import { runScript } from '../tools/test/run';

const write = vi.hoisted(() => vi.fn());
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const api = { ...real, writeFileSync: write };
  return { ...api, default: api };
});

const doc = readFileSync(DOC, 'utf8'), baseline = readFileSync(BASELINE, 'utf8');

describe('realism checks doc', () => {
  it('is up to date (npx tsx scripts/realism-checks-doc.ts)', () => expect(render(doc, baseline)).toBe(doc));

  it('explains every check, and nothing that is gone', () => {
    const ids = documented().map((c) => c.id);
    expect(Object.keys(EXPLAIN).sort()).toEqual([...ids].sort());
    for (const id of ids) expect(FAMILIES.filter((f) => f.prefixes.some((p) => id.startsWith(p))), id).toEqual([familyOf(id)]);
  });

  it('explains every CI smoke number exactly once, and every rule', () => {
    const keys = smokeKeys(baseline);
    for (const k of keys) expect(SMOKE.filter((s) => s.match.test(k)).length, k).toBe(1);
    for (const r of RULES) expect(keys.filter((k) => r.match.test(k)).every((k) => SMOKE.some((s) => s.match.test(k)))).toBe(true);
  });

  it('says when a generated block has lost its markers', () => {
    expect(() => render('no markers', baseline)).toThrow(/markers/);
  });

  it('is written by the script', async () => {
    const r = await runScript(() => import('./realism-checks-doc'));
    expect(r.code).toBe(0);
    const [file, text] = write.mock.calls[0]!;
    expect(String(file)).toMatch(/docs\/art\/realism-checks\.md$/);
    expect(text).toBe(doc);
  });
});
