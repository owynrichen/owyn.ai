/*
 * Long strands his head hides are not drawn (owyn-9ah.199; docs/architecture/client.md § Hair). Each strand's path is
 * worked out on the CPU as the vertex shader draws it (src/longhair.ts VERTEX; keep in step) and tested against a small
 * depth picture of the head, from the camera as it is and with the head turned a little every way. A strand no one of
 * those can see goes to the end of the instance list, the others keeping their order, so that leaving it out changes no
 * pixel. Once the view leaves the range tested, all strands are drawn again.
 */
import * as THREE from 'three';
import type { Steps } from './morph';

/** How far the head may turn from where it was tested (degrees: yaw, pitch, roll) and move (metres). */
export const TURN = [8, 6, 4] as const;
export const SHIFT = 0.015;
/** rows of the depth picture, cells a hidden point keeps from the head's edge, and metres it keeps behind it */
const ROWS = 256;
const EDGE = 5;
const BEHIND = 0.005;

export interface StrandInput {
  /** the guides' texture data (src/longhair.ts) and points per guide */
  data: Float32Array;
  points: number;
  root: Float32Array; // 3 per strand
  info: Float32Array; // 4: guide, length, curl, random
  unit: number;
  eyeY: number;
  curl: THREE.Vector4;
  poof: number;
  segments: number;
  stretch: number;
  tierSegments: number;
}

const fract = (x: number) => x - Math.floor(x);
const hash = (n: number) => fract(Math.sin(n) * 43758.5453);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

const guide = new THREE.Vector3(), tang = new THREE.Vector3(), out = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
const off = new THREE.Vector3(), next = new THREE.Vector3();

/** Point `q` of `segments` along strand `i` (head-local units) into `into`, before the chest; returns the chest's share. */
export function strandPoint(s: StrandInput, i: number, q: number, into: THREE.Vector3): number {
  const { data, points: K, root, info, curl } = s;
  const S = Math.min((q / s.tierSegments) * s.stretch, 1);
  const gi = Math.round(info[4 * i]!), len = info[4 * i + 1]!, c = info[4 * i + 2]!, r = info[4 * i + 3]!;
  const f = S * (K - 1), k = Math.floor(Math.min(f, K - 2)), t = f - k;
  const at = 8 * (gi * K + k), first = 8 * gi * K;
  guide.fromArray(data, at).lerp(next.fromArray(data, at + 8), t);
  const room = data[at + 3]! + (data[at + 11]! - data[at + 3]!) * t;
  out.fromArray(data, at + 4).lerp(next.fromArray(data, at + 12), t).normalize();
  tang.fromArray(data, at + 8).sub(next.fromArray(data, at)).addScalar(1e-7).normalize();
  side.crossVectors(tang, out).addScalar(1e-5).normalize();
  up.crossVectors(side, tang);
  if (up.dot(out) < 0) up.negate();
  const h1 = hash(r * 91.7), h2 = hash(r * 47.3 + 1), h3 = hash(r * 13.1 + 2), seed = hash(gi * 17.31);
  const arc = S * len;
  const clump = curl.z * (0.35 + 0.65 * c) * smooth(0, 0.6, S);
  off.fromArray(root, 3 * i).sub(next.fromArray(data, first)).multiplyScalar(1 - 0.85 * clump);
  const spread = (0.0015 + s.poof * (0.002 + 0.005 * c)) * (1 - 0.8 * clump) * smooth(0, 0.5, S);
  off.addScaledVector(side, (h1 - 0.5) * 2 * spread).addScaledVector(up, (h2 - 0.3) * 2 * spread);
  const pitch = Math.max(curl.y * (0.85 + 0.3 * seed), (len * 5) / s.segments);
  const radius = curl.x * 0.5 * c * smooth(0.005, 0.035, arc) * (0.85 + 0.3 * h3);
  const th = 6.2832 * (arc / pitch + seed) + (1 - curl.z) * 5 * (h1 - 0.5);
  off.addScaledVector(up, radius * (Math.cos(th) + 0.7)).addScaledVector(side, radius * Math.sin(th) * smooth(0.25, 0.9, c));
  const fr = curl.w * 0.003 * (h3 > 0.94 ? 3 : 1) * smooth(0, 0.3, S);
  off.x += fr * Math.sin(arc * 260 + h1 * 40);
  off.y += fr * Math.sin(arc * 310 + h2 * 40);
  off.z += fr * Math.sin(arc * 230 + h3 * 40);
  off.addScaledVector(out, Math.max(-off.dot(out) - room, 0) * smooth(0, 0.12, S));
  into.copy(guide).add(off).divideScalar(s.unit);
  return smooth(0.11, 0.23, s.eyeY - guide.y);
}

/** Where the tests are made from. */
export interface View {
  /** head-local to the camera's view */
  view: THREE.Matrix4;
  projection: THREE.Matrix4;
  /** the chest's movement as the head sees it (src/hair.ts hairChest) */
  chest: THREE.Matrix4;
  /** where his neck turns, head-local */
  pivot: THREE.Vector3;
  unit: number;
}

const DEG = Math.PI / 180;
const turned = (pivot: THREE.Vector3, yaw: number, pitch: number) =>
  new THREE.Matrix4().makeTranslation(pivot)
    .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch * DEG, yaw * DEG, 0, 'YXZ')))
    .multiply(new THREE.Matrix4().makeTranslation(pivot.clone().negate()));

/** Whether the camera still sees the head as it was tested: `now` against `was`. */
export function covers(was: View, now: View): boolean {
  if (now.projection.elements.some((v, i) => Math.abs(v - was.projection.elements[i]!) > 1e-5)) return false;
  const near = (m: THREE.Matrix4, angles: readonly number[]) => {
    const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m), 'YXZ');
    const moved = was.pivot.clone().applyMatrix4(m).distanceTo(was.pivot) * was.unit;
    return Math.abs(e.y) <= angles[0]! * DEG && Math.abs(e.x) <= angles[1]! * DEG && Math.abs(e.z) <= angles[2]! * DEG && moved <= SHIFT;
  };
  const d = was.view.clone().invert().multiply(now.view);
  // the chest is tested as staying put while the head turns: what it has moved besides must be small
  return near(d, TURN) && near(d.clone().multiply(now.chest).multiply(was.chest.clone().invert()), [6, 6, 6]);
}

interface Depth {
  w: number;
  h: number;
  z: Float32Array;
}

/** The head from `clip` (head-local to clip), each cell the farthest of the head around it (Infinity at its edge). */
function* depthOf(clip: THREE.Matrix4, aspect: number, pos: Float32Array, index: ArrayLike<number>): Steps<Depth> {
  const h = ROWS, w = Math.max(Math.round(ROWS * aspect), 1);
  const e = clip.elements;
  const n = pos.length / 3;
  const p = new Float32Array(3 * n); // cell x, cell y, 1/w
  for (let i = 0; i < n; i++) {
    const x = pos[3 * i]!, y = pos[3 * i + 1]!, z = pos[3 * i + 2]!;
    const iw = 1 / (e[3]! * x + e[7]! * y + e[11]! * z + e[15]!);
    p[3 * i] = ((e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) * iw * 0.5 + 0.5) * w - 0.5;
    p[3 * i + 1] = ((e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) * iw * 0.5 + 0.5) * h - 0.5;
    p[3 * i + 2] = iw;
  }
  const near = new Float32Array(w * h).fill(Infinity);
  for (let t = 0; t < index.length; t += 3) {
    if (t % 12288 === 12285) yield;
    const a = 3 * index[t]!, b = 3 * index[t + 1]!, c = 3 * index[t + 2]!;
    const ax = p[a]!, ay = p[a + 1]!, bx = p[b]!, by = p[b + 1]!, cx = p[c]!, cy = p[c + 1]!;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (!area || p[a + 2]! <= 0 || p[b + 2]! <= 0 || p[c + 2]! <= 0) continue;
    const y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy))), x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)));
    for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= y1; y++)
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= x1; x++) {
        const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const d = 1 / (p[a + 2]! + u * (p[b + 2]! - p[a + 2]!) + v * (p[c + 2]! - p[a + 2]!));
        if (d < near[y * w + x]!) near[y * w + x] = d;
      }
  }
  yield;
  const row = new Float32Array(w * h), z = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let far = 0;
      for (let d = -EDGE; d <= EDGE; d++) far = Math.max(far, x + d < 0 || x + d >= w ? Infinity : near[y * w + x + d]!);
      row[y * w + x] = far;
    }
  yield;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let far = 0;
      for (let d = -EDGE; d <= EDGE; d++) far = Math.max(far, y + d < 0 || y + d >= h ? Infinity : row[(y + d) * w + x]!);
      z[y * w + x] = far;
    }
  return { w, h, z };
}

/** A point this far outside the picture (in clip units) is not seen at all. */
const OFF = 1.1;

/** 1 for each of the first `count` strands that is out of sight from `view`, and with the head turned by up to TURN. */
export function* hiddenStrands(s: StrandInput, count: number, view: View, head: { position: Float32Array; index: ArrayLike<number> }): Steps<Uint8Array> {
  const aspect = view.projection.elements[5]! / view.projection.elements[0]!;
  const poses: Array<{ clip: number[]; back: THREE.Matrix4; depth: Depth }> = [];
  // as it is first: most strands that are seen are seen from there
  for (const yaw of [0, -TURN[0], TURN[0]])
    for (const pitch of [0, -TURN[1], TURN[1]]) {
      const turn = turned(view.pivot, yaw, pitch);
      const clip = view.projection.clone().multiply(view.view).multiply(turn);
      poses.push({ clip: clip.elements.slice(), back: turn.invert(), depth: yield* depthOf(clip, aspect, head.position, head.index) });
      yield;
    }
  const q = s.segments + 1;
  const base = new Float32Array(3 * q), chest = new Float32Array(q);
  const hidden = new Uint8Array(count);
  const p = new THREE.Vector3(), moved = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    if (i % 128 === 127) yield;
    for (let k = 0; k < q; k++) {
      const share = strandPoint(s, i, k, p);
      if (share > 0) p.lerp(moved.copy(p).applyMatrix4(view.chest), share);
      p.toArray(base, 3 * k);
      chest[k] = share;
    }
    let seen = false;
    for (let n = 0; n < poses.length && !seen; n++) {
      const { clip: e, back, depth } = poses[n]!;
      for (let k = 0; k < q; k++) {
        p.fromArray(base, 3 * k);
        if (n && chest[k]! > 0) p.lerp(moved.copy(p).applyMatrix4(back), chest[k]!);
        const w = e[3]! * p.x + e[7]! * p.y + e[11]! * p.z + e[15]!;
        const x = (e[0]! * p.x + e[4]! * p.y + e[8]! * p.z + e[12]!) / w, y = (e[1]! * p.x + e[5]! * p.y + e[9]! * p.z + e[13]!) / w;
        if (x < -OFF || x > OFF || y < -OFF || y > OFF) continue;
        const cx = Math.min(depth.w - 1, Math.max(0, Math.floor((x * 0.5 + 0.5) * depth.w)));
        const cy = Math.min(depth.h - 1, Math.max(0, Math.floor((y * 0.5 + 0.5) * depth.h)));
        if (!(w > depth.z[cy * depth.w + cx]! + BEHIND)) {
          seen = true;
          break;
        }
      }
    }
    hidden[i] = seen ? 0 : 1;
  }
  return hidden;
}

/** The order to draw in: those seen first, then the hidden, then the rest past `hidden`'s length; each as before. */
export function seenFirst(hidden: Uint8Array, n: number): { order: Uint32Array; seen: number } {
  const order = new Uint32Array(n);
  let at = 0;
  for (let i = 0; i < hidden.length; i++) if (!hidden[i]) order[at++] = i;
  const seen = at;
  for (let i = 0; i < hidden.length; i++) if (hidden[i]) order[at++] = i;
  for (let i = hidden.length; i < n; i++) order[at++] = i;
  return { order, seen };
}
