import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';
import { APERTURE, COLOR_PATCHES, IOD } from './regions';

/** state of the fake outside world: child processes, browser, Vite */
const h = vi.hoisted(() => ({
  home: '', share: '', python: [] as string[][], history: '', hist: [] as string[],
  noFace: new Set<string>(), hairFails: false, modelFace: true,
  launch: [] as any[], mw: [] as Array<(q: unknown, r: any) => void>, closed: 0, fetches: [] as string[],
}));

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const isHistory = (f: unknown) => String(f).endsWith('likeness-history.jsonl');
  const api = {
    ...real,
    readFileSync: ((f: any, o: any) => (isHistory(f) ? h.history : real.readFileSync(f, o))) as typeof real.readFileSync,
    appendFileSync: ((f: any, d: string) => (isHistory(f) ? void h.hist.push(d) : real.appendFileSync(f, d))) as typeof real.appendFileSync,
  };
  return { ...api, default: api };
});

/** 478 landmarks of a frontal face in a 128 px image (small: the metrics are slow under coverage), open eyes */
function landmarks(shift = 0): number[][] {
  const lm = Array.from({ length: 478 }, (_, i) => [78 + ((i * 37) % 100) + shift, 78 + ((i * 61) % 100)]);
  lm[IOD[0]] = [90, 110];
  lm[IOD[1]] = [166, 110];
  for (const [top, bottom, a, b] of Object.values(APERTURE)) {
    const x = (lm[a]![0]! + 100) % 256;
    lm[top] = [x, 105];
    lm[bottom] = [x, 115];
    lm[a] ??= [x - 10, 110];
    lm[b] ??= [x + 10, 110];
  }
  for (const patches of Object.values(COLOR_PATCHES)) for (const [i] of patches) lm[i] = [40 + (i % 170), 40 + (i % 160)];
  return lm.map(([x, y]) => [x! / 2, y! / 2]);
}
function png(w: number, hh: number, seed: number) {
  const p = new PNG({ width: w, height: hh });
  for (let k = 0; k < w * hh; k++) p.data.set([(k * seed) % 251, 90, 120, 255], 4 * k);
  return PNG.sync.write(p);
}
const R = [[1, 0, 0], [0, -1, 0], [0, 0, -1]];

vi.mock('node:child_process', async () => {
  const real = await vi.importActual<typeof import('node:fs')>('node:fs');
  const json = (f: string) => JSON.parse(real.readFileSync(f, 'utf8'));
  const write = (f: string, v: unknown) => real.writeFileSync(f, JSON.stringify(v));
  return {
    execFileSync: (cmd: string, a: string[]) => {
      if (cmd === 'node') return Buffer.from(JSON.stringify({ dev: { root: h.share, review: path.join(h.share, 'review') } }));
      if (cmd === 'uv') {
        h.python.push(['uv', ...a]);
        return Buffer.from('');
      }
      h.python.push([path.basename(a[0]!), a[1]!]);
      const script = path.basename(a[0]!);
      if (script === 'mp.py' && a[1] === 'photos') {
        const work = a[3]!;
        const photos: Record<string, any> = {};
        for (const [i, f] of json(a[2]!).photos.entries()) {
          const name = path.basename(f, '.jpg');
          real.writeFileSync(path.join(work, `${name}_crop.png`), png(128, 128, i + 3));
          photos[name] = { face: !h.noFace.has(name), crop: `${name}_crop.png`, lm: landmarks(), f35: 26, view: { w: 128, h: 128, fullW: 128, fullH: 128, offX: 0, offY: 0, fy: 500 }, blend: name === 'p2' ? { jawOpen: 0.6, eyeBlinkLeft: 0.9 } : {} };
        }
        write(path.join(work, 'photos.json'), photos);
      } else if (script === 'mp.py' && a[1] === 'detect') {
        const files: string[] = json(a[2]!);
        write(a[3]!, Object.fromEntries(files.map((f) => [f, (!h.modelFace && /landmarks_/.test(f)) || h.noFace.has(path.basename(f, '.png')) ? null : landmarks(1)])));
      } else if (script === 'mp.py' && a[1] === 'pnp') {
        const input = json(a[2]!);
        write(a[3]!, Object.fromEntries(Object.keys(input.photos).map((n, i) => [n, { R, t: [0, 0, 0.6], yaw_deg: i * 10, dist_m: 0.6, rms_px: 1.23456 }])));
      } else if (script === 'realism.py') {
        write(a[2]!, { metrics: { 'real.sat.cheek.log2': 0.123456 } });
      } else if (script === 'hair.py') {
        if (h.hairFails) throw new Error('segmenter missing');
        const files: string[] = json(a[2]!);
        write(a[3]!, { per: Object.fromEntries(files.map((f) => [path.basename(f), { hairline: { '0': 0.5 }, top: { '0': 1 }, beard: { chin: 0.5 } }])) });
      }
      return Buffer.from('');
    },
  };
});

vi.mock('vite', () => ({
  createServer: async (o: any) => {
    for (const p of o.plugins) p.configureServer({ middlewares: { use: (_u: string, f: any) => h.mw.push(f) } });
    return { listen: async () => {}, close: async () => void h.closed++ };
  },
}));

vi.mock('playwright-core', () => {
  let cached = '';
  const url = () => (cached ||= `data:image/png;base64,${png(128, 128, 7).toString('base64')}`);
  const likeness = {
    atUv: async (_uv: unknown, near: unknown) => near,
    ready: true,
    load: () => ({ min: [-0.1, -0.15, -0.1], max: [0.1, 0.15, 0.1] }),
    render: url,
    // landmark 3 misses the head; the others face the camera
    skinPoints: (v: { R: number[][] }, pts: number[][]) => pts.map((_, i) => (i === 3 ? null : [(i % 20) / 1000, (i % 13) / 1000, 0.1, ...v.R[2]!.map((x) => -x)])),
    vertices: (ids: number[] = []) => ({ count: 1, points: ids.map(() => [0, 0, 0]) }),
    nearestVertices: (pts: number[][]) => pts.map((p) => (p ? 0 : -1)),
    gpuName: () => 'Test GPU',
    headStats: () => ({ shells: 3 }),
  };
  const page = () => ({
    on: (_e: string, f: (e: Error) => void) => f(new Error('boom in page')),
    goto: async (u: string) => void h.fetches.push(u),
    waitForFunction: async (f: () => unknown) => {
      (globalThis as any).window = { likeness };
      expect(f()).toBe(true);
    },
    evaluate: async (f: (a: unknown) => unknown, a?: unknown) => f(a),
  });
  return {
    chromium: { launch: async (o: unknown) => (h.launch.push(o), { newPage: async () => page(), close: async () => void h.closed++ }) },
  };
});

// tested in mouthholes.test.ts; dozens of renders here would only add time
vi.mock('./mouthholes', async (original) => {
  const real = await original<typeof import('./mouthholes')>();
  return { ...real, mouthHoles: async () => Object.fromEntries(['jawOpen50', 'aa', 'O'].map((s) => [`mouth.${s}.holePx`, 0])) };
});
vi.mock('./hairqa-run', () => ({ hairQuality: async () => ({ 'hairqa.scalp.coverage': 0.5 }) }));

const run = (...args: string[]) => runScript(() => import('./run'), args);
const review = () => path.join(h.share, 'review/likeness-tests');
const results = (id: string) => JSON.parse(fs.readFileSync(path.join(review(), id, 'results.json'), 'utf8'));
let tmp: string;
let photos: string;
let glb: string;
let py: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-run-'));
  h.home = path.join(tmp, 'home');
  glb = path.join(tmp, 'my-head.glb');
  fs.writeFileSync(glb, 'glTF fake');
  photos = path.join(tmp, 'photos.json');
  fs.writeFileSync(photos, JSON.stringify({ default: 's', sets: { s: { dir: 'Head', photos: ['p1.jpg', 'p2.jpg', 'none.jpg'] } } }));
  py = path.join(tmp, 'python');
  fs.writeFileSync(py, '');
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
beforeEach(() => {
  h.share = fs.mkdtempSync(path.join(tmp, 'share-'));
  Object.assign(h, { history: '', hairFails: false, modelFace: true });
  h.python.length = h.hist.length = h.launch.length = h.mw.length = h.fetches.length = h.closed = 0;
  h.noFace = new Set(['none']);
  vi.stubEnv('HOME', h.home);
  vi.stubEnv('OWYN_LIKENESS_PYTHON', py);
  vi.stubEnv('OWYN_REALISM_PYTHON', py);
  vi.stubEnv('OWYN_FACE_LANDMARKER', py);
  vi.stubEnv('OWYN_HAIR_SEGMENTER', py);
  vi.stubEnv('OWYN_CHROME', '/fake/chrome');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (globalThis as any).window;
});

const suite = (...more: string[]) => run('--glb', glb, '--photos', photos, '--run-id', 'r1', '--size', '128', ...more);

describe('likeness suite', { timeout: 90_000 }, () => {
  it('scores each photo with a face, writes sheets, results and a history line, and serves the GLB', async () => {
    const r = await suite('--label', 'L', '--look', 'grey:0');
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(0);
    expect(r.out).toContain('2 with a face, skipped 1');
    const res = results('r1');
    expect(res).toMatchObject({ runId: 'r1', label: 'L', glb: 'my-head.glb', photos: 2, shading: 'v1', skipped: ['none'], mouthPhoto: 'p1', look: 'grey:0', suite: 2, gpu: 'Test GPU' });
    expect(res.glbSha256).toBe(createHash('sha256').update('glTF fake').digest('hex'));
    expect(res.aggregate).toMatchObject({ 'hairqa.scalp.coverage': 0.5, 'hair.hairlineErr': 0 });
    expect(res.aggregate.nme).toBeGreaterThan(0);
    expect(res.aggregate).toHaveProperty('mouth.aa.holePx');
    expect(res.aggregate).not.toHaveProperty('eyeApertureRatio');
    expect(res.perPhoto.p1.pose).toEqual({ yawDeg: 0, distM: 0.6, pnpRmsPx: 1.2346 });
    expect(res.perPhoto.p2.metrics).not.toHaveProperty('edge.lids'); // blinking photo: lids not scored
    expect(fs.existsSync(path.join(review(), 'r1/sheets/p1.png'))).toBe(true);
    expect(fs.existsSync(path.join(review(), 'r1/sheets/open-aa.png'))).toBe(true);
    expect(h.hist).toHaveLength(1);
    expect(JSON.parse(h.hist[0]!)).not.toHaveProperty('perPhoto');
    expect(h.fetches[0]).toContain('shading=v1');
    expect(h.launch[0]).toMatchObject({ executablePath: '/fake/chrome' });
    expect(h.launch[0].args).toContain('--use-angle=swiftshader');
    expect(h.closed).toBe(2);
    expect(r.err).toContain('boom in page');
    const res2 = { header: '', body: null as unknown };
    h.mw[0]!(null, { setHeader: (_k: string, v: string) => (res2.header = v), end: (b: unknown) => (res2.body = b) });
    expect(res2.header).toBe('model/gltf-binary');
    expect(String(res2.body)).toBe('glTF fake');
  });

  it('adds realism metrics from a second, site-lit page with --realism, and uses the GPU with --gpu', async () => {
    const r = await suite('--realism', '--gpu', '--shading', 'site', '--no-history', '--no-temporal');
    expect(r.error).toBeUndefined();
    expect(results('r1').aggregate['real.sat.cheek.log2']).toBe(0.1235);
    expect(results('r1').renderer).toContain('GPU');
    expect(h.hist).toEqual([]);
    expect(h.fetches[1]).toContain('shading=site');
    expect(h.launch[0].args).toContain('--enable-gpu');
    if (process.platform === 'darwin') expect(h.launch[0].args).toContain('--force_low_power_gpu');
    expect(h.python).toContainEqual(['realism.py', expect.stringContaining('realism-in.json')]);
  });

  it('records a render without a face and carries on without hair metrics', async () => {
    h.hairFails = true;
    h.noFace = new Set(['none', 'p2_render', 'open-aa_render']);
    const r = await suite();
    expect(r.error).toBeUndefined();
    expect(results('r1').perPhoto.p2).toMatchObject({ error: 'no face detected on render' });
    expect(r.err).toContain('hair metrics skipped: segmenter missing');
    expect(r.err).toContain('open-mouth aa: no face on render');
  });

  it('stops after hair QA with --hair-qa-only', async () => {
    const r = await suite('--hair-qa-only');
    expect(r.out).toContain('hairqa.scalp.coverage');
    expect(fs.existsSync(path.join(review(), 'r1/hairqa.json'))).toBe(true);
    expect(fs.existsSync(path.join(review(), 'r1/results.json'))).toBe(false);
    expect(h.closed).toBe(2);
  });

  it('fails when the model render has no face, and rejects an unknown shading', async () => {
    h.modelFace = false;
    expect((await suite()).error?.message).toContain('model landmarks not found');
    expect(h.closed).toBe(2);
    expect((await suite('--shading', 'v3')).error?.message).toBe('--shading v1|v2|site');
  });
});

describe('likeness setup', () => {
  const bytes = { 'face_landmarker.task': '', 'selfie_multiclass_256x256.tflite': '' };
  it('creates the Python envs and refuses a model with the wrong hash', async () => {
    vi.stubEnv('OWYN_LIKENESS_PYTHON', path.join(tmp, 'no-py'));
    vi.stubEnv('OWYN_REALISM_PYTHON', path.join(tmp, 'no-real'));
    vi.stubEnv('OWYN_FACE_LANDMARKER', path.join(tmp, 'no-task'));
    vi.stubGlobal('fetch', async () => new Response('tampered'));
    const r = await run('--setup', '--realism');
    expect(r.error?.message).toContain('face_landmarker.task sha256 mismatch');
    expect(h.python.filter((c) => c[1] === 'venv')).toHaveLength(2);
    expect(h.python.filter((c) => c[1] === 'pip')).toHaveLength(2);
    expect(fs.existsSync(path.join(tmp, 'no-task'))).toBe(false);
  });

  it('refuses a wrong segmenter and does nothing when everything is there', async () => {
    vi.stubEnv('OWYN_HAIR_SEGMENTER', path.join(tmp, 'no-seg'));
    vi.stubGlobal('fetch', async () => new Response(bytes['selfie_multiclass_256x256.tflite']));
    expect((await run('--setup')).error?.message).toContain('selfie_multiclass sha256 mismatch');
    vi.stubEnv('OWYN_HAIR_SEGMENTER', py);
    const ok = await run('--setup');
    expect(ok.error).toBeUndefined();
    expect(h.python).toEqual([]);
  });

  it('runs setup first when something is missing, then fails without Chrome', async () => {
    vi.stubEnv('OWYN_FACE_LANDMARKER', path.join(tmp, 'no-task'));
    vi.stubGlobal('fetch', async () => new Response('x'));
    expect((await suite()).error?.message).toContain('sha256 mismatch');
  });
});

describe('comparing and rescoring runs', () => {
  const put = (id: string, v: object) => {
    fs.mkdirSync(path.join(review(), id), { recursive: true });
    fs.writeFileSync(path.join(review(), id, 'results.json'), JSON.stringify(v));
  };
  const photo = (nme: number) => ({ metrics: { nme, eyeApertureRatio: 1 } });

  it('compares photos common to both runs and exits 1 on a regression', async () => {
    put('a', { perPhoto: { x: photo(0.05), y: photo(0.05) }, aggregate: { 'mouth.aa.holePx': 0, nme: 9 } });
    put('b', { perPhoto: { x: photo(0.2), y: {} }, aggregate: { 'mouth.aa.holePx': 0 } });
    const r = await run('--compare', 'a', 'b');
    expect(r.out).toContain('photos compared: 1');
    expect(r.out).toContain('REGRESSION');
    expect(r.out).toContain('1 regression(s): nme');
    expect(r.code).toBe(1);
  });

  it('falls back to the history file, and says when a run is not in it', async () => {
    h.history = ['a', 'b'].map((runId) => JSON.stringify({ runId, aggregate: { nme: 0.05 } })).join('\n') + '\n';
    const r = await run('--compare', 'a', 'b');
    expect(r.out).toContain('no regressions');
    expect(r.code).toBe(0);
    expect((await run('--compare', 'a', 'zz')).error?.message).toBe('run zz not found');
  });

  it('rescores a run, replacing only the realism numbers', async () => {
    put('c', { aggregate: { nme: 1, 'real.old': 2 } });
    const r = await run('--rescore', 'c');
    expect(r.error).toBeUndefined();
    expect(results('c').aggregate).toEqual({ nme: 1, 'real.sat.cheek.log2': 0.123456 });
  });
});
