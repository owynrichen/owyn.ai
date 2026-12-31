// The style passes (src/styles: oil.ts, silent.ts and what they share in common.ts) in TSL. Keep them in step. The passes'
// order, sizes and uniforms stay in src/styles; the renderer takes these in place of the GLSL (./index nodeMaterial).
// Places are as in the GLSL, from the bottom left; a texture that was drawn into has its first row at the top (`drawn`).
import type * as THREE from 'three';
import {
  abs, atan, clamp, cos, dot, exp, float, Fn, length, max, min, mix, normalize, positionGeometry, sin, smoothstep, sqrt,
  texture, uniform, uniformArray, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { NodeMaterial } from 'three/webgpu';
import type { N } from './lighting';
import { DRAWN } from './styles-drawn';

type Uniforms = Record<string, THREE.IUniform>;
type Defines = Record<string, string | number>;

export const live = (u: THREE.IUniform) => (uniform(u.value as N) as N).onRenderUpdate(() => u.value) as N;
/** a texture as it was made: the noise */
export const made = (u: THREE.IUniform, at: N) => (texture(u.value as THREE.Texture, at) as N).onRenderUpdate(() => u.value).level(0) as N;
/** one that was drawn into, or copied from the canvas */
export const drawn = (u: THREE.IUniform, at: N) => made(u, vec2(at.x, float(1).sub(at.y)));

/** common.ts PICTURE */
export function shared(u: Uniforms) {
  const size = live(u.uSize!), weight = live(u.uFaceWeight!), face = live(u.uFace!);
  const aspect = vec2(size.x.div(size.y), 1) as N;
  const oval = (e: N, p: N, soft: number) => {
    const d = p.sub(e.xy).mul(aspect).div(max(e.zw, vec2(1e-4)));
    return float(1).sub(smoothstep(1 - soft, 1 + soft, length(d))).mul(weight) as N;
  };
  const was = (p: N) => drawn(u.tScene!, p);
  return {
    size, weight, face, aspect, was,
    picture(p: N): N {
      const c = was(p).toVar() as N, mid = vec3(0.043, 0.039, 0.035);
      const d = length(p.sub(vec2(0.5, 0.58)).div(vec2(0.7, 0.6))) as N;
      const backdrop = d.lessThan(0.55).select(mix(live(u.uBg1!), mid, d.div(0.55)), mix(mid, live(u.uBg0!), clamp(d.sub(0.55).div(0.45), 0, 1))) as N;
      return c.rgb.add(backdrop.mul(float(1).sub(c.a))) as N;
    },
    faceMask: (p: N) => oval(face, p, 0.35),
    featureMask: (p: N) => max(max(oval(live(u.uEyeL!), p, 0.6), oval(live(u.uEyeR!), p, 0.6)), oval(live(u.uMouth!), p, 0.55)) as N,
  };
}

/** a cross-fade that also holds over the CSS backdrop behind a transparent canvas */
export const faded = (was: N, to: N, by: N) => vec4(mix(was.rgb, clamp(to, 0, 1), by), (mix as N)(was.a, 1, by)) as N;

function tensor(u: Uniforms, p: N): N {
  const texel = live(u.uTexel!);
  const at = (x: number, y: number) => drawn(u.tBase!, p.add(texel.mul(vec2(x, y)))).rgb.toVar() as N;
  const a = at(-1, -1), b = at(0, -1), c = at(1, -1), d = at(-1, 0), e = at(1, 0), f = at(-1, 1), g = at(0, 1), h = at(1, 1);
  const gx = c.add(e.mul(2)).add(h).sub(a).sub(d.mul(2)).sub(f).mul(0.25).toVar() as N;
  const gy = f.add(g.mul(2)).add(h).sub(a).sub(b.mul(2)).sub(c).mul(0.25).toVar() as N;
  return vec4(dot(gx, gx), dot(gy, gy), dot(gx, gy), 1) as N;
}

function blur(u: Uniforms, p: N): N {
  const by = live(u.uStep!);
  let sum = drawn(u.tMap!, p).rgb as N, total = 1;
  for (let i = 1; i <= 4; i++) {
    const w = Math.exp(-(i * i) / 8);
    sum = sum.add(drawn(u.tMap!, p.add(by.mul(i))).rgb.add(drawn(u.tMap!, p.sub(by.mul(i))).rgb).mul(w));
    total += 2 * w;
  }
  return vec4(sum.div(total), 1) as N;
}

function paint(u: Uniforms, p: N, { RINGS, SPOKES, ANISO }: Record<string, number>): N {
  const s = shared(u), texel = live(u.uTexel!), filtered = live(u.uFiltered!);
  const t = drawn(u.tTensor!, p).rgb.toVar() as N;
  const root = sqrt(t.x.sub(t.y).mul(t.x.sub(t.y)).add(t.z.mul(t.z).mul(4))) as N;
  const l1 = t.x.add(t.y).add(root).mul(0.5).toVar() as N, l2 = t.x.add(t.y).sub(root).mul(0.5).toVar() as N;
  const v = vec2(l1.sub(t.x), t.z.negate()).toVar() as N;
  const dir = length(v).greaterThan(1e-7).select(normalize(v), vec2(0, 1)).toVar() as N;
  const anisotropy = l1.add(l2).greaterThan(1e-6).select(l1.sub(l2).div(l1.add(l2)), 0).toVar() as N;

  const radius = live(u.uRadius!).mul(float(1).sub(s.faceMask(p).mul(0.6))).mul(float(1).sub(s.featureMask(p).mul(0.5))) as N;
  const stretch = anisotropy.mul(ANISO!).add(1) as N;
  const long = dir.mul(radius).mul(stretch).mul(texel).toVar() as N, wide = vec2(dir.y.negate(), dir.x).mul(radius).div(stretch).mul(texel).toVar() as N;

  const centre = drawn(u.tBase!, p).rgb.toVar() as N;
  // the sectors' weights depend on nothing in the picture, so they are worked out here and the empty ones left out
  const m = Array.from({ length: 8 }, () => vec3(centre.mul(0.375)).toVar() as N), q = Array.from({ length: 8 }, () => vec3(centre.mul(centre).mul(0.375)).toVar() as N);
  const total = Array.from({ length: 8 }, () => 0.375);
  for (let r = 1; r <= RINGS!; r++) {
    const rr = r / RINGS!, g = Math.exp(-1.6 * rr * rr);
    for (let i = 0; i < SPOKES!; i++) {
      const a = ((i + 0.5 * r) * 2 * Math.PI) / SPOKES!;
      const c = drawn(u.tBase!, p.add(long.mul(Math.cos(a) * rr)).add(wide.mul(Math.sin(a) * rr))).rgb.toVar() as N, cc = c.mul(c).toVar() as N;
      for (let k = 0; k < 8; k++) {
        const w = Math.max(0, Math.cos(a - (k * Math.PI) / 4)) ** 4 * g;
        if (w < 1e-6) continue;
        m[k].addAssign(c.mul(w));
        q[k].addAssign(cc.mul(w));
        total[k]! += w;
      }
    }
  }
  const sum = vec4(0).toVar() as N;
  for (let k = 0; k < 8; k++) {
    const mean = m[k].div(total[k]!).toVar() as N;
    const spread = abs(q[k].div(total[k]!).sub(mean.mul(mean))) as N;
    const sigma = min(dot(spread, vec3(1)), 0.2).mul(500).toVar() as N, s2 = sigma.mul(sigma).toVar() as N;
    const w = float(1).div(s2.mul(s2).add(1)).toVar() as N;
    sum.addAssign(vec4(mean.mul(w), w));
  }

  const two = mix(vec2(-0.342, 0.94), vec2(dir.x.mul(dir.x).sub(dir.y.mul(dir.y)), dir.x.mul(dir.y).mul(2)), smoothstep(0.15, 0.6, anisotropy)).toVar() as N;
  const angle = (atan as N)(two.y, two.x).mul(0.5) as N;
  const cell = max(2, filtered.y.div(260)) as N;
  const along = vec2(cos(angle), sin(angle)).mul(cell).mul(0.7).toVar() as N, px = p.mul(filtered).toVar() as N;
  let height = float(0) as N;
  for (let i = -6; i <= 6; i++) height = height.add(made(u.tNoise!, px.add(along.mul(i)).div(cell.mul(128))).r);
  return vec4(sum.rgb.div(max(sum.w, 1e-6)), clamp(height.div(13).sub(0.5).mul(2.5).add(0.5), 0, 1)) as N;
}

function final(u: Uniforms, p: N, defines: Defines): N {
  const s = shared(u), by = live(u.uMix!), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const original = s.picture(p).toVar() as N;
  let c = original;
  if (defines.PAINTED) {
    const here = drawn(u.tPaint!, p).toVar() as N;
    c = mix(here.rgb, original, max(eyes.mul(0.8), face.mul(0.15))) as N;
    const px = vec2(-1, 1).mul(max(1, s.size.y.div(700))).div(s.size) as N;
    const relief = drawn(u.tPaint!, p.add(px)).a.sub(drawn(u.tPaint!, p.sub(px)).a) as N;
    const thick = mix(0.08, 1, live(u.uBrush!)).mul(float(1).sub(face.mul(0.8))).mul(float(1).sub(eyes)) as N;
    c = c.mul(thick.mul(relief.mul(0.38).add(here.a.sub(0.5).mul(0.08))).add(1));
  }
  c = c.toVar();
  // grade
  const l = dot(c, vec3(0.2126, 0.7152, 0.0722)).toVar() as N;
  c = mix(vec3(l), c, 0.92).toVar() as N;
  c = mix(c.mul(vec3(1.06, 0.98, 0.86)).add(vec3(0.022, 0.012, 0.004)), c.mul(vec3(1.04, 1, 0.84)), smoothstep(0.1, 0.7, l)).toVar() as N;
  c = mix(c, c.mul(c).mul(float(3).sub(c.mul(2))), float(1).sub(eyes).mul(0.35)) as N;
  const away = length(p.sub(s.face.xy).mul(s.aspect).div(vec2(0.55, 0.65))) as N;
  c = c.mul(float(1).sub(smoothstep(0.35, 1.25, away).mul(0.42).mul(float(1).sub(face)).mul(max(s.weight, 0.5))));
  // canvas
  const thread = max(3, s.size.y.div(320)) as N, w = at.mul(6.2831853).div(thread) as N;
  const grain = made(u.tNoise!, at.div(thread.mul(0.6 * 128))).g.sub(0.5) as N;
  const weave = (sin(w.x) as N).add(sin(w.y)).mul(0.3).add(grain) as N;
  c = c.mul(weave.mul(0.07).mul(float(1).sub(face.mul(0.6))).mul(float(1).sub(eyes)).add(1));
  return faded(s.was(p), c, by);
}

function film(u: Uniforms, p: N, { SCRATCHES, SPECKS }: Record<string, number>): N {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N;
  const l0 = dot(s.picture(p.add(live(u.uWeave!))), vec3(0.299, 0.587, 0.114)).toVar() as N;
  const l = mix(l0, l0.mul(l0).mul(float(3).sub(l0.mul(2))), 0.45).mul(0.94).add(0.03).toVar() as N;
  const out = l.mul(vec3(1 + 0.6 * 0.12, 1, 1 - 0.6 * 0.18)).toVar() as N;
  const thread = max(1, s.size.y.div(700)) as N;
  const grain = made(u.tNoise!, at.div(thread.mul(128)).add(live(u.uGrain!))).r.sub(0.5) as N;
  out.addAssign(grain.mul(0.26).mul(float(1).sub(face.mul(0.6))).mul(float(1).sub(l.mul(0.5))));
  const keep = float(1).sub(face.mul(0.65)).mul(float(1).sub(s.featureMask(p))).toVar() as N;
  const px = max(1, s.size.y.div(900)).toVar() as N;
  const scratches = uniformArray(u.uScratch!.value as N, 'vec4') as N, specks = uniformArray(u.uSpeck!.value as N, 'vec4') as N;
  for (let i = 0; i < SCRATCHES!; i++) {
    const e = scratches.element(i);
    const wobble = made(u.tNoise!, vec2(i * 0.31, p.y.mul(2))).g.sub(0.5).mul(1.6).mul(px).div(s.size.x) as N;
    const d = abs(p.x.sub(e.x).sub(e.w.mul(p.y.sub(0.5))).sub(wobble)).mul(s.size.x).div(px) as N;
    const broken = smoothstep(0.25, 0.45, made(u.tNoise!, vec2(i * 0.57, p.y.mul(0.9))).b) as N;
    out.addAssign(e.z.mul(within(e.y.mul(0.5), e.y, d)).mul(broken).mul(keep));
  }
  for (let i = 0; i < SPECKS!; i++) {
    const e = specks.element(i);
    const d = p.sub(e.xy).mul(s.size).div(px).toVar() as N;
    const ragged = made(u.tNoise!, d.mul(0.02).add(e.xy)).a.sub(0.5).mul(e.z) as N;
    out.addAssign(e.w.mul(within(e.z.mul(0.6), e.z, length(d).add(ragged))).mul(keep));
  }
  const edge = length(p.sub(0.5).mul(vec2(1.3, 1.15))) as N;
  out.mulAssign(float(1).sub(smoothstep(0.26, 0.78, edge).mul(0.86).mul(float(1).sub(face.mul(0.5)))).mul(live(u.uFlicker!)));
  return faded(s.was(p), out, live(u.uMix!));
}
/** 1 inside `inner`, 0 past `outer`; an absent mark has both 0, where smoothstep is undefined */
const within = (inner: N, outer: N, d: N) => float(1).sub(smoothstep(inner, max(outer, inner.add(1e-4)), d)) as N;

const PASSES: Record<string, (u: Uniforms, p: N, d: never) => N> = {
  base: (u, p) => vec4(shared(u).picture(p), 1) as N,
  tensor, blur, paint, final, film,
};


export function styleTwin(m: THREE.ShaderMaterial) {
  const out = new NodeMaterial();
  Object.assign(out, { depthTest: false, depthWrite: false, blending: m.blending, fog: false, lights: false, toneMapped: false });
  out.vertexNode = vec4((positionGeometry as N).xy, 0, 1) as N;
  out.fragmentNode = (Fn as N)(() => (PASSES[m.userData.stylePass as string] ?? DRAWN[m.userData.stylePass as string])!(m.uniforms, uv() as N, (m.defines ?? {}) as never))();
  out.customProgramCacheKey = () => `owyn-style-${out.uuid}`;
  return out;
}
