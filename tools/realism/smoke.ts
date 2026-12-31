// CI realism smoke (owyn-9ah.70; docs/art/realism-loop.md "CI smoke"): every committed head in clay, in headless
// Chrome with SwiftShader, against data/art/realism-baseline.json. No photos, no Python, no share. The head's skin
// texture is removed before anything loads it (glb.ts), so the images are safe to upload from a public repo.
//   npm run realism:smoke [-- --out <dir>]      exit 1 on a regression beyond the noise band
//   npm run realism:baseline                    measure and rewrite the baseline (commit it with the change)
//   npm run realism:baseline -- --from <results.json>   adopt the numbers of a CI run's artifact instead
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { PNG } from 'pngjs';
import { createServer } from 'vite';
import { isHeadModel } from '../../shared/models.ts';
import { hairQuality } from '../likeness/hairqa-run';
import type { Img } from '../likeness/metrics';
import { mouthHoles } from '../likeness/mouthholes';
import { FIXED_VIEWS, headCentre, lookView, type RealView } from '../likeness/realism-run';
import { DEFAULT_LIPSYNC, rigOf } from '../../src/lipsync.ts';
import { PROFILES } from '../../src/lipprofile.ts';
import { ALIGNMENTS, type Alignments } from '../lipsync/align.ts';
import { decodeAll, findChrome, loadClips } from '../lipsync/audio.ts';
import { loadMeshes } from '../lipsync/geom.ts';
import { loadLandmarks } from '../lipsync/landmarks.ts';
import { envelopeRms, measureClip, simulate, summarise } from '../lipsync/eval.ts';
import { chinFront, closeUp, parallaxHeight, silhouette, type FixedShot, type Parallax } from './beard';
import { compare, table } from './compare';
import { stripPhotoTextures } from './glb';

const ROOT = path.resolve(import.meta.dirname, '../..');
export const BASELINE = path.join(ROOT, 'data/art/realism-baseline.json');
export const ANCHORS = path.join(ROOT, 'data/art/realism-anchors.json');
const SIZE = 768;
const PX = 900;
const SWIFTSHADER = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

type Numbers = Record<string, number>;
type Baseline = Record<string, { sha256: string; numbers: Numbers }>;
type Anchors = { vertexCount: number; vertex: Record<string, number> };

const readPng = (f: string): Img => {
  const p = PNG.sync.read(fs.readFileSync(f));
  return { w: p.width, h: p.height, data: p.data };
};

/** Vite serving the client; `/__glb` and the app's default head are the head under test, without its photo textures. */
export async function serve(glb: () => Buffer) {
  const server = await createServer({
    root: ROOT, logLevel: 'silent', server: { port: Number(process.env.OWYN_REALISM_PORT ?? 5298), host: '127.0.0.1', hmr: false, watch: null }, // (an edit must not reload a page being measured)
    plugins: [{
      name: 'realism-glb',
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          const url = (req.url ?? '').split('?')[0];
          if (url !== '/__glb' && url !== '/models/head.glb') return next();
          res.setHeader('content-type', 'model/gltf-binary');
          res.end(glb());
        });
      },
    }],
  });
  await server.listen();
  return { server, url: server.resolvedUrls!.local[0]! };
}

const SHADER_ERROR = /THREE\.WebGLProgram|Shader Error|WebGL.*(INVALID|error)/i;

function watch(page: Page, errors: string[]) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (SHADER_ERROR.test(m.text()) && m.type() !== 'log') errors.push(m.text().slice(0, 2000)); });
}

export async function renderPage(browser: Browser, url: string, shading: string, errors: string[]) {
  const page = await browser.newPage();
  watch(page, errors);
  await page.goto(`${url}tools/likeness/render.html?shading=${shading}`);
  await page.waitForFunction(() => (window as any).likeness?.ready, null, { timeout: 120000 });
  const info = await page.evaluate(() => (window as any).likeness.load('/__glb'));
  const render = async (view: object, file: string) => {
    const data: string = await page.evaluate((v) => (window as any).likeness.render(v), view);
    fs.writeFileSync(file, Buffer.from(data.split(',')[1]!, 'base64'));
  };
  return { page, render, info: info as { min: number[]; max: number[] } };
}

/** The client itself with ?clay=skin: shader compile errors and a frame-rate sanity check. */
async function app(browser: Browser, url: string, errors: string[]) {
  const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
  watch(page, errors);
  const loaded = page.waitForEvent('console', { predicate: (m) => /morph targets/.test(m.text()), timeout: 120000 });
  // the fixed rig, not the default scene, so runs stay comparable
  await page.goto(`${url}?clay=skin&tier=high&preset=plain&body=0&renderer=webgl`);
  await loaded;
  await page.waitForTimeout(3000);
  // a string: tsx wraps named functions in a helper the page doesn't have
  const fps = await page.evaluate<number>(`new Promise((done) => {
    const t0 = performance.now();
    let n = 0;
    requestAnimationFrame(function tick() {
      const t = performance.now();
      n++;
      if (t - t0 < 5000) requestAnimationFrame(tick);
      else done((n * 1000) / (t - t0));
    });
  })`);
  await page.close();
  return Math.round(fps * 10) / 10;
}

async function renders(browser: Browser, url: string, work: string, errors: string[]): Promise<Numbers> {
  const anchors: Anchors = JSON.parse(fs.readFileSync(ANCHORS, 'utf8'));
  const { page, render, info } = await renderPage(browser, url, 'v2', errors);
  const ids = Object.keys(anchors.vertex).map(Number);
  const got: { count: number; points: number[][] } = await page.evaluate((v) => (window as any).likeness.vertices(v), ids.map((i) => anchors.vertex[i]!));
  if (got.count !== anchors.vertexCount) throw new Error(`head has ${got.count} vertices, the anchors are for ${anchors.vertexCount}: rerun tools/realism/anchors.ts`);
  const model3d: Array<number[] | null> = new Array(478).fill(null);
  ids.forEach((id, k) => (model3d[id] = got.points[k]!));
  // same vertex count, other order: the anchors would no longer be where their names say
  const [nose, chin, eyeR, eyeL] = [1, 152, 33, 263].map((i) => model3d[i]!);
  if (!(eyeR![0]! < nose![0]! && nose![0]! < eyeL![0]! && chin![1]! < nose![1]! && nose![2]! > eyeR![2]!)) throw new Error('anchors are not where expected on this head: rerun tools/realism/anchors.ts');

  const c = headCentre(info);
  const camView = (yaw: number) => lookView(c, yaw, 0, 0.3, SIZE);
  const project = (v: RealView, p: number[]) => {
    const q = v.R.map((r, i) => r[0]! * p[0]! + r[1]! * p[1]! + r[2]! * p[2]! + v.t[i]!);
    return [(v.fy * q[0]!) / q[2]! + v.w / 2, (v.fy * q[1]!) / q[2]! + v.h / 2];
  };
  const centre = (at: readonly number[]) => [0, 1, 2].map((i) => at.reduce((a, k) => a + model3d[k]![i]!, 0) / at.length);
  const out: Numbers = {};
  const put = (prefix: string, v: Numbers) => {
    for (const [k, x] of Object.entries(v)) if (Number.isFinite(x)) out[prefix + k] = Math.round(x * 1e4) / 1e4;
  };

  // the client's skin shader on the stripped head: it compiles, and what one frame costs
  await render(camView(0), path.join(work, 'skin-shader.png'));
  const stats: { calls: number; triangles: number } = await page.evaluate(() => (window as any).likeness.drawStats());
  put('render.', stats);
  put('', await hairQuality({ render, readPng, camView, model3d, work, frames: 0 }));
  put('', await mouthHoles({ render, readPng, model3d, work }));

  const site = await renderPage(browser, url, 'site', errors);
  const clay = async (v: RealView, name: string, r = render) => {
    const [a, b] = [path.join(work, `${name}_clayhair.png`), path.join(work, `${name}_claybald.png`)];
    await r({ ...v, clayHair: true }, a);
    await r({ ...v, clayHair: true, bald: true }, b);
    return { a: readPng(a), b: readPng(b) };
  };
  const fixed: Record<string, FixedShot> = {};
  const edges: Numbers[] = [], shadows: number[] = [];
  for (const [name, at, yaw, pitch, field] of FIXED_VIEWS) {
    if (!['profR', 'below', 'cu-beardedgeR', 'cu-beardedgeL', 'cu-mouth'].includes(name)) continue;
    const v = lookView(centre(at), yaw, pitch, field, PX);
    const mmPx = (field * 1000) / PX;
    fixed[name] = { ...(await clay(v, name)), mmPx, lm: model3d.map((p) => (p ? project(v, p) : null)) };
    if (!name.startsWith('cu-beard')) continue;
    edges.push(closeUp(fixed[name]!));
    const shadow = closeUp({ ...(await clay(v, `site-${name}`, site.render)), mmPx }).contactShadowDL;
    if (shadow !== undefined) shadows.push(shadow);
  }
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  put('beard.', Object.fromEntries([...new Set(edges.flatMap(Object.keys))].map((k) => [k, mean(edges.flatMap((e) => (k in e ? [e[k]!] : [])))])));
  if (shadows.length) put('beard.', { contactShadowDL: mean(shadows) });
  put('beard.', silhouette(fixed.profR!, 'profile'));
  put('beard.', silhouette(fixed.below!, 'below'));
  put('beard.front.', chinFront(fixed['cu-mouth']!));

  const views: Parallax[] = [];
  for (const [name, at, yaw] of [['front', [17, 152], 0], ['cheekR', [434, 397], 35], ['cheekL', [214, 172], -35]] as const) {
    const field = 0.08;
    const [a, b] = [-3, 3].map((d) => lookView(centre(at), yaw + d, 0, field, PX));
    const grid = Array.from({ length: 196 }, (_, i) => [(((i % 14) + 1) * PX) / 15, ((Math.floor(i / 14) + 1) * PX) / 15]);
    const skin: Array<number[] | null> = await page.evaluate(([v, p]) => (window as any).likeness.skinPoints(v, p), [a, grid] as const);
    const points = skin.flatMap((s) => {
      if (!s) return [];
      const p = s.slice(0, 3), up = p.map((x, i) => x + 0.001 * s[3 + i]!);
      return [[project(a!, p), project(b!, p), project(a!, up), project(b!, up)]];
    });
    const first = await clay(a!, `px-${name}-a`);
    const turned = path.join(work, `px-${name}-b_clayhair.png`);
    await render({ ...b, clayHair: true }, turned);
    views.push({ a: first.a, b: readPng(turned), bald: first.b, mmPx: (field * 1000) / PX, points });
  }
  put('beard.', parallaxHeight(views));
  await page.close();
  await site.page.close();
  return out;
}

async function lipSync(glb: string): Promise<Numbers> {
  const profile = PROFILES.owyn!;
  const align: Alignments = JSON.parse(fs.readFileSync(ALIGNMENTS, 'utf8'));
  const clips = loadClips().filter((c) => align[c.id]);
  const audio = await decodeAll(clips);
  const head = await loadLandmarks(glb);
  const keys = (await loadMeshes(glb)).get('head')!.morphTargetDictionary!;
  const o = { ...DEFAULT_LIPSYNC, ...profile.options, profile, rig: rigOf((k) => k in keys) };
  const rows = clips.map((c) => {
    const a = audio.get(c.id)!;
    return measureClip(simulate(c, a.pcm, a.rate, o, head.pose), align[c.id]!, envelopeRms(a.pcm, a.rate));
  });
  return Object.fromEntries(Object.entries(summarise(rows)).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [`lipsync.${k}`, v]));
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const update = args.includes('--update');
  const write = (b: Baseline) => fs.writeFileSync(BASELINE, JSON.stringify(b, null, 1) + '\n');
  const from = opt('--from');
  if (update && from) return write(JSON.parse(fs.readFileSync(from, 'utf8')));

  process.chdir(ROOT); // the lip-sync tools use paths from the repo root
  const heads = execFileSync('git', ['ls-files', ':(glob)public/models/*.glb']).toString().split('\n').filter((f) => f && isHeadModel(path.basename(f, '.glb')));
  if (!heads.length) throw new Error('no committed head in public/models');
  const out = path.resolve(opt('--out') ?? path.join(os.tmpdir(), 'owyn-realism'));
  const baseline: Baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
  let current: Buffer = Buffer.alloc(0);
  const { server, url } = await serve(() => current);
  const browser = await chromium.launch({ executablePath: findChrome(), args: SWIFTSHADER });
  const measured: Baseline = {};
  let failed = 0;
  try {
    for (const head of heads) {
      const t0 = Date.now();
      const lap = (what: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${head}: ${what}`);
      const bytes = fs.readFileSync(head);
      current = stripPhotoTextures(bytes);
      const work = path.join(out, path.basename(head, '.glb'));
      fs.mkdirSync(work, { recursive: true });
      const errors: string[] = [];
      const numbers = await renders(browser, url, work, errors);
      lap('clay renders measured');
      Object.assign(numbers, await lipSync(head));
      lap('lip sync measured');
      numbers['render.fps'] = await app(browser, url, errors);
      numbers['render.shaderErrors'] = errors.length;
      lap('client checked');
      if (errors.length) console.error(errors.join('\n'));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      measured[head] = { sha256, numbers };

      const base = baseline[head];
      const rows = compare(base?.numbers ?? {}, numbers);
      console.log(`\n${head} (sha256 ${sha256.slice(0, 12)})\n${table(rows)}\n`);
      if (update) continue;
      const bad = rows.filter((r) => r.status === 'FAIL');
      const problems = [
        ...(!base ? ['no baseline for this head'] : base.sha256 !== sha256 ? ['the head changed since its baseline was taken'] : []),
        ...(errors.length ? [`${errors.length} page or shader error(s)`] : []),
        ...bad.map((r) => `${r.key}: ${r.base ?? '-'} -> ${r.now ?? 'not measured'} (band ±${r.band ?? 0})`),
      ];
      const better = rows.filter((r) => r.status === 'improved');
      if (better.length) console.log(`improved beyond the band (tighten with npm run realism:baseline): ${better.map((r) => r.key).join(', ')}`);
      if (problems.length) console.error(`FAIL ${head}:\n  ${problems.join('\n  ')}\nIf this is intended, run npm run realism:baseline and commit data/art/realism-baseline.json.`);
      else console.log(`ok ${head}`);
      failed += problems.length;
    }
  } finally {
    await browser.close();
    await server.close();
  }
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(measured, null, 1) + '\n');
  console.log(`numbers and clay images: ${out}`);
  if (update) write(measured);
  else if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) await main();
