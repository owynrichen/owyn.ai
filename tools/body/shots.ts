// Clay pictures of the body under the head for the review page: skin as plain clay (no photo texture reaches the page's picture), hair,
// eyes and shirt as they are. Needs a dev server with public/models/body.glb.
// Usage: npx tsx tools/body/shots.ts <http://dev-server> <out dir> [--head <name>] [--all-clay] [name ...]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

type View = { yaw?: number; zoom?: number; turn?: number; nod?: number };
const W = 2.5;
const SHOTS: Record<string, { view: View; key?: Record<string, number>; size?: [number, number]; body?: boolean }> = {
  front: { view: { zoom: W } },
  'three-quarter': { view: { zoom: W, yaw: 40 } },
  side: { view: { zoom: W, yaw: 90 } },
  back: { view: { zoom: W, yaw: 180 } },
  'turned-25': { view: { zoom: W, turn: 25 } },
  'turned-25-other': { view: { zoom: W, turn: -25 } },
  'nodding-15': { view: { zoom: W, nod: 15 } },
  'nodding-15-side': { view: { zoom: W, yaw: 90, nod: 15 } },
  'looking-up-15': { view: { zoom: W, nod: -15 } },
  'turned-nodding-mouth-open': { view: { zoom: 1.5, turn: 25, nod: 15 }, key: { jawOpen: 0.7 } },
  'neck-close': { view: { zoom: 1.3, yaw: 25 } },
  'phone-close': { view: { zoom: 1 }, size: [390, 844] },
  'phone-close-without': { view: { zoom: 1 }, size: [390, 844], body: false },
  'desktop-close': { view: { zoom: 1 }, size: [1280, 800] },
  'desktop-close-without': { view: { zoom: 1 }, size: [1280, 800], body: false },
};

const args = process.argv.slice(2);
const flag = (k: string) => args.includes(k) && !!args.splice(args.indexOf(k), 1);
const opt = (k: string) => (args.includes(k) ? args.splice(args.indexOf(k), 2)[1]! : null);
const head = opt('--head'), clay = flag('--all-clay') ? '1' : 'skin';
const [base = 'http://127.0.0.1:12200', out = 'tmp/body', ...only] = args;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
let bad = 0;
for (const [name, s] of Object.entries(SHOTS)) {
  if (only.length && !only.includes(name)) continue;
  const [width, height] = s.size ?? [900, 1100];
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: s.size ? 2 : 1 });
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|WebSocket/.test(m.text())) console.log(name, m.text().slice(0, 300), bad++);
  });
  page.on('pageerror', (e) => console.log(name, String(e).slice(0, 300), bad++));
  await page.goto(`${base}/?debug=1&motion=reduce&camera=0&windviz=0&camdebug=0&expressions=0&tier=high&clay=${clay}${s.body === false ? '' : '&body=1'}${head ? `&head=${head}` : ''}`);
  await page.waitForFunction((want) => document.querySelector('.debug')?.textContent?.includes(want), s.body === false ? 'head glb' : 'body on', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(([key, view]) => (window as unknown as { __owynPose(w: object, v: object): void }).__owynPose(key, view), [s.key ?? {}, s.view] as const);
  await page.addStyleTag({ content: 'body *:not(:has(.avatar-canvas)):not(.avatar-canvas){visibility:hidden!important}' });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name);
  await page.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
