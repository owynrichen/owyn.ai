// A head's shape keys as pulls (src/facepulls.ts), in numbers: where each pulls, which way, how far and how wide, and
// what a smile does to the mouth's corner. Face mm: 60 between the eyes; out = away from the midline.
// Usage: npx tsx tools/lipsync/pulls.ts <head.glb> [pulls.json]
//        npx tsx tools/lipsync/pulls.ts compare <head.glb> <pulls.json> <baked.glb>
//     the largest difference, per key, between the client's change and the one tools/blender/face_pulls.py baked
import * as THREE from 'three';
import { HeadPulls } from '../../src/facepulls.ts';
import { loadMeshes, readPulls, worldDelta, worldPos } from './geom.ts';

const args = process.argv.slice(2);
const rootOf = (m: Map<string, THREE.Mesh>) => {
  let o: THREE.Object3D = m.get('head')!;
  while (o.parent) o = o.parent;
  return o;
};
const f = (v: number, d = 1) => v.toFixed(d);

if (args[0] === 'compare') {
  const [, from, pulls, baked] = args as [string, string, string, string];
  const a = await loadMeshes(from, pulls), b = await loadMeshes(baked), plain = await loadMeshes(from);
  for (const [name, m] of a) {
    const other = b.get(name), was = plain.get(name)!;
    if (!m.morphTargetDictionary || !other) continue;
    // the export may order vertices differently: match them by place
    const p = worldPos(m), q = worldPos(other);
    const cell = (x: number, y: number, z: number) => `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < q.length / 3; i++) {
      const k = cell(q[3 * i]!, q[3 * i + 1]!, q[3 * i + 2]!);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
    const match = Array.from({ length: p.length / 3 }, (_, i) => {
      let [best, at] = [Infinity, -1];
      const [x, y, z] = [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!];
      for (const dx of [-0.002, 0, 0.002]) for (const dy of [-0.002, 0, 0.002]) for (const dz of [-0.002, 0, 0.002])
        for (const j of grid.get(cell(x + dx, y + dy, z + dz)) ?? []) {
          const r = Math.hypot(q[3 * j]! - x, q[3 * j + 1]! - y, q[3 * j + 2]! - z);
          if (r < best) [best, at] = [r, j];
        }
      return best < 1e-4 ? at : -1;
    });
    const lost = match.filter((j) => j < 0).length;
    const rows: string[] = [];
    let others = 0;
    for (const k of Object.keys(m.morphTargetDictionary)) {
      const [x, y, z] = [worldDelta(m, k)!, worldDelta(other, k), worldDelta(was, k)!];
      let [far, moved] = [0, 0];
      match.forEach((j, i) => {
        moved = Math.max(moved, Math.hypot(...[0, 1, 2].map((c) => x[3 * i + c]! - z[3 * i + c]!)));
        if (j >= 0) far = Math.max(far, Math.hypot(...[0, 1, 2].map((c) => x[3 * i + c]! - (y ? y[3 * j + c]! : 0))));
      });
      if (moved > 1e-5) rows.push(`${k} changed ${f(moved * 1000)} mm, bake differs by ${f(far * 1000, 3)}`);
      else others = Math.max(others, far);
    }
    console.log(`${name} (${lost} of ${match.length} vertices unmatched): unchanged keys differ by ${f(others * 1000, 3)} mm at most${rows.length ? '\n  ' + rows.join('\n  ') : ''}`);
  }
} else {
  const [file, pulls] = args as [string, string?];
  const pullsOf = HeadPulls.of(rootOf(await loadMeshes(file)))!;
  if (pulls) pullsOf.set(readPulls(pulls));
  const { face } = pullsOf;
  console.table(Object.fromEntries(pullsOf.keys().map((k) => {
    const h = pullsOf.now(k)!;
    return [k, { out: f(Math.abs(h.at[0])), up: f(h.at[1]), fwd: f(h.at[2]), 'angle°': f(h.angle, 0), mm: f(h.mm), 'wide mm': f(h.sigma) }];
  })));
  // the corner: the outermost lip vertices that touch the other lip or stay with it
  const lip = pullsOf.delta('lipClosed') ?? pullsOf.delta('mouthPucker')!;
  const idx = Array.from({ length: face.p.length / 3 }, (_, i) => i).filter((i) => Math.hypot(lip[3 * i]!, lip[3 * i + 1]!, lip[3 * i + 2]!) > 0.2);
  for (const [side, s] of [['Left', 1], ['Right', -1]] as const) {
    const far = Math.max(...idx.map((i) => s * face.p[3 * i]!));
    for (const [what, from, to] of [['corner', 0, 2], ['3-6 mm inside it', 3, 6], ['lip middle', far - 4, far + 4]] as const) {
      const on = idx.filter((i) => far - s * face.p[3 * i]! >= from && far - s * face.p[3 * i]! <= to);
      const d = pullsOf.delta(`mouthSmile${side}`, true)!;
      const [x, y, z] = [0, 1, 2].map((k) => on.reduce((a, i) => a + d[3 * i + k]!, 0) / on.length) as [number, number, number];
      console.log(`mouthSmile${side}, ${what}: ${f(s * x)} out, ${f(y)} up, ${f(-z)} back; ${f((Math.atan2(y, s * x) * 180) / Math.PI, 0)}° from the front, ${f((Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI, 0)}° along the face`);
    }
  }
}
