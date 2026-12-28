// The calibration steps behind the debug window's and the panel's buttons (see calibration.ts for the maths).
import type { CalibrationResult } from '../../shared/protocol';
import type { Vec3 } from '../gaze';
import type { CameraGaze } from './camera';
import { loadCalibration, offAxisDeg, saveCalibration, solveFaceWidth, solveOffset, type Calibration } from './calibration';
import { DEFAULT_CAMERA_CONFIG } from './config';

/** On-screen geometry in metres from the screen centre: the drawn eyes and the window's left/right edges at eye height. */
export type ScreenGeometry = { eyes: Vec3; left: Vec3; right: Vec3; screen?: { width: number; height: number } };

// limits for a calibration nobody checks by hand (asked for by voice)
const MIN_SAMPLES = 4;
/** furthest a detection may be from the average, metres sideways and as a share of the distance in depth */
const STEADY_M = 0.04;
const STEADY_DEPTH = 0.1;
/** head yaw, -1..1 */
const FRONTAL = 0.25;
/** a saved calibration is kept when the new reading's spread is this much worse than its residual, degrees */
const WORSE_DEG = 3;
/** how far outside the screen a webcam can plausibly be, metres: sides, below the bottom edge and above the top */
const NEAR = { side: 0.15, below: 0.1, above: 0.25 };
/** a screen's size when the browser can't tell, metres (a large monitor) */
const SCREEN = { width: 0.7, height: 0.45 };

const scaleV = (p: Vec3, k: number): Vec3 => ({ x: p.x * k, y: p.y * k, z: p.z * k });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

export class Calibrator {
  cal: Calibration | null = loadCalibration();
  private centre: Vec3 | null = null;
  private left: Vec3 | null = null;
  private readonly initial: { offset: Vec3; faceWidthM: number };
  onChange: () => void = () => {};

  constructor(
    private camera: CameraGaze,
    private geom: () => ScreenGeometry,
  ) {
    const cfg = camera.debugView().cfg;
    this.initial = { offset: { ...cfg.offset }, faceWidthM: cfg.faceWidthM };
  }

  private commit(cal: Calibration) {
    this.cal = cal;
    this.camera.setConfig({ offset: cal.offset, ...(cal.faceWidthM ? { faceWidthM: cal.faceWidthM } : {}) });
    saveCalibration(cal);
    this.onChange();
  }

  /** "Look at Owyn's eyes and click": returns a message for the visitor. */
  async eyeContact(): Promise<string> {
    if (this.camera.status !== 'on') return 'Turn the camera on first.';
    const c = await this.camera.sampleTarget(1000);
    if (!c) return 'No face seen. Sit in front of the camera and try again.';
    this.centre = c;
    const eyes = this.geom().eyes;
    const offset = solveOffset(c, eyes, this.camera.debugView().cfg.offset.z);
    const residualDeg = offAxisDeg(add(c, offset), eyes);
    this.commit({ offset, faceWidthM: this.cal?.faceWidthM, residualDeg, at: new Date().toISOString() });
    return `Calibrated: camera at x ${offset.x.toFixed(2)} m, y ${offset.y.toFixed(2)} m from the screen centre.`;
  }

  /**
   * The same, unattended (by voice): taken only from one face, steady and facing the screen, that puts the camera
   * somewhere plausible and isn't much worse than what is saved. Anything else keeps the old calibration.
   */
  async eyeContactChecked(): Promise<CalibrationResult> {
    const s = await this.camera.sampleFaces(1000);
    if (s.length < MIN_SAMPLES) return 'no_face';
    const mean = (f: (p: (typeof s)[number]) => number) => s.reduce((a, p) => a + f(p), 0) / s.length;
    const c = { x: mean((p) => p.x), y: mean((p) => p.y), z: mean((p) => p.z) };
    const off = (p: Vec3) => Math.hypot(p.x - c.x, p.y - c.y);
    if (s.some((p) => p.faces > 1 || off(p) > STEADY_M || Math.abs(p.z - c.z) > STEADY_DEPTH * c.z)) return 'unsteady';
    if (mean((p) => Math.abs(p.yaw ?? 0)) > FRONTAL) return 'unsteady';
    const g = this.geom();
    const offset = solveOffset(c, g.eyes, this.camera.debugView().cfg.offset.z);
    const { width, height } = g.screen ?? SCREEN;
    if (Math.abs(offset.x) > width / 2 + NEAR.side || offset.y < -height / 2 - NEAR.below || offset.y > height / 2 + NEAR.above) return 'kept';
    // how much the detections scatter, as seen from the eyes
    const residualDeg = (Math.atan2(Math.sqrt(mean((p) => off(p) ** 2)), Math.max(0.1, c.z + offset.z)) * 180) / Math.PI;
    const old = loadCalibration();
    if (old?.residualDeg !== undefined && residualDeg > old.residualDeg + WORSE_DEG) return 'kept';
    this.centre = c;
    this.commit({ offset, faceWidthM: this.cal?.faceWidthM, residualDeg, at: new Date().toISOString() });
    return 'ok';
  }

  /** Optional 2-point refinement: face in line with the window's left, then right edge. */
  async edge(side: 'left' | 'right'): Promise<string> {
    if (!this.centre) return 'Do the eye-contact calibration first.';
    const c = await this.camera.sampleTarget(1000);
    if (!c) return 'No face seen.';
    if (side === 'left') {
      this.left = c;
      return 'Got left. Now line your face up with the right edge of the window and click.';
    }
    if (!this.left) return 'Do the left edge first.';
    const g = this.geom();
    const fw = this.camera.debugView().cfg.faceWidthM;
    const faceWidthM = solveFaceWidth(this.left, c, Math.abs(g.right.x - g.left.x), fw);
    const k = faceWidthM / fw;
    const offset = solveOffset(scaleV(this.centre, k), g.eyes, this.camera.debugView().cfg.offset.z);
    // residual: how far (degrees) each edge sample lands from its edge with the fitted values
    const err = (s: Vec3, edge: Vec3) => offAxisDeg(add(scaleV(s, k), offset), { ...edge, z: 0 });
    const residualDeg = Math.max(err(this.left, g.left), err(c, g.right));
    this.left = null;
    this.centre = scaleV(this.centre, k);
    this.commit({ offset, faceWidthM, residualDeg, at: new Date().toISOString() });
    return `Scale fitted: face width ${(faceWidthM * 100).toFixed(1)} cm, residual ${residualDeg.toFixed(1)}°.`;
  }

  reset() {
    saveCalibration(null);
    this.cal = null;
    this.centre = this.left = null;
    this.camera.setConfig({ offset: { ...this.initial.offset }, faceWidthM: this.initial.faceWidthM || DEFAULT_CAMERA_CONFIG.faceWidthM });
    this.onChange();
  }

  describe(): string {
    const c = this.cal;
    if (!c) return 'calibration: none (defaults / URL)';
    return `calibrated ${c.at.slice(0, 16).replace('T', ' ')}: x ${c.offset.x.toFixed(3)} y ${c.offset.y.toFixed(3)}${c.faceWidthM ? ` face ${(c.faceWidthM * 100).toFixed(1)} cm` : ''}${c.residualDeg !== undefined ? `  residual ${c.residualDeg.toFixed(1)}°` : ''}`;
  }
}
