// The tools that render heads in a browser: the browser, the dev server, Python and ffmpeg are faked; what they are
// asked to draw and where the results go is checked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, Exit, run } from '../test/run.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { clipsInVfs, stubAudio } from './test/clips.ts';
import { readingInVfs, row } from './test/reading.ts';
import { renderFaces } from './face.ts';
import { CACHE, PYTHON } from './response.ts';
import { EXPRESSIONS_LIBRARY } from '../../src/expressions.ts';
import { PNG } from 'pngjs';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);
vi.mock('vite', async (real) => ({ ...(await real<object>()), ...(await import('../test/browser.ts')).vite }));
// real PNG coding of full-size screenshots is slow under coverage: only sizes matter here
vi.mock('pngjs', async () => (await import('../test/browser.ts')).pngjs);
// two expressions (one provisional) are enough, and keep the sheets small
vi.mock('../../src/expressions.ts', async (real) => {
  const m = await real<typeof import('../../src/expressions.ts')>();
  const [warm, other] = m.EXPRESSIONS_LIBRARY;
  return { ...m, EXPRESSIONS_LIBRARY: [warm!, { ...other!, source: 'provisional', added: ['cheekSquintLeft'] }] };
});
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

/** what the pages were asked to draw */
let drawn: Array<Record<string, number>>;
let loaded: unknown[][];
let labels: string[];
let clicked: string[];
beforeEach(() => {
  vfs.reset();
  resetBrowser();
  execFileSync.mockReset();
  drawn = [];
  loaded = [];
  labels = [];
  clicked = [];
  vfs.put('public/models/head.glb', 'glb');
  const label = { set textContent(t: string) { labels.push(t); } };
  vi.stubGlobal('window', {
    lip: { load: async (...a: unknown[]) => void loaded.push(a), render: (w: Record<string, number>) => void drawn.push(w) },
    __owynPose: (w: Record<string, number>, view: unknown) => (drawn.push(w), loaded.push([view])),
  });
  vi.stubGlobal('document', {
    body: { appendChild: () => {} },
    createElement: () => ({}),
    getElementById: () => label,
    querySelector: (s: string) => (s === 'canvas' ? { toDataURL: () => `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}` } : { click: () => void clicked.push(s) }),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('face renders', () => {
  it('renders one clay JPEG per set of weights and cleans up the copied head', async () => {
    await renderFaces('public/models/head.glb', [{}, { jawOpen: 1 }], '/virtual/faces', 8370, true, { jawOpen: { up: 1 } });
    expect(drawn).toEqual([{}, { jawOpen: 1 }]);
    expect(loaded).toEqual([['/tools/lipsync/_render.glb', 0, true, true, { jawOpen: { up: 1 } }]]);
    expect(vfs.text('/virtual/faces/00001.jpg')).toBe('jpg');
    expect(fake.served).toBe(8370);
    expect(fake.closed).toBe(2);
    expect(vfs.vfs.removed.at(-1)).toBe('tools/lipsync/_render.glb');
    vi.stubEnv('LIP_PORT', '8371');
    await renderFaces('public/models/head.glb', [], '/virtual/faces');
    expect(fake.served).toBe(8371);
  });
});

describe('exprs.ts', () => {
  const load = (args: string[]) => run(() => import('./exprs.ts'), args, 'exprs.ts');

  it('compares MediaPipe’s reading of each expression with the recipe', async () => {
    execFileSync.mockImplementation((_py: string, [, , out]: string[]) => {
      // the head shows every key at half the recipe's weight
      vfs.put(out!, [row(0, undefined, Object.fromEntries(EXPRESSIONS_LIBRARY.flatMap((e) => Object.keys(e.weights)).map((k) => [k, 0]))),
        ...EXPRESSIONS_LIBRARY.map((e) => row(0, undefined, Object.fromEntries(Object.entries(e.weights).map(([k, v]) => [k, v / 2]))))]);
    });
    vfs.put('/virtual/pulls.json', { pulls: { mouthSmileLeft: { up: 2 } } });
    const { out } = captureConsole();
    await load(['read', 'public/models/head.glb', '/virtual/out', '--hair', '--pulls', '/virtual/pulls.json']);
    expect(execFileSync.mock.calls[0]![0]).toBe(PYTHON);
    expect(execFileSync.mock.calls[0]![1][1]).toBe(`${CACHE}/expr-head-pulls-hair`);
    expect(drawn).toHaveLength(EXPRESSIONS_LIBRARY.length + 1);
    const warm = vfs.json('/virtual/out/mediapipe-hair.json').head.find((t: any) => t.id === 'warm');
    expect(warm.keys.mouthSmileLeft.head).toBeCloseTo(warm.keys.mouthSmileLeft.owyn / 2, 1);
    expect(warm.meanAbsErr).toBeGreaterThan(0);
    expect(out()).toMatch(/warm +err [\d.]+ .*mouthSmileLeft/);
    await load(['read', 'public/models/head.glb', '/virtual/out']);
    expect(vfs.json('/virtual/out/mediapipe.json')).toHaveProperty('head');
  });

  it('shoots a strip per expression and a video per head in the client', async () => {
    fake.logs.push('a.glb loaded: ok', 'b.glb loaded: ok');
    const { out } = captureConsole();
    await load(['shots', 'http://localhost:8372', 'a,b', '/virtual/shots']);
    expect(fake.visited).toEqual(['http://localhost:8372/?clay=skin&body=0&head=a&tier=high&renderer=webgl', 'http://localhost:8372/?clay=skin&body=0&head=b&tier=high&renderer=webgl']);
    expect(fake.routed).toBe(2);
    expect(clicked).toHaveLength(2 * EXPRESSIONS_LIBRARY.length);
    expect(labels).toContain(`${EXPRESSIONS_LIBRARY[0]!.label} · a`);
    const strip = PNG.sync.read(vfs.vfs.files.get('/virtual/shots/warm.png')!);
    expect([strip.width, strip.height]).toEqual([4 * 420, 2 * 520]);
    expect(vfs.text('/virtual/shots/all-b.webm')).toContain('video.webm');
    expect(out()).toContain('2 strips');
    const setting = fake.initScripts[0]![0];
    const stored: string[][] = [];
    vi.stubGlobal('localStorage', { setItem: (...a: string[]) => stored.push(a) });
    setting();
    expect(stored[0]![0]).toBe('owyn:settings');
  });

  it('fails when the head does not load', async () => {
    fake.logs.push('nothing');
    captureConsole();
    await expect(load(['shots', 'http://x', 'a', '/virtual/shots'])).rejects.toThrow('a not loaded: nothing');
    expect(fake.closed).toBe(1);
  });

  it('needs a command', async () => {
    const { out } = captureConsole();
    await expect(load([])).rejects.toBeInstanceOf(Exit);
    expect(out()).toContain('usage: exprs.ts read|shots');
  });
});

describe('poses.ts', () => {
  const load = (args: string[]) => run(() => import('./poses.ts'), args, 'poses.ts');

  it('sheets rows of poses per head, with mixes, expression ids and a pulled row', async () => {
    fake.logs.push('a.glb loaded', 'error: shader', 'warn: api/x 404');
    vfs.put('/virtual/pulls.json', { pulls: { jawOpen: { up: 1 } } });
    const { out } = captureConsole();
    await load(['http://localhost:8373', 'a', '/virtual/p/out.png', '--yaw', '30', '--zoom', '2', '--query', 'x=1', '--pulls', '/virtual/pulls.json',
      'browDown=.5 jawOpen', 'warm*0.5', 'warm', 'jawOpen=1', 'mouthSmile', 'mouthSmileLeft=.2']);
    expect(fake.visited[0]).toBe('http://localhost:8373/?clay=skin&body=0&renderer=webgl&debug=1&expr=off&windviz=0&tier=high&head=a&x=1');
    expect(drawn.slice(0, 2)).toEqual([{}, { browDownLeft: 0.5, browDownRight: 0.5, jawOpen: 1 }]);
    expect(drawn[2]!.mouthSmileLeft).toBeCloseTo(EXPRESSIONS_LIBRARY.find((e) => e.id === 'warm')!.weights.mouthSmileLeft! / 2);
    expect(drawn[5]).toEqual({ mouthSmileLeft: 1, mouthSmileRight: 1 });
    expect(drawn[6]).toEqual({ mouthSmileLeft: 0.2 });
    expect(loaded[0]).toEqual([{ yaw: 30, zoom: 2 }]);
    expect(labels).toContain('rest · a + pulls');
    const sheet = PNG.sync.read(vfs.vfs.files.get('/virtual/p/out.png')!);
    // seven poses wrap at six, two rows of heads
    expect([sheet.width, sheet.height]).toEqual([6 * 420, 2 * 2 * 520]);
    expect(out()).toContain('error: shader');
    expect(out()).not.toContain('api/x');
    const stored: string[][] = [];
    vi.stubGlobal('localStorage', { setItem: (...a: string[]) => stored.push(a) });
    fake.initScripts[0]![0](fake.initScripts[0]![1]);
    expect(stored[0]).toEqual(['owyn:facepulls', JSON.stringify({ v: 1, heads: { a: { jawOpen: { up: 1 } } } })]);
  });

  it('fails when the head does not load', async () => {
    captureConsole();
    await expect(load(['http://x', 'a', 'out.png'])).rejects.toThrow('a not loaded');
    expect(fake.closed).toBe(1);
  });
});

describe('strips.ts', () => {
  const load = (args: string[]) => run(() => import('./strips.ts'), args, 'strips.ts');
  const csv = () => vfs.put('/virtual/eval/clip.csv', ['t,gap,aperture,width,protr,teethDist,bite,show,square,jaw,asym,jawOpen',
    ...Array.from({ length: 10 }, (_, i) => `${(i / 10).toFixed(3)},0,0,1,0,0,0,0,NaN,0,NaN,${i / 10}`)].join('\n') + '\n');

  it('renders every frame of each clip from its CSV, and a sheet of every nth', async () => {
    csv();
    const { out } = captureConsole();
    await load(['/virtual/eval', '--clips', 'clip', '--yaw', '0', '--every', '5', '--port', '8374', '--hair']);
    expect(fake.served).toBe(8374);
    expect(loaded[0]).toEqual(['/tools/lipsync/_render.glb', 0, true]);
    expect(drawn).toHaveLength(10);
    expect(drawn[3]).toEqual({ jawOpen: 0.3 });
    expect(vfs.vfs.files.has('/virtual/eval/frames/clip-y0/0009.png')).toBe(true);
    expect(PNG.sync.read(vfs.vfs.files.get('/virtual/eval/clip-y0.png')!).width).toBe(8 * 320);
    expect(out()).toContain('10 frames');
    expect(vfs.vfs.removed).toContain('tools/lipsync/_render.glb');
  });

  it('with --phones, picks the middle frame of each such phone and labels it', async () => {
    csv();
    vfs.put('tools/lipsync/alignments.json', { clip: [['F', 0.2, 0.4], ['AA1', 0.4, 0.6], ['V1', 0.6, 0.8]] });
    const { out } = captureConsole();
    await load(['/virtual/eval', '--clips', 'clip', '--phones', 'F,V']);
    expect(drawn.map((w) => w.jawOpen)).toEqual([0.3, 0.7, 0.3, 0.7]);
    expect(out()).toContain('phones-FV-y40.png (2 phones)');
  });
});

describe('flowvideo.ts', () => {
  const load = (args: string[]) => run(() => import('./flowvideo.ts'), args, 'flowvideo.ts');
  beforeEach(() => {
    execFileSync.mockImplementation((bin: string, args: string[]) => void (bin !== PYTHON && vfs.put(args.at(-1)!, 'mp4')));
    vi.stubEnv('FFMPEG', '');
  });

  it('plots both ways of speaking against his, renders them and joins them with the sound', async () => {
    readingInVfs();
    vi.stubEnv('FFMPEG', '/bin/ff');
    let plot: any;
    execFileSync.mockImplementation((bin: string, args: string[]) => {
      if (bin === PYTHON) plot = vfs.json(`${args[1]}/plot.json`);
      else vfs.put(args.at(-1)!, 'mp4');
    });
    const { out } = captureConsole();
    await load(['/virtual/video', '--from', '1', '--to', '1.5', '--yaw', '20']);
    expect(plot.profiles).toEqual(['owyn-1', 'owyn']);
    expect(plot.curves.corner).toHaveProperty('owyn_himself');
    expect(drawn).toHaveLength(2 * plot.curves.gap.owyn.length);
    expect(loaded[0]).toEqual(['/tools/lipsync/_render.glb', 20]);
    expect(execFileSync.mock.calls[1]![0]).toBe('/bin/ff');
    expect(execFileSync.mock.calls[1]![1]).toContain(`${CACHE}/script.wav`);
    expect(execFileSync.mock.calls[1]![1]).not.toContain('-af');
    expect(out()).toContain('/virtual/video/reading.mp4');
  });

  it('slows a named clip down', async () => {
    readingInVfs(); // the response model lives in the private cache, which CI doesn't have
    stubAudio();
    clipsInVfs();
    let plot: any;
    execFileSync.mockImplementation((bin: string, args: string[]) => {
      if (bin === PYTHON) plot = vfs.json(`${args[1]}/plot.json`);
      else vfs.put(args.at(-1)!, 'mp4');
    });
    const { out } = captureConsole();
    await load(['/virtual/video', '--clip', 'hmm', '--slow', '0.25', '--to', '0.5', '--name', 'slow', '--profiles', 'owyn']);
    const ffmpeg = execFileSync.mock.calls[1]!;
    expect(ffmpeg[1]).toContain('atempo=0.5,atempo=0.5');
    expect(ffmpeg[0]).toBeDefined();
    expect(plot).toMatchObject({ fps: 240, profiles: ['owyn'] });
    expect(plot.curves.gap).not.toHaveProperty('owyn_himself');
    expect(drawn.length).toBe(plot.curves.gap.owyn.length);
    expect(vfs.text('/virtual/video/slow.mp4')).toBe('mp4');
    expect(out()).toContain('/virtual/video/slow.mp4');
  });
});
