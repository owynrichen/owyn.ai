// "What do you see?" from the visitor's words to his answer, in headless Chrome: the real page and face covering, the
// real server/src/main.ts with fake models (server/test/harness), and a camera that shows the generated self-test face.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { jpegProblem } from '../server/src/vision/jpeg.ts';
import { createFakes, startServer, type TestServer } from '../server/test/harness/main-server.ts';
import { findChrome } from '../tools/lipsync/audio.ts';

const PORT = Number(process.env.OWYN_E2E_PORT ?? 8300) + 2;
const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];

let server: TestServer;
let vite: ViteDevServer;
let browser: Browser;
let base: string;
let dir: string;
let context: BrowserContext | undefined;
let errors: string[];
let outside: string[];
const fakes = createFakes();
/** what the fake describer got, copied before the server wipes it */
const looked: Buffer[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'owyn-look-'));
  const describe = fakes.vision.describer.describe;
  fakes.vision.describer.describe = (jpeg, ...rest) => (looked.push(Buffer.from(jpeg)), describe(jpeg, ...rest));
  fakes.reply = async function* () {
    yield 'One person, waving, in a green jacket. ';
  };
  server = await startServer({ CF_ACCOUNT_ID: 'test-account', CF_API_TOKEN: 'test-token', VISION: 'on', VISION_GAP_MS: '0', VISION_PER_SESSION: '1' }, fakes);
  process.env.API_PORT = String(server.port); // read by vite.config.ts for the /api and /ws proxy
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { port: PORT, host: '127.0.0.1' } });
  await vite.listen();
  base = vite.resolvedUrls!.local[0]!;
  // the camera: one 1280x720 frame of the generated person, over and over
  const first = await chromium.launch({ executablePath: findChrome(), args: ARGS });
  const page = await first.newPage();
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
  await page.goto(`${base}blank`);
  const frame = (await page.evaluate(`(async () => {
    const face = await createImageBitmap(await (await fetch('/vision/selftest.jpg')).blob());
    const c = document.createElement('canvas');
    c.width = 1280; c.height = 720;
    const g = c.getContext('2d');
    // a wall lit from one side: a plain one is refused as too dark
    const wall = g.createLinearGradient(0, 0, 1280, 0); wall.addColorStop(0, '#445'); wall.addColorStop(1, '#ccd'); g.fillStyle = wall; g.fillRect(0, 0, 1280, 720);
    g.drawImage(face, 400, 100, 480, 360);
    return c.toDataURL('image/jpeg', 0.95).split(',')[1];
  })()`)) as string;
  await first.close();
  const camera = join(dir, 'camera.mjpeg');
  await writeFile(camera, Buffer.from(frame, 'base64'));
  browser = await chromium.launch({
    executablePath: findChrome(),
    args: [...ARGS, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${camera}`],
  });
});

afterEach(async () => {
  await context?.close();
  context = undefined;
});

afterAll(async () => {
  await browser?.close();
  await vite?.close();
  await server?.stop();
  await rm(dir, { recursive: true, force: true });
});

/** The client, past the first tap, on a phone-sized page. */
async function open(query = 'vision=1'): Promise<Page> {
  errors = [];
  outside = [];
  context = await browser.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true });
  const p = await context.newPage();
  // software rendering: the head isn't drawn, or it keeps the detectors (which use WebGL too) waiting for minutes. The
  // time limits on loading them and covering a picture would only test this machine
  await p.addInitScript(() => {
    const real = window.setTimeout;
    window.requestAnimationFrame = (fn) => real(() => fn(performance.now()), 250);
    const gl = WebGL2RenderingContext.prototype;
    gl.drawElements = gl.drawArrays = gl.drawElementsInstanced = gl.drawArraysInstanced = () => {};
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => real(fn, ms === 2000 || ms === 30_000 ? 90_000 : ms, ...a)) as typeof window.setTimeout;
  });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (/vision|picture|jpeg|blob:/i.test(m.text())) errors.push(m.text());
  });
  p.on('request', (r) => {
    if (!r.url().startsWith(base) && !/^(blob|data):/.test(r.url())) outside.push(r.url());
  });
  await p.goto(`${base}?clay=skin&mode=off&tier=low&captions=1&preset=plain&${query}`);
  await p.click('#start-btn:not([disabled])');
  await p.waitForSelector('#intro', { state: 'detached' });
  return p;
}
const say = async (p: Page, text: string) => {
  if (await p.isHidden('#panel')) await p.keyboard.press('`');
  await p.fill('#user-input', text);
  await p.click('#ask-btn');
};
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });

describe('what do you see?', { timeout: 300_000 }, () => {
  it('asks, covers, shows, sends exactly what was shown, and answers', async () => {
    const p = await open();
    await say(p, 'What do you see?');
    await p.getByRole('dialog', { name: 'Let Owyn look?' }).waitFor();
    await button(p, 'Take a picture').click();
    await p.waitForSelector('#ai-disclosure .cam:not([hidden])', { state: 'attached' });
    await p.locator('#look button:enabled', { hasText: 'Send this picture' }).waitFor({ timeout: 90_000 });
    expect(looked).toEqual([]);
    // the camera is off again while the visitor decides
    expect(await p.isHidden('#ai-disclosure .cam')).toBe(true);

    // a tap covers one more spot, and makes a new picture
    const src = () => p.getAttribute('#look img', 'src');
    const before = await src();
    await p.tap('#look img', { position: { x: 30, y: 30 } });
    await p.waitForFunction((b) => document.querySelector('#look img')!.getAttribute('src') !== b, before);
    await p.locator('#look button:enabled', { hasText: 'Send this picture' }).waitFor({ timeout: 90_000 });
    const shown = (await p.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector<HTMLImageElement>('#look img')!.src)).arrayBuffer())])) as number[];

    // everything can be reached and is on the page
    for (const name of ['Send this picture', 'Retake', 'Cancel']) {
      const b = (await button(p, name).boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.y + b.height).toBeLessThanOrEqual(700);
    }
    await button(p, 'Send this picture').click();
    await p.waitForFunction(() => document.getElementById('caption')!.textContent!.includes('One person, waving'));
    expect(looked).toHaveLength(1);
    expect(looked[0]!.equals(Buffer.from(shown))).toBe(true);
    expect(jpegProblem(looked[0]!)).toBeNull();
    // the middle of the face, in the picture that arrived, is one flat colour
    const spread = await p.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(238, 90, 36, 36).data;
      const v = Array.from({ length: d.length / 4 }, (_, i) => d[i * 4]!);
      return Math.max(...v) - Math.min(...v);
    }, looked[0]!.toString('base64'));
    expect(spread).toBeLessThan(12);
    await p.waitForFunction(() => /Picture deleted/.test(document.querySelector('#ai-disclosure [role=status]')!.textContent!) || !document.querySelector('#ai-disclosure [role=status]')!.textContent);

    // the limit (one a session here) is his to explain, as an ordinary turn
    await p.waitForFunction(() => (window as any).__owyn.state === 'idle');
    await p.click('#look-btn');
    await p.waitForFunction(() => document.getElementById('caption')!.textContent!.includes('enough looking for one conversation'));
    expect(await p.isHidden('#look')).toBe(true);
    expect(looked).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
  });

  it('sends nothing when cancelled with the keyboard, or without the camera', async () => {
    looked.length = 0;
    const p = await open();
    await say(p, 'what do you see');
    await p.getByRole('dialog').waitFor();
    await p.keyboard.press('Tab');
    await p.keyboard.press('Enter');
    await p.locator('#look button:enabled', { hasText: 'Send this picture' }).waitFor({ timeout: 90_000 });
    // the picture first, then its buttons; nothing behind the dialog
    const focused = () => p.evaluate(() => document.activeElement!.textContent!.trim() || document.activeElement!.className);
    await p.keyboard.press('Tab');
    expect(await focused()).toBe('look-shot');
    await p.keyboard.press('Tab');
    expect(await focused()).toBe('Send this picture');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#look', { state: 'hidden' });

    await p.evaluate(() => (navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'))));
    await say(p, 'what do you see');
    await p.waitForFunction(() => document.getElementById('caption')!.textContent!.includes("the camera's off"));
    expect(looked).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('is an ordinary question while the setting is off', async () => {
    const p = await open('');
    await say(p, 'What do you see?');
    await p.waitForFunction(() => document.getElementById('caption')!.textContent!.includes('One person'));
    expect(await p.locator('#look').count()).toBe(0);
    expect(await p.isHidden('#look-btn')).toBe(true);
    expect(await p.isHidden('#your-data')).toBe(true);
  });
});
