// The scene debug editor's live model: applies a Preset to the running three.js scene (lights, environment, background,
// backdrops, tone mapping) and reads the current state back. Loaded lazily, only with ?scenedebug=1, ?scene= or
// ?preset=. See docs/architecture/client.md "Scene debug editor".
import { asset } from '../assets';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Lighting } from '../lighting';
import type { CameraEnvControl } from '../camera';
import type { Settings } from '../settings/store';
import { ROOMS, propPlacement, roomGeometry, roomUrl, type Room } from './rooms';
import { loadModel, RoomView } from './roomview';
import { BUILTIN_LIGHTS, HDRIS, PRESET_FORMAT, PRESET_VERSION, type Backdrop, type Background, type EnvSpec, type LightSpec, type Preset, type ToneMap, type Vec3 } from './preset';

export type SceneDebugHost = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  lighting: Lighting;
  version: 'v1' | 'v2';
  headBox: () => THREE.Box3;
  camEnv: CameraEnvControl | null;
  /** for the Expressions panel */
  expressions?: import('../expressions').ExpressionDirector;
  /** for the Face pulls section */
  facePulls?: import('../avatar').Avatar['facePulls'];
  setPose?: import('../avatar').Avatar['setPose'];
  /** the page's settings, for the hair and beard sliders */
  settings?: Settings;
  /** for rooms: where the camera sits with the view at rest, a call on every re-framing, and the parallax sway */
  restCamera?: () => THREE.Vector3;
  onFraming?: (fn: () => void) => void;
  setRoomShown?: (on: boolean) => void;
  /** for modelled rooms: the point between his eyes, and a call before each frame is drawn */
  eyePoint?: () => THREE.Vector3;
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
  private roomMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
  private plates = new Map<string, Promise<THREE.Texture>>();
  private roomView: RoomView | null = null;
  private props = new Map<string, Promise<THREE.Group>>();

  constructor(readonly host: SceneDebugHost) {
    this.studioEnv = host.lighting.baseEnv;
    this.backdropGroup.name = 'scenedebug-backdrops';
    host.scene.add(this.backdropGroup);
    host.onFraming?.(() => this.placeRoom());
    host.settings?.on('roomlight', () => this.lightRoom());
    host.onRender?.(() => this.roomView?.render(host.renderer, host.scene, host.camera, host.eyePoint?.() ?? this.centre()));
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

  async apply(p: Preset) {
    p = clone(p);
    this.name = p.name;
    this.solo = null;
    const ids = new Set(p.lights.map((l) => l.id));
    for (const [id, e] of [...this.lights]) {
      if (ids.has(id)) continue;
      if (e.builtin) this.setLight({ ...e.spec, enabled: false, castShadow: false });
      else this.removeLight(id);
    }
    if (p.lights.some((l) => l.type === 'rect')) await initRectLights();
    for (const l of p.lights) this.setLight(l);
    this.backdrops = p.scene.backdrops;
    this.syncBackdrops();
    this.setTone(p.tone);
    await Promise.all([this.setEnv(p.env, p.scene.background), this.setRoom(p.scene.room ?? null)]);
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
        const pmrem = new THREE.PMREMGenerator(this.host.renderer);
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

  private loadPlate(id: string) {
    let p = this.plates.get(id);
    if (!p) {
      p = new THREE.TextureLoader().loadAsync(asset(roomUrl(id))).then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      });
      this.plates.set(id, p);
      p.catch(() => this.plates.delete(id));
    }
    return p;
  }

  private loadProp(url: string) {
    let p = this.props.get(url);
    if (!p) {
      p = new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .loadAsync(asset(url))
        .then(({ scene }) => {
          scene.traverse((o) => {
            if (!(o instanceof THREE.Mesh)) return;
            const m = o.material as THREE.MeshStandardMaterial;
            // the contact shadow is flat black paint on the floor: no lighting
            if (m.name === 'shadow') {
              o.material = new THREE.MeshBasicMaterial({ name: 'shadow', color: 0x000000, map: m.map, transparent: true, depthWrite: false });
              m.dispose();
            } else m.userData.colour = m.color.clone();
          });
          return scene;
        });
      this.props.set(url, p);
      p.catch(() => this.props.delete(url));
    }
    return p;
  }

  /** puts the room behind him (null = none); what was there stays until its files have loaded */
  async setRoom(id: string | null) {
    const seq = ++this.roomSeq;
    const room = id ? ROOMS[id] : null;
    if (id && !room) throw new Error(`unknown room ${id}`);
    const model = room?.model ? await loadModel(id!) : null;
    const plate = room && !room.model ? (room as Room) : null;
    const [map, prop] = await Promise.all([
      plate ? this.loadPlate(id!) : null,
      // the room shows without it if it can't be had
      plate?.prop ? this.loadProp(plate.prop.url).catch((e) => (console.warn(`room ${id}: no model`, e), null)) : null,
    ]);
    if (seq !== this.roomSeq) return;
    this.roomView?.dispose(this.host.scene);
    this.roomView = null;
    if (this.roomMesh) {
      this.roomMesh.removeFromParent();
      this.roomMesh.geometry.dispose();
      this.roomMesh.material.dispose();
      this.roomMesh = null;
    }
    this.room = id;
    if (model) {
      this.roomView = new RoomView(model, room!.blur);
      this.lightRoom();
    }
    if (id && map) {
      const g = roomGeometry(room as Room);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(g.uvs, 2));
      geometry.setIndex(g.index);
      // the picture is already tone mapped
      this.roomMesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, toneMapped: false, side: THREE.DoubleSide }));
      this.roomMesh.name = `room:${id}`;
      this.roomMesh.frustumCulled = false;
      if (prop) {
        const at = propPlacement(ROOMS[id] as Room);
        prop.position.set(...at.position);
        prop.rotation.y = at.rotation;
        this.roomMesh.add(prop);
      }
      this.host.scene.add(this.roomMesh);
      this.placeRoom();
      this.lightRoom();
    }
    this.host.setRoomShown?.(!!id);
  }

  /** the capture point is the camera at rest, so from there the room looks as the HDRI does */
  private placeRoom() {
    this.roomMesh?.position.copy(this.host.restCamera?.() ?? this.host.camera.position);
  }

  private lightRoom() {
    const light = this.host.settings?.num('roomlight') ?? 1;
    this.roomMesh?.material.color.setScalar(light);
    this.roomView?.material.color.setScalar(light);
    this.roomMesh?.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (m?.userData.colour) m.color.copy(m.userData.colour as THREE.Color).multiplyScalar(light);
    });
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
