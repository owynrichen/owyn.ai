import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { HeadPulls } from '../../src/facepulls';
import { synthHead } from '../../src/test/synth-head';
import { runScript } from '../test/run';
import { calibrate, cornersOf, descend, line, matchHead, matchVideo, readAs, SMILES, TARGET } from './pullfit';

const head = () => synthHead({ hair: false, beard: false });
vi.mock('./geom.ts', async () => {
  const { synthHead: make } = await import('../../src/test/synth-head');
  return { loadMeshes: async () => new Map([['head', make({ hair: false, beard: false }).getObjectByName('head')!]]) };
});
vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  return { ...fs, writeFileSync: vi.fn() };
});

describe('pull fitting', () => {
  it('fits a line and descends to the least cost', () => {
    expect(line([0, 1, 2], [1, 3, 5])).toEqual([2, 1]);
    expect(line([1, 1], [2, 4])).toEqual([1, 2]);
    const got = descend({ mouthSmile: ['out', 'strength'] }, {}, (p) => (((p.mouthSmileLeft?.out ?? 0) - 6) ** 2) + ((p.mouthSmileLeft?.strength ?? 1) - 1) ** 2);
    expect(got.mouthSmileLeft).toEqual({ out: 6 });
    expect(got.mouthSmileRight).toEqual({ out: 6 });
  });

  it('reads the mouth corners per smile and matches them', () => {
    const h = HeadPulls.of(head())!;
    const corners = cornersOf(h)({});
    expect(corners).toHaveLength(SMILES.length);
    const cal = calibrate({ b9: corners, b10: corners });
    expect(readAs(cal, corners)).toHaveLength(SMILES.length);
    const video = matchVideo(h, cal);
    expect(Object.keys(video).every((k) => /^mouth(Smile|UpperUp)/.test(k))).toBe(true);
    const back = matchHead(h, h);
    expect(back.pulls).toEqual({});
    expect(back.rms.mouthSmile).toBe(0);
  }, 30_000); // matching repeatedly evaluates the synthetic head's morph geometry

  it('writes the presets', async () => {
    const before = readFileSync(TARGET, 'utf8');
    const fs = await import('node:fs');
    const run = await runScript(() => import('./pullfit.ts'), ['a.glb', 'b.glb', '--write'], 'tools/lipsync/pullfit.ts');
    expect(run.error).toBeUndefined();
    expect(run.out).toContain('video match');
    expect(vi.mocked(fs.writeFileSync)).toHaveBeenCalledWith(TARGET, expect.stringContaining('head-owyn-b10'));
    expect(readFileSync(TARGET, 'utf8')).toBe(before);
  }, 30_000); // iterative fitting over the synthetic head, twice
});
