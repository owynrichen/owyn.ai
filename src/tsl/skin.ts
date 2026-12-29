// src/skin.ts's skin shader (SKIN_PARS, SKIN_SURFACE, SKIN_NORMAL, SKIN_DIRECT, SKIN_AO_FRAGMENT, shadowTint), the
// wrinkles of src/wrinkles.ts and the lip line of src/lipline.ts in TSL. Keep them in step.
import {
  abs, attribute, BRDF_GGX, BRDF_Lambert, BRDF_Sheen, cameraViewMatrix, clamp, cross, dFdx, dFdy, diffuseColor, diffuseContribution,
  dot, exp2, F_Schlick, faceDirection, float, length, log, materialNormal, materialReference, materialRoughness, max,
  min, mix, modelNormalMatrix, morphReference, normalize, normalLocal, normalMap, normalView, positionGeometry,
  positionLocal, positionView, positionViewDirection, pow, roughness, saturate, sign, skinning, smoothstep,
  specularColor, specularF90, step, texture, uniform, uv, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import type { MeshPhysicalNodeMaterial } from 'three/webgpu';
import type { LayerUniforms } from '../layers';
import type { SkinUniforms } from '../skin';
import { EYE_LINES, HIGH, LOW, RESTING, SIZE, X } from '../wrinkles';
import { skinLayers } from './layers';
import type { N, Shading } from './lighting';

export type SkinParts = { sss: boolean; detail: boolean; wrinkle: boolean; eyeLinesBaked: boolean; ao: boolean; dual: boolean; trans: boolean; layers?: { uniforms: LayerUniforms; body?: boolean } };

const toView = (v: N) => (cameraViewMatrix as N).mul(vec4((modelNormalMatrix as N).mul(v), 0)).xyz as N;

/** Sets the material's nodes and returns its shading; `userData.skinUniforms` stays what `setWrinkles` writes to. */
export function skinShading(m: MeshPhysicalNodeMaterial, u: SkinUniforms, p: SkinParts): Shading {
  const lipsMeet = uniform(u.skinLipsMeet.value) as N;
  m.userData.skinUniforms = { ...u, skinLipsMeet: lipsMeet };

  // as in the GLSL: the position after the morph targets but before skinning, the normal after both
  const morphed = varyingProperty('vec3', 'vSkinPos') as N, morphedNormal = varyingProperty('vec3', 'vSkinNrm') as N;
  m.setupPosition = function (builder: N) {
    const { object, geometry } = builder;
    if (geometry.morphAttributes.position || geometry.morphAttributes.normal) (morphReference as N)(object);
    morphed.assign(positionLocal);
    if (object.isSkinnedMesh) (skinning as N)(object);
    morphedNormal.assign(normalLocal);
    return positionLocal;
  } as N;

  const bake = attribute('skinBake', 'vec4') as N, lip = attribute('lipLine', 'vec2') as N;
  const lut = u.skinLut.value;
  const eyeMid = uniform(u.skinEyeMid.value) as N, ipd = uniform(u.skinIpd.value) as N;
  const face = morphed.sub(eyeMid).div(ipd) as N;
  const ax = abs(face.x) as N;
  const s = (a: N, b: N, x: N) => smoothstep(a, b, x) as N;

  const tzone = s(0.55, 0.25, ax).mul(s(-1, -0.6, face.y));
  const forehead = s(0.25, 0.55, face.y).mul(s(1.1, 0.6, ax));
  const chin = s(-1.45, -1.7, face.y).mul(s(0.6, 0.3, ax));
  const lips = s(0.18, 0.08, abs(face.y.add(1.2))).mul(s(0.45, 0.3, ax));
  const cheeks = s(0.4, 0.75, ax).mul(s(0.1, -0.2, face.y)).mul(s(-1.5, -1, face.y));
  let region = mix(1, 0.85, max(tzone, forehead.mul(0.8))) as N;
  region = mix(region, 0.85, chin);
  region = mix(region, 0.8, lips);
  region = mix(region, 1, cheeks);

  // only ears and nostril wings are thin enough to glow
  const transMask = max(s(1, 1.25, ax).mul(0.6), s(0.45, 0.3, ax).mul(s(0.12, 0, abs(face.y.add(0.85)))).mul(0.35)) as N;

  let cavity = float(1) as N, rough = materialRoughness as N, detail: N = null;
  if (p.detail) {
    let w = (pow as N)(abs(normalize(morphedNormal)), vec3(4)) as N;
    w = w.div(w.x.add(w.y).add(w.z));
    const at = morphed.mul(uniform(u.skinDetailScale.value)) as N, tile = u.skinDetail.value!;
    const x = texture(tile, at.zy) as N, y = texture(tile, at.xz) as N, z = texture(tile, at.xy) as N;
    const t = x.mul(w.x).add(y.mul(w.y)).add(z.mul(w.z)) as N;
    cavity = mix(1, t.a, 0.8);
    rough = rough.mul(t.b.sub(0.5).mul(0.5).add(1));
    const tx = x.rg.mul(2).sub(1), ty = y.rg.mul(2).sub(1), tz = z.rg.mul(2).sub(1);
    const d = vec3(0, tx.y, tx.x).mul(w.x).add(vec3(ty.x, 0, ty.y).mul(w.y)).add(vec3(tz.x, tz.y, 0).mul(w.z)) as N;
    const lids = s(0.22, 0.12, abs(face.y.sub(0.02))).mul(s(0.2, 0.35, ax)).mul(s(0.75, 0.6, ax));
    const nose = s(0.3, 0.15, ax).mul(s(-0.3, -0.5, face.y)).mul(s(-1.05, -0.85, face.y));
    const amount = float(1).sub(lids.mul(0.6)).sub(lips.mul(0.7)).mul(nose.mul(0.4).add(1));
    detail = d.mul(uniform(u.skinDetailStrength.value)).mul(amount);
  }
  m.roughnessNode = clamp(rough.mul(region), 0.25, 1) as N;

  // expression wrinkles. No branch round the texture reads (WGSL wants them in uniform control flow): a mask instead
  let groove = float(1) as N, eyeLines = float(0) as N, slope = vec2(0) as N;
  if (p.wrinkle) {
    const rest = positionGeometry as N;
    const wp = rest.sub(eyeMid).div(ipd).mul(60) as N;
    const wuv = vec2(wp.x.add(X).div(2 * X), wp.y.sub(LOW).div(HIGH - LOW)) as N;
    const inside = step(-25, wp.z).mul(step(0, wuv.x)).mul(step(wuv.x, 1)).mul(step(0, wuv.y)).mul(step(wuv.y, 1)) as N;
    const left = uniform(u.skinWrinkleL.value) as N, right = uniform(u.skinWrinkleR.value) as N, middle = uniform(u.skinWrinkleM.value) as N;
    const side = mix(right, left, s(-6, 6, wp.x)) as N;
    const ww = vec4(
      mix(middle.x, side.x, s(12, 34, abs(wp.x))), side.y, side.z,
      mix(side.w, mix(middle.z, middle.y, step(0, wp.x)), s(-32, -26, wp.y)),
    ) as N;
    const eyeAt = vec2(abs(wp.x).sub(32).div(32), wp.y.add(1).div(17)) as N;
    const around = float(1).sub(s(0.8, 1.15, length(eyeAt)));
    eyeLines = (p.eyeLinesBaked
      ? around.mul(EYE_LINES.squeezed / (EYE_LINES.rest + EYE_LINES.squeezed * RESTING.eyes)).mul(ww.z.sub(RESTING.eyes))
      : around.mul(s(41, 50, abs(wp.x)).mul(1.4).add(1)).mul(ww.z.mul(EYE_LINES.squeezed).add(EYE_LINES.rest))
    ).mul(inside);
    const map = u.skinWrinkle.value!, step1 = 1 / SIZE;
    const h = (at: N) => dot(texture(map, at) as N, ww) as N;
    const w0 = h(wuv), wx = h(wuv.add(vec2(step1, 0))), wy = h(wuv.add(vec2(0, step1)));
    slope = vec2(wx.sub(w0), wy.sub(w0)).div(vec2((2 * X) / SIZE, (HIGH - LOW) / SIZE)).mul(inside);
    groove = float(1).sub(s(0, 0.2, w0.negate()).mul(0.4).mul(inside));
    cavity = cavity.mul(groove);
  }
  if (p.ao) {
    const line = float(1).sub(lip.x.mul(0.55).mul(mix(lipsMeet, 1, lip.y))) as N;
    groove = groove.mul(line);
    cavity = cavity.mul(line);
  }

  // paint, soot and sweat (src/layers.ts), over everything else on the surface
  const over = p.layers ? skinLayers(p.layers.uniforms, !!p.layers.body, eyeMid, ipd, float(1).sub((smoothstep as N)(0.45, 0.95, bake.x.mul(groove)))) : null;
  if (over) {
    m.roughnessNode = over.roughness(m.roughnessNode);
    const proto = (Object.getPrototypeOf(m) as N).setupDiffuseColor;
    m.setupDiffuseColor = function (this: N, builder: N) {
      proto.call(this, builder);
      diffuseColor.rgb.assign(over.colour(diffuseColor.rgb));
    } as N;
  }

  // the normal: the head's own map, then the pores, the wrinkles and his own lines round the eyes
  let normal = (p.eyeLinesBaked && m.normalMap
    ? (normalMap as N)(texture(m.normalMap), (materialReference('normalScale', 'vec2') as N).mul(eyeLines.add(1)))
    : materialNormal) as N;
  if (detail) normal = normalize(normal.add(toView(over ? detail.mul(over.detail) : detail).mul(faceDirection)));
  if (p.wrinkle) {
    normal = normalize(normal.sub(toView(vec3(slope, 0)).mul(faceDirection)));
    if (m.map && !p.eyeLinesBaked) {
      // the skin image's own fine lines as height (skinLineHeight), by three's bump mapping
      const map = m.map, lum = vec3(0.2126, 0.7152, 0.0722);
      const height = (at: N) => clamp(log(max(dot((texture(map, at) as N).rgb, lum), 0.01).div(max(dot((texture(map, at) as N).bias(float(3.5)).rgb, lum), 0.01))).add(0.05), -0.4, 0) as N;
      const at = uv() as N, du = dFdx(at) as N, dv = dFdy(at) as N;
      const px = dFdx(positionView) as N, py = dFdy(positionView) as N;
      const here = height(at);
      const mm = ipd.div(60).mul(length(px)).div(max(length(dFdx(positionGeometry)), 1e-9));
      const dh = vec2(height(at.add(du)), height(at.add(dv))).sub(here).mul(eyeLines.mul(mm)) as N;
      const r1 = cross(py, normal) as N, r2 = cross(normal, px) as N;
      const det = (dot(px, r1) as N).mul(faceDirection);
      const bumped = normalize(normal.mul(abs(det)).sub(r1.mul(dh.x).add(r2.mul(dh.y)).mul(sign(det))));
      normal = eyeLines.greaterThan(0.001).select(bumped, normal);
    }
  }
  if (over) normal = normalize(normal.add(toView(over.bump).mul(faceDirection)));
  if (detail || over || p.wrinkle || p.eyeLinesBaked) m.normalNode = normal;

  const direct: Shading['direct'] = ({ lightDirection, lightColor, lightNode, reflectedLight }, model, builder) => {
    let colour = lightColor as N;
    // red-shifted penumbra: shadowed light keeps more red
    if (p.sss && builder.object.receiveShadow && lightNode?.shadowNode && lightNode.baseColorNode)
      colour = lightNode.baseColorNode.mul(pow(max(vec3(lightNode.shadowNode), 0), vec3(0.85, 1, 1.06)));
    const NoL = (normalView as N).dot(lightDirection) as N;
    const irradiance = (saturate(NoL) as N).mul(colour) as N;
    let diffuse: N;
    if (p.sss) {
      const sss = (texture(lut, vec2(NoL.mul(0.5).add(0.5), bake.y)) as N).rgb;
      diffuse = sss.mul(sss).mul(colour);
    } else {
      const w = vec3(0.22, 0.1, 0.07) as N;
      diffuse = (saturate(vec3(NoL).add(w).div(w.add(1).mul(w.add(1)))) as N).mul(colour);
    }
    if (model.sheen) model.sheenSpecularDirect.addAssign(irradiance.mul((BRDF_Sheen as N)({ lightDirection })));
    const ggx = (r: N) => (BRDF_GGX as N)({ lightDirection, f0: specularColor, f90: specularF90, roughness: r }) as N;
    const spec = p.dual
      ? ggx((max as N)(0.2, (roughness as N).mul(0.8))).mul(0.8).add(ggx((min as N)(1, (roughness as N).mul(1.7))).mul(0.2))
      : ggx(roughness);
    let specOcc = cavity;
    if (p.ao) specOcc = specOcc.mul(mix(1, bake.x, 0.6)).mul(bake.w);
    reflectedLight.directSpecular.addAssign(irradiance.mul(spec).mul(model.multiScatteringCompensation).mul(specOcc));
    const half = normalize((lightDirection as N).add(positionViewDirection)) as N;
    const F = (F_Schlick as N)({ f0: specularColor, f90: specularF90, dotVH: saturate((positionViewDirection as N).dot(half)) }) as N;
    let diffOcc = groove;
    if (p.ao) diffOcc = diffOcc.mul(mix(1, bake.x, 0.25)).mul(bake.w);
    reflectedLight.directDiffuse.addAssign(diffuse.mul((BRDF_Lambert as N)({ diffuseColor: diffuseContribution })).mul(F.oneMinus()).mul(diffOcc));
    if (p.trans) {
      const thin = float(1).sub(s(0.04, 0.3, bake.z)).mul(transMask);
      const toLight = normalize((lightDirection as N).add((normalView as N).mul(0.4))).negate() as N;
      const back = pow(saturate((positionViewDirection as N).dot(toLight)), 4) as N;
      const through = saturate(NoL.negate()) as N;
      reflectedLight.directDiffuse.addAssign(colour.mul(diffuseContribution).mul(vec3(1, 0.3, 0.14)).mul(thin).mul(through).mul(back.add(0.15)).mul(0.6));
    }
  };

  const after: Shading['after'] = [(light, model) => {
    if (!p.ao) return void light.indirectSpecular.mulAssign(cavity);
    const ao = mix(1, bake.x, 0.85).mul(bake.w).mul(mix(1, cavity, 0.5)) as N;
    light.indirectDiffuse.mulAssign(mix(vec3(ao), pow(vec3(ao), vec3(0.75, 1, 1.1)), 0.3)); // occluded skin bleeds red
    if (model.sheen) model.sheenSpecularIndirect.mulAssign(ao);
    const dotNV = saturate((normalView as N).dot(positionViewDirection)) as N;
    const power = exp2((roughness as N).mul(-16).sub(1)) as N;
    light.indirectSpecular.mulAssign(saturate(pow(dotNV.add(ao), power).sub(1).add(ao)));
  }];
  return { direct, after };
}
