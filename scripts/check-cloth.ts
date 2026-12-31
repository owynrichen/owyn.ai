// What a frame of cloth (src/cloth.ts) costs in the page, on this machine and with the processor slowed as a phone's is. The
// step is called on its own, many times over while he stands there, and timed; the bones' upload isn't in it.
//   npx tsx scripts/check-cloth.ts <http://dev-server> [slow-down ...]
import { chromium } from 'playwright-core';

const [base = 'http://127.0.0.1:5173', ...rates] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
for (const tier of ['high', 'mid'])
  for (const wear of ['scene=royal', 'preset=default&outfit=suit', 'preset=default', 'scene=study', 'scene=bridge']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (e) => console.log(wear, String(e).slice(0, 300)));
    await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&style=off&clay=skin&framing=full&tier=${tier}&${wear}`);
    await page.waitForFunction(() => (window as unknown as { __owynCloths?: () => unknown[] }).__owynCloths?.().length, null, { timeout: 90000 });
    await page.waitForTimeout(2000);
    // (held on to: throttled, the page's frame-time guard may take its cloth off)
    await page.evaluate(() => Object.assign(window, { held: [...(window as unknown as { __owynCloths(): unknown[] }).__owynCloths()] }));
    const cdp = await page.context().newCDPSession(page);
    for (const rate of rates.length ? rates.map(Number) : [1, 4, 6]) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      const r = await page.evaluate(() => {
        type C = { points: number; x: Float32Array; step(dt: number, wind: object): void };
        const held = (window as unknown as { held: C[] }).held;
        const wind = { dir: { x: 0, y: 0, z: -1 }, strength: 0.7, gust: 0.4, t: 0 };
        const times: number[] = [];
        for (let i = 0; i < 40; i++) {
          const t0 = performance.now();
          for (let k = 0; k < 10; k++) for (const c of held) c.step(1 / 60, { ...wind, t: i / 6 + k / 60 });
          times.push((performance.now() - t0) / 10);
        }
        times.sort((a, b) => a - b);
        return { points: held.reduce((s, c) => s + c.points, 0), median: times[20]!, worst: times[37]! };
      });
      console.log(`${wear} tier=${tier} ${r.points} points, processor / ${rate}: ${r.median.toFixed(2)} ms a frame (95th ${r.worst.toFixed(2)})`);
    }
    await page.close();
  }
await browser.close();
