// Lip landmarks measured on a head's geometry for a set of morph weights: lip gap and aperture at the midline, mouth
// width, protrusion, lower lip to upper teeth, jaw drop and left/right asymmetry. Vertices are picked by how they move
// with jawOpen (no hand-picked indices, so any head from the same template works).
import * as THREE from 'three';
import { loadMeshes, worldDelta, worldPos } from './geom.ts';
import { VIEW_DROP } from './view.ts';

export type Pose = {
  /** mm: largest midline lip gap over the neutral face (0 or less = closed) */
  gap: number;
  /** mm: mean midline lip gap over neutral, never below 0 (the visible opening) */
  aperture: number;
  /** mouth-corner span as a share of neutral */
  width: number;
  /** mm the lips move forward */
  protr: number;
  /** mm from the lower lip to the upper teeth's edge: the closest vertex anywhere (lenient) */
  teethDist: number;
  /** mm from the upper incisors' edge to the lower lip's surface, averaged over the front teeth (0 = the teeth rest on it) */
  bite: number;
  /** mm of upper front teeth seen between the lips at the midline, from the client's camera (VIEW_DROP) */
  show: number;
  /** lip gap near the corners as a share of the middle's: about 1 = a square opening, towards 0 = round (NaN when shut) */
  square: number;
  /** mm the lower teeth drop */
  jaw: number;
  /** left/right imbalance of lip motion, 0..1 (NaN while the lips barely move) */
  asym: number;
};

/** the measurements in the order the CSVs have them (between the time and the weights) */
export const POSES: Array<keyof Pose> = ['gap', 'aperture', 'width', 'protr', 'teethDist', 'bite', 'show', 'square', 'jaw', 'asym'];

export async function loadLandmarks(file: string, pulls?: string) {
  const meshes = await loadMeshes(file);
  const changed = pulls ? await loadMeshes(file, pulls) : meshes; // the points are picked on the head as it came
  const head = meshes.get('head')!;
  const base = worldPos(head);
  const jaw = worldDelta(head, 'jawOpen')!;
  const n = base.length / 3;
  const P = (i: number, k: number) => base[i * 3 + k]!;
  const jawDy = (i: number) => jaw[i * 3 + 1]!;
  const all = Array.from({ length: n }, (_, i) => i);
  const mid = all.filter((i) => Math.abs(P(i, 0)) < 0.012);
  // the lips: the front of what the jaw moves a lot; the seam is where that stops
  const moving = mid.filter((i) => jawDy(i) < -0.015);
  const front = Math.max(...moving.map((i) => P(i, 2)));
  const lowerAll = moving.filter((i) => P(i, 2) > front - 0.015);
  const seam = Math.max(...lowerAll.map((i) => P(i, 1)));
  const lower = lowerAll.filter((i) => P(i, 1) > seam - 0.009);
  const still = mid.filter((i) => jawDy(i) > -0.0015 && P(i, 2) > front - 0.015 && P(i, 1) > seam - 0.002 && P(i, 1) < seam + 0.008);
  const floor = Math.min(...still.map((i) => P(i, 1)));
  const upper = still.filter((i) => P(i, 1) < floor + 0.003);
  const columns = [-0.009, -0.0045, 0, 0.0045, 0.009].map((x) => ({
    u: upper.filter((i) => Math.abs(P(i, 0) - x) < 0.003),
    uFront: still.filter((i) => Math.abs(P(i, 0) - x) < 0.003),
    l: lower.filter((i) => Math.abs(P(i, 0) - x) < 0.003),
  })).filter((c) => c.u.length && c.l.length);

  // the lip region (both lips, corner to corner): what jawOpen or the mouth keys move near the seam
  const aa = worldDelta(head, 'viseme_aa') ?? jaw;
  const mag = (d: Float32Array, i: number) => Math.hypot(d[i * 3]!, d[i * 3 + 1]!, d[i * 3 + 2]!);
  const lips = all.filter((i) => mag(aa, i) > 0.001 && P(i, 2) > front - 0.02 && Math.abs(P(i, 1) - seam) < 0.012);
  // the mouth corners: at the seam's height, the vertices a pucker pulls inward the most, on each side
  const pucker = worldDelta(head, 'mouthPucker')!;
  const inward = (i: number) => -Math.sign(P(i, 0)) * pucker[i * 3]!;
  const corners = [1, -1].flatMap((side) => lips.filter((i) => P(i, 0) * side > 0 && Math.abs(P(i, 1) - seam) < 0.004).sort((a, b) => inward(b) - inward(a)).slice(0, 4));

  const teeth = meshes.get('teeth-upper');
  const tp = teeth ? worldPos(teeth) : new Float32Array();
  const ti = Array.from({ length: tp.length / 3 }, (_, i) => i);
  const zTeeth = Math.max(...ti.map((i) => tp[i * 3 + 2]!));
  const yEdge = Math.min(...ti.filter((i) => Math.abs(tp[i * 3]!) < 0.012 && tp[i * 3 + 2]! > zTeeth - 0.008).map((i) => tp[i * 3 + 1]!));
  const edge = ti.filter((i) => Math.abs(tp[i * 3]!) < 0.012 && tp[i * 3 + 2]! > zTeeth - 0.008 && tp[i * 3 + 1]! < yEdge + 0.002);

  // F/V contact: the incisal edge at five places along the front teeth, against the lower lip's triangles
  const bitePoints = [-0.008, -0.004, 0, 0.004, 0.008].map((x) => edge.filter((i) => Math.abs(tp[i * 3]! - x) < 0.0035).sort((a, b) => tp[a * 3 + 1]! - tp[b * 3 + 1]!)[0]).filter((i) => i !== undefined);
  const biteLip = new Set(all.filter((i) => jawDy(i) < -0.012 && Math.abs(P(i, 0)) < 0.018 && P(i, 2) > front - 0.018 && P(i, 1) > seam - 0.014));
  const index = head.geometry.index!;
  const biteTris: Array<[number, number, number]> = [];
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as [number, number, number];
    if (t.every((v) => biteLip.has(v))) biteTris.push(t);
  }
  const tri = new THREE.Triangle();
  const [q, near] = [new THREE.Vector3(), new THREE.Vector3()];

  const low = meshes.get('teeth-lower');
  const lowPos = low ? worldPos(low) : new Float32Array();

  const used = [...new Set([...still, ...lower, ...lips, ...biteLip])];
  const at = new Map(used.map((i, k) => [i, k]));
  const deltas = new Map<string, Float32Array | null>();
  const deltaOf = (mesh: THREE.Mesh, key: string) => {
    const id = `${mesh.name}/${key}`;
    let d = deltas.get(id);
    if (d === undefined) deltas.set(id, (d = worldDelta(changed.get(mesh.name), key)));
    return d;
  };
  /** posed positions of `verts` of a mesh */
  function posed(mesh: THREE.Mesh, pos: Float32Array, verts: number[], w: Record<string, number>): Float32Array {
    const out = new Float32Array(verts.length * 3);
    verts.forEach((i, k) => out.set(pos.subarray(i * 3, i * 3 + 3), k * 3));
    for (const [key, v] of Object.entries(w)) {
      const x = Math.max(0, Math.min(1, v));
      if (!x) continue;
      const d = deltaOf(mesh, key);
      if (d) verts.forEach((i, k) => { for (let c = 0; c < 3; c++) out[k * 3 + c]! += x * d[i * 3 + c]!; });
    }
    return out;
  }
  const teethBottom = low ? Array.from({ length: lowPos.length / 3 }, (_, i) => i) : [];

  function raw(w: Record<string, number>) {
    const p = posed(head, base, used, w);
    const y = (i: number) => p[at.get(i)! * 3 + 1]!;
    const gaps = columns.map((c) => Math.min(...c.u.map(y)) - Math.max(...c.l.map(y)));
    const cx = corners.map((i) => p[at.get(i)! * 3]!);
    let z = 0, L = 0, R = 0;
    for (const i of lips) {
      const k = at.get(i)! * 3;
      z += p[k + 2]! - P(i, 2);
      const m = Math.hypot(p[k]! - P(i, 0), p[k + 1]! - P(i, 1), p[k + 2]! - P(i, 2));
      if (P(i, 0) > 0.002) L += m;
      else if (P(i, 0) < -0.002) R += m;
    }
    const te = teeth ? posed(teeth, tp, edge, w) : new Float32Array();
    let dist = Infinity;
    for (const i of lower) {
      const k = at.get(i)! * 3;
      for (let j = 0; j < te.length; j += 3) dist = Math.min(dist, Math.hypot(p[k]! - te[j]!, p[k + 1]! - te[j + 1]!, p[k + 2]! - te[j + 2]!));
    }
    const bp = teeth ? posed(teeth, tp, bitePoints, w) : new Float32Array();
    let bite = 0;
    for (let j = 0; j < bp.length; j += 3) {
      q.fromArray(bp, j);
      let d = Infinity;
      for (const [a, b, c] of biteTris) {
        tri.a.fromArray(p, at.get(a)! * 3);
        tri.b.fromArray(p, at.get(b)! * 3);
        tri.c.fromArray(p, at.get(c)! * 3);
        d = Math.min(d, tri.closestPointToPoint(q, near).distanceTo(q));
      }
      bite += d / bitePoints.length;
    }
    const mids = columns[columns.length >> 1]!;
    // where the line of sight past each lip vertex meets the front teeth
    const sight = (i: number) => y(i) - Math.max(0, p[at.get(i)! * 3 + 2]! - zTeeth) * VIEW_DROP;
    const edgeY = Math.min(...Array.from({ length: bp.length / 3 }, (_, j) => bp[j * 3 + 1]!));
    const show = Math.max(0, Math.min(...mids.uFront.map(sight)) - Math.max(edgeY, ...mids.l.map(sight)));
    let drop = 0;
    if (low) {
      const tl = posed(low, lowPos, teethBottom, w);
      for (let i = 0; i < teethBottom.length; i++) drop = Math.min(drop, tl[i * 3 + 1]! - lowPos[i * 3 + 1]!);
    }
    return { gaps, width: Math.max(...cx) - Math.min(...cx), protr: z / lips.length, dist, bite: teeth ? bite : NaN, show, drop: -drop, L, R };
  }

  const neutral = raw({});
  return {
    info: { upper: upper.length, lower: lower.length, lips: lips.length, corners: corners.length, neutralTeethMm: neutral.dist * 1000 },
    pose(w: Record<string, number>): Pose {
      const r = raw(w);
      const rel = r.gaps.map((g, i) => (g - neutral.gaps[i]!) * 1000);
      return {
        gap: Math.max(...rel),
        aperture: rel.reduce((a, b) => a + Math.max(0, b), 0) / rel.length,
        width: r.width / neutral.width,
        protr: (r.protr - neutral.protr) * 1000,
        teethDist: r.dist * 1000,
        bite: r.bite * 1000,
        show: r.show * 1000,
        square: rel[rel.length >> 1]! > 1 ? (rel[0]! + rel.at(-1)!) / 2 / rel[rel.length >> 1]! : NaN,
        jaw: r.drop * 1000,
        asym: r.L + r.R > 0.02 ? Math.abs(r.L - r.R) / (r.L + r.R) : NaN,
      };
    },
  };
}
