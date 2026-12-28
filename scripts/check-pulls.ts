// Headless check of the scene editor's Face pulls (src/scenedebug/pulls-panel.ts), always in clay:
//   npx tsx scripts/check-pulls.ts <http://dev-server> <head> [--shot <prefix>]
// Handles appear, a dragged ball and arrow tip change the key on the head and are saved, hold and heat show, Copy and
// Import round-trip, a bad paste changes nothing, a reload keeps the change, reset brings the head back.
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const [base, head] = args as [string, string];
const shot = args.includes('--shot') ? args[args.indexOf('--shot') + 1] : null;
let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(ok ? 'ok:' : 'FAIL:', msg);
  failed ||= !ok;
};
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=metal', '--enable-gpu'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
await page.addInitScript('globalThis.__name = (f) => f'); // tsx names the functions it compiles
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/models', (r) => r.abort());

const open = async () => {
  await page.goto(`${base}/?clay=skin&body=0&scenedebug=1&debug=1&expr=off&windviz=0&tier=high&head=${head}`);
  await page.waitForSelector('details[data-section="pulls"]', { state: 'attached', timeout: 60000 });
  await page.addStyleTag({ content: '.intro, .caption, .toast, .debug { display: none !important }' });
  await page.evaluate(() => ((document.querySelector('details[data-section="pulls"]') as HTMLDetailsElement).open = true));
  await page.waitForTimeout(1200);
};
/** the longest movement of a key on the head shown, and where the selected handle's ball and tip are on the page */
const look = (key: string) =>
  page.evaluate((k) => {
    const { host } = (window as any).__owynScene.runtime;
    const root = host.scene.getObjectByName('face-pulls');
    const h = root.parent;
    const a = h.geometry.morphAttributes.position[h.morphTargetDictionary[k]];
    let far = 0;
    let sum = 0;
    for (let i = 0; i < a.count; i++) {
      far = Math.max(far, Math.hypot(a.getX(i), a.getY(i), a.getZ(i)));
      sum += a.getX(i) + 2 * a.getY(i);
    }
    const r = host.renderer.domElement.getBoundingClientRect();
    const at = (o: any) => {
      const v = o.getWorldPosition(o.position.clone()).project(host.camera);
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] as [number, number];
    };
    const pulls = host.facePulls.current();
    const g = root.children[pulls.keys().indexOf(k)];
    return { far, sum, ball: at(g.children[3]), tip: at(g.children[2]), handles: root.children.length, saved: localStorage.getItem('owyn:facepulls'), w: h.morphTargetInfluences[h.morphTargetDictionary[k]] };
  }, key);
const drag = async (from: [number, number], dx: number, dy: number) => {
  await page.mouse.move(...from);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(from[0] + (dx * i) / 5, from[1] + (dy * i) / 5);
  await page.mouse.up();
  await page.waitForTimeout(400);
};
const section = page.locator('details[data-section="pulls"]');
const button = (name: string) => section.getByRole('button', { name, exact: true });
const slide = (el: ReturnType<typeof section.locator>, v: number) => el.evaluate((i, x) => {
  (i as HTMLInputElement).value = String(x);
  i.dispatchEvent(new Event('input'));
}, v);

await open();
const key = 'mouthSmileLeft';
const was = await look(key);
check(was.handles >= 20, `${was.handles} handles`);
check(was.saved === null, 'nothing saved by looking');
if (shot) await page.screenshot({ path: `${shot}-handles.png` });

await drag(was.ball, 12, -8);
const moved = await look(key);
check(!!moved.saved?.includes('"out"') && !!moved.saved.includes('"mouthSmileRight"'), `ball dragged: ${moved.saved}`);
check(Math.abs(moved.ball[0] - was.ball[0] - 12) < 5 && Math.abs(moved.ball[1] - was.ball[1] + 8) < 5, 'the ball is where it was dropped');
check(moved.sum !== was.sum, 'the key on the head changed');
await drag(moved.tip, 12, 14);
const turned = await look(key);
check(!!turned.saved?.includes('"turn"'), `tip dragged: ${turned.saved}`);

await slide(section.locator('label.sd-label', { hasText: 'hold it at' }).locator('input'), 1);
await page.waitForTimeout(300);
check((await look(key)).w === 1, 'hold shows the key');
await section.locator('select').nth(1).selectOption('key');
await page.waitForTimeout(300);
if (shot) await page.screenshot({ path: `${shot}-heat.png` });

await button('Copy face pulls').click();
const json = await section.locator('textarea').inputValue();
check(JSON.parse(json).head === head, 'Copy gives this head\'s JSON');
await section.locator('textarea').fill('{"v":1,"pulls":{"mouthSmileLeft":{"turn":999}}}');
await button('Import pulls').click();
check((await look(key)).saved === turned.saved, 'a bad paste changes nothing');

await open();
const again = await look(key);
check(Math.abs(again.sum - turned.sum) < 1e-3 * Math.abs(turned.sum), `a reload keeps the change (${turned.sum} ${again.sum} ${turned.far} ${again.far})`);
await button('reset all pulls').click();
await page.waitForTimeout(400);
const back = await look(key);
check(back.saved === null && back.sum === was.sum, 'reset brings the head back');
await section.locator('textarea').fill(json);
await button('Import pulls').click();
await page.waitForTimeout(400);
check((await look(key)).saved === turned.saved, 'Import brings the change back');
const ms = await page.evaluate(async () => {
  const p = (window as any).__owynScene.runtime.host.facePulls;
  const t = performance.now();
  for (let i = 0; i < 5; i++) {
    p.store.edit(p.name(), 'mouthSmileLeft', { up: i });
    p.refresh();
  }
  return (performance.now() - t) / 5;
});
check(ms < 150, `one change takes ${ms.toFixed(0)} ms`);
check(!errors.length, `no page errors ${errors.join('; ')}`);
await browser.close();
process.exit(failed ? 1 : 0);
