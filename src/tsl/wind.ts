// src/wind.ts's WIND_GLSL and src/hair.ts's HAIR_SPRING_GLSL in TSL, and the uniforms of setupHair as nodes. Keep in step.
import * as THREE from 'three';
import { cross, dot, float, max, min, modelWorldMatrix, morphReference, normalize, positionLocal, sin, skinning, transpose, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import type { N } from './lighting';

type Uniforms = Record<string, THREE.IUniform>;

const nodes = new WeakMap<Uniforms, ReturnType<typeof make>>();

/** a number uniform as a node: the node holds a copy, so it is read again every render */
export const liveNumber = (u: Uniforms, name: string) => (uniform(u[name]!.value as number) as N).onRenderUpdate(() => u[name]!.value) as N;

function make(u: Uniforms) {
  // vectors are shared by reference
  const num = (name: string) => liveNumber(u, name);
  const value = (name: string) => uniform(u[name]!.value) as N;
  const array = (name: string, type: string) => uniformArray(u[name]!.value, type) as N;
  return {
    num,
    value,
    array,
    wind: value('hairWind'),
    time: num('hairTime'),
    gain: num('hairGain'),
    bend: array('hairBend', 'vec3'),
    centre: array('hairCentre', 'vec3'),
    mel: array('hairMel', 'vec2'),
    warm: value('hairWarm'),
    tips: value('hairTips'),
    vary: value('hairVary'),
    greyTone: num('hairGreyTone'),
  };
}

/** The nodes of one setupHair `uniforms` object, shared by every material that reads it. */
export function hairNodes(u: Uniforms) {
  let n = nodes.get(u);
  if (!n) nodes.set(u, (n = make(u)));
  return n;
}
export type HairNodes = ReturnType<typeof hairNodes>;

/** world displacement -> the drawn object's space */
const toObjectNode = () => (uniform(new THREE.Matrix3()) as N).onObjectUpdate(({ object }: N, self: N) => self.value.setFromMatrix4(object.matrixWorld).invert()) as N;

/** `p`, `n`: object-space position and normal after morphs */
export function windFrame(h: HairNodes, p: N, n: N) {
  const toObject = toObjectNode();
  const amp = (h.wind.xyz as N).length() as N;
  return {
    toObject,
    pos: (modelWorldMatrix as N).mul(vec4(p, 1)).xyz as N,
    nrm: normalize((transpose(toObject) as N).mul(n)) as N,
    dir: h.wind.xyz.div(max(amp, 1e-9)) as N,
    amp,
  };
}
export type WindFrame = ReturnType<typeof windFrame>;

function windField(h: HairNodes, p: N, dir: N, phase: N) {
  const t = h.time;
  const s = (dot(p, dir) as N).mul(14) as N;
  const q = dot(p, vec3(9, 13, 7)) as N;
  const n = (sin(s.sub(t.mul(1.3)).add((sin(t.mul(0.21)) as N).mul(0.6))) as N).mul(0.5)
    .add((sin(s.mul(2.1).sub(t.mul(2.9)).add(q.mul(0.8))) as N).mul(0.3))
    .add((sin(s.mul(4.3).sub(t.mul(6.1)).add(q.mul(1.7))) as N).mul(0.2)) as N;
  const slow = float(0.5).add((sin(t.mul(0.9).add(q.mul(0.4))) as N).mul(0.5)) as N;
  const g = max(0, float(1).add(h.wind.w.mul(n.mul(1.2).add(slow.sub(0.5).mul(0.6))))) as N;
  const fl = (sin(t.mul(7).add(phase.mul(6.2832)).add(s.mul(3))) as N).mul(float(0.15).add(h.wind.w.mul(0.35))) as N;
  return vec2(g, fl) as N;
}

export function cardWind(h: HairNodes, f: WindFrame, weight: N, along: N, phase: N): N {
  const amp = f.amp.mul(weight) as N;
  const gf = windField(h, f.pos, f.dir, phase);
  const side = normalize((cross(f.nrm, f.dir) as N).add(1e-5)) as N;
  let wd = amp.mul(along).mul(along).mul(f.dir.mul(gf.x).add(side.mul(gf.y))) as N;
  wd = wd.sub(f.nrm.mul(min(dot(wd, f.nrm), 0)));
  const lim = along.mul(0.012) as N;
  return f.toObject.mul(wd.mul(min(1, lim.div(wd.length().add(1e-6)))));
}

export function skinWind(h: HairNodes, f: WindFrame, weight: N, limit: N): N {
  const amp = f.amp.mul(weight) as N;
  let wd = amp.mul(windField(h, f.pos, f.dir, float(0)).x).mul(f.dir) as N;
  wd = wd.sub(f.nrm.mul(dot(wd, f.nrm)));
  return f.toObject.mul(wd.mul(min(1, limit.div(wd.length().add(1e-7)))));
}

const N_SPRINGS = 6;
const SPREAD = 0.06;

export function springOffset(h: HairNodes, f: WindFrame, weight: N): N {
  let bend = vec3(0) as N, sum = float(1e-4) as N;
  for (let i = 0; i < N_SPRINGS; i++) {
    const dd = f.pos.sub(h.centre.element(i)) as N;
    const wi = ((dot(dd, dd) as N).negate().div(SPREAD * SPREAD) as N).exp() as N;
    bend = bend.add(wi.mul(h.bend.element(i)));
    sum = sum.add(wi);
  }
  bend = bend.mul(weight.div(sum));
  bend = bend.sub(f.nrm.mul(min(dot(bend, f.nrm), 0)));
  return f.toObject.mul(bend);
}

/** Runs `move` on the morphed, not yet skinned vertex, as the patches' code after <morphtarget_vertex> does. */
export function morphedPosition(move: () => void) {
  return function (this: unknown, builder: N) {
    const { object, geometry } = builder;
    if (geometry.morphAttributes.position || geometry.morphAttributes.normal) (morphReference as N)(object);
    move();
    if (object.isSkinnedMesh) (skinning as N)(object);
    return positionLocal;
  } as N;
}
