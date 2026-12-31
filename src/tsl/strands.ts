// src/strands.ts's strand shaders (STRAND_VERTEX, STRAND_PROJECT, BEARD_PAINT, STRAND_COLOUR, STRAND_COVERAGE,
// STRAND_NORMAL, STRAND_DIRECT) and the undercoat's in TSL. Keep them in step. Brows and lashes are these strands too.
import * as THREE from 'three';
import {
  abs, attribute, cameraProjectionMatrix, clamp, cross, diffuseColor, diffuseContribution, dot, exp, float, floor, fract,
  fwidth, int, ivec2, length, max, min, mix, modelViewMatrix, modelWorldMatrix, normalize, normalLocal, normalViewGeometry,
  positionGeometry, positionLocal, positionView, positionViewDirection, pow, saturate, sin, smoothstep, sqrt, step, texture,
  textureLoad, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { MASK } from '../layers';
import { clipNode, melaninColour } from './hair';
import type { N, Shading } from './lighting';
import { hairNodes, liveNumber, skinWind, windFrame, type HairNodes } from './wind';

/** What strandMesh and the undercoat leave in `userData.strands` / `userData.undercoat`. */
export type StrandTag = { uniforms: Record<string, THREE.IUniform>; local: Record<string, THREE.IUniform> };

const TEX_W = 128;
const CONTACT = 0.07;
const luma = (c: N) => dot(c, vec3(0.2126, 0.7152, 0.0722)) as N;
const desaturate = (c: N, k: N) => mix(vec3(luma(c)), c, k) as N;

/** What a strand's vertex stage hands to its fragment stage. */
export const strandVaryings = () => ({
  view: varyingProperty('vec3', 'vStrandView') as N,
  T: varyingProperty('vec3', 'vStrandT') as N,
  ao: varyingProperty('float', 'vStrandAo') as N,
  shade: varyingProperty('float', 'vStrandShade') as N,
  across: varyingProperty('float', 'vStrandAcross') as N,
  s: varyingProperty('float', 'vStrandS') as N,
  px: varyingProperty('vec2', 'vStrandPx') as N,
  grey: varyingProperty('float', 'vStrandGrey') as N,
  kind: varyingProperty('float', 'vStrandKind') as N,
  fine: varyingProperty('float', 'vStrandFine') as N,
  paint: varyingProperty('vec4', 'vBeardPaint') as N,
});
export type StrandVaryings = ReturnType<typeof strandVaryings>;

/** The strand's fibre colour (STRAND_COLOUR), before any dye. */
export function strandColour(h: HairNodes, grease: N, v: StrandVaryings): N {
  const mel = (i: number) => h.mel.element(i);
  const k = v.kind;
  const scalp = k.greaterThan(1.5).and(k.lessThan(2.5));
  const c0 = k.lessThan(0.5).select(melaninColour(mel(1)), k.lessThan(1.5).select(
    melaninColour(mix(mel(1), mel(2), 0.45)),
    melaninColour(h.mel.element(k.lessThan(2.5).select(int(0), k.lessThan(3.5).select(int(3), int(4))))),
  )) as N;
  const warm = scalp.select(h.warm.x.mul(0.58), k.greaterThan(2.5).select(0.55, h.warm.y.mul(0.55))) as N;
  const c1 = max(desaturate(c0, warm).mul(vec3(1.04, 0.98, 1)), 0) as N;
  const c = mix(c1, melaninColour(mel(5)).mul(0.75).mul(h.greyTone), v.grey) as N;
  const power = scalp.select(h.vary.x, k.greaterThan(2.5).select(1, h.vary.y)).mul(float(1).sub(v.grey.mul(0.5))).mul(mix(0.4, 1, v.fine)) as N;
  const shade = (pow(v.shade, power) as N).mul(mix(1, (step(0.5, fract(v.shade.mul(17))) as N).mul(0.3).add(0.45), grease)) as N;
  const tip = scalp.select(h.tips.x, k.greaterThan(2.5).select(0.15, h.tips.y)).mul(v.s.mul(1.6).sub(0.8)).add(1) as N;
  return min(c.mul(shade).mul(max(tip, 0.05)), 0.95) as N;
}

/** The share of the pixel the strand's true width covers (STRAND_COVERAGE). */
export const strandCoverage = (v: StrandVaryings) =>
  clamp((min(v.px.x.add(0.5), v.px.y.mul(0.5)) as N).sub(max(v.px.x.sub(0.5), v.px.y.mul(-0.5))), 0, 1) as N;

/** The round fibre's normal (STRAND_NORMAL) and light (STRAND_DIRECT, the shade on the indirect light). */
export function strandLight(m: MeshStandardNodeMaterial, spec: N, v: StrandVaryings): Shading {
  const T = normalize(v.T) as N, skinN = normalize(normalViewGeometry) as N;
  const V = positionViewDirection as N;
  const face = normalize(V.sub(T.mul(dot(V, T))).add(1e-5)) as N;
  const side = cross(T, face) as N;
  const x = v.kind.lessThan(0.5).select(clamp(v.across, -1, 1).mul(v.fine), v.across) as N;
  const fibre = normalize(face.add(side.mul(x).mul(0.8))) as N;
  m.normalNode = normalize((mix as N)(skinN, fibre, 0.35)) as N;

  const G = (b: N, at: N) => (exp(at.mul(at).div(b.mul(b)).mul(-0.5)) as N).div(b.mul(2.5066)) as N;
  const direct: Shading['direct'] = ({ lightDirection, lightColor, reflectedLight }) => {
    const L = lightDirection as N, colour = lightColor as N, N0 = m.normalNode as N;
    const albedo = diffuseContribution as N;
    const sinL = clamp(dot(T, L), -1, 1) as N, sinV = clamp(dot(T, V), -1, 1) as N;
    const nl = saturate((dot(N0, L) as N).add(0.3).div(1.3)) as N;
    const kd = sqrt(float(1).sub(sinL.mul(sinL))) as N;
    reflectedLight.directDiffuse.addAssign(colour.mul(albedo).mul(1 / Math.PI).mul(nl).mul(mix(1, kd.mul(1.25), 0.6)).mul(mix(0.45, 1, v.ao)).mul(v.ao));
    const Lp = L.sub(sinL.mul(T)) as N, Vp = V.sub(sinV.mul(T)) as N;
    const cosPhi = (dot(Lp, Vp) as N).mul((dot(Lp, Lp) as N).mul(dot(Vp, Vp)).add(1e-4).inverseSqrt()) as N;
    const half = sqrt(saturate(cosPhi.mul(0.5).add(0.5))) as N;
    const gate = (smoothstep(-0.2, 0.3, dot(skinN, L)) as N).mul(v.ao).mul(v.ao).mul(spec) as N;
    const wide = float(1).sub(v.fine).mul(0.35) as N;
    const R = G(wide.add(0.26), sinL.add(sinV).add(0.08)).mul(0.25).mul(half).mul(0.14) as N;
    const TRT = (pow(albedo.add(1e-3), vec3(0.8)) as N).mul(
      G(wide.add(0.4), sinL.add(sinV).sub(0.14)).mul(exp((mix(2, 6, v.fine) as N).mul(cosPhi.sub(1)))).mul(mix(0.04, 0.09, v.fine)),
    ) as N;
    reflectedLight.directSpecular.addAssign(colour.mul(vec3(R).add(TRT)).mul(gate));
  };
  return {
    direct,
    after: [(light) => {
      light.indirectDiffuse.mulAssign(v.ao);
      light.indirectSpecular.mulAssign(v.ao.mul(0.15));
    }],
  };
}

/** The ribbon placed in view space by the vertex stage, off screen where `hidden`. */
export function ribbonPosition(m: MeshStandardNodeMaterial, v: StrandVaryings, place: (builder: N) => N) {
  let hidden: N = null;
  m.setupPosition = function (builder: N) {
    hidden = place(builder);
    return positionLocal;
  } as N;
  m.setupPositionView = () => v.view;
  m.setupModelViewProjection = () => hidden.select(vec4(2, 2, 2, 1), (cameraProjectionMatrix as N).mul(vec4(positionView, 1))) as N;
}

/** Widens the ribbon across the view to `w` metres, from its middle `mv` (view space) along `T`. */
export function widen(mv: N, T: N, w: N): N {
  const side0 = (cross as N)(T, (normalize as N)(mv)) as N;
  const sl = length(side0) as N;
  const side = sl.greaterThan(1e-3).select(side0.div(sl), vec3(1, 0, 0)) as N;
  return mv.add(side.mul((positionGeometry as N).x.mul(0.5).mul(w)));
}

/** Metres per pixel at view position `mv`. */
export const pixelSize = (mv: N, viewH: N) => mv.z.negate().mul(2).div((cameraProjectionMatrix as N).element(1).element(1).mul(viewH)) as N;

/** Sets the colour after three's own (the renderer's alpha test is not used by these). */
export function colourNodes(m: MeshStandardNodeMaterial, set: () => void) {
  const proto = (Object.getPrototypeOf(m) as N).setupDiffuseColor;
  m.setupDiffuseColor = function (this: N, builder: N) {
    proto.call(this, builder);
    set();
  } as N;
}

let blank: THREE.Texture | null = null;
const noPaint = () => (blank ??= new THREE.DataTexture(new Uint8Array(4), 1, 1));

export function strandShading(m: MeshStandardNodeMaterial, { uniforms: u, local }: StrandTag): Shading {
  const h = hairNodes(u), v = strandVaryings();
  const viewH = liveNumber(local, 'strandViewH'), wideness = liveNumber(local, 'strandWide');
  const morph = liveNumber(local, 'strandMorph'), puff = liveNumber(local, 'strandPuff');
  const roots = local.strandTex!.value as THREE.Texture;
  const texel = (i: N, k: number) => {
    const j = int(i).mul(2).add(k) as N;
    return (textureLoad(roots, ivec2(j.mod(TEX_W), j.div(TEX_W))) as N).xyz as N;
  };
  const shaved = h.num('hairShaved');
  const paintOn = h.num('hairBeardPaint'), paintFrame = h.value('hairPaintFrame');
  const paintMap = (texture((u.hairPaintMap!.value as THREE.Texture | null) ?? noPaint()) as N).onRenderUpdate(() => u.hairPaintMap!.value ?? noPaint()) as N;

  ribbonPosition(m, v, () => {
    const tri = attribute('sTri', 'vec3') as N, bary = attribute('sBary', 'vec2') as N, p1 = attribute('sP1', 'vec3') as N, p2 = attribute('sP2', 'vec3') as N;
    const look = attribute('sLook', 'vec4') as N, sAo = attribute('sAo', 'float') as N, mod = attribute('sMod', 'vec3') as N;
    const now = (mix as N)(attribute('sFrom', 'vec3'), mod, morph) as N;
    const s = (positionGeometry as N).y as N;
    const rA = texel(tri.x, 0).toVar() as N, rB = texel(tri.y, 0) as N, rC = texel(tri.z, 0) as N;
    const along = (mix as N)(texel(tri.x, 1), texel(tri.y, 1), bary.x.div(max(float(1).sub(bary.y), 1e-4))) as N;
    const nrm = (normalize as N)((mix as N)(along, texel(tri.z, 1), bary.y)).toVar() as N;
    const e1 = rB.sub(rA).toVar() as N, e2 = rC.sub(rA).toVar() as N;
    const basis = (b: N) => e1.mul(b.x).add(e2.mul(b.y)).add(nrm.mul(b.z)) as N;
    const lift = vec3(1, 1, look.z.lessThan(0.5).select(puff, 1)) as N;
    const lash = look.z.greaterThan(2.5);
    const len = lash.and(mod.z.greaterThan(0)).select(mod.x.mul(min(mod.z.div(max(length(basis(p2)), 1e-6)), 1)), now.x) as N;
    const root = rA.add(basis((vec3 as N)(bary, 0))) as N;
    const P = root.add(basis(p1.mul(s.mul(float(1).sub(s)).mul(2)).add(p2.mul(s.mul(s))).mul(len).mul(lift))).toVar() as N;
    const D = basis(p1.mul(float(1).sub(s)).add(p2.sub(p1).mul(s)).mul(lift)) as N;
    const gust = look.z.lessThan(2.5).toFloat().mul(h.gain).mul(0.1).mul(s).mul(s) as N;
    P.addAssign(skinWind(h, windFrame(h, P, nrm), gust, float(0.001)));
    positionLocal.assign(P);
    normalLocal.assign(nrm);

    const mv = (modelViewMatrix as N).mul(vec4(P, 1)).xyz as N;
    const T = normalize((modelViewMatrix as N).mul(vec4(D, 0)).xyz) as N;
    const px = pixelSize(mv, viewH);
    const taper = lash.select(float(1).sub(smoothstep(0.15, 1, s).mul(0.85)), float(1).sub(smoothstep(0.4, 1, s).mul(0.7))) as N;
    const trueW = look.x.mul(now.y).mul(wideness).mul(taper) as N;
    const t = trueW.div(px) as N;
    const w = now.y.lessThanEqual(0).select(0, t.add(2).mul(px)) as N;
    const across = (positionGeometry as N).x as N;
    v.px.assign(vec2(across.mul(t.mul(0.5).add(1)), t));
    v.fine.assign(look.z.greaterThan(0.5).select(1, clamp(look.x.mul(now.y).mul(wideness).div(px), 0, 1)));
    v.view.assign(widen(mv, T, w));
    v.T.assign(T);
    v.across.assign(across);
    v.ao.assign((mix(1, mix(0.2, 1, smoothstep(0, 0.85, s)), look.w.mul(0.65).add(0.35)) as N).mul(mix(1, sAo, 0.6)));
    v.shade.assign(look.y);
    v.kind.assign(look.z);
    v.grey.assign(lash.select(0, now.z));
    v.s.assign(s);

    // the clown's paint on the beard and moustache under it
    const mm = root.sub(paintFrame.xyz).div(paintFrame.w).mul(60) as N;
    const paint = paintMap.sample(vec2(mm.x.add(MASK.x).div(2 * MASK.x), mm.y.sub(MASK.low).div(MASK.high - MASK.low))).level(0) as N;
    let c = mix(vec3(0.78, 0.77, 0.73), vec3(0.02, 0.07, 0.5), paint.a) as N;
    c = mix(mix(c, vec3(0.55, 0.008, 0.012), paint.g), vec3(0.008), paint.b) as N;
    const cover = paintOn.mul(smoothstep(-62, -40, mm.z)).mul(max(paint.r, max(paint.g, max(paint.b, paint.a)))) as N;
    v.paint.assign(paintOn.greaterThan(0).and(look.z.lessThan(1.5)).select(vec4(c, cover), vec4(0)));
    return now.y.lessThanEqual(0).or(shaved.greaterThan(0.5).and(look.z.lessThan(1.5)));
  });

  const covered = clipNode(u), grease = h.num('hairGrease');
  colourNodes(m, () => {
    covered(positionView).discard();
    const c = strandColour(h, grease, v);
    diffuseColor.assign(vec4(mix(c, v.paint.rgb, v.paint.a.mul(smoothstep(0.05, 0.6, v.s))), strandCoverage(v)));
  });
  return strandLight(m, h.num('hairSpec'), v);
}

const hash = (p: N) => fract((sin(dot(p, vec3(127.1, 311.7, 74.7))) as N).mul(43758.5453)) as N;
function noise(p: N): N {
  const i = floor(p) as N, f0 = fract(p) as N, f = f0.mul(f0).mul(float(3).sub(f0.mul(2))) as N;
  const at = (x: number, y: number, z: number) => hash(i.add(vec3(x, y, z)));
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), f.x), mix(at(0, 1, 0), at(1, 1, 0), f.x), f.y),
    mix(mix(at(0, 0, 1), at(1, 0, 1), f.x), mix(at(0, 1, 1), at(1, 1, 1), f.x), f.y),
    f.z,
  ) as N;
}

/** The shade the hair throws on the skin under it (makeUndercoat). */
export function undercoatNodes(m: MeshStandardNodeMaterial, { uniforms: u, local }: StrandTag) {
  const h = hairNodes(u), paint = h.num('hairPaint'), shaved = h.num('hairShaved');
  const coat = (mix as N)(attribute('coatFrom', 'vec3'), attribute('coat', 'vec3'), liveNumber(local, 'strandMorph')) as N;
  const d0 = (coat.x.toVarying() as N), shadeOf = (coat.y.toVarying() as N), contact = (coat.z.toVarying() as N);
  const scalp = (attribute('coatScalp', 'float') as N).toVarying() as N, softness = (attribute('coatSoft', 'float') as N).toVarying() as N;
  const at = (positionGeometry as N).mul(((modelWorldMatrix as N).element(0).xyz as N).length()).toVarying() as N;

  colourNodes(m, () => {
    const d = clamp(d0.mul(scalp.mul(0.4).add(1)), 0, 1) as N;
    let c = mix(melaninColour(h.mel.element(1)).mul(0.5), melaninColour(h.mel.element(0)).mul(0.42), scalp) as N;
    c = max(desaturate(c, mix(h.warm.y.mul(0.55), h.warm.x.mul(0.58), scalp)), 0) as N;
    c = mix(c, melaninColour(h.mel.element(5)).mul(0.3).mul(h.greyTone), shadeOf) as N;
    const q = at.div(0.0015) as N;
    const grain = noise(q).sub(0.5).mul(float(1).sub(smoothstep(0.4, 1.2, length(fwidth(q))))) as N;
    const soft = (smoothstep(0.15, 1, d.mul(grain.mul(1.6).mul(float(1).sub(smoothstep(0.35, 0.6, d))).add(1))) as N).mul(0.66);
    const a = mix((smoothstep(0, 1, d) as N).mul(mix(0.62, 0.95, scalp)), soft, softness) as N;
    const s = (clamp(contact, 0, 1) as N).mul(CONTACT).mul(softness) as N;
    const alpha = float(1).sub(float(1).sub(a).mul(float(1).sub(s))) as N;
    const painted = alpha.mul(float(1).sub(abs(paint).mul(0.85))) as N;
    diffuseColor.assign(vec4(c.mul(a.mul(float(1).sub(s)).div(max(painted, 1e-4))), painted.mul(float(1).sub(shaved.mul(float(1).sub(scalp))))));
  });
}
