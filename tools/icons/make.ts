// Renders the home-screen icons, favicons and link-preview pictures (docs/architecture/client.md, "Icons and link
// previews") from the committed head, against a running build:
//   npx tsx tools/icons/make.ts [http://127.0.0.1:3000] --out <dir> [--clay]
// Writes <dir>/<option>/ with a full set for each option. Textured renders are Owyn's likeness: <dir> goes on the
// share, and only the chosen set is copied into public/. --clay frames the same pictures untextured, to check them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const clay = flag('--clay');
const at = args.indexOf('--out');
if (at < 0) throw new Error('--out <dir> is needed');
const out = args.splice(at, 2)[1]!;
const base = args[0] ?? 'http://127.0.0.1:3000';

const BG = '#050506';
const ACCENT = '#e8c9a0';
const SIZE = 1400;
/** how far he is turned (presses of the arrow key), and the square crop of each render: centre x, centre y, side */
const TURN = 1;
const CROP = [0.5, 0.47, 0.82] as const;
/** the look of a head behind the monogram */
const FADE = 'grayscale(0.75) brightness(0.45)';

type Job = { kind: 'icon' | 'round' | 'og' | 'mono' | 'monoOg'; w: number; h: number; src?: string; crop?: readonly number[]; ring?: boolean };

async function render(page: Page, turn: number, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${base}/?framing=bust&orbit=1&nosw=1&camera=0${clay ? '&clay=1' : ''}`);
  await page.addStyleTag({ content: '.intro,#ai-disclosure,.hotspot,.toast,.panel,.settings-link,.camera-debug-link{display:none!important}' });
  await page.waitForFunction(() => (window as unknown as { __owynView?: () => { head: string } }).__owynView?.().head, null, { timeout: 90_000 });
  for (let i = 0; i < turn; i++) await page.keyboard.press('ArrowLeft');
  // the environment, textures and hair settle; the turn eases in
  await page.waitForTimeout(6000);
  return `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
}

/** Draws one output in a blank page and returns the PNG (or JPEG, for the link previews). */
async function draw(page: Page, job: Job): Promise<Buffer> {
  // tsx wraps named functions in a helper the page doesn't have
  await page.evaluate('globalThis.__name = (f) => f');
  const url = await page.evaluate(
    async ({ job, BG, ACCENT, FADE }) => {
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
      const caption = (x: number) => {
        text('Owyn', x, 285, 150, '#f2ede6');
        text('Talk to an AI likeness', x + 4, 365, 44, ACCENT, 500);
        text('of Owyn Richen', x + 4, 422, 44, ACCENT, 500);
        text('owyn.ai · synthetic face and voice', x + 4, 510, 28, '#a39b90', 400);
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
        caption(90);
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
    { job, BG, ACCENT, FADE },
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

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
  const app = await browser.newPage({ reducedMotion: 'reduce' });
  const canvas = await browser.newPage();
  // the link picture looks straight ahead; the icons are turned
  const straight = await render(app, 0, 1200, 630);
  const turned = await render(app, TURN, SIZE, SIZE);
  if (clay) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'render.png'), Buffer.from(turned.split(',')[1]!, 'base64'));
  }
  await set(canvas, 'turned-monogram', { src: turned, ring: true, og: straight });
  await set(canvas, 'turned', { src: turned, og: straight });
  await set(canvas, 'monogram', {});
} finally {
  await browser.close();
}
