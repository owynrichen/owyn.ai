// The real detectors in headless Chrome, on the generated self-test face (public/vision/NOTICE.txt): the covered picture
// hides it, the bytes shown are the bytes approved, and a missing model means no picture.
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegProblem } from '../server/src/vision/jpeg.ts';
import { findChrome } from '../tools/lipsync/audio.ts';

const PORT = Number(process.env.OWYN_E2E_PORT ?? 8300) + 1;
let vite: ViteDevServer;
let browser: Browser;
let base: string;

beforeAll(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { port: PORT, host: '127.0.0.1' } });
  await vite.listen();
  base = vite.resolvedUrls!.local[0]!;
  browser = await chromium.launch({ executablePath: findChrome(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});
afterAll(async () => {
  await browser?.close();
  await vite?.close();
});

/** A blank page with a 1280x720 frame of the self-test person on it, and a FaceCover. Slow machines get more time. */
async function open(): Promise<{ page: Page; requests: string[] }> {
  const page = await browser.newPage();
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title><img>' }));
  await page.goto(`${base}blank`);
  await page.evaluate(`(async () => {
    const { FaceCover } = await import('/src/vision/index.ts');
    const face = await createImageBitmap(await (await fetch('/vision/selftest.jpg')).blob());
    const c = document.createElement('canvas');
    c.width = 1280; c.height = 720;
    const g = c.getContext('2d');
    // a wall lit from one side: a plain one is refused as too dark
    const wall = g.createLinearGradient(0, 0, 1280, 0); wall.addColorStop(0, '#445'); wall.addColorStop(1, '#ccd'); g.fillStyle = wall; g.fillRect(0, 0, 1280, 720);
    g.drawImage(face, 400, 100, 480, 360);
    Object.assign(window, { frame: c, cover: new FaceCover({ enabled: true, timeoutMs: 30000 }) });
  })()`);
  return { page, requests };
}

describe('covering faces', () => {
  it('covers the face, shows exactly what it would hand over, and talks to nobody', async () => {
    const { page, requests } = await open();
    const r = (await page.evaluate(`(async () => {
      await cover.load();
      const pic = await cover.take(frame, []);
      const img = document.querySelector('img');
      const pixels = async () => {
        img.src = pic.url; await img.decode();
        const c = document.createElement('canvas'); c.width = pic.width; c.height = pic.height;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        return g;
      };
      // spread of brightness over the middle of the face, and at a plain spot after a tap there
      const spread = (g, x, y, s) => { const d = g.getImageData(x, y, s, s).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); } return hi - lo; };
      const face = spread(await pixels(), 238, 90, 36);
      const ms = pic.ms, by = pic.areas.map((a) => a.by);
      const shirt = spread(await pixels(), 215, 145, 30);
      await pic.cover(230 / 512, 160 / 288);
      const tapped = spread(await pixels(), 215, 145, 30);
      const shown = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
      const sent = pic.approve(img.src);
      return { face, shirt, tapped, by, ms, width: pic.width, height: pic.height, same: shown.length === sent.length && shown.every((b, i) => b === sent[i]), bytes: sent.length, all: [...sent], state: cover.state };
    })()`)) as Record<string, unknown>;
    expect(r).toMatchObject({ width: 512, height: 288, same: true, state: 'ready' });
    // the server would take it: right size, no metadata
    expect(jpegProblem(Buffer.from(r.all as number[]))).toBeNull();
    expect(r.by).toContain('face');
    expect(r.face).toBeLessThan(12);
    expect(r.shirt).toBeGreaterThan(20);
    expect(r.tapped).toBeLessThan(12);
    expect(r.bytes).toBeLessThan(100_000);
    expect(requests.filter((u) => !u.startsWith(base) && !u.startsWith('blob:'))).toEqual([]);
    await page.close();
  });

  it('shows the covered picture in the debug panel, takes a tap, and talks to nobody', async () => {
    const { page, requests } = await open();
    await page.evaluate(`(async () => {
      const { CoverPanel } = await import('/src/camera/cover-panel.ts');
      const panel = new CoverPanel(cover, () => ({ video: frame, recent: [] }));
      panel.el.style.width = '320px';
      panel.el.querySelector('img').style.width = '320px';
      document.body.append(panel.el);
      panel.active = true;
    })()`);
    await page.waitForSelector('.cover img[src^="blob:"]', { timeout: 90_000 });
    expect(await page.locator('.cover .areas i[data-by="face"]').count()).toBeGreaterThan(0);
    expect(await page.textContent('.cover pre')).toContain('detectors ready');
    await page.click('.cover .shot img', { position: { x: 40, y: 40 } });
    await page.waitForSelector('.cover .areas i[data-by="tap"]', { state: 'attached', timeout: 90_000 });
    expect(requests.filter((u) => !u.startsWith(base) && !u.startsWith('blob:'))).toEqual([]);
    await page.close();
  });

  it.each(['camera/blaze_face_short_range.tflite', 'vision/face_detection_yunet_2026may.onnx', 'vision/selfie_segmenter.tflite', 'vision/selftest.jpg'])('gives no picture without %s', async (file) => {
    const { page } = await open();
    await page.context().route(`**/${file}`, (r) => r.fulfill({ status: 404, body: '' }));
    const r = (await page.evaluate(`(async () => {
      const load = await cover.load().then(() => 'loaded', (e) => e.reason);
      return [load, await cover.take(frame, []).then(() => 'picture', (e) => e.reason)];
    })()`)) as string[];
    expect(r).toEqual(['failed', 'not-ready']);
    await page.close();
  });
});
