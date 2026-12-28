// The cloth's weave of src/wear.ts `fabric()` in TSL. Keep the two in step.
import {
  abs, cameraViewMatrix, dot, floor, fract, fwidth, materialColor, materialNormal, max, mix, mod, modelNormalMatrix,
  normalGeometry, normalize, positionGeometry, pow, sin, smoothstep, step, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { FABRIC, weave } from '../wear';
import type { N } from './lighting';

export function fabricNodes(m: MeshStandardNodeMaterial, kind: string, scale: number) {
  const f = FABRIC[kind];
  if (!f) return;
  const map = weave(f.map!), tile = uniform(scale / f.tile) as N, bump = uniform(f.bump) as N, mm = uniform(scale) as N;
  const at = positionGeometry as N;
  let w = pow(abs(normalize(normalGeometry)), vec3(4)) as N;
  w = w.div(w.x.add(w.y).add(w.z));
  const p = at.mul(tile);
  const x = (texture(map, p.zy) as N).xy.sub(0.5), y = (texture(map, p.xz) as N).xy.sub(0.5), z = (texture(map, p.xy) as N).xy.sub(0.5);
  const tilt = w.x.mul(vec3(0, x.y, x.x)).add(w.y.mul(vec3(y.x, 0, y.y))).add(w.z.mul(vec3(z.x, z.y, 0)));
  const axis = (v: N) => normalize((cameraViewMatrix as N).mul(vec4((modelNormalMatrix as N).mul(v), 0)).xyz) as N;
  m.normalNode = normalize((materialNormal as N).add(axis(vec3(1, 0, 0)).mul(tilt.x).mul(bump)).add(axis(vec3(0, 1, 0)).mul(tilt.y).mul(bump)).add(axis(vec3(0, 0, 1)).mul(tilt.z).mul(bump)));

  let colour = (materialColor as N).rgb;
  if (kind === 'hopsack') {
    const q = vec2(at.x.add(at.z), at.y).mul(mm).div(0.0032) as N;
    const wide = fwidth(q) as N;
    const fine = (smoothstep(0.25, 0.7, max(wide.x, wide.y)) as N).oneMinus();
    const c = floor(q) as N;
    const basket = (mod(c.x.add(c.y), 2) as N).sub(0.5).mul(0.45);
    const speck = (fract(sin(dot(c, vec2(12.99, 78.23))).mul(43758.5)) as N).sub(0.5).mul(0.3);
    colour = colour.mul(fine.mul(basket.add(speck)).add(1));
  }
  if (kind === 'flannel') {
    const q = vec2(at.x.add(at.z.mul(0.5)), at.y).mul(mm).div(0.045) as N;
    const broad = step(vec2(0.62), fract(q)) as N, thin = step(vec2(0.92), fract(q.add(0.31))) as N;
    colour = colour.mul(broad.x.add(broad.y).mul(0.3).oneMinus()).add(vec3(0.09, 0.07, 0.04).mul(max(thin.x, thin.y)));
  }
  // the weave's valleys a little darker (the vertex colours are multiplied in afterwards)
  m.colorNode = vec4(colour.mul(dot(w, vec3(x.x.add(x.y), y.x.add(y.y), z.x.add(z.y))).mul(0.5).add(1)), (materialColor as N).a);
}
