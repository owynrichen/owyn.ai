// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAvatar, type Avatar, type Picture, type AvatarOptions } from '../avatar';
import { CLOTH } from '../cloth';
import { setHairLook, setWind, WIND_PRESETS } from '../hair';
import { HAIR_LOOK } from '../hairlook';
import { POSE_DEFS, type PoseDef } from '../pose';
import { PULLS_KEY, PULLS_VERSION } from '../facepulls';
import { FakePMREM, FakeRenderer } from './fake-webgl';
import { makeBody, makeHead } from './synth-body';
import { synthHead } from './synth-head';

const gltf = vi.hoisted(() => ({ make: null as unknown as (data: ArrayBuffer) => Promise<unknown> }));
vi.mock('three', async (load) => {
  const actual = await load<typeof THREE>();
  const fake = await import('./fake-webgl');
  return { ...actual, WebGLRenderer: fake.FakeRenderer, PMREMGenerator: fake.FakePMREM };
});
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    setMeshoptDecoder() {
      return this;
    }
    async parseAsync(data: ArrayBuffer) {
      return { scene: await gltf.make(data) };
    }
  },
}));

let now = 0;
let container: HTMLElement;
let renderer: FakeRenderer;
let served: string[] = [];
let resize: () => void = () => {};
let coarse = false;

beforeEach(() => {
  now = 1000;
  served = [];
  coarse = false;
  localStorage.clear();
  gltf.make = async () => synthHead({ beard: false }); // strands are grown in strands.test.ts
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(Math, 'random').mockReturnValue(0.2);
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture());
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('coarse') && coarse }));
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) {
      resize = fn;
    }
    observe() {}
  });
  vi.stubGlobal('fetch', async (url: string) => {
    served.push(url);
    if (url.includes('missing')) return new Response('nope', { status: 404 });
    if (url.includes('spa')) return new Response('<html>', { headers: { 'content-type': 'text/html' } });
    return new Response(new ArrayBuffer(url.includes('body') ? 16 : 8));
  });
  container = document.body.appendChild(document.createElement('div'));
  Object.defineProperty(container, 'clientWidth', { value: 800, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** the parts of src/tsl/renderer.ts's Gpu the avatar uses, around the fake renderer */
function fakeGpu() {
  const r = new FakeRenderer();
  return { renderer: r, makePmrem: () => new FakePMREM(), cameraEnv: {}, initRectLights: async () => {}, finished: vi.fn(async () => {}), onFailure() {}, fail() {} } as unknown as NonNullable<AvatarOptions['gpu']>;
}

async function make(opts: AvatarOptions = {}) {
  const a = createAvatar(container, { tier: 'low', ...opts });
  renderer = FakeRenderer.last;
  renderer.domElement.setPointerCapture = () => {};
  Object.defineProperty(renderer.domElement, 'clientWidth', { value: 800 });
  await a.ready;
  return a;
}
/** lets what a new head still loads (its clothes) finish: the frame-time guard waits for it */
const loaded = (a: Avatar) => a.dressed();
/** runs `n` animation frames of `ms` */
function frames(n: number, ms = 1000 / 60) {
  for (let i = 0; i < n; i++) {
    now += ms;
    renderer.loop!();
  }
}
const scene = (a: Avatar) => a.sceneDebugHost().scene;
const head = (a: Avatar) => scene(a).getObjectByName('head') as THREE.Mesh;
const weight = (a: Avatar, key: string) => head(a).morphTargetInfluences![head(a).morphTargetDictionary![key]!]!;

// the skin bake runs for real, slow under coverage
describe('avatar', () => {
  it('sways the view a little in a room, toward the pointer, and comes back', async () => {
    const a = await make();
    const host = a.sceneDebugHost();
    const framed = host.camera.position.clone();
    resize();
    expect(host.camera.position).toEqual(framed);
    Object.assign(window, { innerWidth: 800, innerHeight: 600 });
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 800, clientY: 300 }));
    frames(30);
    expect(host.camera.position).toEqual(framed);
    host.setRoomShown(true);
    frames(120);
    expect(host.camera.position.x - framed.x).toBeGreaterThan(0.012);
    const drawn = vi.fn();
    host.onRender(drawn);
    frames(1);
    expect(drawn).toHaveBeenCalled();
    expect(host.eyePoint().z).toBeGreaterThan(0);
    a.setParallax(false);
    frames(400);
    expect(host.camera.position).toEqual(framed);
  });

  it('loads the head, frames it and draws each frame', async () => {
    const a = await make({ tier: 'auto' });
    expect(served).toEqual(['/models/head.glb']);
    expect(container.querySelector('canvas.avatar-canvas')).toBe(a.canvas);
    expect(renderer.size).toEqual([800, 600]);
    const host = a.sceneDebugHost();
    expect(host.camera.aspect).toBeCloseTo(800 / 600);
    expect(host.camera.position.z).toBeGreaterThan(host.headBox().max.z);
    frames(3);
    expect(renderer.renders.at(-1)!.scene).toBe(host.scene);
    expect(a.stats()).toMatchObject({ head: 'glb', drawCalls: 3, triangles: 99, pixelRatio: 1 });
    expect(a.stats().morphs).toBeGreaterThan(10);
    expect(a.stats().shading).toMatch(/^v2 high \(auto\)/);
    expect(a.rig()).toBeTruthy();
    const onFrame = vi.fn();
    a.onFrame(onFrame);
    frames(1);
    expect(onFrame).toHaveBeenCalledWith(expect.closeTo(1 / 60, 4));
  });

  it('holds the picture on WebGPU until the pipelines are ready', async () => {
    const gpu = fakeGpu(), r = gpu.renderer as unknown as FakeRenderer;
    let ready = () => {};
    r.compileAsync = () => new Promise<void>((resolve) => (ready = resolve));
    const a = await make({ gpu });
    expect(renderer).toBe(r);
    expect(a.stats().renderer).toBe('webgpu');
    const before = r.renders.length;
    frames(3);
    expect(r.renders.length).toBe(before);
    ready();
    await new Promise((resolve) => setTimeout(resolve));
    frames(1);
    expect(r.renders.length).toBeGreaterThan(before);
  });

  it('keeps a placeholder head when the GLB is missing or the server answers with a page, and still animates it', async () => {
    for (const url of ['/models/missing.glb', '/models/spa.glb']) {
      const a = createAvatar(container, { headUrl: Promise.resolve(url) });
      renderer = FakeRenderer.last;
      expect(await a.ready).toBe(false);
      expect(a.stats()).toMatchObject({ head: 'placeholder', morphs: 0 });
      a.setVisemes({ jawOpen: 1, mouthPucker: 0.5 });
      frames(20);
      const mouth = scene(a).getObjectByName('eye-L')!.parent!.children[1]!;
      expect(mouth.scale.y).toBeGreaterThan(1);
      expect(a.mouthDebug().jawOpen).toBeGreaterThan(0.5);
      expect(a.facePulls.current()).toBeNull();
      expect(a.eyesInPage()).toHaveProperty('x');
    }
  });

  it('puts speech and expression weights on the head, and takes them off again', async () => {
    const a = await make();
    a.setVisemes({ jawOpen: 0.8, lipClosed: 0 }, 20);
    frames(30);
    expect(weight(a, 'jawOpen')).toBeGreaterThan(0.3);
    expect(a.mouthDebug().jawOpen).toBeGreaterThan(0.3);
    a.setVisemes({});
    frames(120);
    expect(weight(a, 'jawOpen')).toBeLessThan(0.1);
    expect(a.mouthDebug()).toEqual({});
  });

  it('holds exactly a debug pose, with the head and eyes still, until it is cleared', async () => {
    const a = await make();
    a.setPose({ jawOpen: 0.7, browInnerUp: 2 }, { yaw: 30, zoom: 2 });
    a.setState('speaking');
    frames(10);
    expect(weight(a, 'jawOpen')).toBeCloseTo(0.7);
    expect(weight(a, 'browInnerUp')).toBe(1);
    expect(weight(a, 'eyeBlinkLeft')).toBe(0);
    const pivot = head(a).parent!.parent!.parent!;
    expect(pivot.rotation.y).toBeCloseTo(THREE.MathUtils.degToRad(30));
    expect(pivot.rotation.z).toBe(0);
    expect(a.viewDebug().zoom).toBe(2);
    expect(scene(a).getObjectByName('eye-L')!.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0);
    a.setPose(null);
    a.setPose({ jawOpen: 0.1 });
    frames(1);
    expect(weight(a, 'browInnerUp')).toBeLessThan(0.1);
  });

  it('turns the eyes to a look-at target and back to the viewer', async () => {
    const a = await make();
    const eye = () => new THREE.Euler().setFromQuaternion(scene(a).getObjectByName('eye-L')!.quaternion, 'YXZ').y;
    a.lookAt(a.screenToWorld(1, 0));
    frames(60);
    const right = eye();
    a.lookAt(a.screenToWorld(-1, 0));
    frames(60);
    expect(right).toBeGreaterThan(eye() + 0.05);
    a.lookAt(null);
    frames(60);
    expect(Math.abs(eye())).toBeLessThan(0.1);
    expect(a.screenToWorld(0, 0).z).toBeCloseTo(a.debugEyes().lens.z);
    expect(a.debugEyes().eyes).toHaveLength(2);
    const at = a.eyesInPage();
    expect(at).toEqual({ x: 0, y: 0 }); // jsdom canvases have no size
    const style = a.styleHost();
    const mask = style.mask();
    expect(mask.weight).toBe(1);
    expect(mask.mouth[1]).toBeLessThan(mask.eyeL[1]);
    expect(mask.face[3]).toBeGreaterThan(mask.eyeL[3]);
    const drawn: number[] = [];
    let held = false;
    style.onDrawn((dt) => void drawn.push(dt));
    style.holdTier(() => held);
    frames(2);
    held = true;
    frames(2);
    expect(drawn).toHaveLength(4);
    expect(style.tier()).toBe(a.tier());
    expect(style.fps()).toBeGreaterThan(0);
    expect(style.reducedMotion()).toBe(false);
    a.expressions.fire('smile');
    a.greet('nudge');
    a.greet();
    a.setWaiting(true);
    a.setProsody({ brow: 1, nod: 1 } as never);
    a.setState('thinking');
    frames(30);
    expect(a.thinkPhase()).not.toBe('none');
  });

  describe('orbit', () => {
    const pointer = (type: string, x: number, y: number) => renderer.domElement.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1 }));
    const key = (k: string, extra: KeyboardEventInit = {}, target: EventTarget = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));

    it('drags, zooms and turns by keys, then eases back to the front when turned off', async () => {
      const a = await make();
      a.setOrbit(true);
      a.setOrbit(true);
      expect(renderer.domElement.style.cursor).toBe('grab');
      pointer('pointermove', 5, 5);
      expect(a.viewDebug().yaw).toBe(0);
      pointer('pointerdown', 100, 100);
      expect(a.dragging()).toBe(true);
      pointer('pointermove', 260, 1100);
      expect(a.viewDebug().yaw).toBeCloseTo((160 * Math.PI * 1.5) / 800);
      expect(a.viewDebug().pitch).toBeCloseTo(Math.PI / 3);
      pointer('pointerup', 0, 0);
      expect(a.dragging()).toBe(false);
      const wheel = new WheelEvent('wheel', { deltaY: 500, cancelable: true });
      renderer.domElement.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(true);
      expect(a.viewDebug().zoom).toBeCloseTo(Math.exp(0.5));
      key('0');
      renderer.domElement.dispatchEvent(new Event('dblclick'));
      frames(200);
      expect(a.viewDebug()).toMatchObject({ yaw: 0, pitch: 0, zoom: 1 });
      key('+');
      key('=');
      key('-');
      expect(a.viewDebug().zoom).toBeCloseTo(0.81 * 1.1);
      key('ArrowRight');
      key('ArrowRight');
      key('ArrowLeft');
      key('q');
      expect(a.viewDebug().yaw).toBeCloseTo(Math.PI / 12);
      a.setOrbit(false);
      expect(a.viewDebug().orbit).toBe(false);
      expect(renderer.domElement.style.cursor).toBe('');
      key('ArrowRight');
      frames(200);
      expect(a.viewDebug()).toMatchObject({ yaw: 0, zoom: 1 });
    });

    it('leaves keys to text fields and pointers to the scene editor', async () => {
      const a = await make();
      a.setOrbit(true);
      const field = document.body.appendChild(document.createElement('input'));
      key('ArrowRight', {}, field);
      field.focus();
      key('ArrowRight');
      field.blur();
      key('ArrowRight', { ctrlKey: true });
      expect(a.viewDebug().yaw).toBe(0);
      renderer.domElement.dataset.noOrbit = '1';
      pointer('pointerdown', 0, 0);
      expect(a.dragging()).toBe(false);
    });

    it('spins on its own, and stopping the spin keeps the ease the short way round', async () => {
      const a = await make();
      a.setSpin(360);
      frames(30, 100);
      expect(a.viewDebug().spin).toBeCloseTo(360);
      expect(a.viewDebug().yaw).toBeGreaterThan(Math.PI * 2);
      a.resetView();
      frames(100);
      a.resetView();
      a.setSpin(0);
      expect(Math.abs(a.viewDebug().yaw)).toBeLessThanOrEqual(Math.PI);
      frames(200);
      expect(a.viewDebug().yaw).toBe(0);
      a.setSpin(Number.NaN);
      expect(a.viewDebug().spin).toBe(0);
    });
  });

  it('refits when the container changes size', async () => {
    const a = await make();
    const camera = a.sceneDebugHost().camera;
    const wide = camera.position.z;
    Object.defineProperty(container, 'clientWidth', { value: 300 });
    resize();
    expect(camera.aspect).toBeCloseTo(0.5);
    expect(camera.position.z).toBeGreaterThan(wide);
    window.dispatchEvent(new Event('resize'));
  });

  it('grows the beard strands for the tier and keeps them off clay', async () => {
    gltf.make = async () => synthHead();
    const a = await make({ tier: 'mid' });
    const strands = () => scene(a).getObjectByName('beard-strands') as THREE.Mesh<THREE.InstancedBufferGeometry> | undefined;
    expect(strands()!.visible).toBe(true);
    const b = await make({ tier: 'mid', clay: true });
    expect(scene(b).getObjectByName('beard-strands')).toBeUndefined();
  });

  it('steps the quality tier down while the frame rate stays low, a step at a time', async () => {
    const a = await make({ tier: 'auto' });
    await loaded(a);
    frames(110, 100); // 10 fps: 4 s to settle, then two windows
    expect(a.tier()).toBe('mid');
    frames(110, 100);
    frames(400, 33); // the low tier is much faster, still under 45 fps
    expect(a.tier()).toBe('low');
    expect(renderer.pixelRatio).toBeLessThanOrEqual(1.25);
    expect(a.stats().shading).toContain(`v2 ${a.tier()} (auto)`); // the readout and a report's details name the same tier
    expect(a.stats().shading).toContain('v2 low (auto)');
    expect(a.stats().shading).toContain('-sss');
  });

  it('goes back to the first tier when a lower one is no faster (capped frame rate)', async () => {
    const a = await make({ tier: 'auto' });
    await loaded(a);
    const ratio = renderer.pixelRatio;
    frames(320, 33); // 30 fps whatever is drawn
    expect(a.tier()).toBe('mid');
    frames(900, 33);
    expect(a.tier()).toBe('high');
    expect(renderer.pixelRatio).toBe(ratio);
  });

  it('draws long hair at a lower resolution, steps down only when it is very slow, and comes back with short hair', async () => {
    coarse = true;
    vi.stubGlobal('devicePixelRatio', 3);
    gltf.make = async () => {
      const root = synthHead({ beard: true }), g = (root.getObjectByName('head') as THREE.Mesh).geometry, p = g.getAttribute('position');
      g.setAttribute('_shellscalp', new THREE.BufferAttribute(Float32Array.from({ length: p.count }, (_, i) => (p.getY(i) > 0.17 ? 1 : 0)), 1));
      return root;
    };
    const a = await make({ tier: 'auto', pacing: false });
    await loaded(a);
    /** frames, as WebGLRenderer would draw them: the hair's work is done in its scalp's onBeforeRender */
    const run = async (n: number, ms: number) => {
      for (let i = 0; i < n; i++) {
        frames(1, ms);
        (scene(a).getObjectByName('hair') as THREE.Mesh).onBeforeRender(renderer as never, null as never, null as never, null as never, null as never, null as never);
        if (i % 20 === 0) await Promise.resolve();
      }
    };
    await run(20, 17);
    expect(renderer.pixelRatio).toBe(1.5);
    setHairLook({ hairLength: 6 });
    await run(40, 17);
    expect(renderer.pixelRatio).toBe(1.25);
    await run(500, 30); // 33 fps: short hair would step down
    expect(a.tier()).toBe('mid');
    await run(260, 50);
    expect(a.tier()).toBe('low');
    await run(40, 30);
    setHairLook({ hairLength: 2 });
    await run(40, 17);
    expect(a.tier()).toBe('mid');
    expect(renderer.pixelRatio).toBe(1.5);
    const why = a.stats().tiers.join('\n');
    expect(why).toMatch(/^\d\.\d s mid: first choice, touch, dpr 1.5 of 3\n/);
    expect(why).toMatch(/mid -> low: 20 fps, 50\.0\/50\.0\/50\.0 ms; long hair, bust, intro/);
    expect(why).toContain('low -> mid: the hair is short again');
    expect(why).toMatch(/short again; short hair[\s\S]*guard: 22 fps/);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(a.stats().tiers.join()).toContain('s hidden');
    setHairLook(HAIR_LOOK);
  });

  it('does not take long hair on the low tier for a capped frame rate', async () => {
    gltf.make = async () => synthHead();
    const a = await make({ tier: 'auto', pacing: false });
    await loaded(a);
    frames(340, 30);
    expect(a.tier()).toBe('mid');
    setHairLook({ hairLength: 6 });
    const scalp = scene(a).getObjectByName('hair') as THREE.Mesh;
    scalp.onBeforeRender(renderer as never, null as never, null as never, null as never, null as never, null as never);
    frames(260, 50);
    expect(a.tier()).toBe('low');
    frames(600, 30); // no faster than the high tier was, with short hair
    expect(a.tier()).toBe('low');
    setHairLook(HAIR_LOOK);
  });

  it('draws on an even beat what cannot keep up, moves him by it, and says so to whoever listens', async () => {
    gltf.make = async () => synthHead();
    const a = await make({ tier: 'auto' });
    await loaded(a);
    frames(60);
    const seen: Picture[] = [];
    a.onPicture((p) => void seen.push(p));
    a.onFrame(() => {});
    // every other picture misses a refresh
    for (let i = 0; i < 90; i++) frames(1, i % 2 ? 1000 / 60 : 2000 / 60);
    expect(a.stats().pace.every).toBeGreaterThan(1);
    expect(a.stats().pace.free).toBeCloseTo(25, 0);
    const clock: number[] = [];
    for (let i = 0; i < 60; i++) frames(1), clock.push(a.stats().pace.clock);
    const moves = clock.slice(1).map((t, i) => t - clock[i]!).filter((m) => m > 0.001);
    expect(Math.max(...moves) - Math.min(...moves)).toBeLessThan(0.002);
    expect(a.tier()).toBe('high');
    expect(Object.keys(seen.at(-1)!.spans)).toEqual(expect.arrayContaining(['page', 'pose', 'draw']));
    a.onPicture(null);
    const n = seen.length;
    frames(10);
    expect(seen).toHaveLength(n);
  });

  it('never steps down on a fast machine, a hidden tab or a fixed tier', async () => {
    const fast = await make({ tier: 'auto' });
    await loaded(fast);
    frames(500);
    expect(fast.tier()).toBe('high');
    const hidden = await make({ tier: 'auto' });
    await loaded(hidden);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    frames(300, 100);
    expect(hidden.tier()).toBe('high');
    const fixed = await make({ tier: 'mid', features: { shadow: false } });
    await loaded(fixed);
    frames(300, 100);
    expect(fixed.tier()).toBe('mid');
    expect(renderer.shadowMap.enabled).toBe(false);
    coarse = true;
    const phone = await make({ tier: 'auto' });
    await loaded(phone);
    expect(phone.tier()).toBe('mid');
    expect(renderer.pixelRatio).toBeLessThanOrEqual(1.5);
  });

  it('loads another head live, disposing the old one, and ignores a head that was overtaken', async () => {
    const a = await make();
    const old = head(a);
    const gone = vi.fn();
    old.geometry.addEventListener('dispose', gone);
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const made: THREE.Group[] = [];
    gltf.make = async () => {
      const root = synthHead({ hair: false, beard: false });
      made.push(root);
      if (made.length === 1) await slow;
      return root;
    };
    const first = a.loadHead('/models/head-a.glb');
    await vi.waitFor(() => expect(made).toHaveLength(1));
    const second = a.loadHead('/models/head-b.glb');
    await second;
    const overtaken = vi.fn();
    (made[0]!.getObjectByName('head') as THREE.Mesh).geometry.addEventListener('dispose', overtaken);
    release();
    await first;
    expect(overtaken).toHaveBeenCalled();
    expect(gone).toHaveBeenCalled();
    expect(a.viewDebug().head).toBe('/models/head-b.glb');
    expect(a.facePulls.name()).toBe('head-b');
    await expect(a.loadHead('/models/missing.glb')).rejects.toThrow('HTTP 404');
    await expect(a.loadHead('/models/spa.glb')).rejects.toThrow('no GLB');
    expect(a.viewDebug().head).toBe('/models/head-b.glb');
  });

  it('applies saved face pulls to the head it loads and offers them for editing', async () => {
    localStorage.setItem(PULLS_KEY, JSON.stringify({ v: PULLS_VERSION, heads: { 'head-x': { jawOpen: { strength: 0.5 } } } }));
    const a = await make();
    const changed = vi.fn();
    a.facePulls.onHead(changed);
    const before = synthHead();
    await a.loadHead('/models/head-x.glb');
    expect(changed).toHaveBeenCalled();
    const delta = (m: THREE.Mesh) => m.geometry.morphAttributes.position![0]!.array as Float32Array;
    const max = (d: Float32Array) => d.reduce((x, v) => Math.max(x, Math.abs(v)), 0);
    expect(max(delta(head(a)))).toBeLessThan(max(delta(before.getObjectByName('head') as THREE.Mesh)) * 0.8);
    expect(a.facePulls.current()).toBe(a.facePulls.current());
    a.facePulls.refresh();
  });

  const settle = async (a: Avatar) => vi.waitFor(() => expect(a.stats().body).not.toBe('loading'));

  it('fades over a change of clothes, and puts the paint on with them', async () => {
    gltf.make = async (data) => (data.byteLength === 16 ? makeBody() : makeHead());
    const a = await make({ body: true });
    await settle(a);
    await a.dressed();
    const covered = vi.spyOn(a.curtain, 'cover');
    const none = { greasyhair: 0, facepaint: 0, rednose: 0, paintbeard: 0, clothesgrime: 0, soot: 0, sweat: 0 };
    a.setLayers(none as never);
    await a.preloadWear({ outfit: 'suit', hat: 'none', glasses: 'none', wig: 'none' });
    expect(served.some((u) => u.includes('jacket-suit'))).toBe(true);
    a.setWear({ outfit: 'suit', hat: 'none', glasses: 'none', wig: 'none' });
    a.setLayers({ ...none, rednose: 0.7 } as never);
    expect(scene(a).getObjectByName('clown-nose')).toBeUndefined();
    await a.dressed();
    expect(covered).toHaveBeenCalledTimes(1);
    expect(a.stats().wear).toBe('suit none none none');
    expect(a.canvas.style.opacity).toBe('1');
  });
  it('keeps him covered until a frame of the new clothes is built, drawn and finished', async () => {
    gltf.make = async (data) => (data.byteLength === 16 ? makeBody() : makeHead());
    const suit = { outfit: 'suit', hat: 'none', glasses: 'none', wig: 'none' };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    for (const gpu of [fakeGpu(), undefined]) {
      const a = await make({ body: true, gpu });
      await settle(a);
      await a.dressed();
      await tick();
      let built = () => {}, finished = false;
      const sync = { fenceSync: vi.fn(() => ({})), clientWaitSync: vi.fn(() => (finished ? 1 : 2)), deleteSync: vi.fn(), TIMEOUT_EXPIRED: 2 };
      Object.assign(renderer, { getContext: () => sync });
      renderer.compileAsync = () => new Promise<void>((resolve) => (built = resolve));
      if (gpu) vi.mocked(gpu.finished).mockImplementation(() => vi.waitFor(() => expect(finished).toBe(true)));
      a.setWear(suit);
      await vi.waitFor(() => expect(a.stats().wear).toBe('suit none none none'));
      await tick();
      const before = renderer.renders.length;
      frames(2);
      expect(renderer.renders.length).toBe(before);
      built();
      await tick();
      frames(1);
      expect(renderer.renders.length).toBeGreaterThan(before);
      await tick();
      expect(a.canvas.style.opacity).toBe('0');
      finished = true;
      await a.dressed();
      expect(a.canvas.style.opacity).toBe('1');
      expect(gpu ? gpu.finished : sync.deleteSync).toHaveBeenCalled();
    }
  });

  it('hangs the body under the head when asked, and takes it along to the next head', async () => {
    gltf.make = async (data) => (data.byteLength === 16 ? makeBody() : makeHead());
    const a = await make({ body: true, tier: 'high' });
    await settle(a);
    expect(served).toEqual(['/models/head.glb', '/anims/motion.json', '/models/body.glb']);
    expect(a.stats().body).toBe('on');
    const part = (n: string) => scene(a).getObjectByName(n) as THREE.SkinnedMesh;
    const colour = () => (part('shirt').material as THREE.MeshStandardMaterial).color.r;
    frames(1);
    expect(colour()).toBeLessThan(0.1); // comes up from the dark
    frames(60);
    expect(colour()).toBe(1);
    expect((part('body').material as THREE.MeshPhysicalMaterial).defines).toHaveProperty('SKIN_SSS');
    expect(part('body').castShadow).toBe(true);
    // the head turns, the shirt stays; the view turns both
    const at = (n: string, i: number) => part(n).getVertexPosition(i, new THREE.Vector3()).applyMatrix4(part(n).matrixWorld);
    const pose = (view: { yaw?: number; turn?: number; nod?: number }) => {
      a.setPose({}, view);
      frames(1);
      scene(a).updateMatrixWorld(true);
      return [at('head', 0), at('shirt', 0)] as const;
    };
    const rest = pose({}), turned = pose({ turn: 25, nod: 15 }), viewed = pose({ yaw: 40 });
    expect(turned[0].distanceTo(rest[0])).toBeGreaterThan(0.01);
    expect(turned[1].distanceTo(rest[1])).toBeLessThan(1e-6);
    expect(viewed[1].distanceTo(rest[1])).toBeGreaterThan(0.01);
    const first = part('body');
    await a.loadHead('/models/head-b.glb');
    await vi.waitFor(() => expect(part('body')).toBeTruthy());
    expect(part('body')).not.toBe(first);
    expect(served.filter((u) => u === '/models/body.glb')).toHaveLength(1);
  });

  it('poses him with a whole skeleton: the clips, what he holds, his hems and the contacts', async () => {
    gltf.make = async (data) => (data.byteLength === 16 ? makeBody(new THREE.Vector3(), true) : data.byteLength === 8 ? makeHead() : new THREE.Group());
    const stubbed = fetch;
    vi.stubGlobal('fetch', async (url: string) => (url.includes('motion.json') ? new Response(readFileSync('public/anims/motion.json', 'utf8')) : stubbed(url)));
    const a = await make({ body: true, tier: 'high', pacing: false });
    await settle(a);
    a.setFraming('full');
    await settle(a);
    a.setStance(POSE_DEFS.default!);
    frames(30);
    const standing = a.contacts().joints;
    for (const n of ['handL', 'footR', 'lowestL', 'lowestR']) expect(standing[n]).toHaveLength(3);
    expect(standing.lowestL![1]).toBeLessThan(standing.handL![1]!);

    // the T-shirt's hem as cloth: standing only, and off again
    const body = (scene(a).getObjectByName('shirt') as THREE.SkinnedMesh).skeleton, held = () => (scene(a).getObjectByName('shirt') as THREE.SkinnedMesh).skeleton;
    expect(a.cloths()).toEqual([]);
    a.setCloth(true);
    a.setCloth(true);
    await vi.waitFor(() => expect(scene(a).getObjectByName('leg-rig')).toBeTruthy());
    await vi.waitFor(() => expect(a.cloths()).toHaveLength(1));
    setWind({ strength: 0.5, dir: 0, gust: 0 });
    frames(3);
    setWind(WIND_PRESETS.off);
    frames(3);
    expect(a.cloths().map((c) => c.points > 0)).toEqual([true]);
    expect(held()).not.toBe(body);

    const seated: PoseDef = { label: 'test', seated: true, eye: 1.2, bow: true, props: [{ id: 'palette', hand: 'left' }, { id: 'brush', hand: 'right' }, { id: 'stool', at: [0, -0.2] }, { id: 'no-such-thing' }], rests: [['clip', 'thigh']] };
    a.setStance(seated);
    a.setStance(seated);
    a.bow();
    a.setSpeech(null);
    a.setScreenHeight(60);
    a.sceneDebugHost().standFloor();
    frames(30);
    // sitting, the hem stays cloth, made anew for the lap
    expect(a.cloths()).toHaveLength(1);
    expect(a.stats().cloth).toMatch(/points/);
    // a picture that can't keep up: cloth goes, and comes back only when asked for again
    let at = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (at += 8));
    frames(200);
    clock.mockRestore();
    expect(a.cloths()).toEqual([]);
    expect(a.stats().cloth).toBe('off: too slow here');
    expect(held()).toBe(body);
    a.setCloth(false);
    expect(a.stats().cloth).toBe('off');
    a.setCloth(true);
    expect(a.cloths()).toHaveLength(1);
    a.setCloth(false);
    const shirt = () => (scene(a).getObjectByName('shirt') as THREE.SkinnedMesh).geometry;
    const onThighs = () => {
      const g = shirt(), index = g.getAttribute('skinIndex'), weight = g.getAttribute('skinWeight'), bones = (scene(a).getObjectByName('shirt') as THREE.SkinnedMesh).skeleton.bones;
      return Array.from({ length: 4 * index.count }, (_, i) => i).some((i) => weight.getComponent(i >> 2, i & 3) > 0 && /UpLeg/.test(bones[index.getComponent(i >> 2, i & 3)]!.name));
    };
    expect(onThighs()).toBe(true);
    expect(Object.keys(a.contacts().contacts).length).toBeGreaterThan(0);
    a.setFraming('bust');
    frames(5);
    expect(onThighs()).toBe(false);
    a.setFraming('full');
    a.setFraming('full');
    await settle(a);
    frames(5);
    expect(onThighs()).toBe(true);

    vi.stubGlobal('fetch', async () => new Response('nope', { status: 404 }));
    await a.setAnimation('gone');
    await a.setAnimation('gone');
    await a.setAnimation(null);
    a.setStance(null);
    frames(5);
    expect(onThighs()).toBe(false);
  });

  it('shows the head alone without a body file, with one that does not fit, or when not asked', async () => {
    const a = await make({ body: true }); // the synthetic head has another neck
    await settle(a);
    expect(a.stats().body).toBe('none');
    frames(2);
    expect(scene(a).getObjectByName('body-rig')).toBeUndefined();
    served.length = 0;
    const b = await make();
    expect(served).toEqual(['/models/head.glb']);
    expect(b.stats().body).toBe('off');
    expect((head(b) as THREE.SkinnedMesh).isSkinnedMesh).toBeFalsy();
  });

  it('swaps in clay for screenshots, keeping eyes distinct or keeping procedural ones', async () => {
    const all = await make({ clay: true });
    const mat = (a: Avatar, n: string) => (scene(a).getObjectByName(n) as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(mat(all, 'head').map).toBeNull();
    expect(mat(all, 'eye-L').color.getHex()).not.toBe(mat(all, 'teeth-upper').color.getHex());
    expect((scene(all).getObjectByName('hair-edge') as THREE.Mesh).visible).toBe(false);
    frames(2);
    const skin = await make({ clay: 'skin' });
    expect(mat(skin, 'head').map).toBeNull();
    expect((scene(skin).getObjectByName('hair') as THREE.Mesh).material).not.toBe(mat(skin, 'head'));
  });

  it('keeps the plain materials and lighting with v1 shading', async () => {
    const a = await make({ skin: 'v1', tone: 'aces' });
    expect(a.envHost()).toBeNull();
    expect(a.stats().shading).toBe('v1');
    expect((head(a).material as THREE.Material).type).toBe('MeshStandardMaterial');
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(THREE.TextureLoader.prototype.loadAsync).not.toHaveBeenCalled();
    const b = await make();
    expect(b.envHost()).toMatchObject({ key: expect.anything(), baseEnv: expect.anything() });
    const marker = new THREE.Object3D();
    b.addOverlay(marker);
    expect(marker.parent).toBe(scene(b));
  });

  it('shades without the detail tile when it fails to load', async () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockRejectedValue(new Error('gone'));
    const a = await make();
    expect((head(a).material as THREE.MeshPhysicalMaterial).defines).not.toHaveProperty('SKIN_DETAIL');
    expect((head(a).material as THREE.MeshPhysicalMaterial).defines).toHaveProperty('SKIN_WRAP');
  });
});
