import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { readingInVfs } from '../lipsync/test/reading.ts';
import { loadSpeech } from '../lipsync/fit.ts';
import { CACHE } from '../lipsync/response.ts';
import { heldAt, heldOf, takesOf } from './capture.ts';
import { driveCurves, driveLips, gazeOf, startOf, type Take } from './drive.ts';
import { project, type Pt } from './measure.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));

const all = () => true;
const still = { yaw: 0, pitch: 0 };
/** 6 s: a grin from 2.5 to 4.5 s, a blink at 1 s */
const times = Array.from({ length: 180 }, (_, i) => i / 30);
const bs = times.map((t) => (t > 5.9 ? null : {
  mouthSmileLeft: t > 2.5 && t < 4.5 ? 0.9 : 0.05, mouthSmileRight: t > 2.5 && t < 4.5 ? 0.9 : 0.05, mouthUpperUpLeft: t > 2.5 && t < 4.5 ? 0.6 : 0,
  eyeBlinkLeft: Math.abs(t - 1) < 0.1 ? 0.9 : 0.1, eyeBlinkRight: 0.1, eyeLookInLeft: 0.7,
}));
const take: Take = ['big grin', 2.3, 5];

describe('his curves on our head', () => {
  it('puts his movement over rest on our keys, with our cheeks and his blinks', () => {
    const w = driveCurves(bs, times.map(() => still), all);
    expect(w[0]).toEqual({});
    expect(w[90]).toMatchObject({ mouthSmileLeft: 0.85, mouthUpperUpLeft: 0.6 });
    expect(w[90]!.cheekSquintLeft).toBeCloseTo(0.51);
    expect(w[30]!.eyeBlinkLeft).toBeCloseTo(0.8);
    expect(w[90]).not.toHaveProperty('eyeLookInLeft'); // the gaze comes from his irises
    expect(w.at(-1)).toEqual(w.at(-5)); // no face: as before
  });
});

describe('a capture', () => {
  const c = { video: 'a.mov', neutral: [[0, 1]] as Array<[number, number]>, segments: [{ id: 'smirk-left', hold: [2, 3] as [number, number] }, { id: 'cheek-puff', hold: [3.1, 4] as [number, number], quick: true }] };

  it('answers each expression with the head’s own key, or the nearest an older head has', () => {
    expect(heldOf(c, all).map((h) => h.keys)).toEqual([['mouthSmirkLeft'], ['cheekPuff']]);
    expect(heldOf(c, () => false)[0]!.keys).toEqual(['mouthSmileLeft', 'mouthDimpleLeft']);
    expect(takesOf(c)).toEqual([['smirk, left', 2, 3], ['cheeks puffed (quick)', 3.1, 4]]);
  });

  it('eases in and out of them', () => {
    const h = heldOf(c, all);
    expect(heldAt(h, 1)).toEqual({});
    expect(heldAt(h, 1.9).mouthSmirkLeft).toBeCloseTo(0.5);
    expect(heldAt(h, 2.5)).toEqual({ mouthSmirkLeft: 1 });
    expect(heldAt(h, 3.05).cheekPuff).toBeCloseTo(0.75);
  });
});

describe('our own way', () => {
  beforeEach(() => {
    vfs.reset();
    readingInVfs();
  });
  const speech = () => loadSpeech(`${CACHE}/script.json`, `${CACHE}/script.wav`);

  it('speaks with the lip-sync and plays a take’s recipe where he performs it', () => {
    const at = startOf('grin', bs.map((b) => b ?? {}), times, take);
    expect(at).toBeGreaterThan(1.2);
    expect(at).toBeLessThan(2.8);
    const w = driveLips(speech(), bs, times, times.map(() => ({ yaw: 0.1, pitch: 0 })), all, [take]);
    const plain = driveLips(speech(), bs, times, times.map(() => still), all);
    expect(Math.max(...plain.slice(30, 60).map((x) => x.jawOpen ?? 0))).toBeGreaterThan(0.05);
    const smile = (x: typeof w) => Math.max(...x.slice(75, 135).map((y) => y.mouthSmileLeft ?? 0));
    expect(smile(w)).toBeGreaterThan(smile(plain) + 0.3);
    expect(w[0]!.eyeLookOutLeft).toBeGreaterThan(0);
  });

  it('holds a capture’s expressions over the speech', () => {
    const w = driveLips(speech(), bs, times, times.map(() => still), all, [], 'owyn', [{ keys: ['lipBite', 'mouthSmileLeft'], from: 2, to: 3 }]);
    expect(w[75]).toMatchObject({ lipBite: 1, mouthSmileLeft: 1 });
    expect(w[75]!.cheekSquintLeft).toBeCloseTo(0.6);
    expect(w[0]).not.toHaveProperty('lipBite');
  });

  it('uses the mouth keys an older head has', () => {
    const w = driveLips(speech(), bs, times, times.map(() => still), () => false);
    expect(w.some((x) => 'lipClosed' in x)).toBe(false);
  });
});

describe('gaze', () => {
  it('turns our eyes until the irises sit where his are, and holds through a blink', () => {
    const cam = { fy: 900, w: 1080, h: 720 };
    const pose = { R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], t: [0, 0.1, 0.6] };
    const eyes = [{ c: [0.03, 0.13, 0.1], r: 0.012 }, { c: [-0.03, 0.13, 0.1], r: 0.012 }];
    const face: Pt[] = Array.from({ length: 478 }, () => [0, 0]);
    face[473] = project([0.034, 0.128, 0.112], pose, cam);
    face[468] = project([-0.026, 0.128, 0.112], pose, cam);
    const open = { eyeBlinkLeft: 0, eyeBlinkRight: 0 };
    const g = gazeOf([null, face, face, face, face], [null, open, open, open, { eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }], [pose, pose, pose, pose, pose], cam, eyes);
    expect(g[2]!.yaw).toBeCloseTo(Math.asin(4 / 12));
    expect(g[2]!.pitch).toBeCloseTo(Math.asin(-2 / 12));
    expect(g[4]).toEqual(g[3]);
    expect(g[0]!.yaw).toBeLessThan(g[1]!.yaw);
  });
});
