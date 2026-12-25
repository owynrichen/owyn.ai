// Clay renders of a head's whole face for a list of morph weights, framed like Owyn's reference video, so MediaPipe
// can measure our mouth the way it measured his (tools/lipsync/reference.py). Clay only: no photo textures.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import type { Pulls } from '../../src/facepulls.ts';
import { findChrome } from './audio.ts';

export async function renderFaces(headFile: string, weights: Array<Record<string, number>>, dir: string, port = Number(process.env.LIP_PORT ?? 8573), hair = false, pulls: Pulls = {}) {
  const tmp = 'tools/lipsync/_render.glb';
  copyFileSync(headFile, tmp);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const server = await createServer({ server: { port, strictPort: true }, logLevel: 'error' });
  await server.listen();
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: findChrome() });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
    await page.goto(`${server.resolvedUrls!.local[0]}tools/lipsync/render.html`);
    await page.waitForFunction(() => 'lip' in window);
    await page.evaluate(([url, h, p]) => (window as never as { lip: { load(u: string, y: number, h: boolean, f: boolean, p: Pulls): Promise<void> } }).lip.load(url, 0, h, true, p), [`/${tmp}`, hair, pulls] as const);
    for (const [i, w] of weights.entries()) {
      const url = await page.evaluate((x) => {
        (window as never as { lip: { render(w: Record<string, number>): void } }).lip.render(x);
        return document.querySelector('canvas')!.toDataURL('image/jpeg', 0.95);
      }, w);
      writeFileSync(`${dir}/${String(i).padStart(5, '0')}.jpg`, Buffer.from(url.split(',')[1]!, 'base64'));
    }
  } finally {
    await browser.close();
    await server.close();
    rmSync(tmp, { force: true });
  }
}
