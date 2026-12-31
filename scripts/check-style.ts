// The styles in the page (docs/architecture/style-shaders.md): clay and textured stills and clips of each room, plain and
// styled, and what a styled frame costs per tier on this machine's GPU. The pictures are for Owyn: put them on the share,
// never in git, and agents look at the clay ones only.
//   npx tsx scripts/check-style.ts <http://dev-server> <out dir> [stills] [clips] [cost] [flicker]
// STYLES=a,b picks styles (default all), ROOMS=a,b rooms, RENDERER=webgl for the old renderer in stills, clips and flicker.
// `cost`: the frame time added on both renderers, per tier, with the frame rate uncapped (styled minus plain).
// `flicker`: how much the picture changes from frame to frame under a slow orbit and a moving mouth (clay, motion held
// still otherwise), styled against plain.
import { mkdirSync, renameSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { PNG } from 'pngjs';
import { STYLE_IDS } from '../shared/styles';

const [base = 'http://127.0.0.1:5173', out = 'style-shots', ...what] = process.argv.slice(2);
const wants = (k: string) => !what.length || what.includes(k);
mkdirSync(out, { recursive: true });
const launch = (more: string[] = []) => chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--enable-unsafe-webgpu', ...more] });
const browser = await launch();

const url = (room: string, extra: string, renderer = process.env.RENDERER ?? 'webgpu') => `${base}/?debug=1&renderer=${renderer}&styles=1&camera=0&windviz=0&camdebug=0&expressions=0&mic=off&styleguard=0&nosw=1&scene=${room}&${extra}`;
const skins = { clay: '&clay=skin', textured: '' };
const styles = process.env.STYLES?.split(',') ?? STYLE_IDS;
/** name -> what is in the address */
const looks: Record<string, string> = { plain: 'style=off', ...Object.fromEntries(styles.map((id) => [id, `style=${id}`])) };
const rooms = (process.env.ROOMS ?? 'rembrandt,royal').split(',');

async function ready(page: Page, styled: boolean) {
  // tsx names the functions handed to the page with a helper the page lacks
  await page.evaluate('window.__name = (f) => f');
  await page.waitForFunction(() => (window as unknown as { __owynStyles?: unknown }).__owynStyles, null, { timeout: 90_000 });
  if (styled) await page.waitForFunction(() => (window as unknown as { __owynStyles: { state(): { k: number } } }).__owynStyles.state().k === 1, null, { timeout: 90_000 });
  // the room and its light
  await page.waitForTimeout(6000);
  await page.addStyleTag({ content: 'body > canvas, .intro, .debug, .camera-debug-link, .settings-link, .toast { display: none !important; }' });
}

if (wants('stills'))
  for (const [skin, s] of Object.entries(skins))
    for (const room of rooms)
      for (const [look, q] of Object.entries(looks)) {
        const page = await browser.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1.5 });
        page.on('pageerror', (e) => console.log(String(e).slice(0, 300)));
        page.on('console', (m) => m.type() === 'error' && console.log(m.text().slice(0, 600)));
        await page.goto(url(room, `${q}${s}&tier=high`));
        await ready(page, look !== 'plain');
        await page.screenshot({ path: `${out}/${skin}-${room}-${look}.png` });
        await page.close();
      }

// the reduced versions, as a phone would see them (clay)
if (wants('stills'))
  for (const [tier, id] of ['low', 'mid'].flatMap((t) => styles.map((id) => [t, id] as const))) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5 });
    await page.goto(url('rembrandt', `style=${id}&clay=skin&tier=${tier}`));
    await ready(page, true);
    await page.screenshot({ path: `${out}/clay-rembrandt-${id}-phone-${tier}.png` });
    await page.close();
  }

if (wants('clips'))
  for (const style of styles)
    for (const [skin, s] of Object.entries(skins))
      for (const room of rooms.slice(0, 2)) {
        const context = await browser.newContext({ viewport: { width: 600, height: 750 }, recordVideo: { dir: out, size: { width: 600, height: 750 } } });
        const page = await context.newPage();
        await page.goto(url(room, `style=off${s}&tier=high`));
        await ready(page, false);
        // plain, then styled as he moves his mouth, then plain again
        const set = (k: string, v: unknown) => page.evaluate(([key, value]) => (window as unknown as { __owynSettings: { set(k: string, v: unknown): void } }).__owynSettings.set(key as string, value), [k, v]);
        const talk = (ms: number) => page.evaluate(async (time) => {
          const pose = (window as unknown as { __owynPose(w: Record<string, number> | null): void }).__owynPose;
          const t0 = performance.now();
          while (performance.now() - t0 < time) {
            const t = (performance.now() - t0) / 1000;
            pose({ jawOpen: 0.25 + 0.2 * Math.sin(t * 11), mouthFunnel: Math.max(0, Math.sin(t * 5)) * 0.5, mouthSmileLeft: 0.2, mouthSmileRight: 0.2 });
            await new Promise((r) => requestAnimationFrame(r));
          }
          pose(null);
        }, ms);
        await talk(2000);
        await set('style', style);
        await page.waitForTimeout(3000);
        await talk(3000);
        await set('style', 'off');
        await page.waitForTimeout(1500);
        const video = page.video()!;
        await context.close();
        renameSync(await video.path(), `${out}/${skin}-${room}-${style}.webm`);
      }

if (wants('cost')) {
  const sizes = [['phone 390x844 @1.5', { width: 390, height: 844 }, 1.5], ['desktop 1440x900 @2', { width: 1440, height: 900 }, 2]] as const;
  console.log(`| picture | renderer | tier | plain ms | ${styles.join(' | ')} |\n|---|---|---|---|${styles.map(() => '---|').join('')}`);
  const fast = await launch(['--disable-frame-rate-limit', '--disable-gpu-vsync']);
  for (const [name, viewport, scale] of sizes)
    for (const renderer of ['webgl', 'webgpu'])
      for (const tier of ['low', 'mid', 'high']) {
        const page = await fast.newPage({ viewport, deviceScaleFactor: scale });
        await page.goto(url('rembrandt', `style=off&clay=skin&tier=${tier}&motion=full`, renderer));
        await ready(page, false);
        const frameMs = () => page.evaluate(async () => {
          const gaps: number[] = [];
          let last = performance.now();
          const end = last + 2000;
          while (last < end) {
            const now = await new Promise<number>((r) => requestAnimationFrame(() => r(performance.now())));
            gaps.push(now - last);
            last = now;
          }
          gaps.sort((x, y) => x - y);
          // the middle of them: a stray long frame says nothing about the style
          const mid = gaps.slice(gaps.length >> 3, gaps.length - (gaps.length >> 3));
          return mid.reduce((x, y) => x + y, 0) / mid.length;
        });
        const show = async (id: string) => {
          await page.evaluate((v) => (window as unknown as { __owynSettings: { set(k: string, v: unknown): void } }).__owynSettings.set('style', v), id);
          await page.waitForFunction((v) => {
            const s = (window as unknown as { __owynStyles: { state(): { shown: string | null; k: number } } }).__owynStyles.state();
            return v === 'off' ? !s.shown : s.shown === v && s.k === 1;
          }, id, { timeout: 60_000 });
          await page.waitForTimeout(500);
        };
        const plain = await frameMs(), added: string[] = [];
        for (const id of styles) {
          await show(id);
          added.push(((await frameMs()) - plain).toFixed(1));
        }
        console.log(`| ${name} | ${renderer} | ${tier} | ${plain.toFixed(1)} | ${added.join(' | ')} |`);
        await page.close();
      }
  await fast.close();
}
if (wants('flicker'))
  for (const room of rooms.slice(0, 2)) {
    const change: Record<string, number> = {};
    for (const [look, q] of Object.entries(looks)) {
      const page = await browser.newPage({ viewport: { width: 500, height: 600 }, deviceScaleFactor: 1.5 });
      await page.goto(url(room, `${q}&clay=skin&tier=high&motion=reduce`));
      await ready(page, look !== 'plain');
      let last: Buffer | null = null, sum = 0, n = 0;
      for (let i = 0; i < 16; i++) {
        await page.evaluate((k) => (window as unknown as { __owynPose(w: object, v: object): void }).__owynPose({ jawOpen: 0.15 + 0.01 * (k % 8) }, { yaw: k * 0.2 }), i);
        await page.waitForTimeout(150);
        const now = PNG.sync.read(await page.screenshot()).data;
        if (last) {
          for (let p = 0; p < now.length; p += 4) sum += Math.abs(now[p]! - last[p]!) + Math.abs(now[p + 1]! - last[p + 1]!) + Math.abs(now[p + 2]! - last[p + 2]!);
          n += (now.length / 4) * 3;
        }
        last = now;
      }
      change[look] = sum / n;
      await page.close();
    }
    console.log(`${room} frame-to-frame change (levels): ${Object.entries(change).map(([k, v]) => `${k} ${v.toFixed(2)} (x${(v / change.plain!).toFixed(2)})`).join(', ')}`);
  }
await browser.close();
