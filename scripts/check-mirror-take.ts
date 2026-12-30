// Plays a recorded take to the page as its camera, with mirror mode on, and records his answer beside it, for tools/mirror/run.ts:
//   npx tsx scripts/check-mirror-take.ts <take.mp4> <outDir> [http://127.0.0.1:3000] [--clay] [--from s] [--to s] [--labels <json>] [--rate 1]
// Writes <outDir>/pair.mp4 (the take, as a mirror shows it, and him, with the take's time in a strip of squares under the
// picture) and log.json (every reading the page's tracker made, every weight sent to his face, on the take's clock).
// PRIVACY: the take is likeness. It is played from this disk into a local browser; anything off-origin fails the run.
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const [take, out] = args as [string, string];
const base = args[2]?.startsWith('http') ? args[2] : 'http://127.0.0.1:3000';
/** [from, to, text] to write over the picture */
const labels = (args.includes('--labels') ? JSON.parse(readFileSync(opt('labels', ''), 'utf8')) : []) as Array<[number, number, string]>;
const from = Number(opt('from', '0'));
const to = Number(opt('to', '0'));
/** slower than life gives a busy machine the readings a second (of the take) that a visitor's gets */
const rate = Number(opt('rate', '1'));
mkdirSync(out, { recursive: true, mode: 0o700 });

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=metal', '--enable-gpu', '--disable-background-timer-throttling'],
});
const offsite: string[] = [];
try {
  const context = await browser.newContext({ viewport: { width: 640, height: 720 }, permissions: ['camera'] });
  const page = await context.newPage();
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && new URL(r.url()).origin !== new URL(base).origin) offsite.push(new URL(r.url()).origin); });
  const video = `${out}/pair.mp4`;
  rmSync(video, { force: true });
  await page.exposeFunction('__chunk', (b64: string) => appendFileSync(video, Buffer.from(b64, 'base64'), { mode: 0o600 }));
  await page.addInitScript('globalThis.__name = (f) => f'); // tsx's helper, inside page functions
  await page.addInitScript(() => {
    const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' });
    const cam = document.createElement('canvas');
    const g = cam.getContext('2d')!;
    // the take comes from disk through a file input, so it never touches the network
    const file = Object.assign(document.createElement('input'), { type: 'file', id: 'take-file', hidden: true });
    addEventListener('DOMContentLoaded', () => document.body.append(file));
    const ready = new Promise<void>((ok) => {
      file.onchange = () => (v.src = URL.createObjectURL(file.files![0]!));
      v.onloadeddata = () => {
        const k = 640 / Math.max(v.videoWidth, v.videoHeight); // as large as the camera is asked for
        [cam.width, cam.height] = [Math.round(v.videoWidth * k), Math.round(v.videoHeight * k)];
        setInterval(() => g.drawImage(v, 0, 0, cam.width, cam.height), 33);
        ok();
      };
    });
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      await ready;
      return c?.video ? cam.captureStream(30) : new AudioContext().createMediaStreamDestination().stream;
    };
    Object.assign(window, { __take: v });
  });
  await page.goto(`${base}/?debug=1&camdebug=0&windviz=0&body=0&mic=off&mirror=1&camera=1${args.includes('--clay') ? '&clay=skin' : ''}`);
  await page.setInputFiles('#take-file', take);
  await page.waitForSelector('#start-btn:not([disabled])', { timeout: 60_000 });
  await page.click('#start-btn');
  await page.waitForFunction(() => (window as unknown as { __owynCamera: { status: string } }).__owynCamera.status === 'on', null, { timeout: 30_000 });
  await page.evaluate((t) => { (window as unknown as { __take: HTMLVideoElement }).__take.currentTime = t; }, Math.max(0, from));
  // the landmarker's first load, on the first (neutral) frame
  await page.waitForFunction(() => Object.keys((window as unknown as { __owynMirror: { current: { morphs: object } } }).__owynMirror.current.morphs).length > 0, null, { timeout: 60_000 });
  await page.waitForTimeout(2000);

  const log = await page.evaluate(async ([to, strip, bits, labels, rate]) => {
    type W = { __take: HTMLVideoElement; __chunk(s: string): Promise<void>; __owynMirror: { current: { morphs: Record<string, number>; yaw: number; pitch: number; roll: number }; feed(r: { blendshapes: Record<string, number> }, flip?: boolean): void } };
    const w = window as unknown as W;
    const v = w.__take;
    const his = Object.assign(document.createElement('video'), { muted: true, srcObject: document.querySelector<HTMLCanvasElement>('canvas.avatar-canvas')!.captureStream(30) });
    await his.play();
    const c = Object.assign(document.createElement('canvas'), { width: 960, height: 540 + strip! });
    const g = c.getContext('2d')!;
    const sent: Array<{ t: number; bs: Record<string, number>; yaw: number; pitch: number; roll: number }> = [];
    const read: Array<{ t: number; bs: Record<string, number> }> = [];
    const feed = w.__owynMirror.feed.bind(w.__owynMirror);
    w.__owynMirror.feed = (r, flip) => { read.push({ t: v.currentTime, bs: { ...r.blendshapes } }); feed(r, flip); };
    const fit = (s: HTMLVideoElement, x: number, flip: boolean) => {
      const k = Math.min(480 / s.videoWidth, 540 / s.videoHeight);
      const [a, b] = [s.videoWidth * k, s.videoHeight * k];
      g.save();
      g.translate(x + 240, 270);
      if (flip) g.scale(-1, 1);
      g.drawImage(s, -a / 2, -b / 2, a, b);
      g.restore();
    };
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/mp4;codecs=avc1.640028', videoBitsPerSecond: 8e6 });
    let saving = Promise.resolve();
    rec.ondataavailable = (e) => {
      saving = saving.then(async () => {
        const b = new Uint8Array(await e.data.arrayBuffer());
        let s = '';
        for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
        await w.__chunk(btoa(s));
      });
    };
    const done = new Promise((ok) => (rec.onstop = ok));
    let on = true;
    const draw = () => {
      if (!on) return;
      requestAnimationFrame(draw);
      const t = v.currentTime;
      g.fillStyle = '#000';
      g.fillRect(0, 0, c.width, c.height);
      fit(v, 0, true);
      if (his.videoWidth) fit(his, 480, false);
      g.fillStyle = '#fff';
      g.font = '20px sans-serif';
      g.fillText(labels.find(([a, b]) => t >= a && t <= b)?.[2] ?? '', 10, 26);
      const n = Math.round(t * 1000);
      [1, 0, ...Array.from({ length: bits! }, (_, i) => (n >> i) & 1)].forEach((b, i) => {
        g.fillStyle = b ? '#fff' : '#000';
        g.fillRect(i * strip!, 540, strip!, strip!);
      });
      const { morphs, yaw, pitch, roll } = w.__owynMirror.current;
      sent.push({ t: +t.toFixed(4), bs: { ...morphs }, yaw, pitch, roll });
    };
    draw();
    rec.start(1000);
    v.playbackRate = rate;
    await v.play();
    await new Promise<void>((ok) => { const tick = setInterval(() => { if (v.ended || (to! && v.currentTime >= to!)) { clearInterval(tick); ok(); } }, 50); });
    on = false;
    rec.stop();
    await done;
    await saving;
    return { read, sent };
  }, [to, 16, 20, labels, rate] as const);
  writeFileSync(`${out}/log.json`, JSON.stringify(log), { mode: 0o600 });
  const span = log.sent.at(-1)!.t - log.sent[0]!.t;
  console.log(`${span.toFixed(1)} s: ${(log.read.length / span).toFixed(1)} readings a second of it, page at ${((log.sent.length / span) * rate).toFixed(0)} fps`);
  if (offsite.length) { console.error('FAIL: off-origin requests:', [...new Set(offsite)].join(', ')); process.exitCode = 1; }
} finally {
  await browser.close();
}
