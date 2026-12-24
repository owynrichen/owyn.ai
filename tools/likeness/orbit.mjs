// Orbit review shots of a head in the client (?orbit=1): one PNG per view (yaw/pitch in degrees, set by dragging),
// optionally zoomed in. Use clay=skin (procedural eyes and hair on an untextured head) or clay=1 for shots an AI
// will look at; never photo- or scan-textured views.
// Usage: node tools/likeness/orbit.mjs --base http://localhost:5391 --out <dir> --head head-owyn-b1 [--q clay=skin]
//        [--zoom 1.6] [--views front:0:0,side:90:0,below:20:-35,...]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf('--' + k);
  return i < 0 ? d : args[i + 1];
};
const base = opt('base', 'http://localhost:5391');
const out = opt('out', '.');
const head = opt('head', 'head');
const q = opt('q', 'clay=skin');
const zoom = Number(opt('zoom', '1'));
const views = opt('views', 'front:0:0,q34:35:0,side:90:0,back34:145:0,below:20:-35,below-side:70:-30')
  .split(',').map((v) => v.split(':')).map(([n, y, p]) => ({ n, yaw: Number(y), pitch: Number(p) }));
const [vw, vh] = opt('viewport', '900x900').split('x').map(Number);
const chrome = process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
await page.goto(`${base}/?head=${head}&orbit=1&${q}`);
await page.waitForTimeout(Number(opt('settle', '12000')));
await page.addStyleTag({ content: '* { visibility: hidden !important } canvas { visibility: visible !important }' });
const s = (Math.PI * 1.5) / Math.max(320, vw); // radians per px (src/avatar.ts orbit drag)
const canvas = await page.$('canvas');
const box = await canvas.boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height / 2;
if (zoom !== 1) {
  for (let i = 0; i < Math.round(Math.log(zoom) / Math.log(1 / 0.9)); i++) await page.keyboard.press('=');
}
for (const v of views) {
  await page.keyboard.press('0'); // reset (also resets zoom)
  for (let i = 0; i < Math.round(Math.log(zoom) / Math.log(1 / 0.9)); i++) await page.keyboard.press('=');
  const dx = (v.yaw * Math.PI) / 180 / s;
  const dy = (-v.pitch * Math.PI) / 180 / s;
  await page.mouse.move(cx - dx / 2, cy - dy / 2);
  await page.mouse.down();
  await page.mouse.move(cx + dx / 2, cy + dy / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(out, `${head}_${v.n}.png`) });
}
await browser.close();
console.log(views.map((v) => `${head}_${v.n}.png`).join(' '));
