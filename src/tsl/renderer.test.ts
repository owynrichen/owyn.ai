import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchAo } from '../skin';
import { createGpu, TwinRenderer } from './renderer';

type Any = any;
const canvas = () => ({ style: {}, width: 1, height: 1, addEventListener() {}, removeEventListener() {} }) as unknown as HTMLCanvasElement;
const patched = () => {
  const m = new THREE.MeshStandardMaterial();
  patchAo(m);
  return m;
};

describe('TwinRenderer', () => {
  let drawn: Array<{ object: THREE.Object3D; material: Any; geometry: THREE.BufferGeometry }>;
  let r: TwinRenderer;
  const proto = WebGPURenderer.prototype as Any;
  const draw = (o: THREE.Mesh | THREE.Points) => ((r as Any).renderObject(o, null, null, o.geometry, o.material), drawn.at(-1)!);
  beforeEach(() => {
    drawn = [];
    vi.spyOn(proto, 'renderObject').mockImplementation(((object: Any, _s: Any, _c: Any, geometry: Any, material: Any) => void drawn.push({ object, geometry, material })) as Any);
    vi.spyOn(proto, 'render').mockImplementation(() => {});
    r = new TwinRenderer({ canvas: canvas() });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('draws a patched material with one twin that follows what the page sets on it', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), patched()), twin = draw(mesh).material;
    expect(twin.isNodeMaterial).toBe(true);
    mesh.material.opacity = 0.5;
    mesh.material.needsUpdate = true; // nothing that changes the program
    expect(draw(mesh).material).toBe(twin);
    expect(twin.opacity).toBe(0.5);
  });

  it('makes a new twin when the program changes, and drops it with the material', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), patched()), twin = draw(mesh).material;
    const gone = vi.fn();
    twin.addEventListener('dispose', gone);
    mesh.material.transparent = true;
    mesh.material.needsUpdate = true;
    const next = draw(mesh).material;
    expect(next).not.toBe(twin);
    expect(gone).toHaveBeenCalled();
    next.addEventListener('dispose', gone);
    mesh.material.dispose();
    expect(gone).toHaveBeenCalledTimes(2);
  });

  it('builds ahead for the lights as they are now, not as the last frame had them', async () => {
    const calls = (r.info as Any).calls;
    const build = vi.spyOn(proto, 'compileAsync').mockResolvedValue(undefined);
    await r.compileAsync(new THREE.Scene(), null as never);
    expect(build).toHaveBeenCalled();
    expect((r.info as Any).calls).toBe(calls + 1);
  });

  it('leaves alone what needs no twin', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    expect(draw(mesh).material).toBe(mesh.material);
  });

  it('counts frames, not the pictures drawn for one, and clears to the colour as it looks on screen', () => {
    const scene = new THREE.Scene(), grey = new THREE.Color(0.2, 0.2, 0.2);
    scene.background = grey;
    let seen = 0;
    vi.mocked(proto.render).mockImplementationOnce((s: Any) => {
      seen = s.background.r;
      r.render(new THREE.Scene(), null as never); // a room's own picture
    });
    r.render(scene, null as never);
    expect((r.info.render as Any).frame).toBe(1);
    expect(seen).toBeCloseTo(grey.clone().convertLinearToSRGB().r);
    expect(scene.background).toBe(grey);
  });

  it('tones and encodes a material for the screen, but not a shader that writes its own colours', () => {
    const out = (m: object, scene: object | null = null) => (r as Any).output('colour', m, scene);
    vi.spyOn(r, 'isOutputTarget', 'get').mockReturnValue(true);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    expect(out({ asIs: true })).toBe('colour');
    expect(out({ toneMapped: true })._toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(out({ toneMapped: false })._toneMapping).toBe(THREE.NoToneMapping);
    expect(out({ toneMapped: true, name: 'Background.material' }, { background: { colorSpace: THREE.SRGBColorSpace } })._toneMapping).toBe(THREE.NoToneMapping);
  });

  it('copies the canvas between frames', () => {
    const copy = vi.fn(), update = vi.fn();
    Object.assign(r, { _textures: { updateTexture: update } });
    Object.assign((r as Any).backend, { copyFramebufferToTexture: copy });
    const to = new THREE.FramebufferTexture(20, 10);
    r.copyFramebufferToTexture(to);
    expect(update).toHaveBeenCalled();
    expect(copy.mock.calls[0]![2]).toEqual({ x: 0, y: 0, z: 20, w: 10 });
  });

  it('passes on what goes wrong', async () => {
    vi.spyOn(proto, 'init').mockResolvedValue(undefined);
    vi.spyOn(proto, 'dispose').mockImplementation(() => {});
    vi.stubGlobal('document', { createElementNS: canvas });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const gpu = await createGpu('webgpu'), renderer = gpu.renderer as Any, heard: boolean[] = [];
    gpu.onFailure((_why, fatal) => heard.push(fatal));
    renderer.onError({ type: 'GPUValidationError', message: 'x' });
    renderer.onError({ type: 'GPUOutOfMemoryError', message: 'y' });
    renderer.onDeviceLost({ api: 'WebGPU', message: 'z' });
    gpu.fail();
    expect(heard).toEqual([false, true, true, true]);
    expect(gpu.makePmrem(gpu.renderer)).toBeTruthy();
    await gpu.initRectLights();
    await gpu.finished();
    const done = vi.fn(async () => {});
    renderer.backend.device = { queue: { onSubmittedWorkDone: done } };
    await gpu.finished();
    expect(done).toHaveBeenCalled();
  });

  it('refuses to be WebGPU in name only', async () => {
    vi.spyOn(proto, 'init').mockImplementation(async function (this: Any) { this.backend.isWebGLBackend = true; });
    vi.spyOn(proto, 'dispose').mockImplementation(() => {});
    vi.stubGlobal('document', { createElementNS: canvas });
    await expect(createGpu()).rejects.toThrow('no WebGPU');
    await expect(createGpu('webgl2')).resolves.toBeTruthy();
  });
});
