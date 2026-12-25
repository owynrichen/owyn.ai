import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, Exit, run } from '../test/run.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { createHash } from 'node:crypto';
import { againstVideo, envelopeRms, FPS, measureClip, simulate, summarise, type Frame } from './eval.ts';
import { loadLandmarks, type Pose } from './landmarks.ts';
import { DEFAULT_LIPSYNC } from '../../src/lipsync.ts';
import { stubAudio, clipsInVfs } from './test/clips.ts';

// one expression is enough to compare
vi.mock('../../src/expressions.ts', async (real) => {
  const m = await real<typeof import('../../src/expressions.ts')>();
  return { ...m, EXPRESSIONS_LIBRARY: m.EXPRESSIONS_LIBRARY.slice(0, 1) };
});
vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);

const rest: Pose = { gap: 8, aperture: 0, width: 1, protr: 0, teethDist: 10, bite: 10, show: 0, square: NaN, jaw: 0, asym: NaN };
/** one second of frames: `at` changes the pose between two times */
const frames = (...at: Array<[number, number, Partial<Pose>]>): Frame[] =>
  Array.from({ length: FPS }, (_, i) => {
    const t = i / FPS;
    return { t, w: {}, p: Object.assign({ ...rest }, ...at.filter(([a, b]) => t >= a && t <= b).map((x) => x[2])) as Pose };
  });
const silent = new Array<number>(FPS).fill(0);

describe('lip-sync measurements', () => {
  it('times a closure against the middle of its p/b/m, and counts a missed one', () => {
    const f = frames([0.22, 0.29, { gap: 0 }], [0.33, 0.34, { gap: 0 }]);
    const { tokens } = measureClip(f, [['P', 0.2, 0.3], ['M', 0.6, 0.7]], silent);
    expect(tokens.closure[0]).toMatchObject({ hit: 1 });
    // the closed run nearest the centre, not the later one
    expect(Math.abs(tokens.closure[0]!.err)).toBeLessThan(10);
    expect(tokens.closure[1]).toEqual({ hit: 0, err: NaN });
  });

  it('counts how long f/v stay tucked, and judges ch/sh and rounded sounds at their place', () => {
    const f = frames(
      [0.1, 0.2, { bite: 0, show: 2, teethDist: 1 }],
      [0.3, 0.4, { protr: 4, square: 0.9, width: 0.8, jaw: 1, show: 2 }],
      [0.5, 0.6, { width: 0.7, protr: 6 }],
    );
    const { tokens } = measureClip(f, [['F', 0.1, 0.2], ['CH', 0.3, 0.4], ['SH', 0.8, 0.9], ['OW1', 0.5, 0.6]], silent);
    expect(tokens.ff[0]).toMatchObject({ dist: 1, bite: 0, show: 2 });
    expect(tokens.ff[0]!.held).toBeGreaterThanOrEqual(0.09);
    expect(tokens.ch.map((c) => c.ok)).toEqual([true, false]);
    expect(tokens.round[0]).toEqual({ width: 0.7, protr: 6 });
  });

  it('splits peaks by stress and leaves silences and frameless phones out', () => {
    const f = frames([0.1, 0.2, { aperture: 10, jaw: 8 }], [0.3, 0.4, { aperture: 5, jaw: 4 }]);
    const { tokens } = measureClip(f, [['AA1', 0.1, 0.2], ['AA0', 0.3, 0.4], ['sil', 0.5, 0.6], ['sp', 0.5, 0.6], ['spn', 0.5, 0.6], ['', 0.5, 0.6], ['T', 5, 6]], silent);
    expect(tokens.stress).toEqual({ s: [10], u: [5], sj: [8], uj: [4] });
    expect(tokens.peaks).toEqual({ AA: [10, 5] });
  });

  it('finds the lag of the mouth behind the sound, jaw speed limits and the opening in silence', () => {
    const loud = (i: number) => Math.exp(-(((i - 20) / 4) ** 2)) + Math.exp(-(((i - 45) / 6) ** 2));
    const env = Array.from({ length: FPS }, (_, i) => loud(i));
    const f = frames([0, 1, { asym: 0.1 }]).map((x, i) => ({ ...x, p: { ...x.p, aperture: 10 * loud(i - 5) + 1, jaw: i === 30 ? 20 : 0 } }));
    const m = measureClip(f, [], env);
    expect(m.open.lag).toBeGreaterThanOrEqual(75);
    expect(m.open.lag).toBeLessThanOrEqual(90);
    expect(m.open.r).toBeGreaterThan(0.95);
    expect(m.violations).toBe(2);
    expect(m.seconds).toBe(1);
    expect(m.jerk).toBeGreaterThan(0);
    expect(m.silent).toBeGreaterThan(0.09);
    expect(m.silent).toBeLessThan(0.3);
    expect(m.asym).toBeCloseTo(0.1);
    // a mouth that never moves has no lag
    expect(measureClip(frames(), [], env).open).toEqual({ r: NaN, lag: NaN });
  });

  it('summarises clips into the report numbers', () => {
    const phones: Array<[string, number, number]> = [['P', 0.2, 0.3], ['F', 0.1, 0.2], ['CH', 0.3, 0.4], ['UW1', 0.5, 0.6], ['AA1', 0.6, 0.65], ['AA0', 0.7, 0.75], ...Array.from({ length: 3 }, (): [string, number, number] => ['AA1', 0.6, 0.65])];
    const f = frames([0.22, 0.29, { gap: 0 }], [0.1, 0.2, { bite: 0, show: 2, teethDist: 1 }], [0.6, 0.65, { aperture: 8, jaw: 6 }], [0.7, 0.75, { aperture: 4, jaw: 3 }]);
    const s = summarise([measureClip(f, phones, silent.map((_, i) => (i > 30 ? 1 : 0)))]);
    expect(s).toMatchObject({
      'closure p/b/m closed %': 100, 'closure centre within 25 ms %': 100, 'f/v tucked, seen >= 60 ms %': 100, 'f/v any lip vertex within 2 mm % (old)': 100,
      'ch/sh/zh/jh flared %': 0, 'rounded width % of neutral': 100, 'stressed/unstressed aperture': 2, 'stressed/unstressed jaw': 2,
      'tokens p/b/m': 1, 'tokens f/v': 1, 'tokens ch/sh/zh/jh': 1, 'tokens rounded': 1,
    });
    expect(s['same-phoneme peak spread %']).toBeGreaterThan(0);
  });

  it('takes the loudness on the same 60 fps clock as the frames', () => {
    const rate = 6000;
    const pcm = Float32Array.from({ length: rate }, (_, i) => (i > rate / 2 ? 0.5 : 0));
    const e = envelopeRms(pcm, rate);
    expect(e).toHaveLength(84);
    expect([e[0], e[20], e[60]]).toEqual([0, 0, 0.5]);
  });

  it('drives the head as the client does: lips shut for a p and open for a vowel', async () => {
    const head = await loadLandmarks('public/models/head.glb');
    const clip = { id: 'c', set: 'live' as const, path: '', text: 'pa', track: [{ t: 0.1, viseme: 'viseme_PP', weight: 1, phoneme: 'P' }, { t: 0.3, viseme: 'viseme_aa', weight: 1, phoneme: 'AA', stress: 1 }, { t: 0.6, viseme: 'viseme_sil', weight: 1 }] };
    const pcm = Float32Array.from({ length: 8000 }, (_, i) => (i > 2400 && i < 4800 ? 0.3 * Math.sin(i / 3) : 0));
    const out = simulate(clip, pcm, 8000, DEFAULT_LIPSYNC, head.pose, { mouthSmileLeft: 0.3 });
    const at = (t: number) => out.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    expect(at(0.45).p.aperture).toBeGreaterThan(at(0.2).p.aperture + 3);
    expect(at(0.45).w.mouthSmileLeft).toBeGreaterThanOrEqual(0.1);
    expect(out[0]!.t).toBeCloseTo(-0.1);
  });
});

describe('againstVideo', () => {
  it('gives the overlay’s averages for this very head and way of speaking', () => {
    vfs.put('/virtual/h.glb', 'glb');
    const sha256 = createHash('sha256').update('glb').digest('hex');
    const run = (over: object) => ({ sha256, profile: 'owyn', modes: { lips: { measures: { cornerUp: { rmse: 2 } } } }, ...over });
    vfs.put('/virtual/v.json', { runs: { 'reading/h': run({}), 'expressions/h': run({ sha256: 'other' }), 'x/h': run({ profile: 'generic' }) } });
    expect(againstVideo('/virtual/h.glb', 'owyn', '/virtual/v.json')).toEqual({ reading: { cornerUp: { rmse: 2 } } });
    expect(againstVideo('/virtual/h.glb', 'owyn', '/virtual/none.json')).toEqual({});
  });
});

describe('eval.ts', () => {
  const load = (args: string[]) => run(() => import('./eval.ts'), args, 'eval.ts');
  beforeEach(() => {
    vfs.reset();
    resetBrowser();
    stubAudio();
    clipsInVfs();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('scores every aligned clip, and writes metrics and a CSV per clip with --out', async () => {
    const { out, tables } = captureConsole();
    await load(['--out', '/virtual/out', '--opts', '{"gain":1}']);
    expect(out()).toContain('public/models/head.glb (rig ');
    expect(out()).toContain('2 clips');
    expect(Object.keys((tables[0] as any)['tokens p/b/m'])).toEqual(['all', 'live', 'prebaked']);
    const metrics = vfs.json('/virtual/out/metrics.json');
    expect(metrics.clips.map((c: any) => c.clip)).toEqual(['live-1', 'hmm']);
    expect(metrics.summary.all['tokens p/b/m']).toBe(3);
    expect(vfs.text('/virtual/out/live-1.csv')!.split('\n')[0]).toMatch(/^t,gap,aperture,.*asym,.*jawOpen/);
    expect(fake.launches).toHaveLength(1);
  });

  it('runs only the named clips, without writing anything by default', async () => {
    captureConsole();
    await load(['--clips', 'hmm', '--profile', 'generic', '--head', 'public/models/head.glb']);
    expect([...vfs.vfs.files.keys()].some((k) => k.endsWith('.csv'))).toBe(false);
  });

  it('compares expressions held through the clips', { timeout: 60_000 }, async () => {
    const { out } = captureConsole();
    await expect(load(['--clips', 'hmm', '--expr', 'warm:0.5', '--out', '/virtual/x'])).rejects.toBeInstanceOf(Exit);
    expect(out()).toContain('expression held at 0.5 x measured');
    expect(out()).toMatch(/closure p\/b\/m closed %\s+\(none\) [\d.]+ \| warm /);
    const j = vfs.json('/virtual/x/expressions.json');
    expect(j.gain).toBe(0.5);
    expect(Object.keys(j.table)).toEqual(['(none)', 'warm']);
    await expect(load(['--clips', 'hmm', '--expr', 'all'])).rejects.toBeInstanceOf(Exit);
    expect(out()).toContain('expression held at 1 x measured');
  });
});
