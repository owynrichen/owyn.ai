// Does a layer come through the one over it? Both are drawn into a depth picture from an angle; wherever the camera sees the
// front of the covering layer, the layer under it must be farther away.
import { cross, dot, norm, sub, type Mesh } from './geo.ts';
import type { V } from './fit.ts';

/** share of the pixels `over` shows its front in where `under` is nearer; angles in degrees, `cell` mm a pixel */
export function through(under: Mesh, over: Mesh, yaw: number, pitch = 0, cell = 1) {
  const a = (yaw * Math.PI) / 180, b = (pitch * Math.PI) / 180;
  const to: V = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
  const right: V = [Math.cos(a), 0, -Math.sin(a)], up = cross(to, right);
  const draw = (m: Mesh, facing: boolean) => {
    const depth = new Map<number, [number, boolean]>();
    for (const t of m.F) {
      const [p, q, r] = t.map((i) => m.P[i]!) as [V, V, V];
      const front = dot(norm(cross(sub(q, p), sub(r, p))), to) > 0.05;
      const [A, B, C] = [p, q, r].map((v) => [dot(v, right) / cell, dot(v, up) / cell, dot(v, to)] as V) as [V, V, V];
      const d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
      if (Math.abs(d) < 1e-9) continue;
      for (let y = Math.ceil(Math.min(A[1], B[1], C[1])); y <= Math.max(A[1], B[1], C[1]); y++)
        for (let x = Math.ceil(Math.min(A[0], B[0], C[0])); x <= Math.max(A[0], B[0], C[0]); x++) {
          const u = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / d, v = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / d;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const z = u * A[2] + v * B[2] + (1 - u - v) * C[2], k = y * 100_000 + x;
          if (!depth.has(k) || z > depth.get(k)![0]) depth.set(k, [z, !facing || front]);
        }
    }
    return depth;
  };
  const o = draw(over, true), u = draw(under, false);
  let seen = 0, bad = 0;
  for (const [k, [z, front]] of o) {
    if (!front) continue;
    seen++;
    // (much nearer is another part of him in front, as the near shoulder is from the side)
    const over_ = (u.get(k)?.[0] ?? -Infinity) - z;
    if (over_ > 0.3 && over_ < 25) bad++;
  }
  return seen ? bad / seen : 0;
}
