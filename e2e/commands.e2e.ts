// "Turn on your camera" from the visitor's words to the camera, in headless Chrome: the real page, the real
// server/src/main.ts with fake models (server/test/harness), and Chrome's fake camera.
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMMAND_LINES } from '../shared/command-registry.ts';
import { createFakes, startServer, type TestServer } from '../server/test/harness/main-server.ts';
import { findChrome } from '../tools/lipsync/audio.ts';

const PORT = Number(process.env.OWYN_E2E_PORT ?? 8300) + 3;

let server: TestServer;
let vite: ViteDevServer;
let browser: Browser;
let base: string;
const fakes = createFakes();

beforeAll(async () => {
  server = await startServer({}, fakes);
  process.env.API_PORT = String(server.port); // read by vite.config.ts for the /api and /ws proxy
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { port: PORT, host: '127.0.0.1' } });
  await vite.listen();
  base = vite.resolvedUrls!.local[0]!;
  browser = await chromium.launch({
    executablePath: findChrome(),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
});

afterAll(async () => {
  await browser?.close();
  await vite?.close();
  await server?.stop();
});

describe('voice commands', { timeout: 120_000 }, () => {
  it('turns the camera on with one tap, then off by words alone, and asks for eye contact', async () => {
    const page = await browser.newPage({ viewport: { width: 480, height: 600 } });
    const errors: string[] = [];
    // a browser that hasn't granted the camera yet (the fake UI says it has); no drawing, software GL is slow
    await page.addInitScript(() => {
      navigator.permissions.query = async () => ({ state: 'prompt' }) as PermissionStatus;
      const real = window.setTimeout;
      window.requestAnimationFrame = (fn) => real(() => fn(performance.now()), 250);
      const gl = WebGL2RenderingContext.prototype;
      gl.drawElements = gl.drawArrays = gl.drawElementsInstanced = gl.drawArraysInstanced = () => {};
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}?clay=skin&mode=off&tier=low&captions=1&preset=plain`);
    await page.click('#start-btn:not([disabled])');
    await page.waitForSelector('#intro', { state: 'detached' });
    const say = async (text: string) => {
      if (await page.isHidden('#panel')) await page.keyboard.press('`');
      await page.fill('#user-input', text);
      await page.click('#ask-btn');
    };
    await say('Turn on your camera');
    await page.getByRole('button', { name: 'Allow camera' }).click();
    await page.waitForSelector('#ai-disclosure .cam:not([hidden])', { state: 'attached' });
    expect(await page.isHidden('#camera-offer')).toBe(true);
    await say('Stop looking');
    await page.waitForSelector('#ai-disclosure .cam', { state: 'hidden' });
    expect(fakes.spoken).toContain(COMMAND_LINES.cameraStopped);
    // "look at me": he asks, then samples; the fake camera shows no face, so the calibration is left alone
    await say('Look at me');
    await page.getByRole('button', { name: 'Allow camera' }).click();
    // the speech engine gets a long line in pieces
    await expect.poll(() => fakes.spoken.join(' '), { timeout: 60_000 }).toContain(COMMAND_LINES.calibrate_no_face);
    expect(await page.evaluate(() => localStorage.getItem('owyn.camera.calibration'))).toBeNull();
    expect(fakes.llmCalls).toHaveLength(0);
    expect(errors).toEqual([]);
    await page.close();
  });
});
