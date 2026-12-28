// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { CameraGaze } from '../camera/camera';
import { DEFAULT_CAMERA_CONFIG } from '../camera/config';
import { headAngles } from '../camera/head-angles';
import { HEAD_LIMITS, LIMITS, Mirror, mirrorReading, otherSide, STALE_S, type FaceReading } from '../camera/mirror';
import { Settings, STORAGE_KEY } from '../settings/store';

const reading = (blendshapes: Record<string, number>, head: Partial<FaceReading> = {}): FaceReading => ({ blendshapes, yaw: 0, pitch: 0, roll: 0, ...head });
const run = (m: Mirror, r: FaceReading | null, seconds: number, speaking = false, reduced = false) => {
  let out = m.update(0, speaking, reduced);
  for (let t = 0; t < seconds; t += 1 / 60) {
    if (r) m.feed(r);
    out = m.update(1 / 60, speaking, reduced);
  }
  return out;
};
const on = () => Object.assign(new Mirror(), { on: true });

describe('mirror mapping', () => {
  it('swaps sides like a mirror: their left is his right', () => {
    expect(otherSide('mouthSmileLeft')).toBe('mouthSmileRight');
    expect(otherSide('jawRight')).toBe('jawLeft');
    expect(otherSide('jawOpen')).toBe('jawOpen');
    const m = mirrorReading(reading({ mouthSmileLeft: 0.8 }, { yaw: 0.2, pitch: 0.1, roll: 0.1 }));
    expect(m.morphs.mouthSmileRight).toBeGreaterThan(0.6);
    expect(m.morphs.mouthSmileLeft).toBeUndefined();
    // turning and tilting mirror; nodding doesn't
    expect(m.yaw).toBeLessThan(0);
    expect(m.roll).toBeLessThan(0);
    expect(m.pitch).toBeGreaterThan(0);
    // a camera image that is already mirrored has done the swap
    const flipped = mirrorReading(reading({ mouthSmileLeft: 0.8 }, { yaw: 0.2 }), false);
    expect(flipped.morphs.mouthSmileLeft).toBeGreaterThan(0.6);
    expect(flipped.yaw).toBeGreaterThan(0);
  });

  it('clamps extremes, takes off what a resting face reads, and drops unknown keys', () => {
    const all = Object.fromEntries(Object.keys(LIMITS).map((k) => [k, 1]));
    const m = mirrorReading(reading({ ...all, _neutral: 1, eyeLookInLeft: 1, mouthClose: 1, mouthSmileRight: NaN }, { yaw: 2, pitch: -2, roll: NaN }));
    for (const [k, v] of Object.entries(m.morphs)) expect(v, k).toBeLessThanOrEqual(LIMITS[otherSide(k)]!.max);
    for (const k of ['_neutral', 'eyeLookInRight', 'mouthClose', 'mouthSmileLeft']) expect(m.morphs[k]).toBeUndefined();
    expect([m.yaw, m.pitch, m.roll]).toEqual([-HEAD_LIMITS.yaw.max, -HEAD_LIMITS.pitch.max, 0]);
    // resting lids and squint are not copied: his own blinks carry on
    const rest = mirrorReading(reading({ eyeBlinkLeft: 0.3, eyeSquintLeft: 0.38, browDownLeft: 0.12 }));
    expect(Object.values(rest.morphs)).toEqual([0, 0, 0]);
  });

  it('reads head angles from a face matrix', () => {
    const c = Math.cos(0.3), s = Math.sin(0.3);
    expect(headAngles([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, -30, 1]).yaw).toBeCloseTo(0.3);
    expect(headAngles([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]).pitch).toBeCloseTo(0.3);
    expect(headAngles([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]).roll).toBeCloseTo(0.3);
  });
});

describe('mirror smoothing and speech', () => {
  const smile = reading({ mouthSmileLeft: 0.8, jawOpen: 0.6, browInnerUp: 0.7 }, { yaw: 0.3 });

  it('eases in, and lets go when the face is gone or it is turned off', () => {
    const m = on();
    m.feed(smile);
    const first = m.update(1 / 60, false);
    const settled = run(m, smile, 1);
    expect(first.morphs.browInnerUp!).toBeGreaterThan(0);
    expect(first.morphs.browInnerUp!).toBeLessThan(settled.morphs.browInnerUp! / 2);
    expect(run(m, null, STALE_S + 1).morphs).toEqual({});
    run(m, smile, 1);
    m.on = false;
    const off = run(m, smile, 1);
    expect(off.morphs).toEqual({});
    expect(off.yaw).toBeCloseTo(0);
  });

  it('gives speech the mouth, keeping smile, brows and eyes', () => {
    const m = on();
    const quiet = run(m, smile, 1);
    const talking = run(m, smile, 1, true);
    expect(talking.morphs.jawOpen).toBeLessThan(0.01);
    expect(talking.morphs.mouthSmileRight).toBeCloseTo(quiet.morphs.mouthSmileRight!, 2);
    expect(talking.morphs.browInnerUp).toBeCloseTo(quiet.morphs.browInnerUp!, 2);
    expect(run(m, smile, 1).morphs.jawOpen).toBeCloseTo(quiet.morphs.jawOpen!, 2);
  });

  it('keeps the head still with reduced motion, and ignores readings while off', () => {
    const still = run(on(), smile, 1, false, true);
    expect(still.yaw).toBe(0);
    expect(still.morphs.mouthSmileRight).toBeGreaterThan(0.5);
    expect(run(new Mirror(), smile, 1).morphs).toEqual({});
  });
});

it('takes the camera angle off the chin, and follows a nod from there', () => {
  const m = on();
  expect(run(m, reading({}, { pitch: 0.2 }), 1).pitch).toBeCloseTo(0);
  expect(run(m, reading({}, { pitch: 0.4 }), 0.8).pitch).toBeGreaterThan(0.08);
});

it('the setting lasts for the page view only', () => {
  const data = new Map<string, string>([[STORAGE_KEY, JSON.stringify({ v: 1, values: { mirror: true } })]]);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: () => {} };
  const s = new Settings({ storage });
  expect(s.bool('mirror')).toBe(false);
  s.set('mirror', true);
  expect(s.bool('mirror')).toBe(true);
  expect(s.params().get('mirror')).toBe('1');
  expect(data.get(STORAGE_KEY)).not.toContain('mirror');
  s.set('mirror', false);
  expect(s.bool('mirror')).toBe(false);
  expect(new Settings({ storage, search: '?mirror=1' }).bool('mirror')).toBe(true);
});

it('passes on the expression of the closest face when nobody is picked yet', () => {
  const camera = new CameraGaze({ ...DEFAULT_CAMERA_CONFIG });
  camera.onExpression = vi.fn();
  const face = (cx: number, cy: number) => ({ cx, cy, ...reading({}) });
  camera.addExpressions([face(0.5, 0.5)]);
  expect(camera.onExpression).not.toHaveBeenCalled();
  const box = (x: number, w: number) => ({ box: { x, y: 0.3, w, h: w, score: 1 }, pos: { x, y: 0, z: 1 } });
  camera.tracks().push(...([box(0.05, 0.1), box(0.6, 0.3)].map((t, id) => ({ ...t, id, lastSeen: 0 })) as never[]));
  camera.addExpressions([face(0.1, 0.35), face(0.75, 0.45)]);
  expect(camera.onExpression).toHaveBeenCalledWith(expect.objectContaining({ cx: 0.75 }), true);
});
