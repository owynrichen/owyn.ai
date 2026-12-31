// The twins of the drawn and printed styles (src/styles: comic.ts and the files beside it). Keep them in step.
import { clamp, dot, float, floor, fract, length, max, mix, smoothstep, sqrt, step, vec2, vec3 } from 'three/tsl';
import type * as THREE from 'three';
import type { N } from './lighting';
import { drawn, faded, live, shared } from './styles';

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

export const DRAWN: Record<string, Pass> = { comic };
