// src/layers.ts's overlays (LAYER_SURFACE, LAYER_NORMAL, the cloth's grime) in TSL. Keep them in step. The paint,
// grease and shaving on the hair are in ./hair, ./beard and ./strands.
import * as THREE from 'three';
import {
  attribute, clamp, diffuseColor, dot, float, floor, fract, materialRoughness, max, mix, positionGeometry, sin, smoothstep,
  texture, uniform, vec2, vec3,
} from 'three/tsl';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { MASK, type LayerUniforms } from '../layers';
import type { N } from './lighting';

const hash = (p: N) => fract((sin(dot(p, vec3(127.1, 311.7, 74.7))) as N).mul(43758.5453)) as N;
export function layerNoise(p: N): N {
  const i = floor(p) as N, f0 = fract(p) as N, f = f0.mul(f0).mul(float(3).sub(f0.mul(2))) as N;
  const at = (x: number, y: number, z: number) => hash(i.add(vec3(x, y, z)));
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), f.x), mix(at(0, 1, 0), at(1, 1, 0), f.x), f.y),
    mix(mix(at(0, 0, 1), at(1, 0, 1), f.x), mix(at(0, 1, 1), at(1, 1, 1), f.x), f.y),
    f.z,
  ) as N;
}
const noise3 = (p: N, a: number, b: number, c: number) => vec3(layerNoise(p.add(a)), layerNoise(p.add(b)), layerNoise(p.add(c))) as N;

let blank: THREE.Texture | null = null;
/** a mask that is drawn, and redrawn per head, after the material may have been built */
function mask(u: { value: THREE.Texture | null }, uv: N): N {
  const get = () => u.value ?? (blank ??= new THREE.DataTexture(new Uint8Array(4), 1, 1));
  return (texture(get(), uv) as N).onRenderUpdate(get);
}

/**
 * Paint, soot and sweat on the skin (LAYER_SURFACE). `eyeMid`, `ipd`: the face's frame; `crease`: 1 in the folds.
 * `roughness` and `colour` are taken and given back changed; `bump` is the object-space tilt of the normal.
 */
export function skinLayers(u: LayerUniforms, body: boolean, eyeMid: N, ipd: N, crease: N) {
  const mm = (positionGeometry as N).sub(eyeMid).div(ipd).mul(60) as N;
  const muv = vec2(mm.x.add(MASK.x).div(2 * MASK.x), mm.y.sub(MASK.low).div(MASK.high - MASK.low)) as N;
  const amount = uniform(u.layerAmount.value) as N;
  const front = (body ? float(0) : smoothstep(-62, -40, mm.z)) as N;
  const fine = layerNoise(mm.mul(0.9)), mid = layerNoise(mm.mul(0.16)), broad = layerNoise(mm.mul(0.055));
  const grime = mask(u.layerGrime, muv).mul(front) as N;
  const soot = amount.y.mul(clamp(
    grime.r.mul(mid.mul(1.1).add(0.35)).mul(fine.mul(0.5).add(0.75)).add((smoothstep(0.45, 0.8, broad) as N).mul(mid.add(0.5)).mul(0.55)).add(crease.mul(0.9)).add(0.12),
    0, 1,
  )) as N;
  const wet = amount.z.mul(clamp((max(grime.g, 0.35) as N).mul(mid.mul(0.8).add(0.6)), 0, 1)) as N;
  const bead = (smoothstep(0.78, 0.9, layerNoise(mm.mul(0.55).add(9))) as N).mul(wet) as N;
  const bump = noise3(mm.mul(0.7), 3, 17, 41).sub(0.5).mul(0.12).mul(soot)
    .add(noise3(mm.mul(0.55), 11, 23, 31).sub(0.5).mul(0.5).mul(bead)) as N;
  const paint = body ? null : (mask(u.layerPaint, muv).mul(front).mul(amount.x) as N);
  const painted = (paint ? max(paint.r, max(paint.g, max(paint.b, paint.a))) : float(0)) as N;

  return {
    bump,
    /** greasepaint fills the pores */
    detail: float(1).sub(painted.mul(0.6)) as N,
    roughness(r: N): N {
      let out = (mix as N)(r, 0.85, soot.mul(0.7)) as N;
      out = (mix as N)(out, 0.26, wet.mul(0.85));
      out = (mix as N)(out, 0.12, bead);
      if (paint) out = (mix as N)(out, (mix as N)(0.6, 0.32, max(amount.z, paint.g)), painted.mul(0.85));
      return clamp(out, 0.1, 1) as N;
    },
    colour(c: N): N {
      let out = (mix as N)(c, c.mul(vec3(0.16, 0.13, 0.11)), soot.mul(0.85)) as N;
      if (!paint) return out;
      const cover = fine.mul(0.1).add(0.9) as N;
      out = (mix as N)(out, vec3(0.78, 0.77, 0.73).mul(mid.mul(0.07).add(0.95)), paint.r.mul(cover));
      out = (mix as N)(out, vec3(0.02, 0.07, 0.5), paint.a.mul(cover));
      out = (mix as N)(out, vec3(0.55, 0.008, 0.012), paint.g.mul(cover));
      return (mix as N)(out, vec3(0.008), paint.b.mul(cover)) as N;
    },
  };
}

/** The dirt on a garment (grimy), over whatever the material already does; `scale`: mm per unit of its geometry. */
export function grimeNodes(m: MeshStandardNodeMaterial, amount: { value: number }, scale: number) {
  const dirtBy = (uniform(amount.value) as N).onRenderUpdate(() => amount.value) as N;
  const at = (attribute('position', 'vec3') as N).mul(scale).toVarying() as N;
  const patchy = smoothstep(0.35, 0.75, layerNoise(at.mul(0.018)).mul(0.65).add(layerNoise(at.mul(0.07)).mul(0.35))) as N;
  const speck = smoothstep(0.72, 0.85, layerNoise(at.mul(0.22))) as N;
  const dirt = dirtBy.mul(clamp(patchy.mul(0.8).add(speck.mul(0.6)).add(0.2), 0, 1)) as N;
  const proto = m.setupDiffuseColor;
  m.setupDiffuseColor = function (this: N, builder: N) {
    (proto as N).call(this, builder);
    diffuseColor.rgb.assign((mix as N)(diffuseColor.rgb, diffuseColor.rgb.mul(0.3).add(vec3(0.022, 0.015, 0.008)), dirt));
  } as N;
  m.roughnessNode = (mix as N)(m.roughnessNode ?? materialRoughness, 1, dirt) as N;
}
