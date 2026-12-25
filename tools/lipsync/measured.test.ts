import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { captureConsole, run } from '../test/run.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { clipsInVfs, stubAudio } from './test/clips.ts';
import { readingInVfs, row } from './test/reading.ts';
import { CACHE } from './response.ts';
import { VIEW_DROP } from './view.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);

beforeEach(() => {
  vfs.reset();
  resetBrowser();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('style.ts', () => {
  it('reports aggregates of his reading next to our mouth, never frames', async () => {
    readingInVfs();
    const { out, tables } = captureConsole();
    await run(() => import('./style.ts'), [], 'style.ts');
    const r = vfs.json('tools/lipsync/owyn-speech.json');
    for (const k of ['range', 'stress', 'timing', 'error', 'phones']) expect(Object.keys(r[k])).toContain('generic');
    expect(r.stress.owyn.ratio).toBeGreaterThan(1);
    // AA1 is said twice, with the gap peak of an open vowel
    expect(r.phones.owyn.AA1.n).toBe(2);
    expect(r.phones.owyn.AA1.gapPeak).toBeGreaterThan(r.phones.owyn.P?.gapPeak ?? 0);
    expect(r.timing.owyn['closure centre vs sound ms'].n).toBeGreaterThan(0);
    expect(r.timing.owyn['opening half-way vs vowel onset ms'].n).toBeGreaterThan(0);
    expect(r.asymmetry['left share of corner motion']).toBeGreaterThan(0.5);
    expect(r.rate['speech share of the reading']).toBeLessThan(1);
    expect(JSON.stringify(r)).not.toContain('"rows"');
    expect(out()).toContain('"range"');
    expect(Object.keys(tables[0] as object)).toContain('AA1');
  });
});

describe('expressions.ts', () => {
  it('turns each take into a recipe: weights over rest, timing, gaze and head movement', async () => {
    const rows = Array.from({ length: 88 * 25 }, (_, i) => {
      const t = i / 25;
      const inside = (a: number, b: number) => t >= a && t <= b;
      // warm smile, big grin (with a raised left side), thinking (eyes up), agreement (nod), gentle disagreement (shake)
      const smile = inside(3, 5) ? 0.6 : inside(17, 19) ? 0.9 : 0;
      const r = row(t, undefined, {
        mouthSmileLeft: smile, mouthSmileRight: smile * 0.8, mouthUpperUpLeft: inside(17, 19) ? 0.5 : 0, mouthUpperUpRight: 0,
        eyeSquintLeft: 0, eyeSquintRight: 0, eyeLookUpLeft: inside(29, 30) ? 0.6 : 0, eyeBlinkLeft: inside(3, 4) ? 1 : 0, mouthFrownLeft: inside(44, 46) ? 0.5 : 0,
      });
      r.rot = [inside(82.6, 86.3) ? 8 * Math.sin(2 * Math.PI * 2 * t) : 0, inside(77.3, 78.8) ? 8 * Math.sin(2 * Math.PI * 2 * t) : 0, 0];
      return i === 5 ? null : r;
    });
    vfs.put(`${CACHE}/expressions.json`, rows);
    const { out } = captureConsole();
    await run(() => import('./expressions.ts'), [], 'expressions.ts');
    const report = vfs.json('tools/lipsync/owyn-expressions.json');
    const by = Object.fromEntries(report.expressions.map((e: any) => [e.name, e]));
    expect(by['warm smile'].weights.mouthSmileLeft).toBeCloseTo(0.6, 1);
    expect(by['warm smile'].weights).not.toHaveProperty('eyeBlinkLeft');
    expect(by['warm smile'].weights).toHaveProperty('mouthSmileRight');
    expect(by['warm smile'].holdMs).toBeGreaterThanOrEqual(1000);
    expect(by.sad.weights.mouthFrownLeft).toBeCloseTo(0.5, 1);
    expect(by.thinking.gaze.eyeLookUpLeft).toBeCloseTo(0.6, 1);
    expect(by.thinking).not.toHaveProperty('onsetMs');
    expect(by.agreement.nod.hz).toBeGreaterThan(1.5);
    expect(by.agreement.shakeSide).toBeNull();
    expect(by['gentle disagreement'].shakeSide.swingDeg).toBeGreaterThan(10);
    expect(report.smiles.mouthSmile.left).toBeGreaterThan(report.smiles.mouthSmile.right);
    expect(out()).toContain('warm smile');
  });
});

describe('timing.ts', () => {
  it('tabulates how far the live onsets are from the alignment, before and after refinement', async () => {
    stubAudio();
    clipsInVfs();
    const { tables } = captureConsole();
    await run(() => import('./timing.ts'), [], 'timing.ts');
    const t = tables[0] as Record<string, Record<string, number>>;
    expect(t.all!.n).toBeGreaterThan(0);
    expect(t.all!['|err| ms']).toBeGreaterThanOrEqual(Math.abs(t.all!['bias ms']!));
    expect(t.all!['raw <=30ms %']).toBeGreaterThanOrEqual(0);
    expect(fake.launches).toHaveLength(1);
  });
});

it('looks down on the mouth by the client’s camera angle', () => expect(Math.atan(VIEW_DROP) * (180 / Math.PI)).toBeCloseTo(11.3, 1));
