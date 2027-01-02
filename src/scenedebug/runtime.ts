// The scene debug editor's live model: applies a Preset to the running three.js scene (lights, environment, background,
// backdrops, tone mapping) and reads the current state back. Loaded lazily, only with ?scenedebug=1, ?scene= or
// ?preset=. See docs/architecture/client.md "Scene debug editor".
import { asset } from '../assets';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { fitShadowCamera, type Lighting, type ShadowBounds } from '../lighting';
import type { CameraEnvControl } from '../camera';
import type { Settings } from '../settings/store';
import { ROOMS } from './rooms';
import { flicker } from './fire';
import { frameTime } from '../pacer';
import { showLight } from './show';
import { loadModel, RoomView } from './roomview';
import { BUILTIN_LIGHTS, HDRIS, PRESET_FORMAT, PRESET_VERSION, type Backdrop, type Background, type EnvSpec, type LightSpec, type Preset, type ToneMap, type Vec3 } from './preset';

export type SceneDebugHost = {
  renderer: THREE.WebGLRenderer;
  /** WebGPU draws (src/tsl/renderer.ts) */
  gpu?: import('../tsl/renderer').Gpu | null;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  lighting: Lighting;
  version: 'v1' | 'v2';
  headBox: () => THREE.Box3;
  /** with a body in the picture: what the shadows have to cover */
  shadowBounds?: () => ShadowBounds | null;
  camEnv: CameraEnvControl | null;
  /** for the Expressions panel */
  expressions?: import('../expressions').ExpressionDirector;
  /** for the Face pulls section */
  facePulls?: import('../avatar').Avatar['facePulls'];
  setPose?: import('../avatar').Avatar['setPose'];
  /** the page's settings, for the hair and beard sliders */
  settings?: Settings;
  /** for rooms: the parallax sway, the point between his eyes, and a call before each frame is drawn */
  setRoomShown?: (on: boolean) => void;
  /** the room changed (what he wears follows it, src/wardrobe.ts) */
  onRoom?: (id: string | null) => void;
  eyePoint?: () => THREE.Vector3;
  /** for rooms: the floor he stands on, metres from the eyes (below: negative), when his feet are in the picture */
  standFloor?: () => number | null;
  onRender?: (fn: () => void) => void;
};

let rectLights: Promise<void> | null = null;
/** the rect-area lights' lookup tables: big, so only fetched once something needs them */
export const initRectLights = () =>
  (rectLights ??= import('three/examples/jsm/lights/RectAreaLightUniformsLib.js').then((m) => m.RectAreaLightUniformsLib.init()));

const TONE: Record<ToneMap, THREE.ToneMapping> = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
  none: THREE.NoToneMapping,
};
const toneName = (t: THREE.ToneMapping): ToneMap => (Object.entries(TONE).find(([, v]) => v === t)?.[0] as ToneMap | undefined) ?? 'neutral';

type AnyLight = THREE.Light & { shadow?: THREE.LightShadow };
type Entry = { spec: LightSpec; light: AnyLight; builtin: boolean };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

export class SceneRuntime {
  readonly lights = new Map<string, Entry>();
  env!: EnvSpec;
  background: Background = { type: 'css' };
  backdrops: Backdrop[] = [];
  tone!: Preset['tone'];
  room: string | null = null;
  name = 'default';
  /** 'env' = only the environment; a light id = only that light */
  solo: string | null = null;
  /** the state when the editor started (reset to default) */
  initial!: Preset;
  /** fires after any change (the panel re-syncs) */
  onChange: () => void = () => {};

  private studioEnv: THREE.Texture;
  private hdris = new Map<string, Promise<{ equirect: THREE.Texture; pmrem: THREE.Texture }>>();
  private backdropGroup = new THREE.Group();
  private gradient: THREE.CanvasTexture | null = null;
  private envSeq = 0;
  private roomSeq = 0;
  private roomView: RoomView | null = null;
  private still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  constructor(readonly host: SceneDebugHost) {
    this.studioEnv = host.lighting.baseEnv;
    this.backdropGroup.name = 'scenedebug-backdrops';
    host.scene.add(this.backdropGroup);
    host.settings?.on('roomlight', () => this.lightRoom());
    host.onRender?.(() => {
      if (!this.roomView) return;
      const motion = host.settings?.str('motion');
      const still = motion ? motion === 'reduce' : !!this.still?.matches;
      const time = still ? 0 : frameTime();
      const room = this.room ? ROOMS[this.room] : null;
      if (room?.fire) this.flickerLights(time);
      if (room?.show) this.colourLights(still ? null : time);
      this.roomView.render(host.renderer, host.scene, host.camera, host.eyePoint?.() ?? this.centre(), time, still, host.standFloor?.() ?? null);
    });
  }

  /** the head's centre (world) and a radius around it */
  centre() {
    const b = this.host.headBox();
    return b.isEmpty() ? new THREE.Vector3(0, 0.11, 0) : b.getCenter(new THREE.Vector3());
  }
  radius() {
    const b = this.host.headBox();
    return b.isEmpty() ? 0.15 : b.getSize(new THREE.Vector3()).length() / 2;
  }

  /** Reads the rig as src/lighting.ts built it; call once the head has loaded. */
  capture(): Preset {
    const c = this.centre();
    const { scene, renderer } = this.host;
    scene.updateMatrixWorld(true);
    for (const id of BUILTIN_LIGHTS) {
      const light = scene.getObjectByName(id) as THREE.Light | undefined;
      if (!light?.isLight) continue;
      const spec = this.readLight(id, light, c);
      this.lights.set(id, { spec, light, builtin: true });
    }
    this.env = { source: 'studio', rotation: 0, intensity: scene.environmentIntensity };
    this.tone = { operator: toneName(renderer.toneMapping), exposure: renderer.toneMappingExposure };
    this.initial = this.snapshot();
    this.initial.name = 'default';
    return this.initial;
  }

  private readLight(id: string, light: THREE.Light, c: THREE.Vector3): LightSpec {
    const pos = light.getWorldPosition(new THREE.Vector3());
    const spec: LightSpec = { id, type: 'point', enabled: light.visible, color: '#' + light.color.getHexString(), intensity: light.intensity, position: v3(pos.clone().sub(c)) };
    const dl = light as THREE.DirectionalLight;
    if (dl.isDirectionalLight) {
      // directionals only have a direction: store it at 2 m from the head, aimed at the head
      const d = pos.sub(dl.target.getWorldPosition(new THREE.Vector3())).normalize().multiplyScalar(2);
      Object.assign(spec, { type: 'directional', position: v3(d), target: [0, 0, 0], castShadow: dl.castShadow });
      if (id === 'key') spec.shadow = { radius: dl.shadow.radius, bias: dl.shadow.bias, normalBias: dl.shadow.normalBias, mapSize: dl.shadow.mapSize.x };
    } else if ((light as THREE.HemisphereLight).isHemisphereLight) {
      Object.assign(spec, { type: 'hemisphere', position: [0, 2, 0], groundColor: '#' + (light as THREE.HemisphereLight).groundColor.getHexString() });
    }
    return spec;
  }

  snapshot(): Preset {
    return clone({
      format: PRESET_FORMAT,
      version: PRESET_VERSION,
      name: this.name,
      lights: [...this.lights.values()].map((e) => e.spec),
      env: this.env,
      scene: { background: this.background, backdrops: this.backdrops, ...(this.room ? { room: this.room } : {}) },
      tone: this.tone,
    });
  }

  /** `keepCamera`: as for setEnv, for a change the visitor asked for */
  async apply(p: Preset, keepCamera = false) {
    p = clone(p);
    this.name = p.name;
    this.solo = null;
    const ids = new Set(p.lights.map((l) => l.id));
    for (const [id, e] of [...this.lights]) {
      if (ids.has(id)) continue;
      if (e.builtin) this.setLight({ ...e.spec, enabled: false, castShadow: false });
      else this.removeLight(id);
    }
    if (p.lights.some((l) => l.type === 'rect')) await (this.host.gpu ? this.host.gpu.initRectLights() : initRectLights());
    for (const l of p.lights) this.setLight(l);
    this.backdrops = p.scene.backdrops;
    this.syncBackdrops();
    this.setTone(p.tone);
    await Promise.all([this.setEnv(p.env, p.scene.background, keepCamera), this.setRoom(p.scene.room ?? null)]);
    this.onChange();
  }

  // ---- lights ----

  setLight(spec: LightSpec) {
    let e = this.lights.get(spec.id);
    if (e && !e.builtin && e.spec.type !== spec.type) {
      this.removeLight(spec.id);
      e = undefined;
    }
    if (e?.builtin) spec = { ...spec, type: e.spec.type };
    if (!e) {
      e = { spec, light: this.createLight(spec), builtin: false };
      this.lights.set(spec.id, e);
    }
    e.spec = spec;
    const { light } = e;
    const c = this.centre();
    light.color.set(spec.color);
    light.intensity = spec.intensity;
    light.position.copy(c).add(new THREE.Vector3(...spec.position));
    const target = c.clone().add(new THREE.Vector3(...(spec.target ?? [0, 0, 0])));
    const aimed = light as THREE.DirectionalLight | THREE.SpotLight;
    if (aimed.target) {
      aimed.target.position.copy(target);
      aimed.target.updateMatrixWorld();
    }
    if ((light as THREE.RectAreaLight).isRectAreaLight) {
      const r = light as THREE.RectAreaLight;
      r.width = spec.width ?? 0.6;
      r.height = spec.height ?? 0.6;
      r.lookAt(target);
    }
    if ((light as THREE.HemisphereLight).isHemisphereLight) (light as THREE.HemisphereLight).groundColor.set(spec.groundColor ?? '#2a2420');
    const pl = light as THREE.PointLight | THREE.SpotLight;
    if (spec.type === 'point' || spec.type === 'spot') {
      pl.distance = spec.distance ?? 0;
      pl.decay = spec.decay ?? 2;
    }
    if ((light as THREE.SpotLight).isSpotLight) {
      const s = light as THREE.SpotLight;
      s.angle = THREE.MathUtils.degToRad(spec.angle ?? 30);
      s.penumbra = spec.penumbra ?? 0.5;
    }
    if (light.shadow) {
      light.castShadow = !!spec.castShadow;
      const sh = spec.shadow;
      if (sh) {
        light.shadow.radius = sh.radius;
        light.shadow.bias = sh.bias;
        light.shadow.normalBias = sh.normalBias;
        if (light.shadow.mapSize.x !== sh.mapSize) {
          light.shadow.mapSize.set(sh.mapSize, sh.mapSize);
          light.shadow.map?.dispose();
          light.shadow.map = null;
        }
      }
      if ((light as THREE.DirectionalLight).isDirectionalLight) this.fitDirectionalShadow(light as THREE.DirectionalLight);
      if (light.castShadow) this.host.renderer.shadowMap.needsUpdate = true;
    }
    light.updateMatrixWorld();
    if (spec.id === 'key' || spec.id === 'fill') this.host.camEnv?.light.rebaseColours();
    this.updateVisibility();
  }

  private fitDirectionalShadow(l: THREE.DirectionalLight) {
    const body = this.host.shadowBounds?.();
    if (body) return fitShadowCamera(l, body);
    const r = this.radius();
    const d = l.position.distanceTo(l.target.position);
    const cam = l.shadow.camera;
    cam.left = cam.bottom = -r;
    cam.right = cam.top = r;
    cam.near = Math.max(0.01, d - r * 1.5);
    cam.far = d + r * 1.5;
    cam.updateProjectionMatrix();
  }

  private createLight(spec: LightSpec): AnyLight {
    const { scene } = this.host;
    let light: AnyLight;
    if (spec.type === 'directional' || spec.type === 'spot') {
      const l = spec.type === 'spot' ? new THREE.SpotLight() : new THREE.DirectionalLight();
      l.shadow.blurSamples = 12;
      scene.add(l.target);
      light = l;
    } else if (spec.type === 'point') {
      const l = new THREE.PointLight();
      l.shadow.camera.near = 0.02;
      light = l;
    } else if (spec.type === 'rect') {
      light = new THREE.RectAreaLight();
    } else light = new THREE.HemisphereLight();
    light.name = `scenedebug:${spec.id}`;
    scene.add(light);
    return light;
  }

  removeLight(id: string) {
    const e = this.lights.get(id);
    if (!e || e.builtin) return;
    const t = (e.light as THREE.DirectionalLight).target;
    if (t) t.removeFromParent();
    e.light.removeFromParent();
    e.light.shadow?.map?.dispose();
    e.light.dispose();
    this.lights.delete(id);
    if (this.solo === id) this.solo = null;
    this.updateVisibility();
  }

  newLightId(type: string) {
    let i = 1;
    while (this.lights.has(`${type}${i}`)) i++;
    return `${type}${i}`;
  }

  setSolo(id: string | null) {
    this.solo = id;
    this.updateVisibility();
    void this.setEnv(this.env, this.background);
  }

  private updateVisibility() {
    for (const [id, e] of this.lights) e.light.visible = e.spec.enabled && (!this.solo || this.solo === id);
  }

  // ---- environment, background, tone ----

  private loadHdri(name: string) {
    let p = this.hdris.get(name);
    if (!p) {
      const info = HDRIS[name];
      if (!info) return Promise.reject(new Error(`unknown HDRI ${name}`));
      p = new HDRLoader().loadAsync(asset(info.url)).then((equirect) => {
        equirect.mapping = THREE.EquirectangularReflectionMapping;
        const pmrem = this.host.gpu?.makePmrem(this.host.renderer) ?? new THREE.PMREMGenerator(this.host.renderer);
        const tex = pmrem.fromEquirectangular(equirect).texture;
        pmrem.dispose();
        return { equirect, pmrem: tex };
      });
      this.hdris.set(name, p);
    }
    return p;
  }

  /** `keepCamera`: leave the camera-lit env as the visitor has it (the startup scene); otherwise the preset decides */
  async setEnv(env: EnvSpec, background: Background = this.background, keepCamera = false) {
    const seq = ++this.envSeq;
    const { scene, camEnv } = this.host;
    let tex = this.studioEnv;
    let bg: THREE.Texture = this.studioEnv;
    if (env.source === 'hdri' && env.hdri) {
      const h = await this.loadHdri(env.hdri);
      if (seq !== this.envSeq) return; // superseded while loading
      tex = h.pmrem;
      bg = h.equirect;
    }
    this.env = env;
    this.background = background;
    const intensity = this.solo && this.solo !== 'env' ? 0 : env.intensity;
    const rot = THREE.MathUtils.degToRad(env.rotation);
    if (camEnv) {
      if (!keepCamera) camEnv.wanted = env.source === 'camera';
      camEnv.light.setBase(tex, intensity, rot);
    } else {
      scene.environment = tex;
      scene.environmentIntensity = intensity;
      scene.environmentRotation.set(0, rot, 0);
    }
    scene.backgroundRotation.set(0, rot, 0);
    scene.backgroundBlurriness = 0;
    scene.backgroundIntensity = 1;
    this.gradient?.dispose();
    this.gradient = null;
    if (background.type === 'color') scene.background = new THREE.Color(background.color);
    else if (background.type === 'gradient') scene.background = this.gradient = gradientTexture(background.top, background.bottom);
    else if (background.type === 'env') {
      scene.background = bg;
      scene.backgroundBlurriness = background.blur;
      scene.backgroundIntensity = background.intensity;
    } else scene.background = null;
  }

  setTone(t: Preset['tone']) {
    this.tone = t;
    this.host.renderer.toneMapping = TONE[t.operator];
    this.host.renderer.toneMappingExposure = t.exposure;
  }

  // ---- rooms ----

  private ahead: { id: string; model: ReturnType<typeof loadModel> } | null = null;

  /** loads what apply(p) will need, so a change of room can be faded over without waiting */
  async preload(p: Preset) {
    const id = p.scene.room;
    if (id && ROOMS[id]) this.ahead = { id, model: loadModel(id) };
    try {
      await Promise.all([this.ahead?.model, p.env.source === 'hdri' && p.env.hdri ? this.loadHdri(p.env.hdri) : null]);
    } catch (err) {
      this.ahead = null;
      throw err;
    }
  }

  /** puts the room behind him (null = none); what was there stays until its files have loaded */
  async setRoom(id: string | null) {
    const seq = ++this.roomSeq;
    const room = id ? ROOMS[id] : null;
    if (id && !room) throw new Error(`unknown room ${id}`);
    const ready = this.ahead?.id === id ? this.ahead : null;
    if (ready) this.ahead = null;
    const model = id ? await (ready?.model ?? loadModel(id)) : null;
    if (seq !== this.roomSeq) return;
    this.roomView?.dispose(this.host.scene);
    this.roomView = null;
    this.flickerLights(null);
    this.colourLights(null);
    this.room = id;
    if (model) {
      this.roomView = new RoomView(model, room!.blur, undefined, room!.fire as Vec3 | undefined, room!.show, room!.floor, room!.fireDrawn !== false);
      this.lightRoom();
    }
    this.host.setRoomShown?.(!!id);
    this.host.onRoom?.(id);
  }

  /** firelight on his face: the key and the warm rim follow the fire (null: back to the preset's) */
  private flickerLights(time: number | null) {
    for (const [id, phase] of [['key', 0], ['rim', 0.4]] as const) {
      const e = this.lights.get(id);
      if (!e) continue;
      const f = time === null ? 1 : flicker(time + phase);
      e.light.intensity = e.spec.intensity * f;
      e.light.color.set(e.spec.color).offsetHSL((f - 1) * 0.05, 0, 0);
    }
  }

  /** the show's colours on his face and clothes, by way of the rims and the fill (null: back to the preset's) */
  private colourLights(time: number | null) {
    for (const id of ['fill', 'rim', 'rim2'] as const) {
      const e = this.lights.get(id);
      if (!e) continue;
      e.light.color.set(e.spec.color);
      if (time !== null) showLight(id, time, e.light.color);
    }
  }

  private lightRoom() {
    this.roomView?.dim(this.host.settings?.num('roomlight') ?? 1);
  }

  // ---- backdrops ----

  syncBackdrops() {
    for (const m of [...this.backdropGroup.children] as THREE.Mesh[]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.removeFromParent();
    }
    const c = this.centre();
    for (const b of this.backdrops) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(b.size[0], b.size[1]), new THREE.MeshStandardMaterial({ color: b.color, roughness: b.roughness }));
      m.name = `backdrop:${b.id}`;
      m.position.copy(c).add(new THREE.Vector3(...b.position));
      m.rotation.set(...(b.rotation.map((d) => THREE.MathUtils.degToRad(d)) as Vec3));
      m.receiveShadow = b.receiveShadow;
      this.backdropGroup.add(m);
    }
    this.host.renderer.shadowMap.needsUpdate = true;
  }
}

function gradientTexture(top: string, bottom: string) {
  const cv = document.createElement('canvas');
  cv.width = 2;
  cv.height = 256;
  const g = cv.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, top);
  grd.addColorStop(1, bottom);
  g.fillStyle = grd;
  g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
