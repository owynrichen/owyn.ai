// Wiring smoke tests of the real client in headless Chrome (software GL) against e2e/mock-server.ts.
// The committed head in clay (?clay=skin), so no run shows its photo textures.
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { findChrome } from '../tools/lipsync/audio.ts';
import { REPLY, startMockServer } from './mock-server.ts';

const PORT = Number(process.env.OWYN_E2E_PORT ?? 8300);

let mock: Awaited<ReturnType<typeof startMockServer>>;
let vite: ViteDevServer;
let browser: Browser;
let base: string;
let page: Page | undefined;
let errors: string[] = [];

beforeAll(async () => {
  mock = await startMockServer();
  process.env.API_PORT = String(mock.port); // read by vite.config.ts for the /api and /ws proxy
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { port: PORT, host: '127.0.0.1' } });
  await vite.listen();
  base = vite.resolvedUrls!.local[0]!;
  browser = await chromium.launch({
    executablePath: findChrome(),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
});

afterEach(async () => {
  await page?.close();
  page = undefined;
});

afterAll(async () => {
  await browser?.close();
  await vite?.close();
  await mock?.close();
});

/** Opens the client and waits for the head to load and the session to be ready. */
async function open(query: string, savedBody?: boolean) {
  errors = [];
  const p = (page = await browser.newPage({ viewport: { width: 480, height: 480 } }));
  if (savedBody !== undefined) await p.addInitScript((body) => localStorage.setItem('owyn:settings', JSON.stringify({ v: 1, values: { body } })), savedBody);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(`${m.text()} ${m.location().url}`);
  });
  const head = p.waitForEvent('console', { predicate: (m) => /head\.glb loaded: \d+ morph targets/.test(m.text()), timeout: 90_000 });
  await p.goto(`${base}?clay=skin&mode=off&tier=low&${query}`);
  await head;
  await p.waitForSelector('#start-btn:not([disabled])');
  return p;
}

describe('client wiring', () => {
  it('loads the head and shows only the first-run button and the AI label', async () => {
    const p = await open('');
    expect(await p.isVisible('#canvas-container canvas')).toBe(true);
    expect(await p.isVisible('#ai-disclosure')).toBe(true);
    expect(await p.isHidden('#panel')).toBe(true);
    expect(errors).toEqual([]);
  });

  it('previews the covered picture in the camera debug window, with the real detectors', async () => {
    const p = await open('debug=1&vision=1&camera=1');
    const requests: string[] = [];
    p.on('request', (r) => requests.push(r.url()));
    await p.waitForSelector('#camera-debug .cover img[src^="blob:"]', { timeout: 90_000 });
    expect(await p.textContent('#camera-debug pre.covered')).toContain('detectors ready');
    expect(requests.filter((u) => !u.startsWith(base) && !u.startsWith('blob:'))).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('opens the panel and the settings menu, and a changed setting applies', async () => {
    const p = await open('debug=1');
    await p.click('#start-btn');
    await p.click('#settings-link');
    expect(await p.isVisible('#panel')).toBe(true);
    await p.waitForSelector('#settings-host input', { state: 'attached' });
    await p.click('#captions-toggle');
    expect(await p.isVisible('#settings-host')).toBe(true);
    await p.click('#panel-close');
    expect(await p.isHidden('#panel')).toBe(true);
    expect(errors).toEqual([]);
  });

  it('a typed turn shows the captions and moves the mouth with the visemes', async () => {
    const p = await open('debug=1&captions=1');
    await p.click('#start-btn');
    await p.waitForSelector('#intro', { state: 'detached' });
    await p.keyboard.press('`');
    await p.fill('#user-input', 'hi there');
    await p.click('#ask-btn');
    await p.waitForFunction((reply) => document.getElementById('caption')!.textContent!.includes(reply), REPLY);
    await p.waitForFunction(() => Object.entries((window as any).__owynMouth()).some(([k, v]) => k !== 'viseme_sil' && (v as number) > 0.1));
    expect(mock.received).toContainEqual({ type: 'text.input', text: 'hi there' });
    await p.waitForFunction(() => (window as any).__owyn.state === 'idle', null, { timeout: 30_000 });
    expect(errors).toEqual([]);
  });

  it('shows the default scene once the head is up, and the plain one without its HDRI', async () => {
    for (const [query, hdri] of [['', 'music_hall_01'], ['preset=plain', null]] as const) {
      const p = await open(query);
      await p.waitForFunction(() => (window as any).__owynScene);
      expect(await p.evaluate(() => (window as any).__owynScene.runtime.env.hdri ?? null)).toBe(hdri);
      expect(await p.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('.hdr')))).toBe(!!hdri);
      expect(await p.$('.scenedebug-panel')).toBeNull();
      expect(errors).toEqual([]);
      await p.close();
    }
  });

  it.each([
    ['', undefined, 'on'],
    ['preset=plain', undefined, 'on'],
    ['preset=study', undefined, 'on'],
    ['preset=study&body=0', undefined, 'off'],
    ['', false, 'off'],
    ['preset=plain&body=1', false, 'on'],
  ] as const)('body default and overrides (%s, saved %s)', async (query, saved, body) => {
    const p = await open(`debug=1&windviz=0&${query}`, saved);
    await p.waitForFunction((wanted) => document.querySelector('#debug')?.textContent?.includes(`body ${wanted}`), body, { timeout: 90_000 });
    expect(errors).toEqual([]);
  });

  it('opens the scene editor with its panels', async () => {
    const p = await open('scenedebug=1');
    const panel = p.locator('.scenedebug-panel');
    await panel.waitFor();
    for (const text of ['Scene editor', 'key', 'Expressions']) expect(await panel.textContent()).toContain(text);
    expect(errors).toEqual([]);
  });
});
