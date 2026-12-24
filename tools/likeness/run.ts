// Likeness comparison suite: render the head GLB with the client's three.js loader at each photo's pose and
// score it against the photos. Usage (see docs/art/likeness-tests.md):
//   npm run art:likeness-test [-- --glb public/models/head.glb] [--photos data/art/likeness-photos.json] [--set <name>]
//                             [--run-id <id>] [--label <text>] [--no-history] [--size 768] [--hair-qa-only]
//                             [--realism] [--gpu] [--no-temporal] [--look beardLength:1,grey:0]
//   npm run art:likeness-test -- --compare <runA> <runB>
//   npm run art:likeness-test -- --rescore <run>   realism metrics again from a --realism run's stored renders
//   npm run art:likeness-test -- --setup [--realism]   create the Python env (~/.cache/owyn-ai) and fetch the model
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  aggregate, bandMasks, colorScores, enclosedKeyPx, hairScores, type HairNumbers, compare, edgeScore, eyeLineAngle, flatten, iou, landmarkScores, lightness, mouthScores, ovalMask,
  ssimMasked, type Img, type Pt,
} from './metrics';
import { hairQuality } from './hairqa-run';
import { realismRenders } from './realism-run';
import { makeSheet } from './sheet';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CACHE = path.join(os.homedir(), '.cache/owyn-ai');
const PY = process.env.OWYN_LIKENESS_PYTHON ?? path.join(CACHE, 'likeness-py/bin/python');
const TASK = process.env.OWYN_FACE_LANDMARKER ?? path.join(CACHE, 'face_landmarker.task');
const TASK_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const TASK_SHA = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';
// hair metrics (optional): MediaPipe Selfie Multiclass segmenter, Apache-2.0 (huggingface litert-community)
const SEG = process.env.OWYN_HAIR_SEGMENTER ?? path.join(CACHE, 'selfie_multiclass_256x256.tflite');
const SEG_URL = 'https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass/resolve/main/selfie_multiclass_256x256.tflite';
const SEG_SHA = 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0';
// realism metrics (--realism): torch, LPIPS (BSD-2), DISTS (MIT) in their own env, so the base suite stays small
const REAL_PY = process.env.OWYN_REALISM_PYTHON ?? path.join(CACHE, 'realism-py/bin/python');
const HISTORY = path.join(ROOT, 'data/art/likeness-history.jsonl');
const MOUTH_STATES: Record<string, Record<string, number>> = {
  closed: {}, jawOpen50: { jawOpen: 0.5 }, aa: { viseme_aa: 1 }, O: { viseme_O: 1 },
};
const PORT = Number(process.env.OWYN_LIKENESS_PORT ?? 5297);

const args = process.argv.slice(2);
const opt = (k: string, d?: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const sh = (cmd: string, a: string[]) => execFileSync(cmd, a, { env: { ...process.env, GLOG_minloglevel: '2', TF_CPP_MIN_LOG_LEVEL: '3' }, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 }).toString();
const sha256 = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sharePaths = () => JSON.parse(sh('node', [path.join(ROOT, 'tools/art-share.mjs'), 'paths'])).dev as Record<string, string>;
const readPng = (f: string): Img => {
  const p = PNG.sync.read(fs.readFileSync(f));
  return { w: p.width, h: p.height, data: p.data };
};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

async function setup() {
  fs.mkdirSync(CACHE, { recursive: true });
  if (!fs.existsSync(PY)) {
    const venv = path.join(CACHE, 'likeness-py');
    sh('uv', ['venv', '-q', '--python', '3.12', venv]);
    sh('uv', ['pip', 'install', '-q', '--python', path.join(venv, 'bin/python'), '-r', path.join(import.meta.dirname, 'requirements.txt')]);
  }
  if (!fs.existsSync(REAL_PY) && args.includes('--realism')) {
    const venv = path.join(CACHE, 'realism-py');
    sh('uv', ['venv', '-q', '--python', '3.12', venv]);
    sh('uv', ['pip', 'install', '-q', '--python', path.join(venv, 'bin/python'), '-r', path.join(import.meta.dirname, 'requirements-realism.txt')]);
  }
  if (!fs.existsSync(TASK)) {
    const buf = Buffer.from(await (await fetch(TASK_URL)).arrayBuffer());
    const got = createHash('sha256').update(buf).digest('hex');
    if (got !== TASK_SHA) throw new Error(`face_landmarker.task sha256 mismatch: ${got}`);
    fs.writeFileSync(TASK, buf);
  }
  if (!fs.existsSync(SEG)) {
    const buf = Buffer.from(await (await fetch(SEG_URL)).arrayBuffer());
    const got = createHash('sha256').update(buf).digest('hex');
    if (got !== SEG_SHA) throw new Error(`selfie_multiclass sha256 mismatch: ${got}`);
    fs.writeFileSync(SEG, buf);
  }
}

function findChrome() {
  if (process.env.OWYN_CHROME) return process.env.OWYN_CHROME;
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (fs.existsSync(mac)) return mac;
  for (const linux of ['/usr/bin/google-chrome', '/usr/bin/chromium']) if (fs.existsSync(linux)) return linux;
  throw new Error('no Chrome found: set OWYN_CHROME');
}

function printCompare(runA: string, runB: string) {
  const full = (id: string) => {
    const f = path.join(sharePaths().review!, 'likeness-tests', id, 'results.json');
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  };
  const [fa, fb] = [full(runA), full(runB)];
  if (fa && fb) {
    // same photos on both sides: a photo whose render had no face in one run is left out of both
    const common = Object.keys(fa.perPhoto).filter((k) => fa.perPhoto[k].metrics && fb.perPhoto[k]?.metrics);
    const agg = (r: any) => {
      const rows = common.map((k) => { const { eyeApertureRatio: _r, ...m } = r.perPhoto[k].metrics; return m; });
      const mouth = Object.fromEntries(Object.entries(r.aggregate as Record<string, number>).filter(([k]) => k.startsWith('mouth.')));
      return { ...aggregate(rows), ...mouth };
    };
    console.log(`photos compared: ${common.length} (common to both runs)`);
    return printDeltas(runA, runB, agg(fa), agg(fb));
  }
  const load = (id: string) => {
    const line = fs.readFileSync(HISTORY, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.runId === id);
    if (!line) throw new Error(`run ${id} not found`);
    return line.aggregate as Record<string, number>;
  };
  printDeltas(runA, runB, load(runA), load(runB));
}

function printDeltas(runA: string, runB: string, a: Record<string, number>, b: Record<string, number>) {
  const d = compare(a, b);
  console.log(`${'metric'.padEnd(34)} ${runA.slice(0, 22).padStart(22)} ${runB.slice(0, 22).padStart(22)}   delta     rel  status`);
  for (const x of d)
    console.log(`${x.key.padEnd(34)} ${x.a.toFixed(4).padStart(22)} ${x.b.toFixed(4).padStart(22)} ${(x.delta >= 0 ? '+' : '') + x.delta.toFixed(4)} ${(100 * x.rel).toFixed(1).padStart(6)}%  ${x.status}`);
  const reg = d.filter((x) => x.status === 'REGRESSION');
  console.log(reg.length ? `\n${reg.length} regression(s): ${reg.map((x) => x.key).join(', ')}` : '\nno regressions');
  if (reg.length) process.exitCode = 1;
}

/** Re-runs realism.py on a run's stored renders (after a metric changed) and updates its results.json. */
function rescore(id: string) {
  const out = path.join(sharePaths().review!, 'likeness-tests', id);
  const file = path.join(out, 'results.json');
  const res = JSON.parse(fs.readFileSync(file, 'utf8'));
  const real = realismMetrics(path.join(out, 'work/realism-in.json'), out);
  for (const k of Object.keys(res.aggregate)) if (k.startsWith('real.')) delete res.aggregate[k];
  Object.assign(res.aggregate, real);
  writeJson(file, res);
}

function realismMetrics(input: string, out: string): Record<string, number> {
  sh(REAL_PY, [path.join(import.meta.dirname, 'realism.py'), input, path.join(out, 'realism.json'), path.join(CACHE, 'realism-photos.json')]);
  return JSON.parse(fs.readFileSync(path.join(out, 'realism.json'), 'utf8')).metrics;
}

async function main() {
  if (args.includes('--setup')) return void (await setup());
  const ci = args.indexOf('--compare');
  if (ci >= 0) return printCompare(args[ci + 1]!, args[ci + 2]!);
  const ri = args.indexOf('--rescore');
  if (ri >= 0) return rescore(args[ri + 1]!);
  if (!fs.existsSync(PY) || !fs.existsSync(TASK) || (args.includes('--realism') && !fs.existsSync(REAL_PY))) await setup();

  const glb = path.resolve(opt('glb', path.join(ROOT, 'public/models/head.glb'))!);
  const size = Number(opt('size', '768'));
  const shading = opt('shading', 'v1')!; // v1: glTF materials; v2: the client's skin shader; site: v2 + the site's lights
  if (!['v1', 'v2', 'site'].includes(shading)) throw new Error('--shading v1|v2|site');
  const share = sharePaths();
  const cfg = JSON.parse(fs.readFileSync(path.resolve(opt('photos', path.join(ROOT, 'data/art/likeness-photos.json'))!), 'utf8'));
  const setName = opt('set', cfg.default)!;
  const set = cfg.sets[setName];
  const hash = sha256(glb);
  const glbName = path.basename(glb, '.glb');
  const runId = opt('run-id', `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${glbName}-${hash.slice(0, 8)}`)!;
  const out = path.join(share.review!, 'likeness-tests', runId);
  const work = path.join(out, 'work');
  fs.mkdirSync(path.join(out, 'sheets'), { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  console.log(`run ${runId}  glb ${glb}  sha256 ${hash.slice(0, 12)}  set ${setName}`);

  // 1. photos: detect, crop, intrinsics (Python, offline)
  const photoList = set.photos.map((p: string) => path.join(share.root!, set.dir, p));
  fs.writeFileSync(path.join(work, 'photo-list.json'), JSON.stringify({ photos: photoList, default_focal35: set.default_focal35 ?? 26 }));
  const mp = path.join(import.meta.dirname, 'mp.py');
  sh(PY, [mp, 'photos', path.join(work, 'photo-list.json'), work, TASK, String(size)]);
  const photos: Record<string, any> = JSON.parse(fs.readFileSync(path.join(work, 'photos.json'), 'utf8'));
  const skipped = Object.keys(photos).filter((k) => !photos[k].face);
  for (const k of skipped) delete photos[k];
  console.log(`photos: ${Object.keys(photos).length} with a face, skipped ${skipped.length}`);

  // 2. renderer: Vite serves the client code, headless Chrome draws it
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false, root: ROOT, logLevel: 'error', server: { port: PORT, strictPort: true, host: '127.0.0.1' },
    plugins: [{
      name: 'likeness-glb',
      configureServer(s) {
        s.middlewares.use('/__glb', (_req, res) => {
          res.setHeader('content-type', 'model/gltf-binary');
          res.end(fs.readFileSync(glb));
        });
      },
    }],
  });
  await server.listen();
  const { chromium } = await import('playwright-core');
  // SwiftShader (default) renders the same on every machine; --gpu is much faster, for loops on one machine
  const gpu = args.includes('--gpu');
  const browser = await chromium.launch({
    executablePath: findChrome(),
    args: gpu ? ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const t0 = Date.now();
  const lap = (what: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${what}`);
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page:', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/tools/likeness/render.html?shading=${shading}&off=${opt('skin-off', '')}&look=${opt('look', '')}`);
    await page.waitForFunction(() => (window as any).likeness?.ready, null, { timeout: 60000 });
    const info = await page.evaluate((u) => (window as any).likeness.load(u), '/__glb');
    const render = async (view: object, file: string) => {
      const url: string = await page.evaluate((v) => (window as any).likeness.render(v), view);
      fs.writeFileSync(file, Buffer.from(url.split(',')[1]!, 'base64'));
    };

    // 3. model landmarks in 3D: render front + both 3/4s, detect, raycast the landmark pixels onto the mesh
    const [mn, mx] = [info.min as number[], info.max as number[]];
    const c = [(mn[0]! + mx[0]!) / 2, mn[1]! + 0.62 * (mx[1]! - mn[1]!), (mn[2]! + mx[2]!) / 2];
    const camView = (yawDeg: number) => {
      const a = (yawDeg * Math.PI) / 180, d = 0.6;
      const C = [c[0]! + d * Math.sin(a), c[1]!, c[2]! + d * Math.cos(a)];
      const fwd = [-Math.sin(a), 0, -Math.cos(a)], right = [Math.cos(a), 0, -Math.sin(a)], down = [0, -1, 0];
      const R = [right, down, fwd];
      const t = R.map((r) => -(r[0]! * C[0]! + r[1]! * C[1]! + r[2]! * C[2]!));
      return { w: size, h: size, fullW: size, fullH: size, offX: 0, offY: 0, fy: (size * d) / 0.3, R, t };
    };
    // close-up on the mouth centre m from yaw/pitch (pitch > 0: camera above), for the mouth-hole check
    const mouthView = (m: number[], yawDeg: number, pitchDeg: number) => {
      const a = (yawDeg * Math.PI) / 180, e = (pitchDeg * Math.PI) / 180, d = 0.4;
      const fwd = [-Math.sin(a) * Math.cos(e), -Math.sin(e), -Math.cos(a) * Math.cos(e)];
      const C = m.map((x, i) => x - d * fwd[i]!);
      const right = [Math.cos(a), 0, -Math.sin(a)];
      const down = [fwd[1]! * right[2]! - fwd[2]! * right[1]!, fwd[2]! * right[0]! - fwd[0]! * right[2]!, fwd[0]! * right[1]! - fwd[1]! * right[0]!];
      const R = [right, down, fwd];
      const t = R.map((r) => -(r[0]! * C[0]! + r[1]! * C[1]! + r[2]! * C[2]!));
      return { w: 384, h: 384, fullW: 384, fullH: 384, offX: 0, offY: 0, fy: (384 * d) / 0.09, R, t };
    };
    const yaws = [0, 30, -30];
    const files = yaws.map((y) => path.join(work, `model_${y}.png`));
    for (let i = 0; i < yaws.length; i++) await render(camView(yaws[i]!), files[i]!);
    await render({ ...camView(0), clay: true }, path.join(work, 'model_0_clay.png')); // safe for agents to view
    sh(PY, [mp, 'detect', writeJson(path.join(work, 'model-list.json'), files), path.join(work, 'model-lm.json'), TASK]);
    const modelLm: Record<string, Pt[] | null> = JSON.parse(fs.readFileSync(path.join(work, 'model-lm.json'), 'utf8'));
    const model3d: Array<number[] | null> = new Array(478).fill(null);
    for (let i = 0; i < yaws.length; i++) {
      const lm = modelLm[files[i]!];
      if (!lm) { console.warn(`no face on model render yaw ${yaws[i]}`); continue; }
      const hits: Array<number[] | null> = await page.evaluate(([v, p]) => (window as any).likeness.raycast(v, p), [camView(yaws[i]!), lm] as const);
      hits.forEach((h, k) => { if (h && !model3d[k]) model3d[k] = h; });
    }
    if (!model3d[1]) throw new Error('model landmarks not found (no face detected on the front render)');
    // clay skin with the real (synthetic-texture) hair, lashes and eye bands: safe for agents to view (hair review)
    await render({ ...camView(0), clayHair: true }, path.join(work, 'clayhair_0.png'));
    await render({ ...camView(30), clayHair: true }, path.join(work, 'clayhair_30.png'));
    for (const [nm, ids, yaw, pitch] of [['eyes', [168], 0, 5], ['eyes30', [159], 30, 5], ['mouth', [0, 17], 0, 0], ['mouth30', [0, 17], 30, 0]] as const) {
      const pts = ids.map((k) => model3d[k]).filter((q): q is number[] => !!q);
      if (!pts.length) continue;
      const mc = [0, 1, 2].map((i) => pts.reduce((acc, q) => acc + q[i]!, 0) / pts.length);
      await render({ ...mouthView(mc, yaw, pitch), w: 768, h: 768, fullW: 768, fullH: 768, fy: (768 * 0.4) / 0.09, clayHair: true }, path.join(work, `clayhair-${nm}.png`));
    }
    // hair quality (owyn-9ah.42): coverage uniformity, highlights, sparkle, sideburns, flicker; renders only
    const hairQa = await hairQuality({ render, readPng, camView, model3d, work, frames: args.includes('--no-temporal') ? 0 : undefined });
    if (args.includes('--hair-qa-only')) {
      writeJson(path.join(out, 'hairqa.json'), { runId, glb: path.basename(glb), glbSha256: hash, hairQa });
      console.log(Object.entries(hairQa).map(([k, v]) => `${k.padEnd(34)} ${v}`).join('\n'));
      return;
    }

    lap('hair quality done');

    // 4. pose per photo (PnP on rigid landmarks), render textured + clay at that camera
    writeJson(path.join(work, 'pnp-in.json'), { model: model3d, photos });
    sh(PY, [mp, 'pnp', path.join(work, 'pnp-in.json'), path.join(work, 'pnp.json')]);
    const poses: Record<string, any> = JSON.parse(fs.readFileSync(path.join(work, 'pnp.json'), 'utf8'));
    const rlist: string[] = [];
    for (const [name, ph] of Object.entries(photos)) {
      // open-mouth photos are rendered with their own MediaPipe (ARKit-named) blendshapes so the mouths match
      const morphs = (ph.blend?.jawOpen ?? 0) > 0.25 ? ph.blend : undefined;
      const view = { ...ph.view, R: poses[name].R, t: poses[name].t, morphs };
      await render(view, path.join(work, `${name}_render.png`));
      await render({ ...view, clay: true }, path.join(work, `${name}_clay.png`));
      rlist.push(path.join(work, `${name}_render.png`));
    }
    // open-mouth states (the photos are closed-mouth): rendered at the most frontal photo's camera
    const frontName = Object.keys(photos).sort((a, b) => Math.abs(poses[a].yaw_deg) - Math.abs(poses[b].yaw_deg))[0]!;
    const frontView = { ...photos[frontName].view, R: poses[frontName].R, t: poses[frontName].t };
    for (const [state, morphs] of Object.entries(MOUTH_STATES)) {
      await render({ ...frontView, morphs }, path.join(work, `open-${state}_render.png`));
      await render({ ...frontView, morphs, clay: true }, path.join(work, `open-${state}_clay.png`));
      rlist.push(path.join(work, `open-${state}_render.png`));
    }
    // background through the back of the mouth: open-mouth states at +-15/30 deg yaw against magenta, enclosed magenta
    // pixels in a box around the mouth (rest-pose lip corners/midpoints, extended down for the jaw), hair hidden (far-cheek
    // beard cards would otherwise fill the hole); clay copies are safe to view
    const hole: Record<string, number> = {};
    {
      const lip = [61, 291, 0, 17].map((k) => model3d[k]).filter((p): p is number[] => !!p);
      for (const [state, morphs] of Object.entries(MOUTH_STATES)) {
        if (state === 'closed' || lip.length < 4) continue;
        let n = 0;
        const mc = [0, 1, 2].map((i) => lip.reduce((acc, p) => acc + p[i]!, 0) / lip.length);
        for (const [yaw, pitch] of [-30, -15, 15, 30].flatMap((y) => [[y, -10], [y, 10]] as const)) {
          const v = { ...mouthView(mc, yaw, pitch), morphs, background: 0xff00ff, hideHair: true, cullHeadBack: true };
          const uv = lip.map((p) => {
            const q = v.R.map((r, i) => r[0]! * p[0]! + r[1]! * p[1]! + r[2]! * p[2]! + v.t[i]!);
            return [(v.fy * q[0]!) / q[2]! + v.w / 2, (v.fy * q[1]!) / q[2]! + v.h / 2];
          });
          const xs = uv.map((q) => q[0]!), ys = uv.map((q) => q[1]!);
          const mw = Math.max(...xs) - Math.min(...xs);
          const box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys) - 0.05 * mw, Math.max(...xs), Math.max(...ys) + 0.5 * mw];
          const f = path.join(work, `hole-${state}_${yaw}_${pitch}.png`);
          await render(v, f);
          await render({ ...v, clay: true }, path.join(work, `hole-${state}_${yaw}_${pitch}_clay.png`));
          n += enclosedKeyPx(readPng(f), box);
        }
        hole[`mouth.${state}.holePx`] = n;
      }
    }
    sh(PY, [mp, 'detect', writeJson(path.join(work, 'render-list.json'), rlist), path.join(work, 'render-lm.json'), TASK]);
    const renderLm: Record<string, Pt[] | null> = JSON.parse(fs.readFileSync(path.join(work, 'render-lm.json'), 'utf8'));

    lap('suite renders done');
    // realism (owyn-9ah.61): texture, colour, beard and perceptual statistics against the photos (realism.py)
    let real: Record<string, number> = {};
    if (args.includes('--realism')) {
      const sitePage = await browser.newPage();
      sitePage.on('pageerror', (e) => console.error('site page:', e.message));
      await sitePage.goto(`http://127.0.0.1:${PORT}/tools/likeness/render.html?shading=site&look=${opt('look', '')}`);
      await sitePage.waitForFunction(() => (window as any).likeness?.ready, null, { timeout: 60000 });
      await sitePage.evaluate((u) => (window as any).likeness.load(u), '/__glb');
      const site = async (view: object, file: string) => {
        const url: string = await sitePage.evaluate((v) => (window as any).likeness.render(v), view);
        fs.writeFileSync(file, Buffer.from(url.split(',')[1]!, 'base64'));
      };
      const man = await realismRenders({
        render, site, skinPoints: (v, p) => page.evaluate(([a, b]) => (window as any).likeness.skinPoints(a, b), [v, p] as const), model3d, photos, poses, work,
      });
      lap('realism renders done');
      const head = await page.evaluate(() => (window as any).likeness.headStats());
      const input = writeJson(path.join(work, 'realism-in.json'), {
        ...man, head, photoDir: path.join(share.root!, set.dir), photoFiles: set.photos,
        renderLm: Object.fromEntries(Object.keys(photos).map((n) => [n, renderLm[path.join(work, `${n}_render.png`)] ?? null])),
      });
      real = realismMetrics(input, out);
      lap('realism metrics done');
    }

    // hair numbers (hairline vs head top, beard patch coverage) on photo crops and renders: tools/likeness/hair.py
    let hair: Record<string, HairNumbers | null> = {};
    try {
      const list = Object.entries(photos).flatMap(([n, ph]) => [path.join(work, ph.crop), path.join(work, `${n}_render.png`)]);
      sh(PY, [path.join(import.meta.dirname, 'hair.py'), 'render', writeJson(path.join(work, 'hair-list.json'), list), path.join(work, 'hair.json'), TASK, SEG]);
      hair = JSON.parse(fs.readFileSync(path.join(work, 'hair.json'), 'utf8')).per;
    } catch (e) {
      console.warn('hair metrics skipped:', (e as Error).message);
    }

    // 5. metrics + sheets
    const perPhoto: Record<string, any> = {};
    const rows: Array<Record<string, number>> = [];
    for (const [name, ph] of Object.entries(photos)) {
      const rLm = renderLm[path.join(work, `${name}_render.png`)];
      const pose = poses[name];
      if (!rLm) { perPhoto[name] = { error: 'no face detected on render', pose }; continue; }
      const pLm: Pt[] = ph.lm;
      const photo = readPng(path.join(work, ph.crop)), rimg = readPng(path.join(work, `${name}_render.png`));
      const blink = Math.max(ph.blend?.eyeBlinkLeft ?? 0, ph.blend?.eyeBlinkRight ?? 0);
      const lmS = landmarkScores(pLm, rLm, { skipEyes: blink > 0.4 });
      const { w, h } = photo;
      const Lp = lightness(photo), Lr = lightness(rimg);
      const ap = eyeLineAngle(pLm), ar = eyeLineAngle(rLm);
      const edge = (k: 'upperLip' | 'lids') => edgeScore(Lr, br[k], ar, Lp, bp[k], ap, w);
      const bp = bandMasks(w, h, pLm), br = bandMasks(w, h, rLm);
      const pOval = ovalMask(w, h, pLm), rOval = ovalMask(w, h, rLm);
      const metrics = {
        nme: lmS.nme,
        region: lmS.regions,
        ...(lmS.apertureErr !== null ? { eyeApertureErr: lmS.apertureErr, eyeApertureRatio: lmS.apertureRatio! } : {}),
        ovalIou: iou(pOval, rOval),
        color: colorScores(photo, pLm, rimg, rLm),
        edge: {
          upperLip: edge('upperLip').hardEdge,
          lids: blink > 0.4 ? undefined : edge('lids').hardEdge,
        },
        ssim: ssimMasked(Lp, Lr, w, h, pOval),
        hair: hairScores(hair[ph.crop] ?? null, hair[`${name}_render.png`] ?? null) ?? undefined,
      };
      const flat = flatten(metrics);
      // eyeApertureRatio is informative (1 = same opening), not better/worse by direction: keep it out of aggregates
      const { eyeApertureRatio: _ratio, ...scored } = flat;
      rows.push(scored);
      perPhoto[name] = {
        metrics: Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, r4(v)])),
        pose: { yawDeg: r4(pose.yaw_deg), distM: r4(pose.dist_m), pnpRmsPx: r4(pose.rms_px) },
        blink: r4(blink), focal35: ph.f35,
        edgeRaw: { upperLip: edge('upperLip'), lids: edge('lids') },
      };
      const clay = readPng(path.join(work, `${name}_clay.png`));
      fs.writeFileSync(path.join(out, 'sheets', `${name}.png`), makeSheet(photo, rimg, clay, rLm, lmS.perPoint, pLm));
    }
    // open-mouth metrics: lip colour continuity into the opening (render only) + mustache-band edge vs the photo
    const mouth: Record<string, number> = {};
    {
      const ph = photos[frontName];
      const photo = readPng(path.join(work, ph.crop));
      const pLm: Pt[] = ph.lm;
      const Lp = lightness(photo), bp = bandMasks(photo.w, photo.h, pLm);
      for (const state of Object.keys(MOUTH_STATES)) {
        const f = path.join(work, `open-${state}_render.png`);
        const rLm = renderLm[f];
        if (!rLm) { console.warn(`open-mouth ${state}: no face on render`); continue; }
        const img = readPng(f);
        const m = mouthScores(img, rLm);
        if (m) for (const [k, v] of Object.entries(m)) mouth[`mouth.${state}.${k}`] = v;
        const br = bandMasks(img.w, img.h, rLm);
        mouth[`mouth.${state}.upperLipEdge`] = edgeScore(lightness(img), br.upperLip, eyeLineAngle(rLm), Lp, bp.upperLip, eyeLineAngle(pLm), img.w).hardEdge;
        const clay = readPng(path.join(work, `open-${state}_clay.png`));
        fs.writeFileSync(path.join(out, 'sheets', `open-${state}.png`), makeSheet(photo, img, clay, rLm, [], pLm));
      }
    }
    const agg = Object.fromEntries(Object.entries({ ...aggregate(rows), ...mouth, ...hole, ...hairQa, ...real }).map(([k, v]) => [k, r4(v)]));
    const result = {
      runId, date: new Date().toISOString(), label: opt('label', glbName), glb: path.basename(glb), glbSha256: hash,
      photoSet: setName, shading, skinOff: opt('skin-off', ''), look: opt('look', ''), photos: rows.length, skipped, renderer: `three.js via src/head.ts, headless Chrome (${gpu ? 'GPU' : 'SwiftShader'})`,
      aggregate: agg, mouthPhoto: frontName, perPhoto,
    };
    writeJson(path.join(out, 'results.json'), result);
    if (!args.includes('--no-history')) {
      const { perPhoto: _p, skipped: _s, mouthPhoto: _m, ...hist } = result;
      fs.appendFileSync(HISTORY, JSON.stringify(hist) + '\n');
    }
    console.log(Object.entries(agg).map(([k, v]) => `${k.padEnd(28)} ${v}`).join('\n'));
    console.log(`\nresults: ${path.join(out, 'results.json')}\nsheets:  ${path.join(out, 'sheets')}/`);
  } finally {
    await browser.close();
    await server.close();
  }
}

function writeJson(f: string, v: unknown) {
  fs.writeFileSync(f, JSON.stringify(v));
  return f;
}

await main();
