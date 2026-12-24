// Headless check of the Settings menu (src/settings) against a running page (no server calls needed):
//   npx tsx scripts/check-settings.ts [http://127.0.0.1:4900] [--shot out.png]
// Checks: the menu renders inside the hidden panel with only public settings, Advanced reveals the rest, a change
// persists across a reload, an existing URL param still overrides the saved value, and ?debug=1 shows everything and
// the overlay's "settings" button. Always ?clay=1 (privacy).
import { chromium } from 'playwright-core';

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
