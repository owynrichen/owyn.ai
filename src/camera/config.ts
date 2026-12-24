// Camera look-at settings: where the webcam sits relative to the screen, its field of view, mirroring and the
// detection rate. Defaults suit a laptop or a kiosk screen with the camera at the top centre; URL params override them
// (?camera=1 turns the camera on at load, for the installation).

export type CameraConfig = {
  /** horizontal field of view of the webcam, degrees (laptop webcams are ~55-70) */
  hfovDeg: number;
  /** camera position relative to the screen centre, metres (+x right, +y up, +z out of the screen toward the viewer) */
  offset: { x: number; y: number; z: number };
  /** the raw camera image is the camera's view, so a person on the screen's right shows on the image's left */
  flipX: boolean;
  /** average adult face width (BlazeFace box), metres: turns box size into distance */
  faceWidthM: number;
  /** real metres to head-space units */
  scale: number;
  /** detection rate ceiling, frames per second (adaptive below this) */
  maxFps: number;
  /** width of the downscaled frame sent to the detector, px */
  frameWidth: number;
  /**
   * Screen size for turning the head's on-screen position into metres. Browsers don't expose physical size:
   * `screenWidthCm` (visible screen width) wins, else `dpi` (physical pixels per inch), else 96 CSS px per inch.
   */
  screenWidthCm: number | null;
  dpi: number | null;
  /** mouth-movement samples per second for the active-speaker estimate with 2+ faces (Face Landmarker); 0 = off */
  mouthFps: number;
  /** a new active speaker must lead for this long, ms */
  speakerSwitchMs: number;
  /** while Owyn talks to a group: seconds on one person before moving on */
  phraseS: number;
  /** while Owyn talks to a group: chance a hand-over is a short glance at a quiet person */
  quietGlance: number;
  /** head yaw (-1..1, 0 = facing the camera) beyond which a person is turned away and never looked at */
  maxYaw: number;
};

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  hfovDeg: 60,
  offset: { x: 0, y: 0.12, z: 0 },
  flipX: true,
  faceWidthM: 0.16,
  scale: 1,
  maxFps: 12,
  frameWidth: 320,
  screenWidthCm: null,
  dpi: null,
  mouthFps: 8,
  speakerSwitchMs: 250,
  phraseS: 2.8,
  quietGlance: 0.25,
  maxYaw: 0.5,
};

const num = (v: string | null, fallback: number, min: number, max: number) => {
  const n = v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const opt = (v: string | null, min: number, max: number) => {
  const n = v === null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

/**
 * ?camera=1 auto-enables; ?camfov=, ?camx=/camy=/camz= (metres), ?camflip=0, ?camfps=, ?camscale=, ?camface= (face
 * width, metres), ?camdpi= / ?camscreencm= (screen size) tune it; ?cammouth= (mouth samples/s, 0 off), ?spkswitch= (ms),
 * ?attnphrase= (s), ?attnquiet= (0..1), ?attnyaw= (0..1) tune group attention.
 */
export function cameraConfigFrom(params: URLSearchParams): { autoStart: boolean; config: CameraConfig } {
  const d = DEFAULT_CAMERA_CONFIG;
  return {
    autoStart: params.get('camera') === '1',
    config: {
      ...d,
      hfovDeg: num(params.get('camfov'), d.hfovDeg, 20, 150),
      offset: {
        x: num(params.get('camx'), d.offset.x, -2, 2),
        y: num(params.get('camy'), d.offset.y, -2, 2),
        z: num(params.get('camz'), d.offset.z, -2, 2),
      },
      flipX: params.get('camflip') !== '0',
      scale: num(params.get('camscale'), d.scale, 0.1, 10),
      maxFps: num(params.get('camfps'), d.maxFps, 1, 30),
      faceWidthM: num(params.get('camface'), d.faceWidthM, 0.08, 0.3),
      screenWidthCm: opt(params.get('camscreencm'), 5, 1000),
      dpi: opt(params.get('camdpi'), 30, 1000),
      mouthFps: num(params.get('cammouth'), d.mouthFps, 0, 15),
      speakerSwitchMs: num(params.get('spkswitch'), d.speakerSwitchMs, 0, 2000),
      phraseS: num(params.get('attnphrase'), d.phraseS, 0.5, 15),
      quietGlance: num(params.get('attnquiet'), d.quietGlance, 0, 1),
      maxYaw: num(params.get('attnyaw'), d.maxYaw, 0.1, 1),
    },
  };
}
