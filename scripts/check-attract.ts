// Headless check of attract mode against a running server (built client):
//   npx tsx scripts/check-attract.ts [http://127.0.0.1:3000]
// A stub camera (a blank frame) plus injected face boxes simulate a visitor walking up: nobody -> the waiting
// idle; a face that grows and stays -> a greeting clip plays (attract "greeting", the greeted track in the overlay),
// the mic opens in the kiosk (?camera=1&attract=1); a passer-by sweeping across is not greeted; without ?attract=1
// nothing happens. Short timings via ?attractwait=3. Nothing is requested from another origin.
import { chromium, type Page } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3000';
const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  // the kiosk shell's flags: autoplay without a gesture (docs/architecture/client.md, Attract mode)
  args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--enable-unsafe-swiftshader'],
});

async function open(query: string) {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  const offsite: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== new URL(base).origin && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) offsite.push(r.url());
  });
  await page.context().grantPermissions(['camera', 'microphone'], { origin: base });
  await page.addInitScript(() => {
    const w = window as unknown as { __micAsked: number };
    w.__micAsked = 0;
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      // a blank grey frame (no real face), so only the injected boxes count
      if (c?.video) {
        const cv = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
        const ctx = cv.getContext('2d')!;
        setInterval(() => {
          ctx.fillStyle = '#777';
          ctx.fillRect(0, 0, 320, 240);
        }, 100);
        return cv.captureStream(10);
      }
      w.__micAsked++;
      return new AudioContext().createMediaStreamDestination().stream;
    };
  });
  await page.goto(`${base}/?debug=1&clay=1${query}`);
  return { page, offsite, errors };
}

const debugLine = async (page: Page) => ((await page.textContent('#debug')) ?? '').split('\n').find((l) => l.startsWith('attract')) ?? '';

/** Feeds face boxes every 80 ms from a script of (t seconds) => boxes. */
async function feed(page: Page, kind: 'approach' | 'pass' | 'none') {
  await page.evaluate((kind) => {
    const cam = (window as unknown as { __owynCamera: { onFaces(f: unknown[], ms: number): void } }).__owynCamera;
    const w = window as unknown as { __feed?: number };
    clearInterval(w.__feed);
    const t0 = performance.now();
    w.__feed = window.setInterval(() => {
      const t = (performance.now() - t0) / 1000;
      // the detector replaces its results every frame; the camera's own (clay) detections are overridden here
      const faces =
        kind === 'approach' ? [{ x: 0.42, y: 0.3, w: Math.min(0.2, 0.08 + t * 0.05), h: 0.22, score: 0.9, yaw: 0.05 }]
        : kind === 'pass' ? (t < 2 ? [{ x: 0.05 + t * 0.4, y: 0.3, w: 0.14, h: 0.17, score: 0.9, yaw: 0.1 }] : [])
        : [];
      cam.onFaces(faces, 3);
    }, 80);
  }, kind);
}

try {
  {
    const { page, offsite, errors } = await open('&camera=1&attract=1&attractwait=3&fillers=0');
    // kiosk: autoplay allowed, so no tap needed
    await page.waitForFunction(() => (window as unknown as { __owyn: { started: boolean } }).__owyn.started, null, { timeout: 15_000 }).catch(() => fail('kiosk did not start without a tap'));
    await page.waitForFunction(() => /camera on/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 20_000 });
    await feed(page, 'none');
    await page.waitForTimeout(800);
    const idleLine = await debugLine(page);
    console.log(idleLine);
    if (!/attract idle.*waiting idle/.test(idleLine)) fail('nobody there: not idle/waiting: ' + idleLine);
    await feed(page, 'pass');
    await page.waitForTimeout(2600);
    const passLine = await debugLine(page);
    if (/greeted #/.test(passLine)) fail('greeted a passer-by: ' + passLine);
    console.log('passer-by not greeted: ok');
    await page.waitForTimeout(500);
    await feed(page, 'approach');
    await page.waitForFunction(() => /greeted #\d+ "(greet-[^"]+)"/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 8000 }).catch(async () => fail('no greeting on approach: ' + (await debugLine(page))));
    const greetLine = await debugLine(page);
    console.log(greetLine);
    if (/\(no clip\)/.test(greetLine)) fail('greeting had no clip');
    const playing = await page.evaluate(() => (window as unknown as { __owynPlayer?: { fillerPlaying: boolean } }).__owynPlayer?.fillerPlaying ?? null);
    if (playing === false) fail('greeting clip not playing');
    await page.waitForFunction(() => /attract greeting (waiting|nudging|last-wait)/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 6000 }).catch(async () => fail('hand-off not waiting: ' + (await debugLine(page))));
    const mic = await page.evaluate(() => (window as unknown as { __micAsked: number }).__micAsked);
    if (!mic) fail('kiosk did not open the mic');
    await page.waitForFunction(() => /"nudge-/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 8000 }).catch(async () => fail('no nudge: ' + (await debugLine(page))));
    console.log(await debugLine(page));
    await page.waitForFunction(() => /attract cooldown/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 12_000 }).catch(async () => fail('hand-off never ended: ' + (await debugLine(page))));
    console.log('kiosk approach -> greeting -> mic -> nudge -> cooldown: ok');
    if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
    if (errors.length) fail('page errors: ' + errors.join('; '));
    await page.close();
  }
  {
    const { page } = await open('&camera=1');
    await page.click('#start-btn');
    await page.waitForFunction(() => /camera on/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 20_000 });
    await feed(page, 'approach');
    await page.waitForTimeout(3000);
    const line = await debugLine(page);
    if (line !== 'attract off') fail('attract ran without ?attract=1: ' + line);
    console.log('no attract without the flag: ok');
    await page.close();
  }
} finally {
  await browser.close();
}
