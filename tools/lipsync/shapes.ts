// Mouth shape-key audit of a head GLB (no rendering, no photos): for every viseme_* and mouth ARKit key, how far the
// lips move and in what way, measured on the lip-region vertices (those viseme_aa moves > 1 mm):
//   max      largest vertex displacement on the head (mm)
//   width    change in mouth-corner span (mm; - = narrower/rounded, + = wider/spread)
//   protr    mean forward motion of the lip region (mm; + = protrusion, needed for O/U/W/CH/SH)
//   upper    mean vertical motion of upper-lip vertices (mm), lower: same for the lower lip
//   asym     |left - right| / (left + right) of displacement (0 = perfectly symmetric)
//   teeth    lower-teeth max displacement (mm), tongue: tongue max displacement (mm)
//   gap      midline lip gap over neutral (mm; tools/lipsync/landmarks.ts), show: height of upper / lower front teeth seen
//            between the lips at the midline (mm)
//   lipU     smallest lower-lip to upper-incisor distance (mm; F/V touch at about 0)
//   tongueT  tongue to teeth clearance (mm; negative = inside a tooth)
// Usage: npx tsx tools/lipsync/shapes.ts [public/models/head.glb]
import * as THREE from 'three';
import { loadMeshes, worldDelta, worldPos } from './geom.ts';
import { loadLandmarks } from './landmarks.ts';

const file = process.argv[2] ?? 'public/models/head.glb';
const meshes = await loadMeshes(file);
const headMesh = meshes.get('head')!;
const names = Object.keys(headMesh.morphTargetDictionary!);
const base = worldPos(headMesh);
const target = worldDelta;
const mesh = (n: string) => meshes.get(n);
const head = headMesh;
const mag = (d: Float32Array, i: number) => Math.hypot(d[i * 3]!, d[i * 3 + 1]!, d[i * 3 + 2]!);
const maxOf = (d: Float32Array | null) => {
  if (!d) return NaN;
  let m = 0;
  for (let i = 0; i < d.length / 3; i++) m = Math.max(m, mag(d, i));
  return m;
};

// the lip region: what viseme_aa moves, and the mouth centre height (mean y of that region)
const aa = target(head, 'viseme_aa') ?? target(head, 'jawOpen')!;
const region: number[] = [];
for (let i = 0; i < base.length / 3; i++) if (mag(aa, i) > 0.001) region.push(i);
// lips proper: the front-most part of the region, close to the midline height
const zs = region.map((i) => base[i * 3 + 2]!).sort((a, b) => b - a);
const zFront = zs[Math.floor(zs.length * 0.25)]!;
const lips = region.filter((i) => base[i * 3 + 2]! >= zFront);
const midY = lips.reduce((s, i) => s + base[i * 3 + 1]!, 0) / lips.length;
// mouth corners: the ends of the seam, i.e. where lip vertices that follow the jaw touch lip vertices that don't
const jawKey = target(head, 'jawOpen')!;
const jawMin = Math.min(...region.map((i) => jawKey[i * 3 + 1]!));
const front = region.filter((i) => base[i * 3 + 2]! > zs[0]! - 0.03);
const upperV = front.filter((i) => jawKey[i * 3 + 1]! > 0.3 * jawMin);
const lowerV = front.filter((i) => jawKey[i * 3 + 1]! < 0.4 * jawMin);
const gapOf = (a: number, b: number) => Math.hypot(...[0, 1, 2].map((c) => base[a * 3 + c]! - base[b * 3 + c]!));
const seam = upperV.filter((i) => lowerV.some((j) => gapOf(i, j) < 0.0013));
const ends = [Math.min, Math.max].map((f) => f(...seam.map((i) => base[i * 3]!))); // (a mouth may sit off the middle)
const corners = seam.filter((i) => ends.some((x) => Math.abs(base[i * 3]! - x) < 0.003));

// midline of the lips and the front teeth, for the gap and what shows between them
const lm = await loadLandmarks(file);
const pick = (m: THREE.Mesh | undefined, half: number) => {
  if (!m) return null;
  const p = worldPos(m);
  return { m, p, mid: Array.from({ length: p.length / 3 }, (_, i) => i).filter((i) => Math.abs(p[i * 3]!) < half) };
};
const tu = pick(mesh('teeth-upper'), 0.008);
const tl = pick(mesh('teeth-lower'), 0.008);
const yOf = (m: THREE.Mesh, p: Float32Array, vs: number[], k: string) => {
  const d = target(m, k);
  return vs.map((i) => p[i * 3 + 1]! + (d ? d[i * 3 + 1]! : 0));
};
const upMid = seam.filter((i) => Math.abs(base[i * 3]!) < 0.006);
const loMid = lowerV.filter((i) => Math.abs(base[i * 3]!) < 0.006 && upMid.some((j) => gapOf(i, j) < 0.002));

// tongue against the teeth: distance to the tooth triangles, inside = generalised winding number > 0.5
function clearance(k: string): number {
  const tongue = mesh('tongue');
  if (!tongue) return NaN;
  const posed = (m: THREE.Mesh) => {
    const p = worldPos(m).slice();
    const d = target(m, k);
    if (d) for (let i = 0; i < p.length; i++) p[i]! += d[i]!;
    return p;
  };
  const tp = posed(tongue);
  const [q, near] = [new THREE.Vector3(), new THREE.Vector3()];
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let best = Infinity;
  for (const n of ['teeth-upper', 'teeth-lower']) {
    const m = mesh(n);
    if (!m) continue;
    const v = posed(m);
    const ix = m.geometry.index!;
    const tris: THREE.Triangle[] = [];
    for (let i = 0; i < ix.count; i += 3) {
      const [x, y, z] = [0, 1, 2].map((j) => new THREE.Vector3().fromArray(v, ix.getX(i + j) * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      tris.push(new THREE.Triangle(x, y, z));
    }
    for (let i = 0; i < tp.length; i += 3) {
      q.fromArray(tp, i);
      let d = Infinity;
      let wind = 0;
      for (const t of tris) {
        d = Math.min(d, t.closestPointToPoint(q, near).distanceTo(q));
        a.subVectors(t.a, q); b.subVectors(t.b, q); c.subVectors(t.c, q);
        const [la, lb, lc] = [a.length(), b.length(), c.length()];
        const den = la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb;
        wind += 2 * Math.atan2(a.dot(b.clone().cross(c)), den);
      }
      best = Math.min(best, Math.abs(wind) / (4 * Math.PI) > 0.5 ? -d : d);
    }
  }
  return best;
}

const keys = names.filter((k) => k.startsWith('viseme_') || k.startsWith('mouth') || k.startsWith('jaw') || k.startsWith('lip') || k.startsWith('tongue') || k === 'cheekPuff');
const mm = (v: number) => (Number.isFinite(v) ? (v * 1000).toFixed(1) : '-');
const rows = keys.map((k) => {
  const d = target(head, k)!;
  let protr = 0, up = 0, nu = 0, lo = 0, nl = 0, L = 0, R = 0;
  for (const i of lips) {
    protr += d[i * 3 + 2]!;
    if (base[i * 3 + 1]! > midY) { up += d[i * 3 + 1]!; nu++; } else { lo += d[i * 3 + 1]!; nl++; }
    if (base[i * 3]! > 0) L += mag(d, i); else R += mag(d, i);
  }
  const span = (s: number) => {
    const c = corners.map((i) => base[i * 3]! + s * d[i * 3]!);
    return Math.max(...c) - Math.min(...c);
  };
  const pose = lm.pose({ [k]: 1 });
  const lipU = Math.min(...yOf(head, base, upMid, k));
  const lipL = Math.max(...yOf(head, base, loMid, k));
  const uEdge = tu ? Math.min(...yOf(tu.m, tu.p, tu.mid, k)) : NaN;
  const lEdge = tl ? Math.max(...yOf(tl.m, tl.p, tl.mid, k)) : NaN;
  const show = [Math.max(0, lipU - Math.max(uEdge, lipL)), Math.max(0, Math.min(lEdge, lipU) - lipL)];
  return {
    key: k, max: mm(maxOf(d)), width: mm(span(1) - span(0)), protr: mm(protr / lips.length),
    upper: mm(up / Math.max(1, nu)), lower: mm(lo / Math.max(1, nl)),
    asym: (L + R > 1e-6 ? Math.abs(L - R) / (L + R) : 0).toFixed(2),
    gap: pose.gap.toFixed(1), show: `${mm(show[0]!)}/${mm(show[1]!)}`, lipU: pose.teethDist.toFixed(1),
    teeth: mm(maxOf(target(mesh('teeth-lower'), k))), tongue: mm(maxOf(target(mesh('tongue'), k))), tongueT: mm(clearance(k)),
  };
});
console.log(`${file}: ${lips.length} lip vertices, ${corners.length} corner vertices`);
console.table(rows);
