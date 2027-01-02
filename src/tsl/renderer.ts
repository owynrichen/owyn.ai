// The page's renderer where the browser has WebGPU (docs/architecture/client.md "WebGPU port"): WebGPURenderer made to draw
// what WebGLRenderer draws. The scene keeps the materials the WebGL path builds; each is swapped for its node twin as it
// is drawn. Tone mapping and sRGB are written by the materials, as WebGL's are, not in a pass over a half-float picture:
// see-through hair and shadows then blend alike, backgrounds stay untoned, and that second (multisampled) picture is not
// held in memory.
import * as THREE from 'three';
import { context, renderOutput } from 'three/tsl';
import { PMREMGenerator, RectAreaLightNode, WebGPURenderer, type NodeBuilder } from 'three/webgpu';
import type { CameraEnvGpu } from '../camera/env-light';
import { cameraEnvGpu } from './camenv';
import { sprites } from './fire';
import { nodeMaterial } from './index';
import type { N } from './lighting';

/** what the page needs from a renderer that is not WebGLRenderer */
export type Gpu = {
  renderer: THREE.WebGLRenderer;
  makePmrem(renderer: THREE.WebGLRenderer): THREE.PMREMGenerator;
  cameraEnv: CameraEnvGpu;
  /** the rect-area lights' lookup tables */
  initRectLights(): Promise<void>;
  /** once the graphics chip has done all it was given so far */
  finished(): Promise<unknown>;
  /** hears of a lost device or full memory (fatal), or a complaint about a pipeline */
  onFailure(fn: (why: string, fatal: boolean) => void): void;
  /** as if the device were lost, for checks */
  fail(): void;
};

/** what a material's twin copies each time it is drawn: the page sets these without needsUpdate */
const LIVE = ['opacity', 'roughness', 'metalness', 'envMapIntensity', 'emissiveIntensity', 'clearcoat', 'clearcoatRoughness', 'side', 'map', 'visible'] as const;

/** a change of this is a change of program */
function program(m: THREE.Material) {
  const maps = Object.entries(m).filter(([, v]) => (v as THREE.Texture | null)?.isTexture).map(([k]) => k);
  return [m.customProgramCacheKey(), JSON.stringify(m.defines ?? {}), m.side, m.transparent, m.alphaTest > 0, m.alphaToCoverage, m.vertexColors, m.blending, m.depthWrite, m.depthTest, maps].join('|');
}

type Twin = { material: THREE.Material; version: number; program: string };

export class TwinRenderer extends WebGPURenderer {
  readonly capabilities = { getMaxAnisotropy: () => this.getMaxAnisotropy() };
  private twins = new WeakMap<THREE.Material, Twin>();
  private quads = new WeakMap<THREE.Object3D, THREE.Mesh>();
  private nested = 0;
  private toned: THREE.ToneMapping | null = null;
  private plain = new THREE.Color();

  constructor(parameters: ConstructorParameters<typeof WebGPURenderer>[0]) {
    super(parameters);
    this.contextNode = (context as N)({ getOutput: (output: N, builder: NodeBuilder) => this.output(output, (builder as N).material, (builder as N).scene) });
    // WebGLRenderer's frame count, which what runs once a frame goes by (src/hair.ts, src/eyes.ts)
    Object.assign(this.info.render, { frame: 0 });
  }

  override get needsFrameBufferTarget() {
    return false;
  }

  /** as WebGL's <tonemapping_fragment> and <colorspace_fragment>; ShaderMaterials write what they mean, untouched */
  private output(output: N, m: THREE.Material & { asIs?: boolean }, scene: THREE.Scene | null) {
    if (!this.isOutputTarget || m.asIs) return output;
    const background = m.name === 'Background.material' && (scene?.background as THREE.Texture | null);
    const plain = !m.toneMapped || (background && background.colorSpace === THREE.SRGBColorSpace);
    const out = (renderOutput as N)(output, plain ? THREE.NoToneMapping : this.toneMapping, this.outputColorSpace);
    out.premultipliedAlpha = m.premultipliedAlpha;
    return out;
  }

  private twin(m: THREE.Material): THREE.Material {
    if ((m as N).isNodeMaterial) return m;
    let t = this.twins.get(m);
    if (t && t.version !== m.version) {
      const now = program(m);
      if (now === t.program) t.version = m.version;
      else {
        t.material.dispose();
        t = undefined;
      }
    }
    if (!t) {
      const known = this.twins.has(m), material = nodeMaterial(m);
      t = { material, version: m.version, program: program(m) };
      this.twins.set(m, t);
      if ((m as THREE.ShaderMaterial).isShaderMaterial) Object.assign(material, { asIs: true });
      if (!known) m.addEventListener('dispose', () => this.forget(m));
    }
    if (t.material !== m) for (const k of LIVE) if (k in m && (t.material as N)[k] !== (m as N)[k]) (t.material as N)[k] = (m as N)[k];
    return t.material;
  }

  private forget(m: THREE.Material) {
    const t = this.twins.get(m);
    if (t && t.material !== m) t.material.dispose();
    this.twins.delete(m);
  }

  /** WebGPU's points are a pixel wide: a quad each, in the points' place */
  private quad(points: THREE.Points) {
    let q = this.quads.get(points);
    if (!q) {
      q = sprites(points, (c) => c);
      Object.assign(q.material, { asIs: true });
      q.matrixAutoUpdate = q.matrixWorldAutoUpdate = false;
      this.quads.set(points, q);
      (points.material as THREE.Material).addEventListener('dispose', () => {
        q!.geometry.dispose();
        (q!.material as THREE.Material).dispose();
        this.quads.delete(points);
      });
    }
    q.matrixWorld.copy(points.matrixWorld);
    return q;
  }

  override renderObject(object: THREE.Object3D, scene: THREE.Scene, camera: THREE.Camera, geometry: THREE.BufferGeometry, material: THREE.Material, ...rest: N[]) {
    if ((object as THREE.Points).isPoints && material.userData.points) {
      const q = this.quad(object as THREE.Points);
      return (super.renderObject as N)(q, scene, camera, q.geometry, q.material, ...rest);
    }
    return (super.renderObject as N)(object, scene, camera, geometry, this.twin(material), ...rest);
  }

  /**
   * three keeps the lights' and the surroundings' part of a program's key until the next render call, so after a change of
   * them it built what the last frame would have needed, and the next frame built everything again, at once. Counted as a
   * call, it looks again.
   */
  override compileAsync(...args: Parameters<WebGPURenderer['compileAsync']>) {
    (this.info as N).calls++;
    return super.compileAsync(...args);
  }

  override render(scene: THREE.Object3D, camera: THREE.Camera) {
    if (this.toned !== this.toneMapping) {
      this.toned = this.toneMapping;
      (this.contextNode as N).needsUpdate = true;
    }
    if (!this.nested) (this.info.render as { frame?: number }).frame!++;
    // a plain colour is a clear, which no material encodes
    const s = scene as THREE.Scene, colour = !this.getRenderTarget() && (s.background as THREE.Color | null)?.isColor ? (s.background as THREE.Color) : null;
    if (colour) s.background = this.plain.copy(colour).convertLinearToSRGB();
    this.nested++;
    try {
      super.render(scene, camera);
    } finally {
      this.nested--;
      if (colour) s.background = colour;
    }
  }

  /** between frames there is no context to copy from in three, which expects its own output target there */
  override copyFramebufferToTexture(to: THREE.FramebufferTexture) {
    const r = this as N;
    if (r._currentRenderContext || this.getRenderTarget()) return super.copyFramebufferToTexture(to);
    r._textures.updateTexture(to, {});
    r.backend.copyFramebufferToTexture(to, this.canvasContext, { x: 0, y: 0, z: to.image.width, w: to.image.height });
  }
  private canvasContext = { renderTarget: null };
}

/** Throws where WebGPU can't be used. `backend: 'webgl2'` is for the parity tool. */
export async function createGpu(backend: 'webgpu' | 'webgl2' = 'webgpu'): Promise<Gpu> {
  const r = new TwinRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', forceWebGL: backend === 'webgl2' });
  await r.init();
  if (backend === 'webgpu' && (r.backend as N).isWebGLBackend) {
    r.dispose();
    throw new Error('no WebGPU adapter');
  }
  const renderer = r as unknown as THREE.WebGLRenderer;
  let failed: (why: string, fatal: boolean) => void = () => {};
  const lost = r.onDeviceLost.bind(r);
  r.onDeviceLost = (info: N) => {
    lost(info);
    failed(`device lost: ${info.message}`, true);
  };
  const broke = r.onError.bind(r);
  r.onError = (info: N) => {
    broke(info);
    failed(`${info.type}: ${info.message}`, info.type === 'GPUOutOfMemoryError');
  };
  return {
    renderer,
    makePmrem: (x) => new PMREMGenerator(x as never) as unknown as THREE.PMREMGenerator,
    cameraEnv: cameraEnvGpu(renderer),
    async initRectLights() {
      const { RectAreaLightTexturesLib } = await import('three/examples/jsm/lights/RectAreaLightTexturesLib.js');
      RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init() as never);
    },
    finished: async () => (r.backend as N).device?.queue.onSubmittedWorkDone(),
    onFailure: (fn) => void (failed = fn),
    fail: () => failed('device lost: a check', true),
  };
}
