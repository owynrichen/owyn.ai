// Eye-contact calibration. The webcam's position relative to the screen (and the window on it) is unknown to the
// browser, so the visitor tells us once: "look at Owyn's eyes and click" means "my face is straight out from the drawn
// eyes". The averaged face position, measured relative to the camera, then fixes the camera offset (x, y; z kept).
// An optional 2-point step (face in line with the window's left edge, then the right edge) fits the metric scale.
// Lateral positions from a box are FOV-independent (x = n * faceWidth / 2w), so that scale is the assumed face width;
// the FOV slider still sets the distance. Stored per device in localStorage.
import type { Vec3 } from '../gaze';
import type { CameraConfig } from './config';

export type Calibration = { offset: Vec3; faceWidthM?: number; residualDeg?: number; at: string };

const KEY = 'owyn.camera.calibration';

/** Camera offset that puts a face measured at `c` (relative to the camera, metres) straight out from `eyes`. */
export function solveOffset(c: Vec3, eyes: Vec3, keepZ: number): Vec3 {
  return { x: eyes.x - c.x, y: eyes.y - c.y, z: keepZ };
}

/**
 * Face width that makes two camera-relative samples, taken in line with the window's left and right edges, as far
 * apart as the window is wide (`sepM`). Lateral measurements scale with the face width.
 */
export function solveFaceWidth(left: Vec3, right: Vec3, sepM: number, faceWidthM: number): number {
  const measured = Math.abs(right.x - left.x);
  if (measured < 0.02 || !(sepM > 0)) return faceWidthM;
  return Math.min(0.3, Math.max(0.08, (faceWidthM * sepM) / measured));
}

/** Angle in degrees between the eyes -> face line and straight out of the screen (0 = perfect eye contact). */
export function offAxisDeg(face: Vec3, eyes: Vec3): number {
  const dx = face.x - eyes.x;
  const dy = face.y - eyes.y;
  const dz = Math.max(1e-3, face.z - eyes.z);
  return (Math.atan2(Math.hypot(dx, dy), dz) * 180) / Math.PI;
}

export function loadCalibration(store: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): Calibration | null {
  try {
    const c = JSON.parse(store?.getItem(KEY) ?? 'null') as Calibration | null;
    return c && Number.isFinite(c.offset?.x) && Number.isFinite(c.offset?.y) ? c : null;
  } catch {
    return null;
  }
}

export function saveCalibration(c: Calibration | null, store: Pick<Storage, 'setItem' | 'removeItem'> | null = globalThis.localStorage ?? null) {
  try {
    if (c) store?.setItem(KEY, JSON.stringify(c));
    else store?.removeItem(KEY);
  } catch {
    // private mode: calibration just isn't remembered
  }
}

/** Applies a stored calibration unless the URL set the camera position explicitly (the kiosk URL wins). */
export function applyCalibration(cfg: CameraConfig, cal: Calibration | null, params: URLSearchParams): CameraConfig {
  if (!cal || ['camx', 'camy'].some((k) => params.has(k))) return cfg;
  return { ...cfg, offset: { ...cal.offset }, faceWidthM: params.has('camface') ? cfg.faceWidthM : (cal.faceWidthM ?? cfg.faceWidthM) };
}
