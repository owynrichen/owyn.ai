// Mouth clearance of the client's beard strands (src/strands.ts) in every face key of a head GLB: geometry only, no
// rendering, no photos. Seen from the front, a hair is in the mouth when it lies below the upper lip's lower edge and
// above the lower lip's upper edge; for each key at full weight the script reports how deep the worst hair gets (mm,
// 0 = clear), and how far the lowest moustache hair stays above the upper lip's edge.
// The lip seam is found by what jawOpen moves; heads before a10 / b3 have a jawOpen that also moves the upper lip, so
// pass --lips with the head of the same geometry that has the lip-sync mouth keys (a9: a10, b2: b3).
// Usage: npx tsx tools/likeness/beard-clearance.ts public/models/<id>.glb [--lips <glb>] [--count n] [--look beardLength:1.2,...]   (exits 1 above 1 mm)
import * as THREE from 'three';
import { loadMeshes, worldDelta, worldPos } from '../lipsync/geom.ts';
import { HAIR_LOOK, type HairLook } from '../../src/hairlook.ts';
import { applyLook, growStrands, KIND, RootMorph, STRANDS_BY_TIER } from '../../src/strands.ts';

const file = process.argv[2] ?? 'public/models/head.glb';
const ci = process.argv.indexOf('--count');
const meshes = await loadMeshes(file);
const head = meshes.get('head')!;
const set = growStrands(head, meshes.get('facial-hair'), ci > 0 ? Number(process.argv[ci + 1]) : STRANDS_BY_TIER.high);
if (!set) throw new Error('no beard maps on this head');
const lk = process.argv.indexOf('--look');
const look: HairLook = { ...HAIR_LOOK, ...Object.fromEntries((lk > 0 ? process.argv[lk + 1]! : '').split(',').filter(Boolean).map((s) => s.split(':')).map(([k, v]) => [k, Number(v)])) };
const mod = new Float32Array(3 * set.count);
applyLook(set, look, set.count, mod);
const morph = new RootMorph(head, set);
const base = worldPos(head);
const li = process.argv.indexOf('--lips');
const ref = li > 0 ? (await loadMeshes(process.argv[li + 1]!)).get('head')! : head;
const refPos = worldPos(ref), refJaw = worldDelta(ref, 'jawOpen')!;
const jaw = new Float32Array(base.length);
for (let i = 0; i < base.length; i += 3) {
  let best = Infinity, k = 0;
  for (let j = 0; ref !== head && j < refPos.length; j += 3) {
    const d = Math.hypot(refPos[j]! - base[i]!, refPos[j + 1]! - base[i + 1]!, refPos[j + 2]! - base[i + 2]!);
    if (d < best) [best, k] = [d, j];
  }
  jaw.set(refJaw.subarray(ref === head ? i : k, (ref === head ? i : k) + 3), i);
}
const P = (i: number, k: number) => base[3 * i + k]!;

// lip edges per 2 mm column: the seam is where the jaw's motion starts (as tools/lipsync/landmarks.ts, corner to corner)
const HALF = 0.021, COL = 0.002;
const near = Array.from({ length: base.length / 3 }, (_, i) => i).filter((i) => Math.abs(P(i, 0)) < HALF + COL);
const jm = Math.min(...near.map((i) => jaw[3 * i + 1]!));
const moving = near.filter((i) => jaw[3 * i + 1]! < 0.4 * jm);
const front = Math.max(...moving.map((i) => P(i, 2)));
const cols: Array<{ x: number; up: number[]; low: number[] }> = [];
for (let x = -HALF; x <= HALF + 1e-9; x += COL) {
  const col = near.filter((i) => Math.abs(P(i, 0) - x) < 0.0025 && P(i, 2) > front - 0.018);
  const lowTop = Math.max(...col.filter((i) => jaw[3 * i + 1]! < 0.4 * jm).map((i) => P(i, 1)));
  const ups = col.filter((i) => jaw[3 * i + 1]! > 0.3 * jm && P(i, 1) > lowTop - 0.003);
  const upLow = Math.min(...ups.map((i) => P(i, 1)));
  const low = col.filter((i) => jaw[3 * i + 1]! < 0.4 * jm && P(i, 1) > lowTop - 0.0015), up = ups.filter((i) => P(i, 1) < upLow + 0.0015);
  if (low.length && up.length) cols.push({ x, up, low });
}
const p = new THREE.Vector3();
const names = Object.keys(head.morphTargetDictionary!);
const rows: Array<{ key: string; inside: number; hairs: number; moustache: number }> = [];
for (const key of ['(rest)', ...names]) {
  const w = new Array(names.length).fill(0);
  const d = key === '(rest)' ? null : worldDelta(head, key);
  if (d) w[head.morphTargetDictionary![key]!] = 1;
  morph.update(w);
  // each lip's edge as a posed polyline over x
  const line = (side: 'up' | 'low', f: (...v: number[]) => number) => cols.map((c) => {
    const is = c[side], q = (k: number) => is.map((i) => P(i, k) + (d ? d[3 * i + k]! : 0));
    return [q(0).reduce((a, b) => a + b, 0) / is.length, f(...q(1))] as const;
  });
  const up = line('up', Math.min), low = line('low', Math.max);
  const at = (l: typeof up, x: number) => {
    for (let i = 1; i < l.length; i++) {
      const [a, b] = [l[i - 1]!, l[i]!];
      if (x >= a[0] && x <= b[0]) return a[1] + ((b[1] - a[1]) * (x - a[0])) / Math.max(b[0] - a[0], 1e-6);
    }
    return NaN;
  };
  let inside = 0, hairs = 0, moustache = Infinity;
  for (let i = 0; i < set.count; i++) {
    if (set.kind[i] === KIND.fringe || !mod[3 * i + 1]) continue;
    let deep = 0;
    for (const s of [0.25, 0.5, 0.75, 1]) {
      morph.point(i, s, p, mod[3 * i]).applyMatrix4(head.matrixWorld);
      const u = at(up, p.x), l = at(low, p.x);
      if (Number.isNaN(u) || Number.isNaN(l) || p.z < 0) continue;
      if (set.kind[i] === KIND.moustache) moustache = Math.min(moustache, p.y - u);
      deep = Math.max(deep, Math.min(u - p.y, p.y - l));
    }
    inside = Math.max(inside, deep);
    if (deep > 0.0005) hairs++;
  }
  rows.push({ key, inside: 1000 * inside, hairs, moustache: 1000 * moustache });
}
const by = (f: (r: (typeof rows)[number]) => number) => [...rows].sort((a, b) => f(a) - f(b)).slice(0, 6);
console.log(`${file}: ${set.count} strands, ${names.length} keys, ${cols.length} lip columns`);
console.log(`hair in the mouth opening, mm (hairs over 0.5 mm): ${by((r) => -r.inside).map((r) => `${r.key} ${r.inside.toFixed(1)} (${r.hairs})`).join(', ')}`);
console.log(`moustache above the upper lip edge, mm: rest ${rows[0]!.moustache.toFixed(1)}, worst ${by((r) => r.moustache).map((r) => `${r.key} ${r.moustache.toFixed(1)}`).join(', ')}`);
if (rows.some((r) => r.inside > 1)) process.exitCode = 1;
