import { describe, expect, it } from 'vitest';
import { cameraConfigFrom, DEFAULT_CAMERA_CONFIG } from '../camera/config';
import { faceToScreenSpace, screenToHead, type FaceBox } from '../camera/mapping';
import { OneEuro } from '../camera/smoothing';
import { AttentionPolicy, FaceTracker, SMOOTH_BETA, SMOOTH_MIN_CUTOFF, type Detection } from '../camera/attention';
import { anglesTo } from '../gaze';

const cfg = { ...DEFAULT_CAMERA_CONFIG, offset: { x: 0, y: 0, z: 0 } };
const box = (cx: number, cy: number, w: number): FaceBox => ({ x: cx - w / 2, y: cy - w / 2, w, h: w, score: 0.9 });
const det = (cx: number, cy: number, w: number): Detection => ({ box: box(cx, cy, w), pos: faceToScreenSpace(box(cx, cy, w), 4 / 3, cfg) });

/** seeded LCG so policy tests are deterministic */
const seeded = (seed = 1) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe('camera mapping', () => {
  it('a centred face is straight ahead, at a distance from its size', () => {
    const tanH = Math.tan((cfg.hfovDeg * Math.PI) / 360);
    const w = cfg.faceWidthM / (2 * tanH * 0.6); // a face that is 0.6 m away
    const p = faceToScreenSpace({ x: 0.5 - w / 2, y: 0.5 - w * 0.4, w, h: w, score: 1 }, 4 / 3, cfg);
    expect(p.x).toBeCloseTo(0, 5);
    expect(p.y).toBeCloseTo(0, 5);
    expect(p.z).toBeCloseTo(0.6, 5);
  });

  it('bigger faces are closer', () => {
    expect(faceToScreenSpace(box(0.5, 0.5, 0.3), 4 / 3, cfg).z).toBeLessThan(faceToScreenSpace(box(0.5, 0.5, 0.15), 4 / 3, cfg).z);
  });

  it('flips x by default (image left = screen right) and not when flipX is off', () => {
    expect(faceToScreenSpace(box(0.2, 0.5, 0.2), 4 / 3, cfg).x).toBeGreaterThan(0);
    expect(faceToScreenSpace(box(0.2, 0.5, 0.2), 4 / 3, { ...cfg, flipX: false }).x).toBeLessThan(0);
  });

  it('a face high in the image is above, and the camera offset is added', () => {
    expect(faceToScreenSpace(box(0.5, 0.2, 0.2), 4 / 3, cfg).y).toBeGreaterThan(0);
    const p = faceToScreenSpace(box(0.5, 0.5, 0.2), 4 / 3, { ...cfg, offset: { x: 0.1, y: 0.2, z: 0.05 } });
    const q = faceToScreenSpace(box(0.5, 0.5, 0.2), 4 / 3, cfg);
    expect(p.x - q.x).toBeCloseTo(0.1);
    expect(p.y - q.y).toBeCloseTo(0.2);
    expect(p.z - q.z).toBeCloseTo(0.05);
  });

  it('screen space maps into head space around the viewer point, and turns the gaze toward the face', () => {
    const viewer = { x: 0, y: 1.6, z: 0.6 };
    const t = screenToHead(faceToScreenSpace(box(0.2, 0.5, 0.2), 4 / 3, cfg), viewer, cfg);
    expect(anglesTo({ x: 0, y: 1.6, z: 0 }, t).yaw).toBeGreaterThan(0.1);
    expect(screenToHead({ x: 0, y: 0, z: 0 }, viewer, cfg)).toEqual(viewer);
  });

  it('parses URL params with clamping', () => {
    const { autoStart, config } = cameraConfigFrom(new URLSearchParams('camera=1&camfov=500&camy=0.3&camflip=0'));
    expect(autoStart).toBe(true);
    expect(config.hfovDeg).toBe(150);
    expect(config.offset.y).toBe(0.3);
    expect(config.flipX).toBe(false);
    expect(cameraConfigFrom(new URLSearchParams('')).autoStart).toBe(false);
  });
});

describe('One Euro smoothing', () => {
  it('removes jitter on a still face', () => {
    const f = new OneEuro(SMOOTH_MIN_CUTOFF, SMOOTH_BETA);
    const rand = seeded(3);
    let maxDev = 0;
    for (let i = 0; i < 120; i++) {
      const y = f.filter(1 + (rand() - 0.5) * 0.02, 1 / 12);
      if (i > 20) maxDev = Math.max(maxDev, Math.abs(y - 1));
    }
    expect(maxDev).toBeLessThan(0.006); // raw noise is +-0.01
  });

  it('follows a moving face with little lag', () => {
    const f = new OneEuro(SMOOTH_MIN_CUTOFF, SMOOTH_BETA);
    let y = 0;
    for (let i = 0; i <= 12; i++) y = f.filter(i * 0.05, 1 / 12); // 0.6 m/s for 1 s
    expect(y).toBeGreaterThan(0.45);
  });
});

describe('face tracker', () => {
  it('keeps ids across detections and drops faces after a while', () => {
    const tr = new FaceTracker(0.8);
    const [a] = tr.update(0, [det(0.3, 0.5, 0.2)]);
    tr.update(0.1, [det(0.32, 0.5, 0.2), det(0.8, 0.5, 0.15)]);
    expect(tr.tracks.map((t) => t.id)).toEqual([a!.id, a!.id + 1]);
    tr.update(0.5, [det(0.8, 0.5, 0.15)]);
    expect(tr.tracks.length).toBe(2);
    tr.update(1.0, [det(0.8, 0.5, 0.15)]);
    expect(tr.tracks.map((t) => t.id)).toEqual([a!.id + 1]);
  });
});

describe('attention policy', () => {
  const run = (frames: Array<{ t: number; dets: Detection[]; state?: 'idle' | 'hearing' | 'thinking' | 'speaking' }>, rand = seeded()) => {
    const tr = new FaceTracker();
    const p = new AttentionPolicy(rand);
    return frames.map((f) => p.pick(f.t, tr.update(f.t, f.dets), { state: f.state ?? 'idle' }));
  };
  const steps = (from: number, to: number, dets: Detection[], state?: 'idle' | 'hearing' | 'speaking') =>
    Array.from({ length: Math.round((to - from) * 12) }, (_, i) => ({ t: from + i / 12, dets, state }));

  it('nobody there: no target', () => {
    expect(run([{ t: 0, dets: [] }])[0]).toMatchObject({ target: null, reason: 'none' });
  });

  it('one person: always them', () => {
    const out = run(steps(0, 20, [det(0.4, 0.5, 0.2)]));
    expect(new Set(out.map((o) => o.id))).toEqual(new Set([1]));
  });

  it('holds attention for at least 3 s, glances briefly, and returns', () => {
    const out = run(steps(0, 60, [det(0.3, 0.5, 0.25), det(0.75, 0.5, 0.15)]), seeded(7));
    let last = out[0]!.id;
    let since = 0;
    const holds: number[] = [];
    out.forEach((o, i) => {
      if (o.id !== last) {
        if (out[i - 1]!.reason !== 'glance') holds.push((i - since) / 12);
        last = o.id;
        since = i;
      }
    });
    expect(out[0]!.id).toBe(1); // the larger (closer) face first
    expect(new Set(out.map((o) => o.id)).size).toBe(2); // it does look at the other person
    for (const h of holds) expect(h).toBeGreaterThanOrEqual(2.9);
    const glances = out.filter((o) => o.reason === 'glance').length / 12;
    expect(glances).toBeGreaterThan(0);
  });

  it('looks briefly at a newcomer, then back', () => {
    const a = det(0.3, 0.5, 0.25);
    const out = run([...steps(0, 2, [a]), ...steps(2, 5, [a, det(0.8, 0.5, 0.15)])]);
    const firstNew = out.findIndex((o) => o.id === 2);
    expect(out[firstNew]!.reason).toBe('newcomer');
    expect(firstNew / 12).toBeGreaterThanOrEqual(2.3);
    expect(firstNew / 12).toBeLessThan(2.5);
    const back = out.findIndex((o, i) => i > firstNew && o.id === 1);
    expect((back - firstNew) / 12).toBeLessThanOrEqual(1.3);
  });

  it('while the visitor talks, looks at the likely speaker (the closest face) and keeps looking', () => {
    const far = det(0.3, 0.5, 0.15);
    const near = det(0.75, 0.5, 0.3);
    // the far face was there first and has attention
    const out = run([...steps(0, 1.5, [far]), ...steps(1.5, 4, [far, near], 'idle'), ...steps(4, 15, [far, near], 'hearing')]);
    const hearing = out.slice(Math.round(4 * 12));
    const afterSwitch = hearing.slice(13);
    expect(afterSwitch.every((o) => o.id === 2 && o.reason === 'speaker')).toBe(true);
  });

  it('back to no target when everyone leaves', () => {
    const out = run([...steps(0, 2, [det(0.5, 0.5, 0.2)]), ...steps(2, 3.5, [])]);
    expect(out.at(-1)!.target).toBeNull();
  });
});
