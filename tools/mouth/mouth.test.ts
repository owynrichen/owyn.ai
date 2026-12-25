// The mouth close-up page and its contact-sheet tool, with the avatar, the browser and the dev server faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import * as vfs from '../test/vfs.ts';
import { captureConsole, run } from '../test/run.ts';
import { fake, pngjs, resetBrowser } from '../test/browser.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);
vi.mock('pngjs', async () => (await import('../test/browser.ts')).pngjs);
vi.mock('vite', async () => (await import('../test/browser.ts')).vite);
const avatar = vi.hoisted(() => ({ create: (..._a: unknown[]): unknown => undefined }));
vi.mock('../../src/avatar', () => ({ createAvatar: (...a: unknown[]) => avatar.create(...a) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shots.ts', () => {
  let calls: unknown[][];
  beforeEach(() => {
    vfs.reset();
    resetBrowser();
    calls = [];
    vfs.put('public/models/head.glb', 'glb');
    vi.stubGlobal('window', { mouth: { load: async (...a: unknown[]) => void calls.push(a), show: async (...a: unknown[]) => void calls.push(a) } });
  });
  const load = (args: string[]) => run(() => import('./shots.ts'), args, 'shots.ts');

  it('sheets each pose at each yaw, poses across and yaws down', async () => {
    fake.logs.push('error: bad shader', 'THREE.warning', 'hello');
    const { out } = captureConsole();
    await load(['--poses', 'rest,aa', '--size', '40x30', '--out', '/virtual/m.png', '--port', '8375', '--tier', 'low', '--clay', '--dist', '0.2']);
    expect(fake.served).toBe(8375);
    expect(calls[0]).toEqual([`/tools/mouth/_${process.pid}.glb`, 'low', true, false]);
    expect(calls.slice(1)).toEqual([[{}, { yaw: 0, dist: 0.2 }], [{ viseme_aa: 1 }, { yaw: 0, dist: 0.2 }], [{}, { yaw: 38, dist: 0.2 }], [{ viseme_aa: 1 }, { yaw: 38, dist: 0.2 }]]);
    const sheet = pngjs.PNG.sync.read(vfs.vfs.files.get('/virtual/m.png')!);
    expect([sheet.width, sheet.height]).toEqual([80, 60]);
    expect(out()).toContain('bad shader');
    expect(out()).toContain('THREE.warning');
    expect(out()).not.toContain('hello');
    expect(out()).toContain('/virtual/m.png: rest aa at yaw 0, 38');
    expect(vfs.vfs.removed).toContain(`tools/mouth/_${process.pid}.glb`);
    expect(fake.closed).toBe(2);
  });
});

describe('mouth page', () => {
  type Api = { load(u: string, t: string, c: boolean, h: boolean): Promise<void>; show(w: Record<string, number>, v?: object): Promise<void> };
  let api: Api;
  let scene: THREE.Scene;
  let camera: THREE.PerspectiveCamera;
  let frame: () => void;
  let ready: boolean;
  let options: any;
  const sent: unknown[] = [];

  /** a head of two pieces: the face around the mouth, and a detached "bag" triangle */
  function build() {
    const s = new THREE.Scene();
    const positions = [
      // main piece: two triangles at the lips, joined through a (duplicated) vertex further back
      -0.02, 0, 0.1, 0.02, 0, 0.1, 0, 0.02, 0.085, 0.02, 0, 0.1, 0, 0.02, 0.085, 0.02, 0.02, 0.1,
      // a wall behind the lips facing the middle of the mouth, welded on
      0, 0.02, 0.085, -0.01, 0, 0.05, -0.01, 0.02, 0.05,
      // loose piece
      0.5, 0.5, 0, 0.6, 0.5, 0, 0.5, 0.6, 0,
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    g.setIndex(Array.from({ length: positions.length / 3 }, (_, i) => i));
    const head = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ side: THREE.BackSide }));
    head.name = 'head';
    head.morphTargetInfluences = [0];
    head.morphTargetDictionary = { jawOpen: 0 };
    const teeth = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.01, 0.01));
    teeth.name = 'teeth-upper';
    teeth.position.set(0, 0, 0.09);
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1));
    hair.name = 'hair-shell';
    s.add(head, teeth, hair);
    s.updateMatrixWorld(true);
    return s;
  }

  beforeEach(async () => {
    vi.resetModules();
    ready = true;
    scene = build();
    camera = new THREE.PerspectiveCamera();
    sent.length = 0;
    avatar.create = (_el: unknown, o: unknown) => {
      options = o;
      return { ready: Promise.resolve(ready), sceneDebugHost: () => ({ scene, camera }), onFrame: (f: () => void) => void (frame = f), setVisemes: (w: unknown) => void sent.push(w) };
    };
    const window: { mouth?: Api } = {};
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', { getElementById: () => ({}) });
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => setImmediate(f));
    await import('./page.ts');
    api = window.mouth!;
  });

  it('darkens the mouth’s inside, hides the hair and frames the camera on the upper teeth', async () => {
    await api.load('/h.glb', 'high', false, false);
    expect(options).toEqual({ headUrl: '/h.glb', tier: 'high', clay: 'skin' });
    expect(scene.getObjectByName('hair-shell')!.visible).toBe(false);
    const head = scene.getObjectByName('head') as THREE.Mesh;
    const dark = head.children[0] as THREE.Mesh;
    expect((dark.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x1c0b0a);
    expect((dark.material as THREE.MeshStandardMaterial).side).toBe(THREE.BackSide);
    // the wall and the loose piece go to the dark copy, the face stays
    expect(head.geometry.getIndex()!.count).toBe(6);
    expect(dark.geometry.getIndex()!.count).toBe(6);
    expect(dark.morphTargetInfluences).toBe(head.morphTargetInfluences);
    frame();
    expect(camera.fov).toBe(14);
    expect(camera.position.z).toBeCloseTo(0.095 + 0.3, 3);
    await api.show({ viseme_aa: 1 }, { yaw: 90, dist: 0.2 });
    frame();
    expect(camera.position.x).toBeCloseTo(0.2, 3);
    expect(sent).toEqual([{ viseme_aa: 1 }]);
    await api.show({});
    frame();
    expect(camera.position.x).toBeCloseTo(0);
  });

  it('keeps the hair when asked, and says when the head did not load', async () => {
    await api.load('/h.glb', 'low', true, true);
    expect(options.clay).toBe(true);
    expect(scene.getObjectByName('hair-shell')!.visible).toBe(true);
    ready = false;
    await expect(api.load('/h.glb', 'low', true, true)).rejects.toThrow('head did not load');
  });
});
