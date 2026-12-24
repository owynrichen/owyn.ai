// Headless check of the camera look-at against a running server (built client):
//   npx tsx scripts/check-camera.ts [http://127.0.0.1:3000]
// 1. Without ?camera=1 the camera is off: getUserMedia is never asked for video, no indicator, nothing loaded.
// 2. With ?camera=1 a stubbed camera starts, the indicator shows next to the AI label, the detector worker runs and
//    nothing is requested from another origin. The stub camera films the page's own clay head (?clay=1), so the
//    detector has a face to find (Chrome's fake capture device hangs on macOS without a TCC grant). The permission is
//    still "prompt", so ?camera=1 waits for the first-run tap before asking.
// 3. The camera debug window (?debug=1) shows the feed, a thick target box and crosshair for injected face boxes, and
//    the viewport gaze marker; without debug/camdebug it never appears.
// 5. (inside 2.) Three stub faces with synthetic mouth movement: the active speaker, debug meters, the presence hint.
// 4. The camera-lit environment updates from a synthetic coloured stub camera (red below, i.e. a red shirt): the env
//    map keeps updating, its mean colour is red, and the debug window shows the thumbnail. CAMENV_SHOT=<prefix> saves
//    clay screenshots with the env on and off for a visual check.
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
    if (!/camera: off, enable/.test((await page.textContent('#camera-debug-link')) ?? '')) fail('no "camera: off, enable" link in debug mode');
    if (await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('/camera/')))) fail('camera files loaded while off');
    if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log('camera off by default: ok');
    await page.close();
  }
  {
    const { page, offsite, errors } = await open('&camera=1');
    await page.waitForSelector('#start-btn:not([disabled])', { timeout: 10_000 });
    await page.waitForTimeout(500);
    if (await page.evaluate(() => (window as unknown as { __videoAsked: number }).__videoAsked)) fail('?camera=1 asked before a gesture while the permission is "prompt"');
    await page.click('#start-btn');
    await page.waitForFunction(() => /camera on/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 20_000 });
    if (!(await page.isVisible('#ai-disclosure .cam'))) fail('camera indicator not visible');
    if (!(await page.isVisible('#ai-disclosure'))) fail('AI disclosure not visible');
    await page.waitForFunction(() => /det [1-9]/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 15_000 }).catch(() => fail('detector not running'));
    await page.waitForTimeout(4000);
    const line = (await debugText(page)).split('\n').find((l) => l.startsWith('camera'));
    console.log(line);
    const faces = Number(/faces (\d+)/.exec(line ?? '')?.[1] ?? 0);
    if (!faces) console.log('note: no face found in the clay head (detector ran, but the synthetic image is not a face to it)');
    // debug window: inject two face boxes (the clay head may not count as a face) and check the target drawing
    if (!(await page.isVisible('#camera-debug'))) fail('camera debug window not visible with ?debug=1');
    await page.evaluate(() => {
      const cam = (window as unknown as { __owynCamera: { onFaces(f: unknown[], ms: number): void } }).__owynCamera;
      const faces = [{ x: 0.35, y: 0.25, w: 0.25, h: 0.3, score: 0.95 }, { x: 0.75, y: 0.4, w: 0.12, h: 0.15, score: 0.8 }];
      cam.onFaces(faces, 5);
      (window as unknown as { __feed: number }).__feed = window.setInterval(() => cam.onFaces(faces, 5), 50);
    });
    await page.waitForFunction(() => !!document.getElementById('camera-debug')?.dataset.target, null, { timeout: 5000 }).catch(() => fail('no target in the debug window'));
    await page.waitForTimeout(300);
    const dbg = await page.evaluate(() => {
      const el = document.getElementById('camera-debug')!;
      const c = el.querySelector('canvas')!;
      const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let yellow = 0;
      let red = 0;
      for (let i = 0; i < px.length; i += 4) {
        const [r, g, b] = [px[i]!, px[i + 1]!, px[i + 2]!];
        // the target colours: focus yellow, newcomer orange, speaker magenta, glance cyan
        if ((r > 230 && g > 120 && b < 40) || (r > 230 && g < 100 && b > 190) || (r < 80 && g > 180 && b > 230)) yellow++;
        if (px[i]! > 230 && px[i + 1]! < 80 && px[i + 2]! < 80) red++;
      }
      return { target: el.dataset.target, crosshair: el.dataset.crosshair, yellow, red, text: el.textContent ?? '', marker: document.body.dataset.gazeMarker };
    });
    await page.screenshot({ path: process.env.CAMDEBUG_SHOT ?? '/dev/null' }).catch(() => {});
    console.log('debug window:', JSON.stringify({ ...dbg, text: undefined }));
    if (dbg.yellow < 100) fail('target box not drawn thick in a highlight colour');
    if (!dbg.crosshair || dbg.red < 10) fail('gaze crosshair not drawn');
    if (!/looking at #\d+: (holding attention|active speaker|glance|newcomer)/.test(dbg.text)) fail('no "looking at" label');
    if (dbg.marker !== '1') fail('viewport gaze marker not shown');
    // calibration and URL builder
    await page.click('#camera-debug [data-cal="eyes"]');
    await page.waitForFunction(() => /calibrated/.test(document.querySelector('#camera-debug .cal')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => fail('calibration did not run'));
    await page.click('#camera-debug [data-copy]');
    const q = await page.evaluate(() => document.getElementById('camera-debug')!.dataset.query ?? '');
    if (!/^\?camera=1&camfov=/.test(q)) fail('copy URL params gave ' + q);
    await page.click('#camera-debug [data-cal="reset"]');
    await page.evaluate(() => clearInterval((window as unknown as { __feed: number }).__feed));
    // 5. multi-person: three stub faces, the middle one moving its mouth while the "VAD" hears speech (the state is
    //    forced to hearing): it becomes the active speaker, the debug window shows meters and the reason, and the
    //    server gets a presence hint of 3 people (a count only)
    // (no named arrow functions inside evaluate: tsx would wrap them in a __name helper the page doesn't have)
    await page.evaluate(() => {
      const w = window as unknown as { __sent: string[] };
      w.__sent = [];
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (this: WebSocket, d: string | ArrayBufferLike | Blob | ArrayBufferView) {
        if (typeof d === 'string' && d.includes('"presence"')) w.__sent.push(d);
        return send.call(this, d);
      };

      type Cam = { onFaces(f: unknown[], ms: number): void; addMouths(t: number, m: unknown[]): void; update: (s: string, v: unknown, speech?: boolean) => unknown };
      const cam = (window as unknown as { __owynCamera: Cam }).__owynCamera;
      const faces = [
        { x: 0.1, y: 0.3, w: 0.2, h: 0.24, score: 0.95 },
        { x: 0.4, y: 0.3, w: 0.18, h: 0.22, score: 0.95 },
        { x: 0.7, y: 0.3, w: 0.16, h: 0.2, score: 0.9 },
      ];
      const orig = cam.update.bind(cam);
      cam.update = (_s, v) => orig('hearing', v, true);
      let i = 0;
      (window as unknown as { __feed: number }).__feed = window.setInterval(() => {
        cam.onFaces(faces, 5);
        const t = performance.now() / 1000;
        cam.addMouths(t, faces.map((f, k) => ({ cx: f.x + f.w / 2, cy: f.y + f.h / 2, open: k === 1 ? 0.01 + 0.035 * Math.max(0, Math.sin(i * 1.9)) : 0.012 + 0.002 * Math.sin(i * 0.7 + k) })));
        i++;
      }, 100);
    });
    // the middle face's track id (ids carry over from the earlier boxes and the real detection of the clay head)
    const mid = await page.evaluate(() => {
      const cam = (window as unknown as { __owynCamera: { tracks(): Array<{ id: number; box: { x: number; w: number } }> } }).__owynCamera;
      return String(cam.tracks().reduce((a, b) => (Math.abs(b.box.x + b.box.w / 2 - 0.49) < Math.abs(a.box.x + a.box.w / 2 - 0.49) ? b : a)).id);
    });
    await page.waitForFunction((id) => document.getElementById('camera-debug')?.dataset.speaker === `${id}:mouth`, mid, { timeout: 8000 }).catch(() => fail('the mouth-moving face did not become the speaker'));
    await page.waitForTimeout(2000);
    const multi = await page.evaluate(() => {
      const el = document.getElementById('camera-debug')!;
      const c = el.querySelector('canvas')!;
      const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let magenta = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i]! > 230 && px[i + 1]! < 100 && px[i + 2]! > 190) magenta++;
      return { speaker: el.dataset.speaker, target: el.dataset.target, reason: el.dataset.reason, magenta, stats: el.querySelector('.stats')?.textContent ?? '' };
    });
    console.log('multi-person:', JSON.stringify(multi));
    if (multi.target !== mid || multi.reason !== 'speaker') fail('not looking at the active speaker');
    if (multi.magenta < 50) fail('no speaker meter / highlight drawn');
    if (!multi.stats.includes(`speaker #${mid} (mouth`)) fail('stats do not name the speaker');
    const sent = await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent);
    if (!sent.some((p) => /"people":3/.test(p))) fail('no presence hint of 3 people sent: ' + sent.join(' '));
    await page.evaluate(() => clearInterval((window as unknown as { __feed: number }).__feed));
    // turn it off from the panel: the indicator goes away
    await page.keyboard.press('`');
    await page.uncheck('#camera-toggle');
    if (await page.isVisible('#ai-disclosure .cam')) fail('camera indicator still visible after turning it off');
    if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log('?camera=1 with a stub camera: ok');
    await page.close();
  }
  {
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'warning' && /camera/.test(m.text()) && console.log(m.text()));
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
        if (!c?.video) return new AudioContext().createMediaStreamDestination().stream;
        const cv = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
        const ctx = cv.getContext('2d')!;
        // (no named functions in here: tsx would wrap them in a __name helper the page doesn't have)
        setInterval(() => {
          ctx.fillStyle = '#8a8f99'; // a grey room
          ctx.fillRect(0, 0, 320, 240);
          ctx.fillStyle = '#d01010'; // a red shirt filling the bottom
          ctx.fillRect(0, 150, 320, 90);
        }, 100);
        return cv.captureStream(10);
      };
    });
    await page.goto(`${base}/?debug=1&clay=1&camera=1&tier=high`);
    await page.waitForSelector('#start-btn:not([disabled])', { timeout: 10_000 });
    await page.click('#start-btn');
    await page.waitForFunction(() => /camenv on/.test(document.getElementById('debug')!.textContent ?? ''), null, { timeout: 20_000 }).catch(async () => fail('camera env never turned on: ' + (await debugText(page))));
    const updates = () => page.evaluate(() => Number(document.getElementById('camera-debug')?.dataset.envUpdates ?? 0));
    const u0 = await updates();
    await page.waitForTimeout(2500);
    const u1 = await updates();
    const line = (await debugText(page)).split('\n').find((l) => l.startsWith('camenv')) ?? '';
    console.log(line);
    if (u1 - u0 < 2) fail(`env map not updating (${u0} -> ${u1})`);
    const mean = /mean ([\d.]+),([\d.]+),([\d.]+)/.exec(line);
    if (!mean || !(Number(mean[1]) > Number(mean[2]) * 1.3)) fail('env mean colour not red-tinted: ' + line);
    const thumb = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('#camera-debug canvas.envmap')!;
      const px = c.getContext('2d')!.getImageData(0, 0, 64, 32).data;
      let red = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i]! > px[i + 1]! + 40) red++;
      return red;
    });
    if (thumb < 20) fail('env thumbnail missing or not red below: ' + thumb);
    const shot = process.env.CAMENV_SHOT;
    if (shot) {
      await page.evaluate(() => ((document.getElementById('camera-debug') as HTMLElement).style.display = 'none'));
      await page.screenshot({ path: `${shot}-on.png` });
      await page.evaluate(() => ((document.getElementById('camera-debug') as HTMLElement).style.display = ''));
      await page.uncheck('#camera-debug [data-env-on]');
      await page.waitForTimeout(300);
      await page.evaluate(() => ((document.getElementById('camera-debug') as HTMLElement).style.display = 'none'));
      await page.screenshot({ path: `${shot}-off.png` });
    }
    if (errors.length) fail('page errors: ' + errors.join('; '));
    console.log(`camera env from a red-shirt stub: ok (${u1 - u0} updates in 2.5 s, thumbnail red px ${thumb})`);
    await page.close();
  }
  {
    // no debug flags: the window never shows, even with the camera on
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) =>
        c?.video ? (document.querySelector('#canvas-container canvas') as HTMLCanvasElement).captureStream(15) : new AudioContext().createMediaStreamDestination().stream;
    });
    await page.goto(`${base}/?clay=1&camera=1`);
    await page.waitForSelector('#start-btn:not([disabled])', { timeout: 10_000 });
    await page.click('#start-btn');
    await page.waitForSelector('#ai-disclosure .cam', { timeout: 20_000 });
    await page.waitForTimeout(1000);
    if (await page.isVisible('#camera-debug')) fail('camera debug window visible without debug');
    if (await page.isVisible('#camera-debug-link')) fail('debug camera link visible without debug');
    console.log('no debug window without debug: ok');
    await page.close();
  }
} finally {
  await browser.close();
}
