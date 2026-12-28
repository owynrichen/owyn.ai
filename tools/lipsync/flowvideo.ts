// Side-by-side videos of two ways of speaking on the clay head, with sound: before | after, over the lip opening and the
// mouth corners' height of both and (for his reading) of Owyn himself, as curves only, never his face. Output goes to the art share.
// Usage: npx tsx tools/lipsync/flowvideo.ts <outDir> --head <glb> [--profiles owyn-1,owyn] [--clip reading|<corpus or filler id>]
//   [--from 0 --to 10] [--slow 1] [--yaw 0] [--name <file>] [--seen <head>: whose overlay --sample reads the curves]
// Needs ffmpeg (FFMPEG=<path>) and the measuring Python (response.ts PYTHON, with cv2 and matplotlib).
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { DEFAULT_LIPSYNC, Envelope, lipWeights } from '../../src/lipsync.ts';
import { PROFILES } from '../../src/lipprofile.ts';
import { MouthDriver } from '../../src/mouth.ts';
import { decodeAll, findChrome, loadClips } from './audio.ts';
import { loadOverlay, ours } from './fit.ts';
import { prepare } from './flow.ts';
import { CACHE, FEATURES, PYTHON } from './response.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const out = args[0]!;
const id = opt('--clip', 'reading');
const slow = Number(opt('--slow', '1'));
const profiles = opt('--profiles', 'owyn-1,owyn').split(',');
const FPS = 60;
const EYE_MM = 34;
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
const dir = mkdtempSync(join(tmpdir(), 'flow-'));

const seen = loadOverlay(opt('--seen', 'head-owyn-b15'));
const reading = id === 'reading' ? seen.r : null;
const clip = reading ? null : loadClips().find((c) => c.id === id)!;
let track = reading?.track;
let env = reading?.env;
let seconds = reading?.seconds ?? 0;
if (clip) {
  const a = (await decodeAll([clip])).get(clip.id)!;
  env = new Envelope(a.rate);
  env.add(a.pcm);
  track = clip.track;
  seconds = a.pcm.length / a.rate;
}
const from = Number(opt('--from', '0'));
const to = Math.min(seconds + 0.2, Number(opt('--to', '1e9')));
const step = slow / FPS;
const frames: Record<string, Array<Record<string, number>>> = {};
for (const p of profiles) {
  const profile = PROFILES[p]!;
  const o = { ...DEFAULT_LIPSYNC, ...profile.options, profile, aligned: !clip || clip.set === 'prebaked', rig: 'lipkeys2' as const };
  const d = new MouthDriver();
  frames[p] = [];
  for (let t = from - 0.5; t < to; t += step) {
    d.setTarget(lipWeights(track!, t, o, env), o.smoothMs, !!profile.flow);
    d.step(step);
    const w: Record<string, number> = { mouthSmileLeft: 0.1, mouthSmileRight: 0.1 };
    d.combine(w);
    if (t >= from - 1e-6) frames[p]!.push(w);
  }
}
const col = (c: number[][], f: 'gap' | 'corner') => c.map((x) => x[FEATURES.indexOf(f)]! * EYE_MM);
const plot: Record<string, unknown> = { fps: FPS / slow, from, profiles, curves: {} };
for (const f of ['gap', 'corner'] as const) {
  const c: Record<string, number[]> = Object.fromEntries(profiles.map((p) => [p, col(ours(seen.m, frames[p]!), f)]));
  if (reading) {
    const y = prepare(reading, reading.his, f).y;
    c.owyn_himself = frames[profiles[0]!]!.map((_, i) => y[Math.min(y.length - 1, Math.round((from + i * step) * 60))]!);
  }
  (plot.curves as Record<string, unknown>)[f] = c;
}
writeFileSync(`${dir}/plot.json`, JSON.stringify(plot));

const tmp = 'tools/lipsync/_render.glb';
copyFileSync(opt('--head', 'public/models/head.glb'), tmp);
const server = await createServer({ server: { port: Number(process.env.LIP_PORT ?? 8573), strictPort: true }, logLevel: 'error' });
await server.listen();
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: findChrome() });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.goto(`${server.resolvedUrls!.local[0]}tools/lipsync/render.html`);
  await page.waitForFunction(() => 'lip' in window);
  await page.evaluate(([url, yaw]) => (window as never as { lip: { load(u: string, y: number): Promise<void> } }).lip.load(url, yaw), [`/${tmp}`, Number(opt('--yaw', '0'))] as const);
  for (const p of profiles) {
    mkdirSync(`${dir}/${p}`);
    for (const [i, w] of frames[p]!.entries()) {
      const url = await page.evaluate((x) => {
        (window as never as { lip: { render(w: Record<string, number>): void } }).lip.render(x);
        return document.querySelector('canvas')!.toDataURL('image/jpeg', 0.92);
      }, w);
      writeFileSync(`${dir}/${p}/${String(i).padStart(5, '0')}.jpg`, Buffer.from(url.split(',')[1]!, 'base64'));
    }
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(tmp, { force: true });
}
execFileSync(PYTHON, ['tools/lipsync/flowvideo.py', dir], { stdio: 'inherit' });
const audio = reading ? `${CACHE}/script.wav` : clip!.path;
const file = `${out}/${opt('--name', id)}.mp4`;
mkdirSync(out, { recursive: true });
execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', `${dir}/all/%05d.jpg`, '-ss', String(from), '-t', String(to - from), '-i', audio,
  ...(slow === 1 ? [] : ['-af', slow < 0.5 ? `atempo=0.5,atempo=${slow / 0.5}` : `atempo=${slow}`]), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-c:a', 'aac', '-shortest', `${dir}/out.mp4`]);
copyFileSync(`${dir}/out.mp4`, file);
rmSync(dir, { recursive: true, force: true });
console.log(`${file.replace(homedir(), '~')}: ${frames[profiles[0]!]!.length} frames`);
