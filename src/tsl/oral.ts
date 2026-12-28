// src/oral.ts's teeth, gum and tongue shader (PARS, SURFACE, NORMAL, DIRECT, AO) in TSL. Keep the two in step.
import {
  abs, attribute, BRDF_GGX, BRDF_Lambert, clamp, diffuseContribution, faceDirection, float, length, materialColor,
  materialNormal, max, mix, modelNormalMatrix, cameraViewMatrix, normalize, normalView, positionGeometry, pow, roughness,
  saturate, smoothstep, specularColorBlended, specularF90, texture, uniform, vec3, vec4,
} from 'three/tsl';
import type { MeshPhysicalNodeMaterial } from 'three/webgpu';
import type { N, Shading } from './lighting';

export type OralParts = { tongue: boolean; detail: boolean; sss: boolean; ao: boolean };

type Old = { oralTile: { value: any }; oralScale: { value: number }; oralLight: { value: number } };

/** Sets the material's nodes and returns its shading; `userData.oral.oralLight` stays where `followLips` writes it. */
export function oralShading(m: MeshPhysicalNodeMaterial, u: Old, p: OralParts): Shading {
  const tile = u.oralTile.value;
  const light = uniform(u.oralLight.value) as N;
  m.userData.oral = { oralLight: light };
  const mouth = attribute('_mouth', 'vec3') as N, ao = attribute('aoBake', 'float') as N;
  const pos = (positionGeometry as N).mul(uniform(u.oralScale.value));
  const base = materialColor as N;
  const occ = (k: number) => pow(vec3(p.ao ? mix(1, ao, k) : float(1)), vec3(0.95, 1.02, 1)).mul(light) as N;

  let tint: N, rough: N, wrap: N, wet: N, wetRough: N, bump: N = vec3(0);
  if (p.tongue) {
    const top = mouth.z.mul(smoothstep(0, 0.1, mouth.y)) as N;
    wrap = vec3(0.42, 0.16, 0.12);
    wet = float(0.55);
    wetRough = float(0.2);
    rough = float(0.5);
    tint = vec3(1);
    if (p.detail) {
      const t = texture(tile, pos.xz) as N;
      const groove = smoothstep(0, 0.05, abs(mouth.x.sub(0.5)));
      bump = vec3(t.r.mul(2).sub(1), 0, t.g.mul(2).sub(1)).mul(top).mul(mix(0.35, 0.95, groove));
      // the GLSL mixes diffuse with diffuse * red: the same as multiplying by a mix with white
      tint = (mix(1, float(0.68).add(t.b.mul(0.6)), top) as N).mul(mix(vec3(1), vec3(1.05, 0.66, 0.66), t.a.mul(top)));
      rough = mix(0.42, 0.62, t.b.mul(top));
      wet = wet.mul(mix(1, float(0.45).add(t.b.mul(0.75)), top));
    }
  } else {
    const tooth = smoothstep(0.45, 0.53, mouth.x) as N;
    const h = clamp(mouth.x.mul(2).sub(1), 0, 1) as N;
    const thin = (smoothstep(0.66, 1, h) as N).mul(float(1).sub(smoothstep(0.12, 0.42, mouth.y)));
    const blush = smoothstep(0.2, 0, h) as N;
    const enamel = (mix(vec3(1), vec3(0.6, 0.69, 0.82), thin.mul(0.5)) as N).mul(mix(vec3(1), vec3(0.98, 0.84, 0.8), blush));
    tint = mix(vec3(1), enamel, tooth);
    wrap = mix(vec3(0.45, 0.15, 0.11), mix(vec3(0.26, 0.21, 0.16), vec3(0.42, 0.42, 0.4), thin), tooth);
    wet = mix(0.6, 0.45, tooth);
    wetRough = mix(0.16, 0.1, tooth);
    rough = mix(0.42, float(0.27).add(mouth.z.mul(0.08)), tooth);
    if (p.detail) {
      const t = texture(tile, pos.xy.mul(0.45)) as N;
      bump = vec3(t.r.mul(2).sub(1), t.g.mul(2).sub(1), 0).mul(mix((smoothstep(0.42, 0.25, mouth.x) as N).mul(0.22), 0, tooth));
      const w = texture(tile, pos.xy.mul(vec4(0.09, 0.05, 0, 0).xy).add(mouth.z)) as N;
      bump = bump.add(vec3(w.r.mul(2).sub(1), w.g.mul(2).sub(1), 0).mul(tooth.mul(0.09)));
    }
  }
  // three multiplies the vertex colours in afterwards, as the GLSL has them before its own factors
  m.colorNode = vec4(base.rgb.mul(tint), base.a);
  m.roughnessNode = rough;
  if (p.detail) {
    const toView = (v: N) => (cameraViewMatrix as N).mul(vec4((modelNormalMatrix as N).mul(v), 0)).xyz;
    m.normalNode = normalize((materialNormal as N).add(toView(bump).mul(faceDirection).div(max(1e-6, length(toView(vec3(1, 0, 0)))))));
  }

  const direct: Shading['direct'] = ({ lightDirection, lightColor, reflectedLight }) => {
    const NoL = (normalView as N).dot(lightDirection);
    const irradiance = (saturate(NoL) as N).mul(lightColor);
    const w = p.sss ? wrap : wrap.mul(0.6);
    const soft = (saturate(vec3(NoL).add(w).div(w.add(1).mul(w.add(1)))) as N).mul(lightColor);
    const ggx = (r: N) => (BRDF_GGX as N)({ lightDirection, f0: specularColorBlended, f90: specularF90, roughness: r });
    let spec = ggx(roughness) as N;
    if (p.sss) spec = spec.mul(0.7).add(ggx(wetRough).mul(wet));
    const o = occ(p.tongue ? 0.7 : 0.68);
    reflectedLight.directSpecular.addAssign(irradiance.mul(spec).mul(o).mul(o));
    reflectedLight.directDiffuse.addAssign(soft.mul((BRDF_Lambert as N)({ diffuseColor: diffuseContribution })).mul(o));
  };
  return {
    direct,
    after: [(l) => {
      const o = occ(1);
      l.indirectDiffuse.mulAssign(o);
      l.indirectSpecular.mulAssign(o.mul(o));
    }],
  };
}
