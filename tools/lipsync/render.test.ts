// The clay render page (render.html), with the WebGL renderer and the head loader faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

const state = vi.hoisted(() => ({ renders: [] as Array<{ scene: any; camera: any }>, beard: [] as string[], pulled: [] as unknown[] }));
vi.mock('three', async (real) => ({
  ...(await real<typeof THREE>()),
  WebGLRenderer: class {
    domElement = {};
    setSize() {}
    render(scene: unknown, camera: unknown) {
      state.renders.push({ scene, camera });
    }
  },
}));
vi.mock('../../src/facepulls', () => ({ HeadPulls: { of: () => ({ set: (p: unknown) => state.pulled.push(p) }) } }));
const head = vi.hoisted(() => ({ build: (): any => undefined }));
vi.mock('../../src/head', () => ({ parseHeadGlb: async (_b: unknown, _p: string, onScene: (s: unknown) => void) => (onScene('scene'), head.build()) }));

let meshes: Record<string, THREE.Mesh>;
head.build = () => {
  const scene = new THREE.Group();
  meshes = Object.fromEntries(['head', 'hair', 'teeth-upper', 'tongue'].map((name) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.01, 0.02), new THREE.MeshStandardMaterial());
    mesh.name = name;
    mesh.morphTargetInfluences = [0.7];
    scene.add(mesh);
    return [name, mesh];
  }));
  return { scene, morphs: new Map([['jawOpen', [[meshes.head!, 0]]]]), hair: { setBeard: (t: string) => state.beard.push(t) } };
};

type Lip = { load(url: string, yaw: number, hair?: boolean, face?: boolean, pulls?: object): Promise<void>; render(w: Record<string, number>, text?: string): void };
let lip: Lip;
let label: { textContent?: string };
beforeEach(async () => {
  vi.resetModules();
  state.renders.length = state.beard.length = state.pulled.length = 0;
  label = { style: {} } as never;
  const window: { lip?: Lip } = {};
  vi.stubGlobal('window', window);
  vi.stubGlobal('innerWidth', 640);
  vi.stubGlobal('innerHeight', 480);
  vi.stubGlobal('document', { body: { appendChild: () => {} }, createElement: () => label });
  await import('./render.ts');
  lip = window.lip!;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response('glb', { status: url === '/missing' ? 404 : 200 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const camera = () => state.renders.at(-1)!.camera as THREE.PerspectiveCamera;

describe('render page', () => {
  it('shows clay (hair hidden, teeth and tongue their own colours) framed on the mouth, and poses the morphs', async () => {
    await lip.load('/h.glb', 90);
    lip.render({ jawOpen: 2, unknown: 1 }, 'label');
    expect(label.textContent).toBe('label');
    expect(meshes.head!.morphTargetInfluences).toEqual([1]);
    expect(meshes.hair!.visible).toBe(false);
    const colours = ['head', 'teeth-upper', 'tongue'].map((n) => (meshes[n]!.material as THREE.MeshStandardMaterial).color.getHex());
    expect(new Set(colours).size).toBe(3);
    expect(camera().position.x).toBeCloseTo(0.34);
    expect(state.pulled).toEqual([{}]);
    lip.render({});
    expect(meshes.head!.morphTargetInfluences).toEqual([0]);
    expect(state.beard).toEqual([]);
  });

  it('keeps the beard and frames the whole face for MediaPipe', async () => {
    await lip.load('/h.glb', 0, true, true, { jawOpen: { up: 1 } });
    lip.render({});
    expect(meshes.hair!.visible).toBe(true);
    expect(state.beard).toEqual(['high']);
    expect(camera().fov).toBe(32);
    expect((state.renders.at(-1)!.scene as THREE.Scene).background).toEqual(new THREE.Color(0x808080));
    expect(state.pulled).toEqual([{ jawOpen: { up: 1 } }]);
  });

  it('reports a head that cannot be fetched', async () => {
    await expect(lip.load('/missing', 0)).rejects.toThrow('GLB HTTP 404');
  });
});
