// Stand-ins for what needs a GPU (WebGLRenderer, PMREMGenerator) and for DOM APIs jsdom lacks. Everything else in
// tests is real three.js.
import * as THREE from 'three';

export class FakeRenderer {
  static last: FakeRenderer;
  domElement = document.createElement('canvas');
  outputColorSpace = '';
  toneMapping: THREE.ToneMapping = THREE.NoToneMapping;
  toneMappingExposure = 1;
  autoClear = false;
  shadowMap = { enabled: false, type: 0, needsUpdate: false, autoUpdate: true };
  info = { render: { calls: 3, triangles: 99, frame: 0 } };
  capabilities = { getMaxAnisotropy: () => 16 };
  pixelRatio = 1;
  size = [0, 0];
  target: THREE.WebGLRenderTarget | null = null;
  renders: Array<{ scene: THREE.Object3D; target: THREE.WebGLRenderTarget | null }> = [];
  loop: (() => void) | null = null;
  pixels = 128;
  constructor() {
    FakeRenderer.last = this;
  }
  setPixelRatio(r: number) {
    this.pixelRatio = r;
  }
  getPixelRatio() {
    return this.pixelRatio;
  }
  setClearColor() {}
  setSize(w: number, h: number) {
    this.size = [w, h];
  }
  getDrawingBufferSize(v: THREE.Vector2) {
    return v.set(this.size[0]!, this.size[1]!);
  }
  copies = 0;
  copyFramebufferToTexture() {
    this.copies++;
  }
  async compileAsync() {}
  setAnimationLoop(fn: () => void) {
    this.loop = fn;
  }
  getRenderTarget() {
    return this.target;
  }
  setRenderTarget(t: THREE.WebGLRenderTarget | null) {
    this.target = t;
  }
  render(scene: THREE.Object3D) {
    this.info.render.frame++;
    this.renders.push({ scene, target: this.target });
    if (this.renders.length > 50) this.renders.shift();
  }
  async readRenderTargetPixelsAsync(_t: unknown, _x: number, _y: number, _w: number, _h: number, out: Uint8Array) {
    out.fill(this.pixels);
  }
}

export class FakePMREM {
  fromScene() {
    return { texture: new THREE.Texture() };
  }
  fromEquirectangular(_t: THREE.Texture, target?: unknown) {
    return (target as { texture: THREE.Texture } | null) ?? { texture: new THREE.Texture(), dispose() {} };
  }
  dispose() {}
}

/** A renderer typed as three's, for code that takes one. */
export const fakeRenderer = () => new FakeRenderer() as unknown as THREE.WebGLRenderer & FakeRenderer;

/** A 2D context that records the calls made on it. */
export function fakeContext() {
  const calls: Array<[string, ...unknown[]]> = [];
  const store: Record<string, unknown> = {};
  const ctx = new Proxy(store, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === 'measureText') return (s: string) => ({ width: s.length * 6 });
      if (k === 'createLinearGradient') return () => ({ addColorStop: (...a: unknown[]) => calls.push(['addColorStop', ...a]) });
      return (...a: unknown[]) => void calls.push([k, ...a]);
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, of: (name: string) => calls.filter((c) => c[0] === name) };
}

/** Runs a material's onBeforeCompile on three's own shader for it, as the renderer would. */
export function compile(m: THREE.Material, lib: 'standard' | 'physical' | 'basic' = 'physical') {
  const src = lib === 'standard' ? THREE.ShaderLib.standard : THREE.ShaderLib[lib];
  const shader = { vertexShader: src.vertexShader, fragmentShader: src.fragmentShader, uniforms: {} as Record<string, THREE.IUniform> };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  return shader;
}
