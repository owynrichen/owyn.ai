// Headless check of the debug wind visual (src/windviz.ts) against a running server (built client):
//   npx tsx scripts/check-wind.ts [http://127.0.0.1:3000] [--shot <prefix>]
// 1. Plain page: no wind visual or HUD. 2. ?debug=1&wind=fan&clay=1: the fan and streamlines are in the scene, the
// HUD reads the fan preset, and the blades and lines move between frames. 3. Moving a slider while Wind is Off
// switches it to Custom. Screenshots are clay only (privacy).
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:3000';
const shot = args.includes('--shot') ? args[args.indexOf('--shot') + 1] : null;
const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};
const ok = (msg: string) => console.log('ok:', msg);
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-gl=angle', '--enable-unsafe-swiftshader'],
});
type Probe = { visible: boolean; spin: number; gust: number; sample: number[]; blade: number[] };
const probe = (page: import('playwright-core').Page) => page.evaluate(() => (window as unknown as { __owynWind?: { probe(): Probe } }).__owynWind?.probe() ?? null);

{
  const page = await browser.newPage();
  await page.goto(`${base}/?clay=1&wind=fan`);
  await page.waitForTimeout(3000);
  if (await probe(page)) fail('wind visual created without debug/windviz');
  else ok('no wind visual by default');
  await page.close();
}
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?debug=1&wind=fan&clay=1`);
  await page.waitForFunction(() => !!(window as unknown as { __owynWind?: unknown }).__owynWind, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const a = await probe(page);
  await page.waitForTimeout(600);
  const b = await probe(page);
  if (!a?.visible) fail('wind visual not visible with ?debug=1');
  else ok('fan + streamlines in the scene');
  if (a && b && b.spin > a.spin && JSON.stringify(a.blade) !== JSON.stringify(b.blade)) ok(`fan spins (${a.spin.toFixed(2)} -> ${b.spin.toFixed(2)} rad)`);
  else fail('fan did not spin');
  if (a && b && JSON.stringify(a.sample) !== JSON.stringify(b.sample)) ok('streamlines move');
  else fail('streamlines did not move');
  const hud = await page.textContent('.windviz-hud');
  if (hud?.includes('wind 0.70') && hud.includes('from 0°')) ok(`HUD: ${hud}`);
  else fail(`HUD text: ${hud}`);
  const inScene = await page.evaluate(() => (window as unknown as { __owynWind: { object: { parent: unknown } } }).__owynWind.object.parent !== null);
  if (!inScene) fail('lines not in the scene');
  if (shot) {
    await page.screenshot({ path: `${shot}-wind.png` });
    await page.evaluate(() => (window as unknown as { __owynSettings: { set(k: string, v: unknown): void } }).__owynSettings.set('winddir', 90));
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${shot}-wind90.png` });
  }
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}
{
  const page = await browser.newPage();
  await page.goto(`${base}/?debug=1&clay=1`);
  await page.waitForFunction(() => !!(window as unknown as { __owynSettings?: unknown }).__owynSettings, null, { timeout: 30000 }).catch(() => null);
  const r = await page.evaluate(() => {
    const s = (window as unknown as { __owynSettings?: { set(k: string, v: unknown): void; str(k: string): string | null } }).__owynSettings;
    if (!s) return 'no __owynSettings';
    s.set('windstrength', 0.9);
    return s.str('wind');
  });
  if (r === 'custom') ok('a slider moved while Off switches Wind to Custom');
  else fail(`wind after slider: ${r}`);
  await page.close();
}
await browser.close();
