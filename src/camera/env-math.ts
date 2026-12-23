// Pure maths for the camera-lit environment (env-light.ts). The GLSL there mirrors these functions; the unit tests
// pin them down. Head space: +z toward the viewer, +y up. The webcam sits in front of Owyn looking the same way he
// does (+z), so what it films is what he would see: the visitor and their room.

export type V3 = { x: number; y: number; z: number };
export type RGB = [number, number, number];

/** Equirect texel (u, v in 0..1, three's equirectUv convention) to a unit direction. */
export function equirectDir(u: number, v: number): V3 {
  const phi = (u - 0.5) * 2 * Math.PI;
  const theta = (v - 0.5) * Math.PI;
  return { x: Math.cos(theta) * Math.cos(phi), y: Math.sin(theta), z: Math.cos(theta) * Math.sin(phi) };
}

/**
 * Where a direction from the head lands in the camera image (u right, v down, 0..1, image as delivered) and how much
 * the camera's view should count there: 1 inside the field of view, fading to 0 at the side horizon (directions
 * outside the frame use the nearest edge pixel, i.e. the room's edges extended), 0 behind.
 * `flipX`: the camera image is not mirrored (the usual case), so the camera's right is Owyn's left (-x).
 */
export function dirToCamera(d: V3, hfovDeg: number, aspect: number, flipX: boolean): { u: number; v: number; w: number } {
  const tx = Math.tan((hfovDeg * Math.PI) / 360);
  const ty = tx / aspect;
  const z = Math.max(d.z, 1e-3);
  let u = 0.5 - d.x / z / (2 * tx);
  if (!flipX) u = 1 - u;
  const v = 0.5 - d.y / z / (2 * ty);
  // smooth front-hemisphere weight: full until 25 degrees before the side horizon
  const w = smoothstep(0, 0.42, d.z);
  return { u: clamp(u, 0, 1), v: clamp(v, 0, 1), w };
}

export const luminance = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export type Normalise = {
  /** target mean luminance (linear) of the camera env after normalisation */
  target: number;
  /** clamp on the exposure gain */
  minGain: number;
  maxGain: number;
  /** 0..1: how much of the room's overall colour cast is removed (1 = fully neutral average) */
  whiteBalance: number;
  /** clamp on each channel's white-balance factor */
  maxWb: number;
};

export const DEFAULT_NORMALISE: Normalise = { target: 0.3, minGain: 0.5, maxGain: 4, whiteBalance: 0.7, maxWb: 1.6 };

/**
 * Per-channel multiplier for the camera env given the image's mean colour (linear): exposure to `target` (clamped,
 * so a dark room isn't blown up to grey noise nor a bright one crushed), times a partial white balance (a colour cast
 * is mostly removed; local colour, like a red shirt under the chin, stays relative to the average).
 */
export function normaliseGain(mean: RGB, n: Normalise = DEFAULT_NORMALISE): RGB {
  const lum = Math.max(luminance(mean), 1e-4);
  const gain = clamp(n.target / lum, n.minGain, n.maxGain);
  return mean.map((c) => {
    const wb = clamp(lum / Math.max(c, 1e-4), 1 / n.maxWb, n.maxWb);
    return gain * (1 + (wb - 1) * n.whiteBalance);
  }) as RGB;
}

/**
 * A light colour nudged toward the room's dominant colour by `amount` (0..1), keeping its luminance so the rig's
 * balance doesn't change, and limited to a gentle tint.
 */
export function tintToward(base: RGB, mean: RGB, amount: number): RGB {
  const lum = Math.max(luminance(mean), 1e-4);
  const chroma = mean.map((c) => clamp(c / lum, 0.7, 1.4)) as RGB; // the room's hue, luminance 1, saturation clamped
  const mixed = base.map((b, i) => b * (1 + (chroma[i]! - 1) * clamp(amount, 0, 1))) as RGB;
  const k = luminance(base) / Math.max(luminance(mixed), 1e-4);
  return mixed.map((c) => c * k) as RGB;
}

/** Exponential smoothing factor for an update `dt` seconds after the last one, with time constant `tau`. */
export const smoothAlpha = (dt: number, tau: number) => 1 - Math.exp(-Math.max(0, dt) / Math.max(1e-3, tau));

export function clamp(x: number, a: number, b: number) {
  return Math.min(b, Math.max(a, x));
}
export function smoothstep(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export type CameraEnvConfig = {
  /** 'auto': on while the camera is on, except on the low quality tier; 'on' forces it there too */
  mode: 'auto' | 'on' | 'off';
  strength: number;
};

/** ?camenv=0|1 (default auto), ?camenvk=0..1 strength (debug builds of the URL; harmless otherwise). */
export function cameraEnvConfigFrom(params: URLSearchParams): CameraEnvConfig {
  const m = params.get('camenv');
  const k = Number(params.get('camenvk'));
  return { mode: m === '0' ? 'off' : m === '1' ? 'on' : 'auto', strength: params.has('camenvk') && Number.isFinite(k) ? clamp(k, 0, 1) : 0.75 };
}

/** Whether the camera env runs, and how often, for a quality tier. */
export function cameraEnvPlan(cfg: CameraEnvConfig, tier: 'high' | 'mid' | 'low'): { on: boolean; hz: number } {
  if (cfg.mode === 'off') return { on: false, hz: 0 };
  if (tier === 'low') return cfg.mode === 'on' ? { on: true, hz: 0.5 } : { on: false, hz: 0 };
  return { on: true, hz: tier === 'mid' ? 1 : 2 };
}
