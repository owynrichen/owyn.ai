// Headless check of the Settings menu (src/settings) against a running page (no server calls needed):
//   npx tsx scripts/check-settings.ts [http://127.0.0.1:4900] [--shot out.png]
// Checks: the menu renders inside the hidden panel with only public settings, Advanced reveals the rest, a change
// persists across a reload, an existing URL param still overrides the saved value, and ?debug=1 shows everything and
// the overlay's "settings" button. View group: shown without Advanced, Orbit on lets a drag turn the head (read
// through window.__owynView), Spin animates, and the Head model select lists the models of a fixture directory
// (GET /api/models is answered from it via server/src/models.ts; its heads are copies of the published head.glb).
// Always ?clay=1 (privacy).
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { listModels } from '../server/src/models.ts';

const args = process.argv.slice(2);
const shotAt = args.indexOf('--shot');
const shot = shotAt >= 0 ? args.splice(shotAt, 2)[1] : undefined;
const base = args[0] ?? 'http://127.0.0.1:4900';

const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  // fixture models: head + a copy named like a candidate, plus files /api/models must not list
  const fixture = mkdtempSync(join(tmpdir(), 'owyn-models-'));
  const published = new URL('../public/models/head.glb', import.meta.url);
  copyFileSync(published, join(fixture, 'head.glb'));
  copyFileSync(published, join(fixture, 'head-fixture-preview.glb'));
  writeFileSync(join(fixture, 'notes.txt'), 'x');
  writeFileSync(join(fixture, 'bad.name.glb'), 'x');
  const fixtureModels = await listModels([fixture]);
  await page.route('**/api/models', (r) => r.fulfill({ json: { models: fixtureModels } }));
  await page.route('**/models/head-fixture-preview.glb', (r) => r.fulfill({ body: readFileSync(join(fixture, 'head-fixture-preview.glb')), contentType: 'model/gltf-binary' }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = async (query: string) => {
    await page.goto(`${base}/?clay=1${query}`);
    await page.waitForSelector('#start-btn');
    await page.keyboard.press('`');
    await page.click('#settings-section > summary');
    await page.waitForSelector('#set-captions', { state: 'visible' });
  };

  await open('');
  for (const id of ['mode', 'captions', 'volume', 'motion', 'tier']) if (!(await page.$(`#set-${id}`))) fail(`public setting ${id} not shown`);
  for (const id of ['hangover', 'lipGain', 'camfov', 'debug', 'kiosk']) if (await page.$(`#set-${id}`)) fail(`advanced setting ${id} shown to a visitor`);
  if (!(await page.isVisible('#ai-disclosure'))) fail('AI disclosure hidden with the panel open');

  // View: public, live orbit / spin / head
  await page.click('details[data-group="view"] > summary');
  for (const id of ['orbit', 'spin', 'head']) if (!(await page.isVisible(`#set-${id}`))) fail(`View setting ${id} not visible without Advanced`);
  if (!(await page.isVisible('[data-action="reset-view"]'))) fail('no Reset view button');
  const view = () => page.evaluate(() => (window as unknown as { __owynView: () => { orbit: boolean; yaw: number; pitch: number; zoom: number; head: string } }).__owynView());
  await page.waitForFunction(() => (window as unknown as { __owynView: () => { head: string } }).__owynView().head !== '', null, { timeout: 30000 });
  const dragCanvas = async () => {
    await page.click('#panel-close');
    // a spot where the canvas itself is on top (the intro overlay covers it until "start"; hide it, test only)
    const at = await page.evaluate(() => {
      document.getElementById('intro')?.style.setProperty('display', 'none');
      for (let y = 0.15; y < 0.9; y += 0.05) {
        const pt = { x: innerWidth * 0.3, y: innerHeight * y };
        if (document.elementFromPoint(pt.x, pt.y)?.classList.contains('avatar-canvas')) return pt;
      }
      return null;
    });
    if (!at) return fail('no uncovered spot on the canvas to drag');
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 120, at.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.press('`');
  };
  await dragCanvas();
  if (Math.abs((await view()).yaw) > 1e-6) fail('a drag turned the head with Orbit off');
  await page.check('#set-orbit');
  if (!(await view()).orbit) fail('Orbit did not turn on live');
  await dragCanvas();
  const turned = (await view()).yaw;
  if (Math.abs(turned) < 0.2) fail(`a drag with Orbit on did not turn the head (yaw ${turned})`);
  if (!(await page.isVisible('#set-orbit'))) fail('the panel did not come back (or a drag opened/closed it)');
  // orbit keys are ignored while the settings menu has focus
  await page.focus('#set-orbit');
  await page.keyboard.press('ArrowRight');
  if (Math.abs((await view()).yaw - turned) > 1e-6) fail('an orbit key fired while the menu had focus');
  await page.click('[data-action="reset-view"]');
  await page.waitForFunction(() => Math.abs((window as unknown as { __owynView: () => { yaw: number } }).__owynView().yaw) < 0.01, null, { timeout: 5000 }).catch(() => fail('Reset view did not ease back'));
  await page.$eval('#set-spin', (el) => {
    const i = el as HTMLInputElement;
    i.value = '90';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const y0 = (await view()).yaw;
  await page.waitForTimeout(500);
  if ((await view()).yaw - y0 < 0.2) fail('Spin did not animate');
  await page.$eval('#set-spin', (el) => {
    const i = el as HTMLInputElement;
    i.value = '0';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.uncheck('#set-orbit');
  if ((await view()).orbit) fail('Orbit did not turn off live');
  const options = await page.$$eval('#set-head option', (os) => os.map((o) => (o as HTMLOptionElement).value));
  if (options.join() !== fixtureModels.map((m) => m.name).join() || options.join() !== 'head,head-fixture-preview') fail(`head select lists ${options.join()}`);
  await page.selectOption('#set-head', 'head-fixture-preview');
  await page.waitForFunction(() => (window as unknown as { __owynView: () => { head: string } }).__owynView().head.endsWith('head-fixture-preview.glb'), null, { timeout: 30000 }).catch(() => fail('head did not switch live'));
  if (await page.isVisible('.set-reload')) fail('a View change asked for a reload');
  await page.selectOption('#set-head', 'head');

  // a change persists across a reload, and the quick control follows it
  await page.check('#set-captions');
  if (!(await page.isChecked('#captions-toggle'))) fail('captions quick toggle did not follow the menu');
  await page.check('#set-advanced');
  await page.waitForSelector('#set-hangover', { state: 'attached' });
  await page.$eval('#set-hangover', (el) => {
    const i = el as HTMLInputElement;
    i.value = '850';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('details[data-group="appearance"] > summary');
  await page.selectOption('#set-tier', 'low');
  if (!(await page.isVisible('.set-reload'))) fail('no "applies on reload" bar after a reload-only change');
  if (shot) await page.screenshot({ path: shot });

  await open('');
  if (!(await page.isChecked('#set-captions'))) fail('captions not remembered');
  if (!(await page.isVisible('#caption').catch(() => false)) && !(await page.$eval('#caption', (e) => !(e as HTMLElement).hidden))) fail('captions not applied after reload');
  const out = await page.$eval('#set-hangover + output', (e) => e.textContent);
  if (out !== '850 ms') fail(`hangover not remembered: ${out}`);
  if ((await page.$eval('#set-tier', (e) => (e as HTMLSelectElement).value)) !== 'low') fail('tier not remembered');
  const stored = await page.evaluate(() => localStorage.getItem('owyn:settings'));
  console.log('stored:', stored);

  // URL beats saved
  await open('&captions=0&hangover=400');
  if (await page.isChecked('#set-captions')) fail('?captions=0 did not override the saved value');
  if ((await page.$eval('#set-hangover + output', (e) => e.textContent)) !== '400 ms') fail('?hangover= did not override');
  if (!(await page.isVisible('[data-row="captions"] [data-url]'))) fail('no "from URL" badge');

  // reset all, then ?debug=1 shows everything and the overlay button
  await page.click('[data-act="reset-all"]');
  await page.uncheck('#set-advanced');
  await page.goto(`${base}/?clay=1&debug=1`);
  await page.waitForSelector('#settings-link', { state: 'visible' });
  await page.click('#settings-link');
  await page.waitForSelector('#set-captions', { state: 'visible' });
  if (!(await page.$('#set-lipGain'))) fail('?debug=1 does not show debug settings');
  if (await page.evaluate(() => JSON.parse(localStorage.getItem('owyn:settings') ?? '{}').values?.captions)) fail('reset all left captions saved');
  if (errors.length) fail('page errors: ' + errors.join('; '));
  console.log(process.exitCode ? 'settings check FAILED' : 'settings check ok');
} finally {
  await browser.close();
}
