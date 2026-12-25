// The geometry tools against the committed head (clay geometry only: textures are dropped on load).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, run } from '../test/run.ts';
import { loadMeshes, readPulls, worldDelta, worldPos } from './geom.ts';
import { loadLandmarks } from './landmarks.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));

const HEAD = 'public/models/head.glb';
const PULLS = '/virtual/pulls.json';

beforeEach(() => {
  vfs.reset();
  vfs.put(PULLS, { pulls: { mouthSmileLeft: { strength: 2 }, mouthSmileRight: { strength: 2 } } });
});
afterEach(() => vi.restoreAllMocks());

const furthest = (d: Float32Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('head geometry', () => {
  it('gives world positions and morph displacements in metres', async () => {
    const meshes = await loadMeshes(HEAD);
    const head = meshes.get('head')!;
    const p = worldPos(head);
    expect(p.length).toBe(head.geometry.attributes.position!.count * 3);
    expect(furthest(p)).toBeLessThan(2);
    expect(furthest(worldDelta(head, 'jawOpen')!)).toBeGreaterThan(0.005);
    expect(worldDelta(head, 'no-such-key')).toBeNull();
    expect(worldDelta(undefined, 'jawOpen')).toBeNull();
  });

  it('applies a face-pulls file to the keys', async () => {
    expect(readPulls(PULLS)).toMatchObject({ mouthSmileLeft: { strength: 2 } });
    const [a, b] = [await loadMeshes(HEAD), await loadMeshes(HEAD, PULLS)];
    expect(furthest(worldDelta(b.get('head'), 'mouthSmileLeft')!)).toBeGreaterThan(1.5 * furthest(worldDelta(a.get('head'), 'mouthSmileLeft')!));
  });
});

describe('lip landmarks', () => {
  let head: Awaited<ReturnType<typeof loadLandmarks>>;
  beforeAll(async () => void (head = await loadLandmarks(HEAD)));

  it('reads the neutral face as closed, unmoved and symmetric', () => {
    expect(head.pose({})).toMatchObject({ gap: 0, aperture: 0, width: 1, protr: 0, jaw: -0, square: NaN, asym: NaN });
    expect(head.info.lips).toBeGreaterThan(100);
  });

  it('measures what a mouth key does', () => {
    const open = head.pose({ jawOpen: 0.6 });
    expect(open.gap).toBeGreaterThan(10);
    expect(open.jaw).toBeGreaterThan(8);
    expect(open.square).toBeGreaterThan(0.5);
    expect(open.asym).toBeLessThan(0.1);
    const pucker = head.pose({ mouthPucker: 1 });
    expect(pucker.width).toBeLessThan(0.85);
    expect(pucker.protr).toBeGreaterThan(3);
    // weights are clamped, and keys a mesh lacks change nothing
    expect(head.pose({ jawOpen: 2 })).toEqual(head.pose({ jawOpen: 1 }));
    expect(head.pose({ nonsense: 1, jawOpen: -1 })).toEqual(head.pose({}));
  });

  it('measures a pulled head on the same points', async () => {
    const pulled = await loadLandmarks(HEAD, PULLS);
    expect(pulled.pose({ mouthSmileLeft: 1, mouthSmileRight: 1 }).width).toBeGreaterThan(head.pose({ mouthSmileLeft: 1, mouthSmileRight: 1 }).width);
  });
});

describe('pulls.ts', { timeout: 60_000 }, () => {
  const load = (args: string[]) => run(() => import('./pulls.ts'), args, 'pulls.ts');

  it('tabulates each pulled key and what a smile does at the corner', async () => {
    const { out, tables } = captureConsole();
    await load([HEAD]);
    const rows = tables[0] as Record<string, { mm: string }>;
    expect(+rows.jawOpen!.mm).toBeGreaterThan(5);
    expect(out()).toMatch(/mouthSmileLeft, corner: [\d.-]+ out, [\d.-]+ up/);
    expect(out()).toContain('mouthSmileRight, lip middle');
    const plain = +rows.mouthSmileLeft!.mm;
    await load([HEAD, PULLS]);
    expect(+(tables[1] as typeof rows).mouthSmileLeft!.mm).toBeGreaterThan(1.5 * plain);
  });

  it('compares the client’s change with a baked head', async () => {
    const { out } = captureConsole();
    // the unchanged head stands in for a bake that left the smiles out
    await load(['compare', HEAD, PULLS, HEAD]);
    expect(out()).toMatch(/head \(0 of \d+ vertices unmatched\): unchanged keys differ by 0\.000 mm at most/);
    expect(out()).toMatch(/mouthSmileLeft changed [\d.]+ mm, bake differs by [1-9]/);
  });
});

describe('shapes.ts', () => {
  it('audits every mouth key of a head', async () => {
    // a few keys: checking the tongue against every tooth triangle for all of them takes a minute under coverage
    vi.doMock('./geom.ts', async (real) => {
      const geom = await real<typeof import('./geom.ts')>();
      return {
        ...geom,
        loadMeshes: async (file: string) => {
          const meshes = await geom.loadMeshes(file);
          const head = meshes.get('head')!;
          head.morphTargetDictionary = Object.fromEntries(['jawOpen', 'viseme_aa', 'mouthPucker', 'mouthSmileLeft'].map((k) => [k, head.morphTargetDictionary![k]!]));
          return meshes;
        },
      };
    });
    const { out, tables } = captureConsole();
    await run(() => import('./shapes.ts'), [HEAD], 'shapes.ts');
    vi.doUnmock('./geom.ts');
    const rows = Object.fromEntries((tables[0] as Array<Record<string, string>>).map((r) => [r.key!, r]));
    expect(+rows.mouthPucker!.width!).toBeLessThan(-5);
    expect(+rows.mouthSmileLeft!.asym!).toBeGreaterThan(0.3);
    expect(+rows.jawOpen!.gap!).toBeGreaterThan(10);
    expect(+rows.jawOpen!.teeth!).toBeGreaterThan(5);
    expect(rows.jawOpen!.tongueT).toMatch(/^-?[\d.]+$/);
    expect(out()).toContain('corner vertices');
  }, 60_000);
});
