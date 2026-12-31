// The video overlay: a head does what Owyn does in one of his videos, at his pose and in his timing, over his picture;
// plus how far apart the two faces are, in numbers. Method, player and report: docs/architecture/lipsync-spec.md 5.3.
//   npm run overlay -- [--clips reading,expressions] [--heads b10,b9] [--profile owyn] [--seconds 10] [--record]
//                      [--nudge x,y,scale] [--focal <px>] [--out <dir>] [--config <clips.json>] [--report-only] [--clay]
//                      [--preset owyn|b9|video|mid] [--numbers]
//                      [--sample 2400] [--take <take.json>] [--at 17.87,20.3 [--stills <dir>]]
//   npx tsx tools/overlay/run.ts align <wav> <utterances.json> <out.json>    MFA for a recording cut into [start, end, text]
// --heads: b10 = head-owyn-b10.glb from the share, or a .glb path. --nudge: px right, px down, size factor, for every frame.
// --clay: a clay head in the pictures too (with a clip that isn't of Owyn, an agent may then look at the player).
// --record: write the averages to tools/lipsync/owyn-video.json, which tools/lipsync/eval.ts prints next to its metrics.
// --preset: with one of the head's built-in face-pull presets (src/pullpresets.ts), as a head of its own (<head>-<preset>).
// --numbers: only the clay measurement: no skin render, no video, and nothing written to the share.
// --sample: instead of measuring, writes how the overlay reads this many mouths on the head and on him
//   (~/.cache/owyn-ai/fit/overlay-<head>.json), which tools/lipsync/fit.ts fits with. Clay only.
// --take: a mirror-mode capture (docs/art/mirror-capture.md) instead of the two videos; `lips` then holds the head's own key for each
//   expression, full on. Its sentences come from ~/.cache/owyn-ai/overlay/capture.wav and .json (spec 5.3).
// --at: only these moments (s): what drives the head there and how far it moves, his beside ours. --stills: close-ups of them too,
//   clay (*-clay.png, an agent may look) and, unless --clay, in his skin (*-skin.png, for him).
// PRIVACY: the pictures show Owyn's face. They go to the share (review/video-overlay) and ~/.cache/owyn-ai/overlay only;
// agents read the printed numbers and never open them. MediaPipe measures clay renders of the head, not the textured ones.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { eyeLookMorphs } from '../../src/gaze.ts';
import { findChrome } from '../lipsync/audio.ts';
import { loadSpeech } from '../lipsync/fit.ts';
import { CACHE as FIT, corners, featuresOfOverlay, PYTHON, randomMouths, train, vectorOf } from '../lipsync/response.ts';
import { TAKES } from '../lipsync/takes.ts';
import type { Pulls } from '../../src/facepulls.ts';
import { builtins } from '../../src/pullpresets.ts';
import { reviewDir, root } from '../rating/share.ts';
import type { Take as Capture } from '../mirror/script.ts';
import { heldOf, takesOf } from './capture.ts';
import { driveCurves, driveLips, gazeOf, MODES, type Gaze, type Mode, type Take, type Weights } from './drive.ts';
import {
  byPhone, byTake, compare, dropMisreads, lift, liftAll, measure, MEASURE_NAMES, MEASURES, median, medianFace, MOUTH, movement, rank, restFrames, restShapes, type Camera, type Face, type Measures, type Pose, type Pt, type Span,
} from './measure.ts';
import { POINTS, type ClipData } from './player.ts';

const args = process.argv.slice(2);
const opt = (k: string, d = '') => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const KEEP = `${homedir()}/.cache/owyn-ai/overlay`;
const MFA = process.env.OWYN_MFA ?? `${homedir()}/.cache/owyn-ai/mamba/mfa/bin/mfa`;
const ffmpeg = process.env.FFMPEG ?? join(dirname(MFA), 'ffmpeg');
const clayOnly = args.includes('--clay');
const numbers = args.includes('--numbers');
const preset = opt('preset');
const FPS = 30;
const GRID: [number, number] = [4, 2];
const RECORD = 'tools/lipsync/owyn-video.json';
const face = (...a: string[]) => execFileSync(PYTHON, [join(root, 'tools/overlay/face.py'), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }).trim();
const json = <T>(f: string) => JSON.parse(readFileSync(f, 'utf8')) as T;
const save = (f: string, x: unknown) => (writeFileSync(f, JSON.stringify(x)), f);
const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');

type Clip = { id: string; title: string; video: string; alignment: string; wav: string; takes?: Take[]; capture?: Capture };
type Track = { w: number; h: number; t: number[]; lm: Face[]; bs: Array<Record<string, number> | null> };
type Entry = [number, number, string];

/** MFA on each utterance by itself, so noises and asides between them can't pull it off */
function align(wav: string, list: string, out: string) {
  const said = json<Entry[]>(list);
  const dir = mkdtempSync(join(tmpdir(), 'owyn-align-'));
  mkdirSync(join(dir, 'in'));
  said.forEach(([a, b, text], i) => {
    const n = `u${String(i).padStart(3, '0')}`;
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(a), '-to', String(b), '-i', wav, '-ar', '16000', '-ac', '1', join(dir, 'in', `${n}.wav`)]);
    writeFileSync(join(dir, 'in', `${n}.txt`), text);
  });
  execFileSync(MFA, ['align', join(dir, 'in'), 'english_us_arpa', 'english_us_arpa', join(dir, 'out'), '--output_format', 'json', '--clean', '--single_speaker', '--beam', '100', '--retry_beam', '400'],
    { stdio: 'ignore', env: { ...process.env, PATH: `${dirname(MFA)}:${process.env.PATH}` } });
  const tiers: Record<'phones' | 'words', { entries: Entry[] }> = { phones: { entries: [] }, words: { entries: [] } };
  const missing: string[] = [];
  said.forEach(([a], i) => {
    const f = join(dir, 'out', `u${String(i).padStart(3, '0')}.json`);
    if (!existsSync(f)) return void missing.push(String(i));
    const j = json<{ tiers: typeof tiers }>(f);
    for (const k of ['phones', 'words'] as const) tiers[k].entries.push(...j.tiers[k].entries.map(([s, e, p]): Entry => [s + a, e + a, p]));
  });
  save(out, { tiers });
  rmSync(dir, { recursive: true, force: true });
  console.log(`${said.length - missing.length}/${said.length} utterances aligned${missing.length ? `, not: ${missing.join(', ')}` : ''}`);
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Video overlay</title></head><body>
<script>window.OVERLAY = [];</script>
SCRIPTS
<script src="player.js"></script>
</body></html>
`;
/** index.html, and player.js bundled as a plain script: browsers refuse modules from disk */
async function writePlayer(out: string) {
  const media = readdirSync(join(out, 'media')).filter((f) => f.endsWith('.js'));
  // the newest head first, the reading before the expressions
  const order = (f: string) => (f.startsWith('reading') ? 0 : 1);
  media.sort((a, b) => order(a) - order(b) || b.localeCompare(a, 'en', { numeric: true }));
  const r = (await build({ configFile: false, root, logLevel: 'error', build: { write: false, lib: { entry: join(root, 'tools/overlay/main.ts'), formats: ['iife'], name: 'overlayPlayer' } } })) as unknown as Array<{ output: Array<{ code: string }> }>;
  writeFileSync(join(out, 'player.js'), r[0]!.output[0]!.code);
  writeFileSync(join(out, 'index.html'), PAGE.replace('SCRIPTS', media.map((f) => `<script src="media/${encodeURIComponent(f)}"></script>`).join('\n')));
}

type Page = { likeness: { load(u: string, p: Pulls): Promise<{ keys: string[] }>; render(v: object): string; raycast(v: object, p: Pt[]): Array<number[] | null>; eyeballs(): Array<{ c: number[]; r: number }>; ready: boolean } };

/** the head in the client's skin and hair, driven through tools/likeness/render.ts */
async function openHead(glb: string, pulls: Pulls) {
  const port = Number(process.env.OVERLAY_PORT ?? 8600);
  const server = await createServer({
    configFile: false, root, logLevel: 'error', server: { port, strictPort: true, host: '127.0.0.1', hmr: false, watch: null },
    plugins: [{ name: 'overlay-glb', configureServer(s) { s.middlewares.use('/__glb', (_q, res) => { res.setHeader('content-type', 'model/gltf-binary'); res.end(readFileSync(glb)); }); } }],
  });
  await server.listen();
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
  const load = async (shading: string) => {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page:', e.message));
    await page.goto(`http://127.0.0.1:${port}/tools/likeness/render.html?shading=${shading}&alpha=1`);
    await page.waitForFunction(() => (window as unknown as Page).likeness?.ready);
    return { page, info: await page.evaluate(([u, p]) => (window as unknown as Page).likeness.load(u, p), ['/__glb', pulls] as const) };
  };
  // the site's light for Owyn's eyes, even light for the measuring
  const site = numbers || (opt('at') && (clayOnly || !opt('stills'))) ? null : (await load('site')).page;
  const { page, info } = await load('v2');
  return {
    info,
    render: async (view: object, file: string, on: 'clay' | 'skin' = 'clay') => {
      const url = await (on === 'skin' ? site! : page).evaluate((v) => (window as unknown as Page).likeness.render(v), view);
      writeFileSync(file, Buffer.from(url.split(',')[1]!, 'base64'));
    },
    raycast: (v: object, p: Pt[]) => page.evaluate(([a, b]) => (window as unknown as Page).likeness.raycast(a as object, b as Pt[]), [v, p] as const),
    eyeballs: () => page.evaluate(() => (window as unknown as Page).likeness.eyeballs()),
    close: async () => { await browser.close(); await server.close(); },
  };
}
type Head = Awaited<ReturnType<typeof openHead>>;
/** what an agent may look at and MediaPipe measures: no skin texture, but brows and lashes (synthetic) and teeth */
const CLAY = { clayHair: true, clayMouth: true };

/** where MediaPipe's landmarks sit on the head (m): found on clay renders from the front and both sides */
async function landmarksOn(head: Head, dir: string): Promise<Array<number[] | null>> {
  const [l, r] = (await head.eyeballs()).map((e) => e.c) as [number[], number[]];
  const c = [(l[0]! + r[0]!) / 2, l[1]! - 0.03, l[2]!];
  const views = [0, 30, -30].map((deg) => {
    const a = (deg * Math.PI) / 180;
    const C = [c[0]! + 0.6 * Math.sin(a), c[1]!, c[2]! + 0.6 * Math.cos(a)];
    const R = [[Math.cos(a), 0, -Math.sin(a)], [0, -1, 0], [-Math.sin(a), 0, -Math.cos(a)]];
    return { w: 768, h: 768, fullW: 768, fullH: 768, offX: 0, offY: 0, fy: 1300, R, t: R.map((r) => -(r[0]! * C[0]! + r[1]! * C[1]! + r[2]! * C[2]!)) };
  });
  mkdirSync(dir, { recursive: true });
  for (const [i, v] of views.entries()) await head.render({ ...v, ...CLAY }, `${dir}/${i}.png`);
  face('track', dir, `${dir}.json`);
  const found = json<Track>(`${dir}.json`).lm;
  const at: Array<number[] | null> = new Array(478).fill(null);
  for (const [i, v] of views.entries()) if (found[i]) (await head.raycast(v, found[i]!)).forEach((p, k) => { at[k] ??= p; });
  if (!found[0]) throw new Error('no face found on the clay head');
  return at;
}

async function draw(head: Head, dir: string, views: object[], on: 'clay' | 'skin') {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [i, v] of views.entries()) await head.render(v, `${dir}/${String(i).padStart(5, '0')}.png`, on);
}
/** draws clay views and finds the face in each (kept in <dir>.json) */
async function shoot(head: Head, dir: string, views: object[]): Promise<Track> {
  await draw(head, dir, views, 'clay');
  face('track', dir, `${dir}.json`);
  rmSync(dir, { recursive: true, force: true });
  return json<Track>(`${dir}.json`);
}

/** mouth and eyes close up, from the front and turned */
async function stills(head: Head, dir: string, name: string, id: string, poses: Record<string, Weights>, gaze: Gaze) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const [l, r] = (await head.eyeballs()).map((e) => e.c) as [number[], number[]];
  const mid = [(l[0]! + r[0]!) / 2, (l[1]! + r[1]!) / 2, l[2]!];
  const mm = Math.hypot(l[0]! - r[0]!, l[1]! - r[1]!, l[2]! - r[2]!) / 60;
  for (const [m, morphs] of Object.entries(poses)) for (const [part, down, span] of [['mouth', 62, 90], ['eyes', -4, 120]] as const) for (const yaw of [0, 35]) {
    const a = (yaw * Math.PI) / 180;
    const c = [mid[0]!, mid[1]! - down * mm, mid[2]! + 12 * mm];
    const C = [c[0]! + 0.5 * Math.sin(a), c[1]!, c[2]! + 0.5 * Math.cos(a)];
    const R = [[Math.cos(a), 0, -Math.sin(a)], [0, -1, 0], [-Math.sin(a), 0, -Math.cos(a)]];
    const [w, h] = [720, 540];
    const view = { w, h, fullW: w, fullH: h, offX: 0, offY: 0, fy: (0.5 * w) / (span * mm), R, t: R.map((v) => -(v[0]! * C[0]! + v[1]! * C[1]! + v[2]! * C[2]!)), morphs, gaze, wrinkles: true };
    const file = join(dir, `${name}-${m}-${part}${yaw || ''}-${id}`);
    await head.render({ ...view, ...CLAY }, `${file}-clay.png`);
    if (!clayOnly) await head.render(view, `${file}-skin.png`, 'skin');
  }
}

async function overlay(clip: Clip, glb: string, out: string) {
  const name = basename(glb, '.glb');
  const chosen = preset ? builtins(name).find((p) => p.id === preset) : undefined;
  if (preset && !chosen) throw new Error(`${name} has no preset "${preset}": ${builtins(name).map((p) => p.id).join(', ')}`);
  const id = preset ? `${name}-${preset}` : name;
  const work = `${KEEP}/${clip.id}`;
  mkdirSync(work, { recursive: true, mode: 0o700 });
  if (!numbers && !opt('at')) mkdirSync(join(out, 'media'), { recursive: true });
  const at = `${work}/${id}`;
  const lap = ((t0) => (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${clip.id} ${id}: ${s}`))(Date.now());

  const seen = `${work}/track.json`;
  if (!existsSync(seen)) face('track', clip.video, seen);
  const his = json<Track>(seen);
  const limit = Number(opt('seconds', '0')) || Infinity;
  const n = Math.floor(Math.min(limit, his.t.at(-1)! + 1 / FPS) * FPS);
  // the phone dropped a frame here and there: every 1/30 s shows the frame nearest to it
  const src: number[] = [];
  for (let k = 0, i = 0; k < n; k++) {
    while (i < his.t.length - 1 && Math.abs(his.t[i + 1]! - k / FPS) <= Math.abs(his.t[i]! - k / FPS)) i++;
    src.push(i);
  }
  const lm = src.map((i) => his.lm[i]!);
  const bs = src.map((i) => his.bs[i]!);
  const times = src.map((i, k) => (k ? his.t[i]! : 0));
  const speech = loadSpeech(clip.alignment, clip.wav);
  const fresh = !args.includes('--report-only');

  // 1. the head: where its landmarks are, his camera and pose
  const head = fresh ? await openHead(glb, chosen?.pulls ?? {}) : null;
  const modes = Object.keys(MODES) as Mode[];
  let camera: { fy: number; poses: Pose[]; info: Record<string, unknown> };
  let model: Array<number[] | null>;
  // in a capture he said when he was neutral; elsewhere the quiet moments are found
  const quiet = clip.capture ? times.flatMap((t, k) => (lm[k] && bs[k] && clip.capture!.neutral.some(([a, b]) => t >= a && t <= b) ? [k] : [])) : restFrames(bs);
  const rest = quiet.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 24)) === 0);
  // the same part of the picture throughout: his face with room for hair, neck and movement
  const [left, right] = lm.reduce((e, f) => (f ? f.reduce(([a, b], [x]) => [Math.min(a!, x), Math.max(b!, x)], e) : e), [Infinity, -Infinity]) as [number, number];
  const w = Math.min(his.w, 640);
  const crop = [Math.max(0, Math.min(his.w - w, Math.round(((left + right) / 2 - w / 2) / 2) * 2)), 0, w, his.h - (his.h % 2)] as const;
  const frameOf = (k: number, morphs: Weights = {}, gaze?: Gaze) => ({
    ...camera.poses[k]!, w: crop[2], h: crop[3], fullW: his.w, fullH: his.h, offX: crop[0], offY: crop[1], fy: camera.fy, morphs, gaze, wrinkles: true,
  });
  const cam = (): Camera => ({ fy: camera.fy, w: his.w, h: his.h });
  try {
    if (head) {
      model = await landmarksOn(head, `${at}-model`);
      const focal = Number(opt('focal', '0')) || undefined;
      const solve = () => {
        face('solve', save(`${at}-solve-in.json`, { w: his.w, h: his.h, model, lm, focal }), `${at}-solve.json`);
        camera = json(`${at}-solve.json`);
      };
      solve();
      // MediaPipe puts its points a little differently at another angle and size: look at the resting head as he is seen,
      // move the points to where it finds them there, and solve again
      for (let pass = 0; pass < 2; pass++) {
        const seen = await shoot(head, `${at}-rest-clay`, rest.map((k) => ({ ...frameOf(k), ...CLAY })));
        model = model.map((p, i) => {
          const at2 = seen.lm.flatMap((f, j) => (f && p ? [lift([f[i]![0] + crop[0], f[i]![1] + crop[1]], camera.poses[rest[j]!]!, cam(), p[2]!)] : []));
          return p && at2.length ? [median(at2.map((q) => q[0])) / 1000, median(at2.map((q) => q[1])) / 1000, p[2]!] : p;
        });
        solve();
      }
      save(`${at}-model3d.json`, model);
    } else model = json(`${at}-model3d.json`);
    camera = json(`${at}-solve.json`);
    lap(`camera ${JSON.stringify({ ...camera.info, focalCurve: undefined, perPointMm: undefined })}`);
    if (head) {
      const [nx, ny, ns] = (opt('nudge') || '0,0,1').split(',').map(Number) as [number, number, number];
      const has = (k: string) => head.info.keys.includes(k);
      const gaze = gazeOf(lm, bs, camera.poses, cam(), await head.eyeballs());
      const weights: Record<Mode, Weights[]> = { lips: driveLips(speech, bs, times, gaze, has, clip.capture ? [] : clip.takes, opt('profile', 'owyn'), clip.capture && heldOf(clip.capture, has)), curves: driveCurves(bs, gaze, has) };
      if (opt('at')) {
        const z = model.map((p) => p?.[2] ?? 0);
        const seen = (faces: Face[], ks: number[], x = 0, y = 0) => faces.map((f, i) => f && measure(liftAll(f.map(([a, b]): Pt => [a + x, b + y]), camera.poses[ks[i]!]!, cam(), z)));
        const moved = (all: Array<Measures | null>) => {
          const mid = medianFace(all.slice(rest.length).filter((v) => v !== null));
          const still = medianFace(all.slice(0, rest.length).filter((v) => v !== null));
          return movement([mid], still)[0]!;
        };
        for (const s of opt('at').split(',').map(Number)) {
          const k = Math.min(n - 1, Math.round(s * FPS));
          // five frames round it: one alone is noisy
          const ks = [...rest, ...[-2, -1, 0, 1, 2].map((d) => Math.max(0, Math.min(n - 1, k + d)))];
          const rows: Record<string, Partial<Measures>> = { his: moved(seen(ks.map((i) => lm[i]!), ks)) };
          for (const m of modes) {
            const { lm: found } = await shoot(head, `${at}-at-clay`, ks.map((i) => ({ ...frameOf(i, weights[m][i]!, gaze[i]), ...CLAY })));
            rows[m] = moved(seen(found, ks, crop[0], crop[1]));
            console.log(`${clip.id} ${s} s, ${id}, ${m}: ${Object.entries(weights[m][k]!).filter(([, v]) => v >= 0.02).map(([key, v]) => `${key} ${v.toFixed(2)}`).join(', ')}`);
          }
          console.table(Object.fromEntries(MEASURES.map((x) => [x, Object.fromEntries(Object.entries(rows).map(([who, r]) => [who, +r[x]!.toFixed(1)]))])));
          if (opt('stills')) await stills(head, resolve(opt('stills')), `${clip.id}-${s.toFixed(2)}`, id, Object.fromEntries(modes.map((m) => [m, weights[m][k]!])), gaze[k]!);
        }
        return;
      }
      const samples = Number(opt('sample', '0'));
      if (samples) {
        // half anywhere the lips can go, half near where speech takes them, each at one of his poses
        const [anywhere, rnd] = randomMouths(samples >> 1);
        const near = Array.from({ length: samples - (samples >> 1) }, () => Object.fromEntries(Object.entries(weights.lips[Math.floor(rnd() * n)]!).filter(([k]) => !/^(eye|brow|cheek|corr)/.test(k)).map(([k, v]) => [k, Math.min(1, v * (0.5 + rnd()))])));
        for (const w of near) corners(w, rnd);
        const mouths = [...anywhere, ...near];
        const poses = mouths.map(() => Math.floor(rnd() * n));
        const found = await shoot(head, `${at}-samples-clay`, mouths.map((m, i) => ({ ...frameOf(poses[i]!, m), ...CLAY })));
        const z = model.map((p) => p?.[2] ?? 0);
        const read = (f: Face, pose: Pose, bs: Record<string, number> | null | undefined, x = 0, y = 0) =>
          f && bs ? featuresOfOverlay(measure(liftAll(f.map(([a, b]): Pt => [a + x, b + y]), pose, cam(), z)), bs) : null;
        const ok = found.lm.flatMap((f, i) => { const y = read(f, camera.poses[poses[i]!]!, found.bs[i], crop[0], crop[1]); return y ? [{ x: vectorOf(mouths[i]!), y }] : []; });
        // what fit.ts needs: his mouth and a model of ours, read the same way, and the quiet moments both are measured from
        const his = lm.map((f, k) => read(f, camera.poses[k]!, bs[k]));
        save(`${FIT}/overlay-${id}.json`, { ...train(ok.map((r) => r.x), ok.map((r) => r.y)), neutral: ok[0]!.y, his, t: times, rest });
        return lap(`${ok.length} mouths measured`);
      }
      // moves the finished head on the picture, not the measurement
      const nudged = (v: ReturnType<typeof frameOf>) => ({ ...v, t: [v.t[0]! + (nx * v.t[2]!) / v.fy, v.t[1]! + (ny * v.t[2]!) / v.fy, v.t[2]! / ns] });
      // the lids follow the eyes at rest too, as his do
      const drawn = (m: Mode | 'rest') => (m === 'rest' ? rest.map((k) => frameOf(k, eyeLookMorphs(gaze[k]!.yaw, gaze[k]!.pitch), gaze[k]))  : src.map((_, k) => frameOf(k, weights[m][k]!, gaze[k])));
      for (const m of [...modes, 'rest'] as const) {
        const { lm: found } = await shoot(head, `${at}-${m}-clay`, drawn(m).map((v) => ({ ...v, ...CLAY })));
        lap(`${m} on clay: face in ${found.filter(Boolean).length} of ${found.length}`);
      }
      if (!numbers) for (const m of modes) await draw(head, `${at}-${m}-skin`, drawn(m).map((v) => ({ ...nudged(v), transparent: true, ...(clayOnly ? CLAY : {}) })), clayOnly ? 'clay' : 'skin');
    }
  } finally {
    await head?.close();
  }

  // 2. the player's video, checked by finding the faces in it again
  const video = `media/${clip.id}-${id}.mp4`;
  if (fresh && !numbers) {
    const job = save(`${at}-job.json`, { video: clip.video, src, n, fps: FPS, crop, grid: GRID, modes, renders: modes.map((m) => `${at}-${m}-skin`), ffmpeg, out: `${at}.mp4` });
    face('compose', job);
    const check = face('check', job);
    save(`${at}-check.json`, JSON.parse(check));
    copyFileSync(`${at}.mp4`, join(out, `${video}.part`));
    renameSync(join(out, `${video}.part`), join(out, video));
    rmSync(`${at}.mp4`);
    for (const m of modes) rmSync(`${at}-${m}-skin`, { recursive: true, force: true });
    lap(`video written; faces found in it ${check}`);
  }

  // 3. the gap, in mm on the head
  const z = model.map((p) => p?.[2] ?? 0);
  const read = (faces: Face[], offset: Pt, poses: Pose[]) =>
    dropMisreads(faces.map((f, i) => f && liftAll(f.map(([a, b]): Pt => [a + offset[0], b + offset[1]]), poses[i]!, cam(), z))).map((f) => f && measure(f));
  const hisAll = read(lm, [0, 0], camera.poses);
  const present = <T,>(a: Array<T | null>) => a.filter((v): v is NonNullable<typeof v> => v !== null) as T[];
  const hisRest = medianFace(present(rest.map((k) => hisAll[k]!)));
  const hisMm = movement(hisAll, hisRest);
  const clay = Object.fromEntries([...modes, 'rest'].map((m) => [m, json<Track>(`${at}-${m}-clay.json`)])) as Record<Mode | 'rest', Track>;
  const ourRest = medianFace(present(read(clay.rest.lm, [crop[0], crop[1]], rest.map((k) => camera.poses[k]!))));
  const words = speech.words.map((w): [string, number, number] => [w.word, w.start, w.end]);
  const spans: Span[] = clip.takes
    ? clip.takes.map(([name, t0, t1]) => ({ t0, t1, label: name }))
    : speech.words.map((w) => ({ t0: w.start, t1: w.end, label: w.word, phones: speech.phones.filter(([p, a, b]) => /^[A-Z]/.test(p) && a >= w.start - 0.01 && b <= w.end + 0.01).map(([p]) => p).join(' ') }));
  const inTime = spans.filter((s) => s.t1 <= n / FPS);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const hisShapes = restShapes(bs);
  const report = Object.fromEntries(modes.map((m) => {
    // our rest is our face at the same quiet moments as his: the neutral face is shut tighter than a mouth between phrases
    const ours = read(clay[m].lm, [crop[0], crop[1]], camera.poses);
    const mm = movement(ours, medianFace(present(rest.map((k) => ours[k]!))));
    const both = mm.flatMap((v, i) => (v && hisMm[i] ? [i] : []));
    const ourShapes = restShapes(clay[m].bs);
    const keys = Object.keys(hisShapes).filter((k) => !/^eye(Look|Blink)/.test(k));
    const blend = Object.fromEntries(keys.map((k) => [k, compare(both.map((i) => bs[i]![k]! - hisShapes[k]!), both.map((i) => clay[m].bs[i]![k]! - ourShapes[k]!), FPS)] as const)
      .filter(([k]) => Math.max(...both.map((i) => bs[i]![k]! - hisShapes[k]!)) > 0.1));
    return [m, {
      mm,
      measures: Object.fromEntries(MEASURES.map((k) => [k, compare(both.map((i) => hisMm[i]![k]), both.map((i) => mm[i]![k]), FPS)])),
      blend, worst: rank(hisMm, mm, inTime, clip.takes ? MEASURES : MOUTH, FPS), phones: byPhone(hisMm, mm, speech.phones, FPS),
      ...(clip.takes ? { takes: byTake(hisMm, mm, bs, clip.takes.filter((t) => t[2] <= n / FPS), FPS) } : {}),
    }];
  }));
  const likeness = Object.fromEntries(MEASURES.map((k) => [k, r1(ourRest[k] - hisRest[k])]));
  const checked = numbers ? null : json<{ modes: Record<Mode, { rmsPx: number; p95Px: number } | null> }>(`${at}-check.json`).modes;

  // 4. what the player shows (personal data, like the video: share only)
  const dots = (f: Face, x: number, y: number) => f && POINTS.flatMap((i) => [Math.round(10 * (f[i]![0] - x)), Math.round(10 * (f[i]![1] - y))]);
  const row = (v: Measures | null) => v && MEASURES.map((k) => r1(v[k]));
  const data: ClipData = {
    clip: clip.id, title: clip.title, head: id, fps: FPS, n, video, tile: [crop[2], crop[3]], grid: GRID, words, phones: speech.phones.filter(([p]) => /^[A-Z]/.test(p)),
    lm: lm.map((f) => dots(f, crop[0], crop[1])), mm: hisMm.map(row),
    modes: modes.map((m) => ({
      id: m, label: m === 'lips' && clip.capture ? 'the key for each expression' : m === 'lips' && clip.takes ? 'our lip-sync and expressions' : MODES[m], lm: clay[m].lm.map((f) => dots(f, 0, 0)), mm: report[m]!.mm.map(row), worst: report[m]!.worst,
      summary: [
        ['Head follows yours within', `${camera.info.followMm} mm`], ['Its shape differs by', `${camera.info.placeMm} mm`],
        ...(clip.takes ? [] : (['cornerUp', 'width', 'lipGap', 'chin'] as const).map((k): [string, string] => {
          const x = report[m]!.measures[k]!;
          return [MEASURE_NAMES[k], `off by ${x.rmse} mm, moves ${x['range, % of his']} % as much`];
        })),
        ...Object.entries(report[m]!.takes ?? {}).map(([name, t]): [string, string] => [name, `corners up ${t.ours.cornerUp} (you ${t.his.cornerUp}), out ${t.ours.cornerOut} (you ${t.his.cornerOut})`]),
      ],
    })),
  };
  if (!numbers) writeFileSync(join(out, 'media', `${clip.id}-${id}.js`), `OVERLAY.push(${JSON.stringify(data)});\n`);
  const totals = { head: id, sha256: sha(glb), clip: clip.id, profile: opt('profile', 'owyn'), frames: n, camera: camera.info, video: checked, restMm: likeness, modes: Object.fromEntries(modes.map((m) => [m, { ...report[m], mm: undefined }])) };
  writeFileSync(numbers ? `${at}.gaps.json` : join(out, 'media', `${clip.id}-${id}.gaps.json`), JSON.stringify(totals, null, 1) + '\n');

  console.log(`\n${clip.id}, ${id}: resting face, ours - his, mm: ${Object.entries(likeness).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const m of modes) {
    console.log(`${data.modes.find((x) => x.id === m)!.label}:`);
    console.table(report[m]!.measures);
    for (const s of report[m]!.worst.slice(0, 12)) console.log(`  ${s.score.toFixed(2)}  ${s.t0.toFixed(2)} s "${s.label}"${s.phones ? ` (${s.phones})` : ''}: ${s.top.map((g) => `${g.measure} ${g.ours} (his ${g.his})`).join(', ')}`);
  }
  if (args.includes('--record')) {
    const old = existsSync(RECORD) ? json<{ note: string; runs: Record<string, unknown> }>(RECORD).runs : {};
    const runs = { ...old, [`${clip.id}/${id}`]: {
      sha256: totals.sha256, profile: totals.profile, alignment: { 'follow px': camera.info.followPx, 'follow mm': camera.info.followMm, 'place px': camera.info.placePx, 'place mm': camera.info.placeMm }, restMm: likeness,
      modes: Object.fromEntries(modes.map((m) => [m, { measures: report[m]!.measures, ...(clip.takes ? { takes: report[m]!.takes } : { phones: report[m]!.phones }) }])),
    } };
    writeFileSync(RECORD, JSON.stringify({ note: "Our head against Owyn's videos (tools/overlay/run.ts --record): averages only, mm on the head as movement from rest. No per-frame data.", runs }, null, 1).replace(/\n {5,}/g, ' ').replace(/\n {4}\}/g, ' }') + '\n');
  }
}

if (args[0] === 'align') align(args[1]!, args[2]!, args[3]!);
else {
  const out = resolve(opt('out') || join(reviewDir(), 'video-overlay'));
  const share = resolve(reviewDir(), '..');
  const capture = opt('take') ? json<Capture>(opt('take')) : null;
  const clips: Clip[] = capture ? [
    { id: 'capture', title: 'Face capture', video: resolve(dirname(opt('take')), capture.video), alignment: `${KEEP}/capture.json`, wav: `${KEEP}/capture.wav`, takes: takesOf(capture), capture },
  ] : opt('config') ? json(opt('config')) : [
    { id: 'reading', title: 'Reading', video: join(share, 'videos/owyn-lip-sync-reading.mp4'), alignment: `${FIT}/script.json`, wav: `${FIT}/script.wav` },
    { id: 'expressions', title: 'Expressions', video: join(share, 'videos/owyn-facial-expressions.mp4'), alignment: `${KEEP}/expressions.json`, wav: `${KEEP}/expressions.wav`, takes: TAKES },
  ];
  const want = opt('clips');
  const heads = opt('heads', 'b10').split(',').map((h) => (h.endsWith('.glb') ? resolve(h) : join(share, 'export/models', `head-owyn-${h}.glb`)));
  for (const c of clips.filter((x) => !want || want.split(',').includes(x.id))) for (const h of heads) await overlay(c, h, out);
  if (!numbers && !opt('at')) {
    await writePlayer(out);
    console.log(`✓ ${join(out, 'index.html')}`);
  }
}
