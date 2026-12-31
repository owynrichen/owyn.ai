// The twins of the drawn and printed styles (src/styles: comic.ts and the files beside it). Keep them in step.
import { abs, cos, min, clamp, dot, exp, float, floor, fract, length, max, mix, smoothstep, sqrt, step, vec2, vec3 } from 'three/tsl';
import type * as THREE from 'three';
import type { N } from './lighting';
import { drawn, faded, live, made, shared } from './styles';

type Uniforms = Record<string, THREE.IUniform>;
type Pass = (u: Uniforms, p: N, d: Record<string, number>) => N;

const luma = (c: N) => dot(c, vec3(0.299, 0.587, 0.114)) as N;
/** the Sobel pair of a softened picture's brightness, `t` apart */
function edges(u: Uniforms, key: string, p: N, t: N): N {
  const at = (x: number, y: number) => luma(drawn(u[key]!, p.add(t.mul(vec2(x, y)))).rgb).toVar() as N;
  const a = at(-1, -1), b = at(0, -1), c = at(1, -1), d = at(-1, 0), e = at(1, 0), f = at(-1, 1), g = at(0, 1), h = at(1, 1);
  return vec2(c.add(e.mul(2)).add(h).sub(a).sub(d.mul(2)).sub(f), f.add(g.mul(2)).add(h).sub(a).sub(b.mul(2)).sub(c)) as N;
}

const comic: Pass = (u, p, { SOFT }) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const original = s.picture(p).toVar() as N;
  let c = original, line = float(0) as N;
  if (SOFT) {
    c = mix(drawn(u.tSoft0!, p).rgb, original, max(eyes.mul(0.7), face.mul(0.2))) as N;
    const t = vec2(max(1, s.size.y.div(600))).div(s.size) as N;
    line = smoothstep(face.mul(0.12).add(0.2), face.mul(0.12).add(0.44), length(edges(u, 'tSoft0', p, t))).mul(float(1).sub(eyes.mul(0.45))) as N;
  }
  c = c.toVar();
  const l = luma(c).toVar() as N;
  const x = (l.pow(0.85) as N).mul(4).add(0.5).toVar() as N;
  const band = floor(x).add(smoothstep(0.3, 0.7, fract(x))).sub(0.5).div(4) as N;
  let flat = c.mul(band.mul(1.12).add(0.03).div(max(l, 0.03))).toVar() as N;
  flat = mix(vec3(luma(flat)), flat, 1.3) as N;
  flat = mix(flat, original.mul(1.1), eyes.mul(0.5)).toVar() as N;
  const cell = max(4, s.size.y.div(110)).mul(float(1).sub(face.mul(0.35))) as N;
  const g = at.div(cell).toVar() as N;
  const r = vec2(g.x.add(g.y), g.y.sub(g.x)).mul(0.7071) as N;
  const dark = clamp(float(0.42).sub(l).mul(2.2), 0, 1).toVar() as N;
  const dots = float(1).sub(smoothstep(-0.12, 0.12, length(fract(r).sub(0.5)).sub(sqrt(dark).mul(0.55)))).mul(step(0.001, dark)) as N;
  flat = flat.mul(float(1).sub(dots.mul(0.55).mul(float(1).sub(eyes)).mul(float(1).sub(face.mul(0.4)))));
  return faded(s.was(p), mix(flat, vec3(0.03, 0.02, 0.03), line), live(u.uMix!));
};

function hatch(u: Uniforms, p: N, x: number, y: number, thread: N): N {
  const q = vec2(dot(p, vec2(-y, x)), dot(p, vec2(x, y))) as N;
  return smoothstep(0.34, 0.66, made(u.tNoise!, q.div(vec2(1.6, 22).mul(thread).mul(128))).r) as N;
}

const sketch: Pass = (u, p, { SOFT }) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const l = luma(s.picture(p)).toVar() as N;
  let line = float(0) as N, tone = l;
  if (SOFT) {
    const fine = luma(drawn(u.tSoft0!, p).rgb).toVar() as N, broad = luma(drawn(u.tSoft1!, p).rgb).toVar() as N;
    line = smoothstep(0.015, 0.11, broad.sub(fine).div(broad.add(0.12))).mul(float(1).sub(face.mul(0.25).mul(float(1).sub(eyes)))) as N;
    tone = mix(mix(fine, broad, 0.4), l, eyes.mul(0.55).add(0.35)) as N;
  }
  let dark = float(1).sub((clamp(tone, 0, 1) as N).pow(float(0.62).sub(face.mul(0.12)))) as N;
  dark = mix(dark, smoothstep(0.1, 0.95, dark), 0.5).toVar() as N;
  const thread = max(1, s.size.y.div(800)).toVar() as N;
  const first = hatch(u, at, 0.707, 0.707, thread), second = hatch(u, at, 0.906, -0.423, thread);
  let shade = dark.mul(first.mul(0.75).add(0.5)).add(smoothstep(0.45, 0.85, dark).mul(second).mul(0.35)) as N;
  shade = mix(shade, dark.mul(1.05), eyes.mul(0.75)).mul(float(1).sub(face.mul(0.18))) as N;
  const ink = clamp(shade.mul(0.88).add(line.mul(0.85)), 0, 1).toVar() as N;
  const tooth = made(u.tNoise!, at.div(thread.mul(1.4 * 128))).g.sub(0.5).toVar() as N;
  const paper = vec3(0.93, 0.9, 0.83).add(tooth.mul(0.09)) as N;
  return faded(s.was(p), mix(paper, vec3(0.13, 0.12, 0.12), clamp(ink.add(tooth.mul(0.3).mul(ink)), 0, 1)), live(u.uMix!));
};

const water: Pass = (u, p, { PAINTED }) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const original = s.picture(p).toVar() as N;
  const unit = max(1, s.size.y.div(800)).toVar() as N;
  const px = at.div(unit).toVar() as N;
  const noise = (q: N) => made(u.tNoise!, q) as N;
  let c = original, edge = float(0) as N;
  if (PAINTED) {
    const wander = noise(px.div(2200)).rg.sub(0.5).add(noise(px.div(700)).ba.sub(0.5).mul(0.35)) as N;
    const to = p.add(wander.mul(9).mul(unit).div(s.size).mul(float(1).sub(face.mul(0.85))).mul(float(1).sub(eyes))).toVar() as N;
    c = drawn(u.tPaint!, to).rgb;
    const t = unit.mul(2.5).div(s.size).toVar() as N;
    const at2 = (d: N) => luma(drawn(u.tPaint!, d).rgb) as N;
    const gx = at2(to.add(vec2(t.x, 0))).sub(at2(to.sub(vec2(t.x, 0)))) as N;
    const gy = at2(to.add(vec2(0, t.y))).sub(at2(to.sub(vec2(0, t.y)))) as N;
    edge = smoothstep(0.03, 0.28, length(vec2(gx, gy))).mul(float(1).sub(face.mul(0.6))).toVar() as N;
    c = mix(c, original, max(eyes.mul(0.75), face.mul(0.2))) as N;
  }
  c = (clamp(c, 0, 1) as N).pow(vec3(float(0.8).sub(face.mul(0.08)))).toVar() as N;
  c = mix(vec3(luma(c)), c, 1.18) as N;
  c = float(1).sub(c.oneMinus().mul(float(0.9).sub(face.mul(0.08)).add(eyes.mul(0.1)))).toVar() as N;
  const pool = noise(px.div(6500).add(0.37)).r.sub(0.5) as N;
  const grain = noise(px.div(200)).g.sub(0.5).toVar() as N;
  const density = pool.mul(1.5).add(grain.mul(0.7)).mul(float(1).sub(face.mul(0.6))).add(edge.mul(1.6)).mul(float(1).sub(eyes)) as N;
  c = c.sub(c.sub(c.mul(c)).mul(density)) as N;
  c = c.mul(float(1).sub(edge.mul(0.22).mul(float(1).sub(eyes))));
  const tooth = noise(px.div(330).add(0.11)).b.sub(0.5) as N;
  const paper = vec3(0.96, 0.945, 0.9).add(tooth.mul(0.07)).toVar() as N;
  c = c.mul(paper.add(0.02));
  const border = length(p.sub(0.5).mul(vec2(1.15, 1))).add(noise(px.div(3500).add(0.71)).a.sub(0.5).mul(0.22)).add(grain.mul(0.05)) as N;
  c = mix(c, paper, smoothstep(0.47, 0.6, border).mul(float(1).sub(face))) as N;
  return faded(s.was(p), c, live(u.uMix!));
};

const matrix: Pass = (u, p) => {
  const s = shared(u);
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const frag = p.mul(s.size).toVar() as N;
  const fixedAt = (texel: N) => made(u.tNoise!, fract(texel.div(128)).mul(128).floor().add(0.5).div(128)) as N;
  const coarse = floor(max(s.size.y.div(62).mul(vec2(0.7, 1)), vec2(7, 10))).toVar() as N;
  const inFace = s.faceMask(floor(frag.div(coarse)).add(0.5).mul(coarse).div(s.size)).greaterThan(0.4) as N;
  const size = inFace.select(floor(coarse.mul(0.55)), coarse).toVar() as N;
  const cell = floor(frag.div(size)).toVar() as N;
  const lum = (luma(s.picture(cell.add(0.5).mul(size).div(s.size))).pow(0.75) as N).toVar() as N;
  const column = fixedAt(vec2(cell.x, size.y)).toVar() as N;
  const row = floor(s.size.y.div(size.y)).sub(cell.y).add(64) as N;
  const period = floor(column.g.mul(30)).add(18).toVar() as N;
  const time = live(u.uTime!);
  const behind = fract(time.mul(column.r.mul(7).add(4)).add(column.b.mul(period)).sub(row).div(period)).mul(period).toVar() as N;
  const trail = exp(behind.div(-8)) as N;
  const lead = float(1).sub(step(1, behind)) as N;
  const own = fixedAt(cell.add(vec2(37, 11))).toVar() as N;
  const which = floor(fixedAt(cell.add(vec2(floor(time.mul(own.r.add(0.3)).add(own.g.mul(7))).mul(13), 5))).r.mul(24)) as N;
  const local = fract(frag.div(size)).mul(vec2(7, 9)).sub(1).toVar() as N;
  const inside = step(0, local.x).mul(step(local.x, 5)).mul(step(0, local.y)).mul(step(local.y, 7)) as N;
  const bit = clamp(floor(local), vec2(0), vec2(4, 6)) as N;
  const on = step(0.52, fixedAt(vec2(bit.x.add(which.mul(5)), bit.y.add(64))).g).mul(inside).toVar() as N;
  const green = vec3(0.18, 1, 0.38);
  const under = luma(s.picture(p)).pow(0.9) as N;
  let c = vec3(0, 0.025, 0.008).add(green.mul(under).mul(face.mul(0.3).add(eyes.mul(0.3)).add(0.3))) as N;
  c = c.add(green.mul(on).mul(lum.add(0.05)).mul(trail.mul(1.2).add(0.2)).mul(float(1).sub(eyes.mul(0.35))));
  c = c.add(vec3(0.55, 0.9, 0.65).mul(on).mul(lead).mul(lum.mul(0.6).add(0.2)).mul(float(1).sub(face)));
  const line = max(2, floor(s.size.y.div(420))) as N;
  c = c.mul(float(1).sub(step(0.5, fract(frag.y.div(line.mul(2)))).mul(0.18)));
  return faded(s.was(p), c, live(u.uMix!));
};

const portrait: Pass = (u, p, { PAINTED }) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const original = s.picture(p).toVar() as N;
  let c = original;
  if (PAINTED) c = mix(drawn(u.tPaint!, p).rgb, original, max(eyes.mul(0.85), face.mul(0.35))) as N;
  c = c.toVar();
  c = mix(c, c.mul(c).mul(float(3).sub(c.mul(2))), float(1).sub(eyes).mul(0.4)).toVar() as N;
  const l = luma(c).toVar() as N;
  const warm = clamp(c.r.sub(c.b).mul(3), 0, 1) as N;
  c = mix(vec3(l), c, mix(0.85, 1.35, warm)) as N;
  c = c.mul(mix(vec3(1.02, 0.97, 0.92), vec3(1.07, 1.01, 0.88), smoothstep(0.2, 0.8, l))).toVar() as N;
  if (PAINTED) {
    const noise = (q: N) => made(u.tNoise!, q) as N;
    const start = at.div(max(1, s.size.y.div(800)).mul(17)).toVar() as N;
    const q = start.add(noise(start.div(40)).ba.sub(0.5).mul(0.9)).toVar() as N;
    const cell = floor(q).toVar() as N;
    const near = float(8).toVar() as N, next = float(8).toVar() as N;
    for (let y = -1; y <= 1; y++)
      for (let x = -1; x <= 1; x++) {
        const other = cell.add(vec2(x, y)).toVar() as N;
        const d = length(q.sub(other.add(noise(fract(other.div(128)).mul(128).add(0.5).div(128)).rg))).toVar() as N;
        next.assign(min(next, max(near, d)));
        near.assign(min(near, d));
      }
    const shown = float(1).sub(smoothstep(0.02, 0.1, next.sub(near))).mul(float(1).sub(face)).mul(float(1).sub(eyes)).toVar() as N;
    c = c.mul(float(1).sub(shown.mul(0.22))).add(shown.mul(0.025));
  }
  const edge = length(p.sub(vec2(0.5, 0.54)).mul(vec2(1.2, 1))) as N;
  c = c.mul(float(1).sub(smoothstep(0.3, 0.75, edge).mul(0.5).mul(float(1).sub(face))));
  return faded(s.was(p), c, live(u.uMix!));
};

const ink: Pass = (u, p, { SOFT }) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const original = s.picture(p).toVar() as N;
  const l = luma(original).toVar() as N;
  let line = float(0) as N, tone = l;
  const unit = max(1, s.size.y.div(800)).toVar() as N;
  const px = at.div(unit).toVar() as N;
  const noise = (q: N) => made(u.tNoise!, q) as N;
  if (SOFT) {
    const fine = luma(drawn(u.tSoft0!, p).rgb).toVar() as N, broad = luma(drawn(u.tSoft1!, p).rgb).toVar() as N;
    const dry = noise(px.div(260)).b.sub(0.5) as N;
    line = smoothstep(0.03, 0.12, broad.sub(fine).div(broad.add(0.12)).add(dry.mul(0.04).mul(float(1).sub(face)))).mul(float(1).sub(face.mul(0.3).mul(float(1).sub(eyes)))).toVar() as N;
    const bleed = noise(px.div(900)).rg.sub(0.5).mul(12).mul(unit).div(s.size) as N;
    tone = mix(luma(drawn(u.tSoft2!, p.add(bleed.mul(float(1).sub(face)))).rgb), l, max(eyes.mul(0.8), face.mul(0.3))) as N;
  }
  const t = (clamp(tone, 0, 1) as N).pow(float(0.6).sub(face.mul(0.12))).toVar() as N;
  const under = (a: number, b: number) => float(1).sub(smoothstep(a, b, t)) as N;
  let wash = under(0.54, 0.66).mul(0.24).add(under(0.34, 0.46).mul(0.26)).add(under(0.15, 0.27).mul(0.3)) as N;
  wash = wash.add(float(1).sub(t).mul(0.1).mul(face));
  const tooth = noise(px.div(220)).g.sub(0.5).toVar() as N;
  const pool = noise(px.div(3000).add(0.53)).a.sub(0.5) as N;
  wash = wash.mul(pool.mul(0.5).add(tooth.mul(0.35)).add(1)).mul(float(1).sub(face.mul(0.3)));
  const amount = clamp(max(wash, line), 0, 1) as N;
  const paper = vec3(0.95, 0.925, 0.87).add(tooth.mul(0.06)) as N;
  let c = mix(paper, vec3(0.07, 0.07, 0.09), amount.mul(0.95)).toVar() as N;
  c = mix(c, c.mul(original.add(0.55)), eyes.mul(0.25)) as N;
  return faded(s.was(p), c, live(u.uMix!));
};

const popart: Pass = (u, p, { SOFT }) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N, eyes = s.featureMask(p).toVar() as N;
  const original = s.picture(p).toVar() as N;
  let c = original, line = float(0) as N;
  if (SOFT) {
    c = mix(drawn(u.tSoft0!, p).rgb, original, eyes.mul(0.85)) as N;
    const t = vec2(max(1, s.size.y.div(550))).div(s.size) as N;
    line = smoothstep(face.mul(0.12).add(0.18), face.mul(0.12).add(0.38), length(edges(u, 'tSoft0', p, t))).mul(float(1).sub(eyes.mul(0.5))) as N;
  }
  const l = (clamp(luma(c), 0, 1) as N).pow(0.75).toVar() as N;
  const cell = max(5, s.size.y.div(85)).mul(float(1).sub(face.mul(0.6))) as N;
  const g = at.div(cell).toVar() as N;
  const d = length(fract(vec2(g.x.add(g.y), g.y.sub(g.x)).mul(0.7071)).sub(0.5)).toVar() as N;
  const black = vec3(0.04, 0.03, 0.08), blue = vec3(0.07, 0.25, 0.68), red = vec3(0.87, 0.13, 0.16), yellow = vec3(1, 0.84, 0.12), white = vec3(0.98, 0.96, 0.9);
  const x = l.mul(4).toVar() as N;
  const by = (a: N, b: N, cc: N, dd: N) => x.lessThan(1).select(a, x.lessThan(2).select(b, x.lessThan(3).select(cc, dd))) as N;
  const dot1 = float(1).sub(smoothstep(-0.07, 0.07, d.sub(sqrt(fract(x)).mul(0.68)))) as N;
  const room = mix(by(black, blue, red, yellow), by(blue, red, yellow, white), dot1) as N;
  const shade = clamp(float(0.82).sub(l).mul(1.5), 0, 1).toVar() as N;
  const dot2 = float(1).sub(smoothstep(-0.12, 0.12, d.sub(sqrt(shade).mul(0.62)))) as N;
  let skin = mix(vec3(1, 0.86, 0.72), vec3(0.9, 0.25, 0.25), dot2.mul(step(0.001, shade))) as N;
  skin = mix(skin, blue, float(1).sub(smoothstep(0.2, 0.34, l))) as N;
  const solid = mix(black, mix(vec3(0.75, 0.16, 0.18), white, smoothstep(0.55, 0.68, l)), smoothstep(0.24, 0.34, l)) as N;
  let out = mix(room, skin, smoothstep(0.2, 0.5, face)) as N;
  out = mix(out, solid, smoothstep(0.25, 0.6, eyes)) as N;
  return faded(s.was(p), mix(out, black, line), live(u.uMix!));
};

const vhs: Pass = (u, p) => {
  const s = shared(u), at = p.mul(s.size) as N;
  const face = s.faceMask(p).toVar() as N;
  const q = p.sub(0.5).toVar() as N;
  const curved = q.mul(dot(q, q).mul(0.045).add(1 - 0.012)).add(0.5) as N;
  const unit = max(1, s.size.y.div(600)).toVar() as N;
  const noiseAt = live(u.uNoiseAt!);
  const row = floor(at.y.div(unit.mul(2))) as N;
  const jitter = made(u.tNoise!, vec2(fract(row.div(128)).mul(128).add(0.5).div(128), noiseAt.y)).r.sub(0.5) as N;
  const to = curved.add(vec2(jitter.mul(1.6).mul(unit).div(s.size.x).mul(float(1).sub(face.mul(0.8))), 0)).toVar() as N;
  const l = luma(s.picture(to)).toVar() as N;
  const apart = unit.mul(3).div(s.size.x).mul(float(1).sub(face.mul(0.4))).toVar() as N;
  let chroma = vec3(0) as N;
  for (let i = 0; i < 5; i++) {
    const v = s.picture(to.add(vec2(apart.mul(i - 1.2), 0))).toVar() as N;
    chroma = chroma.add(v.sub(luma(v)).mul(0.2));
  }
  let c = chroma.mul(1.3).add(l).toVar() as N;
  const ahead = luma(s.picture(to.add(vec2(unit.mul(1.5).div(s.size.x), 0)))) as N;
  c = c.add(vec3(ahead.sub(l).mul(0.3).mul(float(1).sub(face)), 0, 0)) as N;
  c = c.mul(0.92).add(vec3(0.035, 0.03, 0.05));
  const snow = made(u.tNoise!, at.div(vec2(3, 1).mul(unit).mul(128)).add(noiseAt)).g.sub(0.5) as N;
  c = c.add(snow.mul(0.1).mul(float(1).sub(face.mul(0.5))));
  const period = max(3, floor(s.size.y.div(300))) as N;
  const scan = float(0.5).sub((cos(at.y.mul(6.2831853).div(period)) as N).mul(0.5)) as N;
  c = c.mul(float(1).sub(scan.mul(0.22).mul(float(1).sub(face.mul(0.5)))));
  c = c.mul(float(1).sub(smoothstep(0.4, 0.75, length(q.mul(vec2(1.1, 1)))).mul(0.45)).mul(1.08));
  const beyond = abs(curved.sub(0.5)).toVar() as N;
  c = c.mul(float(1).sub(step(0.5, max(beyond.x, beyond.y))));
  return faded(s.was(p), c, live(u.uMix!));
};

const pixel: Pass = (u, p) => {
  const s = shared(u), frag = p.mul(s.size).toVar() as N;
  const big = max(4, floor(s.size.y.div(100))).toVar() as N;
  const mid = floor(frag.div(big)).add(0.5).mul(big).div(s.size).toVar() as N;
  const size = s.featureMask(mid).greaterThan(0.3).select(max(2, floor(big.div(4))), s.faceMask(mid).greaterThan(0.4).select(max(2, floor(big.div(2))), big)).toVar() as N;
  const cell = floor(frag.div(size)).toVar() as N;
  let c = (s.picture(cell.add(0.5).mul(size).div(s.size)).pow(vec3(0.9)) as N).toVar() as N;
  c = mix(vec3(luma(c)), c, 1.25) as N;
  const bayer2 = (a: N) => {
    const f = floor(a).toVar() as N;
    return fract(f.x.mul(0.5).add(f.y.mul(f.y).mul(0.75))) as N;
  };
  const dither = bayer2(cell.mul(0.5)).mul(0.25).add(bayer2(cell)).sub(0.47) as N;
  c = floor(c.mul(6).add(0.5).add(dither.mul(0.8))).div(6) as N;
  return faded(s.was(p), c, live(u.uMix!));
};

export const DRAWN: Record<string, Pass> = { comic, sketch, water, matrix, portrait, ink, popart, vhs, pixel };
