// Does one part of him go into another? Points of one mesh against the nearest point of the other: behind its surface is inside
// it. Used on every scene's pose through time (src/test/scene-poses.test.ts). Face mm.
import { cross, dot, norm, sub, type Mesh } from '../wardrobe/geo.ts';
import type { V } from '../wardrobe/fit.ts';

/** points further from any of the other mesh's than this aren't looked at: legs are some 140 mm thick */
const REACH = 70;

/** A mesh's points in cells of `size` mm, with the way out at each. */
export class Skin {
  private readonly cells = new Map<string, number[]>();
  private readonly out: V[];
  constructor(readonly mesh: Mesh, private readonly size = 25) {
    // (points of one place share their normal: the clothes' seams are split)
    const at = new Map<string, V>(), key = (p: V) => p.map((v) => v.toFixed(1)).join();
    for (const t of mesh.F) {
      const n = cross(sub(mesh.P[t[1]]!, mesh.P[t[0]]!), sub(mesh.P[t[2]]!, mesh.P[t[0]]!));
      for (const i of t) {
        const k = key(mesh.P[i]!), s = at.get(k);
        if (s) for (const j of [0, 1, 2] as const) s[j] += n[j];
        else at.set(k, [...n]);
      }
    }
    this.out = mesh.P.map((p) => norm(at.get(key(p)) ?? [0, 0, 0]));
    for (const i of new Set(mesh.F.flat())) {
      const k = this.cell(mesh.P[i]!).join();
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    }
  }

  private cell(p: V): V {
    return p.map((v) => Math.floor(v / this.size)) as V;
  }

  /** how far `p` is out of the surface, mm (inside: below nothing); null when it is nowhere near */
  height(p: V, reach = REACH): number | null {
    return this.near(p, reach)?.height ?? null;
  }

  /** `height`, and the point of the mesh it is measured from */
  near(p: V, reach = REACH): { height: number; i: number } | null {
    const [x, y, z] = this.cell(p), rings = Math.ceil(reach / this.size);
    let best = -1, d = reach * reach;
    for (let r = 0; r <= rings; r++) {
      // (a nearer one may still be a ring further out)
      if (best >= 0 && ((r - 1) * this.size) ** 2 > d) break;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== r) continue;
        for (const n of this.cells.get(`${x + i},${y + j},${z + k}`) ?? []) {
          const q = this.mesh.P[n]!, e = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
          if (e < d) [best, d] = [n, e];
        }
      }
    }
    return best < 0 ? null : { height: dot(sub(p, this.mesh.P[best]!), this.out[best]!), i: best };
  }
}

/** a mesh with no edge longer than `most` mm: furniture is made of large faces, and `Skin` looks at corners */
export function fine(m: Mesh, most = 15): Mesh {
  const P = [...m.P], F: Mesh['F'] = [], mid = new Map<string, number>(), todo = [...m.F];
  for (let t = todo.pop(); t; t = todo.pop()) {
    const [a, b, c] = t, long = [[a, b], [b, c], [c, a]].map(([i, j]) => Math.hypot(...sub(P[i!]!, P[j!]!)));
    const k = long.indexOf(Math.max(...long));
    if (long[k]! <= most) {
      F.push(t);
      continue;
    }
    // the longest edge in two
    const [i, j, l] = [t[k]!, t[(k + 1) % 3]!, t[(k + 2) % 3]!], id = i < j ? `${i},${j}` : `${j},${i}`;
    let h = mid.get(id);
    if (h === undefined) mid.set(id, (h = P.push(P[i]!.map((v, n) => (v + P[j]![n]!) / 2) as V) - 1));
    todo.push([i, h, l], [h, j, l]);
  }
  return { P, F };
}

/** how deep the deepest of `points` is in `skin`, mm; 0: none is */
export const deepest = (points: V[], skin: Skin) => points.reduce((most, p) => Math.max(most, -(skin.height(p) ?? 0)), 0);

/** the part of a mesh whose points `keep` takes, for `Skin` and `deepest` */
export function part(m: Mesh, keep: (i: number) => boolean): Mesh {
  return { P: m.P, F: m.F.filter((t) => t.every(keep)) };
}

/** the most a joint's path changes its speed from one frame to the next, mm: an arm that is moved, not thrown, stays under a few */
export const jump = (path: V[]) =>
  Math.max(0, ...path.slice(2).map((p, i) => Math.hypot(...p.map((v, k) => v - 2 * path[i + 1]![k]! + path[i]![k]!))));
