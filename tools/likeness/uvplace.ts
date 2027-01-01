// Where a texel of the skin image sits on a head: what is painted on the skin moves with it when the head's shape changes. Pure.

type Attr = { getX(i: number): number; getY(i: number): number };
type Pos = Attr & { getZ(i: number): number };

/** The point showing texture place `uv`. The mouth's lining shares texels with the skin, so of several it is the one nearest `near`; null if none is within `reach` (m). */
export function placeOf(uv: [number, number], near: number[], pos: Pos, tex: Attr, index: { count: number; getX(i: number): number }, reach = 0.012): number[] | null {
  let best: number[] | null = null, d = reach;
  for (let t = 0; t < index.count; t += 3) {
    const i = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    const [a, b, c] = i.map((k) => [tex.getX(k), tex.getY(k)]) as [number[], number[], number[]];
    const det = (b[1]! - c[1]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[1]! - c[1]!);
    if (Math.abs(det) < 1e-14) continue;
    const u = ((b[1]! - c[1]!) * (uv[0] - c[0]!) + (c[0]! - b[0]!) * (uv[1] - c[1]!)) / det;
    const v = ((c[1]! - a[1]!) * (uv[0] - c[0]!) + (a[0]! - c[0]!) * (uv[1] - c[1]!)) / det;
    const w = [u, v, 1 - u - v];
    if (Math.min(...w) < -1e-3) continue;
    const p = [pos.getX, pos.getY, pos.getZ].map((get) => i.reduce((s, k, n) => s + w[n]! * get.call(pos, k), 0));
    const e = Math.hypot(...p.map((x, n) => x - near[n]!));
    if (e < d) { d = e; best = p; }
  }
  return best;
}
