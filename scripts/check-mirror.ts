// Headless check and clay demo of mirror mode against a running server (built client):
//   npx tsx scripts/check-mirror.ts [http://127.0.0.1:3000] [outDir]
// The "visitor" is a stand-in: clay renders of the page's own head holding known expressions and head turns, played to
// the page as its camera (no person, no photo). Checks that each arrives on the other side of his face, that "copy me"
// and "stop copying" work, and that nothing is requested from another origin. With outDir: mirror-demo.webm (stand-in
// in the corner, Owyn copying it) and stills.
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3000';
const out = process.argv[3];
const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};

type Pose = { label: string; keys: Record<string, number>; turn?: number; nod?: number; check?: [string, number] };
/** the stand-in's own left and right; `check`: the key (or yaw) of Owyn's that must follow, and its least value */
const POSES: Pose[] = [
  { label: 'rest', keys: {} },
  { label: 'smile', keys: { mouthSmileLeft: 0.8, mouthSmileRight: 0.8 }, check: ['mouthSmileRight', 0.2] },
  { label: 'smile, left side only', keys: { mouthSmileLeft: 0.9 } },
  { label: 'jaw open', keys: { jawOpen: 0.6 }, check: ['jawOpen', 0.15] },
  { label: 'eyes shut', keys: { eyeBlinkLeft: 1, eyeBlinkRight: 1 }, check: ['eyeBlinkLeft', 0.3] },
  { label: 'wink, left eye', keys: { eyeBlinkLeft: 1 }, check: ['eyeBlinkRight', 0.3] },
  { label: 'pucker', keys: { mouthPucker: 0.9, mouthFunnel: 0.3 } },
  { label: 'turned to their left', keys: {}, turn: 18, check: ['yaw', -0.06] },
  { label: 'turned to their right', keys: {}, turn: -18, check: ['yaw', 0.06] },
  { label: 'chin down', keys: {}, nod: 12, check: ['pitch', 0.03] },
  { label: 'rest again', keys: {} },
];

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=metal', '--enable-gpu'],
});
const offsite: string[] = [];
const watch = (page: Page) => {
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  page.on('request', (r) => {
    if (!/^(data|blob):/.test(r.url()) && new URL(r.url()).origin !== new URL(base).origin) offsite.push(r.url());
  });
};

try {
  // the stand-in's pictures
  const actor = await browser.newPage({ viewport: { width: 480, height: 480 } });
  watch(actor);
  const logged: string[] = [];
  actor.on('console', (m) => logged.push(m.text()));
  await actor.goto(`${base}/?debug=1&windviz=0&clay=skin&body=0`);
  for (let i = 0; i < 300 && !logged.some((l) => l.includes('loaded:')); i++) await actor.waitForTimeout(100);
  await actor.addStyleTag({ content: '#app > :not(:has(canvas.avatar-canvas)), .intro, .toast, .ai-label, .caption, #debug, #app ~ * { visibility: hidden !important }' });
  await actor.waitForTimeout(1500);
  const frames: string[] = [];
  for (const p of POSES) {
    await actor.evaluate((p) => (window as unknown as { __owynPose: (k: unknown, v: unknown) => void }).__owynPose(p.keys, { turn: p.turn, nod: p.nod }), p);
    await actor.waitForTimeout(400);
    frames.push(`data:image/png;base64,${(await actor.locator('canvas.avatar-canvas').screenshot()).toString('base64')}`);
  }
  await actor.close();

  const size = { width: 960, height: 720 };
  const context = await browser.newContext({ viewport: size, ...(out ? { recordVideo: { dir: `${out}/video-tmp`, size } } : {}) });
  const page = await context.newPage();
  watch(page);
  await page.addInitScript('globalThis.__name = (f) => f'); // tsx's helper, inside page functions
  await page.addInitScript(() => {
    // the fake camera: a canvas the script draws the stand-in into, also shown in the corner
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480, id: 'standin' });
    canvas.style.cssText = 'position:fixed;left:8px;top:8px;width:240px;height:180px;z-index:99;border:1px solid #888';
    const g = canvas.getContext('2d')!;
    let image: HTMLImageElement | null = null;
    let label = '';
    setInterval(() => {
      g.fillStyle = '#777';
      g.fillRect(0, 0, 640, 480);
      if (image) g.drawImage(image, 140, 60, 360, 360);
      g.fillStyle = '#fff';
      g.font = '28px sans-serif';
      g.fillText(`stand-in: ${label}`, 12, 464);
    }, 66);
    Object.assign(window, {
      __standin: async (src: string, text: string) => {
        const next = new Image();
        next.src = src;
        await next.decode();
        image = next;
        label = text;
        if (!canvas.isConnected) document.body.appendChild(canvas);
      },
    });
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) =>
      c?.video ? canvas.captureStream(15) : new AudioContext().createMediaStreamDestination().stream;
  });
  await page.goto(`${base}/?debug=1&camdebug=0&windviz=0&clay=skin&body=0&mic=off`);
  const stand = (i: number) => page.evaluate(([src, label]) => (window as unknown as { __standin: (s: string, l: string) => Promise<void> }).__standin(src!, label!), [frames[i]!, POSES[i]!.label]);
  await page.waitForSelector('#start-btn:not([disabled])', { timeout: 20_000 });
  await page.click('#start-btn');
  await page.addStyleTag({ content: '#debug, .windviz-hud, #settings-link, #camera-debug-link, canvas[style*="pointer-events: none"] { display: none !important }' });
  await stand(0);
  const mirror = () =>
    page.evaluate(() => {
      const m = (window as unknown as { __owynMirror: { on: boolean; current: { morphs: Record<string, number>; yaw: number; pitch: number } } }).__owynMirror;
      return { on: m.on, ...m.current };
    });
  if ((await mirror()).on) fail('mirror mode on without being asked');

  const say = async (text: string) => {
    await page.keyboard.press('`');
    await page.fill('#user-input', text);
    await page.click('#ask-btn');
    await page.click('#panel-close');
  };
  await say('copy me');
  await page.waitForFunction(() => (window as unknown as { __owynMirror: { on: boolean } }).__owynMirror.on, null, { timeout: 10_000 }).catch(() => fail('"copy me" did not turn mirroring on'));
  const offer = page.locator('#camera-allow');
  await page.waitForTimeout(500);
  if (await offer.isVisible()) await offer.click();
  await page.waitForFunction(() => (window as unknown as { __owynCamera: { status: string } }).__owynCamera.status === 'on', null, { timeout: 20_000 });
  await page.waitForTimeout(5000); // the landmarker's first load, and his line

  for (const [i, p] of POSES.entries()) {
    await stand(i);
    await page.waitForTimeout(1600);
    const m = await mirror();
    const read = Object.entries(m.morphs).filter(([, v]) => v > 0.08).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v.toFixed(2)}`);
    console.log(`${p.label.padEnd(24)} yaw ${m.yaw.toFixed(2)} pitch ${m.pitch.toFixed(2)}  ${read.join(', ')}`);
    if (p.check) {
      const [k, least] = p.check;
      const v = k === 'yaw' ? m.yaw : k === 'pitch' ? m.pitch : (m.morphs[k] ?? 0);
      if (least < 0 ? v > least : v < least) fail(`${p.label}: ${k} is ${v.toFixed(2)}, wanted ${least}`);
    }
    if (out) await page.screenshot({ path: `${out}/${String(i).padStart(2, '0')}-${p.label.replace(/\W+/g, '-')}.png` });
  }
  const stats = await page.evaluate(() => (window as unknown as { __owynCamera: { stats(): { fps: number; ms: number; lmMs: number } } }).__owynCamera.stats());
  console.log(`detection ${stats.fps} fps, detector ${stats.ms} ms, landmarker ${stats.lmMs} ms (in the worker)`);

  await say('stop copying');
  await page.waitForFunction(() => !(window as unknown as { __owynMirror: { on: boolean } }).__owynMirror.on, null, { timeout: 10_000 }).catch(() => fail('"stop copying" did not stop it'));
  await page.waitForTimeout(1500);
  if (Object.keys((await mirror()).morphs).length) fail('face not released after "stop copying"');
  await page.waitForTimeout(4000);
  const after = await page.evaluate(() => (window as unknown as { __owynCamera: { stats(): { fps: number } } }).__owynCamera.stats().fps);
  console.log(`look-at alone, after: ${after} fps`);
  if (offsite.length) fail('off-origin requests: ' + offsite.join(', '));
  const video = page.video();
  await context.close();
  if (out && video) {
    mkdirSync(out, { recursive: true });
    renameSync(await video.path(), `${out}/mirror-demo.webm`);
    rmSync(`${out}/video-tmp`, { recursive: true, force: true });
  }
  if (!process.exitCode) console.log('mirror mode: ok');
} finally {
  await browser.close();
}
