// The unlit helpers' patches in TSL: the floor shadows (src/blob-shadow.ts) and the pull editor's heat map
// (src/scenedebug/heat.ts). Keep them in step.
import type * as THREE from 'three';
import { abs, attribute, clamp, float, length, max, pow, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { N } from './lighting';

export function blobTwin(m: THREE.ShaderMaterial) {
  const out = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  const u = m.uniforms.dark!;
  // the legs fade it as a foot lifts
  const dark = (uniform(u.value as number) as N).onRenderUpdate(() => u.value);
  const d = (length((uv() as N).sub(0.5)) as N).mul(2) as N;
  out.colorNode = vec3(0) as N;
  out.opacityNode = dark.mul(pow(max(float(1).sub(d), 0), m.userData.blob as number)) as N;
  Object.assign(out, { uniforms: m.uniforms }); // the legs write to the mesh's material
  return out;
}

export function heatTwin(m: THREE.MeshBasicMaterial) {
  const out = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits });
  const heat = attribute('pullHeat', 'float') as N;
  const t = clamp(heat.div(m.userData.pullHeat as number), 0, 1) as N;
  const x = t.mul(3) as N;
  out.colorNode = clamp(vec3(x.sub(1), float(1.5).sub(abs(x.sub(1.5))), float(2).sub(x)), 0, 1) as N;
  out.opacityNode = (smoothstep(0.1, 1, heat) as N).mul(0.7) as N;
  return out;
}
