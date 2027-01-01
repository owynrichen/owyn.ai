// Performance of the page (docs/architecture/performance.md): `npm run perf` builds it, serves it (code defaults, no
// secrets) and measures each tier on WebGPU and WebGL, at a phone's and a desktop's size, in Chrome on this machine.
//   npm run perf -- [frames] [load] [change] [profile]      (all of them without a name)
// CASES=<regex over "size renderer tier look"> runs some; BASE=http://... measures a server that is already running;
// OUT=<dir> for perf.json and summary.md (default: the system's temp dir); SECONDS=5 per timing. Clay skin, no pictures
// are saved. Frame times are with the frame rate uncapped; CPU, memory and pass times with it capped to the display.
// `profile` needs the source files, so it runs on a dev server (DEV=http://..., else one is started).
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright-core';
import { cpuParts, frameStats, overBudget, table, type Measured, type Tier } from '../tools/perf/lib.ts';

const what = process.argv.slice(2);
const wants = (k: string) => !what.length || what.includes(k);
const out = process.env.OUT ?? join(tmpdir(), `owyn-perf-${new Date().toISOString().slice(0, 16).replaceAll(':', '')}`);
const SECONDS = Number(process.env.SECONDS ?? 5);
const only = new RegExp(process.env.CASES ?? '');
mkdirSync(out, { recursive: true });
const probe = readFileSync(new URL('../tools/perf/probe.js', import.meta.url), 'utf8');

const SIZES: Record<string, BrowserContextOptions> = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
};
const RENDERERS = ['webgpu', 'webgl'];
const TIERS: Tier[] = ['high', 'mid', 'low'];
/** name -> what is in the address; `talk` also has him answer */
const LOOKS: Record<string, string> = {
  plain: '',
  talking: '',
  'long hair and beard': 'hairlength=10&beardlength=2',
  'royal, cloth': 'scene=royal&framing=full&style=off',
  'bridge, fire': 'scene=bridge&framing=full&style=off',
  circus: 'scene=circus&framing=full&style=off',
  'oil (Rembrandt corner)': 'scene=rembrandt&style=oil',
  'state portrait': 'scene=royal&style=portrait',
  watercolour: 'scene=rembrandt&style=watercolour',
};
const quiet = 'debug=1&camera=0&windviz=0&camdebug=0&expressions=0&mic=off&styles=1&styleguard=0&clay=skin&nosw=1';

let base = process.env.BASE ?? '';
const children: ChildProcess[] = [];
async function serve(cmd: string, args: string[], env: Record<string, string>, url: string) {
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: 'ignore', detached: true });
  children.push(child);
  for (let i = 0; i < 120; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return url;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no server at ${url}`);
}

const launch = (uncapped = false) =>
  chromium.launch({
    executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required', '--disable-dawn-features=timestamp_quantization', ...(uncapped ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [])],
  });

type Send = (m: object | Buffer) => void;
const RATE = 16000;
/** he answers: 30 s of a swelling tone with a mouth shape every 90 ms */
function answer(send: Send) {
  const seconds = 30;
  const pcm = Buffer.alloc(RATE * seconds * 2);
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(7000 * Math.sin((2 * Math.PI * 170 * i) / RATE) * (0.6 + 0.4 * Math.sin(i / 900))), i * 2);
  const shapes = ['aa', 'O', 'PP', 'E', 'FF', 'SS', 'I', 'U', 'nn', 'kk'];
  const text = 'Well, that is a long story, and I am happy to tell all of it.';
  send({ type: 'reply.text.delta', text });
  send({ type: 'reply.text.done', text });
  send({ type: 'audio.start', mimeType: 'audio/pcm', sampleRate: RATE });
  send({ type: 'visemes', items: Array.from({ length: Math.floor(seconds / 0.09) }, (_, i) => ({ t: i * 0.09, viseme: `viseme_${shapes[i % shapes.length]}`, weight: 1 })) });
  send(pcm);
  send({ type: 'turn.end', reason: 'complete' });
}

type Debug = {
  __owynStats(): { renderer: string; drawCalls: number; triangles: number; pixelRatio: number; shading: string; body: string; cloth: string };
  __perf: { biggest(n?: number): object[]; buffers: number; textures: number; pipelines: number; syncPipelines: number; syncMs: number; programs: number; programMs: number; shown: number; longest: number; over50: number; passes: Record<string, { ms: number; n: number }> | null };
};

/** the page with a stand-in for the server */
async function open(browser: Browser, size: string, renderer: string, query: string, from = base) {
  const context = await browser.newContext(SIZES[size]);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`${size} ${renderer} ${query}: ${String(e).slice(0, 300)}`));
  await page.addInitScript({ content: probe });
  let send: Send = () => {};
  await page.route('**/api/config', (r) => r.fulfill({ json: { voice: {} } }));
  await page.route('**/api/models', (r) => r.fulfill({ json: { models: [] } }));
  await page.routeWebSocket(/\/ws$/, (ws) => {
    send = (m) => ws.send(Buffer.isBuffer(m) ? m : JSON.stringify(m));
    ws.onMessage((m) => {
      if (typeof m !== 'string') return;
      const got = JSON.parse(m) as { type: string };
      if (got.type === 'session.start') send({ type: 'session.ready', protocol: 3, sessionId: 'perf' });
      if (got.type === 'text.input') answer(send);
    });
  });
  await page.goto(`${from}/?${quiet}&renderer=${renderer}&${query}`);
  await page.addStyleTag({ content: '.debug, .camera-debug-link, .toast { visibility: hidden !important; }' });
  return { page, context, send: (m: object) => send(m) };
}

async function ready(page: Page, query: string) {
  await page.waitForFunction(() => /on|none/.test((window as unknown as Debug).__owynStats?.().body), null, { timeout: 120_000 });
  await page.waitForFunction(() => (window as unknown as Debug).__owynStats().drawCalls > 8, null, { timeout: 60_000 });
  const style = /style=(?!off)(\w+)/.exec(query);
  if (style) await page.waitForFunction(() => (window as unknown as { __owynStyles: { state(): { k: number } } }).__owynStyles.state().k === 1, null, { timeout: 90_000 });
  await page.waitForTimeout(5000);
}

/** the start button, then a question typed in the panel: he answers for 30 s */
async function talk(page: Page) {
  await page.click('#start-btn:not([disabled])', { timeout: 60_000 });
  await page.keyboard.press('`');
  await page.fill('#user-input', 'tell me a story');
  await page.press('#user-input', 'Enter');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (window as unknown as { __owyn: { state: string } }).__owyn.state === 'speaking', null, { timeout: 30_000 });
  await page.waitForTimeout(1500);
}

const gaps = (page: Page, ms: number) =>
  page.evaluate(
    (time) =>
      new Promise<number[]>((done) => {
        const all: number[] = [];
        let last = performance.now();
        const end = last + time;
        const tick = () => {
          const now = performance.now();
          all.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick);
          else done(all.slice(1));
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );

const MB = (b: number) => Math.round(b / 1e5) / 10;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const results: Record<string, unknown> = { at: new Date().toISOString(), load: loadavg(), seconds: SECONDS };
const save = () => writeFileSync(join(out, 'perf.json'), JSON.stringify(results, null, 2));
const report: string[] = [];
const say = (title: string, head: string[], rows: Array<Array<string | number>>) => {
  const text = `## ${title}\n\n${table(head, rows)}\n`;
  report.push(text);
  console.log(`\n${text}`);
  writeFileSync(join(out, 'summary.md'), report.join('\n'));
};

function cases(looks: string[]) {
  return Object.keys(SIZES).flatMap((size) =>
    RENDERERS.flatMap((renderer) =>
      TIERS.flatMap((tier) => looks.map((look) => ({ size, renderer, tier, look, query: `tier=${tier}&${LOOKS[look]}` }))),
    ),
  ).filter((c) => only.test(`${c.size} ${c.renderer} ${c.tier} ${c.look}`));
}

try {
  if (!base && (wants('frames') || wants('load') || wants('change'))) {
    execFileSync('npx', ['vite', 'build'], { stdio: 'ignore' });
    base = await serve('npx', ['tsx', 'server/src/main.ts'], { PORT: process.env.PERF_PORT ?? '4160', STATIC_DIR: 'dist' }, `http://127.0.0.1:${process.env.PERF_PORT ?? '4160'}`);
  }

  if (wants('frames')) {
    const rows: Array<Record<string, unknown>> = (results.frames = []) as never;
    const fast = await launch(true), capped = await launch();
    for (const c of cases(Object.keys(LOOKS))) {
      try {
        const a = await open(fast, c.size, c.renderer, c.query);
        await ready(a.page, c.query);
        if (c.look === 'talking') await talk(a.page);
        const frames = frameStats(await gaps(a.page, SECONDS * 1000));
        await a.context.close();

        const b = await open(capped, c.size, c.renderer, c.query);
        await ready(b.page, c.query);
        if (c.look === 'talking') await talk(b.page);
        const cdp = await b.context.newCDPSession(b.page);
        await cdp.send('Performance.enable');
        const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
        const before = await metrics();
        const drawn = await gaps(b.page, SECONDS * 1000);
        const after = await metrics();
        const per = (k: string) => ((after[k]! - before[k]!) * 1000) / drawn.length;
        await b.page.evaluate(() => ((window as unknown as Debug).__perf.passes = {}));
        const sampled = (await gaps(b.page, 1500)).length;
        await b.page.waitForTimeout(200);
        const { passes, stats, held, biggest } = await b.page.evaluate(() => {
          const w = window as unknown as Debug;
          const p = w.__perf.passes!;
          w.__perf.passes = null;
          return { passes: p, stats: w.__owynStats(), held: { ...w.__perf, passes: null }, biggest: w.__perf.biggest() };
        });
        await cdp.send('HeapProfiler.collectGarbage');
        const heap = (await cdp.send('Runtime.getHeapUsage')).usedSize;
        await b.context.close();
        const gpuPasses = Object.fromEntries(Object.entries(passes).map(([k, v]) => [k, { msPerFrame: round(v.ms / Math.max(1, sampled), 2), passesPerFrame: round(v.n / Math.max(1, sampled), 2) }]));
        const m: Measured & Record<string, unknown> = {
          ...c,
          got: stats.renderer,
          shading: stats.shading,
          cloth: stats.cloth,
          pixelRatio: stats.pixelRatio,
          frames,
          p95: frames.p95,
          fps: round(1000 / frames.mean),
          capped: frameStats(drawn),
          cpu: round(per('TaskDuration'), 2),
          script: round(per('ScriptDuration'), 2),
          drawCalls: stats.drawCalls,
          triangles: stats.triangles,
          buffersMB: MB(held.buffers),
          texturesMB: MB(held.textures),
          gpuMB: MB(held.buffers + held.textures),
          heapMB: MB(heap),
          biggest,
          gpuPasses,
          gpuPassMs: round(Object.values(gpuPasses).reduce((s, p) => s + p.msPerFrame, 0), 2),
          loadavg: loadavg()[0],
        };
        m.over = overBudget({ ...m, shownMs: undefined, loadMB: undefined });
        rows.push(m);
        console.log(`${c.size} ${c.renderer} ${c.tier} ${c.look}: ${round(frames.mean)} / ${round(frames.p95)} ms, cpu ${m.cpu} ms, ${m.drawCalls} calls, ${m.triangles} tris, ${m.gpuMB} MB, load ${round(loadavg()[0]!)}`);
        save();
      } catch (e) {
        console.log(`${c.size} ${c.renderer} ${c.tier} ${c.look}: failed: ${String(e).slice(0, 300)}`);
      }
    }
    await fast.close();
    await capped.close();
    say(
      'Frames',
      ['size', 'renderer', 'tier', 'look', 'frame mean', 'p95', 'p99', '> 50 ms', 'capped p95', 'capped > 50 ms', 'CPU ms', 'GPU pass ms', 'calls', 'triangles', 'buffers MB', 'textures MB', 'heap MB', 'over budget'],
      rows.map((r) => {
        const f = r.frames as ReturnType<typeof frameStats>;
        return [r.size, r.renderer, r.tier, r.look, round(f.mean), round(f.p95), round(f.p99), f.over50, round((r.capped as ReturnType<typeof frameStats>).p95), (r.capped as ReturnType<typeof frameStats>).over50, r.cpu, r.got === 'webgpu' ? r.gpuPassMs : '-', r.drawCalls, r.triangles, r.buffersMB, r.texturesMB, r.heapMB, (r.over as string[]).join('; ')] as Array<string | number>;
      }),
    );
  }

  if (wants('load')) {
    const rows: Array<Record<string, unknown>> = (results.load_ = []) as never;
    const browser = await launch();
    const slow = [false, true];
    for (const c of cases(['plain'])) {
      // a mid phone stand-in: the processor at a quarter, a 20 Mbit line
      for (const throttled of c.size === 'phone' && c.tier !== 'high' ? slow : [false]) {
        const context = await browser.newContext(SIZES[c.size]);
        const page = await context.newPage();
        await page.addInitScript({ content: probe });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        let bytes = 0;
        const files: Record<string, number> = {}, names = new Map<string, string>();
        cdp.on('Network.responseReceived', (e) => names.set(e.requestId, new URL(e.response.url).pathname));
        cdp.on('Network.loadingFinished', (e) => {
          bytes += e.encodedDataLength;
          files[names.get(e.requestId) ?? '?'] = e.encodedDataLength;
        });
        if (throttled) {
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
          await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 20e6 / 8, uploadThroughput: 5e6 / 8 });
        }
        await page.goto(`${base}/?debug=1&camera=0&windviz=0&camdebug=0&mic=off&clay=skin&nosw=1&renderer=${c.renderer}&tier=${c.tier}`);
        await page.waitForFunction(() => /on|none/.test((window as unknown as Debug).__owynStats?.().body), null, { timeout: 180_000 });
        const bodyAt = await page.evaluate(() => performance.now());
        await page.waitForTimeout(6000);
        const p = await page.evaluate(() => ({ ...(window as unknown as Debug).__perf, passes: null }));
        await context.close();
        rows.push({ ...c, throttled, shownMs: Math.round(p.shown), bodyMs: Math.round(bodyAt), loadMB: MB(bytes), files, longest: Math.round(p.longest), blockedMs: Math.round(p.over50), pipelines: p.pipelines, syncPipelines: p.syncPipelines, programs: p.programs, programWaitMs: Math.round(p.programMs), over: overBudget({ tier: c.tier, loadMB: MB(bytes), shownMs: throttled ? undefined : p.shown }) });
        save();
      }
    }
    await browser.close();
    say(
      'Start (no cache)',
      ['size', 'renderer', 'tier', 'CPU/4 and 20 Mbit', 'first drawn ms', 'body on ms', 'downloaded MB', 'longest frame ms', 'in frames > 50 ms', 'pipelines / programs', 'of them built in a frame', 'over budget'],
      rows.map((r) => [r.size, r.renderer, r.tier, r.throttled ? 'yes' : '', r.shownMs, r.bodyMs, r.loadMB, r.longest, r.blockedMs, (r.pipelines as number) || (r.programs as number), r.syncPipelines, (r.over as string[]).join('; ')] as Array<string | number>),
    );
  }

  if (wants('change')) {
    const rows: Array<Record<string, unknown>> = (results.change = []) as never;
    const browser = await launch();
    for (const c of cases(['plain']).filter((x) => x.tier !== 'low')) {
      const { page, context, send } = await open(browser, c.size, c.renderer, `${c.query}&style=off`);
      await page.click('#start-btn:not([disabled])', { timeout: 120_000 });
      await ready(page, '');
      const changes: Array<[string, object]> = [['to circus', { room: 'circus' }], ['to royal', { room: 'royal' }], ['to bridge', { room: 'bridge' }], ['back to default', { room: 'default' }], ['hair long', { hair: 3 }], ['beard full', { beard: 2 }]];
      for (const [name, change] of changes) {
        const measured = gaps(page, 5000);
        await page.waitForTimeout(200);
        send({ type: 'ui.command', command: 'scene', change });
        const f = frameStats(await measured);
        // what the fade hides is not seen: gaps while the canvas is see-through don't show (client.md)
        rows.push({ ...c, change: name, p95: f.p95, p99: f.p99, over50: f.over50, worst: Math.round(f.p99) });
        await page.waitForTimeout(2500);
      }
      await context.close();
      save();
    }
    await browser.close();
    say('Changes of room, hair and beard (5 s from asking)', ['size', 'renderer', 'tier', 'change', 'p95 ms', 'p99 ms', 'frames > 50 ms'], rows.map((r) => [r.size, r.renderer, r.tier, r.change, round(r.p95 as number), round(r.p99 as number), r.over50] as Array<string | number>));
  }

  if (wants('profile')) {
    const dev = process.env.DEV ?? (await serve('npx', ['vite', '--port', '4161', '--strictPort', '--host', '127.0.0.1'], {}, 'http://127.0.0.1:4161'));
    const rows: Array<Record<string, unknown>> = (results.profile = []) as never;
    const browser = await launch();
    for (const c of cases(['talking', 'long hair and beard', 'royal, cloth', 'bridge, fire', 'circus']).filter((x) => x.size === 'phone' && x.tier !== 'low')) {
      const { page, context } = await open(browser, c.size, c.renderer, c.query, dev);
      await ready(page, c.query);
      if (c.look === 'talking') await talk(page);
      const cdp = await context.newCDPSession(page);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
      await cdp.send('Profiler.start');
      const frames = (await gaps(page, SECONDS * 1000)).length;
      const { profile } = await cdp.send('Profiler.stop');
      await context.close();
      const parts = Object.fromEntries(Object.entries(cpuParts(profile as never)).map(([k, v]) => [k, round(v / frames, 2)]));
      rows.push({ ...c, parts });
      save();
    }
    await browser.close();
    const names = [...new Set(rows.flatMap((r) => Object.keys(r.parts as object)))].sort();
    say('CPU per frame by part (ms; dev server, so a little over the built page)', ['renderer', 'tier', 'look', ...names], rows.map((r) => [r.renderer, r.tier, r.look, ...names.map((n) => (r.parts as Record<string, number>)[n] ?? 0)] as Array<string | number>));
  }
  console.log(`\nwritten to ${out}`);
} finally {
  for (const c of children) process.kill(-c.pid!, 'SIGTERM');
}
