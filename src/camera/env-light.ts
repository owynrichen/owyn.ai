// Camera-lit environment: the webcam image becomes a small, heavily blurred environment map that lights Owyn's face
// (ambient, fill and reflections) on top of the v2 portrait rig. All on the GPU, on this device: the <video> is drawn
// into tiny render targets, mapped onto the front hemisphere of an equirect (the camera sees what's in front of him),
// blended with the procedural studio (which keeps the key softbox, i.e. the catchlight, and the rims behind),
// smoothed over time and PMREM-filtered 1-2 times a second. Nothing is read back except a 1x1 mean colour (to tint
// the key and fill) and, in the debug window only, a 64x32 thumbnail. Maths: env-math.ts.
import * as THREE from 'three';
import { DEFAULT_NORMALISE, normaliseGain, smoothAlpha, tintToward, type Normalise, type RGB } from './env-math';

/** what differs under WebGPURenderer (src/tsl/camenv.ts) */
export type CameraEnvGpu = {
  material(m: THREE.ShaderMaterial): THREE.Material;
  cube(size: number): THREE.WebGLCubeRenderTarget;
  pmrem(renderer: THREE.WebGLRenderer): THREE.PMREMGenerator;
  /** the target's bytes into `out`, bottom row first as WebGL reads them */
  read(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, width: number, height: number, out: Uint8Array): Promise<void>;
};

export type CameraEnvHost = {
  gpu?: CameraEnvGpu;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** the procedural studio scene the base environment was made from */
  studio: () => THREE.Scene;
  baseEnv: THREE.Texture;
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
};

export type CameraEnvOptions = {
  /** 0..1, how much the camera env replaces the studio env in front of Owyn */
  strength: number;
  /** updates per second */
  hz: number;
  /** equirect width (height = width / 2) */
  width: number;
  /** temporal smoothing time constant, seconds */
  tau: number;
  /** tint of the key / fill toward the room's mean colour */
  keyTint: number;
  fillTint: number;
  normalise: Normalise;
};

export const DEFAULT_CAMERA_ENV: CameraEnvOptions = { strength: 0.75, hz: 2, width: 128, tau: 1.2, keyTint: 0.12, fillTint: 0.35, normalise: DEFAULT_NORMALISE };

export type CameraEnvStats = { on: boolean; updates: number; ms: number; mean: RGB; gain: RGB };

const VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// video -> 32x24 box-filtered, linear
const DOWN = /* glsl */ `
uniform sampler2D map; uniform vec2 texel; varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) c += texture2D(map, vUv + (vec2(x, y) - 1.5) * texel * 0.25).rgb;
  gl_FragColor = vec4(pow(c / 16.0, vec3(2.2)), 1.0); // sRGB video -> linear
}`;

// 32x24 -> 1x1 mean, stored as sqrt for 8-bit precision
const MEAN = /* glsl */ `
uniform sampler2D map; varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) c += texture2D(map, (vec2(x, y) + 0.5) / 8.0).rgb;
  gl_FragColor = vec4(sqrt(c / 64.0), 1.0);
}`;

// equirect: camera on the front hemisphere (env-math dirToCamera), normalised, blended with the studio, smoothed
const ENV = /* glsl */ `
#define PI 3.141592653589793
uniform sampler2D small; uniform sampler2D meanTex; uniform samplerCube studio; uniform sampler2D prev;
uniform float tx; uniform float ty; uniform float flipX; uniform float strength; uniform float alpha;
uniform float target; uniform vec2 gainClamp; uniform float wbAmount; uniform float maxWb;
varying vec2 vUv;
vec3 blurred(vec2 uv) {
  vec2 t = 1.0 / vec2(32.0, 24.0);
  vec3 c = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture2D(small, clamp(uv + vec2(x, y) * t * 1.5, 0.0, 1.0)).rgb;
  return c / 9.0;
}
void main() {
  float phi = (vUv.x - 0.5) * 2.0 * PI;
  float theta = (vUv.y - 0.5) * PI;
  vec3 d = vec3(cos(theta) * cos(phi), sin(theta), cos(theta) * sin(phi));
  float z = max(d.z, 1e-3);
  float u = 0.5 - d.x / z / (2.0 * tx);
  if (flipX < 0.5) u = 1.0 - u;
  float v = 0.5 - d.y / z / (2.0 * ty);
  float w = smoothstep(0.0, 0.42, d.z);
  vec3 m = texture2D(meanTex, vec2(0.5)).rgb; m *= m;
  float lum = max(dot(m, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
  float gain = clamp(target / lum, gainClamp.x, gainClamp.y);
  vec3 wb = clamp(lum / max(m, vec3(1e-4)), 1.0 / maxWb, maxWb);
  vec3 k = gain * (1.0 + (wb - 1.0) * wbAmount);
  // texture rows: v = 0 is the image top, render targets have v = 0 at the bottom
  vec3 cam = blurred(vec2(clamp(u, 0.0, 1.0), 1.0 - clamp(v, 0.0, 1.0))) * k;
  vec3 back = m * k * 0.35; // behind him: the room's average, darker
  vec3 camEnv = mix(back, cam, w);
  vec3 s = textureCube(studio, d).rgb;
  float sw = strength * mix(0.4, 1.0, w);
  // keep the studio's HDR panels (the key softbox is the catchlight) on top of the room
  vec3 c = mix(s, camEnv, sw) + max(s - 1.0, 0.0) * sw;
  gl_FragColor = vec4(mix(texture2D(prev, vUv).rgb, c, alpha), 1.0);
}`;

// debug thumbnail: tone-mapped sRGB bytes
const THUMB = /* glsl */ `
uniform sampler2D map; varying vec2 vUv;
void main() { vec3 c = texture2D(map, vUv).rgb; c = c / (1.0 + c); gl_FragColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0); }`;

export class CameraEnvLight {
  readonly opts: CameraEnvOptions;
  private video: THREE.VideoTexture | null = null;
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.Material>;
  private quadScene = new THREE.Scene();
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private small: THREE.WebGLRenderTarget;
  private meanRT: THREE.WebGLRenderTarget;
  private acc: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private thumbRT: THREE.WebGLRenderTarget;
  private studioCube: THREE.WebGLCubeRenderTarget;
  private pmrem: THREE.PMREMGenerator;
  private pmremRT: THREE.WebGLRenderTarget | null = null;
  private mats: Record<'down' | 'mean' | 'env' | 'thumb', THREE.ShaderMaterial>;
  private lastAt = 0;
  private first = true;
  private reading = false;
  private keyBase: THREE.Color;
  private fillBase: THREE.Color;
  private baseIntensity: number;
  private baseRotation = 0;
  private mean: RGB = [0, 0, 0];
  private stats_: CameraEnvStats = { on: false, updates: 0, ms: 0, mean: [0, 0, 0], gain: [1, 1, 1] };
  enabled = false;
  /** camera image geometry, kept in sync with the look-at config */
  hfovDeg = 60;
  aspect = 4 / 3;
  flipX = true;
  /** last debug thumbnail (64x32 RGBA), refreshed only while `wantThumb` */
  thumb: ImageData | null = null;
  wantThumb = false;

  constructor(
    private host: CameraEnvHost,
    opts: Partial<CameraEnvOptions> = {},
  ) {
    this.opts = { ...DEFAULT_CAMERA_ENV, ...opts };
    const { renderer } = host;
    const half = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    this.small = new THREE.WebGLRenderTarget(32, 24, half);
    this.meanRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const w = this.opts.width;
    this.acc = [new THREE.WebGLRenderTarget(w, w / 2, half), new THREE.WebGLRenderTarget(w, w / 2, half)];
    for (const t of this.acc) t.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.thumbRT = new THREE.WebGLRenderTarget(64, 32, { depthBuffer: false });
    // the studio as a cube, rendered once, so the blend can keep its key softbox and rims
    this.studioCube = host.gpu ? host.gpu.cube(64) : new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType });
    const studio = host.studio();
    new THREE.CubeCamera(0.1, 100, this.studioCube).update(renderer, studio);
    studio.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    this.pmrem = host.gpu ? host.gpu.pmrem(renderer) : new THREE.PMREMGenerator(renderer);
    const mat = (pass: 'down' | 'mean' | 'env' | 'thumb', fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, userData: { envPass: pass } });
    const n = this.opts.normalise;
    this.mats = {
      down: mat('down', DOWN, { map: { value: null }, texel: { value: new THREE.Vector2(1 / 32, 1 / 24) } }),
      mean: mat('mean', MEAN, { map: { value: this.small.texture } }),
      env: mat('env', ENV, {
        small: { value: this.small.texture },
        meanTex: { value: this.meanRT.texture },
        studio: { value: this.studioCube.texture },
        prev: { value: null },
        tx: { value: 0.5 },
        ty: { value: 0.5 },
        flipX: { value: 1 },
        strength: { value: this.opts.strength },
        alpha: { value: 1 },
        target: { value: n.target },
        gainClamp: { value: new THREE.Vector2(n.minGain, n.maxGain) },
        wbAmount: { value: n.whiteBalance },
        maxWb: { value: n.maxWb },
      }),
      thumb: mat('thumb', THUMB, { map: { value: null } }),
    };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mats.down);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.keyBase = host.key.color.clone();
    this.fillBase = host.fill.color.clone();
    this.baseIntensity = host.scene.environmentIntensity;
  }

  /** Points the env at the camera's <video> (null = camera off: back to the studio). */
  setVideo(v: HTMLVideoElement | null) {
    if (this.video?.image === v) return;
    this.video?.dispose();
    this.video = null;
    if (v) {
      this.video = new THREE.VideoTexture(v);
      // decoded in the DOWN shader (the hardware sRGB path isn't used for video uploads everywhere)
      this.video.generateMipmaps = false;
      this.first = true;
    }
    this.sync();
  }

  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    this.first = true;
    this.sync();
  }

  setStrength(s: number) {
    this.opts.strength = s;
    this.mats.env.uniforms.strength!.value = s;
  }

  /** Replaces the environment restored when the camera is off, its intensity and turn about +y (scene presets). */
  setBase(env: THREE.Texture, intensity: number, rotation = 0) {
    this.baseRotation = rotation;
    this.host.baseEnv = env;
    this.baseIntensity = intensity;
    if (this.live) this.host.scene.environmentIntensity = intensity;
    else this.sync();
  }

  /** Takes the key and fill's current colours as their untinted base (the scene debug editor changed them). */
  rebaseColours() {
    this.keyBase.copy(this.host.key.color);
    this.fillBase.copy(this.host.fill.color);
  }

  private get live() {
    return this.enabled && !!this.video && (this.video.image as HTMLVideoElement).readyState >= 2;
  }

  /** back to the studio rig when off */
  private sync() {
    if (this.live) return;
    const { scene, key, fill, baseEnv } = this.host;
    scene.environment = baseEnv;
    scene.environmentRotation.set(0, this.baseRotation, 0);
    scene.environmentIntensity = this.baseIntensity;
    key.color.copy(this.keyBase);
    fill.color.copy(this.fillBase);
    this.stats_.on = false;
  }

  /** Per frame; does work only every 1/hz seconds. */
  update(now = performance.now()) {
    if (!this.live) return this.sync();
    if (!this.first && now - this.lastAt < 1000 / this.opts.hz) return;
    const dt = this.first ? Infinity : (now - this.lastAt) / 1000;
    this.lastAt = now;
    const t0 = performance.now();
    const { renderer, scene } = this.host;
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap.autoUpdate;
    renderer.autoClear = true;
    renderer.shadowMap.autoUpdate = false; // the quad scene has no lights; don't let it touch the head's shadow map
    const pass = (m: THREE.ShaderMaterial, rt: THREE.WebGLRenderTarget) => {
      this.quad.material = this.host.gpu ? this.host.gpu.material(m) : m;
      renderer.setRenderTarget(rt);
      renderer.render(this.quadScene, this.ortho);
    };
    this.video!.update();
    this.mats.down.uniforms.map!.value = this.video;
    pass(this.mats.down, this.small);
    pass(this.mats.mean, this.meanRT);
    const u = this.mats.env.uniforms;
    const tx = Math.tan((this.hfovDeg * Math.PI) / 360);
    u.tx!.value = tx;
    u.ty!.value = tx / this.aspect;
    u.flipX!.value = this.flipX ? 1 : 0;
    u.alpha!.value = smoothAlpha(dt, this.opts.tau);
    u.prev!.value = this.acc[0].texture;
    pass(this.mats.env, this.acc[1]);
    this.acc.reverse();
    this.pmremRT = this.pmrem.fromEquirectangular(this.acc[0].texture, this.pmremRT as THREE.WebGLCubeRenderTarget | null);
    if (this.wantThumb) {
      this.mats.thumb.uniforms.map!.value = this.acc[0].texture;
      pass(this.mats.thumb, this.thumbRT);
    }
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
    renderer.shadowMap.autoUpdate = prevShadow;
    scene.environment = this.pmremRT.texture;
    scene.environmentRotation.set(0, 0, 0); // the camera's picture stays where the camera sees it
    scene.environmentIntensity = this.baseIntensity;
    this.first = false;
    this.stats_.on = true;
    this.stats_.updates++;
    // the first update compiles the shaders (a one-off ~50-70 ms); the stat is the steady-state CPU cost
    if (this.stats_.updates > 1) this.stats_.ms += (performance.now() - t0 - this.stats_.ms) * (this.stats_.updates === 2 ? 1 : 0.2);
    void this.readBack();
  }

  /** 1x1 mean (tints the key/fill) and, for the debug window, the thumbnail; async, no stall. */
  private async readBack() {
    if (this.reading) return;
    this.reading = true;
    const { renderer, key, fill, gpu } = this.host;
    const read = (target: THREE.WebGLRenderTarget, width: number, height: number, out: Uint8Array) =>
      gpu ? gpu.read(renderer, target, width, height, out) : renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, out);
    try {
      const px = new Uint8Array(4);
      await read(this.meanRT, 1, 1, px);
      const mean = [0, 1, 2].map((i) => (px[i]! / 255) ** 2) as RGB;
      const a = this.stats_.updates <= 1 ? 1 : 0.5;
      this.mean = this.mean.map((c, i) => c + (mean[i]! - c) * a) as RGB;
      if (this.live) {
        key.color.setRGB(...tintToward([this.keyBase.r, this.keyBase.g, this.keyBase.b], this.mean, this.opts.keyTint * this.opts.strength));
        fill.color.setRGB(...tintToward([this.fillBase.r, this.fillBase.g, this.fillBase.b], this.mean, this.opts.fillTint * this.opts.strength));
      }
      this.stats_.mean = this.mean.map((c) => +c.toFixed(3)) as RGB;
      this.stats_.gain = normaliseGain(this.mean, this.opts.normalise).map((c) => +c.toFixed(2)) as RGB;
      if (this.wantThumb) {
        const buf = new Uint8ClampedArray(64 * 32 * 4);
        await read(this.thumbRT, 64, 32, buf as unknown as Uint8Array);
        // render targets are bottom-up; ImageData is top-down
        const img = new ImageData(64, 32);
        for (let y = 0; y < 32; y++) img.data.set(buf.subarray((31 - y) * 256, (32 - y) * 256), y * 256);
        this.thumb = img;
      }
    } catch {
      // no async readback (old WebGL): keep the rig's colours
    } finally {
      this.reading = false;
    }
  }

  stats(): CameraEnvStats {
    return { ...this.stats_, on: this.stats_.on && this.live };
  }

  dispose() {
    this.setVideo(null);
    for (const t of [this.small, this.meanRT, this.thumbRT, ...this.acc, this.studioCube]) t.dispose();
    this.pmremRT?.dispose();
    this.pmrem.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.quad.geometry.dispose();
  }
}
