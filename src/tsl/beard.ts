// src/beard.ts's fur shells in TSL. Keep the two in step.
import type * as THREE from 'three';
import {
  attribute, diffuseColor, dot, float, floor, fract, fwidth, instanceIndex, length, max, mix, normalize, normalLocal,
  positionLocal, positionView, sin, smoothstep, step, uv, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { clipNode, melaninColour } from './hair';
import type { N } from './lighting';
import { hairNodes, liveNumber, morphedPosition, skinWind, windFrame } from './wind';

/** What makeBeardShells leaves in `userData.beardShells`. */
export type BeardTag = { uniforms: Record<string, THREE.IUniform>; local: Record<string, THREE.IUniform> };

const CELLS = 48;
const CLUMP = 8;

export function beardNodes(m: MeshStandardNodeMaterial, { uniforms, local }: BeardTag) {
  const h = hairNodes(uniforms);
  const shellN = liveNumber(local, 'shellN'), unit = liveNumber(local, 'shellUnit'), deepness = liveNumber(local, 'shellDeep'), uvScale = liveNumber(local, 'shellUv');
  const k = varyingProperty('float', 'vShellK') as N, dens = varyingProperty('float', 'vShellDens') as N;
  const grey = varyingProperty('float', 'vShellGrey') as N, keep = varyingProperty('float', 'vShellKeep') as N;
  const scalpness = varyingProperty('float', 'vShellScalp') as N;

  m.setupPosition = morphedPosition(() => {
    const flow = attribute('_beardflow', 'vec3') as N, scalp = attribute('_shellscalp', 'float') as N;
    const mod = attribute('shellMod', 'vec3') as N, beardLen = attribute('_beardlen', 'float') as N;
    const p = positionLocal as N, nrm = normalLocal as N;
    const layer = (instanceIndex as N).toFloat().add(1).div(shellN) as N;
    const len = scalp.greaterThan(0.5).select(beardLen, beardLen.div(unit)).mul(mod.x) as N;
    p.addAssign((normalize(nrm) as N).mul(layer.mul(len).mul(0.75)).add(flow.mul(layer.mul(layer).mul(len).mul(0.85))));
    const weight = (mix(0.1, 0.4, scalp) as N).mul(h.gain) as N;
    p.addAssign(skinWind(h, windFrame(h, p, nrm), weight.mul(layer).mul(layer), layer.mul(len).mul(unit).mul(0.3)));
    k.assign(layer);
    dens.assign(attribute('_beard', 'float'));
    grey.assign(mod.z);
    keep.assign(mod.y);
    scalpness.assign(scalp);
  });

  const covered = clipNode(uniforms);
  const hash = (p: N) => fract((sin(dot(p, vec2(127.1, 311.7))) as N).mul(43758.5453)) as N;
  const noise = (p: N) => {
    const i = floor(p) as N, f0 = fract(p) as N, f = f0.mul(f0).mul(float(3).sub(f0.mul(2))) as N;
    return mix(mix(hash(i), hash(i.add(vec2(1, 0))), f.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(1)), f.x), f.y) as N;
  };
  const proto = (Object.getPrototypeOf(m) as N).setupDiffuseColor;
  m.setupDiffuseColor = function (this: N, builder: N) {
    proto.call(this, builder);
    covered(positionView).discard();
    h.num('hairShaved').greaterThan(0.5).and(scalpness.lessThan(0.5)).discard();
    const tuv0 = (uv() as N).mul(uvScale).mul(CELLS).div(scalpness.greaterThan(0.5).select(unit, 1)) as N;
    const deep = deepness.mul(float(1).sub(scalpness)) as N;
    const wob = (vec2(noise(tuv0.div(23)), noise(tuv0.div(23).add(7.3))) as N).mul(CLUMP * 0.6) as N;
    const ci = floor(tuv0.add(wob).div(CLUMP)) as N;
    const clh = hash(ci);
    const cc = ci.add(0.5).add((vec2(clh, hash(ci.add(3.1))) as N).sub(0.5).mul(0.5)).mul(CLUMP).sub(wob) as N;
    const tuv = mix(tuv0, cc, deep.mul(0.5).mul(k)) as N;
    const cell = floor(tuv) as N;
    const hh = fract((sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) as N).mul(43758.5453)) as N;
    const cen = (fract(hh.yz.mul(7.13)) as N).sub(0.5).mul(0.4).add(0.5) as N;
    const r = float(1).sub(k.mul(0.6)).mul(0.56) as N;
    const edge = (fwidth(tuv.x) as N).add(fwidth(tuv.y)) as N;
    const top = hh.y.mul(0.5).add(0.5).mul(mix(1, clh.mul(0.65).add(0.35), deep)) as N;
    const a = (float(1).sub(smoothstep(r.sub(edge), r.add(edge), length((fract(tuv) as N).sub(cen)))) as N)
      .mul(step(hh.x, (smoothstep(0, 0.6, dens) as N).mul(0.97).mul(keep)))
      .mul(step(k, top)).toVar() as N;
    a.lessThan(0.5).discard();
    const onScalp = step(0.5, scalpness) as N;
    let c = melaninColour(onScalp.greaterThan(0.5).select(h.mel.element(0), h.mel.element(1)))
      .mul((fract(hh.z.mul(13)) as N).sub(0.5).mul(0.16).mul(mix(h.vary.y, h.vary.x, onScalp)).add(1)) as N;
    c = (mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, mix(h.warm.y.mul(0.6), h.warm.x.mul(0.55), onScalp)) as N).mul(0.8);
    c = max(mix(c, melaninColour(h.mel.element(5)).mul(0.75).mul(h.greyTone), grey), 0) as N;
    c = c.mul(max((mix(h.tips.y, h.tips.x, onScalp) as N).mul(k.mul(1.6).sub(0.8)).add(1), 0.05));
    const rgb = c.mul(mix(float(0.72).sub(deep.mul(0.3)), 1, k)).mul(mix(1, clh.mul(0.45).add(0.75), deep)) as N;
    diffuseColor.assign(vec4(rgb, 1));
  } as N;
}
