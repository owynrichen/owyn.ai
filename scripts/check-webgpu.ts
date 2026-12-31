// The page under ?renderer=webgpu against WebGL (docs/architecture/client.md "WebGPU port"): the same moments pixel by
// pixel, frame time per tier with the frame rate uncapped, how the start goes, and GPU memory. Clay skin throughout.
//   npx tsx scripts/check-webgpu.ts <http://dev-server> <out dir> [looks] [time] [start] [live] [memory] [fallback] [fade] [grow]
// CASES=<part of a name> runs some of the looks or timings; PAIR=webgl,webgl compares WebGL with itself, for what differs from run to run. Pictures are of Owyn: keep them out of git.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { PNG } from 'pngjs';
import { STYLE_IDS } from '../shared/styles';

const [base = 'http://127.0.0.1:5173', out = 'webgpu-shots', ...what] = process.argv.slice(2);
const wants = (k: string) => !what.length || what.includes(k);
mkdirSync(out, { recursive: true });
const launch = (args: string[] = []) => chromium.launch({ executablePath: process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--enable-unsafe-webgpu', ...args] });
type Debug = {
  __owynStats(): { renderer: string; body: string; wear: string; fps: number; drawCalls: number };
  __owynPose(w: Record<string, number> | null, view?: object): void;
  __owynSettings: { set(k: string, v: unknown): void };
  __owynStyles: { state(): { k: number; wanted: string | null } };
};
const quiet = 'debug=1&camera=0&windviz=0&camdebug=0&expressions=0&mic=off&styles=1&styleguard=0&clay=skin&nosw=1';
const url = (renderer: string, q: string) => `${base}/?${quiet}&renderer=${renderer}&${q}`;

/** tsx names the functions handed to the page with a helper the page lacks */
const NAMES = 'window.__name = (f) => f';
const said = new Set<string>();
function watch(page: Page, name: string) {
  const say = (text: string) => !said.has(name + text) && said.add(name + text) && console.log(`${name}: ${text}`);
  page.on('pageerror', (e) => say(String(e).slice(0, 400)));
  page.on('console', (m) => /error|warn/.test(m.type()) && !/Failed to load|WebSocket|ERR_|index count of 0/.test(m.text()) && say(m.text().slice(0, 700)));
}
async function ready(page: Page, styled = false) {
  await page.evaluate(NAMES);
  await page.waitForFunction(() => /on|none/.test((window as unknown as Debug).__owynStats?.().body) || location.search.includes('body=0'), null, { timeout: 90_000 });
  // (WebGPU keeps the last picture until its pipelines are ready)
  await page.waitForFunction(() => (window as unknown as Debug).__owynStats().drawCalls > 8, null, { timeout: 30_000 });
  if (styled) await page.waitForFunction(() => (window as unknown as Debug).__owynStyles.state().k === 1, null, { timeout: 60_000 });
  await page.waitForTimeout(4000);
  await page.addStyleTag({ content: 'body > canvas, .intro, .debug, .camera-debug-link, .settings-link, .toast { display: none !important; }' });
}

const POSE = { jawOpen: 0.25, mouthSmileLeft: 0.4, mouthSmileRight: 0.4, browInnerUp: 0.3 };
/** name -> what is in the address */
const LOOKS: Record<string, string> = {
  'plain high': 'tier=high', 'plain mid': 'tier=mid', 'plain low': 'tier=low',
  'long hair': 'tier=high&hairlength=10', 'clown': 'tier=high&outfit=clown&wig=clown&facepaint=1&rednose=1',
  'full length': 'tier=high&framing=full', 'cloth seated': 'tier=high&framing=full&scene=royal&style=off',
  'room study': 'tier=high&scene=study&style=off', 'room rembrandt': 'tier=high&scene=rembrandt&style=off', 'room bridge': 'tier=high&scene=bridge&style=off&framing=full', 'room circus': 'tier=high&scene=circus&style=off',
  'style oil mid': 'tier=mid&scene=rembrandt&style=oil', 'style oil low': 'tier=low&scene=rembrandt&style=oil', 'style silent no room': 'tier=high&style=silent',
  // every style, in the Rembrandt corner
  ...Object.fromEntries(STYLE_IDS.map((id) => [`style ${id}`, `tier=high&scene=rembrandt&style=${id}`])),
};

/** one row: mean difference, pixels off by more than 8, mean shift per channel; and the difference as a picture */
function compare(name: string, [a, b]: [PNG, PNG]) {
  const map = new PNG({ width: a.width, height: a.height });
  let sum = 0, over8 = 0;
  const shift = [0, 0, 0], n = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = [0, 1, 2].map((c) => b.data[i + c]! - a.data[i + c]!), most = Math.max(...d.map(Math.abs));
    d.forEach((v, c) => (shift[c]! += v / n));
    sum += most;
    if (most > 8) over8++;
    map.data.set([...d.map((v) => Math.max(0, Math.min(255, 128 + 4 * v))), 255], i);
  }
  writeFileSync(`${out}/${name.replaceAll(' ', '-')}-diff.png`, PNG.sync.write(map));
  console.log(`| ${name} | ${(sum / n).toFixed(2)} | ${((100 * over8) / n).toFixed(1)} % | ${shift.map((v) => v.toFixed(2)).join(' / ')} |`);
}

if (wants('looks')) {
  const browser = await launch();
  for (const [name, q] of Object.entries(LOOKS).filter(([n]) => n.includes(process.env.CASES ?? ''))) {
    const shots: PNG[] = [];
    for (const [i, renderer] of (process.env.PAIR ?? 'webgl,webgpu').split(',').entries()) {
      const page = await browser.newPage({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 1.5 });
      watch(page, `${name} ${renderer}`);
      await page.goto(url(renderer, `motion=reduce&${q}`));
      await ready(page, name.startsWith('style'));
      await page.evaluate((w) => (window as unknown as Debug).__owynPose(w), POSE);
      await page.waitForTimeout(1200);
      const got = await page.evaluate(() => (window as unknown as Debug).__owynStats().renderer);
      if (got !== renderer) console.log(`${name}: asked for ${renderer}, got ${got}`);
      const png = await page.screenshot({ path: `${out}/${name.replaceAll(' ', '-')}-${i ? 'b' : 'a'}-${renderer}.png` });
      shots.push(PNG.sync.read(png));
      await page.close();
    }
    compare(name, shots as [PNG, PNG]);
  }
  await browser.close();
}
if (wants('time'))
  for (const [size, viewport, scale] of [['phone 390x844 @1.5', { width: 390, height: 844 }, 1.5], ['desktop 1440x900 @2', { width: 1440, height: 900 }, 2]] as const)
    for (const [look, q] of Object.entries({ plain: 'style=off', oil: 'scene=rembrandt&style=oil', silent: 'scene=rembrandt&style=silent' }))
      for (const tier of ['high', 'mid', 'low'].filter((t) => `${size} ${look} ${t}`.includes(process.env.CASES ?? ''))) {
        const ms: string[] = [];
        for (const [i, renderer] of (process.env.PAIR ?? 'webgl,webgpu').split(',').entries()) {
          const browser = await launch(['--disable-frame-rate-limit', '--disable-gpu-vsync']);
          const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
          watch(page, `${look} ${tier} ${renderer}`);
          await page.goto(url(renderer, `tier=${tier}&${q}`));
          await ready(page, look !== 'plain');
          const t = await page.evaluate(async () => {
            const gaps: number[] = [];
            let last = performance.now();
            const end = last + 5000;
            while (last < end) {
              const now = await new Promise<number>((r) => requestAnimationFrame(() => r(performance.now())));
              gaps.push(now - last);
              last = now;
            }
            gaps.sort((x, y) => x - y);
            return { mean: gaps.reduce((x, y) => x + y, 0) / gaps.length, p95: gaps[Math.floor(gaps.length * 0.95)]! };
          });
          ms[i] = `${t.mean.toFixed(1)} (${t.p95.toFixed(1)})`;
          await browser.close();
        }
        console.log(`| ${size} | ${look} | ${tier} | ${ms[0]} | ${ms[1]} |`);
      }

if (wants('start'))
  for (const renderer of ['webgl', 'webgpu', 'webgl', 'webgpu']) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5 });
    await page.addInitScript(NAMES);
    await page.addInitScript(() => {
      const w = window as unknown as { __gaps: Array<[number, number]>; __shown: number };
      w.__gaps = [];
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        if (now - last > 50) w.__gaps.push([Math.round(last), Math.round(now - last)]);
        last = now;
        if (!w.__shown && (window as unknown as Debug).__owynStats?.().drawCalls > 8) w.__shown = Math.round(now);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.goto(url(renderer, 'tier=mid&scene=rembrandt&style=off'));
    await ready(page);
    const got = await page.evaluate(() => {
      const w = window as unknown as { __gaps: Array<[number, number]>; __shown: number };
      return { shown: w.__shown, longest: Math.max(...w.__gaps.map((g) => g[1])), total: w.__gaps.reduce((s, g) => s + g[1], 0), gaps: w.__gaps, heap: Math.round(((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize) / 1e6) };
    });
    console.log(`${renderer}: drawn at ${got.shown} ms, longest frame ${got.longest} ms, frames over 50 ms ${got.total} ms in all, JS heap ${got.heap} MB; ${got.gaps.map((g) => g.join('+')).join(' ')}`);
    await browser.close();
  }

// dressed, moved and resized while running, then compared
if (wants('live')) {
  const browser = await launch();
  const shots: PNG[] = [];
  for (const renderer of ['webgl', 'webgpu']) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
    watch(page, `live ${renderer}`);
    await page.goto(url(renderer, 'motion=reduce&tier=high'));
    await ready(page);
    for (const [k, v] of [['outfit', 'suit'], ['scene', 'study'], ['hairLength', 9], ['facepaint', 1], ['scene', 'circus'], ['style', 'silent'], ['style', 'off'], ['outfit', 'flight'], ['facepaint', 0], ['soot', 0.6], ['framing', 'full'], ['scene', 'hangar'], ['framing', 'bust'], ['hairLength', 1]] as const) {
      await page.evaluate(([key, value]) => (window as unknown as Debug).__owynSettings.set(key!, value), [k, v] as [string, unknown]);
      await page.waitForTimeout(1500);
    }
    await page.setViewportSize({ width: 600, height: 800 });
    await page.waitForTimeout(6000);
    await page.evaluate((w) => (window as unknown as Debug).__owynPose(w), POSE);
    await page.waitForTimeout(1500);
    shots.push(PNG.sync.read(await page.screenshot({ path: `${out}/live-${renderer}.png` })));
    await page.close();
  }
  compare('live changes', shots as [PNG, PNG]);
  await browser.close();
}

// what the graphics process holds (macOS `footprint`)
if (wants('memory'))
  for (const q of ['tier=mid&style=off', 'tier=high&style=off', 'tier=high&scene=rembrandt&style=oil'])
    for (const renderer of ['webgl', 'webgpu']) {
      const browser = await launch();
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
      await page.goto(url(renderer, q));
      await ready(page);
      await page.waitForTimeout(5000);
      const { processInfo } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getProcessInfo');
      const of = (type: string) => processInfo.filter((p) => p.type === type).map((p) => /Footprint: ([\d.]+ \w+)/.exec(execFileSync('footprint', [String(p.id)], { encoding: 'utf8' }))?.[1]).join(' + ');
      console.log(`${q} ${renderer}: graphics process ${of('GPU')}, page ${of('renderer')}`);
      await browser.close();
    }

if (wants('fallback')) {
  const browser = await launch();
  const cases: Array<[string, () => void]> = [
    ['no navigator.gpu (in-app browsers)', () => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined })],
    ['no adapter', () => ((navigator as unknown as { gpu: { requestAdapter: unknown } }).gpu.requestAdapter = async () => null)],
    ['adapter that throws', () => ((navigator as unknown as { gpu: { requestAdapter: unknown } }).gpu.requestAdapter = async () => { throw new Error('no'); })],
    ['device refused', () => ((window as unknown as { GPUAdapter: { prototype: { requestDevice: unknown } } }).GPUAdapter.prototype.requestDevice = async () => { throw new Error('no'); })],
  ];
  for (const [name, init] of cases) {
    const page = await browser.newPage();
    await page.addInitScript(NAMES);
    await page.addInitScript(init);
    await page.goto(url('webgpu', 'tier=mid'));
    await ready(page);
    console.log(`${name}: ${await page.evaluate(() => (window as unknown as Debug).__owynStats().renderer)}`);
    await page.close();
  }
  const page = await browser.newPage();
  await page.goto(url('webgpu', 'tier=mid'));
  await ready(page);
  await Promise.all([page.waitForURL(/renderer=webgl(&|$)/), page.evaluate(() => (window as unknown as { __owynGpu: { fail(): void } }).__owynGpu.fail())]);
  await ready(page);
  console.log(`device lost while running: ${await page.evaluate(() => (window as unknown as Debug).__owynStats().renderer)}`);
  await browser.close();
}

/** the page with a stand-in for the server, started, on a phone-sized screen; `ask` is a change asked for by voice */
async function talking(page: Page, renderer: string, q: string) {
  let send: (m: object) => void = () => {};
  await page.route('**/api/config', (r) => r.fulfill({ json: { voice: {} } }));
  await page.route('**/api/models', (r) => r.fulfill({ json: { models: [] } }));
  await page.routeWebSocket(/\/ws$/, (ws) => {
    send = (m) => ws.send(JSON.stringify(m));
    ws.onMessage((m) => typeof m === 'string' && JSON.parse(m).type === 'session.start' && send({ type: 'session.ready', protocol: 3, sessionId: 'check' }));
  });
  await page.goto(url(renderer, q));
  await page.click('#start-btn:not([disabled])', { timeout: 90_000 });
  await ready(page);
  await page.addStyleTag({ content: 'body > *:not(#app), #app > *:not(:has(canvas.avatar-canvas)):not(canvas) { visibility: hidden !important; } html, body, #app { background: #000 !important; }' });
  return (change: object) => send({ type: 'ui.command', command: 'scene', change });
}
const SLOW = Number(process.env.SLOW ?? 4); // times slower the processor is made
const PIPELINE = Number(process.env.PIPELINE ?? SLOW * 100); // ms a WebGPU pipeline takes to build, on top
const slowGpu = (ms: number) => {
  const P = (window as unknown as { GPUDevice?: { prototype: { createRenderPipelineAsync(d: unknown): Promise<unknown> } } }).GPUDevice?.prototype;
  const real = P?.createRenderPipelineAsync;
  if (P && real) P.createRenderPipelineAsync = async function (d) {
    const made = real.call(this, d); // (three uses `d` again)
    await new Promise((r) => setTimeout(r, ms));
    return made;
  };
};

// what is really on the screen while a room changes: the browser's own pictures of the page, each told apart by its colours
if (wants('fade'))
  for (const renderer of (process.env.PAIR ?? 'webgl,webgpu').split(',')) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5 });
    watch(page, `fade ${renderer}`);
    await page.addInitScript(slowGpu, PIPELINE);
    const ask = await talking(page, renderer, 'tier=mid&scene=study&style=off');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
    let frames: Array<{ t: number; png: PNG }> = [];
    cdp.on('Page.screencastFrame', (f) => {
      frames.push({ t: f.metadata.timestamp! * 1000, png: PNG.sync.read(Buffer.from(f.data, 'base64')) });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await page.evaluate(() => {
      const c = document.querySelector<HTMLElement>('canvas.avatar-canvas')!, log: Array<[number, string]> = [];
      Object.assign(window, { __fades: log });
      new MutationObserver(() => log.at(-1)?.[1] !== c.style.opacity && log.push([Date.now(), c.style.opacity])).observe(c, { attributes: true, attributeFilter: ['style'] });
    });
    for (const change of [{ room: 'circus' }, { room: 'study' }, { room: 'default' }, { room: 'bridge' }, { wear: { outfit: 'suit' } }]) {
      frames = [];
      await page.evaluate(() => void ((window as unknown as { __fades: unknown[] }).__fades.length = 0));
      await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 195, maxHeight: 422 });
      await page.waitForTimeout(500);
      ask(change);
      await page.waitForFunction(() => (window as unknown as { __fades: Array<[number, string]> }).__fades.at(-1)?.[1] === '1', null, { timeout: 60_000 });
      await page.waitForTimeout(6000);
      await cdp.send('Page.stopScreencast');
      const fades = await page.evaluate(() => (window as unknown as { __fades: Array<[number, string]> }).__fades);
      const out = fades[0]![0], back = fades.at(-1)![0];
      // the room above his shoulders, clothes below his chin: his head moves by itself
      const part = (p: PNG) => ('room' in change ? p.data.subarray(0, p.width * Math.round(p.height * 0.2) * 4) : p.data.subarray(p.width * Math.round(p.height * 0.75) * 4));
      const before = part(frames.filter((f) => f.t < out).at(-1)!.png), after = part(frames.at(-1)!.png);
      /** how alike two pictures are, whatever the brightness (1 = the same) */
      const like = (a: Buffer, b: Buffer) => {
        let ab = 0, aa = 0, bb = 0;
        for (let i = 0; i < a.length; i++) if (i % 4 < 3) (ab += a[i]! * b[i]!), (aa += a[i]! ** 2), (bb += b[i]! ** 2);
        return ab / Math.sqrt(aa * bb || 1);
      };
      const light = (a: Buffer) => a.reduce((s, v, i) => (i % 4 < 3 ? s + v : s), 0) / (0.75 * a.length);
      const old = frames.filter((f) => f.t > back && light(part(f.png)) > light(after) * 0.1 && like(part(f.png), before) > Math.max(0.97, like(part(f.png), after)));
      console.log(`${renderer} ${JSON.stringify(change)}: hidden for ${back - out} ms; after that the old picture for ${old.length ? Math.round(old.at(-1)!.t - back) : 0} ms (${old.length} of ${frames.filter((f) => f.t > back).length} pictures; old and new ${like(before, after).toFixed(3)} alike)`);
    }
    await browser.close();
  }

// frame times while hair and beard grow and are trimmed
if (wants('grow'))
  for (const renderer of (process.env.PAIR ?? 'webgl,webgpu').split(',')) {
    const browser = await launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5 });
    watch(page, `grow ${renderer}`);
    const ask = await talking(page, renderer, `tier=${process.env.TIER ?? 'mid'}&style=off`);
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: SLOW });
    for (const change of [{ beard: 1 }, { beard: 2 }, { hair: 1 }, { hair: 2 }, { hair: 3 }, { hair: 0 }, { hair: 3 }, { hair: 0, beard: 0 }]) {
      const measured = page.evaluate(async () => {
        const gaps: number[] = [];
        let last = performance.now();
        const end = last + 4500;
        while (last < end) {
          const now = await new Promise<number>((r) => requestAnimationFrame(() => r(performance.now())));
          gaps.push(now - last);
          last = now;
        }
        gaps.sort((x, y) => y - x);
        return { worst: gaps.slice(0, 4).map(Math.round), over: Math.round(gaps.filter((g) => g > 50).reduce((x, y) => x + y, 0)), mean: 4500 / gaps.length };
      });
      await page.waitForTimeout(300);
      ask(change);
      const m = await measured;
      console.log(`${renderer} ${JSON.stringify(change)}: longest frames ${m.worst.join(', ')} ms; over 50 ms ${m.over} ms in all; mean ${m.mean.toFixed(1)} ms`);
    }
    await browser.close();
  }
