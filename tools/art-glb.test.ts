import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from './test/run';

// stand-ins for gltf-transform and meshoptimizer, which are not repo dependencies
const g = (globalThis as any).__gltf = { doc: null as any, written: [] as string[], disposed: [] as string[] };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-glb-'));
const pkg = (name: string, body: string) => {
  const dir = path.join(tmp, 'node_modules', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, type: 'module', main: 'index.mjs' }));
  fs.writeFileSync(path.join(dir, 'index.mjs'), body);
};
beforeAll(() => {
  fs.writeFileSync(path.join(tmp, 'package.json'), '{}');
  pkg('@gltf-transform/core', `export class NodeIO {
    registerExtensions() { return this; } registerDependencies() { return this; }
    async read() { return globalThis.__gltf.doc; }
    async write(f) { globalThis.__gltf.written.push(f); }
  }`);
  pkg('@gltf-transform/extensions', 'export const ALL_EXTENSIONS = [];');
  pkg('@gltf-transform/functions', 'export const prune = () => "prune"; export const weld = () => "weld"; export const meshopt = () => "meshopt";');
  pkg('meshoptimizer', 'export const MeshoptDecoder = { ready: Promise.resolve() }; export const MeshoptEncoder = { ready: Promise.resolve() };');
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  delete (globalThis as any).__gltf;
  vi.unstubAllEnvs();
});

const named = (name: string) => ({
  name,
  getName() {
    return this.name;
  },
  setName(n: string) {
    this.name = n;
  },
});
const material = (name: string) => {
  const m: any = { ...named(name), mode: 'BLEND', setAlphaMode: (v: string) => ((m.mode = v), m), setAlphaCutoff: (v: number) => ((m.cutoff = v), m), setDoubleSided: (v: boolean) => ((m.double = v), m) };
  return m;
};
const mesh = (name: string, targetNames?: string[], indices: number | null = 30) => ({
  ...named(name),
  getExtras: () => (targetNames ? { targetNames } : {}),
  listPrimitives: () => [{ getIndices: () => (indices === null ? null : { getCount: () => indices }) }],
});
function doc(meshes: any[], scenes = ['other', 'Head']) {
  const list = scenes.map((n) => ({ ...named(n), dispose: () => void g.disposed.push(n) }));
  const root = {
    listScenes: () => list,
    setDefaultScene: vi.fn(),
    listNodes: () => [named('head-owyn-a2-eye-L.001')],
    listMeshes: () => meshes,
    listMaterials: () => [material('x-hair.002'), material('x-skin')],
  };
  const materials = root.listMaterials();
  root.listMaterials = () => materials;
  return { getRoot: () => root, transform: vi.fn(async () => {}), root, materials };
}
const run = (...args: string[]) => runScript(() => import('./art-glb.mjs' as string), args);
const targets = 'browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft cheekSquintRight eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight eyeLookInLeft eyeLookInRight eyeLookOutLeft eyeLookOutRight eyeLookUpLeft eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight jawForward jawLeft jawOpen jawRight mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight mouthPressLeft mouthPressRight mouthPucker mouthRight mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight mouthStretchLeft mouthStretchRight mouthUpperUpLeft mouthUpperUpRight noseSneerLeft noseSneerRight tongueOut'
  .split(' ')
  .concat('sil PP FF TH DD kk CH SS nn RR aa E I O U'.split(' ').map((v) => `viseme_${v}`));

beforeEach(() => {
  g.written.length = g.disposed.length = 0;
  vi.stubEnv('GLTF_TRANSFORM_DIR', tmp);
});

vi.mock('node:child_process', () => ({ execFileSync: (...a: any[]) => void g.written.push(a[1].at(-1)) }));

describe('art-glb', () => {
  it('room compresses the mesh and converts the atlas', async () => {
    const d = (g.doc = doc([mesh('room')]));
    const r = await run('room', 'share/studio', 'public/x');
    expect(r.code).toBe(0);
    expect(d.transform).toHaveBeenCalledWith('weld', 'meshopt');
    expect(g.written).toEqual(['public/x.glb', 'public/x.webp']);
  });

  it('fix keeps one scene, strips Blender suffixes and alpha-tests the hair', async () => {
    const d = (g.doc = doc([mesh('head-owyn-a2-head.001')]));
    const r = await run('fix', 'in.glb', 'out.glb', 'Head');
    expect(r.code).toBe(0);
    expect(g.disposed).toEqual(['other']);
    expect(g.written).toEqual(['out.glb']);
    expect(d.root.listMeshes()[0].getName()).toBe('head');
    expect(d.materials[0]).toMatchObject({ mode: 'MASK', cutoff: 0.4, double: true });
    expect(d.materials[1].mode).toBe('BLEND');
    expect(d.transform).toHaveBeenCalledWith('prune');
  });

  it('fix strips an id that ends in its option', async () => {
    const d = (g.doc = doc([mesh('head-owyn-b18-eyes-eye-L'), mesh('head-owyn-b18-facial-hair')]));
    await run('fix', 'in.glb', 'out.glb');
    expect(d.root.listMeshes().map((m: { getName(): string }) => m.getName())).toEqual(['eye-L', 'facial-hair']);
  });

  it('fix falls back to the first scene', async () => {
    g.doc = doc([]);
    await run('fix', 'in.glb', 'out.glb');
    expect(g.disposed).toEqual(['Head']);
  });

  it('check passes a head with all 67 targets and notes missing optional keys', async () => {
    g.doc = doc([mesh('head', targets), mesh('hair', undefined, null)]);
    const r = await run('check', 'f.glb');
    expect(r.code).toBe(0);
    expect(r.out).toContain('head: 10 tris, 67 targets');
    expect(r.out).toContain('hair: 0 tris');
    expect(r.out).toContain('note: no lip-sync channel keys: lipRound');
    expect(r.out).toContain('no upper-face rig');
    expect(r.out).toContain('OK: head has all 52 ARKit + 15 viseme targets');
  });

  it('check reports all optional keys as present', async () => {
    g.doc = doc([mesh('head', [...targets, ...'lipRound lipSpread lipClosed lipSeal lipTuck lipFlare lipUpperUp lipLowerDown tongueTipUp tongueTipForward tongueBack corrWorry corrSmileSquintLeft corrSmileSquintRight'.split(' ')])]);
    const r = await run('check', 'f.glb');
    expect(r.out).toContain('lip-sync channel keys: all present');
    expect(r.out).toContain('upper-face rig keys: all present');
    expect(r.out).toContain('note: no expression keys (expr_keys.py, grin_keys.py): noseFlareLeft');
  });

  it.each([[[mesh('head', targets.slice(1))], 'MISSING browDownLeft'], [[mesh('head')], '0 targets'], [[mesh('hair', targets)], 'FAIL']])('check fails %#', async (meshes, text) => {
    g.doc = doc(meshes);
    const r = await run('check', 'f.glb');
    expect(r.code).toBe(1);
    expect(r.out).toContain(text);
  });

  it('exits 2 without GLTF_TRANSFORM_DIR or a known command', async () => {
    g.doc = doc([]);
    expect((await run('what', 'f.glb')).code).toBe(2);
    vi.stubEnv('GLTF_TRANSFORM_DIR', '');
    const r = await run('check', 'f.glb');
    expect(r.code).toBe(2);
    expect(r.err).toContain('set GLTF_TRANSFORM_DIR');
  });
});
