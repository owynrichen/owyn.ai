// How long covering a picture takes (docs/architecture/vision-spec.md, "How long it takes"). On a quiet machine:
//   npx tsx scripts/time-cover.ts [pictures, default 9]
// Two people (the generated self-test face twice), 1280x720. First the page's own workers at full speed. Chrome can't slow
// workers down, so for a slower device each step is timed on a page slowed 4 and 6 times, one after the other, and shared
// out on paper the way `pool` does it: that leaves out what workers cost each other, which the first part shows.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const n = Number(process.argv[2] ?? 9);
const port = Number(process.env.OWYN_COVER_PORT ?? 8310);
const vite = await createServer({ configFile: 'vite.config.ts', logLevel: 'error', server: { port, host: '127.0.0.1', hmr: false, watch: null } });
await vite.listen();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });

const people = `
  const face = await createImageBitmap(await (await fetch('/vision/selftest.jpg')).blob());
  const c = new OffscreenCanvas(1280, 720); const g = c.getContext('2d', { willReadFrequently: true });
  const wall = g.createLinearGradient(0, 0, 1280, 0); wall.addColorStop(0, '#445'); wall.addColorStop(1, '#ccd'); g.fillStyle = wall; g.fillRect(0, 0, 1280, 720);
  g.drawImage(face, 100, 60, 480, 360); g.drawImage(face, 760, 200, 360, 270);`;
async function open() {
  const page = await (await browser.newContext()).newPage();
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`http://127.0.0.1:${port}/blank`);
  return page;
}
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1]!;
const print = (name: string, list: number[]) => console.log(`${name}: median ${Math.round(middle(list))} ms, slowest ${Math.round(Math.max(...list))} ms`);

const whole = await open();
print('page\'s own workers, full speed', (await whole.evaluate(`(async () => {${people}
  const { FaceCover } = await import('/src/vision/index.ts');
  const cover = new FaceCover({ enabled: true, timeoutMs: 60000 });
  await cover.load();
  const all = [];
  for (let i = 0; i <= ${n}; i++) { const t = performance.now(); (await cover.take(c)).discard(); if (i) all.push(performance.now() - t); }
  cover.dispose();
  return all;
})()`)) as number[]);
await whole.close();

type Run = { before: number; jobs: Array<{ kind: string; ms: number }>; after: number };
/** Shares out the searches in order; those near a clear face go first, once all looks for clear faces are done. */
function shared({ before, jobs, after }: Run, workers: number): number {
  const free = new Array<number>(workers).fill(0);
  const give = (list: Run['jobs'], from = 0) => list.reduce((last, { ms }) => {
    const i = free.indexOf(Math.min(...free));
    free[i] = Math.max(free[i]!, from) + ms;
    return Math.max(last, free[i]!);
  }, 0);
  const of = (kind: (k: string) => boolean) => jobs.filter((j) => kind(j.kind));
  const clear = give(of((k) => k !== 'near' && k !== 'faint'));
  const faint = of((k) => k === 'faint');
  while (faint.length && Math.min(...free) < clear) give([faint.shift()!]);
  give(of((k) => k === 'near'), clear);
  give(faint);
  return before + Math.max(...free) + after;
}
const page = await open();
await page.evaluate(`(async () => {${people}
  const [D, F, L, C] = await Promise.all(['detectors', 'find', 'light', 'fill'].map((m) => import('/src/vision/' + m + '.ts')));
  const d = await D.loadDetectors('/', F.SCORES);
  globalThis.once = async () => {
    const jobs = []; const t0 = performance.now();
    const light = F.lightOf(c); L.tooDark(light);
    const seen = F.searcher(c, d);
    const areas = await F.findAreas(c, d, [], F.pool([async (job) => { const t = performance.now(); const r = await seen(job); jobs.push({ kind: job.kind, ms: performance.now() - t }); return r; }]), light);
    const searched = performance.now() - t0 - jobs.reduce((s, j) => s + j.ms, 0);
    const t = performance.now();
    const p = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    for (const a of areas) C.cover(p, a);
    const out = new OffscreenCanvas(c.width, c.height); out.getContext('2d').putImageData(p, 0, 0);
    await (await F.shrink(out, 512).convertToBlob({ type: 'image/jpeg', quality: 0.7 })).arrayBuffer();
    return { before: searched, jobs, after: performance.now() - t };
  };
  await once();
})()`);
const cdp = await page.context().newCDPSession(page);
for (const rate of [1, 4, 6]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const runs: Run[] = [];
  for (let i = 0; i < n; i++) runs.push((await page.evaluate('once()')) as Run);
  const r = runs[0]!;
  console.log(`\nslowed ${rate} times: other work ${Math.round(middle(runs.map((x) => x.before)))} ms before, ${Math.round(middle(runs.map((x) => x.after)))} ms after; ${r.jobs.length} searches, the longest ${Math.round(Math.max(...r.jobs.map((j) => j.ms)))} ms`);
  for (const workers of [1, 2, 3]) print(`  ${workers} at once`, runs.map((x) => shared(x, workers)));
}
await browser.close();
await vite.close();
