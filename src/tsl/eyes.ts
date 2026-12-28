// src/eyes.ts's eyeball shading (EYE_PARS, EYE_FRAGMENT) in TSL. Keep the two in step.
import * as THREE from 'three';
import { asin, atan, clamp, float, floor, fract, int, max, min, mix, normalize, positionWorld, sin, smoothstep, transpose, uniform, uniformArray, vec3 } from 'three/tsl';
import { AZ, BINS } from '../eyes';
import type { After, N } from './lighting';

export function eyeShading(u: Record<string, THREE.IUniform>): After {
  const upper = uniformArray(u.eyeUpper!.value, 'float') as N, lower = uniformArray(u.eyeLower!.value, 'float') as N;
  const centre = uniform(u.eyeCentreW!.value) as N, basis = uniform(u.eyeBasisW!.value) as N;
  const on = uniform(u.eyeOn!.value) as N, corners = uniform(u.eyeCorners!.value) as N;
  const lid = (arr: N, az: N) => {
    const f = clamp(az.add(AZ).div(2 * AZ).mul(BINS - 1), 0, BINS - 1);
    const i = int(floor(f)) as N, j = (min as N)(i.add(1), int(BINS - 1));
    return mix(arr.element(i), arr.element(j), fract(f));
  };
  return (light, model) => {
    const d = normalize((transpose(basis) as N).mul(positionWorld.sub(centre))) as N;
    const az = atan(d.x, d.z) as N, el = asin(clamp(d.y, -1, 1)) as N;
    const up = lid(upper, az) as N, lo = lid(lower, az) as N;
    const du = up.sub(el), dl = el.sub(lo); // rad below the upper lid / above the lower lid
    const open = max(up.sub(lo), 0.02) as N;
    const dark = (strength: number, from: number, to: N, x: N) => float(1).sub(on.x.mul(strength).mul(float(1).sub(smoothstep(from, to, x))));
    const lash = smoothstep(0.3, 0.9, float(0.5).add(float(0.5).mul(sin(az.mul(88).add(sin(az.mul(21)).mul(2.5))))));
    const occ = (dark(0.5, 0, min(0.26, open.mul(0.5)), du) as N)
      .mul(float(1).sub(on.x.mul(0.18).mul(lash).mul(float(1).sub(smoothstep(0.08, min(0.36, open.mul(0.7)) as N, du)))))
      .mul(dark(0.25, 0, min(0.1, open.mul(0.3)), dl)).toVar();
    const half = corners.y.sub(corners.x).mul(0.5);
    const corner = smoothstep(0.45, 1, az.sub(corners.x.add(corners.y).mul(0.5)).abs().div(half)) as N;
    const edge = mix(vec3(1), vec3(0.62, 0.52, 0.5), on.y.mul(corner)) as N;
    const gloss = mix(1, 0.6, on.y.mul(corner)) as N;
    light.directDiffuse.mulAssign(edge.mul(occ));
    light.indirectDiffuse.mulAssign(edge.mul(occ));
    light.directSpecular.mulAssign(occ.mul(occ));
    light.indirectSpecular.mulAssign(occ.mul(occ).mul(gloss));
    if (model.clearcoat) {
      model.clearcoatSpecularDirect.mulAssign(occ.mul(occ));
      model.clearcoatSpecularIndirect.mulAssign(occ.mul(occ).mul(gloss));
    }
  };
}
