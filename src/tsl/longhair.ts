// src/longhair.ts's shader (VERTEX, PROJECT, TINT, CARD_CUT) in TSL, on the strand pieces of ./strands. Keep in step.
import type * as THREE from 'three';
import {
  abs, attribute, clamp, cos, cross, diffuseColor, dot, float, floor, fract, int, ivec2, max, min, mix, modelViewMatrix,
  normalize, normalLocal, positionGeometry, positionLocal, positionView, sin, smoothstep, textureLoad, uniform, vec2, vec3,
  vec4, varyingProperty,
} from 'three/tsl';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { clipNode } from './hair';
import type { N, Shading } from './lighting';
import { colourNodes, pixelSize, ribbonPosition, strandColour, strandCoverage, strandLight, strandVaryings, widen } from './strands';
import { cardWind, hairNodes, liveNumber, springOffset, windFrame } from './wind';

/** What makeLongHair leaves in `userData.longHair`. */
export type LongTag = {
  uniforms: Record<string, THREE.IUniform>;
  local: Record<string, THREE.IUniform>;
  points: number;
  cards: boolean;
  blend: boolean;
  frizzy: boolean;
};

const TEX_W = 256;
const hash = (n: N) => fract((sin(n) as N).mul(43758.5453)) as N;

export function longHairShading(m: MeshStandardNodeMaterial, { uniforms: u, local, points, cards, blend, frizzy }: LongTag): Shading {
  const h = hairNodes(u), v = strandVaryings();
  const seed = varyingProperty('float', 'vLongSeed') as N, lock = varyingProperty('float', 'vLongLock') as N;
  const viewH = liveNumber(local, 'longViewH'), unit = liveNumber(local, 'longUnit'), wideness = liveNumber(local, 'longWide');
  const stretch = liveNumber(local, 'longStretch'), blended = liveNumber(local, 'longBlend'), eyeY = liveNumber(local, 'longEyeY'), grow = liveNumber(local, 'longGrow');
  const chest = h.value('hairChest'), gain = h.gain;
  const curls = uniform(local.longCurl!.value as THREE.Vector4) as N, more = uniform(local.longMore!.value as THREE.Vector2) as N;
  const guides = local.longTex!.value as THREE.Texture;
  const texel = (i: N) => textureLoad(guides, ivec2(i.mod(TEX_W), i.div(TEX_W))) as N;

  ribbonPosition(m, v, () => {
    const lRoot = attribute('lRoot', 'vec3') as N, info = attribute('lInfo', 'vec4') as N, look = attribute('lLook', 'vec4') as N;
    const grown = attribute('lGrown', 'float') as N;
    const s = min((positionGeometry as N).y.mul(stretch), 1).mul(grow).toVar() as N;
    const gi = int(info.x.add(0.5)) as N;
    const f = s.mul(points - 1) as N;
    const k = int(min(floor(f), float(points - 2))) as N;
    const t = f.sub(k.toFloat()) as N;
    const at = gi.mul(points).add(k).mul(2) as N;
    const p0 = texel(at).toVar() as N, p1 = texel(at.add(2)).toVar() as N;
    const guide = (mix as N)(p0.xyz, p1.xyz, t) as N;
    const room = (mix as N)(p0.w, p1.w, t) as N;
    const outN = (normalize as N)((mix as N)(texel(at.add(1)).xyz, texel(at.add(3)).xyz, t)).toVar() as N;
    const tang = (normalize as N)(p1.xyz.sub(p0.xyz).add(1e-7)).toVar() as N;
    const sideV = (normalize as N)((cross as N)(tang, outN).add(1e-5)).toVar() as N;
    const up0 = (cross as N)(sideV, tang) as N;
    const upV = (dot(up0, outN) as N).lessThan(0).select(up0.negate(), up0).toVar() as N;
    const c = info.z as N, len = info.y as N, arc = s.mul(len) as N;
    const h1 = hash(info.w.mul(91.7)), h2 = hash(info.w.mul(47.3).add(1)), h3 = hash(info.w.mul(13.1).add(2));
    const guideSeed = hash(gi.toFloat().mul(17.31));
    const rootOff = lRoot.sub(texel(gi.mul(points).mul(2)).xyz) as N;
    const clump = curls.z.mul(c.mul(0.65).add(0.35)).mul(smoothstep(0, 0.6, s)) as N;
    let off = rootOff.mul(float(1).sub(clump.mul(0.85))) as N;
    const spread = float(0.0015).add(more.x.mul(c.mul(0.005).add(0.002))).mul(float(1).sub(clump.mul(0.8))).mul(smoothstep(0, 0.5, s)) as N;
    off = off.add(sideV.mul(h1.sub(0.5)).add(upV.mul(h2.sub(0.3))).mul(2).mul(spread));
    const pitch = max(curls.y.mul(guideSeed.mul(0.3).add(0.85)), len.mul(5).div(more.y)) as N;
    const radius = curls.x.mul(0.5).mul(c).mul(smoothstep(0.005, 0.035, arc)).mul(h3.mul(0.3).add(0.85)) as N;
    const th = arc.div(pitch).add(guideSeed).mul(6.2832).add(float(1).sub(curls.z).mul(5).mul(h1.sub(0.5))) as N;
    off = off.add(upV.mul(radius).mul((cos(th) as N).add(0.7))).add(sideV.mul(radius).mul(sin(th)).mul(smoothstep(0.25, 0.9, c)));
    const fr = curls.w.mul(0.003).mul(h3.greaterThan(0.94).select(3, 1)).mul(smoothstep(0, 0.3, s)) as N;
    off = off.add(vec3(sin(arc.mul(260).add(h1.mul(40))), sin(arc.mul(310).add(h2.mul(40))), sin(arc.mul(230).add(h3.mul(40)))).mul(fr));
    // nothing into the head
    off = off.add(outN.mul(max((dot(off, outN) as N).negate().sub(room), 0)).mul(smoothstep(0, 0.12, s)));
    const D = tang.add(upV.mul((sin(th) as N).negate()).add(sideV.mul(cos(th))).mul(radius.mul(6.2832).div(pitch))).toVar() as N;
    const P = guide.add(off).div(unit).toVar() as N;
    // below the chin it lies on his chest and shoulders
    const onChest = smoothstep(0.11, 0.23, eyeY.sub(guide.y)) as N;
    P.assign((mix as N)(P, chest.mul(vec4(P, 1)).xyz, onChest));
    D.assign((mix as N)(D, chest.mul(vec4(D, 0)).xyz, onChest));
    const frame = windFrame(h, P, outN);
    const tipW = s.mul(s).mul(gain) as N;
    const spring = springOffset(h, frame, tipW.mul(min(len.div(0.06).add(1), 4)));
    const gust = cardWind(h, frame, gain, s, guideSeed).mul(min(len.div(0.08), 2).add(1)) as N;
    P.addAssign(spring.add(gust));
    positionLocal.assign(P);
    normalLocal.assign(outN);

    const mv = (modelViewMatrix as N).mul(vec4(P, 1)).xyz as N;
    const T = normalize((modelViewMatrix as N).mul(vec4(D, 0)).xyz) as N;
    const px = pixelSize(mv, viewH);
    const wide = look.x.mul(wideness).mul(float(1).sub(smoothstep(0.6, 1, s).mul(0.6))) as N;
    const tw = wide.div(px) as N;
    const across = (positionGeometry as N).x as N;
    v.px.assign(vec2(across.mul(tw.mul(0.5).add(1)), tw));
    v.view.assign(widen(mv, T, blended.greaterThan(0.5).select(tw.add(2).mul(px), max(wide, px.mul(0.5)))));
    v.T.assign(T);
    v.across.assign(across);
    v.ao.assign((mix as N)(0.65, 1, look.z).mul((mix as N)(0.7, 1, smoothstep(0, 0.5, s))));
    v.shade.assign(look.y.mul(1.3).mul(curls.z.mul(0.6).mul(hash(info.x.mul(3.7)).sub(0.5)).add(1)));
    v.kind.assign(2);
    v.grey.assign(0);
    v.s.assign(s);
    v.fine.assign(1);
    seed.assign(info.w);
    lock.assign(gi.toFloat());
    return look.w.mul(c).greaterThan(h2).or(grown.lessThanEqual(h1));
  });

  const covered = clipNode(u), grease = h.num('hairGrease');
  const tint = u.hairTint ? h.value('hairTint') : null;
  colourNodes(m, () => {
    covered(positionView).discard();
    let c = strandColour(h, grease, v);
    if (tint) {
      const hue = fract(lock.mul(0.618034)) as N;
      const rainbow = (clamp(abs((fract(vec3(0, 0.667, 0.333).add(hue)) as N).mul(6).sub(3)).sub(1), 0, 1) as N).mul(0.6).add(0.01);
      const dye = tint.w.greaterThan(1.5).select(rainbow, tint.xyz) as N;
      c = tint.w.greaterThan(0).select(dye.mul(clamp(v.shade, 0.55, 1.5)).mul(0.85), c) as N;
    }
    if (cards && frizzy) {
      let shade = float(-1) as N;
      for (let i = 0; i < 5; i++) {
        const r = hash(seed.mul(78.233).add(i * 12.9898));
        const centre = float(-0.7 + 0.35 * i).add((sin(v.s.mul(r.mul(17).add(13)).add((fract(r.mul(7)) as N).mul(6.2832))) as N).mul(0.45)) as N;
        const hit = (abs(v.across.sub(centre)) as N).lessThan(float(1).sub(v.s.mul(0.5)).mul(0.13)).and(v.s.lessThan(r.mul(0.35).add(0.65)));
        shade = hit.select(r, shade) as N;
      }
      shade.lessThan(0).discard();
      c = c.mul(shade.mul(0.5).add(0.75));
    } else if (cards) {
      const x = v.across.mul(0.5).add(0.5).mul(9) as N;
      const r = hash((floor(x) as N).mul(12.9898).add(seed.mul(78.233)));
      (abs((fract(x) as N).sub(0.5)) as N).greaterThan(float(1).sub(v.s.mul(0.5)).mul(0.36)).or(v.s.greaterThan(r.mul(0.35).add(0.65))).discard();
      c = c.mul(r.mul(0.4).add(0.8));
    }
    diffuseColor.assign(vec4(c, blend && !cards ? strandCoverage(v) : float(1)));
  });
  return strandLight(m, h.num('hairSpec'), v);
}
