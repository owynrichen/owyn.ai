// @vitest-environment jsdom
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraEnvControl } from '../camera';
import { ExpressionDirector, EXPRESSIONS_LIBRARY } from '../expressions';
import { expressionTuning } from '../expressiontune';
import { PULLS_KEY, PullStore, HeadPulls } from '../facepulls';
import { setupLighting } from '../lighting';
import { startSceneDebug } from '../scenedebug';
import { ScenePanel } from '../scenedebug/panel';
import { BUILTIN_PRESETS, serialisePreset, type Preset } from '../scenedebug/preset';
import { SceneRuntime, type SceneDebugHost } from '../scenedebug/runtime';
import { PullsPanel } from '../scenedebug/pulls-panel';
import { Settings } from '../settings/store';
import { fakeContext, fakeRenderer } from './fake-webgl';
import { synthHead } from './synth-head';

vi.mock('three', async (load) => ({ ...(await load<typeof THREE>()), PMREMGenerator: (await import('./fake-webgl')).FakePMREM }));
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', async () => {
  const { BoxGeometry, Group, Mesh } = await import('three');
  return {
    GLTFLoader: class {
      setMeshoptDecoder() {
        return this;
      }
      async loadAsync() {
        const scene = new Group();
        const wall = scene.add(new Mesh(new BoxGeometry()));
        wall.children[0]!.name = 'wall';
        return { scene };
      }
    },
  };
});
vi.mock('three/examples/jsm/loaders/HDRLoader.js', () => ({
  HDRLoader: class {
    async loadAsync(url: string) {
      if (url.includes('lebombo') && (globalThis as { slow?: Promise<void> }).slow) await (globalThis as { slow?: Promise<void> }).slow;
      if (url.includes('hotel')) throw new Error('HDR 404');
      return new THREE.DataTexture(new Uint8Array(4), 1, 1);
    }
  },
}));

let frames: FrameRequestCallback[] = [];
const raf = () => {
  const now = frames;
  frames = [];
  for (const f of now) f(0);
};
const tick = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r));
};

beforeEach(() => {
  frames = [];
  localStorage.clear();
  document.body.replaceChildren();
  expressionTuning().reset();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeContext().ctx as never);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function world(extra: Partial<SceneDebugHost> = {}) {
  const renderer = fakeRenderer();
  const canvas = document.body.appendChild(renderer.domElement);
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 800 / 600, 0.01, 50);
  camera.position.set(0, 0.13, 0.7);
  camera.lookAt(0, 0.12, 0);
  camera.updateMatrixWorld();
  const lighting = setupLighting(renderer, scene, 'v2');
  const box = new THREE.Box3(new THREE.Vector3(-0.08, 0.01, -0.09), new THREE.Vector3(0.08, 0.21, 0.09));
  const host: SceneDebugHost = { renderer, scene, camera, lighting, version: 'v2', headBox: () => box, camEnv: null, ...extra };
  return { host, renderer, scene, camera, canvas, box };
}
const light = (scene: THREE.Scene, name: string) => scene.getObjectByName(name) as THREE.DirectionalLight & THREE.SpotLight & THREE.RectAreaLight & THREE.HemisphereLight;
const camEnvStub = () => {
  const setBase = vi.fn(), rebaseColours = vi.fn(), setStrength = vi.fn();
  return { wanted: false, debugLine: () => 'camenv off', light: { setBase, rebaseColours, setStrength, opts: { strength: 0.75 }, stats: () => ({ on: true }) } };
};

describe('rooms', () => {
  const map = () => new THREE.Texture<HTMLImageElement>();

  it('stands behind him once its picture has loaded, follows the framing and goes with the next preset', async () => {
    const load = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => map());
    const settings = new Settings();
    let framing = () => {};
    const at = new THREE.Vector3(0, 0.1, 1);
    const shown = vi.fn();
    const w = world({ settings, restCamera: () => at, onFraming: (f) => (framing = f), setRoomShown: shown });
    const rt = new SceneRuntime(w.host);
    rt.capture();
    await rt.apply(BUILTIN_PRESETS.hangar!);
    const mesh = () => w.scene.getObjectByName('room:hangar') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    expect(load).toHaveBeenCalledWith('/scenes/rooms/hangar.webp');
    expect(mesh().material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(mesh().position).toEqual(at);
    expect(shown).toHaveBeenLastCalledWith(true);
    expect(rt.snapshot().scene.room).toBe('hangar');
    at.z = 2;
    framing();
    expect(mesh().position.z).toBe(2);
    settings.set('roomlight', 0.5);
    expect(mesh().material.color.r).toBeCloseTo(0.5);
    await rt.apply(BUILTIN_PRESETS.plain!);
    expect(mesh()).toBeUndefined();
    expect(shown).toHaveBeenLastCalledWith(false);
    expect(rt.snapshot().scene.room).toBeUndefined();
    await rt.apply(BUILTIN_PRESETS.hangar!);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps only the last one asked for, and retries a picture that failed', async () => {
    const w = world();
    const rt = new SceneRuntime(w.host);
    rt.capture();
    const load = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('404')).mockImplementation(async () => map());
    await expect(rt.setRoom('hangar')).rejects.toThrow('404');
    await rt.setRoom('hangar');
    expect(load).toHaveBeenCalledTimes(2);
    expect(w.scene.getObjectByName('room:hangar')!.position).toEqual(w.camera.position);
    const first = rt.setRoom('study');
    await rt.setRoom(null);
    await first;
    expect(rt.room).toBeNull();
    await expect(rt.setRoom('attic')).rejects.toThrow('unknown room');
  });

  it('draws a modelled room into a blurred background before each frame, and takes it away again', async () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => map());
    const settings = new Settings();
    let frame = () => {};
    const eye = new THREE.Vector3(0, 0.13, 0.1);
    const w = world({ settings, eyePoint: () => eye, onRender: (f) => (frame = f) });
    w.renderer.setSize(800, 600);
    const rt = new SceneRuntime(w.host);
    rt.capture();
    frame(); // no room yet
    await rt.apply(BUILTIN_PRESETS.musicstudio!);
    const before = w.scene.background;
    w.renderer.renders.length = 0;
    frame();
    frame();
    const [sharp, blur] = w.renderer.renders;
    expect(sharp!.scene.position).toEqual(eye);
    expect([sharp!.target!.width, sharp!.target!.height]).toEqual([400, 300]);
    expect(blur!.target!.texture).toBe(w.scene.background);
    expect((w.scene.background as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace);
    expect(w.renderer.target).toBeNull();
    const mesh = sharp!.scene.getObjectByName('wall') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    expect(mesh.material.map!.flipY).toBe(false);
    settings.set('roomlight', 0.6);
    expect(mesh.material.color.r).toBeCloseTo(0.6);
    await rt.setRoom(null);
    expect(w.scene.background).toBe(before);
    expect(rt.room).toBeNull();
  });

  it("stands the room's plane in it, dimmed with it, and shows the room when the plane can't be had", async () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => map());
    const paint = new THREE.MeshStandardMaterial({ name: 'paint', color: 0xffffff });
    const shadow = new THREE.MeshStandardMaterial({ name: 'shadow' });
    const plane = new THREE.Group().add(new THREE.Mesh(new THREE.PlaneGeometry(), paint), new THREE.Mesh(new THREE.PlaneGeometry(), shadow));
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockRejectedValueOnce(new Error('404')).mockResolvedValue({ scene: plane } as never);
    const settings = new Settings();
    const w = world({ settings });
    const rt = new SceneRuntime(w.host);
    rt.capture();
    await rt.setRoom('hangar');
    expect(w.scene.getObjectByName('room:hangar')!.children).toEqual([]);
    await rt.setRoom(null);
    await rt.setRoom('hangar');
    expect(load).toHaveBeenLastCalledWith('/scenes/rooms/pa32.glb');
    expect(w.scene.getObjectByName('room:hangar')!.children).toEqual([plane]);
    expect(plane.position.y).toBe(-1.6);
    expect((plane.children[1] as THREE.Mesh).material).toBeInstanceOf(THREE.MeshBasicMaterial);
    settings.set('roomlight', 0.5);
    expect(paint.color.r).toBeCloseTo(0.5);
  });

  it('is picked in the editor\'s Scene section', async () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => map());
    const w = world();
    const rt = new SceneRuntime(w.host);
    rt.capture();
    new ScenePanel(rt);
    const select = () => document.querySelector<HTMLSelectElement>('select[title="room behind him"]')!;
    const pick = async (v: string) => {
      select().value = v;
      select().dispatchEvent(new Event('change'));
      await tick();
    };
    await pick('hangar');
    expect(rt.room).toBe('hangar');
    expect(select().value).toBe('hangar');
    await pick('');
    expect(rt.room).toBeNull();
    vi.spyOn(rt, 'setRoom').mockRejectedValue(new Error('no picture'));
    await pick('study');
    expect(document.querySelector('.sd-status')!.textContent).toContain('no picture');
  });
});

describe('?env=', () => {
  it('is applied over the preset when the editor starts', async () => {
    const w = world();
    const api = await startSceneDebug(w.host, Promise.resolve(), new URLSearchParams('scene=dramatic&env=hangar&envbg=0.2'), false);
    expect(api.runtime.env).toMatchObject({ source: 'hdri', hdri: 'hangar' });
    expect(api.runtime.background).toMatchObject({ type: 'env', blur: 0.2 });
    expect(api.runtime.name).toBe('dramatic');
  });

  it('warns and carries on when the HDRI cannot be loaded', async () => {
    const w = world();
    const api = await startSceneDebug(w.host, Promise.resolve(), new URLSearchParams('env=hotel_room'), false);
    expect(console.warn).toHaveBeenCalledWith('environment not applied:', expect.any(Error));
    expect(api.runtime.env.hdri).toBe('music_hall_01'); // the default scene stays
  });
});

describe('scene runtime', () => {
  function runtime(extra: Partial<SceneDebugHost> = {}) {
    const w = world(extra);
    const rt = new SceneRuntime(w.host);
    rt.capture();
    return { ...w, rt };
  }

  it('reads the rig as a preset', () => {
    const { rt } = runtime();
    expect(rt.initial.name).toBe('default');
    expect(rt.initial.lights.map((l) => l.id)).toEqual(['key', 'fill', 'rim', 'rim2']);
    expect(rt.initial.tone).toEqual({ operator: 'neutral', exposure: 1 });
    expect(rt.initial.env).toMatchObject({ source: 'studio', intensity: 0.32 });
    const key = rt.initial.lights[0]!;
    expect(key).toMatchObject({ type: 'directional', color: '#ffe9d6', intensity: 2.7, shadow: { radius: 3 } });
    expect(Math.hypot(...key.position)).toBeCloseTo(2);
  });

  it('reads hemisphere lights, and places everything round an empty head box sensibly', () => {
    const w = world();
    const scene = new THREE.Scene();
    w.host.scene = scene;
    const hemi = new THREE.HemisphereLight(0xffffff, 0x102030, 1);
    hemi.name = 'hemi';
    scene.add(hemi);
    w.host.headBox = () => new THREE.Box3();
    const rt = new SceneRuntime(w.host);
    expect(rt.capture().lights).toMatchObject([{ id: 'hemi', type: 'hemisphere', groundColor: '#102030' }]);
    expect(rt.centre().y).toBeCloseTo(0.11);
    expect(rt.radius()).toBe(0.15);
  });

  it('applies every built-in preset to the live scene and back again', async () => {
    const { rt, scene, renderer } = runtime();
    const changed = vi.fn();
    rt.onChange = changed;
    await rt.apply(BUILTIN_PRESETS.gallery!);
    expect(changed).toHaveBeenCalled();
    expect(light(scene, 'key').visible).toBe(false);
    const spot = light(scene, 'scenedebug:spot');
    expect(spot.isSpotLight && spot.angle).toBeCloseTo(THREE.MathUtils.degToRad(18));
    expect(spot.shadow.mapSize.x).toBe(1024);
    expect((scene.background as THREE.Color).getHexString()).toBe('3a3a3c');
    expect(scene.getObjectByName('backdrop:wall')).toBeTruthy();
    await rt.apply(BUILTIN_PRESETS.window!);
    expect(light(scene, 'scenedebug:window').width).toBe(0.8);
    expect(light(scene, 'scenedebug:spot')).toBeUndefined();
    expect(scene.environmentRotation.y).toBeCloseTo(Math.PI / 2);
    expect(scene.getObjectByName('backdrop:wall')).toBeUndefined();
    await rt.apply(rt.initial);
    expect(rt.snapshot()).toMatchObject({ lights: rt.initial.lights, tone: rt.initial.tone });
    expect(scene.background).toBeNull();
    expect(renderer.toneMappingExposure).toBe(1);
    // built-in lights a preset leaves out are switched off, not removed
    await rt.apply({ ...rt.initial, lights: [] });
    expect(light(scene, 'key').visible).toBe(false);
    expect(rt.lights.has('key')).toBe(true);
    rt.removeLight('key');
    expect(rt.lights.has('key')).toBe(true);
  });

  it('adds, changes type of, solos and removes extra lights', () => {
    const { rt, scene } = runtime();
    const spec = { id: 'x', type: 'point' as const, enabled: true, color: '#ff0000', intensity: 3, position: [1, 0, 0] as [number, number, number], castShadow: true };
    rt.setLight(spec);
    const point = light(scene, 'scenedebug:x') as unknown as THREE.PointLight;
    expect(point.isPointLight).toBe(true);
    expect([point.decay, point.distance]).toEqual([2, 0]);
    expect(point.position.x).toBeCloseTo(1);
    rt.setLight({ ...spec, type: 'hemisphere', groundColor: '#000000' });
    expect(light(scene, 'scenedebug:x').isHemisphereLight).toBe(true);
    rt.setLight({ ...spec, id: 'key', type: 'point' });
    expect(rt.lights.get('key')!.spec.type).toBe('directional');
    expect(rt.newLightId('x')).toBe('x1');
    rt.setSolo('x');
    expect(light(scene, 'key').visible).toBe(false);
    expect(light(scene, 'scenedebug:x').visible).toBe(true);
    expect(scene.environmentIntensity).toBe(0);
    rt.removeLight('x');
    expect(rt.solo).toBeNull();
    expect(light(scene, 'key').visible).toBe(true);
    rt.removeLight('nothing');
    rt.setLight({ ...spec, id: 'd', type: 'directional', shadow: { radius: 1, bias: 0, normalBias: 0, mapSize: 256 } });
    const d = light(scene, 'scenedebug:d');
    expect(d.shadow.camera.right).toBeCloseTo(rt.radius());
    rt.removeLight('d');
    expect(d.target.parent).toBeNull();
  });

  it('lights from an HDRI, ignores one that was overtaken and reports unknown ones', async () => {
    const { rt, scene, host } = runtime();
    let release!: () => void;
    (globalThis as { slow?: Promise<void> }).slow = new Promise<void>((r) => (release = r));
    const first = rt.setEnv({ source: 'hdri', hdri: 'lebombo', rotation: 0, intensity: 1 });
    await rt.setEnv({ source: 'studio', rotation: 0, intensity: 0.5 });
    release();
    await first;
    delete (globalThis as { slow?: Promise<void> }).slow;
    expect(scene.environment).toBe(host.lighting.baseEnv);
    await rt.setEnv({ source: 'hdri', hdri: 'studio_small_09', rotation: 90, intensity: 0.7 }, { type: 'env', blur: 0.5, intensity: 2 });
    expect(scene.environment).not.toBe(host.lighting.baseEnv);
    expect(scene.background).toBeInstanceOf(THREE.Texture);
    expect([scene.backgroundBlurriness, scene.backgroundIntensity]).toEqual([0.5, 2]);
    await rt.setEnv(rt.env, { type: 'gradient', top: '#ffffff', bottom: '#000000' });
    expect((scene.background as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace);
    await rt.setEnv(rt.env, { type: 'color', color: '#010203' });
    expect((scene.background as THREE.Color).getHexString()).toBe('010203');
    await expect(rt.setEnv({ source: 'hdri', hdri: 'nope', rotation: 0, intensity: 1 })).rejects.toThrow('unknown HDRI');
  });

  it('hands the environment to the camera env when there is one', async () => {
    const camEnv = camEnvStub();
    const { rt, host } = runtime({ camEnv: camEnv as unknown as CameraEnvControl });
    await rt.setEnv({ source: 'camera', rotation: 0, intensity: 0.4 });
    expect(camEnv.wanted).toBe(true);
    expect(camEnv.light.setBase).toHaveBeenLastCalledWith(host.lighting.baseEnv, 0.4, 0);
    rt.setLight({ ...rt.lights.get('key')!.spec, color: '#00ff00' });
    expect(camEnv.light.rebaseColours).toHaveBeenCalled();
  });
});

describe('scene debug entry', () => {
  it('shows the default scene without touching the rig or the camera env; plain has no HDRI; v1 keeps its rig', async () => {
    const camEnv = { ...camEnvStub(), wanted: true };
    const w = world({ camEnv: camEnv as unknown as CameraEnvControl });
    w.renderer.toneMappingExposure = 1.3;
    w.host.lighting.key.shadow.mapSize.set(512, 512);
    const api = await startSceneDebug(w.host, Promise.resolve(), new URLSearchParams(), false);
    expect(api.runtime.env.hdri).toBe('music_hall_01');
    expect(api.runtime.initial).toEqual(BUILTIN_PRESETS.default);
    expect(camEnv.wanted).toBe(true);
    expect(camEnv.light.setBase).toHaveBeenLastCalledWith(expect.anything(), 0.4, THREE.MathUtils.degToRad(-130));
    expect(w.scene.backgroundBlurriness).toBe(0.3);
    expect(w.host.lighting.key.shadow.mapSize.x).toBe(512);
    expect(w.renderer.toneMappingExposure).toBe(1.3);

    const plain = await startSceneDebug(world().host, Promise.resolve(), new URLSearchParams('preset=plain'), false);
    expect(plain.runtime.env.source).toBe('studio');
    const v1 = await startSceneDebug(world({ version: 'v1' }).host, Promise.resolve(), new URLSearchParams(), false);
    expect(v1.runtime.env.source).toBe('studio');
    expect(v1.runtime.initial.env.source).toBe('studio');
  });

  it('applies ?scene and ?preset, inline or from /scenes/, without the panel', async () => {
    const run = async (q: Record<string, string>) => {
      const w = world();
      const api = await startSceneDebug(w.host, Promise.reject(new Error('no head')), new URLSearchParams(q), false);
      return { ...w, api };
    };
    expect((await run({ scene: 'dramatic' })).api.runtime.name).toBe('dramatic');
    const json = serialisePreset({ ...BUILTIN_PRESETS.default!, name: 'mine' });
    expect((await run({ preset: json })).api.runtime.name).toBe('mine');
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (u.endsWith('kiosk.json') ? new Response(json) : new Response('', { status: 404 }))));
    expect((await run({ preset: 'kiosk' })).api.runtime.name).toBe('mine');
    const bad = await run({ preset: 'gone' });
    expect(bad.api.runtime.name).toBe('default');
    expect(console.warn).toHaveBeenCalledWith('scene preset not applied:', expect.any(Error));
    expect((await run({})).api.runtime.name).toBe('default');
    expect(document.querySelector('.scenedebug-panel')).toBeNull();
  });

  it('loads and toggles the editor panel on demand', async () => {
    const w = world();
    const api = await startSceneDebug(w.host, Promise.resolve(), new URLSearchParams(), true);
    const panel = document.querySelector<HTMLElement>('.scenedebug-panel')!;
    expect(panel.hidden).toBe(false);
    await api.setPanel(false);
    expect(panel.hidden).toBe(true);
    await api.setPanel(true);
    expect(document.querySelectorAll('.scenedebug-panel')).toHaveLength(1);
    expect((window as unknown as { __owynScene: unknown }).__owynScene).toBe(api);
  });
});

// ---- the panel ----

const panelEl = () => document.querySelector<HTMLElement>('.scenedebug-panel')!;
const section = (title: string) => [...panelEl().querySelectorAll('details')].find((d) => d.querySelector('summary')!.textContent === title)!;
const button = (text: string, within: ParentNode = panelEl()) => [...within.querySelectorAll('button')].find((b) => b.textContent === text)!;
const field = <T extends HTMLElement = HTMLInputElement>(text: string, within: ParentNode = panelEl()) => [...within.querySelectorAll('label')].find((l) => l.firstElementChild?.textContent === text)!.querySelector<T & HTMLElement>('input, select')!;
const set = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string, type = el.tagName === 'SELECT' ? 'change' : 'input') => {
  el.value = value;
  el.dispatchEvent(new Event(type));
};
const check = (el: HTMLInputElement, on: boolean) => {
  el.checked = on;
  el.dispatchEvent(new Event('change'));
};
const status = () => panelEl().querySelector('.sd-status')!;

describe('scene editor panel', () => {
  async function open(extra: Partial<SceneDebugHost> = {}) {
    const w = world(extra);
    const rt = new SceneRuntime(w.host);
    rt.capture();
    const panel = new ScenePanel(rt);
    const gizmos = w.scene.getObjectByName('scenedebug-gizmos')!;
    return { ...w, rt, panel, gizmos };
  }
  const select = (id: string) => panelEl().querySelector<HTMLElement>(`[data-light="${id}"] span`)!.click();

  it('lists the lights and puts a gizmo for each around the head', async () => {
    const { rt, gizmos } = await open();
    expect([...panelEl().querySelectorAll<HTMLElement>('[data-light]')].map((e) => e.dataset.light)).toEqual(['key', 'fill', 'rim', 'rim2', 'env']);
    expect(gizmos.children).toHaveLength(4);
    for (const g of gizmos.children) expect(g.position.distanceTo(rt.centre())).toBeCloseTo(0.17);
    expect(gizmos.children[0]!.scale.x).toBeCloseTo(1.6);
    expect(section('Light: key')).toBeTruthy();
  });

  it('edits a directional light and its shadow from the sliders', async () => {
    const { rt, scene } = await open();
    const sec = () => section('Light: key');
    set(field('colour', sec()), '#00ff00');
    expect(light(scene, 'key').color.getHexString()).toBe('00ff00');
    set(field('K', sec()), '3000');
    expect(rt.lights.get('key')!.spec).toMatchObject({ kelvin: 3000, color: expect.stringMatching(/^#ff/) });
    set(field('intensity', sec()), '5');
    expect(light(scene, 'key').intensity).toBe(5);
    set(field('distance (m)', sec()), '3');
    expect(Math.hypot(...rt.lights.get('key')!.spec.position)).toBeCloseTo(3);
    button('aim at head', sec()).click();
    expect(rt.lights.get('key')!.spec.target).toEqual([0, 0, 0]);
    button('mode: move (R)', sec()).click();
    button('mode: rotate (T)', sec()).click();
    check(field('shadow', sec()), false);
    expect(light(scene, 'key').castShadow).toBe(false);
    set(field('map', sec()) as unknown as HTMLSelectElement, '2048');
    expect(light(scene, 'key').shadow.mapSize.x).toBe(2048);
    set(field('softness', sec()), '9');
    set(field('bias', sec()), '0.001');
    set(field('normal bias', sec()), '0.01');
    expect(light(scene, 'key').shadow).toMatchObject({ radius: 9, bias: 0.001, normalBias: 0.01 });
    expect(sec().textContent).toContain('shadows are off at this quality tier');
  });

  it('adds each kind of light with its own controls, toggles, solos and removes it', async () => {
    const { rt, scene, gizmos } = await open();
    for (const type of ['directional', 'point', 'spot', 'rect']) {
      button(`+ ${type}`).click();
      expect(rt.lights.get(`${type}1`)!.spec.type).toBe(type);
      expect(section(`Light: ${type}1`)).toBeTruthy();
    }
    expect(gizmos.children).toHaveLength(8);
    set(field('width', section('Light: rect1')), '2');
    set(field('height', section('Light: rect1')), '1');
    expect([light(scene, 'scenedebug:rect1').width, light(scene, 'scenedebug:rect1').height]).toEqual([2, 1]);
    select('spot1');
    set(field('cone °', section('Light: spot1')), '40');
    set(field('penumbra', section('Light: spot1')), '0.2');
    set(field('range (0 = ∞)', section('Light: spot1')), '4');
    set(field('decay', section('Light: spot1')), '1');
    const spot = light(scene, 'scenedebug:spot1');
    expect([spot.angle, spot.penumbra, spot.distance, spot.decay]).toEqual([expect.closeTo(0.698, 2), 0.2, 4, 1]);
    check(panelEl().querySelector<HTMLInputElement>('[data-light="spot1"] input')!, false);
    expect(spot.visible).toBe(false);
    expect((gizmos.children.find((g) => g.userData.id === 'spot1') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.opacity).toBe(0.35);
    button('solo', panelEl().querySelector('[data-light="rect1"]')!).click();
    expect(rt.solo).toBe('rect1');
    button('solo', panelEl().querySelector('[data-light="rect1"]')!).click();
    expect(rt.solo).toBeNull();
    button('remove light').click();
    expect(rt.lights.has('spot1')).toBe(false);
    expect(gizmos.children).toHaveLength(7);
    // a hemisphere light has a ground colour and no gizmo
    rt.setLight({ id: 'h', type: 'hemisphere', enabled: true, color: '#ffffff', intensity: 1, position: [0, 2, 0] });
    select('key');
    select('h');
    set(field('ground', section('Light: h')), '#112233');
    expect(light(scene, 'scenedebug:h').groundColor.getHexString()).toBe('112233');
    expect(gizmos.children.some((g) => g.userData.id === 'h')).toBe(false);
  });

  it('picks a gizmo by clicking it, moves and re-aims its light, and keeps the orbit off meanwhile', async () => {
    const { rt, canvas, camera, gizmos, panel, scene } = await open();
    scene.updateMatrixWorld(true);
    const fill = gizmos.children.find((g) => g.userData.id === 'fill')!;
    const p = fill.getWorldPosition(new THREE.Vector3()).project(camera);
    const down = () => canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: ((p.x + 1) / 2) * 800, clientY: ((1 - p.y) / 2) * 600, bubbles: true }));
    down();
    expect(canvas.dataset.noOrbit).toBe('1');
    expect(section('Light: fill')).toBeTruthy();
    window.dispatchEvent(new MouseEvent('pointerup'));
    expect(canvas.dataset.noOrbit).toBeUndefined();
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, clientY: 0, bubbles: true }));
    expect(canvas.dataset.noOrbit).toBeUndefined();

    const tc = (panel as unknown as { tc: import('three/examples/jsm/controls/TransformControls.js').TransformControls }).tc;
    const g = () => gizmos.children.find((x) => x.userData.id === 'fill')!;
    const before = rt.lights.get('fill')!.spec;
    tc.dispatchEvent({ type: 'dragging-changed', value: true } as never);
    g().position.copy(rt.centre()).add(new THREE.Vector3(0, 0.17, 0));
    tc.dispatchEvent({ type: 'objectChange' } as never);
    const moved = rt.lights.get('fill')!.spec;
    expect(moved.position[1]).toBeCloseTo(Math.hypot(...before.position));
    expect(moved.position[0]).toBeCloseTo(0);
    tc.dispatchEvent({ type: 'dragging-changed', value: false } as never);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }));
    expect(tc.mode).toBe('rotate');
    g().quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5);
    tc.dispatchEvent({ type: 'objectChange' } as never);
    expect(rt.lights.get('fill')!.spec.target).not.toEqual(moved.target);
    expect(rt.lights.get('fill')!.spec.position).toEqual(moved.position);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T' }));
    expect(tc.mode).toBe('translate');
    // keys typed into fields are left alone
    panelEl().querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
    expect(tc.mode).toBe('translate');
    g().position.copy(rt.centre());
    tc.dispatchEvent({ type: 'objectChange' } as never);
    panel.setVisible(false);
    expect(gizmos.visible).toBe(false);
    canvas.dataset.noOrbit = '';
    down();
    expect(canvas.dataset.noOrbit).toBe('');
  });

  it('loads, resets, exports and imports presets', async () => {
    const { rt } = await open();
    const sec = () => section('Presets');
    set(sec().querySelector('select')!, 'dramatic');
    button('Load', sec()).click();
    await tick();
    expect(rt.name).toBe('dramatic');
    expect(status().textContent).toBe('applied dramatic');
    button('Reset to default', sec()).click();
    await tick();
    expect(rt.name).toBe('default');

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    button('Copy JSON', sec()).click();
    await tick();
    const area = () => sec().querySelector('textarea')!;
    expect(JSON.parse(area().value).lights).toHaveLength(4);
    expect(status().textContent).toBe('copied to the clipboard');
    writeText.mockRejectedValueOnce(new Error('no'));
    button('Copy JSON', sec()).click();
    await tick();
    expect(status().textContent).toContain('clipboard blocked');
    button('Copy URL', sec()).click();
    await tick();
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('preset='));
    writeText.mockRejectedValueOnce(new Error('no'));
    button('Copy URL', sec()).click();
    await tick();
    expect(area().value).toContain('preset=');

    area().value = serialisePreset({ ...BUILTIN_PRESETS.window!, name: 'pasted' });
    button('Import', sec()).click();
    await tick();
    expect(rt.name).toBe('pasted');
    area().value = '{}';
    button('Import', sec()).click();
    await tick();
    expect(status().textContent).toMatch(/^invalid preset: format/);
    expect(status().classList.contains('err')).toBe(true);
    const apply = vi.spyOn(rt, 'apply').mockRejectedValueOnce(new Error('broken'));
    area().value = serialisePreset(BUILTIN_PRESETS.default!);
    button('Import', sec()).click();
    await tick();
    expect(status().textContent).toBe('Error: broken');
    apply.mockRestore();

    const file = sec().querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(file, 'files', { value: [{ name: 'scene.json', text: async () => serialisePreset(BUILTIN_PRESETS.gallery!) }], configurable: true });
    file.dispatchEvent(new Event('change'));
    await tick();
    expect(rt.name).toBe('gallery');
    set(field('name', sec()), 'named');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('named.json');
    });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => {};
    button('Download', sec()).click();
    expect(click).toHaveBeenCalled();
  });

  it('edits the environment, tone, background and backdrops', async () => {
    const { rt, scene, renderer, host } = await open();
    const env = () => section('Environment');
    set(env().querySelector('select')!, 'hdri:kloofendal_overcast');
    await tick();
    expect(rt.env).toMatchObject({ source: 'hdri', hdri: 'kloofendal_overcast' });
    set(env().querySelector('select')!, 'hdri:hotel_room');
    await tick();
    expect(status().textContent).toContain('HDR 404');
    set(env().querySelector('select')!, 'studio');
    await tick();
    expect(scene.environment).toBe(host.lighting.baseEnv);
    set(field('rotation °', env()), '45');
    set(field('intensity', env()), '1.5');
    await tick();
    expect(scene.environmentIntensity).toBe(1.5);
    set(field('tone mapping', env()) as unknown as HTMLSelectElement, 'agx');
    expect(renderer.toneMapping).toBe(THREE.AgXToneMapping);
    set(field('exposure', env()), '2');
    expect(renderer.toneMappingExposure).toBe(2);
    select('env');
    expect(panelEl().textContent).toContain('n/a (v1 shading)');

    const bg = () => field('background', section('Scene')) as unknown as HTMLSelectElement;
    for (const type of ['color', 'gradient', 'env', 'css']) {
      set(bg(), type);
      await tick();
      expect(rt.background.type).toBe(type);
      if (type === 'color') set(field('colour', section('Scene')), '#ff0000');
      if (type === 'gradient') {
        set(field('top', section('Scene')), '#ff0000');
        await tick();
        set(field('bottom', section('Scene')), '#00ff00');
      }
      if (type === 'env') {
        set(field('blur', section('Scene')), '0.8');
        await tick();
        set(field('intensity', section('Scene')), '2');
      }
    }

    button('+ backdrop plane', section('Scene')).click();
    button('+ backdrop plane', section('Scene')).click();
    expect(rt.backdrops.map((b) => b.id)).toEqual(['wall1', 'wall2']);
    const wall = () => scene.getObjectByName('backdrop:wall1') as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
    set(section('Scene').querySelector<HTMLInputElement>('.sd-row input[type=color]')!, '#123456');
    expect(wall().material.color.getHexString()).toBe('123456');
    set(field('behind (m)', section('Scene')), '2');
    expect(wall().position.z - rt.centre().z).toBeCloseTo(-2);
    set(field('size (m)', section('Scene')), '8');
    expect(wall().geometry.parameters).toMatchObject({ width: 8, height: 6 });
    button('remove', section('Scene')).click();
    expect(rt.backdrops.map((b) => b.id)).toEqual(['wall2']);
  });

  it('offers the camera env when there is one', async () => {
    const camEnv = camEnvStub();
    const { rt } = await open({ camEnv: camEnv as unknown as CameraEnvControl });
    expect(panelEl().querySelector('[data-light="env"]')!.textContent).toContain('camera env live');
    set(section('Environment').querySelector('select')!, 'camera');
    await tick();
    expect(rt.env.source).toBe('camera');
    select('env');
    set(field('strength', section('Camera env')), '0.3');
    expect(camEnv.light.setStrength).toHaveBeenCalledWith(0.3);
  });

  it('has the hair sliders and the expression mixer when the app gives it settings and expressions', async () => {
    const settings = new Settings({ storage: localStorage });
    const director = new ExpressionDirector();
    await open({ settings, expressions: director });
    const hair = () => section('Hair and beard');
    const slider = hair().querySelector<HTMLInputElement>('input[type=range]')!;
    const def = settings.num('hairLength');
    set(slider, slider.max);
    expect(hair().querySelector('output')!.textContent).toBe(String(+slider.max));
    button('reset hair and beard', hair()).click();
    expect(settings.num('hairLength')).toBe(def);
    expect(section('Expressions')).toBeTruthy();
  });
});

describe('expressions panel', () => {
  async function open(settings?: Settings) {
    const director = new ExpressionDirector();
    const { expressionSection } = await import('../scenedebug/expressions-panel');
    const say = vi.fn();
    const el = expressionSection(director, settings, say);
    document.body.append(el);
    const first = EXPRESSIONS_LIBRARY[0]!;
    const card = () => el.querySelector<HTMLElement>(`[data-expression="${first.id}"]`)!;
    return { el, director, say, first, card };
  }
  const box = (el: HTMLElement, text: string) => [...el.querySelectorAll('label')].find((l) => l.textContent!.trim() === text)!.querySelector('input')!;

  it('plays, mixes and tunes expressions and keeps the choices', async () => {
    const settings = new Settings({ storage: localStorage });
    const { el, director, first, card } = await open(settings);
    const fire = vi.spyOn(director, 'fire');
    button('play', card()).click();
    expect(fire).toHaveBeenCalledWith(first.id);
    set(field('mix', card()), '0.5');
    expect(director.player.held[first.id]).toBe(0.5);
    set(field('mix', card()), '0');
    expect(director.player.held[first.id]).toBeUndefined();
    set(field('level', card()), '0.4');
    expect(first.level).toBe(0.4);
    const key = Object.keys(first.weights)[0]!;
    set(field(key, card()), '0.9');
    expect(first.weights[key]).toBe(0.9);
    button('reset this expression', card()).click();
    expect(first.weights[key]).not.toBe(0.9);
    check(box(el, 'hold at peak'), true);
    check(box(el, 'loop'), true);
    check(box(el, 'automatic expressions'), false);
    expect([director.player.freeze, director.player.loop, settings.bool('expressions')]).toEqual([true, true, false]);
    set(field('overall', el), '0.5');
    director.player.held[first.id] = 1;
    button('stop all', el).click();
    expect(director.player.strength).toBe(1);
    expect(director.player.held).toEqual({});
    const keys = card().querySelector('details')!;
    keys.open = true;
    keys.dispatchEvent(new Event('toggle'));
    button('reset tuned values', el).click();
    expect(card().querySelector('details')!.open).toBe(true);
    keys.open = false;
    el.open = false;
    el.dispatchEvent(new Event('toggle'));
    expect((await open()).el.open).toBe(false);
  });

  it('copies and imports tuned values', async () => {
    const { el, say, first, card } = await open();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    set(field('level', card()), '0.3');
    button('Copy tuned values', el).click();
    await tick();
    const area = el.querySelector('textarea')!;
    const saved = area.value;
    expect(saved).toContain(first.id);
    expect(say).toHaveBeenLastCalledWith('tuned values copied');
    writeText.mockRejectedValueOnce(new Error('no'));
    button('Copy tuned values', el).click();
    await tick();
    expect(say).toHaveBeenLastCalledWith('clipboard blocked: the JSON is in the box');
    button('reset tuned values', el).click();
    area.value = saved;
    button('Import values', el).click();
    expect(first.level).toBe(0.3);
    el.querySelector('textarea')!.value = 'junk';
    button('Import values', el).click();
    expect(say).toHaveBeenLastCalledWith(expect.stringMatching(/^not imported/), true);
  });
});

describe('face pulls section', () => {
  function head() {
    const root = synthHead({ hair: false, beard: false });
    const store = new PullStore(localStorage);
    let onHead = () => {};
    let pulls: HeadPulls | null = HeadPulls.of(root);
    const facePulls = {
      store,
      name: () => 'synth',
      current: () => pulls,
      refresh: vi.fn(() => pulls?.set(store.get('synth'), true)),
      onHead: (fn: () => void) => void (onHead = fn),
    };
    const setPose = vi.fn();
    return { root, store, facePulls, setPose, swap: (p: HeadPulls | null) => ((pulls = p), onHead()), mesh: root.getObjectByName('head') as THREE.Mesh };
  }

  async function open() {
    const h = head();
    const w = world({ facePulls: h.facePulls, setPose: h.setPose });
    w.scene.add(h.root);
    w.scene.updateMatrixWorld(true);
    const say = vi.fn(), onOpen = vi.fn();
    const panel = new PullsPanel(w.host, say, onOpen);
    document.body.append(panel.section);
    const el = panel.section;
    const toggle = (on: boolean) => {
      el.open = on;
      el.dispatchEvent(new Event('toggle'));
    };
    const select = () => [...el.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value.startsWith('mouth')))!;
    const control = (f: string) => el.querySelector<HTMLInputElement>(`[data-pull="${f}"] input`)!;
    const root = () => h.mesh.getObjectByName('face-pulls')!;
    return { ...h, ...w, mesh: h.mesh, say, onOpen, panel, el, toggle, select, control, pullRoot: root };
  }

  it('draws a handle per key once opened and removes them when closed', async () => {
    const p = await open();
    expect(p.panel.open).toBe(false);
    p.toggle(true);
    p.toggle(true);
    expect(p.onOpen).toHaveBeenCalledTimes(1);
    expect(p.panel.open).toBe(true);
    const keys = [...p.select().options].map((o) => o.value);
    expect(keys).toEqual(expect.arrayContaining(['mouthSmileLeft', 'jawOpen']));
    expect(p.pullRoot().children).toHaveLength(keys.length);
    expect(p.el.textContent).toContain('pulls from');
    raf();
    p.toggle(false);
    expect(p.pullRoot()).toBeUndefined();
    raf();
    expect(frames).toHaveLength(0);
  });

  it('changes pulls with the sliders, both sides at once, and resets them', async () => {
    const p = await open();
    p.toggle(true);
    set(p.control('strength'), '0.5');
    expect(p.store.get('synth')).toMatchObject({ mouthSmileLeft: { strength: 0.5 }, mouthSmileRight: { strength: 0.5 } });
    set(p.control('up'), '3');
    set(p.control('out'), '-2');
    set(p.control('turn'), '10');
    set(p.control('reach'), '1.2');
    expect(p.control('up').parentElement!.querySelector('output')!.textContent).toBe('+3.0 mm');
    raf();
    expect(p.facePulls.refresh).toHaveBeenCalled();
    const both = [...p.el.querySelectorAll('input[type=checkbox]')][0] as HTMLInputElement;
    check(both, false);
    set(p.control('strength'), '1.5');
    expect(p.store.get('synth').mouthSmileRight!.strength).toBe(0.5);
    button('reset this pull', p.el).click();
    expect(p.store.get('synth').mouthSmileLeft).toBeUndefined();
    button('reset all pulls', p.el).click();
    expect(p.store.get('synth')).toEqual({});
    expect(p.say).toHaveBeenLastCalledWith('synth is as it came');
    set(p.select(), 'jawOpen');
    expect(p.select().value).toBe('jawOpen');
  });

  it('holds the selected key, shows the heat map and filters the handles', async () => {
    const p = await open();
    p.toggle(true);
    const range = [...p.el.querySelectorAll('label')].find((l) => l.textContent!.startsWith('hold it at'))!.querySelector('input')!;
    set(range, '0.8');
    expect(p.setPose).toHaveBeenLastCalledWith({ mouthSmileLeft: 0.8, mouthSmileRight: 0.8 });
    set(p.select(), 'jawOpen');
    expect(p.setPose).toHaveBeenLastCalledWith({ jawOpen: 0.8 });
    const show = field('show', p.el) as unknown as HTMLSelectElement;
    const visible = () => p.pullRoot().children.filter((c) => c.visible).length;
    set(show, 'selected');
    raf();
    expect(visible()).toBe(1);
    set(show, 'moving');
    p.mesh.morphTargetInfluences![p.mesh.morphTargetDictionary!.mouthSmileLeft!] = 0.5;
    raf();
    expect(visible()).toBe(2);
    const heat = field('heat', p.el) as unknown as HTMLSelectElement;
    set(heat, 'key');
    const map = () => p.mesh.getObjectByName('pull-heat') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    const hottest = () => Math.max(...(map().geometry.getAttribute('pullHeat').array as Float32Array));
    expect(hottest()).toBeGreaterThan(0.5);
    const shader = { vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' };
    map().material.onBeforeCompile(shader as never, null!);
    expect(shader.fragmentShader).toContain('vHeat');
    expect(map().material.customProgramCacheKey()).toBe('owyn-pull-heat');
    set(p.select(), 'mouthSmileLeft');
    set(heat, 'live');
    p.mesh.morphTargetInfluences!.fill(0);
    raf();
    expect(hottest()).toBe(0);
    set(heat, 'off');
    expect(map()).toBeUndefined();
    p.toggle(false);
    expect(p.setPose).toHaveBeenLastCalledWith(null);
  });

  it('drags a ball to move the pull and a tip to turn it, ahead of the orbit', async () => {
    const p = await open();
    p.toggle(true);
    raf();
    p.scene.updateMatrixWorld(true);
    const bone = (key: string) => {
      const i = [...p.select().options].findIndex((o) => o.value === key);
      return p.pullRoot().children[i] as THREE.Group;
    };
    const at = (o: THREE.Object3D) => {
      const v = o.getWorldPosition(new THREE.Vector3()).project(p.camera);
      return { clientX: ((v.x + 1) / 2) * 800, clientY: ((1 - v.y) / 2) * 600 };
    };
    const ev = (type: string, q: { clientX: number; clientY: number }) => p.canvas.dispatchEvent(new MouseEvent(type, { ...q, bubbles: true, cancelable: true }));
    const orbit = vi.fn();
    p.canvas.addEventListener('pointerdown', orbit);
    ev('pointerdown', { clientX: 5, clientY: 5 });
    expect(orbit).toHaveBeenCalledTimes(1);
    ev('pointermove', { clientX: 5, clientY: 5 });
    ev('pointerup', { clientX: 5, clientY: 5 });

    const ball = bone('mouthSmileLeft').children[3]!;
    const start = at(ball);
    ev('pointerdown', start);
    expect(orbit).toHaveBeenCalledTimes(1);
    ev('pointermove', { clientX: start.clientX, clientY: start.clientY - 20 });
    expect(p.store.get('synth').mouthSmileLeft!.up).toBeGreaterThan(0.5);
    ev('pointerup', start);
    raf();
    p.scene.updateMatrixWorld(true);
    p.store.replace('synth', {});
    p.facePulls.refresh();

    const tip = bone('mouthSmileLeft').children[2]!;
    const t = at(tip);
    ev('pointerdown', t);
    ev('pointermove', { clientX: t.clientX + 25, clientY: t.clientY - 25 });
    const changed = p.store.get('synth').mouthSmileLeft!;
    expect(Math.abs(changed.turn!) + Math.abs(changed.strength! - 1)).toBeGreaterThan(0.01);
    ev('pointerup', t);
    p.toggle(false);
    ev('pointerdown', t);
    expect(orbit).toHaveBeenCalledTimes(2);
  });

  it('copies and imports the pulls', async () => {
    const p = await open();
    p.toggle(true);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    set(p.control('strength'), '0.5');
    button('Copy face pulls', p.el).click();
    await tick();
    const area = () => p.el.querySelector<HTMLTextAreaElement>('textarea[placeholder^="paste face pulls"]')!;
    const saved = area().value;
    expect(p.say).toHaveBeenLastCalledWith('face pulls copied');
    writeText.mockRejectedValueOnce(new Error('no'));
    button('Copy face pulls', p.el).click();
    await tick();
    expect(p.say).toHaveBeenLastCalledWith('clipboard blocked: the JSON is in the box');
    p.store.replace('synth', {});
    area().value = saved;
    button('Import pulls', p.el).click();
    expect(p.store.get('synth').mouthSmileLeft!.strength).toBe(0.5);
    expect(p.say).toHaveBeenLastCalledWith('face pulls imported');
    area().value = saved.replace('"synth"', '"other-head"');
    button('Import pulls', p.el).click();
    expect(p.say).toHaveBeenLastCalledWith('face pulls imported (they were made on other-head)');
    area().value = 'junk';
    button('Import pulls', p.el).click();
    expect(p.say).toHaveBeenLastCalledWith(expect.stringMatching(/^not imported/), true);
    expect(new PullStore(localStorage).get('synth')).toEqual(p.store.get('synth')); // saved on this device
  });

  it('switches, saves, renames, deletes and moves presets', async () => {
    const p = await open();
    p.toggle(true);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const name = () => p.el.querySelector<HTMLInputElement>('input[type=text]')!;
    const area = () => p.el.querySelector<HTMLTextAreaElement>('textarea[placeholder^="paste presets"]')!;
    const preset = (id: string) => p.el.querySelector<HTMLButtonElement>(`[data-preset="${id}"]`)!;
    expect(preset('plain').getAttribute('aria-pressed')).toBe('true');
    set(p.control('strength'), '0.5');
    raf();
    expect(p.el.textContent).toContain('pulls from');
    expect(preset('plain').getAttribute('aria-pressed')).toBe('false');
    button('save current as', p.el).click();
    expect(p.say).toHaveBeenLastCalledWith(expect.stringMatching(/needs a name/), true);
    name().value = 'mine';
    button('save current as', p.el).click();
    expect(preset('user:mine').getAttribute('aria-pressed')).toBe('true');
    preset('plain').click();
    expect(p.store.get('synth')).toEqual({});
    preset('user:mine').click();
    expect(p.store.get('synth').mouthSmileLeft!.strength).toBe(0.5);
    // changes saved nowhere are kept when another preset is chosen
    set(p.control('strength'), '1.5');
    preset('plain').click();
    expect(preset('user:unsaved changes')).toBeTruthy();
    preset('user:mine').click();
    name().value = 'other';
    button('rename', p.el).click();
    expect(preset('user:other')).toBeTruthy();
    button('Export presets', p.el).click();
    await tick();
    expect(p.say).toHaveBeenLastCalledWith('presets copied');
    const saved = area().value;
    writeText.mockRejectedValueOnce(new Error('no'));
    button('Export presets', p.el).click();
    await tick();
    expect(p.say).toHaveBeenLastCalledWith('clipboard blocked: the JSON is in the box');
    button('delete', p.el).click();
    expect(preset('user:other')).toBeNull();
    preset('plain').click();
    button('delete', p.el).click();
    expect(p.say).toHaveBeenLastCalledWith('choose a saved preset first', true);
    area().value = saved;
    button('Import presets', p.el).click();
    expect(preset('user:other')).toBeTruthy();
    area().value = 'junk';
    button('Import presets', p.el).click();
    expect(p.say).toHaveBeenLastCalledWith(expect.any(String), true);
  });

  it('rebuilds for a new head, says so when there is none, and hides with the editor', async () => {
    const p = await open();
    p.toggle(true);
    p.swap(null);
    expect(p.el.textContent).toContain('no head with shape keys');
    raf();
    const next = synthHead({ hair: false, beard: false });
    p.scene.add(next);
    p.swap(HeadPulls.of(next));
    expect(next.getObjectByName('face-pulls')).toBeTruthy();
    p.panel.setVisible(false);
    expect(p.panel.open).toBe(false);
    p.panel.setVisible(true);
    expect(p.panel.open).toBe(true);
  });

  it('sits in the editor and takes the light gizmos out of the way while open', async () => {
    const h = head();
    const w = world({ facePulls: h.facePulls, setPose: h.setPose });
    w.scene.add(h.root);
    const rt = new SceneRuntime(w.host);
    rt.capture();
    new ScenePanel(rt);
    const s = section('Face pulls');
    s.open = true;
    s.dispatchEvent(new Event('toggle'));
    expect(w.scene.getObjectByName('scenedebug-gizmos')!.visible).toBe(false);
  });
});
