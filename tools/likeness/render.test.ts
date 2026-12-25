import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** what the page's collaborators were asked to do */
const h = vi.hoisted(() => ({ calls: [] as string[], scene: null as any, morphs: new Map<string, any>(), lit: false, detailFails: false }));

vi.mock('three', async () => {
  const real = await vi.importActual<typeof import('three')>('three');
  class WebGLRenderer {
    domElement = { toDataURL: () => 'data:image/png;base64,AAAA' };
    info = { render: { calls: 4, triangles: 12 } };
    setPixelRatio() {}
    setSize(w: number, hh: number) {
      h.calls.push(`size ${w}x${hh}`);
    }
    render(scene: unknown) {
      h.scene = scene;
    }
  }
  class TextureLoader {
    async loadAsync() {
      if (h.detailFails) throw new Error('no detail');
      return new real.Texture();
    }
  }
  return { ...real, WebGLRenderer, TextureLoader };
});
vi.mock('../../src/eyes', () => ({ setupEyes: () => ({ set: () => h.calls.push('eyes') }) }));
vi.mock('../../src/hair', () => ({
  isHairMaterial: (m: THREE.Material) => m.name === 'x-hair',
  setHairLook: (o: object) => h.calls.push(`look ${JSON.stringify(o)}`),
  setWind: (w: { strength: number }) => h.calls.push(`wind ${w.strength}`),
  WIND_PRESETS: { off: { strength: 0 } },
}));
vi.mock('../../src/lighting', () => ({
  setupLighting: () => ({ fitShadow: () => h.calls.push('fit'), setShadows: (on: boolean) => h.calls.push(`shadows ${on}`) }),
}));
vi.mock('../../src/oral', () => ({
  isOral: (m: THREE.Object3D) => m.name === 'tongue',
  makeOralMaterial: () => new THREE.MeshBasicMaterial(),
  followLips: () => h.calls.push('follow'),
}));
vi.mock('../../src/skin', () => ({
  bakeHead: () => h.calls.push('bake'),
  DETAIL_URL: '/detail.webp',
  faceFrame: () => ({}),
  headWrinkles: () => ({}),
  isTeeth: (m: THREE.Object3D) => m.name === 'teeth',
  makeSkinMaterial: (m: THREE.Material, f: Record<string, boolean>) => {
    h.calls.push(`skin ao=${f.ao} shadow=${f.shadow}`);
    return m;
  },
  setWrinkles: (_m: unknown, w: object) => h.calls.push(`wrinkles ${JSON.stringify(w)}`),
  patchAo: (_m: unknown, k: number) => h.calls.push(`ao ${k}`),
  SKIN_LOOK: { rough: 1 },
  TIER_FEATURES: { high: { ao: true, sss: true, hairsoft: true, shadow: true } },
}));
vi.mock('../../src/head', () => ({
  parseHeadGlb: async () => {
    const scene = new THREE.Group();
    const mesh = (name: string, matName: string, geo: THREE.BufferGeometry = new THREE.PlaneGeometry(0.2, 0.2)) => {
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: matName }));
      m.name = name;
      scene.add(m);
      return m;
    };
    const head = mesh('head', 'x-skin');
    head.morphTargetInfluences = [0];
    (head.material as THREE.MeshStandardMaterial).map = new THREE.Texture({ width: 1000, height: 1000 } as HTMLImageElement);
    const beard = new THREE.InstancedBufferGeometry();
    beard.instanceCount = 7;
    beard.setAttribute('_beardlen', new THREE.Float32BufferAttribute([0.004, 0.006, 0.008], 1));
    beard.setAttribute('_beard', new THREE.Float32BufferAttribute([1, 1, 0], 1));
    beard.setAttribute('_shellscalp', new THREE.Float32BufferAttribute([0, 0, 0], 1));
    const shells = new THREE.Mesh(beard);
    shells.name = 'beard-shells';
    head.add(shells);
    const hair = mesh('hair', 'x-hair');
    hair.position.z = -0.05;
    const teeth = mesh('teeth', 'x-teeth');
    teeth.position.z = -0.06;
    teeth.geometry.setAttribute('aoBake', new THREE.Float32BufferAttribute([1, 1, 1, 1], 1));
    mesh('tongue', 'x-mouth').position.z = -0.07;
    mesh('band', 'x-band').userData.eyeBand = true;
    for (const [n, x] of [['eye-L', 0.03], ['eye-R', -0.03]] as const) mesh(n, 'x-eye', new THREE.BufferGeometry()).position.set(x, 0.01, 0);
    h.morphs = new Map([['jawOpen', [[head, 0]]]]);
    return {
      scene, morphs: h.morphs,
      hair: { setBeard: (t: string) => h.calls.push(`beard ${t}`), setSoft: (on: boolean) => h.calls.push(`soft ${on}`), setTime: (t: number) => h.calls.push(`time ${t}`) },
    };
  },
}));

type Likeness = Record<'load' | 'render' | 'eyeballs' | 'raycast' | 'skinPoints' | 'headStats' | 'eyes' | 'vertices' | 'nearestVertices' | 'drawStats', (...a: any[]) => any> & { ready: boolean };

async function page(search: string): Promise<Likeness> {
  vi.resetModules();
  h.calls.length = 0;
  vi.stubGlobal('location', { search });
  vi.stubGlobal('document', { body: { appendChild: () => {} } });
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async (url: string) => (url === '/gone' ? new Response('', { status: 404 }) : new Response('glb')));
  await import('./render');
  return (window as unknown as { likeness: Likeness }).likeness;
}

/** a camera 0.5 m in front of the head, looking back at it */
const view = { w: 100, h: 100, fullW: 100, fullH: 100, offX: 0, offY: 0, fy: 200, R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], t: [0, 0, 0.5] };
const meshes = () => Object.fromEntries((h.scene.children.find((o: THREE.Object3D) => o.type === 'Group') as THREE.Group).children.map((m) => [m.name, m as THREE.Mesh]));

afterAll(() => vi.unstubAllGlobals());

describe('likeness render page (plain)', () => {
  let L: Likeness;
  beforeAll(async () => {
    L = await page('?look=grey:0,bogus:1');
  });

  it('is ready, applies only known look settings, and returns the model bounds', async () => {
    expect(L.ready).toBe(true);
    expect(h.calls).toContain('look {"grey":0}');
    const info = await L.load('/head');
    expect(info.morphs).toBe(1);
    expect(info.max[0]).toBeCloseTo(0.1);
    expect(h.calls).toContain('beard high');
    expect(h.calls).not.toContain('bake'); // v1 keeps the glTF materials
    await expect(L.load('/gone')).rejects.toThrow('GLB HTTP 404');
  });

  it('renders with the morphs, clay, hidden-hair and measurement passes the view asks for', async () => {
    await L.load('/head');
    expect(L.render({ ...view, morphs: { jawOpen: 0.5, nope: 1 }, time: 3 })).toBe('data:image/png;base64,AAAA');
    expect(h.calls).toEqual(expect.arrayContaining(['size 100x100', 'wind 0', 'time 3']));
    let m = meshes();
    expect(m.head!.morphTargetInfluences).toEqual([0.5]);
    const clay = new Set<THREE.Material | THREE.Material[]>();
    L.render({ ...view, clay: true });
    m = meshes();
    expect(m.head!.morphTargetInfluences).toEqual([0]);
    expect(m.hair!.material).toBe(m.head!.material);
    clay.add(m.head!.material);
    expect(m.band!.visible).toBe(false);
    L.render({ ...view, clayHair: true });
    m = meshes();
    expect(clay.has(m.head!.material)).toBe(true);
    expect(clay.has(m.hair!.material)).toBe(false);
    L.render({ ...view, hideHair: true, cullHeadBack: true });
    expect(meshes().hair!.visible).toBe(false);
    expect((meshes().head!.material as THREE.Material).side).toBe(THREE.FrontSide);
    L.render({ ...view, bald: true });
    expect(meshes().hair!.visible).toBe(false);
    expect((meshes().head!.material as THREE.Material).side).toBe(THREE.FrontSide);
    L.render({ ...view, pass: 'albedo' });
    m = meshes();
    expect(Object.values(m).filter((x) => x.visible).map((x) => x.name)).toEqual(['head']);
    expect(m.head!.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    L.render({ ...view, pass: 'normal', background: 0xff00ff });
    expect(meshes().head!.material).toBeInstanceOf(THREE.MeshNormalMaterial);
    expect((h.scene.background as THREE.Color).getHex()).toBe(0xff00ff);
  });

  it('draws the head see-through, looking his way, or in clay a face detector can read (the video overlay)', async () => {
    expect((await L.load('/head')).keys).toEqual(['jawOpen']);
    L.render({ ...view, transparent: true, gaze: { yaw: 0.2, pitch: 0.1 }, wrinkles: true, morphs: { jawOpen: 1 } });
    expect(h.scene.background).toBeNull();
    expect(h.calls).toContain('wrinkles {"jawOpen":1}');
    let m = meshes();
    const look = new THREE.Vector3(0, 0, 1).applyQuaternion(m['eye-L']!.quaternion);
    expect(look.x).toBeGreaterThan(0);
    expect(look.y).toBeGreaterThan(0);
    const eye = m['eye-L']!.material;
    L.render({ ...view, clayHair: true, clayMouth: true });
    m = meshes();
    expect(h.scene.background).not.toBeNull();
    expect(m['eye-L']!.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0); // straight ahead again
    expect(m['eye-L']!.material).toBe(eye);
    expect(new Set(['head', 'teeth', 'tongue', 'hair'].map((n) => m[n]!.material)).size).toBe(4);
    m['eye-L']!.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.01, 0, 0, 0.01, 0, 0], 3));
    m['eye-R']!.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.01, 0, 0, 0.01, 0, 0], 3));
    const [left, right] = L.eyeballs();
    expect(left.c[0]).toBeCloseTo(0.03);
    expect(left.r).toBeCloseTo(0.01);
    expect(right.c[0]).toBeCloseTo(-0.03);
  });

  it('casts pixels onto the model and measures the head', async () => {
    await L.load('/head');
    const [hit, miss] = L.raycast(view, [[50, 50], [0, 0]]);
    expect(hit[2]).toBeCloseTo(0);
    expect(miss).toBeNull();
    const [p, q] = L.skinPoints(view, [[50, 50], [0, 0]]);
    expect(p.slice(3)).toEqual([0, 0, 1]);
    expect(q).toBeNull();
    L.render(view);
    const stats = L.headStats();
    expect(stats).toMatchObject({ texW: 1000, texH: 1000, shells: 7 });
    expect(stats.beardLenMmMedian).toBeCloseTo(6);
    expect(stats.beardLenMmMax).toBeCloseTo(6);
    // a 0.2 m plane mapped across the whole 1000 px texture
    expect(stats.texelPerMm).toBeCloseTo(5);
    expect(L.eyes()).toEqual([0, 0.01, 0]);
    expect(L.vertices([0]).points[0][0]).toBeCloseTo(-0.1);
    expect(L.nearestVertices([[-0.09, 0.09, 0], null])).toEqual([0, -1]);
    expect(L.drawStats()).toEqual({ calls: 4, triangles: 12 });
  });
});

describe('likeness render page (skin shader)', () => {
  it('applies the client skin, ambient occlusion, oral material and site shadows, honouring ?off', async () => {
    const L = await page('?shading=site&off=ao&tier=mid');
    await L.load('/head');
    expect(h.calls).toEqual(expect.arrayContaining(['bake', 'eyes', 'beard mid', 'soft true', 'skin ao=false shadow=true', 'ao 0.8', 'follow', 'fit', 'shadows true']));
    await L.load('/head'); // reloading replaces the model
    L.render(view);
    expect((h.scene.children as THREE.Object3D[]).filter((o) => o.type === 'Group')).toHaveLength(1);
  });

  it('works without the detail texture, without site lights and before a model is loaded', async () => {
    h.detailFails = true;
    const L = await page('?shading=v2');
    expect(L.headStats()).toBeNull();
    expect(L.skinPoints(view, [[1, 1]])).toEqual([null]);
    expect(L.raycast(view, [[50, 50]])).toEqual([null]);
    await L.load('/head');
    expect(h.calls).toContain('skin ao=true shadow=false');
    expect(h.calls).not.toContain('fit');
    h.detailFails = false;
  });
});
