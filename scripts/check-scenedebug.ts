// Headless check of the scene debug editor (src/scenedebug/) against a running server (built client):
//   npx tsx scripts/check-scenedebug.ts [http://127.0.0.1:3000] [--shot <prefix>]
// 1. A plain visit applies the default scene (its HDRI) without the editor; ?preset=plain fetches no HDRI.
// 2. ?scenedebug=1&clay=1: the panel appears, lists the rig's lights, and loading the "gallery" preset adds its spot
//    light and a backdrop, disables the key, and loads the gallery HDRI; reset restores the rig.
// 3. ?scene=dramatic applies a preset without the panel (the kiosk path); ?preset=<inline JSON> applies its lights at
//    the given head-relative positions; ?preset=/scenes/<path> is fetched same-origin.
// Screenshots are clay only (privacy).
import { chromium, type Page } from 'playwright-core';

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

type State = { lights: { id: string; type: string; enabled: boolean; position: number[] }[]; env: { source: string; hdri?: string }; backdrops: number; panel: boolean; world: Record<string, number[]> };

async function open(query: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  const chunks: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/panel|\/scenes\//.test(r.url())) chunks.push(r.url());
  });
  await page.goto(`${base}/?clay=1&${query}`);
  return { page, errors, chunks };
}

async function state(page: Page): Promise<State> {
  return page.evaluate(() => {
    const sd = (window as unknown as { __owynScene: { runtime: { snapshot(): { lights: State['lights']; env: State['env']; scene: { backdrops: unknown[] } }; lights: Map<string, { light: { getWorldPosition(v: unknown): { toArray(): number[] }; position: { clone(): unknown } } }> } } }).__owynScene;
    const s = sd.runtime.snapshot();
    const world: Record<string, number[]> = {};
    for (const [id, e] of sd.runtime.lights) world[id] = (e.light.position as unknown as { toArray(): number[] }).toArray();
    return { lights: s.lights, env: s.env, backdrops: s.scene.backdrops.length, panel: !!document.querySelector('.scenedebug-panel:not([hidden])'), world };
  }) as Promise<State>;
}

const waitScene = (page: Page) => page.waitForFunction(() => !!(window as unknown as { __owynScene?: unknown }).__owynScene, null, { timeout: 60000 });

// 1. a plain visit: the default scene, no editor; ?preset=plain: no HDRI
for (const [query, hdri] of [['', 'music_hall_01'], ['preset=plain', undefined]] as const) {
  const { page, chunks, errors } = await open(query);
  await waitScene(page);
  const s = await state(page);
  if (s.env.hdri !== hdri) fail(`?${query}: hdri ${s.env.hdri}, expected ${hdri}`);
  else if (chunks.some((u) => /panel/.test(u)) || (!hdri && chunks.some((u) => /\.hdr/.test(u)))) fail(`?${query} fetched ${chunks.join(', ')}`);
  else ok(`?${query}: ${hdri ?? 'plain studio'}, no editor`);
  if (await page.$('.scenedebug-panel')) fail('panel without a flag');
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}

// 2. editor panel + presets
{
  const { page, errors } = await open('scenedebug=1');
  await waitScene(page);
  let s = await state(page);
  if (!s.panel) fail('panel not shown');
  const ids = s.lights.map((l) => l.id).join(',');
  if (ids !== 'key,fill,rim,rim2') fail(`rig lights ${ids}`);
  else ok(`panel up, lights ${ids}`);
  const items = await page.$$eval('.scenedebug-panel .sd-item', (els) => els.length);
  if (items !== 5) fail(`list items ${items} (4 lights + environment)`);
  if (shot) await page.screenshot({ path: `${shot}-default.png` });

  await page.selectOption('.scenedebug-panel select', 'gallery');
  await page.click('.scenedebug-panel button:text("Load")');
  await page.waitForFunction(() => document.querySelector('.scenedebug-panel .sd-status')?.textContent?.includes('applied'), null, { timeout: 30000 });
  s = await state(page);
  const spot = s.lights.find((l) => l.id === 'spot');
  if (!spot || spot.type !== 'spot') fail('gallery: no spot light');
  else if (s.lights.find((l) => l.id === 'key')?.enabled) fail('gallery: key still on');
  else if (s.env.hdri !== 'museum_of_ethnography') fail(`gallery: env ${JSON.stringify(s.env)}`);
  else if (s.backdrops !== 1) fail('gallery: no backdrop');
  else ok(`gallery applied: ${s.lights.length} lights, spot at ${spot.position.join(',')}, hdri ${s.env.hdri}`);
  if (shot) await page.screenshot({ path: `${shot}-gallery.png` });

  await page.click('.scenedebug-panel button:text("Reset to default")');
  await page.waitForTimeout(500);
  s = await state(page);
  if (s.lights.some((l) => l.id === 'spot') || s.env.hdri !== 'music_hall_01' || s.backdrops || !s.lights.find((l) => l.id === 'key')?.enabled) fail('reset did not restore the rig');
  else ok('reset restores the default scene');

  // export -> import round trip through the paste box
  await page.click('.scenedebug-panel button:text("Copy JSON")');
  const json = await page.$eval('.scenedebug-panel textarea', (t) => (t as HTMLTextAreaElement).value);
  if (!json.includes('"owyn-scene"')) fail('export JSON missing');
  await page.fill('.scenedebug-panel textarea', '{"format":"nope"}');
  await page.click('.scenedebug-panel button:text("Import")');
  const err = await page.$eval('.scenedebug-panel .sd-status', (e) => e.textContent ?? '');
  if (!/invalid preset/.test(err)) fail(`bad import not reported: ${err}`);
  else ok('invalid import rejected in the panel');
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}

// 3. URL presets without the panel
{
  const { page, errors } = await open('scene=dramatic');
  await waitScene(page);
  const s = await state(page);
  if (s.panel) fail('?scene= showed the panel');
  if (s.lights.find((l) => l.id === 'fill')?.enabled) fail('dramatic: fill still on');
  else ok('?scene=dramatic applied without the panel');
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}
{
  const preset = { format: 'owyn-scene', version: 1, name: 'url', lights: [{ id: 'key', type: 'directional', intensity: 2, position: [0, 2, 0] }, { id: 'p1', type: 'point', intensity: 4, position: [0.3, 0.1, 0.5] }] };
  const { page, errors } = await open(`preset=${encodeURIComponent(JSON.stringify(preset))}`);
  await waitScene(page);
  const s = await state(page);
  const on = s.lights.filter((l) => l.enabled).map((l) => l.id);
  const p1 = s.lights.find((l) => l.id === 'p1');
  const keyW = s.world.key!;
  const p1W = s.world.p1!;
  if (on.join(',') !== 'key,p1') fail(`inline preset lights on: ${on.join(',')}`);
  else if (!p1 || p1.position.join(',') !== '0.3,0.1,0.5') fail(`p1 position ${p1?.position}`);
  else if (Math.abs(p1W[0]! - keyW[0]! - 0.3) > 1e-6 || Math.abs(keyW[1]! - p1W[1]! - 1.9) > 1e-6) fail(`world positions key ${keyW} p1 ${p1W}`);
  else ok(`?preset=<json>: ${on.length} lights on, p1 at head+${p1.position.join(',')} (world ${p1W.map((v) => v.toFixed(3)).join(',')})`);
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}
{
  const { page, errors } = await open('preset=/scenes/test-window.json');
  await page.route((u) => u.pathname === '/scenes/test-window.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ format: 'owyn-scene', version: 1, name: 'f', lights: [{ id: 'rect1', type: 'rect', intensity: 5, position: [-0.6, 0.2, 0.5] }] }) }));
  await page.reload();
  await waitScene(page);
  const s = await state(page);
  if (!s.lights.find((l) => l.id === 'rect1' && l.type === 'rect')) fail('?preset=/scenes/… rect light missing');
  else ok('?preset=/scenes/<file> fetched and applied (rect area light)');
  if (shot) await page.screenshot({ path: `${shot}-rect.png` });
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}

await browser.close();
