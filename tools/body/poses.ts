// Clay stills (head and shoulders, waist, head to foot) and a short clay video of each scene's pose, for the review page:
// the skin is plain clay, so nothing of the photo texture is shown. Needs a dev server with public/models/. One at a time.
//   npx tsx tools/body/poses.ts <http://dev-server> <out dir> <scene ...>
import { mkdirSync, renameSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { syllables } from '../../src/gesture.ts';
import type { Viseme } from '../../shared/protocol.ts';

const [base = 'http://127.0.0.1:14700', out = 'tmp/poses', ...scenes] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
let bad = 0;
const url = (scene: string, framing: string) => `${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&clay=skin&tier=high&framing=${framing}&${process.env.QUERY ?? ''}&${scene === 'default' ? 'preset=default' : `scene=${scene}`}`;
async function ready(page: Page, name: string) {
  page.on('pageerror', (e) => console.log(name, String(e).slice(0, 300), bad++));
  await page.waitForFunction(() => /body on/.test(document.querySelector('.debug')?.textContent ?? ''), null, { timeout: 120000 }).catch(() => console.log(name, 'no body', bad++));
  await page.addStyleTag({ content: 'body *:not(:has(.avatar-canvas)):not(.avatar-canvas){visibility:hidden!important}' });
  await page.waitForTimeout(4000);
}
const TALK = "Hello there, nice of you to stop by. There are three things I love: music, flying, and a good story. What about you? Honestly, I don't know where the time goes.";
function speech(): Viseme[] {
  const track: Viseme[] = [];
  let t = 1, k = 0;
  for (const clause of TALK.split(/(?<=[,.?:])/)) {
    for (let i = 0, n = syllables(clause); i < n; i++, t += 0.19) {
      track.push({ t, viseme: 'viseme_DD', weight: 1, phoneme: `D${k % 2}` });
      track.push({ t: t + 0.07, viseme: 'viseme_aa', weight: 1, phoneme: `AA${k++ % 2}`, stress: i % 3 === 0 ? 1 : 0 });
    }
    track.push({ t, viseme: 'viseme_sil', weight: 1 });
    t += /,\s*$/.test(clause) ? 0.25 : 0.6;
  }
  return track;
}

for (const scene of scenes) {
  for (const framing of (process.env.FRAMINGS ?? 'bust,waist,full').split(',')) {
    const page = await browser.newPage({ viewport: process.env.FRAMINGS === 'life' ? { width: 540, height: 960 } : { width: 700, height: 1000 } });
    await page.goto(url(scene, framing));
    await ready(page, scene);
    if (process.env.YAW) {
      await page.evaluate((yaw) => (window as unknown as { __owynPose(k: null, v: object): void }).__owynPose(null, { yaw }), Number(process.env.YAW));
      await page.waitForTimeout(1500);
    }
    await page.screenshot({ path: `${out}/${scene}-${framing}.png` });
    await page.close();
    console.log(scene, framing);
  }
  if (process.env.NO_VIDEO) continue;
  const context = await browser.newContext({ viewport: { width: 540, height: 960 }, recordVideo: { dir: out, size: { width: 540, height: 960 } } });
  const page = await context.newPage();
  await page.goto(url(scene, 'full'));
  await ready(page, scene);
  const track = speech(), end = track.at(-1)!.t + 2;
  await page.evaluate(({ track, text, end }) => {
    type Input = { state: string; speech: { track: unknown[]; t: number } | null };
    const g = (window as unknown as { __owynGestures: { say(s: string): void; newTurn(): void; update(dt: number, i: Input): unknown } }).__owynGestures;
    const own = g.update.bind(g), from = performance.now();
    g.newTurn();
    g.say(text);
    g.update = (dt) => {
      const t = (performance.now() - from) / 1000;
      return own(dt, t < end - 2 ? { state: 'speaking', speech: { track, t } } : { state: 'idle', speech: null });
    };
  }, { track, text: TALK, end });
  await page.waitForTimeout(end * 1000);
  const video = page.video()!;
  await context.close();
  renameSync(await video.path(), `${out}/${scene}.webm`);
  console.log(scene, 'video');
}
await browser.close();
process.exit(bad ? 1 : 0);
