// Renders the home-screen icons, favicons and link-preview picture (docs/architecture/client.md, "Icons and link
// previews") from the committed head, in Chrome on a Mac:
//   npm run icons                              the chosen set into public/, with its record in data/art/icons.json
//   npm run icons -- --out <dir> [--clay]      every option into <dir>/<option>/, to choose from
// `npm run head:publish` runs the first. It builds the site and serves it on a port of its own, unless given the address
// of a running one. Textured renders are Owyn's likeness: <dir> goes on the share. --clay draws the same pictures
// untextured, to check them.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { OPTION, PUBLIC, RECORD, record, setting, tagline } from './set.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const clay = flag('--clay');
const publish = flag('--publish');
const at = args.indexOf('--out');
if (publish ? at >= 0 || clay : at < 0) throw new Error('give --publish (textured, into public/) or --out <dir> [--clay]');
const scratch = mkdtempSync(join(tmpdir(), 'owyn-icons-'));
const out = publish ? join(scratch, 'sets') : args.splice(at, 2)[1]!;
let base = args[0] ?? '';
const words = setting(tagline(readFileSync(join(root, 'index.html'), 'utf8')));

const BG = '#050506';
const ACCENT = '#e8c9a0';
const SIZE = 1400;
/** how far he is turned (presses of the arrow key), and the square crop of each render: centre x, centre y, side */
const TURN = 1; // of 15 degrees
const CROP = [0.5, 0.47, 0.82] as const;
/** the look of a head behind the monogram */
const FADE = 'grayscale(0.75) brightness(0.45)';

type Job = { kind: 'icon' | 'round' | 'og' | 'mono' | 'monoOg'; w: number; h: number; src?: string; crop?: readonly number[]; ring?: boolean };

/** The page held still: his resting face, no blinks, idle motion or gaze, and the same random numbers every time. */
async function render(page: Page, turn: number, w: number, h: number) {
  page.setDefaultTimeout(180_000); // one screenshot can take over 30 s on a busy machine
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${base}/?framing=bust&orbit=1&nosw=1&camera=0&mic=off&tier=high&debug=1&camdebug=0&windviz=0&expressions=0${clay ? '&clay=1' : ''}`);
  await page.addStyleTag({ content: 'body *{visibility:hidden!important} canvas.avatar-canvas{visibility:visible!important}' });
  await page.waitForFunction(() => (window as unknown as { __owynView?: () => { head: string } }).__owynView?.().head, null, { timeout: 300_000 });
  await page.evaluate((yaw) => (window as unknown as { __owynPose: (w: Record<string, number>, view: { yaw: number }) => void })
    .__owynPose({ mouthSmileLeft: 0.08, mouthSmileRight: 0.08 }, { yaw }), -15 * turn);
  // Until everything has arrived and the picture stops changing: a busy machine takes far longer than an idle one, and
  // a half-loaded scene must never be published.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(6000);
  let shot = await page.screenshot(), same = 0;
  for (const end = Date.now() + 120_000; same < 3; ) {
    if (Date.now() > end) throw new Error('the picture never settled');
    await page.waitForTimeout(1500);
    const next = await page.screenshot();
    same = next.equals(shot) ? same + 1 : 0;
    shot = next;
  }
  return `data:image/png;base64,${shot.toString('base64')}`;
}

/** Draws one output in a blank page and returns the PNG (or JPEG, for the link previews). */
async function draw(page: Page, job: Job): Promise<Buffer> {
  // tsx wraps named functions in a helper the page doesn't have
  await page.evaluate('globalThis.__name = (f) => f');
  const url = await page.evaluate(
    async ({ job, BG, ACCENT, FADE, words }) => {
      const canvas = document.createElement('canvas');
      canvas.width = job.w;
      canvas.height = job.h;
      const g = canvas.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.fillStyle = BG;
      g.fillRect(0, 0, job.w, job.h);
      const img = new Image();
      if (job.src) {
        img.src = job.src;
        await img.decode();
      }
      const { w, h } = job;
      const text = (s: string, x: number, y: number, px: number, color: string, weight = 600, align: CanvasTextAlign = 'left') => {
        g.font = `${weight} ${px}px 'Helvetica Neue', Helvetica, Arial, sans-serif`;
        g.fillStyle = color;
        g.textAlign = align;
        g.fillText(s, x, y);
      };
      const glow = (x: number, y: number, r: number) => {
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, '#2a2218');
        grad.addColorStop(1, BG);
        g.fillStyle = grad;
        g.fillRect(0, 0, w, h);
      };
      // The words keep 70 px from the sides and 60 from top and bottom, so that a preview cropped to 2:1 loses none,
      // and stay large enough to read when the picture is shown 400 px wide.
      const caption = (x: number) => {
        const WHITE = '#f2ede6', GAP = 50;
        const face = (px: number, weight: number) => `${weight} ${px}px 'Helvetica Neue', Helvetica, Arial, sans-serif`;
        const blocks = words.map(({ small, words }, i) => {
          // the middle sentence is small enough for one line; what isn't bold in the first is light
          const px = small ? 26 : 38, width = small ? 580 : 540;
          const lines: Array<Array<{ word: string; font: string; at: number }>> = [[]];
          let end = 0;
          for (const { word, bold } of words) {
            const font = face(!bold && i === 0 ? 36 : px, bold ? 700 : i === 0 ? 300 : 400);
            g.font = font;
            const space = lines.at(-1)!.length ? g.measureText(' ').width : 0, wide = g.measureText(word).width;
            if (space && end + space + wide > width) {
              lines.push([{ word, font, at: 0 }]);
              end = wide;
            } else {
              lines.at(-1)!.push({ word, font, at: end + space });
              end += space + wide;
            }
          }
          return lines;
        });
        const LINE = 48;
        // from the top of "Owyn" to the foot of "owyn.ai": 110 + the sentences, GAP apart, + 70
        const height = 110 + blocks.reduce((sum, lines) => sum + lines.length * LINE + GAP, 0) + 70;
        let y = Math.round((h - height) / 2) + 110;
        text('Owyn', x, y, 150, WHITE, 700);
        for (const lines of blocks) {
          y += GAP;
          for (const line of lines) {
            y += LINE;
            g.textAlign = 'left';
            g.fillStyle = WHITE;
            for (const { word, font, at } of line) {
              g.font = font;
              g.fillText(word, x + 4 + at, y);
            }
          }
        }
        text('owyn.ai', x + 4, y + 66, 28, '#a39b90', 400);
      };
      const monogram = (x: number, y: number, r: number) => {
        // a soft shadow lifts the ring off a head behind it
        g.shadowColor = 'rgba(0,0,0,0.6)';
        g.shadowBlur = r * 0.2;
        g.strokeStyle = ACCENT;
        g.lineWidth = r * 0.34;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.stroke();
        g.shadowBlur = 0;
      };
      if (job.kind === 'mono') {
        glow(w / 2, h / 2, w * 0.7);
        monogram(w / 2, h / 2, w * 0.27);
      } else if (job.kind === 'monoOg') {
        glow(900, 315, 600);
        monogram(900, 315, 150);
        caption(70);
      } else if (job.kind === 'og') {
        // a 1200x630 render with him in the middle, moved right to make room for the words
        if (job.ring) g.filter = FADE;
        g.drawImage(img, 280, 0);
        g.filter = 'none';
        const fade = g.createLinearGradient(280, 0, 620, 0);
        fade.addColorStop(0, BG);
        fade.addColorStop(1, 'rgba(5,5,6,0)');
        g.fillStyle = fade;
        g.fillRect(0, 0, 620, h);
        if (job.ring) monogram(880, 315, 150);
        caption(70);
      } else {
        const [cx, cy, side] = job.crop!;
        const s = Math.min(1, side!) * img.width;
        // a wider (maskable) crop stays inside the render
        const inside = (v: number) => Math.min(img.width - s, Math.max(0, v * img.width - s / 2));
        if (job.kind === 'round') {
          g.clearRect(0, 0, w, h);
          g.beginPath();
          g.roundRect(0, 0, w, h, w * 0.22);
          g.clip();
          g.fillStyle = BG;
          g.fillRect(0, 0, w, h);
        }
        if (job.ring) g.filter = FADE;
        g.drawImage(img, inside(cx!), inside(cy!), s, s, 0, 0, w, h);
        g.filter = 'none';
        // outer edge at 0.32 of the width: inside a maskable icon's safe circle (0.4)
        if (job.ring) monogram(w / 2, h / 2, w * 0.27);
      }
      return canvas.toDataURL(job.kind === 'og' || job.kind === 'monoOg' ? 'image/jpeg' : 'image/png', 0.88);
    },
    { job, BG, ACCENT, FADE, words },
  );
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

/** favicon.ico holding PNGs */
function ico(pngs: Array<[number, Buffer]>) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(([size, png], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size, e);
    head.writeUInt8(size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...pngs.map(([, p]) => p)]);
}

/**
 * Every file of one option. No `src` is the monogram alone; `ring` lays it over the faded head. The tab icons stay the
 * monogram alone then: a faded head is mud at 16 and 32 px.
 */
async function set(page: Page, name: string, { src, ring, og }: { src?: string; ring?: boolean; og?: string }) {
  const dir = join(out, name);
  mkdirSync(dir, { recursive: true });
  const icon = (size: number, kind: 'icon' | 'round', grow = 1, small = false) =>
    draw(page, !src || (ring && small)
      ? { kind: 'mono', w: size, h: size }
      : { kind, w: size, h: size, src, ring, crop: [CROP[0], CROP[1], CROP[2] * grow] });
  const save = (file: string, data: Buffer | string) => writeFileSync(join(dir, file), data);
  const [i16, i32] = [await icon(16, 'round', 1, true), await icon(32, 'round', 1, true)];
  save('favicon-16.png', i16);
  save('favicon-32.png', i32);
  save('favicon.ico', ico([[16, i16], [32, i32]]));
  save('apple-touch-icon.png', await icon(180, 'icon'));
  save('icon-192.png', await icon(192, 'round'));
  save('icon-512.png', await icon(512, 'round'));
  save('icon-maskable-512.png', await icon(512, 'icon', 1.2));
  const link = (withRing: boolean) => draw(page, og ? { kind: 'og', w: 1200, h: 630, src: og, ring: withRing } : { kind: 'monoOg', w: 1200, h: 630 });
  save('og.jpg', await link(false));
  if (og) save('og-monogram.jpg', await link(true));
  const vector =
    !src || ring
      ? `<defs><radialGradient id="g"><stop offset="0" stop-color="#2a2218"/><stop offset="1" stop-color="${BG}"/></radialGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/><circle cx="32" cy="32" r="17" fill="none" stroke="${ACCENT}" stroke-width="6"/>`
      : `<image width="64" height="64" href="data:image/png;base64,${(await icon(96, 'round')).toString('base64')}"/>`;
  save('favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${vector}</svg>\n`);
  console.log(`wrote ${dir}`);
}

/** Builds the site and serves it with the code's default settings, so nothing local changes the picture. */
async function serve(): Promise<ChildProcess> {
  const dist = join(scratch, 'dist');
  execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  const answers = (url: string) => fetch(url).then((r) => r.ok, () => false);
  let port = 4187;
  while (await answers(`http://127.0.0.1:${port}/`)) port++;
  const server = spawn('npx', ['tsx', 'server/src/main.ts'], { cwd: root, env: { ...process.env, PORT: String(port), STATIC_DIR: dist }, stdio: 'ignore', detached: true });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (await answers(base)) return server;
    await new Promise((r) => setTimeout(r, 500));
  }
  process.kill(-server.pid!);
  throw new Error(`no server at ${base}`);
}

const server = base ? undefined : await serve();
try {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  try {
    const app = await browser.newPage({ reducedMotion: 'reduce' });
    await app.addInitScript(() => {
      let seed = 1;
      Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    });
    // the link picture looks straight ahead; the icons are turned
    const straight = await render(app, 0, 1200, 630);
    const turned = await render(app, TURN, SIZE, SIZE);
    await app.close();
    const canvas = await browser.newPage();
    if (clay) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'render.png'), Buffer.from(turned.split(',')[1]!, 'base64'));
    }
    await set(canvas, OPTION, { src: turned, ring: true, og: straight });
    if (!publish) {
      await set(canvas, 'turned', { src: turned, og: straight });
      await set(canvas, 'monogram', {});
    }
  } finally {
    await browser.close();
  }
  if (publish) {
    for (const [file, to] of Object.entries(PUBLIC)) copyFileSync(join(out, OPTION, file), join(root, to));
    const live = JSON.parse(readFileSync(join(root, 'data/art/live-head.json'), 'utf8')) as { head: string; sha256: string };
    writeFileSync(join(root, RECORD), JSON.stringify(record(root, live), null, 1) + '\n');
    console.log(`✓ icons and link picture of ${live.head} are in public/, recorded in ${RECORD}`);
  }
} finally {
  if (server) process.kill(-server.pid!);
  rmSync(scratch, { recursive: true, force: true });
}
