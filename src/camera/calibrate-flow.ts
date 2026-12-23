// The calibration steps behind the debug window's and the panel's buttons (see calibration.ts for the maths).
import type { Vec3 } from '../gaze';
import type { CameraGaze } from './camera';
import { loadCalibration, offAxisDeg, saveCalibration, solveFaceWidth, solveOffset, type Calibration } from './calibration';
import { DEFAULT_CAMERA_CONFIG } from './config';

/** On-screen geometry in metres from the screen centre: the drawn eyes and the window's left/right edges at eye height. */
export type ScreenGeometry = { eyes: Vec3; left: Vec3; right: Vec3 };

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
