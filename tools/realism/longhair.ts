// Long, curling hair on clay (owyn-9ah.100; docs/art/likeness-tests.md "Long hair"): renders a head at several
// lengths and curl settings (photo textures removed first, so the images are safe to view), measures silhouette,
// volume and curl readability, and with --fps the client's frame rate per tier on a phone-size screen.
//   npx tsx tools/realism/longhair.ts [--glb public/models/head.glb] [--out <dir>] [--fps]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright-core';
import { PNG } from 'pngjs';
import type { HairLook } from '../../src/hairlook';
import { curlReadability, hairMask, hairShape } from '../likeness/hairqa';
import { lightness, type Img } from '../likeness/metrics';
import { lookView } from '../likeness/realism-run';
import { findChrome } from '../lipsync/audio.ts';
import { stripPhotoTextures } from './glb';
import { renderPage, serve } from './smoke';

export const CASES: Array<[string, Partial<HairLook>]> = [
  ['today', {}],
  ['grown-7cm', { hairLength: 3 }],
  ['grown-10cm', { hairLength: 4 }],
  ['grown-15cm', { hairLength: 6 }],
  ['long-40cm', { hairLength: 16 }],
  ['long-straight', { hairLength: 12, curlOnset: 25, curlFull: 35 }],
  ['long-tight', { hairLength: 10, curlSize: 8, curlPitch: 16 }],
  ['long-loose', { hairLength: 10, curlSize: 28, curlPitch: 55 }],
  ['long-flat', { hairLength: 8, curlPoof: 0.2 }],
  ['long-poof', { hairLength: 8, curlPoof: 2 }],
];
const YAWS = [0, 40, 90, 180];
const PX = 700, FIELD = 0.6;

const readPng = (f: string): Img => {
  const p = PNG.sync.read(fs.readFileSync(f));
  return { w: p.width, h: p.height, data: p.data };
};

async function fps(browser: Browser, url: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const tier of ['high', 'mid', 'low']) {
    for (const [name, length] of [['today', 0.9], ['long', 8]] as const) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      const loaded = page.waitForEvent('console', { predicate: (m) => /morph targets/.test(m.text()), timeout: 120000 });
      await page.goto(`${url}?clay=skin&preset=plain&body=0&renderer=webgl&tier=${tier}&hairlength=${length}`);
      await loaded;
      await page.waitForTimeout(2000);
      out[`fps.${tier}.${name}`] = Math.round(await page.evaluate<number>(`new Promise((done) => {
        const t0 = performance.now();
        let n = 0;
        requestAnimationFrame(function tick() {
          const t = performance.now();
          n++;
          if (t - t0 < 4000) requestAnimationFrame(tick);
          else done((n * 1000) / (t - t0));
        });
      })`));
      await page.close();
    }
  }
  return out;
}

export async function main(args = process.argv.slice(2)) {
  const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const glb = stripPhotoTextures(fs.readFileSync(opt('--glb') ?? 'public/models/head.glb'));
  const out = path.resolve(opt('--out') ?? path.join(os.tmpdir(), 'owyn-longhair'));
  fs.mkdirSync(out, { recursive: true });
  const { server, url } = await serve(() => glb);
  const speed = args.includes('--fps') ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [];
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--ignore-gpu-blocklist', ...speed] });
  const numbers: Record<string, number> = {};
  const errors: string[] = [];
  try {
    const { page, render, info } = await renderPage(browser, url, 'site', errors);
    const c = [(info.min[0]! + info.max[0]!) / 2, info.min[1]! + 0.4 * (info.max[1]! - info.min[1]!), (info.min[2]! + info.max[2]!) / 2];
    for (const [name, look] of CASES) {
      for (const yaw of YAWS) {
        const view = lookView(c, yaw, 0, FIELD, PX);
        const file = path.join(out, `${name}_${yaw}.png`), bald = path.join(out, 'bald.png');
        await render({ ...view, clayHair: true, look }, file);
        await render({ ...view, clayHair: true, look, bald: true, background: 0xff00ff }, bald);
        const b = readPng(bald);
        const head = Uint8Array.from({ length: b.w * b.h }, (_, k) => (b.data[4 * k]! > 200 && b.data[4 * k + 1]! < 60 && b.data[4 * k + 2]! > 200 ? 0 : 1));
        await render({ ...view, clayHair: true, look, bald: true }, bald);
        const img = readPng(file);
        const hair = hairMask(img, readPng(bald));
        const mmPx = (1000 * FIELD) / PX;
        const m = { ...hairShape(hair, head, img.w, img.h, mmPx), curl: curlReadability(lightness(img), hair, img.w, img.h, mmPx) };
        for (const [k, v] of Object.entries(m)) if (typeof v === 'number') numbers[`${name}.${yaw}.${k}`] = Math.round(v * 1000) / 1000;
        fs.rmSync(bald, { force: true });
      }
      console.log(name);
    }
    await page.close();
    if (args.includes('--fps')) Object.assign(numbers, await fps(browser, url));
  } finally {
    await browser.close();
    await server.close();
  }
  if (errors.length) console.error(errors.join('\n'));
  fs.writeFileSync(path.join(out, 'longhair.json'), JSON.stringify(numbers, null, 1) + '\n');
  console.log(`numbers and clay images: ${out}`);
  if (errors.length) process.exitCode = 1;
  return numbers;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) await main();
