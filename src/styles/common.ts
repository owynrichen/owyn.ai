// What every style shares: the finished picture copied back from the canvas (so it keeps its MSAA, see-through blending
// and untoned background), full-screen passes over it, the backdrop under a transparent canvas, the face mask and noise.
import * as THREE from 'three';
import type { Ellipse, StyleMask } from '../style-control';

type Uniforms = Record<string, THREE.IUniform>;

export const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * The picture as the visitor sees it: the canvas over the CSS backdrop (src/styles.css `.backdrop`). And the mask:
 * how much a pixel belongs to the face, and to the eyes or mouth.
 */
export const PICTURE = /* glsl */ `
uniform sampler2D tScene;
uniform vec3 uBg0, uBg1;
uniform vec2 uSize;
uniform float uFaceWeight;
uniform vec4 uFace, uEyeL, uEyeR, uMouth;
vec3 backdrop(vec2 p) {
  float d = length((p - vec2(0.5, 0.58)) / vec2(0.7, 0.6));
  vec3 mid = vec3(0.043, 0.039, 0.035);
  return d < 0.55 ? mix(uBg1, mid, d / 0.55) : mix(mid, uBg0, clamp((d - 0.55) / 0.45, 0.0, 1.0));
}
vec3 picture(vec2 p) {
  vec4 c = texture2D(tScene, p);
  return c.rgb + backdrop(p) * (1.0 - c.a);
}
float oval(vec4 e, vec2 p, float soft) {
  vec2 d = (p - e.xy) * vec2(uSize.x / uSize.y, 1.0) / max(e.zw, vec2(1e-4));
  return (1.0 - smoothstep(1.0 - soft, 1.0 + soft, length(d))) * uFaceWeight;
}
float faceMask(vec2 p) { return oval(uFace, p, 0.35); }
float featureMask(vec2 p) { return max(max(oval(uEyeL, p, 0.6), oval(uEyeR, p, 0.6)), oval(uMouth, p, 0.55)); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// a cross-fade that also holds over the CSS backdrop behind a transparent canvas
vec4 faded(vec2 p, vec3 c, float k) {
  vec4 was = texture2D(tScene, p);
  return vec4(mix(was.rgb, clamp(c, 0.0, 1.0), k), mix(was.a, 1.0, k));
}
`;

/** `twin`: its name in src/tsl/styles.ts, which draws it on WebGPU */
export function pass(twin: string, fragmentShader: string, uniforms: Uniforms, defines: Record<string, string | number> = {}) {
  return new THREE.ShaderMaterial({ userData: { stylePass: twin }, vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
}

export function target(type: THREE.TextureDataType = THREE.UnsignedByteType) {
  return new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
}

/** a target at a size, resized only when it differs */
export const fit = (t: THREE.WebGLRenderTarget, w: number, h: number) => (t.width !== w || t.height !== h) && t.setSize(w, h);

/** Fixed noise from a seeded generator (not a shader hash, which differs from GPU to GPU), smoothed once so it tiles. */
export function noiseTexture(size = 128, seed = 7) {
  let s = seed;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(next() * 256);
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const colour = (name: string, fallback: string) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  // as written, not converted: the passes work on the screen's own values
  return new THREE.Vector3(...[1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255) as [number, number, number]);
};

export class Screen {
  private quad = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(new THREE.PlaneGeometry(2, 2));
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private size = new THREE.Vector2();
  private scene = new THREE.FramebufferTexture(1, 1);
  readonly picture: Uniforms = {
    tScene: { value: this.scene },
    uBg0: { value: colour('--bg0', '#050506') },
    uBg1: { value: colour('--bg1', '#1b1511') },
    uSize: { value: new THREE.Vector2(1, 1) },
    uFaceWeight: { value: 0 },
    uFace: { value: new THREE.Vector4() },
    uEyeL: { value: new THREE.Vector4() },
    uEyeR: { value: new THREE.Vector4() },
    uMouth: { value: new THREE.Vector4() },
  };

  constructor(readonly renderer: THREE.WebGLRenderer) {}

  /** copies what was just drawn; returns the canvas size in pixels */
  grab(mask: StyleMask): THREE.Vector2 {
    const size = this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, size.x), h = Math.max(1, size.y);
    const have = this.scene.image as { width: number; height: number };
    if (have.width !== w || have.height !== h) {
      this.scene.dispose();
      this.scene = new THREE.FramebufferTexture(w, h);
      this.scene.minFilter = this.scene.magFilter = THREE.LinearFilter;
    }
    this.renderer.copyFramebufferToTexture(this.scene);
    const u = this.picture;
    u.tScene!.value = this.scene;
    (u.uSize!.value as THREE.Vector2).set(w, h);
    u.uFaceWeight!.value = mask.weight;
    const set = (key: string, e: Ellipse) => (u[key]!.value as THREE.Vector4).set(...e);
    set('uFace', mask.face);
    set('uEyeL', mask.eyeL);
    set('uEyeR', mask.eyeR);
    set('uMouth', mask.mouth);
    return size;
  }

  /** a pass into a target (null: the canvas) */
  draw(material: THREE.ShaderMaterial, into: THREE.WebGLRenderTarget | null) {
    this.renderer.setRenderTarget(into);
    this.quad.material = material;
    this.renderer.render(this.quad, this.camera);
    this.renderer.setRenderTarget(null);
  }

  /** its shaders, before the fade starts */
  async compile(materials: THREE.ShaderMaterial[]) {
    for (const m of materials) {
      this.quad.material = m;
      await this.renderer.compileAsync(this.quad, this.camera);
    }
  }

  dispose() {
    this.scene.dispose();
    this.quad.geometry.dispose();
  }
}
