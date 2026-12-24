// Contact sheet of mouth close-ups in the client's real tooth, gum and tongue materials, with clay skin (safe to view:
// the skin's photo texture is never loaded onto the head).
// Usage: npx tsx tools/mouth/shots.ts --head public/models/<id>.glb --out <file.png> [--tier high] [--clay] [--hair]
//   [--poses rest,aa,FF] [--yaw 0,38] [--size 480x360] [--dist 0.3] [--port 6702]
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import { createServer } from 'vite';
import { findChrome } from '../lipsync/audio.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const POSES: Record<string, Record<string, number>> = {
  rest: {},
  smile: { mouthSmileLeft: 0.7, mouthSmileRight: 0.7, lipUpperUp: 0.6, lipLowerDown: 0.35 },
  bare: { lipUpperUp: 1, lipLowerDown: 1, lipSpread: 0.6 },
  FF: { viseme_FF: 1 },
  TH: { viseme_TH: 1 },
  DD: { viseme_DD: 1 },
  CH: { viseme_CH: 1 },
  SS: { viseme_SS: 1 },
  E: { viseme_E: 1 },
  aa: { viseme_aa: 1 },
  O: { viseme_O: 1 },
  wide: { jawOpen: 0.75, lipUpperUp: 0.6, lipLowerDown: 0.5 },
  slit: { jawOpen: 0.06, lipLowerDown: 0.1 },
};
const poses = opt('--poses', 'smile,FF,TH,E,aa,O').split(',');
const yaws = opt('--yaw', '0,38').split(',').map(Number);
const [W, H] = opt('--size', '480x360').split('x').map(Number) as [number, number];
const dist = Number(opt('--dist', '0.3'));
const tmp = `tools/mouth/_${process.pid}.glb`;

copyFileSync(opt('--head', 'public/models/head.glb'), tmp);
const server = await createServer({ server: { port: Number(opt('--port', '6702')), strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.on('console', (m) => { if (m.type() === 'error' || /THREE/.test(m.text())) console.error(m.text().slice(0, 1500)); });
  await page.goto(`${server.resolvedUrls!.local[0]}tools/mouth/shots.html`);
  await page.waitForFunction(() => 'mouth' in window);
  type Api = { mouth: { load(u: string, t: string, c: boolean, h: boolean): Promise<void>; show(w: Record<string, number>, v: object): Promise<void> } };
  await page.evaluate(([u, t, c, h]) => (window as never as Api).mouth.load(u, t, c, h), [`/${tmp}`, opt('--tier', 'high'), args.includes('--clay'), args.includes('--hair')] as const);
  const sheet = new PNG({ width: poses.length * W, height: yaws.length * H });
  for (const [j, yaw] of yaws.entries())
    for (const [i, p] of poses.entries()) {
      await page.evaluate(([w, v]) => (window as never as Api).mouth.show(w, v), [POSES[p]!, { yaw, dist }] as const);
      PNG.bitblt(PNG.sync.read(await page.screenshot()), sheet, 0, 0, W, H, i * W, j * H);
    }
  const out = opt('--out', 'mouth.png');
  writeFileSync(out, PNG.sync.write(sheet));
  console.log(`${out}: ${poses.join(' ')} at yaw ${yaws.join(', ')}`);
} finally {
  await browser.close();
  await server.close();
  rmSync(tmp, { force: true });
}
