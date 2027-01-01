// "Face pulls": the head has no face bones, only shape keys, so this shows each key as if it were one (where it pulls,
// which way, how far, how wide) and lets those four be changed. A change re-weights and turns the key's own per-vertex
// deltas; it never invents movement where the key has none. Everything that plays the key (expressions, lip-sync, idle
// life) gets the changed one. tools/blender/face_pulls.py is the same maths, for baking: change both together
// (tools/lipsync/pulls.ts compares them). See docs/architecture/client.md "Face pulls".
import * as THREE from 'three';
import { addFaceNormals } from './facerig';
import { eyesTo60 } from './eyespan';

/** A change to one key, relative to how the head came: mm at 60 mm between the eyes, degrees, factors. */
export type Pull = {
  /** the pull point slides over the face: up, and outward from the midline */
  up: number;
  out: number;
  /** the direction turns in the surface: + = more upward */
  turn: number;
  /** x how far the most-moved point goes */
  strength: number;
  /** x how far around the point it is felt */
  reach: number;
};
export type Pulls = Record<string, Partial<Pull>>;
export const NO_PULL: Pull = { up: 0, out: 0, turn: 0, strength: 1, reach: 1 };
export const LIMITS: Record<keyof Pull, [number, number]> = { up: [-20, 20], out: [-20, 20], turn: [-90, 90], strength: [0, 2], reach: [0.4, 2] };

/** the keys with a handle; `*` = Left and Right */
export const PULL_GROUPS: Array<{ label: string; colour: number; keys: string[] }> = [
  { label: 'Smile and cheeks', colour: 0xffb347, keys: ['mouthSmile*', 'cheekSquint*', 'mouthDimple*', 'mouthStretch*'] },
  { label: 'Brows', colour: 0x7fc8ff, keys: ['browInnerUp', 'browOuterUp*', 'browDown*'] },
  { label: 'Eyes and nose', colour: 0xb79cff, keys: ['eyeSquint*', 'noseSneer*'] },
  { label: 'Lips and jaw', colour: 0xff7f8f, keys: ['mouthPress*', 'mouthUpperUp*', 'mouthLowerDown*', 'jawOpen'] },
];
export const PULL_KEYS = PULL_GROUPS.flatMap((g) => g.keys.flatMap((k) => (k.endsWith('*') ? [k.replace('*', 'Left'), k.replace('*', 'Right')] : [k])));

/** keys that part the lips on purpose; every other one keeps whatever contact the lips had */
const PARTS_LIPS = /^(jawOpen|mouthUpperUp|mouthLowerDown)/;
/** the jawOpen each of these was shaped over (SEAL_JAW, TUCK_JAW, CH's): they take back a changed jaw at the lips, so
 * p/b/m still close, f/v still touch and ch/sh keep their shape */
const ON_JAW: Record<string, number> = { lipSeal: 0.4, lipTuck: 0.1, lipFlare: 0.03 };
const EYE_GAP = 0.4;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const isDefault = (p: Partial<Pull>) => (Object.keys(NO_PULL) as Array<keyof Pull>).every((k) => (p[k] ?? NO_PULL[k]) === NO_PULL[k]);

// ---- the face's smoothed surface: which way it faces and how deep it is, by place (so both lips get the same answer) ----

const GRID = { x0: -99, y0: -129, step: 3, w: 67, h: 77, sigma: 9 };
export type Surface = Float32Array; // w * h * 4: normal, depth

export function faceSurface(p: Float32Array, tris: ArrayLike<number>): Surface {
  const { x0, y0, step, w, h, sigma } = GRID;
  const cell = (x: number, y: number) => {
    const i = Math.floor((x - x0) / step), j = Math.floor((y - y0) / step);
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  };
  const f: number[][] = [];
  const top = new Float32Array(w * h).fill(-Infinity);
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [3 * tris[t]!, 3 * tris[t + 1]!, 3 * tris[t + 2]!];
    const [ux, uy, uz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const [vx, vy, vz] = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const [x, y, z] = [0, 1, 2].map((k) => (p[a + k]! + p[b + k]! + p[c + k]!) / 3) as [number, number, number];
    const id = cell(x, y);
    if (id < 0 || n[2]! <= 0) continue;
    f.push([id, ...n, z]);
    top[id] = Math.max(top[id]!, z);
  }
  let sum = new Float64Array(w * h * 5);
  for (const [id, nx, ny, nz, z] of f as Array<[number, number, number, number, number]>) {
    if (z < top[id]! - 6) continue; // behind the skin: the mouth's inside, the eye sockets
    const area = Math.hypot(nx, ny, nz);
    [nx, ny, nz, z * area, area].forEach((v, k) => (sum[5 * id + k] = sum[5 * id + k]! + v));
  }
  const r = Math.ceil((3 * sigma) / step);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-(((i - r) * step) ** 2) / (2 * sigma * sigma)));
  for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
    const out = new Float64Array(sum.length);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) kernel.forEach((g, q) => {
      const [u, v] = [i + dx * (q - r), j + dy * (q - r)];
      if (u < 0 || v < 0 || u >= w || v >= h) return;
      for (let k = 0; k < 5; k++) out[5 * (j * w + i) + k]! += g * sum[5 * (v * w + u) + k]!;
    });
    sum = out;
  }
  const s = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [x, y, z] = [sum[5 * i]!, sum[5 * i + 1]!, sum[5 * i + 2]! + 1e-6];
    const l = Math.hypot(x, y, z);
    s.set([x / l, y / l, z / l, sum[5 * i + 3]! / (sum[5 * i + 4]! + 1e-9)], 4 * i);
  }
  return s;
}

/** normal (unit) and depth of the smoothed face at x, y */
function surfaceAt(s: Surface, x: number, y: number): [number, number, number, number] {
  const { x0, y0, step, w, h } = GRID;
  const u = Math.min(w - 1.001, Math.max(0, (x - x0) / step - 0.5)), v = Math.min(h - 1.001, Math.max(0, (y - y0) / step - 0.5));
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [a, b] = [u - i, v - j];
  const o = [0, 0, 0, 0];
  for (const [di, dj, g] of [[0, 0, (1 - a) * (1 - b)], [1, 0, a * (1 - b)], [0, 1, (1 - a) * b], [1, 1, a * b]] as const)
    for (let k = 0; k < 4; k++) o[k]! += g * s[4 * ((j + dj) * w + i + di) + k]!;
  const l = Math.hypot(o[0]!, o[1]!, o[2]!) || 1;
  return [o[0]! / l, o[1]! / l, o[2]! / l, o[3]!];
}

// ---- one key as a pull ----

export type Handle = {
  /** +1 his left, -1 his right, 0 both (then the handle is the left half's) */
  side: number;
  /** where it pulls (face mm: from between the eyes, x to his left, y up, z forward), which way and how far at weight 1 */
  at: [number, number, number];
  way: [number, number, number];
  mm: number;
  /** direction in the surface: 0 = straight out, 90 = straight up */
  angle: number;
  /** how wide (mm, one standard deviation) */
  sigma: number;
};

/** unit vectors along the surface at x, y: outward from the midline and up */
function tangents(s: Surface, x: number, y: number, side: number) {
  const [nx, ny, nz] = surfaceAt(s, x, y);
  const l = Math.hypot(nz, ny) || 1;
  const up: [number, number, number] = [0, nz / l, -ny / l];
  // out = up x n on his left, mirrored on his right
  const m = side < 0 ? -1 : 1;
  const out: [number, number, number] = [m * (up[1] * nz - up[2] * ny), m * (up[2] * nx - up[0] * nz), m * (up[0] * ny - up[1] * nx)];
  return { up, out };
}
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

export function handleOf(key: string, p: Float32Array, d: Float32Array, s: Surface): Handle {
  const side = key.endsWith('Left') ? 1 : key.endsWith('Right') ? -1 : 0;
  const at = [0, 0, 0], way = [0, 0, 0];
  let w = 0, mm = 0;
  const each = (fn: (i: number, m: number, flip: number) => void) => {
    for (let i = 0; i < p.length; i += 3) {
      const m = Math.hypot(d[i]!, d[i + 1]!, d[i + 2]!);
      if (m > 1e-3) fn(i, m, side === 0 && p[i]! < 0 ? -1 : 1);
    }
  };
  each((i, m, flip) => {
    w += m * m;
    mm = Math.max(mm, m);
    for (let k = 0; k < 3; k++) {
      const f = k ? 1 : flip;
      at[k]! += m * m * f * p[i + k]!;
      way[k]! += m * f * d[i + k]!;
    }
  });
  for (let k = 0; k < 3; k++) at[k]! /= w || 1;
  let r2 = 0;
  each((i, m, flip) => (r2 += m * m * ((flip * p[i]! - at[0]!) ** 2 + (p[i + 1]! - at[1]!) ** 2 + (p[i + 2]! - at[2]!) ** 2)));
  const l = Math.hypot(...way) || 1;
  const { up, out } = tangents(s, at[0]!, at[1]!, side);
  return {
    side, mm, at: at as Handle['at'], way: way.map((v) => v / l) as Handle['way'],
    angle: (Math.atan2(dot(way, up), dot(way, out)) * 180) / Math.PI,
    sigma: Math.sqrt(r2 / (w || 1) / 2) || 1,
  };
}

/** where the pull point is after a change */
export function movedPoint(h: Handle, e: Pull, s: Surface): [number, number, number] {
  if (!e.up && !e.out) return h.at;
  const { up, out } = tangents(s, h.at[0], h.at[1], h.side);
  const x = h.at[0] + e.out * out[0] + e.up * up[0], y = h.at[1] + e.out * out[1] + e.up * up[1];
  return [x, y, h.at[2] + surfaceAt(s, x, y)[3] - surfaceAt(s, h.at[0], h.at[1])[3]];
}

/** The changed deltas of points `p` (any mesh near the face: hair cards too), before the strength is evened out. */
function warp(p: Float32Array, d: Float32Array, h: Handle, e: Pull, s: Surface): Float32Array {
  const to = movedPoint(h, e, s);
  const [k0, k1] = [1 / (2 * h.sigma ** 2), 1 / (2 * (h.sigma * e.reach) ** 2)];
  const out = new Float32Array(d.length);
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [d[i]!, d[i + 1]!, d[i + 2]!];
    if (!x && !y && !z) continue;
    const px = h.side === 0 ? Math.abs(p[i]!) : p[i]!;
    const r0 = (px - h.at[0]) ** 2 + (p[i + 1]! - h.at[1]) ** 2 + (p[i + 2]! - h.at[2]) ** 2;
    const r1 = (px - to[0]) ** 2 + (p[i + 1]! - to[1]) ** 2 + (p[i + 2]! - to[2]) ** 2;
    // a bell curve round the new point over one round the old, with long tails: a smile's cheek, far from the corner, is
    // hardly touched when the corner moves
    const w = (1 + r0 * k0) / (1 + r1 * k1);
    if (!e.turn) {
      out.set([w * x, w * y, w * z], i);
      continue;
    }
    // about the face's normal here; mirrored on his right, and no turn on the midline
    const [a, b, c] = surfaceAt(s, p[i]!, p[i + 1]!);
    const turn = ((e.turn * Math.PI) / 180) * (h.side || Math.sign(p[i]!) * smooth(0, 8, px));
    const [co, si] = [Math.cos(turn), Math.sin(turn)];
    const q = (a * x + b * y + c * z) * (1 - co);
    out[i] = w * (x * co + (b * z - c * y) * si + a * q);
    out[i + 1] = w * (y * co + (c * x - a * z) * si + b * q);
    out[i + 2] = w * (z * co + (a * y - b * x) * si + c * q);
  }
  return out;
}

const longest = (d: Float32Array) => {
  let m = 0;
  for (let i = 0; i < d.length; i += 3) m = Math.max(m, Math.hypot(d[i]!, d[i + 1]!, d[i + 2]!));
  return m;
};

/** What a face needs to know about itself to be changed. */
export type Face = {
  /** welded rest positions (face mm) */
  p: Float32Array;
  surface: Surface;
  eyes: Array<{ c: [number, number, number]; r: number }>;
  /** touching vertices across the lips: upper, lower */
  pairs: Array<[number, number]>;
  /** 0 = upper lip side, 1 = moves with the jaw */
  lower: Float32Array;
};

export function makeFace(p: Float32Array, tris: ArrayLike<number>, eyes: Face['eyes'], jaw: Float32Array | null): Face {
  const n = p.length / 3;
  const lower = new Float32Array(n);
  const pairs: Array<[number, number]> = [];
  if (jaw) {
    const drop = longest(jaw);
    for (let i = 0; i < n; i++) lower[i] = smooth(0.08, 0.45, -jaw[3 * i + 1]! / drop);
    const U: number[] = [];
    const near = (i: number) => p[3 * i + 1]! < -45 && Math.abs(p[3 * i]!) < 40;
    for (let i = 0; i < n; i++) if (lower[i]! < 0.05 && near(i)) U.push(i);
    for (let i = 0; i < n; i++) {
      if (lower[i]! < 0.95 || !near(i)) continue;
      let best = 2.5, at = -1;
      for (const u of U) {
        const r = Math.hypot(p[3 * i]! - p[3 * u]!, p[3 * i + 1]! - p[3 * u + 1]!, p[3 * i + 2]! - p[3 * u + 2]!);
        if (r < best) [best, at] = [r, u];
      }
      if (at >= 0) pairs.push([at, i]);
    }
  }
  return { p, surface: faceSurface(p, tris), eyes, pairs, lower };
}

/** distance (mm) of every vertex to the line where the lips meet */
function toSeam(face: Face): Float32Array {
  const { p, pairs } = face;
  return Float32Array.from({ length: p.length / 3 }, (_, i) => {
    let r = Infinity;
    for (const [, l] of pairs) r = Math.min(r, Math.hypot(p[3 * i]! - p[3 * l]!, p[3 * i + 1]! - p[3 * l + 1]!, p[3 * i + 2]! - p[3 * l + 2]!));
    return r;
  });
}

/** One key of the head, changed. `gain`: what other meshes' warp() has to be multiplied by to match. */
export function remap(key: string, face: Face, d: Float32Array, h: Handle, e: Pull): { d: Float32Array; gain: number } {
  const { p } = face;
  const out = warp(p, d, h, e, face.surface);
  const gain = (e.strength * h.mm) / (longest(out) || 1);
  for (let i = 0; i < out.length; i++) out[i]! *= gain;
  if (!PARTS_LIPS.test(key) && face.pairs.length) {
    // the lips keep the gap this key gave them: each takes half of any difference, fading away from the seam
    const err = face.pairs.map(([u, l]) => ({ x: p[3 * l]!, e: [0, 1, 2].map((k) => out[3 * u + k]! - out[3 * l + k]! - d[3 * u + k]! + d[3 * l + k]!) }));
    if (err.some((q) => Math.hypot(...q.e) > 1e-3)) {
      const seam = toSeam(face);
      for (let i = 0; i < seam.length; i++) {
        const near = Math.exp(-((seam[i]! / 5) ** 2));
        if (near < 0.01) continue;
        const half = (face.lower[i]! - 0.5) * near;
        let w = 1e-9;
        const c = [0, 0, 0];
        for (const q of err) {
          const g = Math.exp(-(((q.x - p[3 * i]!) / 2) ** 2));
          w += g;
          for (let k = 0; k < 3; k++) c[k]! += g * q.e[k]!;
        }
        for (let k = 0; k < 3; k++) out[3 * i + k]! += (half * c[k]!) / w;
      }
    }
  }
  // no lid inside the eyeball (unless it already was)
  for (const { c, r } of face.eyes) {
    for (let i = 0; i < p.length; i += 3) {
      const v = [0, 1, 2].map((k) => p[i + k]! + out[i + k]! - c[k]!);
      const dist = Math.hypot(...v);
      if (dist > r + EYE_GAP || dist < 1e-6) continue;
      const least = Math.min(r + EYE_GAP, Math.hypot(...[0, 1, 2].map((k) => p[i + k]! - c[k]!)), Math.hypot(...[0, 1, 2].map((k) => p[i + k]! + d[i + k]! - c[k]!)));
      if (dist < least) for (let k = 0; k < 3; k++) out[i + k]! += v[k]! * (least / dist - 1);
    }
  }
  return { d: out, gain };
}

/** What `ON_JAW` keys must add when the jaw key went from `d` to `now`: its change, taken back around the lips. */
export function jawAtLips(face: Face, d: Float32Array, now: Float32Array): Float32Array {
  const seam = toSeam(face);
  return Float32Array.from(d, (v, i) => (v - now[i]!) * (1 - smooth(12, 24, seam[Math.floor(i / 3)]!)));
}

// ---- on a loaded head ----

type Part = { mesh: THREE.Mesh; to: THREE.Matrix3; from: THREE.Matrix3; p: Float32Array; keep: Map<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> };

/** The pulls of one loaded head: reads them off its keys and writes changed ones back into its morph targets. */
export class HeadPulls {
  readonly face: Face;
  readonly head: THREE.Mesh;
  /** face mm -> the head mesh's own space */
  readonly toLocal: THREE.Matrix4;
  private parts: Part[] = [];
  /** GLB vertex -> welded vertex */
  private weld: Int32Array;
  private handles = new Map<string, Handle>();
  private base = new Map<string, Float32Array>();
  private pulls: Pulls = {};

  /** Null for a head without the parts this needs. Call before the model is moved. */
  static of(root: THREE.Object3D): HeadPulls | null {
    const head = root.getObjectByName('head') as THREE.Mesh | undefined;
    const eyes = ['eye-L', 'eye-R'].map((n) => root.getObjectByName(n) as THREE.Mesh | undefined);
    if (!head?.isMesh || !head.morphTargetDictionary || !head.geometry.index || !eyes[0]?.isMesh || !eyes[1]?.isMesh) return null;
    return new HeadPulls(root, head, eyes as THREE.Mesh[]);
  }

  private constructor(root: THREE.Object3D, head: THREE.Mesh, eyes: THREE.Mesh[]) {
    this.head = head;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const place = (m: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    const c = eyes.map((m) => new THREE.Vector3().setFromMatrixPosition(place(m)));
    const mm = (c[0]!.distanceTo(c[1]!) * eyesTo60(head)) / 60;
    const face = new THREE.Matrix4().makeScale(1 / mm, 1 / mm, 1 / mm).multiply(new THREE.Matrix4().setPosition(c[0]!.clone().add(c[1]!).multiplyScalar(-0.5)));
    const v = new THREE.Vector3();
    const read = (mesh: THREE.Mesh, m: THREE.Matrix4) => {
      const a = mesh.geometry.getAttribute('position');
      const out = new Float32Array(3 * a.count);
      for (let i = 0; i < a.count; i++) v.fromBufferAttribute(a, i).applyMatrix4(m).toArray(out, 3 * i);
      return out;
    };
    // the beard's shells and undercoat are other geometries over the head's own morph targets (shared or copied): once is
    // enough
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.morphTargetDictionary || !mesh.geometry.morphAttributes.position || (mesh !== head && (mesh.geometry.morphAttributes === head.geometry.morphAttributes || mesh.geometry.userData.morphsOf === head.geometry)) || this.parts.some((q) => q.mesh.geometry.morphAttributes === mesh.geometry.morphAttributes)) return;
      const m = new THREE.Matrix4().multiplyMatrices(face, place(mesh));
      const to = new THREE.Matrix3().setFromMatrix4(m);
      const part = { mesh, to, from: to.clone().invert(), p: read(mesh, m), keep: new Map() };
      if (mesh === head) this.parts.unshift(part);
      else this.parts.push(part);
    });
    this.toLocal = new THREE.Matrix4().multiplyMatrices(face, place(head)).invert();
    // weld what the GLB split at UV seams
    const all = this.parts[0]!.p, seen = new Map<string, number>(), p: number[] = [];
    this.weld = Int32Array.from({ length: all.length / 3 }, (_, i) => {
      const at = `${all[3 * i]},${all[3 * i + 1]},${all[3 * i + 2]}`;
      let w = seen.get(at);
      if (w === undefined) {
        seen.set(at, (w = p.length / 3));
        p.push(all[3 * i]!, all[3 * i + 1]!, all[3 * i + 2]!);
      }
      return w;
    });
    const idx = head.geometry.index!;
    const balls = eyes.map((m, i) => {
      const q = read(m, new THREE.Matrix4().multiplyMatrices(face, place(m)));
      const at = c[i]!.clone().applyMatrix4(face).toArray();
      let r = 0;
      for (let k = 0; k < q.length; k += 3) r += Math.hypot(q[k]! - at[0]!, q[k + 1]! - at[1]!, q[k + 2]! - at[2]!) / (q.length / 3);
      return { c: at as [number, number, number], r };
    });
    this.face = { p: Float32Array.from(p) } as Face;
    this.face = makeFace(this.face.p, Int32Array.from({ length: idx.count }, (_, i) => this.weld[idx.getX(i)]!), balls, this.delta('jawOpen'));
  }

  /** the keys this head has a handle for */
  keys(): string[] {
    return PULL_KEYS.filter((k) => this.handle(k) !== null);
  }

  /** a key as the head came */
  handle(key: string): Handle | null {
    let h = this.handles.get(key);
    if (h) return h;
    const d = this.delta(key);
    if (!d || longest(d) < 0.05) return null;
    this.handles.set(key, (h = handleOf(key, this.face.p, d, this.face.surface)));
    return h;
  }

  /** a key as it is now: the point where it was put, the direction and length measured on the changed key */
  now(key: string): Handle | null {
    const h = this.handle(key);
    const e = this.pulls[key];
    if (!h || !e || isDefault(e)) return h;
    return { ...handleOf(key, this.face.p, this.delta(key, true)!, this.face.surface), at: movedPoint(h, { ...NO_PULL, ...e }, this.face.surface) };
  }

  /** the face's directions at a handle: along the surface, and out of it */
  along(h: Handle) {
    const { up, out } = tangents(this.face.surface, h.at[0], h.at[1], h.side);
    return { up: new THREE.Vector3(...up), out: new THREE.Vector3(...out) };
  }
  normalAt(h: Handle) {
    const [x, y, z] = surfaceAt(this.face.surface, h.at[0], h.at[1]);
    return new THREE.Vector3(x, y, z);
  }

  /** a key's deltas on the welded head (face mm), as it came or as it is now */
  delta(key: string, now = false): Float32Array | null {
    if (!now && this.base.has(key)) return this.base.get(key)!;
    const part = this.parts[0]!;
    const i = this.head.morphTargetDictionary![key];
    const a = i === undefined ? undefined : ((!now && part.keep.get(key)) || this.head.geometry.morphAttributes.position![i]);
    if (!a) return null;
    const out = new Float32Array(this.face.p.length);
    const v = new THREE.Vector3();
    this.weld.forEach((w, k) => v.fromBufferAttribute(a, k).applyMatrix3(part.to).toArray(out, 3 * w));
    if (!now) this.base.set(key, out);
    return out;
  }

  /** how far (mm) every GLB vertex of the head goes with `key` at weight 1; with null, with what the face does now */
  heat(key: string | null, out: Float32Array) {
    const g = this.head.geometry.morphAttributes.position!;
    const dict = this.head.morphTargetDictionary!;
    const on = key ? [[dict[key]!, 1] as const] : this.head.morphTargetInfluences!.flatMap((w, i) => (w > 0.002 ? [[i, w] as const] : []));
    const v = new THREE.Vector3(), sum = new THREE.Vector3();
    for (let i = 0; i < out.length; i++) {
      sum.set(0, 0, 0);
      for (const [k, w] of on) sum.addScaledVector(v.fromBufferAttribute(g[k]!, i), w);
      out[i] = sum.applyMatrix3(this.parts[0]!.to).length();
    }
  }

  /** Makes the head's keys what `pulls` says (only what changed is worked out). `live`: the head has been drawn already. */
  set(pulls: Pulls, live = false) {
    const changed = PULL_KEYS.filter((k) => JSON.stringify({ ...NO_PULL, ...pulls[k] }) !== JSON.stringify({ ...NO_PULL, ...this.pulls[k] }) && this.handle(k));
    this.pulls = structuredClone(pulls);
    if (!changed.length) return;
    const touched = new Set<THREE.Mesh>();
    for (const key of changed) {
      const e = { ...NO_PULL, ...pulls[key] };
      const plain = isDefault(e);
      const d = this.delta(key)!, h = this.handle(key)!;
      const next = plain ? null : remap(key, this.face, d, h, e);
      for (const part of this.parts) {
        const i = part.mesh.morphTargetDictionary![key];
        if (i === undefined) continue;
        touched.add(part.mesh);
        if (part === this.parts[0]) this.write(part, key, next && this.unweld(next.d));
        else {
          const own = next && this.read(part, key);
          // the teeth and tongue ride on the jaw whole; hair follows the skin under it
          const rigid = !/hair/i.test(part.mesh.name);
          const q = own && (rigid ? own.map((x) => x * e.strength) : warp(part.p, own, h, e, this.face.surface).map((x) => x * next.gain));
          this.write(part, key, q);
        }
      }
      if (key === 'jawOpen') {
        const back = next && jawAtLips(this.face, d, next.d);
        for (const [k, jaw] of Object.entries(ON_JAW)) {
          const own = this.delta(k);
          if (own) this.write(this.parts[0]!, k, back && this.unweld(own.map((x, i) => x + jaw * back[i]!)));
        }
      }
    }
    if (!live) return;
    addFaceNormals(this.head, changed);
    // three.js uploads morph targets once per geometry: drop every one that shows a changed key (or shares its arrays)
    const stale = new Set<THREE.BufferGeometry>();
    const arrays = new Set([...touched].map((m) => m.geometry.morphAttributes));
    let root: THREE.Object3D = this.head;
    while (root.parent && root.parent.type !== 'Scene') root = root.parent;
    root.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (g && arrays.has(g.morphAttributes)) stale.add(g);
    });
    // strands keep their own copy of the skin they grow from (src/strands.ts)
    this.head.geometry.dispatchEvent({ type: MORPHS_CHANGED } as never);
    for (const g of stale) g.dispose();
  }

  private read(part: Part, key: string): Float32Array {
    const a = part.keep.get(key) ?? part.mesh.geometry.morphAttributes.position![part.mesh.morphTargetDictionary![key]!]!;
    const out = new Float32Array(part.p.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < a.count; i++) v.fromBufferAttribute(a, i).applyMatrix3(part.to).toArray(out, 3 * i);
    return out;
  }

  private unweld(d: Float32Array) {
    const out = new Float32Array(3 * this.weld.length);
    this.weld.forEach((w, i) => out.set(d.subarray(3 * w, 3 * w + 3), 3 * i));
    return out;
  }

  /** null: the key as the head came */
  private write(part: Part, key: string, d: Float32Array | null) {
    const targets = part.mesh.geometry.morphAttributes.position!;
    const i = part.mesh.morphTargetDictionary![key]!;
    if (!part.keep.has(key)) part.keep.set(key, targets[i]!);
    if (!d) {
      targets[i] = part.keep.get(key)!;
      return;
    }
    const v = new THREE.Vector3();
    for (let k = 0; k < d.length; k += 3) v.fromArray(d, k).applyMatrix3(part.from).toArray(d, k);
    targets[i] = new THREE.BufferAttribute(d, 3);
  }
}

/** fired on the head's geometry when its morph targets were rewritten */
export const MORPHS_CHANGED = 'owyn-morphs';

// ---- saved on this device, per head (a head that has a change baked in has its own name) ----

export const PULLS_KEY = 'owyn:facepulls';
export const PULLS_VERSION = 1;
export type PullsFile = { v: number; head: string; pulls: Pulls };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const round = (v: number) => Math.round(v * 100) / 100;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Checks a pasted or saved change; throws on the first thing wrong. Defaults are dropped. */
export function parsePulls(data: unknown): Pulls {
  const out: Pulls = {};
  if (!isObject(data)) throw new Error('expected {"mouthSmileLeft":{...}}');
  for (const [key, x] of Object.entries(data)) {
    if (!PULL_KEYS.includes(key) || !isObject(x)) throw new Error(`unknown pull ${key}`);
    const e: Partial<Pull> = {};
    for (const [f, v] of Object.entries(x)) {
      if (!Object.hasOwn(LIMITS, f)) throw new Error(`${key}: unknown value ${f}`);
      const [lo, hi] = LIMITS[f as keyof Pull];
      if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw new Error(`${key}: ${f} must be ${lo} to ${hi}`);
      if (v !== NO_PULL[f as keyof Pull]) e[f as keyof Pull] = v;
    }
    if (Object.keys(e).length) out[key] = e;
  }
  return out;
}

export class PullStore {
  private heads: Record<string, Pulls> = {};

  constructor(private storage: Store | null = safeStorage()) {
    try {
      const saved: unknown = JSON.parse(this.storage?.getItem(PULLS_KEY) ?? 'null');
      if (!isObject(saved) || saved.v !== PULLS_VERSION || !isObject(saved.heads)) return;
      for (const [head, x] of Object.entries(saved.heads)) {
        try {
          this.heads[head] = parsePulls(x);
        } catch {
          // no longer valid: that head as it came
        }
      }
    } catch {
      // unreadable: every head as it came
    }
  }

  get(head: string): Pulls {
    return this.heads[head] ?? {};
  }

  /** Changes some values of one key (rounded and kept in range). */
  edit(head: string, key: string, change: Partial<Pull>) {
    const e: Partial<Pull> = { ...this.get(head)[key] };
    for (const [f, v] of Object.entries(change) as Array<[keyof Pull, number]>) {
      if (!Number.isFinite(v)) continue;
      const x = round(Math.min(LIMITS[f][1], Math.max(LIMITS[f][0], v)));
      if (x === NO_PULL[f]) delete e[f];
      else e[f] = x;
    }
    const { [key]: _, ...others } = this.get(head);
    this.replace(head, Object.keys(e).length ? { ...others, [key]: e } : others);
  }

  replace(head: string, pulls: Pulls) {
    const { [head]: _, ...others } = this.heads;
    this.heads = Object.keys(pulls).length ? { ...others, [head]: pulls } : others;
    try {
      if (Object.keys(this.heads).length) this.storage?.setItem(PULLS_KEY, JSON.stringify({ v: PULLS_VERSION, heads: this.heads }));
      else this.storage?.removeItem(PULLS_KEY);
    } catch {
      // private mode: not remembered
    }
  }

  /** What tools/blender/face_pulls.py bakes. */
  export(head: string): string {
    return JSON.stringify({ v: PULLS_VERSION, head, pulls: this.get(head) } satisfies PullsFile);
  }

  /** Replaces this head's changes with a pasted file's; throws (and changes nothing) if any of it is wrong. Returns the head it was made on. */
  import(head: string, text: string): string {
    const x: unknown = JSON.parse(text);
    if (!isObject(x) || x.v !== PULLS_VERSION || !isObject(x.pulls)) throw new Error(`expected {"v":${PULLS_VERSION},"head":"...","pulls":{...}}`);
    this.replace(head, parsePulls(x.pulls));
    return typeof x.head === 'string' ? x.head : head;
  }
}

function safeStorage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
