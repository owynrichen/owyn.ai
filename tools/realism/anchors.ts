// One-off, local: which head vertices stand in for the face landmarks the CI smoke needs (data/art/realism-anchors.json,
// vertex numbers of the shared template: they say nothing about Owyn). Run again only when the head's topology changes.
// Uses the likeness suite's Python env (npm run art:likeness-test -- --setup) on clay renders; no photos.
//   npx tsx tools/realism/anchors.ts [head.glb]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { lookView } from '../likeness/realism-run';
import { findChrome } from '../lipsync/audio.ts';
import { stripPhotoTextures } from './glb';
import { ANCHORS, renderPage, serve } from './smoke';

const IDS = [0, 1, 6, 17, 33, 61, 152, 168, 172, 205, 214, 234, 263, 291, 397, 425, 434, 454,
  70, 63, 105, 66, 107, 300, 293, 334, 296, 336, // brows
  162, 127, 93, 132, 58, 389, 356, 323, 361, 288]; // face oval, temple -> jaw
const cache = path.join(os.homedir(), '.cache/owyn-ai');
const python = process.env.OWYN_LIKENESS_PYTHON ?? path.join(cache, 'likeness-py/bin/python');
const task = process.env.OWYN_FACE_LANDMARKER ?? path.join(cache, 'face_landmarker.task');

const glb = stripPhotoTextures(fs.readFileSync(process.argv[2] ?? 'public/models/head.glb'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-anchors-'));
const { server, url } = await serve(() => glb);
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const { page, render, info } = await renderPage(browser, url, 'v1', []);
  const c = [(info.min[0]! + info.max[0]!) / 2, info.min[1]! + 0.62 * (info.max[1]! - info.min[1]!), (info.min[2]! + info.max[2]!) / 2];
  const views = [0, 30, -30].map((yaw) => lookView(c, yaw, 0, 0.3, 768));
  const files = views.map((_, i) => path.join(work, `${i}.png`));
  for (const [i, v] of views.entries()) await render({ ...v, clayHair: true }, files[i]!);
  fs.writeFileSync(path.join(work, 'list.json'), JSON.stringify(files));
  execFileSync(python, [path.join(import.meta.dirname, '../likeness/mp.py'), 'detect', path.join(work, 'list.json'), path.join(work, 'lm.json'), task], { stdio: 'inherit' });
  const lm: Record<string, number[][] | null> = JSON.parse(fs.readFileSync(path.join(work, 'lm.json'), 'utf8'));
  const points: Array<number[] | null> = IDS.map(() => null);
  for (const [i, v] of views.entries()) {
    const found = lm[files[i]!];
    if (!found) continue;
    const hits: Array<number[] | null> = await page.evaluate(([view, px]) => (window as any).likeness.skinPoints(view, px), [v, IDS.map((id) => found[id]!)] as const);
    hits.forEach((h, k) => (points[k] ??= h));
  }
  const nearest: number[] = await page.evaluate((p) => (window as any).likeness.nearestVertices(p), points);
  const missing = IDS.filter((_, k) => nearest[k]! < 0);
  if (missing.length) throw new Error(`no vertex found for landmarks ${missing.join(', ')}`);
  const { count } = await page.evaluate(() => (window as any).likeness.vertices([]));
  fs.writeFileSync(ANCHORS, JSON.stringify({ vertexCount: count, vertex: Object.fromEntries(IDS.map((id, k) => [id, nearest[k]!])) }) + '\n');
  console.log(`${ANCHORS}: ${IDS.length} anchors on ${count} vertices`);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(work, { recursive: true, force: true });
}
