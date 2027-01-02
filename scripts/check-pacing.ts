// How evenly he moves (docs/architecture/performance.md, "Frame pacing"): the page in Playwright's WebKit at an iPhone's
// size, long hair on the mid tier, and for each picture drawn when it was started, when the graphics chip was done with it and the
// time his movement was worked out for. Clay skin, numbers only.
//   npx tsx scripts/check-pacing.ts             (needs a built dist/)
// DIST=<dir> another build; BROWSER=chrome; RENDERER=webgl; SIZE=1000x1300; EXTRA=<query>; SECONDS=20; BUSY=<ms of work added to each frame>
import { spawn } from 'node:child_process';
import { loadavg } from 'node:os';
import { chromium, webkit } from 'playwright-core';
import { paceStats, type Drawn } from '../tools/perf/lib.ts';

const env = process.env, port = env.PORT_PACING ?? '4170';
const [width, height] = (env.SIZE ?? '440x796').split('x').map(Number) as [number, number];
const seconds = Number(env.SECONDS ?? 20);

/** runs in the page before its own code */
function watch(busy: number) {
  const w = window as unknown as { __drawn: Drawn[]; __calls: number[]; __owynStats?: () => { pace?: { clock: number } } };
  w.__drawn = [];
  w.__calls = [];
  let sent: null | (() => Promise<unknown>) = null;
  const queue = (globalThis as unknown as { GPUQueue?: { prototype: { submit(...a: unknown[]): void; onSubmittedWorkDone(): Promise<unknown> } } }).GPUQueue;
  if (queue) {
    const submit = queue.prototype.submit;
    queue.prototype.submit = function (...a) {
      sent = () => this.onSubmittedWorkDone();
      return submit.apply(this, a);
    };
  }
  for (const k of ['drawElements', 'drawElementsInstanced'] as const) {
    const was = WebGL2RenderingContext.prototype[k] as (...a: unknown[]) => void;
    (WebGL2RenderingContext.prototype as unknown as Record<string, unknown>)[k] = function (this: WebGL2RenderingContext, ...a: unknown[]) {
      sent ??= async () => {};
      return was.apply(this, a);
    };
  }
  const raf = window.requestAnimationFrame.bind(window);
  let seen = 0;
  window.requestAnimationFrame = (fn) =>
    raf((ts) => {
      const start = performance.now();
      if (ts !== seen) w.__calls.push((seen = ts));
      sent = null;
      fn(ts);
      if (!sent) return;
      if (busy) while (performance.now() - start < busy);
      const d: Drawn = { at: ts, start, end: performance.now(), done: 0, clock: (w.__owynStats?.().pace?.clock ?? start / 1000) * 1000 };
      w.__drawn.push(d);
      void (sent as () => Promise<unknown>)().then(() => (d.done = performance.now()));
    });
}

const server = spawn('npx', ['tsx', 'server/src/main.ts'], { env: { ...env, PORT: port, STATIC_DIR: env.DIST ?? 'dist' }, stdio: 'ignore', detached: true });
const base = `http://127.0.0.1:${port}`;
try {
  for (let i = 0; i < 120 && !(await fetch(base).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 500));
  const browser = env.BROWSER === 'chrome' ? await chromium.launch({ executablePath: env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] }) : await webkit.launch();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  page.on('pageerror', (e) => console.log('page error:', String(e).slice(0, 300)));
  await page.addInitScript({ content: `globalThis.__name = (f) => f; (${watch})(${Number(env.BUSY ?? 0)})` }); // (tsx names functions with a helper of its own)
  await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&expressions=0&mic=off&clay=skin&nosw=1&style=off&renderer=${env.RENDERER ?? 'webgpu'}&${env.EXTRA ?? 'hairlength=10'}`);
  await page.addStyleTag({ content: '.debug, .camera-debug-link, .toast { visibility: hidden !important; }' });
  type W = { __owynStats?: () => Record<string, unknown> & { body: string; drawCalls: number }; __drawn: Drawn[]; __calls: number[] };
  await page.waitForFunction(() => /on|none/.test((window as unknown as W).__owynStats?.().body ?? ''), null, { timeout: 180_000 });
  await page.waitForTimeout(12_000);
  await page.evaluate(() => { const w = window as unknown as W; w.__drawn.length = w.__calls.length = 0; });
  await page.waitForTimeout(seconds * 1000);
  const { drawn, calls, stats } = await page.evaluate(() => { const w = window as unknown as W; return { drawn: w.__drawn.filter((d) => d.done), calls: [...w.__calls], stats: w.__owynStats!() }; });
  await browser.close();
  console.log(JSON.stringify({ load: loadavg()[0]!.toFixed(1), size: `${width}x${height}`, stats, ...paceStats(drawn, calls) }, null, 1));
} finally {
  process.kill(-server.pid!, 'SIGTERM');
}
