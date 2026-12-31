// Clay pictures and a clay video of the hands for the review page: skin as plain clay, so nothing of the photo texture is
// shown. Needs a dev server with public/models/.
//   npx tsx tools/body/gestures.ts <http://dev-server> <out dir> [name prefix ...]     (`video`: the video only)
import { mkdirSync, renameSync } from 'node:fs';
import { chromium } from 'playwright-core';
import type { Viseme } from '../../shared/protocol.ts';
import { sentences, syllables, type Gesture } from '../../src/gesture.ts';

type Shot = { force?: { gesture: Gesture; count?: number }; outfit?: string; yaw?: number; zoom?: number; size?: [number, number]; query?: string };
const SHOTS: Record<string, Shot> = {
  rest: {},
  'rest-side': { yaw: 45 },
  ...Object.fromEntries((['offer', 'open', 'beat', 'chop', 'precise', 'weigh', 'self', 'you', 'shrug', 'wave'] as const).map((g) => [`g-${g}`, { force: { gesture: g } }])),
  ...Object.fromEntries([1, 2, 3].map((n) => [`g-count-${n}`, { force: { gesture: 'count' as const, count: n } }])),
  ...Object.fromEntries(['casual', 'suit', 'flight', 'bridge', 'doublet', 'royal', 'clown'].flatMap((o) => [
    [`outfit-${o}-open`, { outfit: o, force: { gesture: 'open' as const } }],
    [`outfit-${o}-side`, { outfit: o, force: { gesture: 'offer' as const }, yaw: 60 }],
    [`outfit-${o}-rest`, { outfit: o }],
  ])),
  'hand-offer': { force: { gesture: 'offer' }, zoom: 0.4 },
  'hand-count': { force: { gesture: 'count', count: 2 }, zoom: 0.4 },
  phone: { force: { gesture: 'open' }, size: [390, 844] },
  desktop: { force: { gesture: 'offer' }, size: [1280, 800] },
  'clip-subtle': { query: 'framing=waist&clip=idle-subtle' },
  'clip-talking': { query: 'framing=waist&clip=idle-talking' },
  'clip-talking-open': { query: 'framing=waist&clip=idle-talking', force: { gesture: 'open' } },
  'bust-unchanged': { query: 'framing=bust' },
};

const [base = 'http://127.0.0.1:11500', out = 'tmp/gestures', ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
let bad = 0;
for (const [name, s] of Object.entries(SHOTS)) {
  if (only.length && !only.some((o) => name.startsWith(o))) continue;
  const [width, height] = s.size ?? [900, 1100];
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: s.size ? 2 : 1 });
  page.on('console', (m) => {
    if ((m.type() === 'error' && !/Failed to load resource|WebSocket/.test(m.text())) || /no body|does not fit/.test(m.text())) console.log(name, m.text().slice(0, 500), bad++);
  });
  page.on('pageerror', (e) => console.log(name, String(e).slice(0, 300), bad++));
  await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&style=off&clay=skin${s.size ? '' : '&tier=high'}&${s.query ?? 'framing=waist'}&outfit=${s.outfit ?? 'tshirt'}`);
  await page.waitForFunction(() => /body on/.test(document.querySelector('.debug')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => console.log(name, 'no body', bad++));
  await page.waitForTimeout(1500);
  await page.evaluate(({ force, yaw, zoom }) => {
    const w = window as unknown as { __owynPose(k: object, v: object): void; __owynGestures: { force: unknown } };
    if (yaw || zoom) w.__owynPose({}, { yaw, zoom });
    w.__owynGestures.force = force ?? null;
  }, { force: s.force, yaw: s.yaw, zoom: s.zoom });
  await page.addStyleTag({ content: 'body *:not(:has(.avatar-canvas)):not(.avatar-canvas){visibility:hidden!important}' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name);
  await page.close();
}
// half a minute of talk: the hands are fed a made-up viseme track of these words, as the reply's track would
const TALK = "Hello there, nice of you to stop by. I make music, mostly at night. There are guitars, synths, and an old drum machine. " +
  "What do you listen to? Honestly, I don't know where the songs come from. I love it, but it takes forever. The mix is really important. " +
  "I built most of the studio myself. You should hear it some time.";
function speech(text: string): Viseme[] {
  const track: Viseme[] = [];
  let t = 1.2, k = 0;
  for (const sentence of sentences(text))
    for (const clause of sentence.text.split(/(?<=,)/)) {
      for (let i = 0, n = syllables(clause); i < n; i++, t += 0.19) {
        track.push({ t, viseme: 'viseme_DD', weight: 1, phoneme: `D${k % 2}` });
        track.push({ t: t + 0.07, viseme: 'viseme_aa', weight: 1, phoneme: `AA${k++ % 2}`, stress: i % 3 === 0 ? 1 : 0 });
      }
      track.push({ t, viseme: 'viseme_sil', weight: 1 });
      t += /,\s*$/.test(clause) ? 0.25 : 0.7;
    }
  return track;
}
for (const [name, query] of [
  ['talk-tshirt', 'framing=waist&outfit=tshirt'], ['talk-casual', 'framing=waist&outfit=casual'], ['talk-suit', 'framing=waist&outfit=suit'],
  // head to foot: the weight shifting, the feet on the room's floor
  ['full-tshirt', 'framing=full&outfit=tshirt'], ['full-casual', 'framing=full&scene=musicstudio'], ['full-suit', 'framing=full&scene=study'], ['full-royal', 'framing=full&scene=royal'], ['full-clown', 'framing=full&scene=circus'],
] as const) {
  if (only.length && !only.some((o) => name.startsWith(o) || o === 'video')) continue;
  const context = await browser.newContext({ viewport: { width: 720, height: 880 }, recordVideo: { dir: out, size: { width: 720, height: 880 } } });
  const page = await context.newPage();
  await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&style=off&clay=skin&${query}`);
  await page.waitForFunction(() => /body on/.test(document.querySelector('.debug')?.textContent ?? ''), null, { timeout: 60000 });
  await page.addStyleTag({ content: 'body *:not(:has(.avatar-canvas)):not(.avatar-canvas){visibility:hidden!important}' });
  await page.waitForTimeout(2000);
  const track = speech(TALK), end = track.at(-1)!.t + 3;
  await page.evaluate(({ track, text, end }) => {
    type Input = { state: string; speech: { track: unknown[]; t: number } | null; reduced?: boolean };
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
  renameSync(await video.path(), `${out}/${name}.webm`);
  console.log(name);
}
await browser.close();
process.exit(bad ? 1 : 0);
