import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({
  baseline: null as string | null, written: [] as string[], anchors: '', heads: '', vertexCount: 100, wrongOrder: false,
  middleware: null as any, pageErrors: false, fps: 30, closed: 0, strand: 0.6, chdir: [] as string[],
}));

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const is = (f: unknown, n: string) => String(f).endsWith(path.join('data/art', n));
  const api = {
    ...real,
    existsSync: (f: any) => (is(f, 'realism-baseline.json') ? h.baseline !== null : real.existsSync(f)),
    readFileSync: ((f: any, o: any) =>
      is(f, 'realism-baseline.json') ? h.baseline : is(f, 'realism-anchors.json') ? h.anchors : String(f).endsWith('alignments.json') ? '{"c1":{}}' : real.readFileSync(f, o)) as typeof real.readFileSync,
    writeFileSync: ((f: any, d: any) => (is(f, 'realism-baseline.json') ? void h.written.push(String(d)) : real.writeFileSync(f, d))) as typeof real.writeFileSync,
  };
  return { ...api, default: api };
});
vi.mock('node:child_process', () => ({ execFileSync: () => Buffer.from(h.heads) }));
vi.mock('vite', () => ({
  createServer: async (o: any) => {
    o.plugins[0].configureServer({ middlewares: { use: (f: unknown) => (h.middleware = f) } });
    return { listen: async () => {}, close: async () => void h.closed++, resolvedUrls: { local: ['http://smoke/'] } };
  },
}));
vi.mock('playwright-core', () => {
  const data = () => {
    const p = new PNG({ width: 8, height: 8 });
    return `data:image/png;base64,${PNG.sync.write(p).toString('base64')}`;
  };
  // model points by anchor vertex index (the anchors file maps landmark id -> the same number)
  const at: Record<number, number[]> = { 1: [0, 0, 0.1], 152: [0, -0.05, 0.09], 33: [-0.03, 0.03, 0.08], 263: [0.03, 0.03, 0.08] };
  const likeness = () => ({
    ready: true,
    load: () => ({ min: [-0.1, -0.15, -0.1], max: [0.1, 0.15, 0.1] }),
    vertices: (ids: number[]) => ({ count: h.vertexCount, points: ids.map((i) => (h.wrongOrder ? [0, 0, 0] : (at[i] ?? [0.01, -0.02, 0.09]))) }),
    render: data,
    drawStats: () => ({ calls: 10, triangles: 1000 }),
    skinPoints: (_v: unknown, pts: unknown[]) => pts.map((_, i) => (i ? [0, 0, 0.1, 0, 0, 1] : null)),
  });
  const newPage = async () => {
    const handlers: Record<string, (x: any) => void> = {};
    return {
      on: (e: string, f: (x: any) => void) => void (handlers[e] = f),
      goto: async () => {
        handlers.console?.({ type: () => 'log', text: () => 'Shader Error in a log line' });
        if (h.pageErrors) {
          handlers.pageerror?.(new Error('page blew up'));
          handlers.console?.({ type: () => 'error', text: () => 'THREE.WebGLProgram: nope' });
        }
      },
      waitForFunction: async (f: () => unknown) => {
        (globalThis as any).window = { likeness: likeness() };
        f();
      },
      waitForEvent: async (_e: string, o: { predicate: (m: any) => boolean }) => void expect(o.predicate({ text: () => '52 morph targets' })).toBe(true),
      waitForTimeout: async () => {},
      evaluate: async (f: any, a?: unknown) => (typeof f === 'string' ? h.fps : f(a)),
      close: async () => {},
    };
  };
  return { chromium: { launch: async () => ({ newPage, close: async () => void h.closed++ }) } };
});
vi.mock('../likeness/hairqa-run', () => ({ hairQuality: async () => ({ 'hairqa.scalp.gapMm2': 3 }) }));
vi.mock('../likeness/mouthholes', () => ({ mouthHoles: async () => ({ 'mouth.aa.holePx': 0 }) }));
vi.mock('./beard', () => ({
  closeUp: () => ({ strandCoh: h.strand, contactShadowDL: 2 }),
  silhouette: (_s: unknown, n: string) => ({ [`${n}.roughMm`]: 0.5 }),
  chinFront: () => ({ strandCoh: 0.5, bad: NaN }),
  parallaxHeight: (v: unknown[]) => ({ 'parallax.heightMm': v.length }),
}));
vi.mock('../lipsync/align.ts', () => ({ ALIGNMENTS: 'alignments.json' }));
vi.mock('../lipsync/audio.ts', () => ({
  findChrome: () => '/chrome',
  loadClips: () => [{ id: 'c1' }, { id: 'unaligned' }],
  decodeAll: async () => new Map([['c1', { pcm: new Float32Array(4), rate: 1 }]]),
}));
vi.mock('../lipsync/geom.ts', () => ({ loadMeshes: async () => new Map([['head', { morphTargetDictionary: { jawOpen: 0 } }]]) }));
vi.mock('../lipsync/landmarks.ts', () => ({ loadLandmarks: async () => ({ pose: {} }) }));
vi.mock('../lipsync/eval.ts', () => ({ envelopeRms: () => [], measureClip: () => ({}), simulate: () => ({}), summarise: () => ({ 'aperture r': 0.8, none: NaN }) }));
vi.mock('../../src/lipsync.ts', () => ({ DEFAULT_LIPSYNC: {}, rigOf: (f: (k: string) => boolean) => f('jawOpen') }));
vi.mock('../../src/lipprofile.ts', () => ({ PROFILES: { owyn: { options: {} } } }));

const script = fileURLToPath(new URL('./smoke.ts', import.meta.url));
let tmp: string;
let head: string;
let out: string;
const run = (...args: string[]) => runScript(() => import('./smoke'), ['--out', out, ...args], script);
const measured = () => JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8'))[head];
const sha = () => createHash('sha256').update(fs.readFileSync(head)).digest('hex');

/** a minimal GLB with no textures, so the real strip step runs */
function glb() {
  const json = Buffer.from(JSON.stringify({}));
  const b = Buffer.alloc(20 + json.length + 8);
  b.write('glTF', 0);
  b.writeUInt32LE(json.length, 12);
  json.copy(b, 20);
  return b;
}

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-smoke-'));
  head = path.join(tmp, 'head.glb');
  out = path.join(tmp, 'out');
  fs.writeFileSync(head, glb());
  vi.spyOn(process, 'chdir').mockImplementation((d) => void h.chdir.push(d));
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  delete (globalThis as any).window;
});
beforeEach(() => {
  Object.assign(h, { baseline: null, heads: `${head}\n`, vertexCount: 100, wrongOrder: false, pageErrors: false, fps: 30, closed: 0, strand: 0.6 });
  h.written.length = 0;
  h.anchors = JSON.stringify({ vertexCount: 100, vertex: Object.fromEntries([1, 152, 33, 263, 6, 17, 0, 234, 454, 425, 434, 205, 214, 168, 397, 172].map((i) => [i, i])) });
});

describe('realism smoke run', () => {
  it('measures every committed head and writes a baseline on --update, then passes against it', async () => {
    const r = await run('--update');
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(0);
    const n = measured().numbers;
    expect(n).toMatchObject({ 'render.calls': 10, 'render.fps': 30, 'render.shaderErrors': 0, 'beard.strandCoh': 0.6, 'beard.contactShadowDL': 2, 'beard.front.strandCoh': 0.5, 'beard.parallax.heightMm': 3, 'lipsync.aperture r': 0.8, 'mouth.aa.holePx': 0 });
    expect(n).not.toHaveProperty('beard.front.bad');
    expect(n).not.toHaveProperty('lipsync.none');
    expect(JSON.parse(h.written[0]!)[head].sha256).toBe(sha());
    expect(h.closed).toBe(2);
    h.baseline = h.written[0]!;
    const again = await run();
    expect(again.code).toBe(0);
    expect(again.out).toContain(`ok ${head}`);
    expect(h.written).toHaveLength(1);
  });

  it('serves the head under test in place of the default one', async () => {
    await run('--update');
    const got: unknown[] = [];
    const res = { setHeader: (_k: string, v: string) => got.push(v), end: (b: Buffer) => got.push(b.subarray(0, 4).toString()) };
    for (const url of ['/__glb', '/models/head.glb?x']) h.middleware({ url }, res, () => got.push('next'));
    h.middleware({}, res, () => got.push('next'));
    expect(got).toEqual(['model/gltf-binary', 'glTF', 'model/gltf-binary', 'glTF', 'next']);
  });

  it('fails on a regression, page errors, a changed head and low fps, and reports improvements', async () => {
    await run('--update');
    const base = JSON.parse(h.written[0]!);
    base[head].sha256 = 'other';
    base[head].numbers['mouth.aa.holePx'] = 0;
    base[head].numbers['beard.profile.roughMm'] = 0.1;
    base[head].numbers['beard.edgeSpecks'] = 1;
    h.baseline = JSON.stringify(base);
    h.strand = 0.2;
    h.pageErrors = true;
    h.fps = 0.01;
    const r = await run();
    expect(r.code).toBe(1);
    expect(r.err).toContain('the head changed since its baseline was taken');
    expect(r.err).toContain('page or shader error(s)');
    expect(r.err).toContain('beard.strandCoh: 0.6 -> 0.2');
    expect(r.err).toContain('beard.edgeSpecks: 1 -> not measured');
    expect(r.err).toContain('render.fps');
    expect(r.out).toContain('improved beyond the band (tighten with npm run realism:baseline): beard.profile.roughMm');
  });

  it('fails a head with no baseline, and adopts a CI artifact with --from', async () => {
    const r = await run();
    expect(r.code).toBe(1);
    expect(r.err).toContain('no baseline for this head');
    const from = path.join(tmp, 'ci.json');
    fs.writeFileSync(from, '{"x":1}');
    expect((await run('--update', '--from', from)).code).toBe(0);
    expect(h.written.at(-1)).toBe('{\n "x": 1\n}\n');
  });

  it('refuses anchors that no longer fit the head', async () => {
    h.vertexCount = 99;
    expect((await run()).error?.message).toContain('head has 99 vertices');
    h.vertexCount = 100;
    h.wrongOrder = true;
    expect((await run()).error?.message).toContain('anchors are not where expected');
    expect(h.closed).toBe(4);
  });

  it('measures heads only: the committed body is not one', async () => {
    h.heads = `public/models/body.glb\n${head}\n`;
    expect((await run('--update')).error).toBeUndefined();
    expect(Object.keys(JSON.parse(h.written[0]!))).toEqual([head]);
    h.heads = 'public/models/body.glb\n';
    expect((await run()).error?.message).toBe('no committed head in public/models');
  });

  it('needs a committed head', async () => {
    h.heads = '';
    expect((await run()).error?.message).toBe('no committed head in public/models');
  });
});
