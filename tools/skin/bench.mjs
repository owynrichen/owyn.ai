// Skin shading bench: loads the client headless with given query strings, waits for the head, then reports the
// debug overlay's FPS and shading line and saves a screenshot. Use ?clay=1 or a non-photo head for screenshots
// an AI will look at. Add renderer=webgl to compare with runs from before WebGPU was the default (2026-12-31). FPS in headless Chrome is a rough proxy (GPU: --gpu, else SwiftShader).
// Usage: node tools/skin/bench.mjs --base http://localhost:5391 --out /tmp/shots [--gpu] [--viewport 390x844] "debug=1&clay=1&skin=v1" ...
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf('--' + k);
  if (i < 0) return d;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const flag = (k) => {
  const i = args.indexOf('--' + k);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const base = opt('base', 'http://localhost:5391');
const out = opt('out', '.');
const [vw, vh] = opt('viewport', '1280x800').split('x').map(Number);
const settle = Number(opt('settle', '6000'));
const gpu = flag('gpu');
const chrome = process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: chrome,
  args: gpu ? ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--disable-frame-rate-limit', '--disable-gpu-vsync'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
for (const q of args) {
  const page = await browser.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: vw < 600 ? 2 : 1 });
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.goto(`${base}/?${q}`);
  await page.waitForFunction(() => document.querySelector('.debug')?.textContent?.includes('head glb'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(settle);
  const dbg = (await page.locator('.debug').textContent().catch(() => '')) ?? '';
  const fps = /fps (\d+)/.exec(dbg)?.[1];
  const shading = /shading ([^\n]*)/.exec(dbg)?.[1];
  const file = path.join(out, q.replace(/[^a-z0-9=_-]+/gi, '_') + `_${vw}x${vh}.png`);
  await page.locator('canvas').first().screenshot({ path: file });
  console.log(JSON.stringify({ q, viewport: `${vw}x${vh}`, fps: Number(fps), shading, bake: logs.find((l) => l.startsWith("skin bake")), tier: logs.filter((l) => l.includes("quality tier")), file }));
  await page.close();
}
await browser.close();
