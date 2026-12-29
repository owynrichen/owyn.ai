// The rooms' shaders in TSL: the firelight and the spots' pools on the set (src/scenedebug/roomview.ts, show.ts) and the
// lens blur with the heat shimmer. Keep them in step.
import type * as THREE from 'three';
import {
  abs, cos, diffuseColor, dot, float, max, normalize, positionGeometry, positionWorld, sin, smoothstep, sqrt, texture, uniform,
  uv, vec2, vec3, vec4,
} from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { RoomPatch } from '../scenedebug/roomview';
import type { N } from './lighting';

/** a uniform that follows the value it was made from */
const live = <T>(u: { value: T }) => (uniform(u.value as N) as N).onRenderUpdate(() => u.value);

export function roomTwin(m: THREE.MeshBasicMaterial, patch: RoomPatch) {
  const out = new MeshBasicNodeMaterial();
  for (const key in m) (out as N)[key] = (m as N)[key];
  out.userData = { ...m.userData };
  (out as N).refreshNode = float(0); // the set stands still (src/tsl/index.ts)
  let light: (c: N) => N;
  if ('glow' in patch) {
    const glow = live(patch.glow), eyeAt = uniform(patch.eyeAt) as N, fireAt = uniform(patch.fireAt) as N;
    const from = (positionWorld as N).sub(eyeAt).sub(fireAt) as N;
    const near = (float(1).div((dot(from, from) as N).mul(0.6).add(1)) as N).toVarying() as N;
    light = (c) => c.mul(glow.mul(near).add(1)) as N;
  } else {
    const spots = patch.spotFrom.map((from, i) => ({ from: uniform(from) as N, along: uniform(patch.spotAlong[i]!) as N, colour: uniform(patch.spotColour[i]!) as N }));
    light = (c) => spots.reduce((lit: N, s) => {
      const inBeam = smoothstep(0.975, 0.993, dot(normalize((positionWorld as N).sub(s.from)), s.along)) as N;
      return lit.add(s.colour.mul(inBeam).mul(lit.mul(1.6).add(0.035))) as N;
    }, c);
  }
  const proto = out.setupDiffuseColor;
  out.setupDiffuseColor = function (this: N, builder: N) {
    (proto as N).call(this, builder);
    diffuseColor.rgb.assign(light(diffuseColor.rgb as N));
  } as N;
  out.customProgramCacheKey = () => `owyn-tsl-${out.uuid}`;
  return out;
}

const TAPS = 40;

export function blurTwin(m: THREE.ShaderMaterial) {
  const out = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, fog: false });
  const { map, radius, heat, bend, time } = m.uniforms as Record<'map' | 'radius' | 'heat' | 'bend' | 'time', THREE.IUniform>;
  out.vertexNode = vec4((positionGeometry as N).xy, 0, 1) as N;
  const r2 = live(radius!), where = live(heat!), by = live(bend!), t = live(time!);
  const vUv = uv() as N;
  const d = vUv.sub(where.xy).div(max(where.zw, 1e-3)) as N; // (all zero without a fire)
  const over = float(1).sub(smoothstep(0.2, 1, abs(d.x))).mul(smoothstep(0.1, 0.4, d.y)).mul(float(1).sub(smoothstep(0.5, 1, d.y))) as N;
  const wave = (sin(d.y.mul(23).sub(t.mul(7)).add((sin(d.x.mul(4).add(t.mul(1.3))) as N).mul(3))) as N)
    .add((sin(d.y.mul(41).sub(t.mul(11)).add(d.x.mul(9))) as N).mul(0.5)) as N;
  // bend is 0 without a fire, and then so is the offset
  const at = vUv.add(vec2(by.mul(over).mul(wave), 0)) as N;
  let sum = vec3(0) as N;
  for (let i = 0; i < TAPS; i++) {
    const r = (sqrt(float((i + 0.5) / TAPS)) as N), a = float(i * 2.39996323);
    sum = sum.add((texture(map!.value as THREE.Texture, at.add(r2.mul(r).mul(vec2(cos(a), sin(a))))) as N).rgb);
  }
  out.colorNode = sum.div(TAPS) as N;
  Object.assign(out, { uniforms: m.uniforms }); // the room writes to the quad's material
  return out;
}
