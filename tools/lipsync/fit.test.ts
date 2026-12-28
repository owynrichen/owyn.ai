import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, Exit, run } from '../test/run.ts';
import { readingInVfs, row, LINES } from './test/reading.ts';
import { drive, errors, fit, fresh, loadOverlay, loadReading, ours } from './fit.ts';
import { even, flow, prepare, strokes, withJitter } from './flow.ts';
import { CACHE, FEATURES, featuresOf, KEYS, loadResponse, predict, vectorOf } from './response.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));
const renderFaces = vi.hoisted(() => vi.fn(async (_head: string, _weights: Array<Record<string, number>>, _dir: string) => {}));
vi.mock('./face.ts', () => ({ renderFaces }));

beforeEach(() => {
  vfs.reset();
  readingInVfs();
  execFileSync.mockReset();
  renderFaces.mockClear();
});
afterEach(() => vi.restoreAllMocks());

const at = (name: (typeof FEATURES)[number]) => FEATURES.indexOf(name);

describe('the reading', () => {
  it('lines the rows up with the script: speech runs, and his values over his resting face', () => {
    const r = loadReading();
    expect(Math.max(...r.line)).toBe(LINES.length - 1);
    expect(r.line[0]).toBe(-1);
    expect(r.his[0]![at('gap')]).toBeCloseTo(0, 1);
    expect(r.neutral[at('width')]).toBeCloseTo(1, 1);
    expect(Math.max(...r.his.map((x) => x[at('gap')]!))).toBeGreaterThan(0.25);
    expect(r.track.some((v) => v.phoneme === 'P')).toBe(true);
    // brought up to the loudness of the voice clone's clips
    expect(Math.max(...r.env.values)).toBeGreaterThan(0.15);
  });

  it('drives our mouth at his frame times and reads it through the response model', () => {
    const r = loadReading();
    const w = drive(r, fresh().o);
    expect(w).toHaveLength(r.rows.length);
    expect(Math.max(...w.map((x) => x.jawOpen ?? 0))).toBeGreaterThan(0.1);
    const mine = ours(loadResponse('response-b11'), w);
    expect(mine[0]).toHaveLength(FEATURES.length);
    const e = errors(r.his, r.his, r.line.map((l) => l >= 0));
    expect(e.gap).toMatchObject({ rmse: 0, r: 1, bias: 0 });
    expect(e.gap!['our sd']).toBe(e.gap!['his sd']);
  });
});

describe('the reading as the overlay sees it', () => {
  it('measures both faces from the same quiet frames', () => {
    const { r, m } = loadOverlay('head-owyn-b15');
    expect(r.rest).toEqual([0, 2, 4, 6]);
    expect(r.his[3]).toEqual(expect.arrayContaining([expect.any(Number)]));
    const w = drive(r, fresh().o);
    const seen = new Map<string, number[]>();
    const mine = ours(m, w, r.rest, seen);
    const gaps = r.rest!.map((i) => mine[i]![at('gap')]!).sort((a, b) => a - b);
    expect(gaps[2]).toBeCloseTo(0);
    // a mouth seen before isn't worked out again
    const n = seen.size;
    expect(ours(m, w, r.rest, seen)).toEqual(mine);
    expect(seen.size).toBe(n);
  });
});

describe('response model', () => {
  it('predicts readings from the lip channels', () => {
    const m = loadResponse('response');
    expect(vectorOf({ jawOpen: 2 })).toEqual(KEYS.map((k) => (k === 'jawOpen' ? 1 : 0)));
    expect(predict(m, vectorOf({ jawOpen: 0.6 }))[at('gap')]).toBeGreaterThan(predict(m, vectorOf({}))[at('gap')]! + 0.1);
    expect(featuresOf(row(0))[at('jawOpen')]).toBe(0);
  });

  const sample = (args: string[]) => run(() => import('./response.ts'), args, 'response.ts');

  it('samples random mouths, measures them and fits a model that predicts them', async () => {
    let shown: Array<Record<string, number>> = [];
    renderFaces.mockImplementation(async (_h, weights) => void (shown = weights));
    execFileSync.mockImplementation((_py: string, [, , out]: string[]) => {
      vfs.put(out!, shown.map((w, i) => (i === 12 ? null : row(i, { gap: 0.5 * (w.jawOpen ?? 0), width: -0.2 * (w.lipRound ?? 0), pucker: w.mouthPucker ?? 0 }))));
    });
    const { tables } = captureConsole();
    await sample(['sample', 'head.glb', '120', 'r2']);
    expect(shown).toHaveLength(120);
    expect(shown[0]).toEqual({ mouthSmileLeft: 0.1, mouthSmileRight: 0.1 });
    expect(shown.some((w) => w.lipClosed && w.lipSeal !== undefined)).toBe(true);
    expect(renderFaces.mock.calls[0]![2]).toBe(`${CACHE}/r2-frames`);
    expect((tables[0] as any).gap.r2).toBeGreaterThan(0.5);
    const m = loadResponse('r2');
    expect(m.x).toHaveLength(119);
    expect(predict(m, vectorOf({ jawOpen: 0.4 }))[at('gap')]).toBeCloseTo(0.25, 1);
  });

  it('defaults to 1500 poses under the name `response`', async () => {
    execFileSync.mockImplementation(() => {
      throw new Error('no python');
    });
    await expect(sample(['sample', 'head.glb'])).rejects.toThrow('no python');
    expect(renderFaces.mock.calls[0]![1]).toHaveLength(1500);
    expect(renderFaces.mock.calls[0]![2]).toBe(`${CACHE}/response-frames`);
  });
});

describe('fit', { timeout: 120_000 }, () => {
  it('moves the table towards his mouth, within its limits', () => {
    const r = loadReading();
    const m = loadResponse('response-b11');
    const use = r.line.map((l) => l >= 0);
    const { o, params } = fit(r, m, use, 0.01);
    expect(params.every((q) => q.get() >= q.lo && q.get() <= q.hi)).toBe(true);
    expect(params.some((q) => Math.abs(q.get() - q.prior) > 0.01)).toBe(true);
    // as the fit counts: against how much he moves there
    const err = (opts: typeof o) => {
      const e = errors(r.his, ours(m, drive(r, opts)), use);
      return ['gap', 'width', 'chin', 'jawOpen', 'mouthPucker', 'corner', 'upper', 'lower'].reduce((s, k) => s + e[k]!.rmse / e[k]!['his sd'], 0);
    };
    expect(err(o)).toBeLessThan(err(fresh().o));
  });

  const main = (args: string[]) => run(() => import('./fit.ts'), args, 'fit.ts');

  it('prints the errors, held-out ones with --cv, and writes the fitted profile with --write', async () => {
    const { out, tables } = captureConsole();
    await main(['--cv', '--write', '--prior', '1']);
    expect(out()).toContain('held-out lines (5-fold), prior 1:');
    expect(out()).toContain('iteration 1: cost');
    expect(tables).toHaveLength(3);
    const file = vfs.text('src/owynflow.ts')!;
    for (const name of ['FLOW_SHAPES', 'FLOW_STRESS', 'FLOW_SCHWA', 'FLOW_ROUND_AHEAD', 'FLOW: Flow', 'FLOW_TIMING']) expect(file).toContain(name);
    expect(file).toMatch(/ {2}AA: \{ jaw: [\d.]+, lips: \{/);
  });

  it('stops before the final fit, or before writing, when asked', async () => {
    const { out } = captureConsole();
    await expect(main(['--no-final'])).rejects.toBeInstanceOf(Exit);
    expect(out()).not.toContain('fitted on every line');
    await expect(main([])).rejects.toBeInstanceOf(Exit);
    expect(out()).toContain('fitted on every line');
    expect(vfs.text('src/owynflow.ts')).toBeUndefined();
  });
});

describe('movement over time', () => {
  it('resamples onto an even clock and smooths out what is faster than the cut-off', () => {
    const t = Array.from({ length: 91 }, (_, i) => i / 30);
    expect(even(t, t.map(() => 5)).every((v) => Math.abs(v - 5) < 1e-9)).toBe(true);
    const ramp = even(t, t);
    expect(ramp[90]).toBeCloseTo(1.5, 3);
    const fast = even(t, t.map((_, i) => (i % 2 ? 1 : -1)));
    expect(Math.max(...fast.slice(20, 80).map(Math.abs))).toBeLessThan(0.45);
  });

  it('counts strokes between turning points, ignoring jitter', () => {
    const y = Array.from({ length: 121 }, (_, i) => 5 * Math.sin((2 * Math.PI * i) / 60) + 0.1 * Math.sin(i * 3));
    const v = y.map((x, i) => (x - y[Math.max(0, i - 1)]!) * 60);
    const s = strokes(y, v, 1);
    expect(s.length).toBeGreaterThanOrEqual(4);
    expect(s[1]!.amp).toBeCloseTo(10, 0);
    expect(s[1]!.s).toBeCloseTo(0.5, 1);
    expect(s[1]!.rise).toBeLessThan(s[1]!.s);
    expect(strokes(y.map((x) => -x), v, 1)[1]!.amp).toBeCloseTo(10, 0);
    expect(strokes([0, 0.1, 0], [0, 6, -6], 1)).toEqual([]);
  });

  it('measures a curve, and against his: no lag and a perfect match for his own', () => {
    const r = loadReading();
    const { runs, quiet } = prepare(r, r.his, 'gap');
    expect(runs).toHaveLength(LINES.length);
    expect(quiet.length).toBeGreaterThan(30);
    const same = flow(r, r.his, 'gap', r.his);
    expect(same['r']).toBeCloseTo(1);
    expect(same['lag (+ = ours late), ms']).toBe(0);
    expect(same.rmse).toBe(0);
    expect(same['DTW distance']).toBe(0);
    expect(same['strokes per s']).toBeGreaterThan(1);
    const late = r.his.map((_, i) => r.his[Math.max(0, i - 3)]!);
    expect(flow(r, late, 'gap', r.his)['lag (+ = ours late), ms']).toBeGreaterThan(60);
    const still = r.his.map((x) => x.map(() => 0));
    const flat = flow(r, still, 'mouthPucker');
    expect(flat['still, % of the time']).toBe(100);
    expect(flat['held, % of the time']).toBeGreaterThan(90);
    expect(flat.r).toBeUndefined();
  });

  it('lays his pauses’ jitter over our curves, capped', () => {
    const r = loadReading();
    const flat = r.his.map((x) => x.map(() => 0));
    const j = withJitter(r, flat);
    expect(j).toHaveLength(flat.length);
    const spread = Math.max(...j.map((x) => Math.abs(x[at('gap')]!)));
    expect(spread).toBeGreaterThan(0);
    expect(spread).toBeLessThan(0.05);
  });

  const main = (args: string[]) => run(() => import('./flow.ts'), args, 'flow.ts');

  it('tabulates his and our profiles for each channel', async () => {
    const { out, tables } = captureConsole();
    await main(['--profiles', 'owyn,generic', '--opts', '{"smoothMs":18}', '--json', '/virtual/flow.json']);
    expect(out()).toContain('gap (mm)');
    expect(out()).toContain('mouthPucker (% of the blendshape)');
    expect(tables).toHaveLength(4);
    expect(Object.keys(vfs.json('/virtual/flow.json').gap)).toEqual(['his', 'owyn', 'generic']);
  });

  it('can measure clay renders instead of the model', async () => {
    execFileSync.mockImplementation((_py: string, [, , out]: string[]) => vfs.put(out!, [null, ...Array.from({ length: loadReading().rows.length - 1 }, (_, i) => row(i / 30))]));
    captureConsole();
    await main(['--render', 'head.glb', '--profiles', 'owyn']);
    expect(renderFaces).toHaveBeenCalledWith('head.glb', expect.any(Array), `${CACHE}/flow-owyn`);
  });
});
