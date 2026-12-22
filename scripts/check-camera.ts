// Headless check of the camera look-at against a running server (built client):
//   npx tsx scripts/check-camera.ts [http://127.0.0.1:3000]
// 1. Without ?camera=1 the camera is off: getUserMedia is never asked for video, no indicator, nothing loaded.
// 2. With ?camera=1 a stubbed camera starts, the indicator shows next to the AI label, the detector worker runs and
//    nothing is requested from another origin. The stub camera films the page's own clay head (?clay=1), so the
//    detector has a face to find (Chrome's fake capture device hangs on macOS without a TCC grant).
import { chromium, type Page } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3000';
const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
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
  await page.addInitScript(() => {
    const w = window as unknown as { __videoAsked: number };
    w.__videoAsked = 0;
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      if (c?.video) {
        w.__videoAsked++;
        const src = document.querySelector('#canvas-container canvas') as HTMLCanvasElement;
        return src.captureStream(15);
      }
      const ctx = new AudioContext();
      return ctx.createMediaStreamDestination().stream;
    };
  });
  await page.goto(`${base}/?debug=1&clay=1${query}`);
  return { page, offsite, errors };
}

const debugText = (page: Page) => page.evaluate(() => document.getElementById('debug')!.textContent ?? '');

try {
  {
    const { page, offsite, errors } = await open('');
    await page.waitForSelector('#start-btn:not([disabled])', { timeout: 10_000 });
    await page.click('#start-btn');
    await page.waitForTimeout(1500);
    if (await page.evaluate(() => (window as unknown as { __videoAsked: number }).__videoAsked)) fail('camera requested without opt-in');
    if (await page.isVisible('#ai-disclosure .cam')) fail('camera indicator shown while off');
    if (!/camera off/.test(await debugText(page))) fail('debug overlay does not say camera off');
    if (await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('/camera/')))) fail('camera files loaded while off');
    if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log('camera off by default: ok');
    await page.close();
  }
  {
    const { page, offsite, errors } = await open('&camera=1');
    await page.waitForFunction(() => /camera on/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 20_000 });
    if (!(await page.isVisible('#ai-disclosure .cam'))) fail('camera indicator not visible');
    if (!(await page.isVisible('#ai-disclosure'))) fail('AI disclosure not visible');
    await page.waitForFunction(() => /det [1-9]/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 15_000 }).catch(() => fail('detector not running'));
    await page.waitForTimeout(4000);
    const line = (await debugText(page)).split('\n').find((l) => l.startsWith('camera'));
    console.log(line);
    const faces = Number(/faces (\d+)/.exec(line ?? '')?.[1] ?? 0);
    if (!faces) console.log('note: no face found in the clay head (detector ran, but the synthetic image is not a face to it)');
    // turn it off from the panel: the indicator goes away
    await page.keyboard.press('`');
    await page.uncheck('#camera-toggle');
    if (await page.isVisible('#ai-disclosure .cam')) fail('camera indicator still visible after turning it off');
    if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log('?camera=1 with a stub camera: ok');
    await page.close();
  }
} finally {
  await browser.close();
}
