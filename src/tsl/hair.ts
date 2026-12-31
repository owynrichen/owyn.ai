// src/hair.ts's card shader (patchMaterial) and its wig cap in TSL. Keep them in step. Not ported: src/layers.ts.
import * as THREE from 'three';
import {
  abs, asin, attribute, clamp, cos, dFdx, dFdy, diffuseColor, distance, dot, exp, faceDirection, float, floor, fract,
  fwidth, int, log2, max, mix, modelViewMatrix, modelWorldMatrix, normalize, normalLocal, normalView,
  positionLocal, positionView, positionViewDirection, pow, sign, sin, smoothstep, sqrt, step, texture, uniform, uv,
  varyingProperty, vec2, vec3, vec4, vertexColor,
} from 'three/tsl';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { CARD_BUILT } from '../hairlook';
import type { N, Shading } from './lighting';
import { cardWind, hairNodes, morphedPosition, springOffset, windFrame } from './wind';

/** What setupHair leaves in `userData.hair`. */
export type HairTag = { uniforms: Record<string, THREE.IUniform>; melanin: boolean; edge: boolean };

/** `covered(p)` of src/hairclip.ts, `p` in view space. */
export function clipNode(u: Record<string, THREE.IUniform>): (p: N) => N {
  const h = hairNodes(u);
  const plane = h.value('hairClipPlane'), balls = h.array('hairClipBalls', 'vec4');
  const slabZ = h.value('hairClipSlabZ'), slabY = h.value('hairClipSlabY'), slabW = h.num('hairClipSlabW');
  return (p) => {
    let covered = (dot(plane.xyz, p) as N).greaterThan(plane.w) as N;
    for (let i = 0; i < 2; i++) covered = covered.or((distance(p, balls.element(i).xyz) as N).lessThan(balls.element(i).w));
    return covered.or(
      (abs((dot(slabZ.xyz, p) as N).sub(slabZ.w)) as N).lessThan(slabW).and((dot(slabY.xyz, p) as N).greaterThan(slabY.w)),
    ) as N;
  };
}

export const melaninColour = (m: N) => exp((sqrt(m.x.mul(vec3(0.419, 0.697, 1.37)).add(m.y.mul(vec3(0.187, 0.4, 1.05)))) as N).mul(-5.888)) as N;
const luma = (c: N) => dot(c, vec3(0.2126, 0.7152, 0.0722)) as N;
const HAIR_ASH = 0.58;

export function hairShading(m: MeshStandardNodeMaterial, tag: HairTag): Shading {
  const { uniforms: u, edge, melanin } = tag;
  const h = hairNodes(u);
  const flow = varyingProperty('vec3', 'vHairFlow') as N, grey = varyingProperty('float', 'vHairGrey') as N;
  const lash = varyingProperty('float', 'vHairLash') as N, low = varyingProperty('float', 'vHairLow') as N;
  const eyes = h.array('hairEyes', 'vec3');

  m.setupPosition = morphedPosition(() => {
    const axis = attribute('hairAxis', 'vec3') as N, windW = attribute('hairWindW', 'vec2') as N;
    const both = attribute('hairMod', 'vec4') as N;
    const mod = (mix as N)(both.zw, both.xy, h.num('hairMorph')) as N;
    const at = uv() as N, scalp = at.x.lessThan(0.625).toFloat() as N;
    const p = positionLocal as N, nrm = normalLocal as N;
    const scale = ((modelWorldMatrix as N).element(0).xyz as N).length() as N;
    p.addAssign(axis.mul(mod.x.sub(1)));
    p.addAssign(nrm.mul((dot(axis, axis) as N).mul(mod.x).mul(float(1).sub(mod.x)).mul(scale).div(0.18)).mul(scalp));
    p.addAssign(nrm.mul((max(mod.x.sub(CARD_BUILT), 0) as N).mul(axis.length()).mul((max(nrm.y, 0) as N).mul(0.55).add(0.15))).mul(scalp));
    grey.assign(mod.y);
    flow.assign(normalize((modelViewMatrix as N).mul(vec4(attribute('hairFlow', 'vec3'), 0)).xyz));
    const along = float(1).sub(fract(at.y.mul(4))) as N;
    const region = at.x.lessThan(0.3125).select(0.6, at.x.lessThan(0.5).select(1, at.x.lessThan(0.625).select(1.4, at.x.lessThan(0.875).select(0.12, 0)))) as N;
    const frame = windFrame(h, p, nrm);
    const spring = springOffset(h, frame, region.mul(along).mul(along).mul(h.gain));
    const gust = cardWind(h, frame, windW.x.mul(h.gain), along, windW.y);
    p.addAssign(spring.add(gust));
    const wp = (modelWorldMatrix as N).mul(vec4(p, 1)).xyz as N;
    const e0 = eyes.element(0), e1 = eyes.element(1);
    const eye = (distance(wp, e0) as N).lessThan(distance(wp, e1)).select(e0, e1) as N;
    low.assign(smoothstep(0.002, -0.004, wp.y.sub(eye.y)));
    lash.assign(at.x.greaterThanEqual(0.9375).and(at.y.greaterThanEqual(0.5)).select(
      float(1).sub(smoothstep(0.03, 0.035, distance(wp, eye))).mul(float(1).sub(smoothstep(0.016, 0.02, wp.y.sub(eye.y)))), 0));
  });

  const map = m.map;
  map?.updateMatrix();
  const mapUv = map ? ((uniform(map.matrix) as N).mul(vec3(uv(), 1)).xy as N) : (uv() as N);
  const texel = map ? (texture(map, mapUv) as N) : null;
  const cut = h.num('hairCut'), baseCut = h.num('hairBaseCut'), soft = h.num('hairSoft');
  const grease = h.num('hairGrease'), spec = h.num('hairSpec'), scatter = h.num('hairScatter');
  const flowMix = h.num('hairFlowMix'), specWidth = h.num('hairSpecWidth');
  const covered = clipNode(u);

  // the whole of the GLSL's <alphatest_fragment>, on the colour three has put together (the renderer's own test off)
  const proto = (Object.getPrototypeOf(m) as N).setupDiffuseColor;
  m.setupDiffuseColor = function (this: N, builder: N) {
    const test = this.alphaTest;
    this.alphaTest = 0;
    proto.call(this, builder);
    this.alphaTest = test;
    covered(positionView).discard();
    if (map) {
      const x = mapUv.x as N;
      h.num('hairShaved').greaterThan(0.5).and(x.greaterThanEqual(0.625).and(x.lessThan(0.875)).or(x.greaterThanEqual(0.9375).and(mapUv.y.lessThan(0.5)))).discard();
    }
    const along = float(1).sub(fract(mapUv.y.mul(4))) as N;
    if (map && melanin) {
      const col = int(mapUv.x.mul(16)) as N;
      const region = col.lessThan(10).select(int(0), col.equal(12).select(int(2), col.lessThan(14).select(int(1), col.equal(14).select(int(3), mapUv.y.greaterThanEqual(0.5).select(int(4), int(1)))))) as N;
      const scalp = region.equal(int(0));
      let c = melaninColour(h.mel.element(region));
      const lumV = m.vertexColors ? luma((vertexColor() as N).rgb) : float(1);
      let shade = col.equal(13).or(col.equal(15).and(region.equal(int(1)))).select(1, clamp(luma(texel.rgb).div(0.85), 0, 1.2)).mul(lumV) as N;
      const isHair = region.lessThan(3);
      const toned = max(mix(vec3(luma(c)), c, scalp.select(h.warm.x.mul(HAIR_ASH), h.warm.y)), 0) as N;
      const hair = mix(toned, melaninColour(h.mel.element(int(5))).mul(0.8).mul(h.greyTone), grey) as N;
      const tone = (pow(max(shade, 1e-3), scalp.select(h.vary.x, h.vary.y)) as N)
        .mul(max(scalp.select(h.tips.x, h.tips.y).mul(float(1).sub(fract(mapUv.y.mul(4))).mul(1.6).sub(0.8)).add(1), 0.05)) as N;
      c = isHair.select(hair, c);
      shade = isHair.select(tone, shade);
      // greasy, matted: darker, in clumps across the card
      shade = shade.mul(mix(1, (step(0.5, fract((sin((floor(mapUv.x.mul(96)) as N).mul(12.99)) as N).mul(43758.5))) as N).mul(0.45).add(0.35), grease));
      diffuseColor.rgb.assign(c.mul(shade));
    }
    if (map) {
      const size = vec2((map.image as N)?.width ?? 1, (map.image as N)?.height ?? 1) as N;
      const gx = dFdx(mapUv.mul(size)) as N, gy = dFdy(mapUv.mul(size)) as N;
      const mip = max(0, (log2(max(dot(gx, gx), dot(gy, gy))) as N).mul(0.5)) as N;
      diffuseColor.a.mulAssign(mip.mul(0.2).add(1));
    }
    const brow = mapUv.x.greaterThanEqual(0.875).select(float(1).sub(lash), 0) as N;
    const cutR = mapUv.x.greaterThanEqual(0.625).and(mapUv.x.lessThan(0.875)).select(baseCut, cut) as N;
    diffuseColor.rgb.mulAssign(mix(1, mix(0.9, 1.15, smoothstep(0.2, 1, along)), lash));
    if (edge) {
      const a = diffuseColor.a as N;
      const fringe = a.mul(float(1).sub(smoothstep(cutR.sub(0.15), cutR, a))) as N;
      const lashA = a.mul(mix(0.85, 0.5, low)).mul(float(1).sub((pow(along, 1.2) as N).mul(0.55))).mul(smoothstep(0, 0.12, along)) as N;
      const out = (mix(fringe, lashA, lash) as N).mul(mix(1, smoothstep(0, 0.3, along), brow)).toVar() as N;
      out.lessThan(0.02).discard();
      diffuseColor.a.assign(out);
    } else {
      soft.greaterThan(0.5).and(lash.greaterThan(0.5)).discard();
      const at = cutR.add(brow.mul(0.15).mul(soft)) as N;
      const sharp = clamp(diffuseColor.a.sub(at).div(max(fwidth(diffuseColor.a), 1e-4)).add(0.5), 0, 1).toVar() as N;
      sharp.lessThanEqual(0).discard();
      diffuseColor.a.assign(sharp);
    }
  } as N;

  if (!map) return { after: [] };
  const ao = () => mix(0.7, 1, smoothstep(0, 0.6, float(1).sub(fract(mapUv.y.mul(4))))) as N;
  // Marschner-style strand scattering in place of three's direct light (see the GLSL for the what and why); the
  // lights are taken without their shadows, as there
  const direct: Shading['direct'] = ({ lightDirection, lightColor, lightNode, reflectedLight }) => {
    const Lc = (lightNode?.baseColorNode ?? lightColor) as N, Ld = lightDirection as N;
    const strandRegion = mapUv.x.lessThan(0.875).select(1, float(0.4).sub(lash.mul(0.3))) as N;
    const dpx = dFdx(positionView) as N, dpy = dFdy(positionView) as N;
    const dux = dFdx(mapUv) as N, duy = dFdy(mapUv) as N;
    const det = dux.x.mul(duy.y).sub(dux.y.mul(duy.x)) as N;
    let Ts = dpy.mul(dux.x).sub(dpx.mul(duy.x)).negate().mul(sign(det)) as N;
    const Nh = (normalize(normalView) as N).mul(faceDirection) as N;
    const Tf = normalize(flow) as N;
    Ts = normalize(Ts.add(1e-6));
    let T = normalize((mix as N)(Tf, Ts.mul(sign((dot(Ts, Tf) as N).add(1e-4))), flowMix)) as N;
    T = normalize(T.sub(Nh.mul(dot(T, Nh)).mul(0.5)).add(1e-6));
    const Vv = positionViewDirection as N;
    const jit = (dot(texel.rgb, vec3(0.333)) as N).sub(0.8) as N;
    const albedo = clamp(diffuseColor.rgb, 0, 0.99) as N;
    const rough = clamp(jit.mul(0.08).add(0.32), 0.2, 0.5) as N;
    const shift = jit.mul(0.02).add(0.035) as N;
    const dT = fwidth(T) as N;
    const wide = specWidth.mul(specWidth).add((dot(dT, dT) as N).mul(0.5)) as N;
    const r4 = rough.mul(rough).mul(rough).mul(rough) as N;
    const B0 = sqrt(r4.add(wide)) as N, B1 = sqrt(r4.mul(0.25).add(wide)) as N, B2 = sqrt(r4.mul(4).add(wide)) as N;
    const G = (b: N, x: N) => (exp(x.mul(x).div(b.mul(b)).mul(-0.5)) as N).div(b.mul(2.5066)) as N;
    const F = (c: N) => (pow(float(1).sub(c), 5) as N).mul(0.954).add(0.046) as N;
    const sinV = clamp(dot(T, Vv), -1, 1) as N;
    const Vp = Vv.sub(sinV.mul(T)) as N;
    const lum = max(luma(albedo), 1e-3) as N;
    const Nm = normalize(Nh.mul(0.75).add((normalize(Vv.sub(T.mul(sinV)).add(1e-5)) as N).mul(0.25))) as N;
    const sinL = clamp(dot(T, Ld), -1, 1) as N;
    const Lp = Ld.sub(sinL.mul(T)) as N;
    const cosPhi = (dot(Lp, Vp) as N).mul((dot(Lp, Lp) as N).mul(dot(Vp, Vp)).add(1e-4).inverseSqrt()) as N;
    const cosHalfPhi = sqrt(clamp(cosPhi.mul(0.5).add(0.5), 0, 1)) as N;
    const cosThD = cos((abs((asin(sinV) as N).sub(asin(sinL))) as N).mul(0.5)) as N;
    const sinSum = sinL.add(sinV) as N;
    // R
    const mR = G(B0.mul(1.4142).mul(cosThD), sinSum.add(shift.mul(2)));
    const fR = F(sqrt(clamp((dot(Vv, Ld) as N).mul(0.5).add(0.5), 0, 1)) as N);
    let sum = Lc.mul(mR.mul(0.25).mul(cosHalfPhi).mul(fR)) as N;
    // TT
    const a = float(1).div(float(1.19).div(cosThD).add(cosThD.mul(0.36))) as N;
    const hh = cosHalfPhi.mul(a.mul(float(0.6).sub(cosPhi.mul(0.8))).add(1)) as N;
    const f = F(cosThD.mul(sqrt(clamp(float(1).sub(hh.mul(hh)), 0, 1))) as N);
    const tTT = pow(albedo, vec3((sqrt(max(float(1).sub(hh.mul(hh).mul(a).mul(a)), 0)) as N).mul(0.5).div(cosThD))) as N;
    const mTT = G(B1, sinSum.sub(shift));
    sum = sum.add(Lc.mul(mTT.mul(exp(cosPhi.mul(-3.65).sub(3.98))).mul(float(1).sub(f)).mul(float(1).sub(f))).mul(tTT));
    // TRT
    const fT = F(cosThD.mul(0.5));
    const tTRT = pow(albedo, vec3(float(0.8).div(cosThD))) as N;
    const mTRT = G(B2, sinSum.sub(shift.mul(4)));
    sum = sum.add(Lc.mul(mTRT.mul(exp(cosPhi.mul(17).sub(16.78))).mul(float(1).sub(fT)).mul(float(1).sub(fT)).mul(fT)).mul(tTRT));
    // multiple scattering
    const kd = float(1).sub(abs(sinL)) as N;
    const nl = clamp((dot(Nm, Ld) as N).add(0.3).div(1.3), 0, 1) as N;
    const diff = Lc.mul(albedo).mul(1 / Math.PI).mul(nl).mul(mix(1, kd, 0.33)).mul(mix(vec3(1), albedo.div(lum), 0.25)).mul(scatter) as N;
    const occ = ao();
    reflectedLight.directSpecular.addAssign(sum.mul(occ).mul(occ).mul(strandRegion).mul(spec).mul(grease.mul(1.5).add(1)));
    reflectedLight.directDiffuse.addAssign(diff.mul(occ));
  };
  return { direct, after: [(light) => light.indirectDiffuse.mulAssign(ao())] };
}

/** The wig cap (src/hair.ts makeWigCap): its cut edge and curls. `userData.wigCap`: the hairline and the head's unit. */
export function wigCapNodes(m: MeshStandardNodeMaterial, { line, unit }: { line: number[]; unit: number }) {
  const on = attribute('wigOn', 'float') as N, at = (attribute('position', 'vec3') as N).mul(unit) as N;
  const [y0, rise, zMin] = line as [number, number, number];
  const proto = (Object.getPrototypeOf(m) as N).setupDiffuseColor;
  m.setupDiffuseColor = function (this: N, builder: N) {
    proto.call(this, builder);
    const vOn = on.toVarying(), vAt = at.toVarying() as N;
    vOn.lessThan(0.6).or(vAt.z.greaterThan(zMin).and(abs(vAt.x).lessThan(0.058)).and(vAt.y.lessThan(vAt.x.mul(vAt.x).mul(rise).add(y0)))).discard();
    const q = vAt.mul(900).add((sin(vAt.zxy.mul(500)) as N).mul(1.6)) as N;
    diffuseColor.rgb.mulAssign((sin(q.x) as N).mul(sin(q.y)).mul(sin(q.z)).mul(0.35).add(0.8).add((sin(q.y.mul(2.3).add(q.x)) as N).mul(0.2)));
  } as N;
}

