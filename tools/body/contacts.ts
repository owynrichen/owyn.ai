// Where the props' contact points are, and where his arms' joints end up, in each scene's pose: metres on the pose's floor
// (x to his left, z to the viewer). Needs a dev server with public/models/.
//   npx tsx tools/body/contacts.ts <http://dev-server> <scene ...>
import { chromium } from 'playwright-core';

const [base = 'http://127.0.0.1:14700', ...scenes] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
for (const scene of scenes) {
  const page = await browser.newPage({ viewport: { width: 700, height: 1000 } });
  page.on('pageerror', (e) => console.log(scene, String(e).slice(0, 300)));
  await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&style=off&tier=high&framing=full&scene=${scene}`);
  await page.waitForFunction(() => /body on/.test(document.querySelector('.debug')?.textContent ?? ''), null, { timeout: 90000 }).catch(async () => console.log(await page.evaluate(() => document.querySelector('.debug')?.textContent?.slice(0, 1500))));
  await page.waitForTimeout(4000);
  const found = await page.evaluate(() => (window as unknown as { __owynContacts(): { contacts: Record<string, { at: number[]; normal: number[] }>; joints: Record<string, number[]> } }).__owynContacts());
  const r = (v: number[]) => v.map((n) => n.toFixed(3)).join(' ');
  console.log(`== ${scene}`);
  for (const [name, c] of Object.entries(found.contacts)) console.log(`  contact.${name.padEnd(10)} ${r(c.at)}   out ${r(c.normal)}`);
  for (const [name, at] of Object.entries(found.joints)) console.log(`  ${name.padEnd(18)} ${r(at)}`);
  await page.close();
}
await browser.close();
