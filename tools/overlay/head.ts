// Our head in a browser for the overlay tools (run.ts, states-run.ts), and the Python side they share.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import type { Pulls } from '../../src/facepulls.ts';
import { findChrome } from '../lipsync/audio.ts';
import { PYTHON } from '../lipsync/response.ts';
import { root } from '../rating/share.ts';
import type { Face, Pt } from './measure.ts';

/** his landmarks, poses and frames: private, this computer only */
export const KEEP = `${homedir()}/.cache/owyn-ai/overlay`;
export type Track = { w: number; h: number; t: number[]; lm: Face[]; bs: Array<Record<string, number> | null> };
export const face = (...a: string[]) => execFileSync(PYTHON, [join(root, 'tools/overlay/face.py'), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }).trim();
export const json = <T>(f: string) => JSON.parse(readFileSync(f, 'utf8')) as T;
export const save = (f: string, x: unknown) => (writeFileSync(f, JSON.stringify(x)), f);

type Page = { likeness: { load(u: string, p: Pulls): Promise<{ keys: string[] }>; render(v: object): string; raycast(v: object, p: Pt[]): Array<number[] | null>; eyeballs(): Array<{ c: number[]; r: number }>; ready: boolean } };

/** the head in the client's skin and hair, driven through tools/likeness/render.ts */
export async function openHead(glb: string, pulls: Pulls, skin: boolean) {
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
  const site = skin ? (await load('site')).page : null;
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
export type Head = Awaited<ReturnType<typeof openHead>>;
/** what an agent may look at and MediaPipe measures: no skin texture, but brows and lashes (synthetic) and teeth */
export const CLAY = { clayHair: true, clayMouth: true };

/** where MediaPipe's landmarks sit on the head (m): found on clay renders from the front and both sides */
export async function landmarksOn(head: Head, dir: string): Promise<Array<number[] | null>> {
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

export async function draw(head: Head, dir: string, views: object[], on: 'clay' | 'skin') {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [i, v] of views.entries()) await head.render(v, `${dir}/${String(i).padStart(5, '0')}.png`, on);
}
/** draws clay views and finds the face in each (kept in <dir>.json) */
export async function shoot(head: Head, dir: string, views: object[]): Promise<Track> {
  await draw(head, dir, views, 'clay');
  face('track', dir, `${dir}.json`);
  rmSync(dir, { recursive: true, force: true });
  return json<Track>(`${dir}.json`);
}
