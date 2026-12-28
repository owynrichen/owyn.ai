// Small mesh toolbox for the wardrobe build (face mm): cutting, offsetting, ribbons, tubes and projection.
import type { Surf, Tri, V } from './fit.ts';

export type Mesh = Surf;
export type Field = (p: V) => number;

export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V): V => mul(a, 1 / (len(a) || 1));
export const lerp = (a: V, b: V, t: number): V => add(a, mul(sub(b, a), t));
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** points at the same place become one */
export function weld(m: Mesh): Mesh {
  const seen = new Map<string, number>(), P: V[] = [];
  const of = m.P.map((p) => {
    const k = p.map((v) => Math.round(v * 50)).join();
    let i = seen.get(k);
    if (i === undefined) seen.set(k, (i = P.push(p) - 1));
    return i;
  });
  const F = m.F.map((t) => t.map((i) => of[i]!) as Tri).filter(([a, b, c]) => a !== b && b !== c && c !== a);
  return { P, F };
}

export function merge(...list: Mesh[]): Mesh {
  const P: V[] = [], F: Tri[] = [];
  for (const m of list) {
    const at = P.length;
    P.push(...m.P);
    F.push(...m.F.map((t) => t.map((i) => i + at) as Tri));
  }
  return { P, F };
}

export function normals(m: Mesh): V[] {
  const n: V[] = m.P.map(() => [0, 0, 0]);
  for (const t of m.F) {
    const f = cross(sub(m.P[t[1]]!, m.P[t[0]]!), sub(m.P[t[2]]!, m.P[t[0]]!));
    for (const i of t) n[i] = add(n[i]!, f);
  }
  return n.map(norm);
}

/** the part where f > 0, cut along the level line */
export function clip(m: Mesh, f: Field): Mesh {
  const P = [...m.P], v = m.P.map(f), F: Tri[] = [], cut = new Map<string, number>();
  const at = (a: number, b: number) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    let i = cut.get(k);
    if (i === undefined) cut.set(k, (i = P.push(lerp(P[a]!, P[b]!, -v[a]! / (v[b]! - v[a]!))) - 1));
    return i;
  };
  for (const t of m.F) {
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = t[k]!, b = t[(k + 1) % 3]!;
      if (v[a]! > 0) poly.push(a);
      if (v[a]! > 0 !== v[b]! > 0) poly.push(at(a, b));
    }
    for (let k = 1; k + 1 < poly.length; k++) F.push([poly[0]!, poly[k]!, poly[k + 1]!]);
  }
  return compact({ P, F });
}

export function compact(m: Mesh): Mesh {
  const to = new Map<number, number>(), P: V[] = [];
  const F = m.F.map((t) => t.map((i) => to.get(i) ?? (to.set(i, P.length), P.push(m.P[i]!) - 1)) as Tri);
  return { P, F };
}

/** open edges as ordered loops of point indices */
export function loops(m: Mesh): number[][] {
  const uses = new Map<string, [number, number, number]>();
  for (const t of m.F)
    for (let k = 0; k < 3; k++) {
      const a = t[k]!, b = t[(k + 1) % 3]!, id = a < b ? `${a},${b}` : `${b},${a}`;
      const e = uses.get(id);
      if (e) e[2]++;
      else uses.set(id, [a, b, 1]);
    }
  const next = new Map<number, number[]>();
  for (const [a, b, n] of uses.values()) {
    if (n !== 1) continue;
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  const seen = new Set<number>(), out: number[][] = [];
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const l = [s];
    seen.add(s);
    for (;;) {
      const n = next.get(l.at(-1)!)!.find((k) => !seen.has(k));
      if (n === undefined) break;
      seen.add(n);
      l.push(n);
    }
    out.push(l);
  }
  return out;
}

/** each point a part `k` of the way to its neighbours' middle, `rounds` times; open edges stay */
export function relax(m: Mesh, rounds: number, k = 0.5): Mesh {
  const near: Set<number>[] = m.P.map(() => new Set());
  for (const t of m.F) for (let i = 0; i < 3; i++) (near[t[i]!]!.add(t[(i + 1) % 3]!), near[t[(i + 1) % 3]!]!.add(t[i]!));
  const hold = new Set(loops(m).flat());
  let P = m.P;
  for (let r = 0; r < rounds; r++)
    P = P.map((p, i) => {
      if (hold.has(i) || !near[i]!.size) return p;
      let s: V = [0, 0, 0];
      for (const j of near[i]!) s = add(s, P[j]!);
      return lerp(p, mul(s, 1 / near[i]!.size), k);
    });
  return { P, F: m.F };
}

/** moved along its (smoothed) normals by `d` mm (or a field of mm) */
export function offset(m: Mesh, d: number | Field, soften = 2): Mesh {
  const n = normals(relax(m, soften));
  return { P: m.P.map((p, i) => add(p, mul(n[i]!, typeof d === 'number' ? d : d(p)))), F: m.F };
}

/** a narrow strip inward from every open edge, so a garment's edge has a thickness */
export function rim(m: Mesh, depth: number): Mesh {
  const n = normals(m), F: Tri[] = [...m.F];
  const edge = new Set<string>();
  for (const t of m.F) for (let k = 0; k < 3; k++) edge.add(`${t[k]},${t[(k + 1) % 3]}`);
  const inner = new Map<number, number>();
  const all = [...m.P];
  const to = (i: number) => inner.get(i) ?? (inner.set(i, all.push(sub(m.P[i]!, mul(n[i]!, depth))) - 1), inner.get(i)!);
  for (const t of m.F)
    for (let k = 0; k < 3; k++) {
      const a = t[k]!, b = t[(k + 1) % 3]!;
      if (edge.has(`${b},${a}`)) continue;
      F.push([b, a, to(a)], [b, to(a), to(b)]);
    }
  return compact({ P: all, F });
}

/** a sheet given a thickness: its own face, the back `depth` mm behind it, and the edges between */
export function solid(m: Mesh, depth: number): Mesh {
  const n = normals(m), at = m.P.length;
  const P = [...m.P, ...m.P.map((p, i) => sub(p, mul(n[i]!, depth)))];
  const F: Tri[] = [...m.F, ...m.F.map(([a, b, c]) => [a + at, c + at, b + at] as Tri)];
  const edge = new Set(m.F.flatMap((t) => [0, 1, 2].map((k) => `${t[k]},${t[(k + 1) % 3]}`)));
  for (const t of m.F)
    for (let k = 0; k < 3; k++) {
      const a = t[k]!, b = t[(k + 1) % 3]!;
      if (!edge.has(`${b},${a}`)) F.push([b, a, a + at], [b, a + at, b + at]);
    }
  return compact({ P, F });
}

/** a grid of points (rows x columns) as triangles; `closed`: the columns go round */
export function grid(rows: V[][], closed = false): Mesh {
  const w = rows[0]!.length, F: Tri[] = [];
  for (let r = 0; r + 1 < rows.length; r++)
    for (let c = 0; c + (closed ? 0 : 1) < w; c++) {
      const a = r * w + c, b = r * w + ((c + 1) % w), d = a + w, e = b + w;
      F.push([a, b, e], [a, e, d]);
    }
  return { P: rows.flat(), F };
}

/** a tube of radius r (a number, or by 0..1 along) through the points */
export function tube(path: V[], r: number | ((t: number) => number), sides = 8, closed = false): Mesh {
  const n = path.length;
  const rings: V[][] = [];
  let up: V = [0, 1, 0];
  for (let i = 0; i < n; i++) {
    const t = norm(sub(path[closed ? (i + 1) % n : Math.min(i + 1, n - 1)]!, path[closed ? (i + n - 1) % n : Math.max(i - 1, 0)]!));
    if (Math.abs(dot(t, up)) > 0.95) up = [0, 0, 1];
    const u = norm(sub(up, mul(t, dot(up, t)))), v = cross(t, u);
    up = u;
    const rr = typeof r === 'number' ? r : r(i / (n - 1));
    rings.push(Array.from({ length: sides }, (_, k) => {
      const a = (2 * Math.PI * k) / sides;
      return add(path[i]!, add(mul(u, rr * Math.cos(a)), mul(v, rr * Math.sin(a))));
    }));
  }
  if (closed) rings.push(rings[0]!);
  return outward(grid(rings, true), path);
}

/** turns a surface so that its normals point away from the middle of its spine */
function outward(m: Mesh, path: V[]): Mesh {
  const mid = mul(path.reduce(add, [0, 0, 0] as V), 1 / path.length);
  const n = normals(m);
  let s = 0;
  m.P.forEach((p, i) => {
    let near = path[0]!;
    for (const q of path) if (len(sub(p, q)) < len(sub(p, near))) near = q;
    s += dot(n[i]!, sub(p, len(sub(p, near)) ? near : mid));
  });
  return s < 0 ? flip(m) : m;
}

export const flip = (m: Mesh): Mesh => ({ P: m.P, F: m.F.map(([a, b, c]) => [a, c, b] as Tri) });

export function ellipsoid(c: V, r: V, sides = 10): Mesh {
  const rows = Array.from({ length: sides + 1 }, (_, i) => {
    const t = (Math.PI * i) / sides;
    return Array.from({ length: sides }, (_, k) => {
      const a = (2 * Math.PI * k) / sides;
      return [c[0] + r[0] * Math.sin(t) * Math.cos(a), c[1] + r[1] * Math.cos(t), c[2] + r[2] * Math.sin(t) * Math.sin(a)] as V;
    });
  });
  return grid(rows, true);
}

/** closed polyline resampled to `n` points evenly by length */
export function resample(loop: V[], n: number, closed = true): V[] {
  const pts = closed ? [...loop, loop[0]!] : loop;
  const step = [0];
  for (let i = 1; i < pts.length; i++) step.push(step[i - 1]! + len(sub(pts[i]!, pts[i - 1]!)));
  const total = step.at(-1)!;
  return Array.from({ length: n }, (_, k) => {
    const at = (total * k) / (closed ? n : n - 1);
    let i = 1;
    while (i < pts.length - 1 && step[i]! < at) i++;
    return lerp(pts[i - 1]!, pts[i]!, (at - step[i - 1]!) / (step[i]! - step[i - 1]! || 1));
  });
}

/** the front-most (largest z) point of the surface straight behind (x, y), with its normal; null where there is none */
export function front(m: Mesh, n: V[], x: number, y: number): { p: V; n: V } | null {
  let best: { p: V; n: V } | null = null;
  for (const [a, b, c] of m.F) {
    const A = m.P[a]!, B = m.P[b]!, C = m.P[c]!;
    const d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / d, v = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / d, w = 1 - u - v;
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
    const z = u * A[2] + v * B[2] + w * C[2];
    if (!best || z > best.p[2]) best = { p: [x, y, z], n: norm(add(add(mul(n[a]!, u), mul(n[b]!, v)), mul(n[c]!, w))) };
  }
  return best;
}
