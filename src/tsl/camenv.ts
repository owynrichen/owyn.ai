// The camera-lit environment's passes (src/camera/env-light.ts) in TSL, and what else differs under WebGPURenderer: the
// cube target, the PMREM generator and reading a target back. Keep the passes in step with the GLSL.
import { HalfFloatType, LinearFilter, Texture } from 'three';
import type * as THREE from 'three';
import {
  clamp, cos, cubeTexture, dot, float, max, mix, positionGeometry, pow, sin, smoothstep, sqrt, texture, uniform,
  uv, vec2, vec3, vec4,
} from 'three/tsl';
import { CubeRenderTarget, MeshBasicNodeMaterial, PMREMGenerator } from 'three/webgpu';
import type { CameraEnvGpu } from '../camera/env-light';
import type { N } from './lighting';

type Uniforms = Record<string, THREE.IUniform>;
const live = (u: THREE.IUniform) => (uniform(u.value as N) as N).onRenderUpdate(() => u.value);
/** a texture uniform: the targets swap and the camera's video changes */
const sampler = (u: THREE.IUniform, at: N) => (texture(u.value as THREE.Texture, at) as N).onRenderUpdate(() => u.value);

const PASSES: Record<'down' | 'mean' | 'env' | 'thumb', (u: Uniforms, vUv: N) => N> = {
  // video -> 32x24 box-filtered, linear
  down(u, vUv) {
    const texel = live(u.texel!);
    let c = vec3(0) as N;
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) c = c.add((sampler(u.map!, vUv.add(vec2(x - 1.5, y - 1.5).mul(texel).mul(0.25))) as N).rgb);
    // u.map: a plain texture of the video (`frames`): a VideoTexture reads black in these passes on the WebGPU backend
    return pow(c.div(16), vec3(2.2)) as N;
  },
  // 32x24 -> 1x1 mean, stored as sqrt
  mean(u) {
    let c = vec3(0) as N;
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) c = c.add((sampler(u.map!, vec2((x + 0.5) / 8, (y + 0.5) / 8) as N) as N).rgb);
    return sqrt(c.div(64)) as N;
  },
  env(u, vUv) {
    const phi = vUv.x.sub(0.5).mul(2 * Math.PI) as N, theta = vUv.y.sub(0.5).mul(Math.PI) as N;
    const d = vec3((cos(theta) as N).mul(cos(phi)), sin(theta), (cos(theta) as N).mul(sin(phi))) as N;
    const z = max(d.z, 1e-3) as N;
    const across = float(0.5).sub(d.x.div(z).div(live(u.tx!).mul(2))) as N;
    const at = live(u.flipX!).lessThan(0.5).select(float(1).sub(across), across) as N;
    const down = float(0.5).sub(d.y.div(z).div(live(u.ty!).mul(2))) as N;
    const w = smoothstep(0, 0.42, d.z) as N;
    const stored = (sampler(u.meanTex!, vec2(0.5) as N) as N).rgb as N;
    const m = stored.mul(stored) as N;
    const lum = max(dot(m, vec3(0.2126, 0.7152, 0.0722)), 1e-4) as N;
    const clampTo = live(u.gainClamp!);
    const gain = clamp(live(u.target!).div(lum), clampTo.x, clampTo.y) as N;
    const maxWb = live(u.maxWb!);
    const wb = clamp(lum.div(max(m, vec3(1e-4))), float(1).div(maxWb), maxWb) as N;
    const k = gain.mul(wb.sub(1).mul(live(u.wbAmount!)).add(1)) as N;
    const uvCam = vec2(clamp(at, 0, 1), float(1).sub(clamp(down, 0, 1))) as N;
    const step = vec2(1.5 / 32, 1.5 / 24) as N;
    let blurred = vec3(0) as N;
    for (let y = -1; y <= 1; y++)
      for (let x = -1; x <= 1; x++) blurred = blurred.add((sampler(u.small!, clamp(uvCam.add(vec2(x, y).mul(step)), 0, 1) as N) as N).rgb);
    const cam = blurred.div(9).mul(k) as N;
    const back = m.mul(k).mul(0.35) as N;
    const camEnv = mix(back, cam, w) as N;
    // (upside down as the node renderers hand the cube camera's target over)
    const s = (cubeTexture(u.studio!.value as THREE.CubeTexture, vec3(d.x, d.y.negate(), d.z)) as N).rgb as N;
    const sw = live(u.strength!).mul(mix(0.4, 1, w)) as N;
    const c = (mix(s, camEnv, sw) as N).add(max(s.sub(1), 0).mul(sw)) as N;
    return mix((sampler(u.prev!, vUv) as N).rgb, c, live(u.alpha!)) as N;
  },
  thumb(u, vUv) {
    const c = (sampler(u.map!, vUv) as N).rgb as N;
    return pow(c.div(c.add(1)), vec3(1 / 2.2)) as N;
  },
};

/** Built at a pass's first use, when its textures are there. */
function twin(m: THREE.ShaderMaterial) {
  const out = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, fog: false, toneMapped: false });
  out.vertexNode = vec4((positionGeometry as N).xy, 0, 1) as N;
  out.colorNode = PASSES[m.userData.envPass as keyof typeof PASSES](m.uniforms, uv() as N);
  return out;
}

/** The pass as it samples the video: through a plain texture of the same element, copied afresh each time. */
function frames(m: THREE.ShaderMaterial, copies: WeakMap<THREE.Texture, THREE.Texture>) {
  const video = m.uniforms.map!.value as THREE.VideoTexture;
  let copy = copies.get(video);
  if (!copy) {
    copy = new Texture(video.image as HTMLVideoElement);
    copy.generateMipmaps = false;
    copy.minFilter = LinearFilter;
    copies.set(video, copy);
    video.addEventListener('dispose', () => copy!.dispose());
  }
  copy.needsUpdate = true;
  return copy;
}

export function cameraEnvGpu(renderer: THREE.WebGLRenderer): CameraEnvGpu {
  const onWebGPU = () => !(renderer as unknown as { backend: { isWebGLBackend?: boolean } }).backend.isWebGLBackend;
  const made = new WeakMap<THREE.ShaderMaterial, THREE.Material>();
  const copies = new WeakMap<THREE.Texture, THREE.Texture>();
  const map = { value: null as THREE.Texture | null };
  return {
    material: (m) => {
      // (the WebGL2 backend is the other way about: the plain texture is black there)
      const down = m.userData.envPass === 'down' && onWebGPU();
      if (down) map.value = frames(m, copies);
      return made.get(m) ?? made.set(m, twin(down ? ({ userData: m.userData, uniforms: { ...m.uniforms, map } } as unknown as THREE.ShaderMaterial) : m)).get(m)!;
    },
    cube: (size) => new CubeRenderTarget(size, { type: HalfFloatType }) as unknown as THREE.WebGLCubeRenderTarget,
    pmrem: (renderer) => new PMREMGenerator(renderer as never) as unknown as THREE.PMREMGenerator,
    async read(_, target, width, height, out) {
      const r = renderer as unknown as { readRenderTargetPixelsAsync(t: unknown, x: number, y: number, w: number, h: number): Promise<Uint8Array> };
      const got = await r.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      // WebGPU reads top row first, in rows padded to 256 bytes
      const top = onWebGPU(), row = width * 4, pitch = top ? Math.ceil(row / 256) * 256 : row;
      for (let y = 0; y < height; y++) out.set(got.subarray((top ? height - 1 - y : y) * pitch, (top ? height - 1 - y : y) * pitch + row), y * row);
    },
  };
}
