// Scene presets: the JSON format the scene debug editor exports and imports, and ?scene= / ?preset= load (the kiosk
// loads one at startup). Pure data and validation, no three.js, so it's unit-tested. Format: docs/architecture/client.md
// "Scene debug editor". Positions are metres relative to the head's centre (+x Owyn's left = screen right, +y up,
// +z toward the viewer), so a preset survives a new head model.

import hdris from '../../config/hdris.json';
import { asset } from '../assets';
import { ROOMS } from './rooms';

export const PRESET_FORMAT = 'owyn-scene';
export const PRESET_VERSION = 1;

export type Vec3 = [number, number, number];
export type LightType = 'directional' | 'point' | 'spot' | 'rect' | 'hemisphere';
/** the rig's own lights (src/lighting.ts); anything else is an extra light the editor creates */
export const BUILTIN_LIGHTS = ['key', 'fill', 'rim', 'rim2', 'hemi'] as const;

export type ShadowSpec = {
  /** PCF blur radius (softness) */
  radius: number;
  bias: number;
  normalBias: number;
  /** shadow map size, px (power of two, 256-4096) */
  mapSize: number;
};

export type LightSpec = {
  /** 'key', 'fill', 'rim', 'rim2', 'hemi' (the rig's lights) or any other id (an extra light) */
  id: string;
  type: LightType;
  enabled: boolean;
  /** #rrggbb (sRGB) */
  color: string;
  /** if set, the colour was picked as a colour temperature (informational; `color` is what's applied) */
  kelvin?: number;
  intensity: number;
  position: Vec3;
  /** where directional, spot and rect lights aim (default: the head's centre) */
  target?: Vec3;
  castShadow?: boolean;
  shadow?: ShadowSpec;
  /** point / spot: range (0 = infinite) and decay */
  distance?: number;
  decay?: number;
  /** spot: cone half-angle (degrees) and penumbra 0..1 */
  angle?: number;
  penumbra?: number;
  /** rect: size in metres */
  width?: number;
  height?: number;
  /** hemisphere: ground colour */
  groundColor?: string;
};

export type EnvSource = 'studio' | 'camera' | 'hdri';
export type EnvSpec = {
  /** studio: the procedural studio (default); camera: the camera-lit env over the studio (if the camera is on); hdri */
  source: EnvSource;
  /** HDRI name from HDRIS (source 'hdri') */
  hdri?: string;
  /** degrees about +y */
  rotation: number;
  /** scene.environmentIntensity */
  intensity: number;
};

export type Background =
  | { type: 'css' } // transparent canvas: the page's CSS gradient (default)
  | { type: 'color'; color: string }
  | { type: 'gradient'; top: string; bottom: string }
  | { type: 'env'; blur: number; intensity: number };

export type Backdrop = {
  id: string;
  color: string;
  roughness: number;
  position: Vec3;
  /** degrees, XYZ Euler */
  rotation: Vec3;
  size: [number, number];
  receiveShadow: boolean;
};

/** A "scene": what's behind Owyn. A stub the scenes work (owyn-wkk.2) extends (new fields are optional). */
export type SceneSpec = {
  background: Background;
  backdrops: Backdrop[];
  /** a room behind him (rooms.ts, config/rooms.json), in front of the background */
  room?: string;
};

export type ToneMap = 'agx' | 'aces' | 'neutral' | 'none';
export type Preset = {
  format: typeof PRESET_FORMAT;
  version: typeof PRESET_VERSION;
  name: string;
  lights: LightSpec[];
  env: EnvSpec;
  scene: SceneSpec;
  tone: { operator: ToneMap; exposure: number };
};

/** self-hosted HDRIs (public/scenes/hdri/, Poly Haven CC0): config/hdris.json, built by `npm run hdri:fetch` */
export const HDRIS: Record<string, { label: string; url: string; intensity: number; rotation: number }> = Object.fromEntries(
  Object.entries(hdris as Record<string, { label: string; intensity?: number; rotation?: number }>).map(([id, e]) => [
    id,
    { label: e.label, url: `/scenes/hdri/${id}.hdr`, intensity: e.intensity ?? 0.4, rotation: e.rotation ?? 0 },
  ]),
);

export class PresetError extends Error {}

// ---- colour temperature ----

/** Kelvin (1000-12000) to sRGB #rrggbb (Tanner Helland's fit of the blackbody locus). */
export function kelvinToHex(k: number): string {
  const t = clamp(k, 1000, 40000) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return '#' + [r, g, b].map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0')).join('');
}

// ---- validation ----

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^[a-z0-9_-]{1,32}$/i;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(o: Obj, k: string, path: string, lo: number, hi: number, dflt?: number): number {
  const v = o[k];
  if (v === undefined && dflt !== undefined) return dflt;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new PresetError(`${path}.${k}: expected a number`);
  return clamp(v, lo, hi);
}
function str<T extends string>(o: Obj, k: string, path: string, allowed?: readonly T[], dflt?: T): T {
  const v = o[k];
  if (v === undefined && dflt !== undefined) return dflt;
  if (typeof v !== 'string' || (allowed && !allowed.includes(v as T))) throw new PresetError(`${path}.${k}: expected ${allowed ? allowed.join(' | ') : 'a string'}`);
  return v as T;
}
function color(o: Obj, k: string, path: string, dflt?: string): string {
  const v = o[k] ?? dflt;
  if (typeof v !== 'string' || !HEX.test(v)) throw new PresetError(`${path}.${k}: expected #rrggbb`);
  return v.toLowerCase();
}
function vec3(o: Obj, k: string, path: string, lim: number, dflt?: Vec3): Vec3 {
  const v = o[k] ?? dflt;
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) throw new PresetError(`${path}.${k}: expected [x, y, z]`);
  return v.map((x: number) => clamp(x, -lim, lim)) as Vec3;
}
function bool(o: Obj, k: string, path: string, dflt: boolean): boolean {
  const v = o[k];
  if (v === undefined) return dflt;
  if (typeof v !== 'boolean') throw new PresetError(`${path}.${k}: expected true or false`);
  return v;
}

const LIGHT_TYPES: readonly LightType[] = ['directional', 'point', 'spot', 'rect', 'hemisphere'];
export const MAX_LIGHTS = 16;
export const MAX_BACKDROPS = 8;

function light(x: unknown, path: string): LightSpec {
  if (!isObj(x)) throw new PresetError(`${path}: expected an object`);
  const id = str(x, 'id', path);
  if (!ID.test(id)) throw new PresetError(`${path}.id: letters, digits, - and _ only (max 32)`);
  const type = str(x, 'type', path, LIGHT_TYPES);
  const out: LightSpec = {
    id,
    type,
    enabled: bool(x, 'enabled', path, true),
    color: color(x, 'color', path, '#ffffff'),
    intensity: num(x, 'intensity', path, 0, 200),
    position: vec3(x, 'position', path, 50),
  };
  if (x.kelvin !== undefined) out.kelvin = num(x, 'kelvin', path, 1000, 12000);
  if (type === 'directional' || type === 'spot' || type === 'rect') out.target = vec3(x, 'target', path, 50, [0, 0, 0]);
  if (type === 'directional' || type === 'spot' || type === 'point') {
    out.castShadow = bool(x, 'castShadow', path, false);
    if (x.shadow !== undefined) {
      if (!isObj(x.shadow)) throw new PresetError(`${path}.shadow: expected an object`);
      const s = x.shadow;
      const p = `${path}.shadow`;
      out.shadow = {
        radius: num(s, 'radius', p, 0, 25, 3),
        bias: num(s, 'bias', p, -0.01, 0.01, -0.0004),
        normalBias: num(s, 'normalBias', p, 0, 0.05, 0.0015),
        mapSize: 2 ** Math.round(Math.log2(num(s, 'mapSize', p, 256, 4096, 1024))),
      };
    }
  }
  if (type === 'point' || type === 'spot') {
    out.distance = num(x, 'distance', path, 0, 100, 0);
    out.decay = num(x, 'decay', path, 0, 4, 2);
  }
  if (type === 'spot') {
    out.angle = num(x, 'angle', path, 1, 89, 30);
    out.penumbra = num(x, 'penumbra', path, 0, 1, 0.5);
  }
  if (type === 'rect') {
    out.width = num(x, 'width', path, 0.01, 20, 0.6);
    out.height = num(x, 'height', path, 0.01, 20, 0.6);
  }
  if (type === 'hemisphere') out.groundColor = color(x, 'groundColor', path, '#2a2420');
  return out;
}

function background(x: unknown): Background {
  const path = 'scene.background';
  if (x === undefined) return { type: 'css' };
  if (!isObj(x)) throw new PresetError(`${path}: expected an object`);
  const type = str(x, 'type', path, ['css', 'color', 'gradient', 'env'] as const);
  if (type === 'color') return { type, color: color(x, 'color', path) };
  if (type === 'gradient') return { type, top: color(x, 'top', path), bottom: color(x, 'bottom', path) };
  if (type === 'env') return { type, blur: num(x, 'blur', path, 0, 1, 0.3), intensity: num(x, 'intensity', path, 0, 10, 1) };
  return { type: 'css' };
}

function backdrop(x: unknown, path: string): Backdrop {
  if (!isObj(x)) throw new PresetError(`${path}: expected an object`);
  const id = str(x, 'id', path);
  if (!ID.test(id)) throw new PresetError(`${path}.id: letters, digits, - and _ only (max 32)`);
  const size = x.size ?? [2, 2];
  if (!Array.isArray(size) || size.length !== 2 || !size.every((v) => typeof v === 'number' && v > 0)) throw new PresetError(`${path}.size: expected [w, h]`);
  return {
    id,
    color: color(x, 'color', path, '#404040'),
    roughness: num(x, 'roughness', path, 0, 1, 0.9),
    position: vec3(x, 'position', path, 50, [0, 0, -1]),
    rotation: vec3(x, 'rotation', path, 360, [0, 0, 0]),
    size: [clamp(size[0] as number, 0.01, 50), clamp(size[1] as number, 0.01, 50)],
    receiveShadow: bool(x, 'receiveShadow', path, true),
  };
}

/** Validates and normalises untrusted JSON (a string or a parsed value) into a Preset; throws PresetError. */
export function parsePreset(input: unknown): Preset {
  let x = input;
  if (typeof x === 'string') {
    try {
      x = JSON.parse(x);
    } catch (e) {
      throw new PresetError(`not JSON: ${(e as Error).message}`);
    }
  }
  if (!isObj(x)) throw new PresetError('expected an object');
  if (x.format !== PRESET_FORMAT) throw new PresetError(`format: expected "${PRESET_FORMAT}"`);
  if (x.version !== PRESET_VERSION) throw new PresetError(`version: expected ${PRESET_VERSION} (got ${String(x.version)})`);
  if (!Array.isArray(x.lights)) throw new PresetError('lights: expected an array');
  if (x.lights.length > MAX_LIGHTS) throw new PresetError(`lights: at most ${MAX_LIGHTS}`);
  const lights = x.lights.map((l, i) => light(l, `lights[${i}]`));
  const ids = new Set<string>();
  for (const l of lights) {
    if (ids.has(l.id)) throw new PresetError(`lights: duplicate id "${l.id}"`);
    ids.add(l.id);
  }

  const e = x.env ?? {};
  if (!isObj(e)) throw new PresetError('env: expected an object');
  const env: EnvSpec = {
    source: str(e, 'source', 'env', ['studio', 'camera', 'hdri'] as const, 'studio'),
    rotation: num(e, 'rotation', 'env', -360, 360, 0),
    intensity: num(e, 'intensity', 'env', 0, 10, 0.32),
  };
  if (env.source === 'hdri') {
    env.hdri = str(e, 'hdri', 'env', Object.keys(HDRIS));
  }

  const s = x.scene ?? {};
  if (!isObj(s)) throw new PresetError('scene: expected an object');
  const bds = s.backdrops ?? [];
  if (!Array.isArray(bds) || bds.length > MAX_BACKDROPS) throw new PresetError(`scene.backdrops: expected an array (at most ${MAX_BACKDROPS})`);
  const scene: SceneSpec = { background: background(s.background), backdrops: bds.map((b, i) => backdrop(b, `scene.backdrops[${i}]`)) };
  if (s.room !== undefined) scene.room = str(s, 'room', 'scene', Object.keys(ROOMS));

  const t = x.tone ?? {};
  if (!isObj(t)) throw new PresetError('tone: expected an object');
  const tone = { operator: str(t, 'operator', 'tone', ['agx', 'aces', 'neutral', 'none'] as const, 'neutral'), exposure: num(t, 'exposure', 'tone', 0.05, 8, 1) };

  const name = typeof x.name === 'string' ? x.name.slice(0, 64) : 'untitled';
  return { format: PRESET_FORMAT, version: PRESET_VERSION, name, lights, env, scene, tone };
}

/** Pretty JSON with numbers rounded to 4 decimals (stable, diffable exports). */
export function serialisePreset(p: Preset): string {
  return JSON.stringify(p, (_k, v) => (typeof v === 'number' ? +v.toFixed(4) : v), 2);
}

// ---- built-in presets ----

const dir = (x: number, y: number, z: number, d = 2): Vec3 => {
  const l = Math.hypot(x, y, z);
  return [(x / l) * d, (y / l) * d, (z / l) * d];
};
const KEY_SHADOW: ShadowSpec = { radius: 3, bias: -0.0004, normalBias: 0.0015, mapSize: 1024 };
const base = (name: string, lights: LightSpec[], rest: Partial<Omit<Preset, 'lights' | 'name'>> = {}): Preset => ({
  format: PRESET_FORMAT,
  version: PRESET_VERSION,
  name,
  lights,
  env: { source: 'studio', rotation: 0, intensity: 0.32 },
  scene: { background: { type: 'css' }, backdrops: [] },
  tone: { operator: 'neutral', exposure: 1 },
  ...rest,
});

/** The v2 portrait rig as src/lighting.ts builds it, in the procedural studio over the page's gradient. */
const PLAIN = base('plain', [
  { id: 'key', type: 'directional', enabled: true, color: '#ffe9d6', intensity: 2.7, position: dir(-0.95, 0.8, 1.6), target: [0, 0, 0], castShadow: true, shadow: KEY_SHADOW },
  { id: 'fill', type: 'directional', enabled: true, color: '#d2dfff', intensity: 0.5, position: dir(1.6, 0.1, 1.1), target: [0, 0, 0], castShadow: false },
  { id: 'rim', type: 'directional', enabled: true, color: '#f2f6ff', intensity: 2.0, position: dir(0.6, 0.8, -1.6), target: [0, 0, 0], castShadow: false },
  { id: 'rim2', type: 'directional', enabled: true, color: '#ffe2c8', intensity: 1.1, position: dir(-0.8, 0.5, -1.4), target: [0, 0, 0], castShadow: false },
]);

/** What visitors see (Owyn's export, 2026-12-25): the rig's lights in front of a blurred gilded hall that also reflects. */
const DEFAULT: Preset = {
  ...PLAIN,
  name: 'default',
  env: { source: 'hdri', hdri: 'music_hall_01', rotation: -130, intensity: 0.4 },
  scene: { background: { type: 'env', blur: 0.3, intensity: 1 }, backdrops: [] },
};

export const BUILTIN_PRESETS: Record<string, Preset> = {
  default: DEFAULT,
  plain: PLAIN,
  // a big soft source camera-left at eye height (a window), cool daylight, low contrast; the lebombo room reflects
  window: base(
    'window',
    [
      { id: 'key', type: 'directional', enabled: true, color: kelvinToHex(6000), kelvin: 6000, intensity: 1.2, position: dir(-1.4, 0.35, 1), target: [0, 0, 0], castShadow: true, shadow: { ...KEY_SHADOW, radius: 10 } },
      { id: 'window', type: 'rect', enabled: true, color: kelvinToHex(6500), kelvin: 6500, intensity: 6, position: [-0.7, 0.15, 0.5], target: [0, 0, 0], width: 0.8, height: 1.1 },
      { id: 'fill', type: 'directional', enabled: true, color: kelvinToHex(4500), kelvin: 4500, intensity: 0.35, position: dir(1.6, 0, 1.1), target: [0, 0, 0], castShadow: false },
      { id: 'rim', type: 'directional', enabled: true, color: '#f2f6ff', intensity: 0.8, position: dir(0.6, 0.8, -1.6), target: [0, 0, 0], castShadow: false },
      { id: 'rim2', type: 'directional', enabled: false, color: '#ffe2c8', intensity: 1.1, position: dir(-0.8, 0.5, -1.4), target: [0, 0, 0], castShadow: false },
    ],
    { env: { source: 'hdri', hdri: 'lebombo', rotation: 90, intensity: 0.45 } },
  ),
  // hard high side key, no fill, strong warm rim; dark
  dramatic: base(
    'dramatic',
    [
      { id: 'key', type: 'directional', enabled: true, color: kelvinToHex(3800), kelvin: 3800, intensity: 3.6, position: dir(-1.6, 1.1, 0.5), target: [0, 0, 0], castShadow: true, shadow: { ...KEY_SHADOW, radius: 1 } },
      { id: 'fill', type: 'directional', enabled: false, color: '#d2dfff', intensity: 0.5, position: dir(1.6, 0.1, 1.1), target: [0, 0, 0], castShadow: false },
      { id: 'rim', type: 'directional', enabled: true, color: kelvinToHex(9000), kelvin: 9000, intensity: 3.2, position: dir(1.2, 0.6, -1.4), target: [0, 0, 0], castShadow: false },
      { id: 'rim2', type: 'directional', enabled: true, color: kelvinToHex(3200), kelvin: 3200, intensity: 1.6, position: dir(-0.9, 0.4, -1.4), target: [0, 0, 0], castShadow: false },
    ],
    { env: { source: 'studio', rotation: 0, intensity: 0.12 }, tone: { operator: 'neutral', exposure: 0.95 }, scene: { background: { type: 'color', color: '#0b0a0a' }, backdrops: [] } },
  ),
  // overhead gallery spots on a grey wall
  gallery: base(
    'gallery',
    [
      { id: 'key', type: 'directional', enabled: false, color: '#ffe9d6', intensity: 2.7, position: dir(-0.95, 0.8, 1.6), target: [0, 0, 0], castShadow: false },
      { id: 'spot', type: 'spot', enabled: true, color: kelvinToHex(3500), kelvin: 3500, intensity: 30, position: [-0.25, 1.1, 0.9], target: [0, 0, 0], castShadow: true, shadow: { ...KEY_SHADOW, radius: 4 }, distance: 0, decay: 2, angle: 18, penumbra: 0.6 },
      { id: 'fill', type: 'directional', enabled: true, color: '#e8ecf5', intensity: 0.35, position: dir(1.6, 0.3, 1.1), target: [0, 0, 0], castShadow: false },
      { id: 'rim', type: 'directional', enabled: true, color: '#f2f6ff', intensity: 1.2, position: dir(0.6, 0.8, -1.6), target: [0, 0, 0], castShadow: false },
      { id: 'rim2', type: 'directional', enabled: false, color: '#ffe2c8', intensity: 1.1, position: dir(-0.8, 0.5, -1.4), target: [0, 0, 0], castShadow: false },
    ],
    {
      env: { source: 'hdri', hdri: 'museum_of_ethnography', rotation: 0, intensity: 0.3 },
      scene: { background: { type: 'color', color: '#3a3a3c' }, backdrops: [{ id: 'wall', color: '#6b6b6e', roughness: 0.95, position: [0, 0, -0.6], rotation: [0, 0, 0], size: [4, 3], receiveShadow: true }] },
    },
  ),
  // chiaroscuro: one warm high key about 50 deg to screen left (the lit triangle on the far cheek), no fill, dark
  rembrandt: base(
    'rembrandt',
    [
      { id: 'key', type: 'directional', enabled: true, color: kelvinToHex(3600), kelvin: 3600, intensity: 3.8, position: dir(-0.64, 0.68, 0.36), target: [0, 0, 0], castShadow: true, shadow: { ...KEY_SHADOW, radius: 4 } },
      { id: 'fill', type: 'directional', enabled: true, color: kelvinToHex(3000), kelvin: 3000, intensity: 0.08, position: dir(1.6, 0.1, 1.1), target: [0, 0, 0], castShadow: false },
      { id: 'rim', type: 'directional', enabled: false, color: '#f2f6ff', intensity: 2.0, position: dir(0.6, 0.8, -1.6), target: [0, 0, 0], castShadow: false },
      { id: 'rim2', type: 'directional', enabled: true, color: kelvinToHex(2800), kelvin: 2800, intensity: 0.35, position: dir(-0.8, 0.5, -1.4), target: [0, 0, 0], castShadow: false },
    ],
    { env: { source: 'hdri', hdri: 'christmas_photo_studio_01', rotation: -90, intensity: 0.1 }, scene: { background: { type: 'gradient', top: '#1c130c', bottom: '#070504' }, backdrops: [], room: 'rembrandt' } },
  ),
  // state portrait: warm directional key about 3:1 over a rich ambient, a gilded hall in the reflections
  royal: base(
    'royal',
    [
      { id: 'key', type: 'directional', enabled: true, color: kelvinToHex(4300), kelvin: 4300, intensity: 2.6, position: dir(-0.5, 0.5, 0.7), target: [0, 0, 0], castShadow: true, shadow: { ...KEY_SHADOW, radius: 6 } },
      { id: 'fill', type: 'directional', enabled: true, color: kelvinToHex(3800), kelvin: 3800, intensity: 0.45, position: dir(1.6, 0.1, 1.1), target: [0, 0, 0], castShadow: false },
      { id: 'rim', type: 'directional', enabled: true, color: kelvinToHex(5000), kelvin: 5000, intensity: 0.9, position: dir(0.6, 0.8, -1.6), target: [0, 0, 0], castShadow: false },
      { id: 'rim2', type: 'directional', enabled: true, color: kelvinToHex(3000), kelvin: 3000, intensity: 0.7, position: dir(-0.8, 0.5, -1.4), target: [0, 0, 0], castShadow: false },
    ],
    { env: { source: 'hdri', hdri: 'music_hall_01', rotation: -130, intensity: 0.4 }, scene: { background: { type: 'gradient', top: '#4a1512', bottom: '#170906' }, backdrops: [], room: 'royal' } },
  ),
  // Van Dyck's terrace: soft, nearly neutral daylight under an open sky
  vandyck: base(
    'vandyck',
    [
      { id: 'key', type: 'directional', enabled: true, color: kelvinToHex(5200), kelvin: 5200, intensity: 2.0, position: dir(-0.55, 0.6, 0.6), target: [0, 0, 0], castShadow: true, shadow: { ...KEY_SHADOW, radius: 10 } },
      { id: 'fill', type: 'directional', enabled: true, color: kelvinToHex(6500), kelvin: 6500, intensity: 0.45, position: dir(1.6, 0.1, 1.1), target: [0, 0, 0], castShadow: false },
      { id: 'rim', type: 'directional', enabled: true, color: kelvinToHex(6000), kelvin: 6000, intensity: 0.8, position: dir(0.6, 0.8, -1.6), target: [0, 0, 0], castShadow: false },
      { id: 'rim2', type: 'directional', enabled: false, color: '#ffe2c8', intensity: 1.1, position: dir(-0.8, 0.5, -1.4), target: [0, 0, 0], castShadow: false },
    ],
    { env: { source: 'hdri', hdri: 'lythwood_terrace', rotation: -140, intensity: 0.45 }, scene: { background: { type: 'gradient', top: '#5d6a70', bottom: '#2c241b' }, backdrops: [] } },
  ),
};

/** a room's preset: the rig's lights, the room's HDRI lighting the face and the room itself behind him */
const roomPreset = (id: string, key: [number, number], fill: string): Preset => {
  const r = ROOMS[id]!;
  return base(
    id,
    PLAIN.lights.map((l) => (l.id === 'key' ? { ...l, color: kelvinToHex(key[0]), kelvin: key[0], intensity: key[1] } : l.id === 'fill' ? { ...l, color: fill } : l)),
    { env: { source: 'hdri', hdri: r.hdri, rotation: r.rotation, intensity: r.intensity }, scene: { background: { type: 'color', color: '#14100d' }, backdrops: [], room: id } },
  );
};
Object.assign(BUILTIN_PRESETS, {
  musicstudio: roomPreset('musicstudio', [3800, 2.4], '#ffd8b8'),
  study: roomPreset('study', [4000, 2.4], '#d8d8e8'),
  hangar: roomPreset('hangar', [5800, 2.4], '#d2dfff'),
});
// under the bridge: the fire low to screen right is the key and rims him, a dim blue night fills the other side
{
  const night = roomPreset('bridge', [2000, 2.4], '#8ea6d8');
  const change: Record<string, Partial<LightSpec>> = {
    key: { position: dir(1.2, -0.25, 0.8) },
    fill: { position: dir(-1.5, 0.7, 0.9), intensity: 0.55 },
    rim: { color: kelvinToHex(1900), kelvin: 1900, intensity: 2.6, position: dir(1.3, -0.1, -1) },
    rim2: { color: '#7f9cd8', intensity: 1.1, position: dir(-1, 0.7, -1.3), enabled: true },
  };
  BUILTIN_PRESETS.bridge = { ...night, lights: night.lights.map((l) => ({ ...l, ...change[l.id] }) as LightSpec) };
}
// the big top: a follow-spot high in front is the key; red and blue rims, which the show then colours
{
  const ring = roomPreset('circus', [4800, 2.5], '#ffd8c8');
  const change: Record<string, Partial<LightSpec>> = {
    key: { position: dir(-0.5, 1.1, 1.3) },
    rim: { color: '#ff5a48', kelvin: undefined, intensity: 1.9, position: dir(1.2, 0.5, -1.2) },
    rim2: { color: '#4a78ff', intensity: 1.6, position: dir(-1.2, 0.5, -1.2), enabled: true },
  };
  BUILTIN_PRESETS.circus = { ...ring, lights: ring.lights.map((l) => ({ ...l, ...change[l.id] }) as LightSpec) };
}

/** The preset that shows a room (config/rooms.json id), or the `default` / `plain` scene; null if there is none. */
export function presetForRoom(id: string): Preset | null {
  if (id === 'default' || id === 'plain') return BUILTIN_PRESETS[id]!;
  const own = BUILTIN_PRESETS[id];
  return own?.scene.room === id ? own : (Object.values(BUILTIN_PRESETS).find((p) => p.scene.room === id) ?? null);
}

/** What ?scene=<name> / ?preset=<json | /scenes/<path>.json> asks for (the URL value is already decoded). */
export type PresetSource = { kind: 'builtin'; name: string } | { kind: 'inline'; json: string } | { kind: 'path'; url: string };

export function presetSource(params: URLSearchParams): PresetSource | null {
  const p = params.get('preset');
  if (p) {
    const v = p.trim();
    if (v.startsWith('{')) return { kind: 'inline', json: v };
    if (Object.hasOwn(BUILTIN_PRESETS, v)) return { kind: 'builtin', name: v };
    // same-origin files under /scenes/ only
    const path = v.startsWith('/') ? v : `/scenes/${v}`;
    if (!/^\/scenes\/[a-z0-9_\-/]+(\.json)?$/i.test(path) || path.includes('..')) throw new PresetError(`preset: a JSON object or a path under /scenes/ (got "${v}")`);
    return { kind: 'path', url: path.endsWith('.json') ? path : `${path}.json` };
  }
  const s = params.get('scene');
  if (s) {
    if (!(s in BUILTIN_PRESETS)) throw new PresetError(`scene: one of ${Object.keys(BUILTIN_PRESETS).join(', ')}`);
    return { kind: 'builtin', name: s };
  }
  return null;
}

/** Resolve once for both the avatar and scene runtime, including validated inline and local presets. */
export async function loadPreset(params: URLSearchParams): Promise<Preset | null> {
  const src = presetSource(params);
  if (!src) return null;
  if (src.kind === 'builtin') return BUILTIN_PRESETS[src.name]!;
  if (src.kind === 'inline') return parsePreset(src.json);
  const res = await fetch(asset(src.url));
  if (!res.ok) throw new Error(`${src.url}: HTTP ${res.status}`);
  return parsePreset(await res.text());
}

/** Explicit settings win; otherwise only a room opted into a body enables it. */
export function bodyForPreset(value: boolean | null, preset: Preset | null): boolean {
  const room = preset?.scene.room;
  return value ?? (room != null && ROOMS[room]?.bodyByDefault === true);
}

/** ?env= / ?envrot= / ?envint= / ?envbg= (the settings of those names) on top of whatever preset is applied; null = none */
export function envOverride(params: URLSearchParams, current: Preset): Preset | null {
  const id = params.get('env');
  const n = (k: string) => (params.has(k) ? Number(params.get(k)) : undefined);
  const rotation = n('envrot'), intensity = n('envint'), blur = n('envbg');
  if (id === null && rotation === undefined && intensity === undefined && blur === undefined) return null;
  let env = current.env;
  if (id === 'studio') env = { source: 'studio', rotation: 0, intensity: 0.32 };
  else if (id !== null && id in HDRIS) env = { source: 'hdri', hdri: id, rotation: HDRIS[id]!.rotation, intensity: HDRIS[id]!.intensity };
  env = { ...env, rotation: rotation ?? env.rotation, intensity: intensity ?? env.intensity };
  const background: Background = blur === undefined ? current.scene.background : { type: 'env', blur, intensity: 1 };
  return { ...current, env, scene: { ...current.scene, background } };
}
