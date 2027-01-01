// The hair cards' flow field (src/hair.ts): plain data in and out, only typed arrays across, so that a worker can work it out
// (src/hair-flow.worker.ts). At load it is half a second of a phone's main thread.
import * as THREE from 'three';

/** the parts of a buffer attribute that are read */
export interface Points {
  count: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
}
/** positions and UVs of a card mesh as plain arrays (itemSize 3 and 2), its triangles and the averaging radius */
export type FlowInput = { pos: Float32Array; uv: Float32Array; index: Uint32Array; r: number };

const norm = (v: Float64Array) => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  v[0] = v[0]! / l; v[1] = v[1]! / l; v[2] = v[2]! / l;
  return v;
};

/** Each card's own direction, then the average over its neighbours: 3 numbers per vertex. */
export function flowField({ pos, uv, index, r }: FlowInput): Float32Array {
  const n = pos.length / 3;
  const own = new Float32Array(3 * n);
  const e = new Float64Array(3);
  for (let t = 0; t < index.length; t += 3) {
    const i0 = index[t]!, i1 = index[t + 1]!, i2 = index[t + 2]!;
    const s1 = uv[2 * i1]! - uv[2 * i0]!, s2 = uv[2 * i2]! - uv[2 * i0]!;
    const t1 = uv[2 * i1 + 1]! - uv[2 * i0 + 1]!, t2 = uv[2 * i2 + 1]! - uv[2 * i0 + 1]!;
    const det = t1 * s2 - t2 * s1;
    if (Math.abs(det) < 1e-12) continue;
    // d(position)/d(v); along the card is 1 - fract(4v), so root -> tip is -d/dv
    for (let k = 0; k < 3; k++) e[k] = -((pos[3 * i1 + k]! - pos[3 * i0 + k]!) * s2 - (pos[3 * i2 + k]! - pos[3 * i0 + k]!) * s1) / det;
    norm(e);
    for (const i of [i0, i1, i2]) for (let k = 0; k < 3; k++) own[3 * i + k] = own[3 * i + k]! + e[k]!;
  }
  const at = (a: Float32Array, size: number): Points => ({ count: n, getX: (i) => a[size * i]!, getY: (i) => a[size * i + 1]!, getZ: (i) => a[size * i + 2]! });
  return smoothFlow(at(pos, 3), at(uv, 2), own, r);
}

/**
 * Each scalp vertex's direction averaged over the vertices within `r` of it (gaussian weight); brows and lashes keep
 * their own. Tens of millions of pairs on a full head, at load: plain arrays, the vertices laid out cell by cell, and
 * each pair met once (half of a cell's neighbours), which took this from seconds to a few hundred ms.
 */
export function smoothFlow(pos: Points, uv: Points, own: Float32Array, r: number) {
  const n = pos.count;
  const flow = new Float32Array(3 * n);
  const grid = new Map<string, { x: number; y: number; z: number; list: number[] }>();
  for (let i = 0; i < n; i++) {
    if (uv.getX(i) >= 0.875) continue;
    const x = Math.floor(pos.getX(i) / r), y = Math.floor(pos.getY(i) / r), z = Math.floor(pos.getZ(i) / r);
    const k = `${x},${y},${z}`;
    (grid.get(k) ?? grid.set(k, { x, y, z, list: [] }).get(k)!).list.push(i);
  }
  const cells = [...grid.values()];
  const start = new Map<object, number>();
  let m = 0;
  for (const c of cells) {
    start.set(c, m);
    m += c.list.length;
  }
  const at = new Float64Array(3 * m), dir = new Float64Array(3 * m), sum = new Float64Array(3 * m);
  const index = new Uint32Array(m);
  let w = 0;
  for (const c of cells)
    for (const i of c.list) {
      at[3 * w] = pos.getX(i), at[3 * w + 1] = pos.getY(i), at[3 * w + 2] = pos.getZ(i);
      for (let k = 0; k < 3; k++) sum[3 * w + k] = dir[3 * w + k] = own[3 * i + k]!; // itself, weight 1
      index[w++] = i;
    }
  const r2 = r * r, fall = -3 / r2;
  for (const c of cells) {
    const from = start.get(c)!, to = from + c.list.length;
    for (let dx = 0; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      // this cell and the 13 "after" it; the other 13 meet this one from their side
      if (!dx && (dy < 0 || (!dy && dz < 0))) continue;
      const d = !dx && !dy && !dz ? c : grid.get(`${c.x + dx},${c.y + dy},${c.z + dz}`);
      if (!d) continue;
      const first = start.get(d)!, end = first + d.list.length;
      for (let i = from; i < to; i++) {
        const a = 3 * i, x = at[a]!, y = at[a + 1]!, z = at[a + 2]!, ox = dir[a]!, oy = dir[a + 1]!, oz = dir[a + 2]!;
        let fx = 0, fy = 0, fz = 0;
        for (let j = d === c ? i + 1 : first; j < end; j++) {
          const b = 3 * j, ex = at[b]! - x, ey = at[b + 1]! - y, ez = at[b + 2]! - z;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 > r2) continue;
          const weight = Math.exp(fall * d2);
          fx += weight * dir[b]!;
          fy += weight * dir[b + 1]!;
          fz += weight * dir[b + 2]!;
          sum[b] = sum[b]! + weight * ox;
          sum[b + 1] = sum[b + 1]! + weight * oy;
          sum[b + 2] = sum[b + 2]! + weight * oz;
        }
        sum[a] = sum[a]! + fx;
        sum[a + 1] = sum[a + 1]! + fy;
        sum[a + 2] = sum[a + 2]! + fz;
      }
    }
  }
  const f = new Float64Array(3);
  const put = (i: number, from: ArrayLike<number>, k: number) => {
    f[0] = from[k]!; f[1] = from[k + 1]!; f[2] = from[k + 2]!;
    flow.set(norm(f), 3 * i);
  };
  for (let i = 0; i < n; i++) if (uv.getX(i) >= 0.875) put(i, own, 3 * i);
  for (let v = 0; v < m; v++) {
    const i = index[v]!;
    if (Math.hypot(sum[3 * v]!, sum[3 * v + 1]!, sum[3 * v + 2]!) > 1e-6) put(i, sum, 3 * v);
    else put(i, own, 3 * i);
  }
  return flow;
}

/** What `flowField` needs of a card mesh, or null where there is nothing to do. */
export function flowInput(g: THREE.BufferGeometry): FlowInput | null {
  const pos = g.getAttribute('position'), uv = g.getAttribute('uv'), idx = g.index;
  if (!uv || !idx || g.getAttribute('hairFlow')) return null;
  const p = new Float32Array(3 * pos.count), t = new Float32Array(2 * pos.count);
  for (let i = 0; i < pos.count; i++) {
    p[3 * i] = pos.getX(i), p[3 * i + 1] = pos.getY(i), p[3 * i + 2] = pos.getZ(i);
    t[2 * i] = uv.getX(i), t[2 * i + 1] = uv.getY(i);
  }
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3());
  return { pos: p, uv: t, index: Uint32Array.from(idx.array), r: 0.05 * Math.max(size.x, size.y, size.z) }; // ~8 mm on the scalp
}

/**
 * Smooth strand-flow field as a `hairFlow` vertex attribute (mesh space, root -> tip). Each card's own direction
 * (from the gradient of the along-card UV over its triangles) varies ~17° from its neighbours' (median, a7), far more
 * than the R lobe's width, so a per-card tangent gives every card its own highlight: the flakes. Averaging the card
 * directions over a few mm of neighbours gives a field that is continuous across cards; brows and lashes keep their
 * own direction.
 */
export function addFlow(g: THREE.BufferGeometry) {
  const input = flowInput(g);
  if (input) g.setAttribute('hairFlow', new THREE.BufferAttribute(flowField(input), 3));
}

/** As addFlow for many meshes at once, in a worker where there is one; whatever it leaves out, addFlow does. */
export async function addFlowOffThread(geometries: THREE.BufferGeometry[]) {
  if (typeof Worker === 'undefined') return;
  const jobs = geometries.flatMap((g) => {
    const input = flowInput(g);
    return input ? [{ g, input }] : [];
  });
  if (!jobs.length) return;
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL('./hair-flow.worker.ts', import.meta.url), { type: 'module' });
    const w = worker;
    const flows = await new Promise<Float32Array[]>((resolve, reject) => {
      const slow = setTimeout(() => reject(new Error('no answer')), 10_000);
      w.onmessage = (e: MessageEvent<Float32Array[]>) => (clearTimeout(slow), resolve(e.data));
      w.onerror = (e) => (clearTimeout(slow), reject(new Error(e.message)));
      w.postMessage(jobs.map((j) => j.input), jobs.flatMap((j) => [j.input.pos.buffer, j.input.uv.buffer, j.input.index.buffer] as ArrayBuffer[]));
    });
    jobs.forEach(({ g }, i) => g.setAttribute('hairFlow', new THREE.BufferAttribute(flows[i] as Float32Array<ArrayBuffer>, 3)));
  } catch (err) {
    console.info('hair flow worker:', (err as Error)?.message ?? err);
  } finally {
    worker?.terminate();
  }
}
