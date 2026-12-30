// What is covered must not depend on how many workers search, or in which browser engine's memory they fit
// (docs/architecture/vision-spec.md, "How long it takes"). Covers the same pictures with 0, 1 and 2 helpers through the
// page's own workers and compares every area and the finished JPEG, byte for byte:
//   uv run tools/vision/fetch.py <folder> tune      # generated people only; never commit them, delete afterwards
//   npx tsx scripts/check-cover-workers.ts <folder> [pictures, default 300] [answers.json]
// A third each: as taken, two people side by side, and those two dimmed. ENGINE=webkit: Safari's engine instead of Chrome.
// `answers.json`: written if it isn't there, compared with if it is, so an older version can be the reference. Exits 1 on any
// difference.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright-core';
import { createServer } from 'vite';

const [folder, count = '300', kept] = process.argv.slice(2);
if (!folder) throw new Error('usage: check-cover-workers.ts <folder> [pictures] [answers.json]');
const port = Number(process.env.OWYN_COVER_PORT ?? 8310);
const files = (JSON.parse(readFileSync(`${folder}/index.json`, 'utf8')) as Array<{ file: string; split: string }>).filter((p) => p.split === 'tune').slice(0, Number(count)).map((p) => `/@fs${folder}/${p.file}`);

const vite = await createServer({ configFile: 'vite.config.ts', logLevel: 'error', server: { port, host: '127.0.0.1', hmr: false, watch: null, fs: { allow: ['.', folder] } } });
await vite.listen();
const browser = process.env.ENGINE === 'webkit' ? await webkit.launch() : await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });

type Answer = { areas: string; jpeg: string; found: number };
async function answers(helpers: number): Promise<{ list: Answer[]; ms: number[] }> {
  const page = await (await browser.newContext()).newPage();
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`http://127.0.0.1:${port}/blank`);
  await page.evaluate(`(async () => {
    const { FaceCover } = await import('/src/vision/index.ts');
    const cover = new FaceCover({ enabled: true, timeoutMs: 60000, loadTimeoutMs: 90000, helpers: ${helpers} });
    await cover.load();
    const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((v) => v.toString(16).padStart(2, '0')).join('');
    const open = async (url) => createImageBitmap(await (await fetch(url)).blob());
    globalThis.one = async (i, url, next) => {
      const a = await open(url);
      const k = Math.min(1, 1280 / Math.max(a.width, a.height));
      const c = i % 3 ? new OffscreenCanvas(1280, 720) : new OffscreenCanvas(Math.round(a.width * k), Math.round(a.height * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      if (i % 3) {
        const b = await open(next);
        g.fillStyle = '#667'; g.fillRect(0, 0, 1280, 720);
        g.drawImage(a, 40, 60, 560, 560 * a.height / a.width);
        g.drawImage(b, 720, 200, 400, 400 * b.height / b.width);
        if (i % 3 === 2) { g.fillStyle = 'rgb(0 0 0 / 0.75)'; g.fillRect(0, 0, 1280, 720); }
      } else g.drawImage(a, 0, 0, c.width, c.height);
      try {
        const pic = await cover.take(c);
        const { ms } = pic;
        const areas = JSON.stringify(pic.areas);
        const found = pic.areas.length;
        return { areas: await hex(new TextEncoder().encode(areas)), jpeg: await hex(pic.approve(pic.url)), found, ms };
      } catch (e) {
        if (e.reason !== 'too-dark') throw e;
        return { areas: 'too dark', jpeg: 'too dark', found: 0, ms: 0 };
      }
    };
  })()`);
  const list: Answer[] = [];
  const ms: number[] = [];
  for (const [i, url] of files.entries()) {
    const { ms: t, ...a } = (await page.evaluate(`one(${i}, ${JSON.stringify(url)}, ${JSON.stringify(files[(i + 1) % files.length])})`)) as Answer & { ms: number };
    list.push(a);
    if (t) ms.push(t);
  }
  await page.context().close();
  return { list, ms: ms.sort((a, b) => a - b) };
}

let reference = kept && existsSync(kept) ? (JSON.parse(readFileSync(kept, 'utf8')) as Answer[]) : null;
let different = 0;
for (const helpers of (process.env.HELPERS ?? '0,1,2').split(',').map(Number)) {
  const { list, ms } = await answers(helpers);
  if (!reference) {
    reference = list;
    if (kept) writeFileSync(kept, JSON.stringify(list));
  }
  const n = list.filter((a, i) => a.areas !== reference![i]?.areas || a.jpeg !== reference![i]?.jpeg).length;
  different += n;
  console.log(`${helpers} helpers: ${list.length} pictures, ${list.reduce((s, a) => s + a.found, 0)} areas, ${list.filter((a) => a.jpeg === 'too dark').length} too dark; ${n} different; median ${Math.round(ms[ms.length >> 1]!)} ms, slowest ${Math.round(ms.at(-1)!)} ms`);
}
await browser.close();
await vite.close();
if (different) process.exit(1);
