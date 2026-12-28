// The clown's costume (docs/art/wardrobe.md): a baggy suit in polka dots with striped cuffs and pompoms, and a ruff. Built
// with the helpers of garments.ts. His shoes would be off every framing (the body ends at the chest), so none are built.
import type { V } from './fit.ts';
import { add, cross, ellipsoid, grid, len, merge, mul, norm, normals, rim, sub, type Mesh } from './geo.ts';
import type { Part } from './glb.ts';

type Layer = { body: Mesh; all: Mesh; n: V[] };
type Tools = {
  layer: (out: number, cut: () => number, neck?: number) => Layer;
  neckLoop: (body: Mesh, count?: number) => V[];
  outside: (p: V, gap: number) => V;
  bumpy: (m: Mesh, size: number, by: number) => Mesh;
  part: (name: string, mesh: Mesh, colour: string, rough: number, metal?: number) => Part;
  on: (m: Mesh, n: V[], x: number, y: number, lift: number) => V;
  axis: number;
};

export function clown({ layer, neckLoop, outside, bumpy, part, on, axis }: Tools): Record<string, Part[]> {
  // baggy: far off the body, in folds
  const suit = layer(20, () => 100, 1.06);
  const n = normals(suit.all);
  const folds: Mesh = { F: suit.all.F, P: suit.all.P.map((p, i) => add(p, mul(n[i]!, 6 * Math.sin(p[0] * 0.06 + Math.sin(p[1] * 0.04) * 2) * Math.sin(p[1] * 0.045 + p[2] * 0.03)))) };

  // dots of three colours spread evenly over it
  const fn = normals(folds);
  const spots: V[] = [];
  const dots: Mesh[][] = [[], [], []];
  folds.P.forEach((p, i) => {
    if (p[2] < -150 || spots.some((q) => len(sub(p, q)) < 46)) return;
    const out = fn[i]!;
    // not on the turned-in edges
    if (out[0] * (p[0] - axis) + out[2] * (p[2] + 95) < 0) return;
    spots.push(p);
    const up = norm(sub([0, 1, 0], mul(out, out[1]))), side = norm(cross(up, out));
    const c = add(p, mul(out, 1.5));
    const disc = ellipsoid([0, 0, 0], [12, 12, 3], 6);
    dots[spots.length % 3]!.push({ F: disc.F, P: disc.P.map((q) => add(c, add(add(mul(side, q[0]), mul(up, q[1])), mul(out, q[2])))) });
  });

  const pompom = (y: number) => bumpy(ellipsoid(on(folds, fn, 0, y, 16), [19, 19, 17], 12), 2.5, 0.6);

  // the ruff: two rows of deep pleats round the neck
  const loop = neckLoop(suit.body, 96);
  const ruffle = (up: number, width: number, pleats: number, phase: number) => {
    const rows = [0, 0.5, 1].map((t) =>
      loop.map((p, i) => {
        const radial = norm([p[0] - axis, 0, p[2] + 95]);
        const wave = Math.sin((i / loop.length) * 2 * Math.PI * pleats + phase);
        return outside(add(p, add(mul(radial, -16 + width * t), [0, up - 26 * t * t + 11 * t * wave, 0])), 5);
      }),
    );
    return rim(grid(rows.map((r) => [...r, r[0]!])), 1.5);
  };

  return {
    'clown-suit': [
      part('canvas:clown-yellow', folds, '#f2c11d', 0.85),
      part('plain:clown-red-dots', merge(...dots[0]!), '#d3141c', 0.7),
      part('plain:clown-blue-dots', merge(...dots[1]!), '#1356c4', 0.7),
      part('plain:clown-green-dots', merge(...dots[2]!), '#12914a', 0.7),
      part('knit:clown-pompoms', merge(pompom(-235), pompom(-300), pompom(-365)), '#d3141c', 1),
    ],
    'clown-ruff': [
      part('linen:clown-ruff', ruffle(16, 66, 16, 0), '#f4f0ea', 0.75),
      part('linen:clown-ruff-under', ruffle(4, 90, 16, Math.PI), '#d3141c', 0.75),
    ],
  };
}
