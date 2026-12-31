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

/** a browser that hasn't granted the camera yet (the fake UI says it has); no drawing, software GL is slow */
const quiet = () => {
  navigator.permissions.query = async () => ({ state: 'prompt' }) as PermissionStatus;
  const real = window.setTimeout;
  window.requestAnimationFrame = (fn) => real(() => fn(performance.now()), 250);
  const gl = WebGL2RenderingContext.prototype;
  gl.drawElements = gl.drawArrays = gl.drawElementsInstanced = gl.drawArraysInstanced = () => {};
};

describe('voice commands', { timeout: 400_000 }, () => {
  it('changes the room and the outfit, and tells the server', async () => {
    const page = await browser.newPage({ viewport: { width: 480, height: 600 } });
    const errors: string[] = [];
    const sent: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
    page.setDefaultTimeout(90_000);
    await page.addInitScript(quiet);
    const files: string[] = [];
    page.on('request', (r) => files.push(r.url()));
    await page.goto(`${base}?clay=skin&mode=off&tier=low&captions=1&preset=plain`, { timeout: 90_000 });
    await page.click('#start-btn:not([disabled])');
    await page.waitForSelector('#intro', { state: 'detached' });
    const say = async (text: string) => {
      if (await page.isHidden('#panel')) await page.keyboard.press('`');
      await page.fill('#user-input', text);
      await page.click('#ask-btn');
    };
    await say('Take me to the hangar');
    await expect.poll(() => sent.some((s) => s.includes('"scene":"hangar"') && s.includes('"outfit":"flight"')), { timeout: 120_000 }).toBe(true);
    expect(files.some((u) => u.includes('/scenes/rooms/hangar.glb'))).toBe(true);
    await say('Put on the suit');
    await expect.poll(() => sent.some((s) => s.includes('"outfit":"suit"') && s.includes('"scene":"hangar"')), { timeout: 120_000 }).toBe(true);
    await expect.poll(() => fakes.spoken.join(' ')).toContain('Off to the hangar.');
    expect(errors).toEqual([]);
    await page.close();
  });

  it('fetches the style passes in a painting room only with ?styles=1', async () => {
    for (const on of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 480, height: 600 } });
      const files: string[] = [];
      page.setDefaultTimeout(90_000);
      await page.addInitScript(quiet);
      page.on('request', (r) => files.push(r.url()));
      await page.goto(`${base}?clay=skin&mode=off&tier=low&scene=rembrandt${on ? '&styles=1' : ''}`, { timeout: 90_000 });
      await page.click('#start-btn:not([disabled])');
      await page.waitForSelector('#intro', { state: 'detached' });
      const passes = () => files.filter((u) => u.includes('/src/styles/')).length;
      await expect.poll(() => files.some((u) => u.includes('/scenes/rooms/rembrandt.glb')), { timeout: 120_000 }).toBe(true);
      if (on) await expect.poll(passes, { timeout: 120_000 }).toBeGreaterThan(0);
      else {
        await page.waitForTimeout(5000);
        expect(passes()).toBe(0);
      }
      await page.close();
    }
  });

  it('turns the camera on with one tap, then off by words alone, and asks for eye contact', async () => {
    const page = await browser.newPage({ viewport: { width: 480, height: 600 } });
    const errors: string[] = [];
    page.setDefaultTimeout(90_000);
    await page.addInitScript(quiet);
    await page.goto(`${base}?clay=skin&mode=off&tier=low&captions=1&preset=plain`, { timeout: 90_000 });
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
    await expect.poll(() => fakes.spoken.join(' '), { timeout: 120_000 }).toContain(COMMAND_LINES.calibrate_no_face);
    expect(await page.evaluate(() => localStorage.getItem('owyn.camera.calibration'))).toBeNull();
    expect(fakes.llmCalls).toHaveLength(0);
    expect(errors).toEqual([]);
    await page.close();
  });

  it('answers "help" with the list on screen, grows his hair, and puts the list away', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } });
    const errors: string[] = [];
    const sent: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
    page.setDefaultTimeout(90_000);
    await page.addInitScript(quiet);
    await page.goto(`${base}?clay=skin&mode=off&tier=low&captions=1&preset=plain`, { timeout: 90_000 });
    await page.click('#start-btn:not([disabled])');
    await page.waitForSelector('#intro', { state: 'detached' });
    const say = async (text: string) => {
      if (await page.isHidden('#panel')) await page.keyboard.press('`');
      await page.fill('#user-input', text);
      await page.click('#ask-btn');
    };
    await say('Help me');
    const card = page.getByRole('dialog', { name: 'Things you can say' });
    await card.waitFor();
    expect(await card.innerText()).toContain('"grow your hair" or "trim your hair"');
    await expect.poll(() => fakes.spoken.join(' '), { timeout: 120_000 }).toContain('The whole list is on your screen.');
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'hidden' });
    // from the menu, without the server
    await page.keyboard.press('`');
    await page.click('#help-btn');
    await card.waitFor();
    await card.getByRole('button', { name: 'Close the list' }).click();
    await card.waitFor({ state: 'hidden' });
    await say('Grow your hair');
    await expect.poll(() => sent.some((s) => s.includes('"type":"scene"') && s.includes('"hair":1')), { timeout: 120_000 }).toBe(true);
    expect(errors).toEqual([]);
    await page.close();
  });
});
