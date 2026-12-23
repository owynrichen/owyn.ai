// Glue between the camera look-at and the camera-lit environment: follows the camera's status, video and config, the
// quality tier and the debug toggles. See env-light.ts.
import type { CameraGaze } from './camera';
import { CameraEnvLight, type CameraEnvHost } from './env-light';
import { cameraEnvPlan, type CameraEnvConfig } from './env-math';

export class CameraEnvControl {
  readonly light: CameraEnvLight;
  /** user toggle (debug window); starts from the URL mode */
  wanted: boolean;

  constructor(
    host: CameraEnvHost,
    private camera: CameraGaze,
    private cfg: CameraEnvConfig,
    private tier: () => 'high' | 'mid' | 'low',
  ) {
    this.light = new CameraEnvLight(host, { strength: cfg.strength });
    this.wanted = cfg.mode !== 'off';
  }

  /** per frame */
  tick() {
    const view = this.camera.debugView();
    const plan = cameraEnvPlan(this.wanted && this.cfg.mode === 'off' ? { ...this.cfg, mode: 'on' } : this.cfg, this.tier());
    this.light.setVideo(view.video);
    this.light.setEnabled(this.wanted && plan.on);
    this.light.opts.hz = plan.hz || 1;
    this.light.hfovDeg = view.cfg.hfovDeg;
    this.light.aspect = view.aspect;
    this.light.flipX = view.cfg.flipX;
    this.light.update();
  }

  debugLine() {
    const s = this.light.stats();
    if (!s.on) return `camenv off${this.wanted ? '' : ' (toggled off)'}`;
    return `camenv on  ${this.light.opts.hz} Hz  k ${this.light.opts.strength.toFixed(2)}  ${s.ms.toFixed(1)} ms/update  updates ${s.updates}  mean ${s.mean.join(',')}  gain ${s.gain.join(',')}`;
  }
}
