// Clay videos of how he stands or sits in each scene with nobody talking, then talking, for before/after reviews: the skin is
// plain clay, so nothing of the photo texture is shown. The page's random numbers are seeded, so two builds shift their
// weight at the same times. Needs a dev server with public/models/. One at a time.
//   npx tsx tools/body/idle.ts <http://dev-server> <out dir> <scene ...>
//   IDLE=16 TALK=1 FRAMING=full SUFFIX=-before QUERY=...
import { mkdirSync, renameSync } from 'node:fs';
import { chromium } from 'playwright-core';
import type { Viseme } from '../../shared/protocol.ts';
import { syllables } from '../../src/gesture.ts';

const [base = 'http://127.0.0.1:14700', out = 'tmp/idle', ...scenes] = process.argv.slice(2);
const { IDLE = '16', TALK = '1', FRAMING = 'full', SUFFIX = '', QUERY = '' } = process.env;
const TEXT = "Hello there, nice of you to stop by. There are three things I love: music, flying, and a good story. What about you?";
mkdirSync(out, { recursive: true });

function speech(): Viseme[] {
  const track: Viseme[] = [];
  let t = 0.6, k = 0;
  for (const clause of TEXT.split(/(?<=[,.?:])/)) {
    for (let i = 0, n = syllables(clause); i < n; i++, t += 0.19) {
      track.push({ t, viseme: 'viseme_DD', weight: 1, phoneme: `D${k % 2}` });
      track.push({ t: t + 0.07, viseme: 'viseme_aa', weight: 1, phoneme: `AA${k++ % 2}`, stress: i % 3 === 0 ? 1 : 0 });
    }
    track.push({ t, viseme: 'viseme_sil', weight: 1 });
    t += /,\s*$/.test(clause) ? 0.25 : 0.6;
  }
  return track;
}

const size = { width: 540, height: 960 };
const browser = await chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
let bad = 0;
for (const scene of scenes) {
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: out, size } });
  await context.addInitScript(() => {
    let s = 7;
    Math.random = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  });
  const page = await context.newPage(), opened = Date.now();
  page.on('pageerror', (e) => console.log(scene, String(e).slice(0, 300), bad++));
  await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&clay=skin&tier=high&framing=${FRAMING}&${QUERY}&${scene === 'default' ? 'preset=default' : `scene=${scene}`}`);
  await page.addStyleTag({ content: 'body *:not(:has(.avatar-canvas)):not(.avatar-canvas){visibility:hidden!important}' });
  await page.waitForFunction(() => /body on/.test(document.querySelector('.debug')?.textContent ?? ''), null, { timeout: 120_000 }).catch(() => console.log(scene, 'no body', bad++));
  await page.waitForTimeout(3000);
  const from = (Date.now() - opened) / 1000;
  await page.waitForTimeout(Number(IDLE) * 1000);
  if (TALK !== '0') {
    const track = speech(), end = track.at(-1)!.t + 1.5;
    await page.evaluate(({ track, text }) => {
      type Input = { state: string; speech: { track: unknown[]; t: number } | null };
      const g = (window as unknown as { __owynGestures: { say(s: string): void; newTurn(): void; update(dt: number, i: Input): unknown } }).__owynGestures;
      const own = g.update.bind(g), start = performance.now(), last = (track.at(-1) as { t: number }).t;
      g.newTurn();
      g.say(text);
      g.update = (dt, i) => {
        const t = (performance.now() - start) / 1000;
        return own(dt, t < last ? { ...i, state: 'speaking', speech: { track, t } } : i);
      };
    }, { track, text: TEXT });
    await page.waitForTimeout(end * 1000);
  }
  const video = page.video()!;
  await context.close();
  renameSync(await video.path(), `${out}/${scene}${SUFFIX}.webm`);
  // where the settled part begins, for cutting the loading off
  console.log(scene, from.toFixed(1));
}
await browser.close();
process.exit(bad ? 1 : 0);
