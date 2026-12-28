// Where two garments would fight for depth: points of one lying on, and along, a face of the other (nearly in its plane).
import { cross, dot, len, norm, sub, type Mesh } from './geo.ts';
import type { V } from './fit.ts';

/** share of `a`'s faces whose middle lies within `gap` mm of a face of `b` that runs the same way */
export function fighting(a: Mesh, b: Mesh, gap = 1.5) {
  const faces = b.F.map((t) => {
    const [p, q, r] = t.map((i) => b.P[i]!) as [V, V, V];
    return { p, q, r, n: norm(cross(sub(q, p), sub(r, p))) };
  });
  const inside = (x: V, f: (typeof faces)[number]) => ([[f.p, f.q], [f.q, f.r], [f.r, f.p]] as const).every(([u, v]) => dot(cross(sub(v, u), sub(x, u)), f.n) >= 0);
  let near = 0;
  for (const t of a.F) {
    const [p, q, r] = t.map((i) => a.P[i]!) as [V, V, V];
    const m: V = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3];
    const n = norm(cross(sub(q, p), sub(r, p)));
    if (faces.some((f) => len(sub(m, f.p)) < 90 && Math.abs(dot(n, f.n)) > 0.9 && Math.abs(dot(sub(m, f.p), f.n)) < gap && inside(sub(m, [f.n[0] * dot(sub(m, f.p), f.n), f.n[1] * dot(sub(m, f.p), f.n), f.n[2] * dot(sub(m, f.p), f.n)]), f))) near++;
  }
  return near / a.F.length;
}
