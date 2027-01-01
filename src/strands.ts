import { MASK } from './layers';
import { HAIR_CLIP, HAIR_CLIP_PARS } from './hairclip';
import * as THREE from 'three';
import { beardAt, beardFullness, FULLER, greyAt, greyHair, PLACE, placeVertices, smooth, type HairLook } from './hairlook';
import { atOnce, freeze, type Steps } from './morph';
import { WIND_GLSL } from './wind';
import { MORPHS_CHANGED } from './facepulls';

/*
 * Beard strands (owyn-9ah.62; docs/architecture/client.md § Hair, docs/art/hair-and-beard-spec.md § Path B2): the
 * beard, moustache, sideburns and the hairline fringe as real short hairs, grown at load from the maps the head GLB
 * already carries (`_beard`, `_beardflow`, `_beardgrey`, `_beardlen`, `_shellscalp`; the moustache from its cards), so
 * every head gets them without a rebuild and without GLB bytes.
 *
 * A strand is a quadratic curve rooted at a point (barycentrics) of a head triangle; its two control offsets are stored
 * in that triangle's own basis (edge 1, edge 2, normal), so it moves, turns and stretches with the skin in every face
 * key. Each frame the CPU morphs only the ~1-2k root vertices (sparse deltas, skipped while the face is still) into a
 * small float texture, and one instanced draw expands the strands to camera-facing ribbons in the vertex shader.
 * growStrands() and RootMorph are plain data in, data out (tests, tools/likeness/beard-clearance.ts).
 * Length, density and grey (src/hairlook.ts) are one small attribute per strand, rewritten when a slider moves; nothing
 * is regrown.
 */

/** Strands per tier. The low tier keeps the hairs already on screen (at least this many), in fewer segments: fur shells
 * read as noise there and 9,000 wider strands as a thinned beard (owyn-9ah.124). */
export const STRANDS_BY_TIER = { high: 42000, mid: 20000, low: 20000 } as const;
const SEGMENTS = { high: 5, mid: 3 } as const;

const LEN = 0.0085; // m, full beard, when the head has no `_beardlen`
const WIDTH = 0.00017; // m at the root (beard hair: 0.09-0.23 mm)
const FRINGE_WIDTH = 0.0001; // m: hairline hairs are finer
const BEARD_FEATHER = 0.009; // m past the beard's edge that still gets a few hairs
const FRINGE_BAND = 0.013; // m of scalp behind the hairline that gets fringe strands
const CLUMP = 0.0028; // m, tufts of a few hairs
const CONTACT_REACH = 0.008; // m the contact shadow reaches past the hair
const MOUSTACHE_BAND = 0.008; // m above the line over the lip whose hairs can be lengthened toward it
export const HIDDEN = -1; // `grow` of a strand that is never drawn
export const NOSE_HALF = 0.006; // m either side of the midline: under the tip and columella
export const NOSE_UNDER = -0.6; // normal y below which skin there is the nose's underside (or the crease right under it)
const CONTACT = 0.07; // share of the light it takes where hair is right beside the skin
const TEX_W = 128; // texels per row of the root texture (position, normal pairs)

export const KIND = { beard: 0, moustache: 1, fringe: 2, brow: 3, lash: 4 } as const; // brow, lash: src/brows.ts

/** What growing any kind of strand gives: enough to morph and draw it. */
export interface Strands {
  count: number;
  tri: Float32Array; // 3 per strand: indices into `verts` (past its end: the `frames`)
  bary: Float32Array; // 2: weights of the 2nd and 3rd corner
  p1: Float32Array; // 3: middle control offset in (edge1, edge2, normal) of the root triangle, local units
  p2: Float32Array; // 3: tip offset, same basis
  look: Float32Array; // 4: width (m), brightness, kind, depth (how deep the coat is here, 0..1)
  kind: Uint8Array;
  verts: Uint32Array; // head vertex index per root vertex
  faces: Uint32Array; // root triangles, indices into `verts`
  /** extra root vertices computed from the morphed ones: `fill` writes `count` (position, normal) texel pairs at `at` */
  frames?: { count: number; fill(pos: Float32Array, data: Float32Array, at: number): void };
}

export interface StrandSet extends Strands {
  place: Float32Array; // PLACE: where the root is (src/hairlook.ts)
  grow: Float32Array; // longest length factor allowed (moustache: down to the line above the lip)
  room: Float32Array; // moustache: m from the root down to the line above the lip (Infinity: none there)
  drop: Float32Array; // moustache: m the hair reaches down at length factor 1
  coat: Float32Array; // per head vertex: undercoat opacity (beard, moustache and bridged sideburns included)
  coatScalp: Float32Array; // per head vertex: 1 = scalp
  coatPlace: Float32Array; // PLACE per head vertex
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash3 = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

/** The vertex of `among` closest to vertex `i`, and how far (Infinity if there are none). */
function nearest(p: Float32Array, i: number, among: Uint32Array) {
  const x = p[3 * i]!, y = p[3 * i + 1]!, z = p[3 * i + 2]!;
  let d2 = Infinity, j = -1;
  for (let k = 0; k < among.length; k++) {
    const q = 3 * among[k]!;
    const dx = p[q]! - x, dy = p[q + 1]! - y, dz = p[q + 2]! - z;
    const e = dx * dx + dy * dy + dz * dz;
    if (e < d2) {
      d2 = e;
      j = among[k]!;
    }
  }
  return { d: Math.sqrt(d2), j };
}

export type Card = { root: THREE.Vector3; dir: THREE.Vector3; tip: THREE.Vector3 };

/** Cards of the `facial-hair` mesh, picked by atlas column and uv.y, as root, tip and direction in `head`'s local space. */
export function atlasCards(facial: THREE.Mesh | undefined, head: THREE.Mesh, pick: (col: number, v: number) => boolean): Card[] {
  const g = facial?.geometry;
  const uv = g?.getAttribute('uv'), idx = g?.index, pos = g?.getAttribute('position');
  if (!facial || !uv || !idx || !pos) return [];
  const parent = new Map<number, number>();
  const find = (i: number): number => {
    let r = i;
    while (parent.get(r)! !== r) r = parent.get(r)!;
    parent.set(i, r);
    return r;
  };
  for (let t = 0; t < idx.count; t += 3) {
    const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    if (!pick(Math.floor(uv.getX(v[0]!) * 16), uv.getY(v[0]!))) continue;
    for (const i of v) if (!parent.has(i)) parent.set(i, i);
    for (const i of v) parent.set(find(i), find(v[0]!));
  }
  const cards = new Map<number, number[]>();
  for (const i of parent.keys()) {
    const r = find(i);
    (cards.get(r) ?? cards.set(r, []).get(r)!).push(i);
  }
  facial.updateMatrixWorld();
  head.updateMatrixWorld();
  const m = head.matrixWorld.clone().invert().multiply(facial.matrixWorld);
  const at = (is: number[]) => {
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    for (const i of is) p.add(q.fromBufferAttribute(pos, i));
    return p.divideScalar(is.length).applyMatrix4(m);
  };
  // tiles are inset by a texel or so, so the ends are the card's own extremes along the tile
  const along = (i: number) => 1 - (((4 * uv.getY(i)) % 1) + 1) % 1;
  const out: Card[] = [];
  for (const is of cards.values()) {
    const as = is.map(along);
    const lo = Math.min(...as), hi = Math.max(...as);
    if (hi - lo < 0.2) continue;
    const root = at(is.filter((_, k) => as[k]! < lo + 0.02)), tip = at(is.filter((_, k) => as[k]! > hi - 0.02));
    const dir = tip.clone().sub(root);
    if (dir.lengthSq() > 0) out.push({ root, tip, dir: dir.normalize() });
  }
  return out;
}

/** The midpoint between the eyeballs in `head`'s local space; heads without eye nodes: a guess from the bounds. */
export function eyeMid(head: THREE.Mesh, root: THREE.Object3D | null = head.parent): number[] {
  const at = ['eye-L', 'eye-R'].map((n) => root?.getObjectByName(n)?.getWorldPosition(new THREE.Vector3()));
  if (at[0] && at[1]) {
    head.updateWorldMatrix(true, false);
    return head.worldToLocal(at[0].add(at[1]).multiplyScalar(0.5)).toArray();
  }
  const box = new THREE.Box3().setFromBufferAttribute(head.geometry.getAttribute('position') as THREE.BufferAttribute);
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  return [c.x, c.y + 0.1 * s.y, box.max.z];
}

/** Grows the strands of a head from its maps (rest pose). Null for heads without `_beard` / `_beardflow`. Any change of the head's
 * shape draws every hair anew, so a head may name the draw it was reviewed with (`strandSeed` in the head mesh's glTF extras). */
export function growStrands(head: THREE.Mesh, facial?: THREE.Mesh, max: number = STRANDS_BY_TIER.high, seed = Number(head.userData.strandSeed ?? 62), eye = eyeMid(head)): StrandSet | null {
  const g = head.geometry;
  const dA = g.getAttribute('_beard'), fA = g.getAttribute('_beardflow'), idx = g.index;
  const pA = g.getAttribute('position'), nA = g.getAttribute('normal');
  if (!dA || !fA || !idx || !nA) return null;
  const sA = g.getAttribute('_shellscalp'), lA = g.getAttribute('_beardlen');
  const unit = (Math.abs(head.scale.x) + Math.abs(head.scale.y) + Math.abs(head.scale.z)) / 3 || 1; // m per local unit
  const nv = pA.count;
  const R = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());

  const P = Array.from({ length: nv }, (_, i) => new THREE.Vector3().fromBufferAttribute(pA, i));
  const N = Array.from({ length: nv }, (_, i) => new THREE.Vector3().fromBufferAttribute(nA, i).normalize());
  const F = Array.from({ length: nv }, (_, i) => new THREE.Vector3().fromBufferAttribute(fA, i));
  const beard = new Float32Array(nv), scalp = new Float32Array(nv), len = new Float32Array(nv);
  const mid = new THREE.Box3().setFromPoints(P).getCenter(new THREE.Vector3());
  for (let i = 0; i < nv; i++) {
    const d = Math.min(Math.max(dA.getX(i), 0), 1);
    if (sA && sA.getX(i) > 0.5) {
      // the maps also mark a few vertices of the mouth's inside as scalp
      if (Math.abs(P[i]!.x) * unit > 0.035 || P[i]!.y > mid.y || P[i]!.z < mid.z) scalp[i] = d;
    }
    else beard[i] = d;
    len[i] = lA && beard[i]! > 0 ? lA.getX(i) : LEN * (0.35 + 0.65 * smooth(0.1, 0.85, d));
  }
  // nor the mouth's inside, which the maps also cover: behind the face's front at the same height, not facing down
  for (let i = 0; i < nv; i++) {
    const p = P[i]!;
    if (beard[i]! <= 0 || Math.abs(p.x) * unit > 0.032 || N[i]!.y < -0.4) continue;
    const behind = N[i]!.z < 0.3 ? 0.002 : 0.006; // the back of the lip lies close behind its front
    if (P.some((q) => (q.z - p.z) * unit > behind && Math.hypot(q.x - p.x, q.y - p.y) * unit < 0.005)) beard[i] = 0;
  }
  bridgeSideburns(P, F, beard, scalp, len, unit);
  // the painted flow runs sideways over the cheeks and parts on the chin's midline: comb it down (under the jaw: back
  // toward the neck), fully at the chin and half on the cheeks
  const down = new THREE.Vector3();
  for (let i = 0; i < nv; i++) {
    if (beard[i]! <= 0) continue;
    down.set(0, -1, -0.35).normalize();
    down.addScaledVector(N[i]!, -down.dot(N[i]!)).normalize();
    F[i]!.normalize().lerp(down, 0.55 + 0.4 * (1 - smooth(0.012, 0.04, Math.abs(P[i]!.x) * unit)));
  }

  // distance from a scalp vertex to the nearest hairless one: the fringe band follows the hairline
  const xyz = new Float32Array(P.flatMap((p) => [p.x * unit, p.y * unit, p.z * unit])); // m
  const pick = (f: (i: number) => boolean) => Uint32Array.from(P.keys()).filter(f);
  const fringe = new Float32Array(nv);
  const bare = pick((i) => beard[i]! <= 0.02 && scalp[i]! <= 0.05);
  for (const i of pick((j) => scalp[j]! > 0)) {
    fringe[i] = 0.7 * Math.min(scalp[i]! * 8, 1) * (1 - smooth(0.4 * FRINGE_BAND, FRINGE_BAND, nearest(xyz, i, bare).d));
  }
  // and a few fine hairs just in front of it (forehead and temples), so the scalp cards don't end in a hard row
  const zc = P.reduce((m, p) => m + p.z, 0) / nv;
  const full = pick((i) => scalp[i]! >= 0.3 && P[i]!.z > zc - 0.02 / unit);
  for (const i of bare) {
    if (P[i]!.z < zc) continue;
    const { d, j } = nearest(xyz, i, full);
    if (d >= 0.014) continue;
    fringe[i] = 0.6 * (1 - d / 0.014);
    F[i]!.copy(F[j]!);
  }
  const painted = beard.slice();
  // sparse short hairs past the beard's painted edge on the cheeks and neck: a real beard thins out over several mm
  const thick = pick((i) => beard[i]! >= 0.25);
  for (const i of bare) {
    if (Math.abs(P[i]!.x) * unit < 0.036 || scalp[i]! > 0 || fringe[i]! > 0) continue; // clear of the lips and the mouth
    const { d, j } = nearest(xyz, i, thick);
    if (d >= BEARD_FEATHER) continue;
    beard[i] = 0.22 * (1 - d / BEARD_FEATHER);
    len[i] = 0.45 * len[j]!;
    F[i]!.copy(F[j]!);
  }
  const place = placeVertices(P.flatMap((p) => p.toArray()), N.flatMap((p) => p.toArray()), unit, eye, painted, scalp);
  // no hair on or over the ears: none within reach of the parts of the head that stick out furthest sideways
  const xMax = P.reduce((m, p) => Math.max(m, Math.abs(p.x)), 0);
  const ears = pick((i) => Math.abs(P[i]!.x) > xMax - 0.01 / unit && scalp[i]! <= 0 && beard[i]! <= 0);
  for (const i of pick((j) => fringe[j]! > 0)) fringe[i] = fringe[i]! * smooth(0.014, 0.022, nearest(xyz, i, ears).d);

  // moustache: a density, a direction and a floor for the tips from its cards, which were cleared against the lips in
  // every key when the head was built
  const cards = atlasCards(facial, head, (col) => col === 12);
  const mr = 0.003 / unit;
  const cardsNear = (p: THREE.Vector3) => {
    let w = 0, floor = Infinity, top = -Infinity;
    const dir = new THREE.Vector3();
    for (const c of cards) {
      const k = Math.exp(-p.distanceToSquared(c.root) / (mr * mr));
      if (Math.abs(Math.abs(c.root.x - eye[0]!) - Math.abs(p.x - eye[0]!)) * unit < 0.003) top = Math.max(top, c.root.y);
      if (Math.abs(c.tip.x - p.x) * unit < 0.0055) floor = Math.min(floor, c.tip.y);
      if (k < 0.01) continue;
      w += k;
      dir.addScaledVector(c.dir, k);
    }
    return { w, dir: dir.normalize(), floor, top };
  };
  const moust = new Float32Array(nv);
  let ref = 1; // the cards' typical density
  if (cards.length) {
    const box = new THREE.Box3().setFromPoints(cards.map((c) => c.root)).expandByScalar(mr);
    const ws = P.map((p, i) => (box.containsPoint(p) && N[i]!.z > 0.1 ? cardsNear(p).w : 0));
    const ranked = [...ws].filter((w) => w > 0.2).sort((a, b) => a - b);
    ref = ranked[Math.floor(ranked.length / 2)] ?? 1;
    for (let i = 0; i < nv; i++) moust[i] = smooth(0.08, 0.75, ws[i]! / ref);
    // before a10 / b3 jawOpen also drags part of the upper lip down: no hair on skin that falls into the open mouth
    const jaw = g.morphAttributes.position?.[head.morphTargetDictionary?.jawOpen ?? -1];
    if (jaw) {
      const drops = [...moust.keys()].filter((i) => moust[i]! > 0.3).map((i) => jaw.getY(i)).sort((x, y) => x - y);
      const typical = drops[Math.floor(drops.length / 2)] ?? 0;
      for (let i = 0; i < nv; i++) if ((typical - jaw.getY(i)) * unit > 0.0018) moust[i] = 0;
    }
  }

  // expected strands per triangle and kind, scaled to `max`
  type Job = { t: number; kind: number; w: number };
  const jobs: Job[] = [];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
  let total = 0;
  const DENS = [1, 2.3, 1.2]; // relative hairs per area: the upper lip is the densest part of a beard
  for (let t = 0; t < idx.count; t += 3) {
    const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    const area = cr.crossVectors(e1.subVectors(P[b]!, P[a]!), e2.subVectors(P[c]!, P[a]!)).length() / 2;
    [beard, moust, fringe].forEach((d, kind) => {
      const m = (d[a]! + d[b]! + d[c]!) / 3;
      if (m <= 0.01 || area <= 0) return;
      const w = area * m * DENS[kind]!;
      jobs.push({ t, kind, w });
      total += w;
    });
  }
  if (!jobs.length) return null;

  const local = new Map<number, number>();
  const verts: number[] = [], faces: number[] = [];
  const vert = (i: number) => {
    let k = local.get(i);
    if (k === undefined) {
      local.set(i, (k = verts.length));
      verts.push(i);
    }
    return k;
  };
  const strands: Array<{ tri: number[]; bary: number[]; p1: THREE.Vector3; p2: THREE.Vector3; look: number[]; kind: number; place: number[]; grow: number; room: number; drop: number }> = [];
  const root = new THREE.Vector3(), n = new THREE.Vector3(), f = new THREE.Vector3(), side = new THREE.Vector3();
  const o1 = new THREE.Vector3(), o2 = new THREE.Vector3(), q = new THREE.Vector3();
  const basis = new THREE.Matrix3();
  const seen = new Set<number>();
  let carry = 0, seq = 0;
  for (const { t, kind, w } of jobs) {
    const ids = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)] as const;
    const D = kind === KIND.beard ? beard : kind === KIND.moustache ? moust : fringe;
    const [da, db, dc] = [D[ids[0]]!, D[ids[1]]!, D[ids[2]]!];
    const dMax = Math.max(da, db, dc);
    carry += (w / total) * max;
    const count = Math.floor(carry);
    carry -= count;
    if (!count) continue;
    const tri = ids.map(vert);
    if (!seen.has(t)) {
      seen.add(t);
      faces.push(...tri);
    }
    e1.subVectors(P[ids[1]]!, P[ids[0]]!);
    e2.subVectors(P[ids[2]]!, P[ids[0]]!);
    for (let s = 0; s < count; s++) {
      // R2 low-discrepancy points (even spacing, no clots or holes), thinned by the density inside the triangle
      let u = 0, v = 0;
      for (let k = 0; k < 8; k++) {
        seq++;
        u = (0.7548776662 * seq) % 1;
        v = (0.5698402910 * seq) % 1;
        if (u + v > 1) [u, v] = [1 - u, 1 - v];
        if (R() <= (((1 - u - v) * da + u * db + v * dc) / dMax) ** 1.3) break;
      }
      const mix = (A: Float32Array) => (1 - u - v) * A[ids[0]]! + u * A[ids[1]]! + v * A[ids[2]]!;
      root.copy(P[ids[0]]!).addScaledVector(e1, u).addScaledVector(e2, v);
      n.copy(N[ids[0]]!).multiplyScalar(1 - u - v).addScaledVector(N[ids[1]]!, u).addScaledVector(N[ids[2]]!, v).normalize();
      f.copy(F[ids[0]]!).multiplyScalar(1 - u - v).addScaledVector(F[ids[1]]!, u).addScaledVector(F[ids[2]]!, v);
      const dens = mix(D);
      let L: number, lift1: number, lift2: number, width: number, floor = -Infinity, top = Infinity;
      if (kind === KIND.moustache) {
        const near = cardsNear(root);
        if (near.w < 0.25 * ref) continue; // a triangle can reach up under the nose
        f.copy(near.dir);
        floor = near.floor;
        top = near.top;
        L = 0.0085 * (0.7 + 0.35 * R());
        // the lower hairs lie down along the skin, so lengthening them reaches the lip instead of standing out
        const low = root.y - floor < MOUSTACHE_BAND / unit;
        [lift1, lift2, width] = [low ? 0.25 : 0.75, low ? -0.2 : 0.15, WIDTH];
      } else if (kind === KIND.beard) {
        L = mix(len) * (0.7 + 0.4 * R()) * (R() < 0.06 ? 1.2 : 1);
        [lift1, lift2, width] = [0.95, 0.3, WIDTH * (0.7 + 0.3 * smooth(0.1, 0.6, dens))];
      } else {
        L = 0.008 * (0.45 + 0.55 * R()) * (0.55 + 0.45 * smooth(0, 0.6, mix(scalp)));
        [lift1, lift2, width] = [0.55, 0.2, FRINGE_WIDTH];
      }
      f.addScaledVector(n, -f.dot(n));
      if (f.lengthSq() < 1e-8) f.set(0, -1, 0).addScaledVector(n, n.y);
      f.normalize();
      side.crossVectors(n, f);
      // tufts: strands of a ~3 mm cell share a lean and gather a little toward its centre at the tip
      const cs = CLUMP / unit;
      const cell = [root.x, root.y, root.z].map((x, k) => Math.floor(x / cs + 0.35 * Math.sin((k + 1) * 1.7 + (root.y + root.x) / cs)));
      const h = (k: number) => hash3(cell[0]! + 17 * k, cell[1]!, cell[2]!);
      const wild = kind === KIND.fringe ? 0.6 : 1;
      const lean = wild * ((h(1) - 0.5) * 0.6 + 0.17 * gauss());
      const bend = wild * ((h(2) - 0.5) * 0.45 + 0.24 * gauss());
      lift1 = Math.max(0.1, lift1 + 0.16 * gauss() + (h(3) - 0.5) * 0.3);
      lift2 = Math.max(-0.05, lift2 + 0.16 * gauss());
      const seg = (o: THREE.Vector3, az: number, lift: number, l: number) =>
        o.set(0, 0, 0).addScaledVector(f, Math.cos(az) * Math.cos(lift) * l).addScaledVector(side, Math.sin(az) * Math.cos(lift) * l).addScaledVector(n, Math.sin(lift) * l);
      const shape = (l: number) => {
        seg(o1, lean, lift1, (0.5 * l) / unit);
        seg(o2, lean + bend, lift2, (0.5 * l) / unit).add(o1);
        q.set(cell[0]! + 0.5, cell[1]! + 0.5, cell[2]! + 0.5).multiplyScalar(cs).sub(root);
        q.addScaledVector(n, -q.dot(n));
        o2.addScaledVector(q, kind === KIND.fringe ? 0.08 : 0.3);
      };
      shape(L);
      let grow = Infinity, rm = Infinity, drp = 0;
      // the moustache is trimmed at the line its cards kept above the lip
      if (kind === KIND.moustache) {
        const room = root.y - floor, drop = -o2.y;
        if (drop > room) {
          L *= Math.max(room, 0) / drop;
          if (L < 0.002) continue;
          shape(L);
        }
        grow = Math.min(-o2.y > 1e-6 ? Math.max(room, 0) / -o2.y : Infinity, 1.15);
        rm = room * unit;
        drp = Math.max(-o2.y, 0) * unit;
      }
      // the cards' density reaches a few mm past their roots, up onto the underside of the nose, where "down" along the
      // skin points forward: those hairs stick out under the tip (owyn-9ah.122). They are grown but never drawn, so every
      // other hair stays as reviewed
      if (kind === KIND.moustache && Math.abs(root.x - eye[0]!) * unit < NOSE_HALF && (n.y < NOSE_UNDER || Math.max(root.y, root.y + o2.y) > top)) grow = HIDDEN;
      basis.set(e1.x, e2.x, n.x, e1.y, e2.y, n.y, e1.z, e2.z, n.z);
      if (Math.abs(basis.determinant()) < 1e-14) continue;
      basis.invert();
      const tone = Math.exp(0.4 * gauss() + (h(4) - 0.5) * 0.65);
      R(); // unused; keeps the reviewed beard hair for hair
      strands.push({
        tri, bary: [u, v], p1: o1.clone().applyMatrix3(basis), p2: o2.clone().applyMatrix3(basis), kind,
        look: [width * (0.8 + 0.4 * R()), Math.min(Math.max(tone, 0.45), 2.2), kind, smooth(0.15, 0.8, dens)],
        place: [0, 1, 2, 3, 4].map((k) => (1 - u - v) * place[PLACE * ids[0] + k]! + u * place[PLACE * ids[1] + k]! + v * place[PLACE * ids[2] + k]!), grow, room: rm, drop: drp,
      });
    }
  }
  // shuffled, so the first n of them are an even subset (the tiers draw fewer)
  for (let i = strands.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1));
    [strands[i], strands[j]] = [strands[j]!, strands[i]!];
  }
  const coat = new Float32Array(nv), coatScalp = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    coat[i] = Math.max(beard[i]!, scalp[i]!, 0.8 * moust[i]!);
    coatScalp[i] = scalp[i]! > beard[i]! ? 1 : 0;
  }
  return {
    count: strands.length,
    tri: new Float32Array(strands.flatMap((s) => s.tri)),
    bary: new Float32Array(strands.flatMap((s) => s.bary)),
    p1: new Float32Array(strands.flatMap((s) => s.p1.toArray())),
    p2: new Float32Array(strands.flatMap((s) => s.p2.toArray())),
    look: new Float32Array(strands.flatMap((s) => s.look)),
    place: new Float32Array(strands.flatMap((s) => s.place)),
    grow: Float32Array.from(strands, (s) => s.grow),
    room: Float32Array.from(strands, (s) => s.room),
    drop: Float32Array.from(strands, (s) => s.drop),
    kind: Uint8Array.from(strands, (s) => s.kind),
    verts: Uint32Array.from(verts),
    faces: Uint32Array.from(faces),
    coat,
    coatScalp,
    coatPlace: place,
  };
}

/**
 * Per strand [length factor, width factor (0 = not drawn), grey 0..1] for the first `n` strands, into `mod`. Strands are
 * in random order, so a strand's index is its rank for the density. Returns how many must be drawn to include them all.
 */
export function applyLook(set: StrandSet, look: HairLook, n: number, mod: Float32Array): number {
  return atOnce(lookSteps(set, look, n, mod));
}

function* lookSteps(set: StrandSet, look: HairLook, n: number, mod: Float32Array): Steps<number> {
  let last = 0;
  const thicker = 1 + FULLER.width * beardFullness(look);
  for (let i = 0; i < n; i++) {
    if (i % 512 === 511) yield;
    const [u, v, neck, edge] = [set.place[PLACE * i]!, set.place[PLACE * i + 1]!, set.place[PLACE * i + 2]!, set.place[PLACE * i + 3]!];
    const kind = set.kind[i]!;
    const back = set.place[PLACE * i + 4]!;
    // past the cards' range the long strands (src/longhair.ts) take over; the fine hairline stays short
    const at = kind === KIND.fringe ? { density: 1, length: Math.min(look.hairLength * look.hairTop, 1.5) } : beardAt(look, u, v, neck, edge, kind === KIND.moustache, back);
    let length = Math.min(at.length, set.grow[i]!), density = at.density;
    // the moustache's lower hairs can hang further down, onto the lip line: longer, and more of them
    const reach = look.moustacheReach / 1000;
    if (kind === KIND.moustache && reach > 0 && set.room[i]! < MOUSTACHE_BAND && set.drop[i]! > 0.001) {
      length = Math.max(length, Math.min((Math.max(set.room[i]!, 0) + reach) / set.drop[i]!, 1.5));
      density *= 1 + 0.1 * look.moustacheReach;
    }
    const show = set.grow[i] !== HIDDEN && (i + 0.5) / n < density;
    if (show) last = i + 1;
    mod[3 * i] = length;
    mod[3 * i + 1] = show ? Math.max(density, 1) * (kind === KIND.fringe ? 1 : thicker) : 0;
    mod[3 * i + 2] = greyHair(look, greyAt(look, u, v), (0.6180339887 * i) % 1);
  }
  return last;
}

/**
 * Heads before b1 have a bare band between the temple hair and the beard in front of each ear. Joins them: beard
 * density along the line from the lowest temple hair to the nearest full beard, on heads where that gap exists.
 */
function bridgeSideburns(P: THREE.Vector3[], F: THREE.Vector3[], beard: Float32Array, scalp: Float32Array, len: Float32Array, unit: number) {
  const box = new THREE.Box3().setFromPoints(P);
  const zMid = (box.min.z + box.max.z) / 2;
  const w = new THREE.Vector3(), ab = new THREE.Vector3();
  for (const sx of [-1, 1]) {
    let top = -1, foot = -1;
    // temple hair ends in front of the ear: the lowest scalp vertex on the front half of the side
    P.forEach((p, i) => {
      if (p.x * sx * unit > 0.045 && p.z > zMid && scalp[i]! > 0.3 && (top < 0 || p.y < P[top]!.y)) top = i;
    });
    if (top < 0) continue;
    const a = P[top]!;
    P.forEach((p, i) => {
      if (p.x * sx > 0 && beard[i]! > 0.5 && p.y < a.y && (foot < 0 || p.distanceToSquared(a) < P[foot]!.distanceToSquared(a))) foot = i;
    });
    if (foot < 0) continue;
    const b = P[foot]!, gap = a.distanceTo(b) * unit;
    if (gap < 0.007 || gap > 0.05) continue;
    ab.subVectors(b, a);
    P.forEach((p, i) => {
      if (scalp[i]! > 0.3 || p.x * sx <= 0) return;
      const t = Math.min(Math.max(w.subVectors(p, a).dot(ab) / ab.lengthSq(), 0), 1);
      const d = w.copy(a).addScaledVector(ab, t).distanceTo(p) * unit;
      const k = 0.85 * (1 - smooth(0.004, 0.01, d));
      if (k <= beard[i]!) return;
      beard[i] = k;
      scalp[i] = 0;
      len[i] = 0.0055;
      F[i]!.copy(ab).normalize();
    });
  }
}

/** Morphs the root vertices on the CPU: positions and normals as RGBA float texels (position, normal per vertex). */
export class RootMorph {
  readonly data: Float32Array;
  readonly rows: number;
  private rest: Float32Array;
  private nrm: Float32Array;
  private faceRest: Float32Array;
  private deltas!: Array<{ v: Uint16Array; d: Float32Array } | null>;
  private last: Float32Array;
  private pos: Float32Array;

  constructor(head: THREE.Mesh, private set: Strands) {
    const g = head.geometry, n = set.verts.length;
    this.rows = Math.ceil(((n + (set.frames?.count ?? 0)) * 2) / TEX_W);
    this.data = new Float32Array(TEX_W * this.rows * 4);
    this.rest = new Float32Array(n * 3);
    this.nrm = new Float32Array(n * 3);
    const p = g.getAttribute('position'), nr = g.getAttribute('normal'), v = new THREE.Vector3();
    set.verts.forEach((i, k) => {
      v.fromBufferAttribute(p, i).toArray(this.rest, 3 * k);
      v.fromBufferAttribute(nr, i).normalize().toArray(this.nrm, 3 * k);
    });
    this.readDeltas(g);
    this.pos = new Float32Array(this.rest);
    this.faceRest = this.faceNormals(this.rest);
    this.last = new Float32Array(this.deltas.length).fill(NaN);
    this.update(new Array(this.deltas.length).fill(0));
  }

  /** Takes the root vertices' share of the head's morph targets (again after src/facepulls.ts changed them). */
  readDeltas(g: THREE.BufferGeometry) {
    const { set } = this;
    this.deltas = (g.morphAttributes.position ?? []).map((a) => {
      const vs: number[] = [], ds: number[] = [];
      set.verts.forEach((i, k) => {
        const [x, y, z] = [a.getX(i), a.getY(i), a.getZ(i)];
        if (!g.morphTargetsRelative) return;
        if (Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-6) return;
        vs.push(k);
        ds.push(x, y, z);
      });
      return vs.length ? { v: Uint16Array.from(vs), d: Float32Array.from(ds) } : null;
    });
    this.last?.fill(NaN);
  }

  private faceNormals(p: Float32Array) {
    const out = new Float32Array(p.length), f = this.set.faces;
    for (let t = 0; t < f.length; t += 3) {
      const a = 3 * f[t]!, b = 3 * f[t + 1]!, c = 3 * f[t + 2]!;
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
      const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      for (const k of [a, b, c]) {
        out[k] = out[k]! + x;
        out[k + 1] = out[k + 1]! + y;
        out[k + 2] = out[k + 2]! + z;
      }
    }
    for (let k = 0; k < out.length; k += 3) {
      const l = Math.hypot(out[k]!, out[k + 1]!, out[k + 2]!) || 1;
      out[k] = out[k]! / l; out[k + 1] = out[k + 1]! / l; out[k + 2] = out[k + 2]! / l;
    }
    return out;
  }

  /** Applies the morph influences; false (and no work) when none of the root-moving ones changed. */
  update(influences: ArrayLike<number>): boolean {
    let dirty = false;
    for (let m = 0; m < this.deltas.length; m++) {
      const w = influences[m] ?? 0;
      if (this.deltas[m] && this.last[m] !== w) dirty = true;
      this.last[m] = w;
    }
    if (!dirty && !Number.isNaN(this.data[3]!) && this.data[3] === 1) return false;
    const pos = this.pos;
    pos.set(this.rest);
    this.deltas.forEach((dl, m) => {
      const w = this.last[m]!;
      if (!dl || !w) return;
      const { v, d } = dl;
      for (let i = 0; i < v.length; i++) {
        const k = 3 * v[i]!;
        pos[k] = pos[k]! + w * d[3 * i]!;
        pos[k + 1] = pos[k + 1]! + w * d[3 * i + 1]!;
        pos[k + 2] = pos[k + 2]! + w * d[3 * i + 2]!;
      }
    });
    // the head's own smooth normals, turned by how much the surface around each vertex turned
    const fn = this.faceNormals(pos), { data, nrm, faceRest } = this;
    for (let i = 0, k = 0; k < pos.length; i += 8, k += 3) {
      const x = nrm[k]! + fn[k]! - faceRest[k]!, y = nrm[k + 1]! + fn[k + 1]! - faceRest[k + 1]!, z = nrm[k + 2]! + fn[k + 2]! - faceRest[k + 2]!;
      const l = Math.hypot(x, y, z) || 1;
      data[i] = pos[k]!; data[i + 1] = pos[k + 1]!; data[i + 2] = pos[k + 2]!; data[i + 3] = 1;
      data[i + 4] = x / l; data[i + 5] = y / l; data[i + 6] = z / l; data[i + 7] = 0;
    }
    this.set.frames?.fill(pos, data, (8 * pos.length) / 3);
    return true;
  }

  /** The point at `s` (0 root .. 1 tip) of strand `i` (length factor `len`) in the current pose, head-local (the vertex shader's maths). */
  point(i: number, s: number, out = new THREE.Vector3(), len = 1): THREE.Vector3 {
    const { tri, bary, p1, p2 } = this.set, D = this.data;
    const [a, b, c] = [8 * tri[3 * i]!, 8 * tri[3 * i + 1]!, 8 * tri[3 * i + 2]!];
    const u = bary[2 * i]!, v = bary[2 * i + 1]!;
    const n = [0, 1, 2].map((k) => D[a + 4 + k]! * (1 - u - v) + D[b + 4 + k]! * u + D[c + 4 + k]! * v);
    const nl = Math.hypot(...n) || 1;
    const c1 = len * 2 * s * (1 - s), c2 = len * s * s;
    const [x, y, z] = [0, 1, 2].map((k) => c1 * p1[3 * i + k]! + c2 * p2[3 * i + k]!);
    const co = [0, 1, 2].map((k) => {
      const e1 = D[b + k]! - D[a + k]!, e2 = D[c + k]! - D[a + k]!;
      return D[a + k]! + (u + x!) * e1 + (v + y!) * e2 + (z! * n[k]!) / nl;
    });
    return out.set(co[0]!, co[1]!, co[2]!);
  }
}

/** A ribbon along s: x = side (-1, 1), y = s; the last segment ends in one tip vertex. */
function ribbon(segments: number) {
  const v: number[] = [], ix: number[] = [];
  for (let i = 0; i < segments; i++) v.push(-1, i / segments, 0, 1, i / segments, 0);
  v.push(0, 1, 0);
  for (let i = 0; i < segments - 1; i++) ix.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  ix.push(2 * segments - 2, 2 * segments - 1, 2 * segments);
  return { position: new THREE.Float32BufferAttribute(v, 3), index: ix };
}

const MELANIN_GLSL = 'vec3 strandMelanin(vec2 m) { return exp(-5.888 * sqrt(m.x * vec3(0.419, 0.697, 1.37) + m.y * vec3(0.187, 0.4, 1.05))); }';

/** The instanced draw of a set of strands as a hidden child of `head`; `mod` holds length, width (0 = hidden) and grey per strand. */
export function strandMesh(head: THREE.Mesh, set: Strands, uniforms: Record<string, THREE.IUniform>, name: string) {
  const morph = new RootMorph(head, set);
  head.geometry.addEventListener(MORPHS_CHANGED as 'dispose', () => morph.readDeltas(head.geometry));
  const tex = new THREE.DataTexture(morph.data as Float32Array<ArrayBuffer>, TEX_W, morph.rows, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;

  const local = {
    strandTex: { value: tex },
    strandViewH: { value: 800 },
    strandWide: { value: 1 }, // width factor: fewer strands are drawn thicker
    // 1 = `sMod`; below, on the way there from `sFrom` (setLook with `morph`)
    strandMorph: { value: 1 },
    strandPuff: { value: 1 },
  };
  const geo = (segments: number) => {
    const g = new THREE.InstancedBufferGeometry();
    const r = ribbon(segments);
    g.setAttribute('position', r.position);
    g.setAttribute('normal', r.position); // unused, but three shades geometry without normals flat
    g.setIndex(r.index);
    for (const [name, attr] of Object.entries(inst)) g.setAttribute(name, attr);
    return g;
  };
  const ao = new Float32Array(set.count).fill(1);
  // the new look and the one before it share a buffer: WebGPU allows 8, and the strands use them all
  const mod = new Float32Array(3 * set.count), from = new Float32Array(3 * set.count);
  const both = new THREE.InstancedInterleavedBuffer(new Float32Array(6 * set.count), 6);
  const commit = () => {
    const out = both.array as Float32Array;
    for (let i = 0; i < set.count; i++)
      for (let k = 0; k < 3; k++) {
        out[6 * i + k] = mod[3 * i + k]!;
        out[6 * i + 3 + k] = from[3 * i + k]!;
      }
    both.needsUpdate = true;
  };
  const inst = {
    sMod: new THREE.InterleavedBufferAttribute(both, 3, 0),
    sFrom: new THREE.InterleavedBufferAttribute(both, 3, 3),
    sTri: new THREE.InstancedBufferAttribute(set.tri, 3),
    sBary: new THREE.InstancedBufferAttribute(set.bary, 2),
    sP1: new THREE.InstancedBufferAttribute(set.p1, 3),
    sP2: new THREE.InstancedBufferAttribute(set.p2, 3),
    sLook: new THREE.InstancedBufferAttribute(set.look, 4),
    sAo: new THREE.InstancedBufferAttribute(ao, 1),
  };
  const geos = { high: geo(SEGMENTS.high), mid: geo(SEGMENTS.mid) };

  // blended by coverage, unsorted (the hairs are alike; sorting changes the picture by under 2/255). Alpha-to-coverage
  // dithers in a fixed screen pattern (the jaw showed through as a checkerboard). forceSinglePass: three would otherwise
  // draw a transparent double-sided material twice, back faces first, which tinted the beard gold
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true });
  mat.name = name;
  mat.userData.strands = { uniforms, local }; // for the node materials (src/tsl/strands.ts)
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, local);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${STRAND_VERTEX_PARS}\n${BEARD_PAINT_PARS}`)
      .replace('#include <beginnormal_vertex>', STRAND_VERTEX + BEARD_PAINT_VERTEX)
      .replace('#include <begin_vertex>', 'vec3 transformed = strandP;')
      .replace('#include <project_vertex>', STRAND_PROJECT);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nflat varying vec4 vBeardPaint;\n${STRAND_FRAGMENT_PARS}`)
      .replace('#include <alphatest_fragment>', STRAND_COLOUR + 'diffuseColor.rgb = mix(diffuseColor.rgb, vBeardPaint.rgb, vBeardPaint.a * smoothstep(0.05, 0.6, vStrandS));\n' + STRAND_COVERAGE)
      .replace('#include <normal_fragment_begin>', STRAND_NORMAL)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${STRAND_DIRECT}`)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(/RE_Direct\(/g, 'RE_Direct_Strand('))
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vStrandAo;\nreflectedLight.indirectSpecular *= 0.15 * vStrandAo;');
  };
  mat.customProgramCacheKey = () => 'owyn-strands-10';

  const mesh = new THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>(geos.high, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.renderOrder = 2; // over the undercoat
  mesh.receiveShadow = true;
  mesh.userData.hairEdge = true; // as the shells: not baked, hidden in clay, no shadow cast
  mesh.raycast = () => {};
  mesh.visible = false;
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (renderer) => {
    const rt = renderer.getRenderTarget();
    local.strandViewH.value = rt ? rt.height : renderer.getDrawingBufferSize(size).y;
    if (morph.update(head.morphTargetInfluences ?? [])) tex.needsUpdate = true;
  };
  head.add(mesh);

  // the root texture and both geometries go with the head (avatar.ts disposes the meshes of the head it replaces)
  let gone = false;
  const free = () => {
    if (gone) return;
    gone = true;
    tex.dispose();
    geos.high.dispose();
    geos.mid.dispose();
  };
  geos.high.addEventListener('dispose', free);
  geos.mid.addEventListener('dispose', free);

  let aoDone = false;
  return {
    mesh,
    mod,
    from,
    /** sends `mod` and `from` to the GPU */
    commit,
    local,
    /** ribbon segments, and the width factor when fewer strands are drawn */
    shape(segments: keyof typeof SEGMENTS, wide: number) {
      mesh.geometry = geos[segments];
      local.strandWide.value = wide;
    },
    /** the skin's baked ambient occlusion (src/skin.ts bakeHead) at the roots, once it exists */
    bakeAo() {
      const bake = head.geometry.getAttribute('skinBake');
      if (!bake || aoDone) return;
      aoDone = true;
      for (let i = 0; i < ao.length; i++) {
        const v = [0, 1, 2].map((k) => {
          const j = set.verts[set.tri[3 * i + k]!];
          return j === undefined ? 1 : bake.getX(j);
        });
        const u = set.bary[2 * i]!, w = set.bary[2 * i + 1]!;
        ao[i] = v[0]! * (1 - u - w) + v[1]! * u + v[2]! * w;
      }
      inst.sAo.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      free();
      mat.dispose();
    },
  };
}

/** Grows up to `max` strands and their soft undercoat as children of `head`, hidden until setCount(). */
export function makeStrands(head: THREE.Mesh, facial: THREE.Mesh | undefined, uniforms: Record<string, THREE.IUniform>, max: number, look: HairLook) {
  const set = growStrands(head, facial, max);
  if (!set) return null;
  const draw = strandMesh(head, set, uniforms, 'beard-strands');
  const { mesh, mod, from, local } = draw;
  const under = makeUndercoat(head, set, uniforms, local.strandMorph);
  let shown = 0; // strands of this tier
  let last = 0; // of them, how many the new look draws
  let puff = [1, 1]; // before and after
  /** how far along the change is, 0..1 */
  function setMorph(t: number) {
    local.strandMorph.value = t;
    local.strandPuff.value = puff[0]! + (puff[1]! - puff[0]!) * t;
    if (t >= 1 && shown) mesh.geometry.instanceCount = last;
  }
  const next = new Float32Array(mod.length);
  /** Works out a look; what it returns puts it on (`morph`: eased to from what is on screen, as setMorph() goes from 0 to 1). */
  function* prepare(l: HairLook): Steps<(morph: boolean) => void> {
    const upTo = shown ? yield* lookSteps(set!, l, shown, next) : 0;
    const coat = shown ? yield* under.prepare(l) : null;
    return (morph) => {
      look = l;
      if (!coat) return;
      const was = local.strandMorph.value;
      if (morph) freeze(from, mod, was);
      mod.set(next);
      const drawn = mesh.geometry.instanceCount;
      last = upTo;
      draw.commit();
      puff = [morph ? local.strandPuff.value : 0, 1 + FULLER.lift * beardFullness(l)];
      mesh.geometry.instanceCount = morph ? Math.max(drawn, last) : last;
      coat(morph, was);
      if (!morph) setMorph(1);
    };
  }
  const setLook = (l: HairLook, morph = false) => atOnce(prepare(l))(morph);
  return {
    mesh,
    under: under.mesh,
    prepare,
    setLook,
    setMorph,
    count: set.count,
    dispose() {
      draw.dispose();
      under.mesh.removeFromParent();
      under.mesh.geometry.dispose();
      under.mesh.material.dispose();
    },
    /** Draws `n` strands (0 hides them and the undercoat), each of `segments` high or mid. */
    setCount(n: number, segments: keyof typeof SEGMENTS = n > (STRANDS_BY_TIER.mid + STRANDS_BY_TIER.high) / 2 ? 'high' : 'mid') {
      const m = Math.min(n, set.count);
      draw.shape(segments, m > 0 ? Math.min(Math.max(STRANDS_BY_TIER.high / m, 1) ** 0.7, 2.5) : 1);
      shown = m;
      mesh.geometry.instanceCount = 0;
      mesh.visible = under.mesh.visible = m > 0;
      if (m) draw.bakeAo();
      setLook(look);
    },
  };
}

/**
 * The shade the hair throws on the skin under it: the head's own hair triangles once, a soft blended tint that follows
 * the density (no dither, no cutout), so skin shows between the strands toward the edges and not in the full beard.
 */
function makeUndercoat(head: THREE.Mesh, set: StrandSet, uniforms: Record<string, THREE.IUniform>, morph: THREE.IUniform<number>) {
  const g = head.geometry, idx = g.index!;
  const near = contactNeighbours(head, set.coat);
  // only the triangles under or beside hair, and their vertices: the head's shape keys are a texture per geometry on the
  // graphics chip (32 MB for the whole head), and this is a second geometry over them
  const ids: number[] = [], at = new Int32Array(set.coat.length).fill(-1), tris: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    if (!v.some((i) => set.coat[i]! > 0 || near[i])) continue;
    for (const i of v) {
      if (at[i]! < 0) at[i] = ids.push(i) - 1;
      tris.push(at[i]!);
    }
  }
  const u = new THREE.BufferGeometry();
  u.userData.morphsOf = g; // src/facepulls.ts: a copy of the head's, not a part of its own
  u.setIndex(tris);
  const take = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
    const out = new Float32Array(3 * ids.length);
    ids.forEach((i, k) => {
      out[3 * k] = a.getX(i), out[3 * k + 1] = a.getY(i), out[3 * k + 2] = a.getZ(i);
    });
    return new THREE.BufferAttribute(out, 3);
  };
  // without the keys' normals: half the texture again, and this faint tint's shading hardly turns with them
  const follow = () => {
    u.setAttribute('position', take(g.getAttribute('position')));
    u.setAttribute('normal', take(g.getAttribute('normal')));
    if (g.morphAttributes.position) u.morphAttributes.position = g.morphAttributes.position.map(take);
    u.morphTargetsRelative = g.morphTargetsRelative;
  };
  follow();
  const changed = () => {
    follow();
    u.dispose(); // uploaded again when next drawn
  };
  g.addEventListener(MORPHS_CHANGED as 'dispose', changed);
  u.addEventListener('dispose', () => {
    if (!mesh.parent) g.removeEventListener(MORPHS_CHANGED as 'dispose', changed);
  });
  const coat = new THREE.BufferAttribute(new Float32Array(3 * ids.length), 3);
  u.setAttribute('coat', coat); // opacity, grey, contact shade on the skin around the hair
  const from = new THREE.BufferAttribute(new Float32Array(3 * ids.length), 3);
  u.setAttribute('coatFrom', from);
  const soft = softBorder(head, set, near);
  u.setAttribute('coatScalp', new THREE.BufferAttribute(Float32Array.from(ids, (i) => set.coatScalp[i]!), 1));
  u.setAttribute('coatSoft', new THREE.BufferAttribute(Float32Array.from(ids, (i) => soft[i]!), 1));
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: true, depthWrite: false });
  mat.name = 'beard-undercoat';
  mat.userData.undercoat = { uniforms, local: { strandMorph: morph } };
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = mat.polygonOffsetUnits = -1;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { strandMorph: morph });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 coatFrom;\nuniform float strandMorph;\nattribute vec3 coat;\nattribute float coatScalp;\nattribute float coatSoft;\nvarying float vCoatSoft;\nvarying vec4 vCoat;\nvarying vec3 vCoatAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 coatNow = mix(coatFrom, coat, strandMorph);\nvCoat = vec4(coatNow.x, coatScalp, coatNow.y, coatNow.z);\nvCoatAt = position * length(modelMatrix[0].xyz);\nvCoatSoft = coatSoft;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec2 hairMel[6];\nuniform float hairGreyTone;\nuniform float hairPaint;\nuniform float hairShaved;\nuniform vec2 hairWarm;\nvarying vec4 vCoat;\nvarying vec3 vCoatAt;\nvarying float vCoatSoft;\n${COAT_NOISE_GLSL}\n${MELANIN_GLSL}`)
      .replace('#include <alphatest_fragment>', `{
  float d = clamp(vCoat.x * (1.0 + 0.4 * vCoat.y), 0.0, 1.0);
  diffuseColor.rgb = mix(strandMelanin(hairMel[1]) * 0.5, strandMelanin(hairMel[0]) * 0.42, vCoat.y);
  diffuseColor.rgb = max(mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, mix(0.55 * hairWarm.y, 0.58 * hairWarm.x, vCoat.y)), 0.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, strandMelanin(hairMel[5]) * 0.3 * hairGreyTone, vCoat.z);
  // on the cheeks and neck (vCoatSoft) thin at the beard's edge, where the strands alone carry the coat
  // the border follows hairs, not the mesh: ~1.5 mm blotches break it up, fading out where a pixel can't show them
  vec3 q = vCoatAt / 0.0015;
  float grain = (coatNoise(q) - 0.5) * (1.0 - smoothstep(0.4, 1.2, length(fwidth(q))));
  float soft = smoothstep(0.15, 1.0, d * (1.0 + 1.6 * grain * (1.0 - smoothstep(0.35, 0.6, d)))) * 0.66;
  float a = mix(smoothstep(0.0, 1.0, d) * mix(0.62, 0.95, vCoat.y), soft, vCoatSoft);
  // and the shade the hair throws just past itself (contact shadow): black, faint
  float s = ${CONTACT.toFixed(3)} * clamp(vCoat.w, 0.0, 1.0) * vCoatSoft;
  diffuseColor.a = 1.0 - (1.0 - a) * (1.0 - s);
  // greasepaint covers the stubble's shade on the skin; the hairs themselves stay
  diffuseColor.a *= 1.0 - 0.85 * hairPaint;
  diffuseColor.rgb *= a * (1.0 - s) / max(diffuseColor.a, 1e-4);
  diffuseColor.a *= 1.0 - hairShaved * (1.0 - vCoat.y); // shaved: the scalp's shade only
}`);
  };
  mat.customProgramCacheKey = () => 'owyn-undercoat-10';
  const mesh = new THREE.Mesh(u, mat);
  mesh.name = 'beard-undercoat';
  mesh.morphTargetInfluences = head.morphTargetInfluences;
  mesh.morphTargetDictionary = head.morphTargetDictionary;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.hairEdge = true;
  mesh.raycast = () => {};
  mesh.renderOrder = 1;
  mesh.visible = false;
  head.add(mesh);
  /** less shade under a thinner beard, none above a lowered cheek edge */
  function* prepare(l: HairLook): Steps<(ease: boolean, was: number) => void> {
    const next = new Float32Array(3 * set.coat.length), d = new Float32Array(set.coat.length);
    for (let i = 0; i < set.coat.length; i++) {
      if (i % 512 === 511) yield;
      const [pu, pv, neck, edge] = [set.coatPlace[PLACE * i]!, set.coatPlace[PLACE * i + 1]!, set.coatPlace[PLACE * i + 2]!, set.coatPlace[PLACE * i + 3]!];
      if (set.coat[i]! <= 0) continue;
      const k = set.coatScalp[i] ? 1 : Math.min(beardAt(l, pu, pv, neck, edge, false, set.coatPlace[PLACE * i + 4]!).density, 1.2);
      next[3 * i] = d[i] = set.coat[i]! * k;
      next[3 * i + 1] = greyAt(l, pu, pv);
    }
    yield;
    near.forEach((list, i) => {
      let s = 0;
      for (const [j, w] of list ?? []) s = Math.max(s, w * smooth(0, 0.35, d[j]!));
      next[3 * i + 2] = s;
    });
    return (ease, was) => {
      if (ease) freeze(from.array as Float32Array, coat.array, was);
      from.needsUpdate = true;
      ids.forEach((i, k) => (coat.array as Float32Array).set(next.subarray(3 * i, 3 * i + 3), 3 * k));
      coat.needsUpdate = true;
    };
  }
  return { mesh, prepare };
}

/**
 * 1 where the coat's border is softened: the cheeks, jaw and neck. 0 on the scalp and the bare skin beside it, and around
 * the mouth, which stay as reviewed.
 */
function softBorder(head: THREE.Mesh, set: StrandSet, near: ReturnType<typeof contactNeighbours>) {
  const p = head.geometry.getAttribute('position');
  const unit = (Math.abs(head.scale.x) + Math.abs(head.scale.y) + Math.abs(head.scale.z)) / 3 || 1;
  return Float32Array.from(set.coat, (d, i) => {
    const j = d > 0 ? i : near[i]?.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    return j === undefined || set.coatScalp[j] ? 0 : smooth(0.015, 0.028, Math.abs(p.getX(i)) * unit);
  });
}

/**
 * For each head vertex off the lips, the coated vertices within CONTACT_REACH and how close they are (0..1): where the
 * hair's contact shadow falls, on the skin under its edge and just past it.
 */
function contactNeighbours(head: THREE.Mesh, coat: Float32Array) {
  const p = head.geometry.getAttribute('position');
  const unit = (Math.abs(head.scale.x) + Math.abs(head.scale.y) + Math.abs(head.scale.z)) / 3 || 1;
  const reach = CONTACT_REACH / unit;
  const out: Array<Array<[number, number]> | undefined> = new Array(coat.length);
  const cell = (i: number) => [Math.floor(p.getX(i) / reach), Math.floor(p.getY(i) / reach), Math.floor(p.getZ(i) / reach)] as const;
  const grid = new Map<string, number[]>();
  coat.forEach((d, i) => {
    if (d <= 0) return;
    const k = cell(i).join();
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  for (let i = 0; i < coat.length; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (Math.abs(x) * unit < 0.032 && coat[i]! <= 0) continue; // the lips and the mouth stay clean
    const [a, b, c] = cell(i);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of grid.get(`${a + dx},${b + dy},${c + dz}`) ?? []) {
        const e = Math.hypot(p.getX(j) - x, p.getY(j) - y, p.getZ(j) - z) / reach;
        if (e < 1) (out[i] ??= []).push([j, 1 - e * e]);
      }
    }
  }
  return out;
}

const COAT_NOISE_GLSL = `
float coatHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float coatNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(coatHash(i), coatHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(coatHash(i + vec3(0.0, 1.0, 0.0)), coatHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(coatHash(i + vec3(0.0, 0.0, 1.0)), coatHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(coatHash(i + vec3(0.0, 1.0, 1.0)), coatHash(i + 1.0), f.x), f.y), f.z);
}`;

const STRAND_VERTEX_PARS = /* glsl */ `
uniform highp sampler2D strandTex;
uniform float strandViewH;
uniform float strandWide;
uniform float hairGain;
${WIND_GLSL}
attribute vec3 sTri;
attribute vec2 sBary;
attribute vec3 sP1;
attribute vec3 sP2;
attribute vec4 sLook;
attribute float sAo;
attribute vec3 sMod; // length, width (0 = hidden), grey (brows: length at rest)
attribute vec3 sFrom; // sMod before the last change of look, blended away by strandMorph (src/morph.ts)
uniform float strandMorph;
uniform float strandPuff; // how far a full beard stands off the skin
varying vec3 vStrandT;
varying float vStrandAo;
varying float vStrandShade;
varying float vStrandAcross;
varying float vStrandS;
varying vec2 vStrandPx;
flat varying float vStrandGrey;
flat varying float vStrandKind;
varying float vStrandFine; // the hair's true width in pixels, at most 1
vec3 strandTexel(float i, int k) {
  int j = int(i) * 2 + k;
  return texelFetch(strandTex, ivec2(j % ${TEX_W}, j / ${TEX_W}), 0).xyz;
}
`;

const STRAND_VERTEX = /* glsl */ `
float strandS = position.y;
vec3 rA = strandTexel(sTri.x, 0), rB = strandTexel(sTri.y, 0), rC = strandTexel(sTri.z, 0);
vec3 strandN = normalize(mix(mix(strandTexel(sTri.x, 1), strandTexel(sTri.y, 1), sBary.x / max(1.0 - sBary.y, 1e-4)), strandTexel(sTri.z, 1), sBary.y));
mat3 strandB = mat3(rB - rA, rC - rA, strandN);
// brow hairs keep their length where the skin stretches under them (sMod.z: length at rest)
vec3 strandMod = mix(sFrom, sMod, strandMorph);
float strandL = sLook.z > 2.5 && sMod.z > 0.0 ? sMod.x * min(sMod.z / max(length(strandB * sP2), 1e-6), 1.0) : strandMod.x;
vec3 strandLift = vec3(1.0, 1.0, sLook.z < 0.5 ? strandPuff : 1.0);
vec3 strandP = rA + strandB * (vec3(sBary, 0.0) + strandLift * strandL * (2.0 * strandS * (1.0 - strandS) * sP1 + strandS * strandS * sP2));
vec3 strandD = strandB * (strandLift * ((1.0 - strandS) * sP1 + strandS * (sP2 - sP1)));
// wind (owyn-9ah.46): short stiff hair, a tenth of the scalp's sway, along the skin only
if (sLook.z < 2.5 && hairWind.xyz != vec3(0.0) && hairGain > 0.0) {
  strandP += hairSkinWind(hairWindFrame(modelMatrix, strandP, strandN), 0.1 * hairGain * strandS * strandS, 0.001);
}
vec3 objectNormal = strandN;
`;

const STRAND_PROJECT = /* glsl */ `
vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
{
  vec3 T = normalize((modelViewMatrix * vec4(strandD, 0.0)).xyz);
  vec3 side = cross(T, normalize(mvPosition.xyz));
  float sl = length(side);
  side = sl > 1e-3 ? side / sl : vec3(1.0, 0.0, 0.0);
  float px = -mvPosition.z * 2.0 / (projectionMatrix[1][1] * strandViewH); // m per pixel here
  // even width, tapering over the last part (brows and lashes: all the way to a point)
  float trueW = sLook.x * strandMod.y * strandWide * (sLook.z > 2.5 ? 1.0 - 0.85 * smoothstep(0.15, 1.0, strandS) : 1.0 - 0.7 * smoothstep(0.4, 1.0, strandS));
  // the ribbon is a pixel wider on each side than the hair: the fragment shader fades it by the share of each pixel the
  // true width covers, so a hair thinner than a pixel dims smoothly instead of jumping between MSAA samples (owyn-9ah.124)
  float t = trueW / px;
  float w = strandMod.y <= 0.0 ? 0.0 : (t + 2.0) * px;
  vStrandPx = vec2(position.x * (0.5 * t + 1.0), t); // px from the hair's middle, its width in px
  // beard hairs only: moustache, hairline, brows and lashes are drawn as reviewed
  vStrandFine = sLook.z > 0.5 ? 1.0 : clamp(sLook.x * strandMod.y * strandWide / px, 0.0, 1.0);
  mvPosition.xyz += side * (position.x * 0.5 * w);
  vStrandT = T;
  vStrandAcross = position.x;
  // roots sit in the shade of the coat above them, more the deeper it is; sparse edges are open to the light
  vStrandAo = mix(1.0, mix(0.2, 1.0, smoothstep(0.0, 0.85, strandS)), 0.35 + 0.65 * sLook.w) * mix(1.0, sAo, 0.6);
  vStrandShade = sLook.y;
  vStrandKind = sLook.z;
  vStrandGrey = sLook.z > 2.5 ? 0.0 : strandMod.z;
  vStrandS = strandS;
}
// (kinds 0, 1: beard, moustache)
gl_Position = strandMod.y <= 0.0 || (hairShaved > 0.5 && sLook.z < 1.5) ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;
`;

/** The clown's paint on the beard and moustache under it (src/layers.ts, the same mask as the skin's). */
const BEARD_PAINT_PARS = /* glsl */ `
uniform float hairShaved;
uniform float hairBeardPaint;
uniform sampler2D hairPaintMap;
uniform vec4 hairPaintFrame; // the eyes' midpoint, their distance
flat varying vec4 vBeardPaint;
`;
const BEARD_PAINT_VERTEX = /* glsl */ `
vBeardPaint = vec4(0.0);
if (hairBeardPaint > 0.0 && sLook.z < 1.5) {
  vec3 mm = (rA + strandB * vec3(sBary, 0.0) - hairPaintFrame.xyz) / hairPaintFrame.w * 60.0;
  vec4 paint = textureLod(hairPaintMap, vec2((mm.x + ${MASK.x.toFixed(1)}) / ${(2 * MASK.x).toFixed(1)}, (mm.y - ${MASK.low.toFixed(1)}) / ${(MASK.high - MASK.low).toFixed(1)}), 0.0);
  vec3 c = mix(vec3(0.78, 0.77, 0.73), vec3(0.02, 0.07, 0.5), paint.a);
  c = mix(mix(c, vec3(0.55, 0.008, 0.012), paint.g), vec3(0.008), paint.b);
  vBeardPaint = vec4(c, hairBeardPaint * smoothstep(-62.0, -40.0, mm.z) * max(paint.r, max(paint.g, max(paint.b, paint.a))));
}
`;

export const STRAND_FRAGMENT_PARS = /* glsl */ `
uniform vec2 hairMel[6];
uniform float hairSpec;
uniform vec2 hairWarm; // scalp, beard
uniform vec2 hairTips;
uniform vec2 hairVary;
uniform float hairGreyTone;
uniform float hairGrease;
varying vec3 vStrandT;
varying float vStrandAo;
varying float vStrandShade;
varying float vStrandAcross;
varying float vStrandS;
varying vec2 vStrandPx;
flat varying float vStrandGrey;
flat varying float vStrandKind;
varying float vStrandFine;
vec3 strandTn, strandSkinN;
${MELANIN_GLSL}
${HAIR_CLIP_PARS}
`;

export const STRAND_COLOUR = /* glsl */ `
{
  ${HAIR_CLIP}
  // the moustache is the beard's hair, a shade lighter; the fringe is scalp hair
  vec3 c = vStrandKind < 0.5 ? strandMelanin(hairMel[1]) : vStrandKind < 1.5 ? strandMelanin(mix(hairMel[1], hairMel[2], 0.45))
    : strandMelanin(hairMel[vStrandKind < 2.5 ? 0 : vStrandKind < 3.5 ? 3 : 4]);
  bool scalp = vStrandKind > 1.5 && vStrandKind < 2.5;
  // light scattered through many fibres comes out less saturated than one fibre's absorption
  float warm = scalp ? 0.58 * hairWarm.x : vStrandKind > 2.5 ? 0.55 : 0.55 * hairWarm.y;
  c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, warm) * vec3(1.04, 0.98, 1.0), 0.0);
  c = mix(c, strandMelanin(hairMel[5]) * 0.75 * hairGreyTone, vStrandGrey);
  // a hair thinner than a pixel stands for itself and its neighbours: less of its own tone, or it sparkles
  float shade = pow(vStrandShade, (scalp ? hairVary.x : vStrandKind > 2.5 ? 1.0 : hairVary.y) * (1.0 - 0.5 * vStrandGrey) * mix(0.4, 1.0, vStrandFine));
  float tip = 1.0 + (scalp ? hairTips.x : vStrandKind > 2.5 ? 0.15 : hairTips.y) * (1.6 * vStrandS - 0.8);
  // greasy, matted: darker, some locks more than others
  shade *= mix(1.0, 0.45 + 0.3 * step(0.5, fract(vStrandShade * 17.0)), hairGrease);
  diffuseColor.rgb = min(c * shade * max(tip, 0.05), 0.95);
  diffuseColor.a = 1.0;
}
`;

/** The share of the pixel a strand's true width covers (a box filter): changes smoothly as the hair moves. */
export const STRAND_COVERAGE = /* glsl */ `
diffuseColor.a = clamp(min(vStrandPx.x + 0.5, 0.5 * vStrandPx.y) - max(vStrandPx.x - 0.5, -0.5 * vStrandPx.y), 0.0, 1.0);
`;

export const STRAND_NORMAL = /* glsl */ `
float faceDirection = 1.0;
strandTn = normalize(vStrandT);
strandSkinN = normalize(vNormal);
// the round fibre facing the viewer, bent toward the skin's normal: the coat keeps the shape of the face
vec3 strandV = normalize(vViewPosition);
vec3 strandFace = normalize(strandV - strandTn * dot(strandV, strandTn) + 1e-5);
vec3 strandSide = cross(strandTn, strandFace);
// across is extrapolated past the ribbon's sides where a pixel's centre misses it: beard hairs clamp it, and use less
// of it the thinner than a pixel they are
float strandX = vStrandKind < 0.5 ? clamp(vStrandAcross, -1.0, 1.0) * vStrandFine : vStrandAcross;
vec3 strandFibre = normalize(strandFace + strandSide * strandX * 0.8);
vec3 normal = normalize(mix(strandSkinN, strandFibre, 0.35));
vec3 nonPerturbedNormal = normal;
`;

export const STRAND_DIRECT = /* glsl */ `
float strandG(float b, float x) { return exp(-0.5 * x * x / (b * b)) / (2.5066 * b); }
// Marschner-lite (as src/hair.ts, fewer terms): a wrapped, tangent-aware multiple-scattering diffuse, a broad untinted
// R lobe shifted to the root and a tinted TRT lobe shifted to the tip; short beards are nearly matte
void RE_Direct_Strand( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 L = directLight.direction;
  vec3 albedo = material.diffuseContribution;
  float sinL = clamp(dot(strandTn, L), -1.0, 1.0), sinV = clamp(dot(strandTn, geometryViewDir), -1.0, 1.0);
  float nl = saturate((dot(geometryNormal, L) + 0.3) / 1.3);
  float kd = sqrt(1.0 - sinL * sinL);
  reflectedLight.directDiffuse += directLight.color * albedo * RECIPROCAL_PI * nl * mix(1.0, kd * 1.25, 0.6) * mix(0.45, 1.0, vStrandAo) * vStrandAo;
  vec3 Lp = L - sinL * strandTn, Vp = geometryViewDir - sinV * strandTn;
  float cosPhi = dot(Lp, Vp) * inversesqrt(dot(Lp, Lp) * dot(Vp, Vp) + 1e-4);
  float half2 = sqrt(saturate(0.5 + 0.5 * cosPhi));
  float gate = smoothstep(-0.2, 0.3, dot(strandSkinN, L)) * vStrandAo * vStrandAo * hairSpec;
  // specular anti-aliasing: lobes widen as the hair gets thinner than a pixel
  float wide = 0.35 * (1.0 - vStrandFine);
  float R = strandG(0.26 + wide, sinL + sinV + 0.08) * 0.25 * half2 * 0.14;
  vec3 TRT = pow(albedo + 1e-3, vec3(0.8)) * (strandG(0.4 + wide, sinL + sinV - 0.14) * exp(mix(2.0, 6.0, vStrandFine) * (cosPhi - 1.0)) * mix(0.04, 0.09, vStrandFine));
  reflectedLight.directSpecular += directLight.color * (R + TRT) * gate;
}
`;
