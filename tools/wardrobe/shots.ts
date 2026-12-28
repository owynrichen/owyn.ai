// Clay pictures of the wardrobe for the review page: skin as plain clay (no photo texture reaches the picture), hair, eyes
// and clothes as they are. Needs a dev server with public/models/.
//   npx tsx tools/wardrobe/shots.ts <http://dev-server> <out dir> [name ...]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

type View = { yaw?: number; zoom?: number; turn?: number; nod?: number };
type Shot = { query: string; view?: View; key?: Record<string, number>; size?: [number, number] };
const rooms = ['musicstudio', 'study', 'hangar', 'bridge', 'rembrandt', 'royal', 'circus'];
const plain = (query: string, view: View = {}): Shot => ({ query: `body=1&${query}`, view: { zoom: 2.4, ...view } });
export const SHOTS: Record<string, Shot> = {
  ...Object.fromEntries(rooms.flatMap((r) => [
    [`room-${r}`, { query: `scene=${r}`, view: { zoom: 1.9 } }],
    [`room-${r}-side`, { query: `scene=${r}`, view: { zoom: 2.4, yaw: 40 } }],
    [`room-${r}-phone`, { query: `scene=${r}&tier=mid`, view: { zoom: 1 }, size: [390, 844] as [number, number] }],
  ])),
  ...Object.fromEntries(['tshirt', 'casual', 'suit', 'suit-open', 'flight', 'bridge', 'doublet', 'royal'].map((o) => [`outfit-${o}`, plain(`outfit=${o}`)])),
  ...Object.fromEntries(['cap', 'headset', 'cap-headset', 'beanie', 'beret'].flatMap((h) => [
    [`hat-${h}`, plain(`hat=${h}&wind=fan`, { zoom: 1.6, yaw: 25 })],
    [`hat-${h}-back`, plain(`hat=${h}&wind=fan`, { zoom: 1.6, yaw: 140 })],
    [`hat-${h}-long`, plain(`hat=${h}&hairlength=8`, { zoom: 1.8, yaw: 60 })],
  ])),
  ...Object.fromEntries(['white', 'grey', 'chestnut', 'black'].map((w) => [`wig-${w}`, plain(`wig=${w}&outfit=royal`, { zoom: 2.4, yaw: w === 'white' ? 0 : 20 })])),
  'wig-white-side': plain('wig=white&outfit=royal', { zoom: 2.4, yaw: 90 }),
  'wig-white-back': plain('wig=white&outfit=royal', { zoom: 2.4, yaw: 180 }),
  'wig-white-turned': plain('wig=white&outfit=royal', { zoom: 2.2, turn: 25 }),
  'clown-front': plain('outfit=clown', { zoom: 1.9 }),
  'clown-face': plain('outfit=clown', { zoom: 0.95 }),
  'clown-three-quarter': plain('outfit=clown&wind=fan', { zoom: 1.9, yaw: 35 }),
  'clown-side': plain('outfit=clown', { zoom: 2.1, yaw: 90 }),
  'clown-back': plain('outfit=clown', { zoom: 2.1, yaw: 160 }),
  ...Object.fromEntries([50, 100].map((p) => [`paint-beard-${p}`, plain(`outfit=clown&paintbeard=${p / 100}`, { zoom: 0.95 })])),
  'wig-white-front': plain('wig=white&outfit=royal', { zoom: 2.2 }),
  'clown-talking': { ...plain('outfit=clown', { zoom: 1 }), key: { jawOpen: 0.6 } },
  'clown-smile': { ...plain('outfit=clown', { zoom: 1 }), key: { mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.25, browInnerUp: 0.7 } },
  'clown-pucker': { ...plain('outfit=clown', { zoom: 1 }), key: { mouthPucker: 1 } },
  'clown-red-wig': plain('outfit=clown&wig=clown-red', { zoom: 1.9 }),
  'clown-phone': { query: 'outfit=clown&tier=low', view: { zoom: 1 }, size: [390, 844] },
  ...Object.fromEntries([0, 35, 65, 100].map((p) => [`dirt-${p}`, plain(`scene=bridge&soot=${p / 100}&sweat=${p / 200}&greasyhair=${p / 100}&clothesgrime=${p / 100}`, { zoom: 1.5 })])),
  'dirt-default': plain('scene=bridge', { zoom: 1.5 }),
  'dirt-default-close': plain('scene=bridge', { zoom: 0.95, yaw: 20 }),
  'dirt-studio': plain('outfit=bridge', { zoom: 1.5 }),
  'dirt-phone': { query: 'scene=bridge&tier=mid', view: { zoom: 1 }, size: [390, 844] },
  // head to foot (and the other framings): each outfit front, three quarters and side, and the rooms' floors
  ...Object.fromEntries(['tshirt', 'casual', 'suit', 'suit-open', 'flight', 'bridge', 'doublet', 'royal', 'clown'].flatMap((o) =>
    ([['front', 0], ['three-quarter', 40], ['side', 90], ['back', 180]] as const).map(([v, yaw]) => [`full-${o}-${v}`, plain(`outfit=${o}&framing=full&soot=0`, { zoom: 1, yaw })]))),
  ...Object.fromEntries(rooms.flatMap((r) => [
    [`floor-${r}`, { query: `scene=${r}&framing=full`, view: { zoom: 1 } }],
    [`floor-${r}-wide`, { query: `scene=${r}&framing=full`, view: { zoom: 1 }, size: [1280, 800] as [number, number] }],
    [`floor-${r}-phone`, { query: `scene=${r}&framing=full&tier=mid`, view: { zoom: 1 }, size: [390, 844] as [number, number] }],
  ])),
  'framing-bust': plain('outfit=suit&framing=bust', { zoom: 1 }),
  'framing-waist': plain('outfit=suit&framing=waist', { zoom: 1 }),
  'framing-knees': plain('outfit=suit&framing=knees', { zoom: 1 }),
  'fix-suit': plain('outfit=suit'),
  'fix-suit-wide': plain('outfit=suit', { zoom: 4 }),
  'fix-suit-three-quarter': plain('outfit=suit', { zoom: 3.2, yaw: 40 }),
  'fix-suit-side': plain('outfit=suit', { zoom: 3.2, yaw: 90 }),
  'fix-suit-knot': plain('outfit=suit', { zoom: 2 }),
  'fix-suit-open': plain('outfit=suit-open'),
  'fix-suit-back': plain('outfit=suit', { zoom: 2.4, yaw: 150 }),
  'fix-suit-behind': plain('outfit=suit', { zoom: 2.4, yaw: 180 }),
  'fix-suit-collar': plain('outfit=suit', { zoom: 1.6 }),
  'fix-suit-collar-side': plain('outfit=suit', { zoom: 1.6, yaw: 75 }),
  'fix-bridge-close': plain('outfit=bridge&soot=0&sweat=0&greasyhair=0&clothesgrime=0', { zoom: 1.8, yaw: 30 }),
  'fix-flight': plain('outfit=flight', { zoom: 2.8, yaw: 20 }),
  'fix-suit-turned': plain('outfit=suit', { zoom: 2.4, turn: 25 }),
  'fix-bridge': plain('outfit=bridge', { zoom: 3.2 }),
  'fix-bridge-turned': plain('outfit=bridge', { zoom: 2.4, turn: 25, nod: 10 }),
  'fix-bridge-turned-other': plain('outfit=bridge', { zoom: 2.4, turn: -25 }),
  'fix-bridge-yaw': plain('outfit=bridge', { zoom: 3.2, yaw: 45 }),
  'fix-aviator-front': plain('glasses=aviator', { zoom: 1.2 }),
  'fix-aviator-side': plain('glasses=aviator', { zoom: 1.2, yaw: 90 }),
  'fix-aviator-back': plain('glasses=aviator', { zoom: 1.2, yaw: 135 }),
  'fix-aviator-other': plain('glasses=aviator', { zoom: 1.2, yaw: -100 }),
  'fix-aviator-headset': plain('glasses=aviator&hat=cap-headset', { zoom: 1.4, yaw: 75 }),
  'fix-cap-front': plain('hat=cap', { zoom: 1.1 }),
  'fix-cap-three-quarter': plain('hat=cap', { zoom: 1.2, yaw: 30 }),
  'glasses-front': plain('glasses=aviator', { zoom: 1 }),
  'glasses-side': plain('glasses=aviator', { zoom: 1.2, yaw: 80 }),
  'glasses-three-quarter': plain('glasses=aviator', { zoom: 1.2, yaw: 35 }),
  'glasses-brows-up': { ...plain('glasses=aviator', { zoom: 0.9, yaw: 20 }), key: { browInnerUp: 1, browOuterUpLeft: 1, browOuterUpRight: 1, eyeWideLeft: 1, eyeWideRight: 1 } },
  'glasses-squint-smile': { ...plain('glasses=aviator', { zoom: 0.9, yaw: 20 }), key: { mouthSmileLeft: 1, mouthSmileRight: 1, cheekSquintLeft: 1, cheekSquintRight: 1, eyeSquintLeft: 1, eyeSquintRight: 1, noseSneerLeft: 1, noseSneerRight: 1 } },
  'glasses-headset': plain('glasses=aviator&hat=cap-headset', { zoom: 1.4, yaw: 65 }),
};

if (process.argv[1]?.endsWith("shots.ts") || process.env.PROBE) {
  const [base = 'http://127.0.0.1:13000', out = 'tmp/wardrobe', ...only] = process.argv.slice(2);
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
  let bad = 0;
  for (const [name, s] of Object.entries(SHOTS)) {
    if (only.length && !only.some((o) => name.startsWith(o))) continue;
    const [width, height] = s.size ?? [900, 1100];
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: s.size ? 2 : 1 });
    page.on('console', (m) => {
      if ((m.type() === 'error' && !/Failed to load resource|WebSocket/.test(m.text())) || /wardrobe|no body/.test(m.text())) console.log(name, m.text().slice(0, 600), bad++);
    });
    page.on('pageerror', (e) => console.log(name, String(e).slice(0, 300), bad++));
    await page.goto(`${base}/?debug=1&motion=reduce&camera=0&windviz=0&camdebug=0&expressions=0&clay=skin${s.size ? '' : '&tier=high'}&${s.query}`);
    await page.waitForFunction(() => /wear \S+ \S+/.test(document.querySelector('.debug')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => console.log(name, 'not dressed', bad++));
    await page.waitForTimeout(Number(process.env.WAIT ?? 2500));
    await page.evaluate(([key, view]) => (window as unknown as { __owynPose(w: object, v: object): void }).__owynPose(key, view), [s.key ?? {}, s.view ?? {}] as const);
    await page.addStyleTag({ content: 'body *:not(:has(.avatar-canvas)):not(.avatar-canvas){visibility:hidden!important}' });
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${out}/${name}.png` });
    console.log(name);
    await page.close();
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
}
