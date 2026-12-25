import { describe, expect, it, vi } from 'vitest';
import { settingsMarkdown } from '../src/settings/doc';
import { runScript } from '../tools/test/script';

const write = vi.hoisted(() => vi.fn());
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const api = { ...real, writeFileSync: write };
  return { ...api, default: api };
});

describe('settings-doc', () => {
  it('writes the registry markdown to docs/architecture/settings.md', async () => {
    const r = await runScript(() => import('./settings-doc'));
    expect(r.code).toBe(0);
    const [file, text] = write.mock.calls[0]!;
    expect(String(file)).toMatch(/docs\/architecture\/settings\.md$/);
    expect(text).toBe(settingsMarkdown());
    expect(r.out).toContain('wrote docs/architecture/settings.md');
  });
});
