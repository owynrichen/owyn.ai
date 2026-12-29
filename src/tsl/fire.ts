// The fire (src/scenedebug/fire.ts) and the circus show (show.ts) in TSL. Keep them in step. WebGPU draws points one
// pixel wide, so embers, smoke and bulbs become a quad per point (`sprites`), sized in pixels as gl_PointSize is.
import * as THREE from 'three';
import {
  abs, attribute, cameraProjectionMatrix, clamp, cos, dot, float, floor, fract, length, max, mix, modelViewMatrix,
  normalize, normalLocal, positionGeometry, positionView, sin, smoothstep, transformNormalToView, uniform, uv, varying, vec2, vec3, vec4,
  viewportSize,
} from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { N } from './lighting';

const live = (u: THREE.IUniform) => (uniform(u.value as number) as N).onRenderUpdate(() => u.value);
/** smoothstep from `high` down to `low`, which WGSL leaves undefined written that way round */
const fall = (low: number, high: number, x: N) => float(1).sub(smoothstep(low, high, x)) as N;

const hash = (p: N) => fract((sin(dot(p, vec2(127.1, 311.7))) as N).mul(43758.5453)) as N;
function noise(p: N): N {
  const i = floor(p) as N, f0 = fract(p) as N, f = f0.mul(f0).mul(float(3).sub(f0.mul(2))) as N;
  const at = (x: number, y: number) => hash(i.add(vec2(x, y)));
  return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y) as N;
}
const fbm = (p: N) => noise(p).mul(0.55).add(noise(p.mul(2.1).add(7.3)).mul(0.3)).add(noise(p.mul(4.3).add(19.1)).mul(0.15)) as N;

/** what the GLSL writes with these blend settings; `raw`: see nodeObjects */
function material(m: THREE.ShaderMaterial, raw: (c: N) => N, colour: N, alpha: N) {
  const out = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: m.blending, side: m.side, fog: false });
  out.colorNode = raw(colour);
  out.opacityNode = alpha;
  Object.assign(out, { uniforms: m.uniforms });
  return out;
}

export function flameTwin(m: THREE.ShaderMaterial, raw: (c: N) => N) {
  const time = live(m.uniforms.time!), seed = live(m.uniforms.seed!);
  const at = uv() as N, y = at.y as N;
  const x0 = at.x.sub(0.5).mul(2) as N;
  const q = vec2(x0.mul(1.6).add(seed), y.mul(2.2).sub(time.mul(2.6))) as N;
  const warp = fbm(q.mul(1.3).add(vec2(0, time.mul(-0.9)))).sub(0.5) as N;
  const x = x0.add(warp.mul(y.mul(0.9).add(0.25))) as N;
  const n = fbm(vec2(x.mul(2.8).add(seed), y.mul(3.2).sub(time.mul(3.7))).add(warp.mul(1.5)));
  const shape = float(1).sub(abs(x).div(max(0.08, float(1).sub(y.mul(0.85))))) as N;
  const heat = shape.mul(0.9).add(n.sub(0.5).mul(1.7)).sub(y.mul(0.85)).add(0.2)
    .mul((smoothstep(0, 0.1, y) as N).mul(fall(0.75, 1, y))) as N;
  const a = smoothstep(0.05, 0.4, heat) as N;
  let colour = mix(vec3(0.55, 0.03, 0), vec3(1, 0.34, 0.02), smoothstep(0.1, 0.45, heat)) as N;
  colour = mix(colour, vec3(1, 0.78, 0.28), smoothstep(0.45, 0.75, heat)) as N;
  colour = mix(colour, vec3(1, 0.96, 0.75), smoothstep(0.8, 1.05, heat)) as N;
  return material(m, raw, colour.mul(a).mul(0.68) as N, float(1) as N);
}

export function glowTwin(m: THREE.ShaderMaterial, raw: (c: N) => N) {
  const a = max(0, float(1).sub(length((uv() as N).sub(0.5).mul(2)))) as N;
  return material(m, raw, vec3(1, 0.36, 0.06).mul(a.mul(a).mul(a).mul(0.42).mul(live(m.uniforms.power!))) as N, float(1) as N);
}

export function beamTwin(m: THREE.ShaderMaterial, raw: (c: N) => N) {
  const along = (positionGeometry as N).z.negate().toVarying() as N;
  // per vertex, as the GLSL: a cone has only its tip and rim to interpolate between
  const edge = (abs(dot(normalize(transformNormalToView(normalLocal)), normalize((positionView as N).negate()))) as N).toVarying() as N;
  const colour = (uniform(m.uniforms.colour!.value as THREE.Color) as N).mul(live(m.uniforms.strength!))
    .mul(edge.mul(edge)).mul(float(1).sub(along.mul(0.75))) as N;
  return material(m, raw, colour, float(1) as N);
}

/** `pixels`: the point's size; `pointCoord` as GLSL's, top left first */
function sprite(at: N, pixels: N) {
  const mvp = (cameraProjectionMatrix as N).mul((modelViewMatrix as N).mul(vec4(at, 1))) as N;
  const offset = (positionGeometry as N).xy.mul(pixels).mul(2).div(viewportSize).mul(mvp.w) as N;
  return vec4(mvp.xy.add(offset), mvp.zw) as N;
}
const pointCoord = () => vec2((uv() as N).x, float(1).sub((uv() as N).y)) as N;
/** the view depth gl_PointSize divides by */
const depth = (at: N) => (modelViewMatrix as N).mul(vec4(at, 1)).z.negate() as N;
const perDepth = (height: THREE.IUniform, at: N) => live(height).mul((cameraProjectionMatrix as N).element(1).element(1)).mul(0.5).div(depth(at)) as N;

function puffTwin(m: THREE.ShaderMaterial, raw: (c: N) => N, smoke: boolean) {
  const time = live(m.uniforms.time!);
  const p = attribute('point', 'vec3') as N;
  const life = fract(time.mul(smoke ? 0.09 : 0.42).mul(p.y.mul(0.8).add(0.6)).add(p.x)) as N;
  const sway = (sin(time.mul(smoke ? 0.7 : 3.1).add(p.z.mul(20)).add(life.mul(7))) as N).mul(smoke ? 0.09 : 0.08).mul(life) as N;
  const drift = (smoke ? life.mul(life).mul(0.22) : p.z.sub(0.5).mul(0.25).mul(life)) as N;
  const at = vec3(
    p.y.sub(0.5).mul(0.24).add(sway).add(drift),
    life.mul(smoke ? 1.15 : 1).mul(p.z.mul(0.6).add(0.55)).add(smoke ? 0.28 : 0.05),
    p.z.sub(0.5).mul(0.18),
  ) as N;
  const size = (smoke ? life.mul(0.42).add(0.13) : float(1).sub(life.mul(0.6)).mul(0.022)) as N;
  const fade = varying((smoke
    ? (smoothstep(0, 0.2, life) as N).mul(float(1).sub(life))
    : float(1).sub(life).mul((sin(time.mul(9).add(p.x.mul(40))) as N).mul(0.25).add(0.75))) as N) as N;
  const age = varying(life) as N, seed = varying(p.xy.mul(17)) as N;
  const at2 = pointCoord(), d = length(at2.sub(0.5)).mul(2) as N;
  let colour: N, alpha: N;
  if (smoke) {
    alpha = fall(0.1, 1, d).mul(smoothstep(0.25, 0.75, fbm(at2.mul(3).add(seed).add(vec2(0, time.mul(0.15)))))).mul(fade).mul(0.75) as N;
    const lit = (max(0, float(1).sub(age.mul(1.8))) as N).mul(at2.y.mul(0.6).add(0.4)) as N;
    colour = mix(vec3(0.09, 0.085, 0.095), vec3(0.55, 0.22, 0.07), lit) as N;
  } else {
    alpha = fall(0.3, 1, d).mul(fade) as N;
    colour = mix(vec3(1, 0.66, 0.2), vec3(0.8, 0.12, 0), age) as N;
  }
  const out = material(m, raw, colour, clamp(alpha, 0, 1) as N);
  out.vertexNode = sprite(at, size.mul(perDepth(m.uniforms.height!, at)));
  return out;
}

function bulbTwin(m: THREE.ShaderMaterial, raw: (c: N) => N) {
  const at = attribute('point', 'vec3') as N, bulb = attribute('bulb', 'vec3') as N;
  const wave = (cos(bulb.y.div(3).sub(live(m.uniforms.time!).mul(bulb.z)).mul(6.2831853)) as N).mul(0.5).add(0.5) as N;
  const lit = varying(mix(wave.mul(wave).mul(wave).mul(0.7).add(0.3), 0.75, live(m.uniforms.steady!)) as N) as N;
  const tint = varying(attribute('colour', 'vec3') as N) as N;
  const d = length(pointCoord().sub(0.5)).mul(2) as N;
  const core = fall(0.3, 0.5, d), halo = max(0, float(1).sub(d)) as N;
  const colour = tint.mul(core.mul(1.2).add(halo.mul(halo).mul(0.6))).mul(lit).add(vec3(core.mul(max(0, lit.sub(0.6)))))
    .mul(live(m.uniforms.level!)) as N;
  const out = material(m, raw, colour, float(1) as N);
  out.vertexNode = sprite(at, bulb.x.mul(perDepth(m.uniforms.height!, at)));
  return out;
}

/** The points as one quad each: their attributes become the instances', `position` renamed to `point`. */
export function sprites(points: THREE.Points, raw: (c: N) => N) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  g.setAttribute('uv', quad.getAttribute('uv'));
  for (const [name, a] of Object.entries(points.geometry.attributes)) g.setAttribute(name === 'position' ? 'point' : name, new THREE.InstancedBufferAttribute(a.array, a.itemSize));
  g.instanceCount = points.geometry.getAttribute('position').count;
  const m = points.material as THREE.ShaderMaterial;
  const kind = m.userData.points as 'smoke' | 'ember' | 'bulb';
  const out = new THREE.Mesh(g, kind === 'bulb' ? bulbTwin(m, raw) : puffTwin(m, raw, kind === 'smoke'));
  out.position.copy(points.position);
  out.quaternion.copy(points.quaternion);
  out.scale.copy(points.scale);
  out.visible = points.visible;
  out.renderOrder = points.renderOrder;
  out.frustumCulled = false;
  return out;
}
