import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, resetBrowser } from '../test/browser.ts';
import { runScript } from '../test/run.ts';

vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);

beforeEach(() => {
  resetBrowser();
  vi.stubGlobal('document', { querySelector: () => ({ textContent: 'body on' }) });
  vi.stubGlobal('window', { __owynContacts: () => ({ contacts: { handL: { at: [0.1, 0.7, 0.05], normal: [0, 1, 0] } }, joints: { handL: [0.1, 0.72, 0] } }) });
});

describe('contacts', () => {
  it('prints each scene\'s contact points and joints in metres', async () => {
    const { out, error } = await runScript(() => import('./contacts.ts'), ['http://dev', 'study', 'hangar']);
    expect(error).toBeUndefined();
    expect(fake.visited.map((u) => new URL(u).searchParams.get('scene'))).toEqual(['study', 'hangar']);
    expect(out).toContain('== hangar');
    expect(out).toMatch(/contact\.handL\s+0\.100 0\.700 0\.050\s+out 0\.000 1\.000 0\.000/);
    expect(out).toMatch(/handL\s+0\.100 0\.720 0\.000/);
    expect(fake.closed).toBe(3); // two pages, then the browser
  });
});
