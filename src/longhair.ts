import * as THREE from 'three';
import { HAIR_SPRING_GLSL } from './hair';
import { covers, hiddenStrands, seenFirst, type StrandInput, type View } from './hair-hidden';
import { CARD_MAX, hairLengthAt, longestHair, scalpRegion, smooth, type HairLook } from './hairlook';
import { atOnce, Job, type Steps } from './morph';
import { frameTime } from './pacer';
import { eyeMid, rng, STRAND_COLOUR, STRAND_COVERAGE, STRAND_DIRECT, STRAND_FRAGMENT_PARS, STRAND_NORMAL } from './strands';
import { WIND_GLSL } from './wind';

/*
 * Long, curling scalp hair (owyn-9ah.100; docs/architecture/client.md § Hair). Above CARD_MAX on the hair-length
 * control the scalp grows real strands over the cards: a few hundred guide curves are settled on the CPU (gravity,
 * collision with the head, ears, neck, face and a shoulder proxy) whenever length or volume change, and thousands of
 * strands follow them in the vertex shader, which adds the curl (helix around the guide), clumping and frizz from
 * uniforms. Hair curls only past the curl onset length, so today's short hair is untouched. Springs and wind
 * (src/hair.ts, src/wind.ts) move the tips; the part of any offset that would enter the head is dropped.
 */

/** Strand length on top at hair length 1, metres. */
export const TOP_LENGTH = 0.025;

export interface LongTier {
  strands: number;
  segments: number;
  guides: number;
  points: number;
  /** m, root width */
  width: number;
  /** a few hundred wide ribbons cut into strands by the fragment shader (card fallback) */
  cards: boolean;
  /** strands fine enough to fade by pixel coverage (blended); thick ones and cards are opaque */
  blend?: boolean;
}
export const LONG_BY_TIER: Record<'high' | 'mid' | 'low', LongTier> = {
  // thinner than the first 0.32 / 0.5 mm, which read as too thick (owyn-9ah.109): more of them, in fewer segments
  high: { strands: 18000, segments: 32, guides: 340, points: 20, width: 0.00022, cards: false, blend: true },
  mid: { strands: 7800, segments: 24, guides: 280, points: 16, width: 0.00034, cards: false, blend: true },
  low: { strands: 750, segments: 16, guides: 200, points: 12, width: 0.0045, cards: true },
};

/** Share of the strands drawn at a place: none where the cards reach its length, all from half a factor past that. */
export const grownAt = (l: HairLook, x: number, y: number, z: number) => smooth(CARD_MAX, CARD_MAX + 0.5, hairLengthAt(l, x, y, z));

/** How curled a strand of `len` metres is: 0 up to the onset length, 1 from the full length (settings in cm). */
/**
 * What is drawn at a longest length factor: just past the cards' range the strands only add stray ends, so there are
 * fewer (and thicker) with few segments; the whole tier's count and segments from one factor past them.
 */
export function longBudget(t: LongTier, longest: number): { strands: number; segments: number } {
  const few = Math.min(6, t.segments);
  return {
    strands: Math.round(t.strands * (0.15 + 0.85 * smooth(CARD_MAX, CARD_MAX + 1, longest))),
    segments: Math.round(few + (t.segments - few) * smooth(CARD_MAX, CARD_MAX + 1, longest)),
  };
}

export const curlAmount = (len: number, onsetCm: number, fullCm: number) => smooth(onsetCm / 100, Math.max(fullCm, onsetCm + 0.5) / 100, len);

/** Axial length per arc length of a helix of this diameter and pitch (m): curly hair hangs shorter than it is. */
export function curlShrink(c: number, diameter: number, pitch: number) {
  const k = (Math.PI * diameter * c) / pitch;
  return 1 / Math.sqrt(1 + k * k);
}

/** The pitch drawn: a ribbon needs about five segments per turn, so long hair on few segments curls looser. */
export const drawnPitch = (len: number, pitch: number, segments: number) => Math.max(pitch, (len * 5) / segments);

/** Offset of the curl from the guide at arc length `arc`, along (outward, sideways); the CPU copy of the shader's maths. */
export function curlOffset(arc: number, c: number, diameter: number, pitch: number, phase: number): [number, number] {
  const env = c * smooth(0.005, 0.035, arc), r = (diameter / 2) * env, th = (2 * Math.PI * arc) / pitch + phase;
  return [r * (Math.cos(th) + 0.7), r * Math.sin(th) * smooth(0.25, 0.9, c)];
}

/** Length factor and curl factor by where the root is (metres from the midpoint between the eyes). */
export function regionOf(x: number, y: number, z: number, nape: number): { length: number; curl: number; top: number } {
  const { top, back } = scalpRegion(x, y, z);
  const front = smooth(-0.035, -0.005, z) * top;
  const side = (1 - top) * (1 - back);
  return { length: 1 - 0.2 * side - 0.12 * back - 0.25 * front, curl: 1 + (nape - 1) * (1 - top), top };
}

// ---- collisions -------------------------------------------------------------------------------------------------

/** Signed distance to the head from its vertices and normals (metres), good to a few mm near the surface. */
export class HeadCollider {
  private cell = 0.012;
  private grid = new Map<number, number[]>();
  /** the ears' centres (one per side) and the lowest point of the head */
  readonly ears: THREE.Vector3[] = [];
  readonly bottom: number;
  readonly shoulder: { y: number; z: number };

  constructor(private pos: Float32Array, private nrm: Float32Array, private eye: readonly number[]) {
    let bottom = Infinity, xMax = 0;
    const n = pos.length / 3;
    for (let i = 0; i < n; i++) {
      bottom = Math.min(bottom, pos[3 * i + 1]!);
      xMax = Math.max(xMax, Math.abs(pos[3 * i]!));
      const k = this.key(Math.floor(pos[3 * i]! / this.cell), Math.floor(pos[3 * i + 1]! / this.cell), Math.floor(pos[3 * i + 2]! / this.cell));
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(i);
    }
    this.bottom = bottom;
    for (const sx of [-1, 1]) {
      const at = new THREE.Vector3();
      let m = 0;
      for (let i = 0; i < n; i++) {
        if (pos[3 * i]! * sx < xMax - 0.012 || Math.abs(pos[3 * i + 1]! - eye[1]!) > 0.06) continue;
        at.add(new THREE.Vector3(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]));
        m++;
      }
      if (m) this.ears.push(at.divideScalar(m));
    }
    let z = 0, m = 0;
    for (let i = 0; i < n; i++) if (pos[3 * i + 1]! < bottom + 0.03) (z += pos[3 * i + 2]!), m++;
    this.shoulder = { y: bottom - 0.06, z: m ? z / m : eye[2]! - 0.08 };
  }

  private key(x: number, y: number, z: number) {
    return (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);
  }

  /** Distance outward from the surface (negative inside, Infinity far away) and the normal there, into `n`. */
  distance(x: number, y: number, z: number, n: THREE.Vector3): number {
    const c = this.cell;
    const cx = Math.floor(x / c), cy = Math.floor(y / c), cz = Math.floor(z / c);
    let best = -1, d2 = Infinity;
    for (let r = 1; r <= 3 && (best < 0 || d2 > (r - 1) * (r - 1) * c * c); r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
        if (r > 1 && Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < r) continue; // the shell only
        for (const i of this.grid.get(this.key(cx + dx, cy + dy, cz + dz)) ?? []) {
          const e = (this.pos[3 * i]! - x) ** 2 + (this.pos[3 * i + 1]! - y) ** 2 + (this.pos[3 * i + 2]! - z) ** 2;
          if (e < d2) (d2 = e), (best = i);
        }
      }
    }
    if (best < 0) return Infinity;
    n.set(this.nrm[3 * best]!, this.nrm[3 * best + 1]!, this.nrm[3 * best + 2]!);
    return (x - this.pos[3 * best]!) * n.x + (y - this.pos[3 * best + 1]!) * n.y + (z - this.pos[3 * best + 2]!) * n.z;
  }

  /**
   * Where the hair should drift to from `p`, added to its direction: off the face (sideways, `side` = the half of the
   * head it grows on) and behind the ears.
   */
  steer(p: THREE.Vector3, side: number, dir: THREE.Vector3) {
    const [ex, ey, ez] = this.eye as [number, number, number];
    const y = p.y - ey;
    // the face and the front of the neck
    const front = smooth(ez - 0.075, ez - 0.035, p.z) * smooth(0.06, 0.035, y) * smooth(-0.3, -0.24, y);
    const inward = smooth(0.1, 0.06, Math.abs(p.x - ex));
    dir.x += side * 0.9 * front * inward;
    dir.z -= 0.6 * front * inward;
    for (const ear of this.ears) {
      if ((ear.x - ex) * (p.x - ex) <= 0) continue;
      const near = smooth(0.06, 0.025, Math.hypot(p.y - ear.y - 0.01, p.z - ear.z));
      if (p.z > ear.z - 0.035) dir.z -= 0.8 * near;
    }
  }

  /** Moves `p` out of the head (keeping the gap `clear`) and off the shoulders. */
  push(p: THREE.Vector3, clear: number) {
    const [ex] = this.eye as [number];
    const n = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      const d = this.distance(p.x, p.y, p.z, n);
      if (d >= clear) break;
      p.addScaledVector(n, clear - d);
    }
    // shoulders: the top of an ellipsoid under the neck; hair comes to rest on it
    const s = this.shoulder;
    const flat = ((p.x - ex) / 0.23) ** 2 + ((p.z - s.z) / 0.12) ** 2;
    if (flat < 1) {
      const top = s.y + 0.06 * Math.sqrt(1 - flat);
      if (p.y < top) p.y = top;
    }
  }
}

// ---- guides and strands -----------------------------------------------------------------------------------------

export interface Root {
  p: THREE.Vector3; // m, head-local axes
  n: THREE.Vector3;
}

export interface LongHair {
  tier: LongTier;
  unit: number; // m per head-local unit
  roots: Root[]; // one per strand
  guides: Root[];
  guideOf: Uint16Array; // nearest guide per strand
  eye: number[]; // m
  collider: HeadCollider;
}

/** Scalp roots, guides and the collider of a head. Null without the scalp maps (`_shellscalp`). */
export const growLongHair = (head: THREE.Mesh, tier: LongTier, seed = 100): LongHair | null => atOnce(growSteps(head, tier, seed));

function* growSteps(head: THREE.Mesh, tier: LongTier, seed: number): Steps<LongHair | null> {
  const g = head.geometry;
  const sA = g.getAttribute('_shellscalp'), dA = g.getAttribute('_beard'), pA = g.getAttribute('position'), nA = g.getAttribute('normal'), idx = g.index;
  if (!sA || !dA || !pA || !nA || !idx) return null;
  const unit = (Math.abs(head.scale.x) + Math.abs(head.scale.y) + Math.abs(head.scale.z)) / 3 || 1;
  const nv = pA.count;
  const pos = new Float32Array(3 * nv), nrm = new Float32Array(3 * nv), dens = new Float32Array(nv);
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  for (let i = 0; i < nv; i++) {
    v.fromBufferAttribute(pA, i).multiplyScalar(unit).toArray(pos, 3 * i);
    box.expandByPoint(v);
    v.fromBufferAttribute(nA, i).normalize().toArray(nrm, 3 * i);
  }
  const mid = box.getCenter(new THREE.Vector3());
  const [, eyeY, eyeZ] = eyeMid(head).map((x) => x * unit) as [number, number, number];
  for (let i = 0; i < nv; i++) {
    // the maps also mark a few vertices of the mouth's inside as scalp
    const inner = Math.abs(pos[3 * i]!) <= 0.035 && pos[3 * i + 1]! <= mid.y && pos[3 * i + 2]! >= mid.z;
    // and deeper in the mouth, below the eyes and well forward of the nape
    const mouth = Math.abs(pos[3 * i]!) <= 0.05 && pos[3 * i + 1]! < eyeY - 0.025 && pos[3 * i + 2]! > eyeZ - 0.11;
    if (sA.getX(i) > 0.5 && !inner && !mouth) dens[i] = Math.min(Math.max(dA.getX(i), 0), 1);
  }
  const eye = eyeMid(head).map((x) => x * unit);
  yield;
  const collider = new HeadCollider(pos, nrm, eye);
  yield;

  const tris: number[] = [], cum: number[] = [];
  let total = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < idx.count; t += 3) {
    const [i, j, k] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    const d = (dens[i]! + dens[j]! + dens[k]!) / 3;
    if (d <= 0.02) continue;
    a.fromArray(pos, 3 * i);
    const area = e1.fromArray(pos, 3 * j).sub(a).cross(e2.fromArray(pos, 3 * k).sub(a)).length() / 2;
    if (area <= 0) continue;
    total += area * d;
    tris.push(i, j, k);
    cum.push(total);
  }
  if (!cum.length) return null;
  const R = rng(seed);
  const roots: Root[] = [];
  for (let s = 0; s < tier.strands; s++) {
    if (s % 512 === 511) yield;
    // stratified over the area, so no clots or holes
    const want = ((s + R()) / tier.strands) * total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cum[m]! < want) lo = m + 1;
      else hi = m;
    }
    let u = R(), w = R();
    if (u + w > 1) [u, w] = [1 - u, 1 - w];
    const [i, j, k] = [tris[3 * lo]!, tris[3 * lo + 1]!, tris[3 * lo + 2]!];
    const at = (arr: Float32Array, out: THREE.Vector3) =>
      out.set(0, 0, 0).addScaledVector(a.fromArray(arr, 3 * i), 1 - u - w).addScaledVector(b.fromArray(arr, 3 * j), u).addScaledVector(c.fromArray(arr, 3 * k), w);
    roots.push({ p: at(pos, new THREE.Vector3()), n: at(nrm, new THREE.Vector3()).normalize() });
  }
  // shuffled; the first are the guides, spread as evenly as the strata they came from
  const order = roots.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const step = roots.length / Math.min(tier.guides, roots.length);
  const guides = Array.from({ length: Math.min(tier.guides, roots.length) }, (_, i) => roots[Math.floor(i * step)]!);
  const guideOf = new Uint16Array(roots.length);
  for (const [i, r] of roots.entries()) {
    if (i % 128 === 127) yield;
    let best = Infinity;
    guides.forEach((q, k) => {
      const e = r.p.distanceToSquared(q.p);
      if (e < best) (best = e), (guideOf[i] = k);
    });
  }
  return { tier, unit, roots: order.map((i) => roots[i]!), guides, guideOf: Uint16Array.from(order, (i) => guideOf[i]!), eye, collider };
}

export interface Settled {
  /** per guide and point: position (m), distance to the head; outward normal, 0 */
  data: Float32Array;
  /** per guide: arc length (m) and curl 0..1 */
  length: Float32Array;
  curl: Float32Array;
}

/** Lays the guides down for this look: comb, gravity, the lift of curls, and collisions. */
/** A full-bottomed wig rather than his own hair: parted in the middle, standing high, falling to the sides and in front. */
export type HairStyle = 'own' | 'wig' | 'clown';

/** `hat`: the plane [n, d] (metres from between the eyes) above which a hat holds the hair against the skull. */
export const settleGuides = (h: LongHair, look: HairLook, style: HairStyle = 'own', hat: readonly number[] | null = null): Settled => atOnce(settleSteps(h, look, style, hat));

function* settleSteps(h: LongHair, look: HairLook, style: HairStyle, hat: readonly number[] | null): Steps<Settled> {
  const { guides, collider, eye, tier } = h;
  const K = tier.points;
  const data = new Float32Array(guides.length * K * 8), length = new Float32Array(guides.length), curl = new Float32Array(guides.length);
  const p = new THREE.Vector3(), prev = new THREE.Vector3(), dir = new THREE.Vector3(), comb = new THREE.Vector3(), n = new THREE.Vector3();
  const R = rng(7);
  for (const [g, root] of guides.entries()) {
    if (g % 4 === 3) yield;
    const [x, y, z] = [root.p.x - eye[0]!, root.p.y - eye[1]!, root.p.z - eye[2]!];
    const region = regionOf(x, y, z, look.curlNape);
    const len = TOP_LENGTH * hairLengthAt(look, x, y, z) * region.length * (0.9 + 0.2 * R());
    const c = Math.min(curlAmount(len, look.curlOnset, look.curlFull) * region.curl, 1);
    const axial = len * curlShrink(c, look.curlSize / 1000, look.curlPitch / 1000);
    const layer = R();
    const side = Math.sign(x) || 1;
    // no parting down the middle: hair near the midline goes straight back
    const part = side * smooth(0.005, 0.045, Math.abs(x));
    length[g] = len;
    curl[g] = c;
    // combed back off the forehead and down over the sides and back
    const wig = style === 'wig';
    // a clown's wig stands out all round in a ball of curls
    const clown = style === 'clown';
    // (a wig's back hangs straight down, or the parting would leave it bare)
    const back = smooth(-0.07, -0.13, z);
    if (wig) comb.set(side * (0.6 + 0.4 * (1 - region.top)) * (1 - 0.9 * back), -0.15 - 0.85 * (1 - region.top) - back, -0.45 * (1 - back));
    else comb.set(part * (0.35 + 0.5 * region.top), -0.25 - 0.75 * (1 - region.top), -1);
    comb.addScaledVector(root.n, -comb.dot(root.n)).normalize();
    // a wig rises in two peaks beside the parting
    const peak = wig ? region.top * smooth(0.004, 0.03, Math.abs(x)) : 0;
    dir.copy(comb).addScaledVector(root.n, 0.3 + (0.15 + 0.4 * c) * look.curlPoof + 1.2 * peak).normalize();
    if (clown) {
      dir.copy(root.n);
      dir.y += 0.25;
      // none of it forward over the face
      dir.z = Math.min(dir.z, 0.1);
      dir.normalize();
    }
    p.copy(root.p);
    const ds = axial / (K - 1);
    const lift = 0.002 + look.curlPoof * (0.003 + 0.011 * c) + (wig ? 0.012 : clown ? 0.035 : 0);
    for (let k = 0; k < K; k++) {
      const arc = k * ds;
      if (k) {
        prev.copy(p);
        // gravity bends it over; curls hold their shape more
        // (a wig's heavy locks hang, curls or not)
        dir.y -= (clown ? 0.04 : style === 'wig' ? 1 : 1 - 0.45 * c) * smooth(0, 0.045, arc) * Math.min(ds / 0.009, 1.5);
        dir.normalize();
        if (arc > 0.015 && !clown) collider.steer(p, side, dir);
        // half of a wig's sides fall forward over the shoulders
        if (wig && layer > 0.5 && p.y - eye[1]! < -0.1 && Math.abs(p.x - eye[0]!) > 0.07) dir.z += 0.25;
        dir.normalize();
        // no lock stands straight up off the forehead
        if (!clown) dir.y = Math.min(dir.y, 0.4);
        p.addScaledVector(dir, ds);
        const clear = 0.0012 + layer * lift * smooth(0, 0.035, arc);
        collider.push(p, clear);
        // under a hat it lies flat, and comes out close to the head
        if (hat && hat[0]! * (p.x - eye[0]!) + hat[1]! * (p.y - eye[1]!) + hat[2]! * (p.z - eye[2]!) > hat[3]! - 0.015) {
          const off = collider.distance(p.x, p.y, p.z, n);
          if (off !== Infinity && off > 0.004) p.addScaledVector(n, 0.004 - off);
        }
        // keep the length, then clear the surface again
        dir.subVectors(p, prev);
        if (dir.lengthSq() < 1e-12) dir.set(0, -1, 0);
        p.copy(prev).addScaledVector(dir.normalize(), ds);
        collider.push(p, clear);
      }
      let d = collider.distance(p.x, p.y, p.z, n);
      if (d === Infinity) {
        d = 0.05;
        n.set(p.x - eye[0]!, 0, p.z - eye[2]! + 0.09).normalize();
      }
      const o = 8 * (g * K + k);
      data.set([p.x, p.y, p.z, Math.max(d, 0), n.x, n.y, n.z, 0], o);
    }
  }
  return { data, length, curl };
}

// ---- drawing ----------------------------------------------------------------------------------------------------

const TEX_W = 256;
/** With more wind than this (m at a tip, src/hair.ts) every strand is drawn: hidden ones could blow into sight. */
const CALM = 0.003;
/** frames a view must be out of the tested range, and seconds between tests */
const UNSEEN_FOR = 30;
const TEST_EVERY = 5;

const VERTEX_PARS = /* glsl */ `
uniform highp sampler2D longTex;
uniform float longViewH;
uniform float longUnit;
uniform float hairGain;
uniform vec4 longCurl; // diameter (m), pitch (m), clump, frizz
uniform vec2 longMore; // volume, segments
uniform float longStretch;
uniform float longGrow; // the ribbon's segments over the ones drawn
uniform float longBlend; // 1: blended by pixel coverage
uniform float longWide; // width factor: fewer strands are drawn thicker
uniform mat4 hairChest;
uniform float longEyeY; // m
${WIND_GLSL}
attribute vec3 lRoot;
attribute vec4 lInfo; // guide, length (m), curl, random
attribute vec4 lLook; // width (m), brightness, layer, how much the top thins
attribute float lGrown; // 0 where the cards still reach the hair's length, 1 well past it
varying vec3 vStrandT;
varying float vStrandAo;
varying float vStrandShade;
varying float vStrandAcross;
varying float vStrandS;
varying vec2 vStrandPx;
flat varying float vStrandGrey;
flat varying float vStrandKind;
varying float vStrandFine;
flat varying float vLongSeed;
flat varying float vLongLock;
vec4 longTexel(int i) { return texelFetch(longTex, ivec2(i % ${TEX_W}, i / ${TEX_W}), 0); }
float longSmooth(float a, float b, float x) { return smoothstep(a, b, x); }
float longHash(float n) { return fract(sin(n) * 43758.5453); }
`;

const VERTEX = /* glsl */ `
float strandS = min(position.y * longStretch, 1.0) * longGrow;
int gi = int(lInfo.x + 0.5);
float f = strandS * float(LONG_POINTS - 1);
int k = int(min(floor(f), float(LONG_POINTS - 2)));
float t = f - float(k);
int at = 2 * (gi * LONG_POINTS + k);
vec4 p0 = longTexel(at), p1 = longTexel(at + 2);
vec3 guide = mix(p0.xyz, p1.xyz, t);
float room = mix(p0.w, p1.w, t);
vec3 outN = normalize(mix(longTexel(at + 1).xyz, longTexel(at + 3).xyz, t));
vec3 tang = normalize(p1.xyz - p0.xyz + 1e-7);
vec3 sideV = normalize(cross(tang, outN) + 1e-5);
vec3 upV = cross(sideV, tang);
if (dot(upV, outN) < 0.0) upV = -upV;
float c = lInfo.z, len = lInfo.y, arc = strandS * len;
float h1 = longHash(lInfo.w * 91.7), h2 = longHash(lInfo.w * 47.3 + 1.0), h3 = longHash(lInfo.w * 13.1 + 2.0);
float guideSeed = longHash(float(gi) * 17.31);
// the strand's own root, drawn into its lock toward the tip
vec3 rootOff = lRoot - longTexel(2 * gi * LONG_POINTS).xyz;
// straight hair lies in a sheet; curls gather into locks
float clump = longCurl.z * (0.35 + 0.65 * c) * longSmooth(0.0, 0.6, strandS);
vec3 off = rootOff * (1.0 - 0.85 * clump);
// spread: the locks fill the volume between them
float spread = (0.0015 + longMore.x * (0.002 + 0.005 * c)) * (1.0 - 0.8 * clump) * longSmooth(0.0, 0.5, strandS);
off += (sideV * (h1 - 0.5) + upV * (h2 - 0.3)) * 2.0 * spread;
// curl: a helix round the lock, straight at the root; neighbours in a lock turn together
float pitch = max(longCurl.y * (0.85 + 0.3 * guideSeed), len * 5.0 / longMore.y);
float radius = longCurl.x * 0.5 * c * longSmooth(0.005, 0.035, arc) * (0.85 + 0.3 * h3);
float th = 6.2832 * (arc / pitch + guideSeed) + (1.0 - longCurl.z) * 5.0 * (h1 - 0.5);
off += upV * radius * (cos(th) + 0.7) + sideV * radius * sin(th) * longSmooth(0.25, 0.9, c);
// frizz: short waves of its own, a few strays much further out
float fr = longCurl.w * 0.003 * (h3 > 0.94 ? 3.0 : 1.0) * longSmooth(0.0, 0.3, strandS);
off += fr * vec3(sin(arc * 260.0 + h1 * 40.0), sin(arc * 310.0 + h2 * 40.0), sin(arc * 230.0 + h3 * 40.0));
// nothing into the head
off += outN * max(-dot(off, outN) - room, 0.0) * longSmooth(0.0, 0.12, strandS);
vec3 strandPm = guide + off;
vec3 strandD = tang + (upV * -sin(th) + sideV * cos(th)) * (6.2832 * radius / pitch);
vec3 strandP = strandPm / longUnit;
// below the chin it lies on his chest and shoulders, and stays there when the head turns
float onChest = smoothstep(0.11, 0.23, longEyeY - guide.y);
if (onChest > 0.0) {
  strandP = mix(strandP, (hairChest * vec4(strandP, 1.0)).xyz, onChest);
  strandD = mix(strandD, mat3(hairChest) * strandD, onChest);
}
if (hairGain > 0.0) {
  HairWindFrame hf = hairWindFrame(modelMatrix, strandP, outN);
  float tipW = strandS * strandS * hairGain;
  strandP += hairSpringOffset(hf, tipW * min(1.0 + len / 0.06, 4.0));
  strandP += hairCardWind(hf, tipW > 0.0 ? hairGain : 0.0, strandS, guideSeed) * (1.0 + min(len / 0.08, 2.0));
}
vec3 objectNormal = outN;
float hidden = lLook.w * c > h2 || lGrown <= h1 ? 1.0 : 0.0;
`;

const PROJECT = /* glsl */ `
vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
{
  vec3 T = normalize((modelViewMatrix * vec4(strandD, 0.0)).xyz);
  vec3 side = cross(T, normalize(mvPosition.xyz));
  float sl = length(side);
  side = sl > 1e-3 ? side / sl : vec3(1.0, 0.0, 0.0);
  float px = -mvPosition.z * 2.0 / (projectionMatrix[1][1] * longViewH);
  float wide = lLook.x * longWide * (1.0 - 0.6 * longSmooth(0.6, 1.0, strandS));
  // strands fade by the share of each pixel they cover, as the beard's (src/strands.ts); the opaque cards don't
  float t = wide / px;
  vStrandPx = vec2(position.x * (0.5 * t + 1.0), t);
  float w = longBlend > 0.5 ? (t + 2.0) * px : max(wide, 0.5 * px);
  mvPosition.xyz += side * (position.x * 0.5 * w);
  vStrandT = T;
  vStrandAcross = position.x;
  // inner layers and roots sit in the shade of the hair above them
  vStrandAo = mix(0.65, 1.0, lLook.z) * mix(0.7, 1.0, longSmooth(0.0, 0.5, strandS));
  // whole locks differ a little in tone, which is what makes each curl readable
  vStrandShade = 1.3 * lLook.y * (1.0 + 0.6 * longCurl.z * (longHash(lInfo.x * 3.7) - 0.5));
  vStrandKind = 2.0;
  vStrandGrey = 0.0;
  vStrandS = strandS;
  vStrandFine = 1.0;
  vLongSeed = lInfo.w;
  vLongLock = float(gi);
}
gl_Position = hidden > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;
`;

/** A dyed wig (hairTint.w: 1 one colour, 2 every lock its own). Zero, as unset, leaves the fibre's melanin colour. */
const TINT = /* glsl */ `
if (hairTint.w > 0.0) {
  float hue = fract(vLongLock * 0.618034);
  vec3 dye = hairTint.w > 1.5 ? clamp(abs(fract(hue + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0) * 0.6 + 0.01 : hairTint.rgb;
  diffuseColor.rgb = dye * clamp(vStrandShade, 0.55, 1.5) * 0.85;
}
`;

/** The low tier's cards: each wide ribbon is cut into strands that thin out toward the tip. */
const CARD_CUT = /* glsl */ `
#ifdef LONG_FRIZZY
// a clown's coarse fibres, each waving its own way and crossing the others (evenly cut, they look combed)
{
  float shade = -1.0;
  for (int k = 0; k < 5; k++) {
    float h = fract(sin(float(k) * 12.9898 + vLongSeed * 78.233) * 43758.5453);
    float centre = -0.7 + 0.35 * float(k) + 0.45 * sin(vStrandS * (13.0 + 17.0 * h) + 6.2832 * fract(h * 7.0));
    if (abs(vStrandAcross - centre) < 0.13 * (1.0 - 0.5 * vStrandS) && vStrandS < 0.65 + 0.35 * h) shade = h;
  }
  if (shade < 0.0) discard;
  diffuseColor.rgb *= 0.75 + 0.5 * shade;
}
#else
{
  float x = (vStrandAcross * 0.5 + 0.5) * 9.0;
  float cell = floor(x);
  float h = fract(sin(cell * 12.9898 + vLongSeed * 78.233) * 43758.5453);
  if (abs(fract(x) - 0.5) > 0.36 * (1.0 - 0.5 * vStrandS) || vStrandS > 0.65 + 0.35 * h) discard;
  diffuseColor.rgb *= 0.8 + 0.4 * h;
}
#endif
`;

function ribbon(segments: number) {
  const v: number[] = [], ix: number[] = [];
  for (let i = 0; i <= segments; i++) v.push(-1, i / segments, 0, 1, i / segments, 0);
  for (let i = 0; i < segments; i++) ix.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  return { position: new THREE.Float32BufferAttribute(v, 3), index: ix };
}

/** The look settings that move the guides (the rest only change uniforms). */
const settleKey = (l: HairLook) => [l.hairLength, l.hairTop, l.hairSides, l.hairBack, l.curlOnset, l.curlFull, l.curlSize, l.curlPitch, l.curlPoof, l.curlNape].join();

/** The long hair of one tier as a child of `head`. */
export const makeLongHair = (head: THREE.Mesh, tier: LongTier, uniforms: Record<string, THREE.IUniform>, style: HairStyle = 'own') => atOnce(longHairSteps(head, tier, uniforms, style));

export type LongHairDrawing = NonNullable<ReturnType<typeof makeLongHair>>;

/** makeLongHair a little at a time (src/morph.ts); what it makes is hidden until its first look is put on. */
export function* longHairSteps(head: THREE.Mesh, tier: LongTier, uniforms: Record<string, THREE.IUniform>, style: HairStyle = 'own') {
  const hair = yield* growSteps(head, tier, 100);
  if (!hair) return null;
  if (style === 'wig') hair.collider.shoulder.y += 0.025; // it lies on a coat, not on bare shoulders
  const n = hair.roots.length, K = tier.points;
  const rows = Math.ceil((hair.guides.length * K * 2) / TEX_W);
  const data = new Float32Array(TEX_W * rows * 4);
  const tex = new THREE.DataTexture(data, TEX_W, rows, THREE.RGBAFormat, THREE.FloatType);
  const geo = new THREE.InstancedBufferGeometry();
  const r = ribbon(tier.segments);
  geo.setAttribute('position', r.position);
  geo.setAttribute('normal', r.position);
  geo.setIndex(r.index);
  const root = new Float32Array(3 * n), info = new Float32Array(4 * n), looks = new Float32Array(4 * n);
  const R = rng(5);
  hair.roots.forEach((s, i) => {
    s.p.toArray(root, 3 * i);
    info.set([hair.guideOf[i]!, 0, 0, R()], 4 * i);
    const top = regionOf(s.p.x - hair.eye[0]!, s.p.y - hair.eye[1]!, s.p.z - hair.eye[2]!, 1).top;
    looks.set([tier.width * (0.8 + 0.4 * R()), Math.exp(0.5 * (R() - 0.5)), R(), 0.15 * top], 4 * i);
  });
  const grown = new Float32Array(n);
  // the attributes are copies, in the order drawn (src/hair-hidden.ts); the arrays above stay as the strands were made
  const drawn = ([['lRoot', root, 3], ['lInfo', info, 4], ['lLook', looks, 4], ['lGrown', grown, 1]] as const).map(([name, from, size]) => {
    const to = new THREE.InstancedBufferAttribute(from.slice(), size);
    geo.setAttribute(name, to);
    return { from, to, size };
  });
  let sorted = false;
  /** writes the strands in `order`, or as they were made */
  function arrange(order: Uint32Array | null) {
    sorted = !!order;
    for (const { from, to, size } of drawn) {
      const a = to.array as Float32Array;
      if (!order) a.set(from);
      else for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) a[size * i + k] = from[size * order[i]! + k]!;
      to.needsUpdate = true;
    }
  }
  geo.instanceCount = n;

  const local = {
    longTex: { value: tex },
    longViewH: { value: 800 },
    longUnit: { value: hair.unit },
    longCurl: { value: new THREE.Vector4() },
    longMore: { value: new THREE.Vector2(1, tier.segments) },
    longStretch: { value: 1 },
    longGrow: { value: 1 }, // share of each strand's length that shows: growing and trimming (src/hair.ts)
    longWide: { value: 1 },
    longEyeY: { value: hair.eye[1]! },
    longBlend: { value: tier.blend ? 1 : 0 },
  };
  // fine strands blend (unsorted, in one pass: src/strands.ts)
  const blend = !tier.blend ? {} : { transparent: true, depthWrite: false, forceSinglePass: true };
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide, ...blend });
  mat.name = 'long-hair';
  // for the node materials (src/tsl/longhair.ts)
  mat.userData.longHair = { uniforms, local, points: K, cards: tier.cards, blend: !!tier.blend, frizzy: style === 'clown' };
  mat.defines = { LONG_POINTS: K, ...(style === 'clown' ? { LONG_FRIZZY: 1 } : {}) };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, local);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}\n${HAIR_SPRING_GLSL}`)
      .replace('#include <beginnormal_vertex>', VERTEX)
      .replace('#include <begin_vertex>', 'vec3 transformed = strandP;')
      .replace('#include <project_vertex>', PROJECT);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nflat varying float vLongSeed;\nflat varying float vLongLock;\nuniform vec4 hairTint;\n${STRAND_FRAGMENT_PARS}`)
      .replace('#include <alphatest_fragment>', STRAND_COLOUR + TINT + (tier.cards ? CARD_CUT : tier.blend ? STRAND_COVERAGE : ''))
      .replace('#include <normal_fragment_begin>', STRAND_NORMAL)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${STRAND_DIRECT}`)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(/RE_Direct\(/g, 'RE_Direct_Strand('))
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vStrandAo;\nreflectedLight.indirectSpecular *= 0.15 * vStrandAo;');
  };
  mat.customProgramCacheKey = () => `owyn-long-hair-7-${K}-${tier.cards}-${!!tier.blend}-${style === 'clown'}`;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'long-hair';
  mesh.visible = false;
  mesh.frustumCulled = false;
  if (tier.blend) mesh.renderOrder = 4; // after the cards' soft edge pass, which would paint over them
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.hairEdge = true; // as the other strands: not baked, hidden in clay, no shadow cast
  mesh.raycast = () => {};
  const size = new THREE.Vector2();
  // strands his head hides are left out (src/hair-hidden.ts): his own hair in strands only
  const culls = style === 'own' && !tier.cards;
  let total = n; // strands the look draws
  let tested: { view: View; count: number } | null = null;
  let job: Job | null = null;
  let unseen = 0, testedAt = -Infinity, headShape: { position: Float32Array; index: ArrayLike<number> } | null = null;
  const toView = new THREE.Matrix4();
  /** every strand again, until they are tested anew */
  function forget() {
    job = null;
    tested = null;
    unseen = 0;
    testedAt = -Infinity;
    if (sorted) arrange(null);
  }
  function cull(camera: THREE.Camera) {
    const chest = (uniforms.hairChest?.value as THREE.Matrix4 | undefined) ?? new THREE.Matrix4();
    const wind = uniforms.hairWind?.value as THREE.Vector4 | undefined;
    toView.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const [ex, ey, ez] = hair!.eye as [number, number, number];
    const now: View = { view: toView, projection: camera.projectionMatrix, chest, pivot: new THREE.Vector3(ex, ey - 0.1, ez - 0.09).divideScalar(hair!.unit), unit: hair!.unit };
    const calm = !wind || Math.hypot(wind.x, wind.y, wind.z) <= CALM;
    const holds = calm && !!tested && covers(tested.view, now);
    geo.instanceCount = holds ? tested!.count : total;
    unseen = holds ? 0 : unseen + 1;
    if (job?.run(2)) job = null;
    if (job || !calm || !settled || unseen < UNSEEN_FOR || frameTime() - testedAt < TEST_EVERY) return;
    testedAt = frameTime();
    job = new Job(testSteps({ ...now, view: toView.clone(), projection: now.projection.clone(), chest: chest.clone() }));
  }
  function* testSteps(view: View): Steps<void> {
    const g = head.geometry;
    headShape ??= {
      position: Float32Array.from({ length: 3 * g.getAttribute('position').count }, (_, i) => g.getAttribute('position').getComponent(Math.floor(i / 3), i % 3)),
      index: g.index!.array,
    };
    const input: StrandInput = {
      data, points: K, root, info, unit: hair!.unit, eyeY: hair!.eye[1]!, curl: local.longCurl.value,
      poof: local.longMore.value.x, segments: local.longMore.value.y, stretch: local.longStretch.value, tierSegments: tier.segments,
    };
    const { order, seen } = seenFirst(yield* hiddenStrands(input, total, view, headShape), n);
    arrange(order);
    tested = { view, count: seen };
  }
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const rt = renderer.getRenderTarget();
    local.longViewH.value = rt ? rt.height : renderer.getDrawingBufferSize(size).y;
    if (culls && camera) cull(camera);
  };
  head.add(mesh);
  geo.addEventListener('dispose', () => tex.dispose());

  let hat: readonly number[] | null = null;
  let key = '';
  let settled: Settled | null = null;
  /** Lays the hair down for a look; what it returns puts it on. */
  function* prepare(l: HairLook): Steps<() => void> {
    const [ex, ey, ez] = hair!.eye as [number, number, number];
    const wants = settleKey(l), was = hat;
    let laid: Settled | null = null;
    const shown = new Float32Array(n);
    if (wants !== key) {
      laid = yield* settleSteps(hair!, l, style, was);
      // under a hat's crown the front's hair stays inside it: from there it would stick out over the brim
      const under = (x: number, y: number, z: number) => !!was && z > -0.06 && was[0]! * x + was[1]! * y + was[2]! * z > was[3]! - 0.014;
      for (const [i, s] of hair!.roots.entries()) {
        if (i % 512 === 511) yield;
        const [x, y, z] = [s.p.x - ex, s.p.y - ey, s.p.z - ez];
        shown[i] = under(x, y, z) ? 0 : grownAt(l, x, y, z);
      }
    }
    return () => {
      mesh.visible = true;
      local.longCurl.value.set(l.curlSize / 1000, l.curlPitch / 1000, l.curlClump, l.curlFrizz);
      local.longMore.value.x = l.curlPoof;
      // the roots are in random order, so the first of them are an even subset
      const budget = longBudget(tier, longestHair(l));
      total = geo.instanceCount = Math.min(budget.strands, n);
      forget();
      geo.setDrawRange(0, budget.segments * 6);
      local.longMore.value.y = budget.segments;
      local.longStretch.value = tier.segments / budget.segments;
      local.longWide.value = (tier.strands / Math.max(budget.strands, 1)) ** 0.75;
      if (!laid) return;
      key = wants;
      settled = laid;
      data.set(laid.data);
      tex.needsUpdate = true;
      for (let i = 0; i < n; i++) {
        const g = hair!.guideOf[i]!;
        info[4 * i + 1] = laid.length[g]!;
        info[4 * i + 2] = laid.curl[g]!;
      }
      grown.set(shown);
      arrange(null);
    };
  }
  return {
    mesh,
    hair,
    grow: local.longGrow,
    get settled() {
      return settled;
    },
    /** a hat's cover (settleGuides), or none; the next setLook lays the hair down again */
    setHat(h: readonly number[] | null) {
      if (String(h) !== String(hat)) key = '';
      hat = h;
    },
    prepare,
    setLook: (l: HairLook) => atOnce(prepare(l))(),
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}
