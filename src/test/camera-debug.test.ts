import { describe, expect, it } from 'vitest';
import { cameraConfigFrom, DEFAULT_CAMERA_CONFIG, type CameraConfig } from '../camera/config';
import { cssPxPerMetre, eyesOnScreen, faceToScreenSpace, screenToHead, type FaceBox } from '../camera/mapping';
import { cameraHelp, cameraQuery, projectToImage } from '../camera/debug-math';
import { applyCalibration, loadCalibration, offAxisDeg, saveCalibration, solveFaceWidth, solveOffset } from '../camera/calibration';
import type { Vec3 } from '../gaze';

const cfg: CameraConfig = { ...DEFAULT_CAMERA_CONFIG, offset: { x: 0.05, y: 0.2, z: 0.01 } };
const face = (cx: number, cy: number, w: number): FaceBox => ({ x: cx - w / 2, y: cy - w * 0.4, w, h: w, score: 0.9 });
const viewer: Vec3 = { x: 0, y: 0.1, z: 1.2 };

describe('gaze point projection onto the camera image', () => {
  for (const flipX of [true, false])
    for (const eyes of [{ x: 0, y: 0, z: 0 }, { x: -0.12, y: 0.05, z: 0 }])
      it(`lands on the face it came from (flip ${flipX}, eyes ${eyes.x})`, () => {
        const c = { ...cfg, flipX };
        for (const [cx, cy, w] of [[0.5, 0.5, 0.2], [0.2, 0.3, 0.12], [0.8, 0.7, 0.3]] as const) {
          const target = screenToHead(faceToScreenSpace(face(cx, cy, w), 4 / 3, c), viewer, c, eyes);
          const p = projectToImage(target, viewer, 4 / 3, c, eyes)!;
          expect(p.u).toBeCloseTo(cx, 6);
          expect(p.v).toBeCloseTo(cy, 6); // eyes at 40% of the box: cy is where face() put them
        }
      });

  it('returns null behind the camera', () => {
    expect(projectToImage({ x: 0, y: 0, z: viewer.z - 1 }, viewer, 4 / 3, cfg)).toBeNull();
  });
});

describe('URL param builder', () => {
  it('round-trips through cameraConfigFrom', () => {
    const c: CameraConfig = { ...DEFAULT_CAMERA_CONFIG, hfovDeg: 72.5, offset: { x: -0.234, y: 0.15, z: 0.02 }, flipX: false, faceWidthM: 0.15, screenWidthCm: 60 };
    const q = cameraQuery(c);
    expect(q).toContain('camera=1');
    expect(q).toContain('camflip=0');
    const back = cameraConfigFrom(new URLSearchParams(q));
    expect(back.autoStart).toBe(true);
    expect(back.config).toEqual(c);
  });

  it('leaves out defaults it does not need', () => {
    expect(cameraQuery(DEFAULT_CAMERA_CONFIG)).toBe('camera=1&camfov=60&camx=0&camy=0.12&camz=0');
  });
});

describe('screen geometry', () => {
  const g = { screenX: 0, screenY: 0, outerWidth: 1920, outerHeight: 1080, innerWidth: 1920, innerHeight: 1000, screenWidth: 1920, screenHeight: 1080 };

  it('pixels per metre from the screen width, dpi, or 96 css px/inch', () => {
    expect(cssPxPerMetre({ screenWidthCm: 60, dpi: null }, 1920, 2)).toBeCloseTo(3200);
    expect(cssPxPerMetre({ screenWidthCm: null, dpi: 192 }, 1920, 2)).toBeCloseTo(96 / 0.0254);
    expect(cssPxPerMetre({ screenWidthCm: null, dpi: null }, 1920, 1)).toBeCloseTo(96 / 0.0254);
  });

  it('adds the window position and browser chrome', () => {
    const ppm = 3200;
    // fullscreen-ish window: eyes in the page centre sit 40 px (half the 80 px chrome) below the screen centre
    const e = eyesOnScreen({ ...g, clientX: 960, clientY: 500 }, ppm);
    expect(e.x).toBeCloseTo(0);
    expect(e.y).toBeCloseTo(-40 / ppm);
    // a small window at the left of the screen
    const w = { ...g, screenX: 100, screenY: 50, outerWidth: 810, innerWidth: 800, outerHeight: 700, innerHeight: 620 };
    const l = eyesOnScreen({ ...w, clientX: 400, clientY: 300 }, ppm);
    expect(l.x).toBeCloseTo((100 + 5 + 400 - 960) / ppm);
    expect(l.y).toBeCloseTo(-(50 + 80 + 300 - 540) / ppm);
  });

  it('a face straight out from the drawn eyes maps to the viewer point (eye contact)', () => {
    const eyes = { x: -0.2, y: 0.05, z: 0 };
    expect(screenToHead({ x: -0.2, y: 0.05, z: 0.6 }, viewer, cfg, eyes)).toEqual({ x: viewer.x, y: viewer.y, z: viewer.z + 0.6 });
  });
});

describe('calibration solve', () => {
  // synthetic setup: a camera at a known offset; a face straight out from the drawn eyes
  const cases: Array<{ cam: Vec3; eyes: Vec3; dist: number }> = [
    { cam: { x: 0, y: 0.12, z: 0 }, eyes: { x: 0, y: 0, z: 0 }, dist: 0.6 },
    { cam: { x: 0.45, y: 0.2, z: 0.03 }, eyes: { x: -0.1, y: -0.02, z: 0 }, dist: 0.8 },
    { cam: { x: -0.7, y: 0.25, z: 0 }, eyes: { x: 0.15, y: 0.06, z: 0 }, dist: 1.1 },
  ];
  for (const { cam, eyes, dist } of cases)
    it(`recovers a camera at (${cam.x}, ${cam.y})`, () => {
      const faceWorld = { x: eyes.x, y: eyes.y, z: dist };
      const rel = { x: faceWorld.x - cam.x, y: faceWorld.y - cam.y, z: faceWorld.z - cam.z };
      const off = solveOffset(rel, eyes, cam.z);
      expect(off.x).toBeCloseTo(cam.x, 9);
      expect(off.y).toBeCloseTo(cam.y, 9);
      expect(offAxisDeg({ x: rel.x + off.x, y: rel.y + off.y, z: rel.z + off.z }, eyes)).toBeCloseTo(0, 6);
    });

  it('recovers the offset from a real face box through the mapping', () => {
    const cam = { x: 0.3, y: 0.18, z: 0 };
    const eyes = { x: -0.05, y: 0, z: 0 };
    const c0 = { ...cfg, offset: { x: 0, y: 0, z: 0 } };
    // find the face box whose camera-relative position is straight out from the eyes, 0.7 m away
    const tanH = Math.tan((c0.hfovDeg * Math.PI) / 360);
    const rel = { x: eyes.x - cam.x, y: eyes.y - cam.y, z: 0.7 };
    const w = c0.faceWidthM / (2 * tanH * rel.z);
    const cx = 0.5 - rel.x / (rel.z * tanH) / 2; // flipX
    const cy = 0.5 - rel.y / (rel.z * (tanH / (4 / 3))) / 2;
    const measured = faceToScreenSpace(face(cx, cy, w), 4 / 3, c0);
    const off = solveOffset(measured, eyes, 0);
    expect(off.x).toBeCloseTo(cam.x, 6);
    expect(off.y).toBeCloseTo(cam.y, 6);
  });

  it('2-point fit recovers the face width from the window edges', () => {
    const trueFw = 0.145;
    const assumed = 0.16;
    const sep = 0.5;
    // with the wrong face width, lateral distances scale by assumed / true
    const k = assumed / trueFw;
    const fw = solveFaceWidth({ x: -0.25 * k, y: 0, z: 0.7 * k }, { x: 0.25 * k, y: 0, z: 0.7 * k }, sep, assumed);
    expect(fw).toBeCloseTo(trueFw, 6);
    expect(solveFaceWidth({ x: 0, y: 0, z: 1 }, { x: 0.001, y: 0, z: 1 }, sep, assumed)).toBe(assumed);
  });

  it('stores per device and the URL wins', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    saveCalibration({ offset: { x: 0.3, y: 0.1, z: 0 }, faceWidthM: 0.15, at: 'now' }, store);
    const cal = loadCalibration(store);
    expect(applyCalibration(cfg, cal, new URLSearchParams()).offset.x).toBe(0.3);
    expect(applyCalibration(cfg, cal, new URLSearchParams('camx=0')).offset.x).toBe(cfg.offset.x);
    saveCalibration(null, store);
    expect(loadCalibration(store)).toBeNull();
  });
});

describe('camera help', () => {
  it('names the browser', () => {
    expect(cameraHelp('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Safari/604.1')).toMatch(/iPhone/);
    expect(cameraHelp('Mozilla/5.0 (Macintosh) AppleWebKit Chrome/120 Safari/537.36')).toMatch(/Chrome/);
    expect(cameraHelp('Mozilla/5.0 (Macintosh) AppleWebKit Version/17 Safari/605.1.15')).toMatch(/Safari menu/);
  });
});
