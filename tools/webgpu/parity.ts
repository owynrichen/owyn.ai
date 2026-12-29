// Pixel diffs of each ported material: WebGLRenderer (today) against WebGPURenderer with its node material, on the
// WebGPU and WebGL2 backends; "stock" is WebGPURenderer without the port, to show what the port is worth. "renderer
// floor" is the same scene with the patch left out on both sides: what no port can get under.
//   npx tsx tools/webgpu/parity.ts [--head public/models/head.glb] [--out <dir>] [--only eyes]
// Safe to view: the head's photo textures are removed (tools/realism/glb.ts) and its skin is clay.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import { findChrome } from '../lipsync/audio.ts';
import { stripPhotoTextures } from '../realism/glb.ts';
import { serve } from '../realism/smoke.ts';
import { diff } from './diff.ts';
import { shimmer, type Frame } from './shimmer.ts';
import type { Backend, Case } from './page.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const out = opt('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-webgpu-')));
fs.mkdirSync(out, { recursive: true });
process.env.OWYN_REALISM_PORT ??= '14900';
const head = stripPhotoTextures(fs.readFileSync(opt('--head', 'public/models/head.glb')));

const CASES: Array<Omit<Case, 'backend' | 'port'> & { name: string }> = [
  { name: 'skin, clay', view: 'skin', skin: 'clay', tier: 'high' },
  { name: 'skin, clay', view: 'skin', skin: 'clay', tier: 'mid' },
  { name: 'skin, clay', view: 'skin', skin: 'clay', tier: 'low' },
  { name: 'skin, made-up maps', view: 'skin', skin: 'maps', tier: 'high' },
  { name: 'skin, made-up maps, baked eye lines', view: 'skin', skin: 'baked', tier: 'high' },
  { name: 'skin, clay, skinned', view: 'skin', skin: 'skinned', tier: 'high' },
  { name: 'hair cards', view: 'hair', tier: 'high' },
  { name: 'hair cards', view: 'hair', tier: 'low' },
  { name: 'beard shells', view: 'beard', tier: 'high' },
  { name: 'beard shells', view: 'beard', tier: 'low' },
  { name: 'wig cap', view: 'wigcap', tier: 'high' },
  { name: 'beard strands', view: 'strands', tier: 'high' },
  { name: 'beard strands', view: 'strands', tier: 'mid' },
  { name: 'undercoat', view: 'undercoat', tier: 'high' },
  { name: 'brows+lashes', view: 'brows', tier: 'high' },
  { name: 'long hair', view: 'long', tier: 'high' },
  { name: 'long hair', view: 'long', tier: 'mid' },
  { name: 'long hair', view: 'long', tier: 'low' },
  { name: 'wig, rainbow', view: 'wig', tier: 'high' },
  { name: 'wig, clown', view: 'clown', tier: 'low' },
  { name: 'overlay: face paint', view: 'skin', skin: 'painted', tier: 'high' },
  { name: 'overlay: face paint', view: 'skin', skin: 'painted', tier: 'low' },
  { name: 'overlay: soot+sweat', view: 'skin', skin: 'dirty', tier: 'high' },
  { name: 'overlay: soot+sweat, body', view: 'skin', skin: 'dirty-body', tier: 'high' },
  { name: 'overlay: grimy hopsack', view: 'cloth', tier: 'high', piece: 'jacket-suit', grime: true },
  { name: 'overlay: grimy leather+fur', view: 'cloth', tier: 'high', piece: 'jacket-flight', grime: true },
  { name: 'overlay: greasy hair', view: 'hair', tier: 'high', greasy: true },
  { name: 'overlay: greasy, painted beard', view: 'strands', tier: 'high', greasy: true },
  { name: 'floor shadows', view: 'shadow', tier: 'high' },
  { name: 'pull heat', view: 'heat', tier: 'low' },
  { name: 'room: firelight, blur, heat', view: 'room', room: 'bridge', tier: 'high' },
  { name: 'room: spot pools, blur', view: 'room', room: 'circus', tier: 'high' },
  { name: 'room: firelight, blur, heat, no tone mapping', view: 'room', room: 'bridge', tier: 'high', linear: true },
  { name: 'room: spot pools, blur, no tone mapping', view: 'room', room: 'circus', tier: 'high', linear: true },
  { name: 'room: strong firelight and heat, no tone mapping', view: 'room', room: 'bridge', tier: 'high', linear: true, strong: true },
  { name: 'fire in the room, no tone mapping', view: 'room', room: 'bridge', tier: 'high', linear: true, flames: true },
  { name: 'show in the room, no tone mapping', view: 'room', room: 'circus', tier: 'high', linear: true, flames: true },
  { name: 'fire on screen, no tone mapping', view: 'fire', tier: 'high', linear: true },
  { name: 'camera environment', view: 'camenv', tier: 'high' },
  { name: 'eyes', view: 'eyes', tier: 'high' },
  { name: 'eyes', view: 'eyes', tier: 'low' },
  { name: 'teeth+tongue', view: 'mouth', tier: 'high' },
  { name: 'teeth+tongue', view: 'mouth', tier: 'low' },
  { name: 'hopsack (jacket-suit)', view: 'cloth', tier: 'high', piece: 'jacket-suit' },
  { name: 'flannel (shirt-flannel)', view: 'cloth', tier: 'high', piece: 'shirt-flannel' },
  { name: 'velvet (doublet)', view: 'cloth', tier: 'high', piece: 'doublet' },
  { name: 'leather+fur (jacket-flight)', view: 'cloth', tier: 'high', piece: 'jacket-flight' },
];

const { server, url } = await serve(() => head);
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', '--enable-unsafe-webgpu'] });
const png = (data: string) => PNG.sync.read(Buffer.from(data.split(',')[1]!, 'base64'));
const hairRows: string[] = ['| material | tier | motion | path | coverage (% of picture) | coverage CV 2 / 5 mm | sparkle (specks/cm²) | flicker (L*) | motion (L*) | ratio |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
const rows: string[] = ['| material | tier | path | mean diff (0-255) | pixels > 2 | pixels > 8 | ms/frame (webgl → path) |', '| --- | --- | --- | --- | --- | --- | --- |'];
try {
  for (const c of CASES.filter((x) => x.name.includes(opt('--only', '')))) {
    const run = async (backend: Backend, port: boolean, plain = false, seq?: Case['seq']) => {
      const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('response', (s) => { if (s.status() >= 400 && !s.url().endsWith('favicon.ico')) errors.push(`${s.status()} ${s.url()}`); });
      page.on('console', (m) => { if ((m.type() === 'error' && !/Failed to load resource/.test(m.text())) || /THREE\..*(rror|WGSL)/.test(m.text())) errors.push(m.text().slice(0, 1500)); });
      await page.goto(`${url}tools/webgpu/parity.html`);
      await page.waitForFunction(() => 'parity' in window, null, { timeout: 120000 });
      const got = await page.evaluate((a) => (window as never as { parity: { run(c: Case): Promise<{ image: string; without: string; ms: number; frames: Frame[]; dist: number; extra?: { thumb: number[]; mean: number[] } }> } }).parity.run(a), { ...c, backend, port, plain, seq });
      await page.close();
      if (errors.length) throw new Error(`${c.name} ${backend}: ${errors.join('\n')}`);
      return { image: png(got.image), without: png(got.without), ms: got.ms, frames: got.frames, dist: got.dist, extra: got.extra };
    };
    // without their patch the strands and undercoat are no picture at all: no floor and no stock row for them
    const bare = !['strands', 'brows', 'undercoat', 'long', 'wig', 'clown', 'shadow', 'heat', 'room', 'fire', 'camenv'].includes(c.view);
    if (['hair', 'beard', 'strands', 'brows', 'long', 'wig', 'clown'].includes(c.view))
      for (const seq of c.view === 'beard' ? (['orbit'] as const) : (['orbit', 'wind'] as const))
        for (const [label, backend] of [['webgl (today)', 'webgl'], ['webgpu', 'webgpu']] as const) {
          const got = await run(backend, true, false, seq);
          const m = shimmer(got.frames, got.dist);
          const row = `| ${c.name} | ${c.tier} | ${seq} | ${label} | ${m.coverage.toFixed(2)} | ${m.cv2.toFixed(3)} / ${m.cv5.toFixed(3)} | ${m.sparkle.toFixed(2)} | ${m.flicker.toFixed(3)} | ${m.motion.toFixed(3)} | ${m.ratio.toFixed(3)} |`;
          hairRows.push(row);
          console.log(row);
        }
    const base = await run('webgl', true);
    const slug = `${c.name.replace(/[^a-z]+/gi, '-')}-${c.tier}`;
    fs.writeFileSync(path.join(out, `${slug}-webgl.png`), PNG.sync.write(base.image));
    for (const [label, backend, port] of [['webgpu', 'webgpu', true], ['webgl2 backend', 'webgpu-gl', true], ['stock (no port)', 'webgpu', false]] as const) {
      if (!port && !bare) continue;
      const got = await run(backend, port);
      const d = diff(base.image, base.without, got.image);
      fs.writeFileSync(path.join(out, `${slug}-${label.split(' ')[0]}.png`), PNG.sync.write(got.image));
      const row = `| ${c.name} | ${c.tier} | ${label} | ${d.mean.toFixed(2)} | ${d.over2.toFixed(1)} % | ${d.over8.toFixed(1)} % | ${base.ms.toFixed(1)} → ${got.ms.toFixed(1)} |`;
      rows.push(row);
      console.log(row);
      if (base.extra && got.extra) {
        const off = base.extra.thumb.reduce((sum, v, i) => sum + Math.abs(v - got.extra!.thumb[i]!), 0) / base.extra.thumb.length;
        for (const [name, data] of [['webgl', base.extra.thumb], [label.split(' ')[0]!, got.extra.thumb]] as const) {
          const map = new PNG({ width: 64, height: 32 });
          map.data.set(data);
          fs.writeFileSync(path.join(out, `${slug}-map-${name}.png`), PNG.sync.write(PNG.sync.read(PNG.sync.write(map))));
        }
        console.log(`| ${c.name} | ${label} | the environment map itself: mean diff ${off.toFixed(2)} | mean colour ${base.extra.mean} → ${got.extra.mean} |`);
      }
    }
    if (!bare) {
      // the strands' pixels with the strands hidden on both: how far the head under them already differs
      const got = await run('webgpu', true);
      const d = diff(base.image, base.without, got.without, base.without);
      const row = `| ${c.name} | ${c.tier} | same pixels, strands hidden | ${d.mean.toFixed(2)} | ${d.over2.toFixed(1)} % | ${d.over8.toFixed(1)} % | |`;
      rows.push(row);
      console.log(row);
      continue;
    }
    const [a, b] = [await run('webgl', false, true), await run('webgpu', false, true)];
    const d = diff(a.image, a.without, b.image);
    fs.writeFileSync(path.join(out, `${slug}-floor-webgl.png`), PNG.sync.write(a.image));
    fs.writeFileSync(path.join(out, `${slug}-floor-webgpu.png`), PNG.sync.write(b.image));
    const row = `| ${c.name} | ${c.tier} | renderer floor (no patch on either) | ${d.mean.toFixed(2)} | ${d.over2.toFixed(1)} % | ${d.over8.toFixed(1)} % | ${a.ms.toFixed(1)} → ${b.ms.toFixed(1)} |`;
    rows.push(row);
    console.log(row);
  }
} finally {
  await browser.close();
  await server.close();
}
const report = `load average ${os.loadavg().map((x) => x.toFixed(0)).join(' ')}\n\n${rows.join('\n')}\n${hairRows.length > 2 ? `\n${hairRows.join('\n')}\n` : ''}`;
fs.writeFileSync(path.join(out, 'report.md'), report);
console.log(`${out}/report.md`);
