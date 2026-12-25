import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureConsole, run } from '../test/run.ts';

// a head whose lips stick out only while rounding and spreading are mixed, i.e. only on the way between two sounds
const pose = (w: Record<string, number>) => ({ gap: -(w.lipClosed ?? 0), width: 1, protr: 100 * Math.min(w.lipRound ?? 0, w.lipSpread ?? 0) - 20 * Math.min(w.lipTuck ?? 0, w.jawOpen ?? 0) });
vi.mock('./landmarks.ts', () => ({ loadLandmarks: async () => ({ pose }) }));
vi.mock('./geom.ts', () => ({
  loadMeshes: async () => new Map([['head', { morphTargetDictionary: Object.fromEntries(['jawOpen', 'lipRound', 'lipSpread', 'lipClosed', 'lipTuck', 'mouthPucker', 'lipFlare', 'lipUpperUp', 'lipLowerDown'].map((k, i) => [k, i])) }]]),
}));

// a few sounds stand for the table (every ordered pair is ~900 transitions: slow under coverage); B is skipped as P's twin
vi.mock('../../src/lipprofile.ts', async (real) => {
  const m = await real<typeof import('../../src/lipprofile.ts')>();
  const few = (p: (typeof m.PROFILES)[string]) => ({ ...p, shapes: Object.fromEntries(['AA', 'IY', 'UW', 'OW', 'P', 'B', 'F'].map((k) => [k, p.shapes[k]!])) });
  return { ...m, PROFILES: Object.fromEntries(Object.entries(m.PROFILES).map(([k, p]) => [k, few(p)])) };
});

afterEach(() => vi.restoreAllMocks());

describe('blend.ts', () => {
  it('reports transitions that leave the range of both ends', async () => {
    const { out, tables } = captureConsole();
    await run(() => import('./blend.ts'), [], 'blend.ts');
    expect(out()).toMatch(/public\/models\/head\.glb: 30 transitions, [1-9]\d* leave the range of their ends by more than 1\.5 mm; lips cross by at most [\d.]+ mm/);
    const odd = tables[0] as Array<{ pair: string; what: string; mm: number }>;
    expect(odd[0]!.mm).toBeGreaterThan(1.5);
    expect(odd[0]!.what).toMatch(/^protrusion (over|under)$/);
    expect(odd.map((x) => x.mm)).toEqual(odd.map((x) => x.mm).sort((a, b) => b - a));
    expect(odd.every((x) => / > /.test(x.pair))).toBe(true);
  });

  it('takes a head, a profile and a threshold', async () => {
    const { out, tables } = captureConsole();
    await run(() => import('./blend.ts'), ['--head', 'x.glb', '--profile', 'generic', '--least', '1000'], 'blend.ts');
    expect(out()).toContain('x.glb: ');
    expect(tables[0]).toEqual([]);
  });
});
