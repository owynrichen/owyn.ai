import * as THREE from 'three';
import type { HairLook } from './hairlook';
import { smooth } from './hairlook';
import { atlasCards, KIND, rng, strandMesh, type Card, type Strands } from './strands';

/*
 * Eyebrows and eyelashes as strands (owyn-9ah.81; docs/architecture/client.md § Hair), drawn by src/strands.ts in one
 * call on every tier. The GLB's brow and lash cards only say where they belong on this head: the brow cards are rooted
 * inside the brow contour the head was fitted with, the lash cards along the lid margins.
 *
 * Brows: roots by the density measured on Owyn's photos (tools/likeness/brows.py) in the brow's own frame, bound to the
 * head's triangles like the beard. Lashes: clumps of hairs, each clump on its own frame (along the lid, away from the
 * eyeball, up) that is recomputed from the morphed lid, so a lash turns down as the lid slides over the eye and always
 * points away from it.
 */

/** Brow hairs grown (both sides), the share drawn per tier (lashes: always all) and how much thicker fewer hairs get. */
const BROW_HAIRS = 1200;
const SHARE = { high: 1, mid: 0.75, low: 0.4 } as const;
const THICKER = 0.7;

const BROW_WIDTH = 0.000085; // m at the root
const LASH_WIDTH = 0.000088;
const LIFT = 0.0004; // m a brow hair's middle floats above the skin
const EDGE = 0.55; // cosine at the lid's front edge
/** m between clumps, hairs per clump, m at full length, elevation (rad) against the way out of the eye at root and tip */
const UPPER = { step: 0.0011, hairs: 3, length: 0.0058, from: -0.05, curl: 0.9 };
const LOWER = { step: 0.0019, hairs: 2, length: 0.0032, from: 0.1, curl: 0.6 };

/**
 * Owyn's brow (medians of 12 brows in 9 photos), at t = 0 (inner end) .. 1 (outer end) in steps of 0.1: how dense, the
 * lower and upper edge of the roots (-1 / 1 = the fitted contour), and the direction (degrees: 0 = outward, 90 = up).
 */
const BROW = {
  dense: [0.45, 0.62, 0.82, 0.95, 1, 0.98, 0.93, 1, 0.95, 0.8, 0.5],
  low: [-1, -1.05, -1.15, -1.2, -1.2, -1.15, -1.1, -1.05, -0.95, -0.95, -1.1],
  high: [0, -0.1, -0.05, 0.2, 0.45, 0.75, 0.75, 0.9, 0.8, 0.5, -0.2],
  dir: [72, 56, 36, 16, 1, -10, -20, -30, -38, -48, -56],
  mm: [5, 6, 6.8, 7.2, 7.5, 7, 7, 6.5, 6, 5.5, 5],
};
const along = (a: readonly number[], t: number) => {
  const x = Math.min(Math.max(t * 10, 0), 10), i = Math.min(Math.floor(x), 9);
  return a[i]! + (a[i + 1]! - a[i]!) * (x - i);
};

type V3 = THREE.Vector3;
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Head triangles near a point, for snapping to the skin (head-local units). */
class Patch {
  readonly tris: Array<{ ids: [number, number, number]; tri: THREE.Triangle; n: V3; c: V3; r: number }> = [];
  constructor(head: THREE.Mesh, near: V3, reach: number) {
    const g = head.geometry, pos = g.getAttribute('position'), idx = g.index!;
    for (let t = 0; t < idx.count; t += 3) {
      const ids: [number, number, number] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const [a, b, c] = ids.map((i) => vec().fromBufferAttribute(pos, i)) as [V3, V3, V3];
      const m = a.clone().add(b).add(c).divideScalar(3);
      if (m.distanceTo(near) > reach) continue;
      const tri = new THREE.Triangle(a, b, c);
      if (tri.getArea() < 1e-12) continue;
      this.tris.push({ ids, tri, n: tri.getNormal(vec()), c: m, r: Math.max(m.distanceTo(a), m.distanceTo(b), m.distanceTo(c)) });
    }
  }
  /**
   * The front edge of a lid: where the skin turns from facing out to facing the other lid (normal against the direction
   * from the eyeball = EDGE). These points stay on the edge while the lid closes; the cards' roots don't.
   */
  lidEdge(head: THREE.Mesh, eye: V3, unit: number, upper: boolean) {
    const nA = head.geometry.getAttribute('normal'), n = vec(), r = vec();
    const segs: Array<{ ids: number[]; a: { p: V3; w: number[] }; b: { p: V3; w: number[] } }> = [];
    for (const { ids, tri } of this.tris) {
      const c = [tri.a, tri.b, tri.c];
      let ny = 0;
      const f = c.map((p, k) => {
        n.fromBufferAttribute(nA, ids[k]!).normalize();
        ny += n.y;
        return n.dot(r.subVectors(p, eye).normalize()) - EDGE;
      });
      const d = c[0]!.distanceTo(eye) * unit;
      if (d < 0.0135 || d > 0.02 || ny > 0 === upper || c[0]!.z < eye.z) continue;
      const cut: Array<{ p: V3; w: number[] }> = [];
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
        if (f[i]! > 0 === f[j]! > 0) continue;
        const k = f[i]! / (f[i]! - f[j]!), w = [0, 0, 0];
        w[i] = 1 - k;
        w[j] = k;
        cut.push({ p: vec().lerpVectors(c[i]!, c[j]!, k), w });
      }
      if (cut.length === 2) segs.push({ ids, a: cut[0]!, b: cut[1]! });
    }
    /** the edge at x, the crossing closest to `near` */
    return (near: V3) => {
      let best: { ids: number[]; w: number[]; at: V3 } | null = null, bd = 0.004 / unit;
      for (const { ids, a, b } of segs) {
        const k = (near.x - a.p.x) / (b.p.x - a.p.x);
        if (!(k >= 0 && k <= 1)) continue;
        const at = vec().lerpVectors(a.p, b.p, k), d = at.distanceTo(near);
        if (d < bd) [bd, best] = [d, { ids, at, w: a.w.map((x, i) => x + k * (b.w[i]! - x)) }];
      }
      return best;
    };
  }
  /** the skin point closest to p */
  snap(p: V3) {
    let d = Infinity, best = this.tris[0]!;
    const q = vec(), at = vec();
    for (const t of this.tris) {
      if (t.c.distanceToSquared(p) > (d + t.r) ** 2) continue;
      const e = t.tri.closestPointToPoint(p, q).distanceTo(p);
      if (e < d) {
        d = e;
        best = t;
        at.copy(q);
      }
    }
    return { at, d, hit: best };
  }
  /** the front skin point at (x, y) */
  front(x: number, y: number) {
    let z = -Infinity, best: (typeof this.tris)[number] | null = null;
    for (const t of this.tris) {
      const { a, b, c } = t.tri;
      if (t.n.z < 0.1 || Math.hypot(t.c.x - x, t.c.y - y) > t.r) continue;
      const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      const u = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / det, v = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / det;
      if (!(u >= 0 && v >= 0 && u + v <= 1)) continue;
      const h = a.z + u * (b.z - a.z) + v * (c.z - a.z);
      if (h > z) [z, best] = [h, t];
    }
    return best && { at: vec(x, y, z), hit: best };
  }
}

/** The middle line and half height of one brow, from its cards' roots: (t, s) -> x, y. */
function browFrame(roots: V3[], side: number) {
  const N = 11;
  const xs = roots.map((r) => r.x * side).sort((a, b) => a - b);
  const x0 = xs[Math.floor(0.01 * xs.length)]!, x1 = xs[Math.floor(0.99 * xs.length)]!;
  const mid: V3[] = [], half: number[] = [];
  for (let k = 0; k < N; k++) {
    const x = x0 + ((x1 - x0) * k) / (N - 1);
    // the ends of the contour are steep: look a little inside them
    const c = Math.min(Math.max(x, x0 + 0.05 * (x1 - x0)), x1 - 0.05 * (x1 - x0));
    const ys = roots.filter((r) => Math.abs(r.x * side - c) < 0.07 * (x1 - x0)).map((r) => r.y).sort((a, b) => a - b);
    const lo = ys[Math.floor(0.03 * ys.length)], hi = ys[Math.floor(0.97 * ys.length)];
    if (lo === undefined || hi === undefined) return null;
    mid.push(vec(x * side, (lo + hi) / 2));
    half.push((hi - lo) / 2 / 1.1); // the cards fill the fitted contour grown by a tenth
  }
  const sm = (f: (k: number) => number) => (k: number) => (f(Math.max(k - 1, 0)) + 2 * f(k) + f(Math.min(k + 1, N - 1))) / 4;
  const y = sm((k) => mid[k]!.y), h = sm((k) => half[k]!);
  const pts = mid.map((m, k) => vec(m.x, y(k), h(k)));
  const len = [0];
  for (let k = 1; k < N; k++) len.push(len[k - 1]! + Math.hypot(pts[k]!.x - pts[k - 1]!.x, pts[k]!.y - pts[k - 1]!.y));
  return (t: number, s: number) => {
    const d = t * len[N - 1]!;
    let k = 0;
    while (k < N - 2 && len[k + 1]! < d) k++;
    const a = pts[k]!, b = pts[k + 1]!, f = (d - len[k]!) / (len[k + 1]! - len[k]!);
    const hh = a.z + (b.z - a.z) * Math.min(Math.max(f, 0), 1);
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    // across the brow, upward
    return { x: a.x + f * dx - ((dy * side) / l) * s * hh, y: a.y + f * dy + ((dx * side) / l) * s * hh, h: hh };
  };
}

type Hair = { tri: number[]; bary: number[]; p1: number[]; p2: number[]; look: number[]; kind: number; rank: number; rest: number };
/** One clump's frame: a skin point (3 head vertices, weights), its neighbours on the same lid and the eye it belongs to. */
type Node = { ids: number[]; w: number[]; prev: number; next: number; eye: V3 };

export interface FineStrands extends Strands {
  rank: Float32Array; // brow hairs: 0..1, thinned from the top
  rest: Float32Array; // brow hairs: root to tip at rest (head-local units), lashes 0
}

/** Grows brows and lashes of a head (rest pose) from its cards. Null for heads without them. */
export function growBrows(head: THREE.Mesh, facial: THREE.Mesh | undefined, eyes: V3[], seed = 81): FineStrands | null {
  const g = head.geometry, nA = g.getAttribute('normal');
  if (!g.index || !nA || eyes.length !== 2) return null;
  const unit = (Math.abs(head.scale.x) + Math.abs(head.scale.y) + Math.abs(head.scale.z)) / 3 || 1; // m per local unit
  const browCards = atlasCards(facial, head, (col) => col === 14), lashCards = atlasCards(facial, head, (col, v) => col === 15 && v >= 0.5);
  if (!browCards.length && !lashCards.length) return null;
  const R = rng(seed);
  const gauss = () => Math.min(Math.sqrt(-2 * Math.log(1 - R())), 2) * Math.cos(2 * Math.PI * R());
  const local = new Map<number, number>(), verts: number[] = [], faces: number[] = [];
  const vert = (i: number) => {
    if (!local.has(i)) {
      local.set(i, verts.length);
      verts.push(i);
    }
    return local.get(i)!;
  };
  const hairs: Hair[] = [], nodes: Node[] = [];
  const seen = new Set<object>();

  const eyeOf = (p: V3) => (eyes[0]!.distanceTo(p) < eyes[1]!.distanceTo(p) ? 0 : 1);
  eyes.forEach((eye, e) => {
    const patch = new Patch(head, eye, 0.045 / unit);
    if (!patch.tris.length) return;
    const side = Math.sign(eye.x) || 1;
    const roots = browCards.filter((c) => c.root.x * side > 0).map((c) => c.root);
    const at = roots.length > 30 ? browFrame(roots, side) : null;
    if (at) growBrow(patch, at, side);
    const own = lashCards.filter((c) => eyeOf(c.root) === e);
    for (const upper of [true, false]) growLid(patch, own.filter((c) => c.tip.y > c.root.y === upper), eye, side, upper);
  });

  function growBrow(patch: Patch, at: NonNullable<ReturnType<typeof browFrame>>, side: number) {
    const n = BROW_HAIRS / 2, nrm = vec(), dir = vec(), e1 = vec(), e2 = vec(), w = vec();
    const basis = new THREE.Matrix3();
    // clump centres: neighbouring hairs lean and gather together a little
    const cell = (t: number, s: number) => rng(Math.floor(t * 32) * 131 + Math.floor((s + 3) * 2.2) * 17 + (side > 0 ? 7 : 3));
    for (let k = 0, q = 0; k < n && q < 40 * n; q++) {
      // evenly spaced candidates, thinned by the density
      const t = -0.08 + 1.16 * ((0.7548776662 * (q + 1)) % 1), s = -1.8 + 3.6 * ((0.569840291 * (q + 1)) % 1);
      const lo = along(BROW.low, t), hi = along(BROW.high, t);
      const d = along(BROW.dense, t) * smooth(lo - 0.45, lo + 0.4, s) * (1 - smooth(hi - 0.45, hi + 0.5, s)) * smooth(-0.05, 0.1, t) * (1 - smooth(0.88, 1.01, t));
      if (R() > d) continue;
      const xy = at(t, s), hit = patch.front(xy.x, xy.y);
      if (!hit) continue;
      const { ids, tri } = hit.hit;
      tri.getBarycoord(hit.at, w);
      nrm.set(0, 0, 0);
      ids.forEach((i, j) => nrm.addScaledVector(vec().fromBufferAttribute(nA, i).normalize(), w.getComponent(j)));
      nrm.normalize();
      const c = cell(t, s), lean = (c() - 0.5) * 16, tone = c();
      // hairs of the lower edge rise, those of the upper edge lie down: they meet along the middle
      const stray = R() < 0.05 * d ? 20 : 8;
      const deg = along(BROW.dir, t) - 11 * s * smooth(0.05, 0.4, t) + lean + stray * gauss();
      const L = ((along(BROW.mm, t) / 1000) * (0.72 + 0.4 * R()) * (0.75 + 0.25 * d)) / unit;
      const step = (from: V3, a: number, l: number, lift: number) => {
        const r = (a * Math.PI) / 180;
        dir.set(side * Math.cos(r), Math.sin(r), 0);
        dir.addScaledVector(nrm, -dir.dot(nrm)).normalize();
        const p = patch.snap(vec().copy(from).addScaledVector(dir, l));
        return p.at.addScaledVector(p.hit.n, lift / unit);
      };
      const bend = -9 + 7 * gauss(); // tips curve down a little
      const m = step(hit.at, deg, 0.5 * L, LIFT * (0.7 + 0.8 * R()));
      const tip = step(m, deg + bend, 0.5 * L, LIFT * (0.3 + 1.1 * R()));
      e1.subVectors(tri.b, tri.a);
      e2.subVectors(tri.c, tri.a);
      basis.set(e1.x, e2.x, nrm.x, e1.y, e2.y, nrm.y, e1.z, e2.z, nrm.z);
      if (Math.abs(basis.determinant()) < 1e-14) continue;
      basis.invert();
      tip.sub(hit.at);
      const rest = tip.length();
      m.sub(hit.at).multiplyScalar(2).addScaledVector(tip, -0.5); // the control point that puts the curve's middle at m
      const ti = ids.map(vert);
      if (!seen.has(hit.hit)) {
        seen.add(hit.hit);
        faces.push(...ti);
      }
      hairs.push({
        tri: ti, bary: [w.y, w.z], p1: m.applyMatrix3(basis).toArray(), p2: tip.applyMatrix3(basis).toArray(), kind: KIND.brow, rank: (k + 0.5) / n, rest,
        look: [BROW_WIDTH * (0.75 + 0.5 * R()) * (0.7 + 0.3 * d), Math.exp(0.22 * gauss() + (tone - 0.5) * 0.3), KIND.brow, 0.35 * d],
      });
      k++;
    }
  }

  function growLid(patch: Patch, cards: Card[], eye: V3, side: number, upper: boolean) {
    if (cards.length < 4) return;
    const K = upper ? UPPER : LOWER;
    const line = cards.map((c) => c.root).sort((a, b) => (a.x - b.x) * side); // inner corner first
    const smoothed = line.map((_, i) => {
      const near = line.slice(Math.max(i - 2, 0), i + 3);
      return near.reduce((a, p) => a.add(p), vec()).divideScalar(near.length);
    });
    const len = [0];
    for (let i = 1; i < smoothed.length; i++) len.push(len[i - 1]! + smoothed[i]!.distanceTo(smoothed[i - 1]!));
    const total = len.at(-1)!, count = Math.max(Math.round((total * unit) / K.step), 3), first = nodes.length;
    const edge = patch.lidEdge(head, eye, unit, upper);
    const spots: Array<{ f: number; at: V3 }> = [];
    for (let k = 0; k < count; k++) {
      const d = ((k + 0.5) / count) * total;
      let i = 0;
      while (i < len.length - 2 && len[i + 1]! < d) i++;
      const s = edge(vec().lerpVectors(smoothed[i]!, smoothed[i + 1]!, (d - len[i]!) / (len[i + 1]! - len[i]! || 1)));
      if (!s) continue;
      nodes.push({ ids: s.ids.map(vert), w: s.w, prev: Math.max(nodes.length - 1, first), next: nodes.length + 1, eye });
      spots.push({ f: (k + 0.5) / count, at: s.at }); // 0 inner .. 1 outer corner
    }
    if (nodes.length - first < 3) return void (nodes.length = first);
    nodes.at(-1)!.next--;
    spots.forEach((s, k) => {
      const { f } = s;
      if ((upper && f < 0.07) || (!upper && R() < 0.1)) return;
      const az = Math.atan2((s.at.x - eye.x) * side, s.at.z - eye.z); // > 0 outward
      // longest over the outer third
      const profile = upper ? 0.62 + 0.45 * smooth(0.05, 0.72, f) - 0.28 * smooth(0.84, 1, f) : 0.75 + 0.35 * smooth(0.3, 0.75, f) - 0.2 * smooth(0.85, 1, f);
      const fan = -0.45 * az + 0.3 * smooth(0.45, 1, f) - 0.12 * smooth(0.35, 0, f) + 0.07 * gauss();
      const clumpLen = 0.92 + 0.16 * R(), curl = K.curl + 0.1 * gauss(), gather = upper ? 0.55 + 0.35 * R() : 0.3;
      const v = upper ? 1 : -1;
      const m = K.hairs + (R() < 0.35 ? 1 : 0) - (R() < 0.35 ? 1 : 0);
      for (let j = 0; j < m; j++) {
        const x = (((j + 0.5) / m - 0.5) * K.step * 1.15 + 0.00008 * gauss()) / unit; // along the lid
        const L = (K.length * profile * clumpLen * (R() < 0.18 ? 0.6 : 0.86 + 0.24 * R())) / unit;
        const dirAt = (a: number, side2: number) => vec(Math.sin(side2) * Math.cos(a) * side, Math.cos(side2) * Math.cos(a), v * Math.sin(a));
        const a0 = K.from + 0.07 * gauss(), own = 0.05 * gauss();
        const p1 = dirAt(a0, fan + own).multiplyScalar(0.5 * L), p2 = dirAt(curl + 0.08 * gauss(), fan * 1.25 + own).multiplyScalar(0.5 * L).add(p1);
        p2.x -= gather * x; // the tips of a clump meet
        // staggered roots, so they don't line up into one dark line
        hairs.push({
          tri: [0, 1, 2].map((q) => -1 - 3 * (first + k) - q), bary: [x, (0.00012 * gauss()) / unit], p1: p1.toArray(), p2: p2.toArray(), kind: KIND.lash, rank: 0, rest: 0,
          look: [LASH_WIDTH * (upper ? 1 : 0.7) * (0.8 + 0.35 * R()), Math.exp(0.15 * gauss()), KIND.lash, 0.3],
        });
      }
    });
  }
  if (!hairs.length) return null;

  // a frame's three texel pairs: the root, one unit along the lid from it, one unit away from the eyeball; normal = up
  const nv = verts.length;
  const p = nodes.map(() => vec()), T = vec(), out = vec(), up = vec();
  const frames = {
    count: 3 * nodes.length,
    fill(pos: Float32Array, data: Float32Array, start: number) {
      nodes.forEach((n, i) => {
        p[i]!.set(0, 0, 0);
        n.ids.forEach((v, j) => {
          p[i]!.x += n.w[j]! * pos[3 * v]!;
          p[i]!.y += n.w[j]! * pos[3 * v + 1]!;
          p[i]!.z += n.w[j]! * pos[3 * v + 2]!;
        });
      });
      nodes.forEach((n, i) => {
        out.subVectors(p[i]!, n.eye).normalize();
        T.subVectors(p[n.next]!, p[n.prev]!);
        if (T.x < 0) T.negate();
        T.addScaledVector(out, -T.dot(out)).normalize();
        up.crossVectors(out, T);
        const q = p[i]!, o = start + 24 * i;
        data.set([q.x, q.y, q.z, 1, up.x, up.y, up.z, 0, q.x + T.x, q.y + T.y, q.z + T.z, 1, up.x, up.y, up.z, 0, q.x + out.x, q.y + out.y, q.z + out.z, 1, up.x, up.y, up.z, 0], o);
      });
    },
  };
  const flat = (f: (h: Hair) => number[]) => new Float32Array(hairs.flatMap(f));
  return {
    count: hairs.length, tri: flat((h) => h.tri.map((i) => (i < 0 ? nv - 1 - i : i))), bary: flat((h) => h.bary), p1: flat((h) => h.p1), p2: flat((h) => h.p2), look: flat((h) => h.look),
    kind: Uint8Array.from(hairs, (h) => h.kind), rank: Float32Array.from(hairs, (h) => h.rank), rest: Float32Array.from(hairs, (h) => h.rest), verts: Uint32Array.from(verts), faces: Uint32Array.from(faces), frames,
  };
}

/** Per strand [length factor, width factor (0 = hidden), length at rest] into `mod`, drawing `share` of the brows and all lashes (undoing the thickening). */
export function browLook(set: FineStrands, l: HairLook, share: number, mod: Float32Array) {
  for (let i = 0; i < set.count; i++) {
    const brow = set.kind[i] === KIND.brow;
    mod[3 * i] = brow ? l.browLength : l.lashLength;
    mod[3 * i + 1] = !brow ? share ** THICKER : set.rank[i]! < share * l.browDensity ? Math.max(l.browDensity, 1) : 0;
    mod[3 * i + 2] = set.rest[i]!;
  }
}

/** Grows and draws the brows and lashes of `head`; null when its cards don't say where they are. */
export function makeBrows(head: THREE.Mesh, facial: THREE.Mesh | undefined, eyes: V3[], uniforms: Record<string, THREE.IUniform>) {
  const set = growBrows(head, facial, eyes);
  if (!set) return null;
  const draw = strandMesh(head, set, uniforms, 'brow-strands');
  draw.mesh.geometry.instanceCount = set.count;
  let share = 0;
  return {
    mesh: draw.mesh,
    setLook(l: HairLook) {
      if (!share) return;
      browLook(set, l, share, draw.mod.array as Float32Array);
      draw.mod.needsUpdate = true;
    },
    setTier(tier: keyof typeof SHARE | 'off') {
      share = tier === 'off' ? 0 : SHARE[tier];
      draw.mesh.visible = share > 0;
      if (!share) return;
      draw.shape(tier === 'high' ? 'high' : 'mid', share ** -THICKER);
      draw.mesh.geometry.instanceCount = set.count;
      draw.bakeAo();
    },
  };
}
