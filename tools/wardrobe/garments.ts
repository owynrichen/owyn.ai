// The garments (docs/art/wardrobe.md), in layers over the body's T-shirt surface: every one is that surface (and the skin of
// the arms below its sleeves) cut to shape and moved out by its layer's distance, with collars, lapels and trim of its own.
// Face mm. Weights come from the nearest point of the body, so a garment moves as the body does.
import { BONES, type fit, type V } from './fit.ts';
import { add, clip, compact, cross, dot, ellipsoid, flip, front, grid, len, lerp, loops, merge, mul, normals, norm, offset, relax, resample, rim, smooth, sub, tube, weld, type Field, type Mesh } from './geo.ts';
import { hex, type Part } from './glb.ts';
import { clown } from './clown.ts';

type Fit = Awaited<ReturnType<typeof fit>>;

/** how far the body's shirt is from the skin (tools/blender/body_build.py) */
const CLOTH = 7;

/** the suit as built, in face mm (angles in degrees): held against the references by the build's test */
export const measured: Record<string, number> = {};
/** how much of the shirt collar shows above the jacket's behind, the widest of the lapel, the scarf's room over the jacket */
const SHOWS = 13, LAPEL = 72, CLEAR = 5;

export function garments(f: Fit): Record<string, Part[]> {
  const shirt = f.shirt;
  const torso = weld({ P: shirt.P, F: shirt.F.filter((t) => t.every((i) => f.band[i]! < 0.5)) });
  const upper = (w: number[]) => w[BONES.indexOf('upperarm.L')]! + w[BONES.indexOf('upperarm.R')]!;
  const cx = f.boneAt.chest![0];
  const arms = weld(compact({ P: f.skin.P, F: f.skin.F.filter((t) => t.every((i) => Math.abs(f.skin.P[i]![0] - cx) > 160 && upper(f.skin.W[i]!) > 0.35)) }));

  // ---- the neck: its axis, and how far the skin reaches from it, so collars stay outside
  const axis = (y: number): V => [cx, y, -95];
  const around = new Map<number, number>();
  const bin = (p: V) => Math.round((Math.atan2(p[0] - cx, p[2] + 95) / (2 * Math.PI)) * 48 + 48) % 48;
  for (const p of [...f.head.P, ...f.skin.P]) {
    if (p[1] > -105 || p[1] < -200 || Math.abs(p[0] - cx) > 100) continue;
    const k = bin(p) * 100 + Math.round(-p[1] / 8);
    around.set(k, Math.max(around.get(k) ?? 0, Math.hypot(p[0] - cx, p[2] + 95)));
  }
  const neckR = (p: V) => Math.max(0, ...[-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => around.get(((bin(p) + i + 48) % 48) * 100 + Math.round(-p[1] / 8) + j) ?? 0)));
  const outside = (p: V, gap: number): V => {
    const r = Math.hypot(p[0] - cx, p[2] + 95), want = neckR(p) + gap;
    return r >= want || r === 0 ? p : [cx + ((p[0] - cx) * want) / r, p[1], -95 + ((p[2] + 95) * want) / r];
  };

  /** < 1 inside the neck hole of a crew neck (tools/blender/body_build.py) */
  const collar = (p: V) => {
    const d = sub(p, [cx, -122, -106]);
    const low = 40 + 32 * smooth(-45, 45, d[2]);
    return Math.hypot(d[0] / 73, Math.min(d[1], 0) / low, d[2] / 122);
  };

  /** a layer: the torso and arms cut where `cut` > 0, moved out `layer` mm, edges turned in */
  const layer = (out: number, cut: Field, neck = 1.02, sleeves = true) => {
    const body = offset(clip(torso, (p) => Math.min((collar(p) - neck) * 60, cut(p))), out);
    const sleeve = sleeves ? offset(clip(arms, cut), CLOTH + out - 1.8) : { P: [], F: [] };
    return { body, all: rim(merge(body, sleeve), 3), n: normals(body) };
  };

  /** the neck hole of a layer, evenly spaced, going round from the front */
  const neckLoop = (body: Mesh, count = 72) => {
    const tops = loops(body).map((l) => l.map((i) => body.P[i]!)).filter((l) => l.length > 8);
    const loop = tops.sort((a, b) => b.reduce((s, p) => s + p[1], 0) / b.length - a.reduce((s, p) => s + p[1], 0) / a.length)[0]!;
    const angle = (p: V) => Math.atan2(p[0] - cx, p[2] + 95);
    const even = resample(loop, 4 * count);
    even.sort((a, b) => angle(a) - angle(b));
    const smoothed = even.map((_, i) => mul([-6, -3, 0, 3, 6].reduce((s, d) => add(s, even[(i + d + even.length) % even.length]!), [0, 0, 0] as V), 1 / 5));
    const first = smoothed.findIndex((p) => angle(p) >= 0);
    return resample([...smoothed.slice(first), ...smoothed.slice(0, first)], count);
  };

  /** a point of the front of `m`, `lift` mm out along the surface's normal */
  const on = (m: Mesh, n: V[], x: number, y: number, lift: number): V => {
    // (through an opening the ray would meet the back: then a little to the side, and only then further down)
    for (let dy = 0; dy < 200; dy += 4)
      for (let out = 0; out <= (dy ? 0 : 24); out += 4) {
        const hit = front(m, n, cx + x + (x < 0 ? -out : out), y - dy);
        if (hit && hit.p[2] > -120) return add(hit.p, mul(hit.n, lift));
      }
    return [cx + x, y, 0];
  };

  /** a stand collar round the neck hole, `up` high; `gap`: radians left open at the front */
  const stand = (loop: V[], up: number, gap = 0, flare = -2) => {
    const n = loop.length;
    const rows = [[-6, 2.5], [0, 3], [0.55, 2.5 + flare / 2], [1, 2 + flare]].map(([h, o]) =>
      loop.map((p) => {
        const radial = norm([p[0] - cx, 0, p[2] + 95]);
        const q = add(p, add(mul(radial, o!), [0, h! < 0 ? h! : h! * up, 0]));
        return outside(q, 3.5);
      }),
    );
    const m = grid(rows.map((r) => [...r, r[0]!]), false);
    const open = (i: number) => Math.abs(Math.atan2(m.P[i]![0] - cx, m.P[i]![2] + 95)) < gap;
    const cut = compact({ P: m.P, F: m.F.filter((t) => !t.some((i) => open(i % (rows.length * (n + 1))))) });
    return rim(cut, 2.5);
  };

  /** a turned-down collar lying on the layer below, its points `points` mm long at the front */
  const turned = (base: ReturnType<typeof layer>, loop: V[], up: number, width: number, points: number, gap: number) => {
    const at = (p: V) => Math.atan2(p[0] - cx, p[2] + 95);
    const fold = loop.map((p) => outside(add(p, add(mul(norm([p[0] - cx, 0, p[2] + 95]), 3), [0, up, 0])), 4));
    const edge = loop.map((p) => {
      const t = Math.abs(at(p)), long = width + points * Math.max(0, 1 - Math.abs(t - 0.45) / 0.4);
      const radial = norm([p[0] - cx, 0, p[2] + 95]);
      const q = add(p, add(mul(radial, width * 0.7), [0, -long * (0.35 + 0.65 * Math.max(Math.cos(t), 0)), 0]));
      let best = base.body.P[0]!, i0 = 0;
      base.body.P.forEach((s, i) => len(sub(s, q)) < len(sub(best, q)) && ((best = s), (i0 = i)));
      // on the surface: the nearest point's plane, then out
      const nr = base.n[i0]!, d = (q[0] - best[0]) * nr[0] + (q[1] - best[1]) * nr[1] + (q[2] - best[2]) * nr[2];
      return add(sub(q, mul(nr, d)), mul(nr, 4));
    });
    const mid = fold.map((p, i) => add(lerp(p, edge[i]!, 0.4), mul(norm([p[0] - cx, 0, p[2] + 95]), 4)));
    const rows = [loop.map((p) => outside(add(p, [0, -3, 0]), 3)), fold, mid, edge].map((r) => [...r, r[0]!]);
    const m = grid(rows);
    const open = (i: number) => i >= rows[0]!.length && Math.abs(at(m.P[i]!)) < gap;
    return rim(compact({ P: m.P, F: m.F.filter((t) => !t.some(open)) }), 2);
  };

  /** the front opening: half width by height (mm), from nothing at `low` to `wide` at the neck */
  const opening = (low: number, wide: number, slope = 1): Field => (p) => {
    if (p[2] < -120 || p[1] < low) return 100;
    return Math.abs(p[0] - cx) - wide * Math.min((p[1] - low) / (-170 - low), 1) ** slope;
  };

  /** strips along both sides of the opening, lying on the layer: lapels */
  const lapels = (base: ReturnType<typeof layer>, low: number, wide: number, broad: number, notch: boolean) => {
    const side = (s: number) => {
      const rows = Array.from({ length: 26 }, (_, i) => {
        const t = i / 25, y = low + (-158 - low) * t;
        const inner = wide * Math.min((y - low) / (-170 - low), 1) - 2;
        let w = 3 + broad * Math.sin((Math.PI / 2) * Math.min(t / 0.8, 1));
        if (notch && t > 0.74 && t < 0.86) w *= 0.62;
        if (t > 0.86) w *= 1 - 3 * (t - 0.86);
        return Array.from({ length: 5 }, (_, k) => on(base.body, base.n, s * Math.max(inner + (w * k) / 4, 1), y, k === 0 || k === 4 ? 2.5 : 4.5));
      });
      const m = grid(rows);
      return rim(s > 0 ? m : { P: m.P, F: m.F.map(([a, b, c]) => [a, c, b] as [number, number, number]) }, 2);
    };
    return merge(side(1), side(-1));
  };

  const disc = (p: V, r: number, deep = r * 0.5) => ellipsoid(p, [r, r, deep], 8);
  const buttons = (base: ReturnType<typeof layer>, x: number, ys: number[], r: number, lift: number) => merge(...ys.map((y) => disc(on(base.body, base.n, x, y, lift), r)));
  /** a ribbon down the front at x(t), of half width w(t) */
  const ribbon = (base: ReturnType<typeof layer>, y0: number, y1: number, x: (t: number) => number, w: (t: number) => number, lift: number, steps = 30, round = 1.5) => {
    const rows = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps, y = y0 + (y1 - y0) * t;
      return [-1, -0.5, 0, 0.5, 1].map((u) => on(base.body, base.n, x(t) + u * w(t), y, lift + round * (1 - u * u)));
    });
    return rim(grid(rows), 2.5);
  };
  /** bumps along the normals: fur, wool, wear */
  const bumpy = (m: Mesh, size: number, by: number): Mesh => offset(m, (p) => size * (Math.sin(p[0] * by + Math.sin(p[1] * by * 0.7)) * Math.sin(p[1] * by * 1.3 + p[2] * by) * 0.8 + Math.sin(p[2] * by * 2.3 + p[0]) * 0.4), 0);
  const split = (m: Mesh): Mesh => {
    const P = [...m.P], mid = new Map<string, number>();
    const half = (a: number, b: number) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      return mid.get(k) ?? (mid.set(k, P.push(lerp(P[a]!, P[b]!, 0.5)) - 1), mid.get(k)!);
    };
    const F = m.F.flatMap(([a, b, c]) => {
      const x = half(a, b), y = half(b, c), z = half(c, a);
      return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]] as [number, number, number][];
    });
    return { P, F };
  };

  // ---- the weights: of the nearest point of the body
  const source = [...shirt.P.map((p, i) => [p, shirt.W[i]!] as const), ...f.skin.P.map((p, i) => [p, f.skin.W[i]!] as const).filter(([p]) => p[1] < -150)];
  const weigh = (m: Mesh) =>
    m.P.map((p) => {
      let best = source[0]!, d = Infinity;
      for (const s of source) {
        const e = (s[0][0] - p[0]) ** 2 + (s[0][1] - p[1]) ** 2 + (s[0][2] - p[2]) ** 2;
        if (e < d) [best, d] = [s, e];
      }
      return best[1];
    });
  const part = (name: string, mesh: Mesh, colour: string, rough: number, metal = 0): Part => ({ name, mesh, colour: hex(colour), rough, metal, W: weigh(mesh) });
  const out: Record<string, Part[]> = {};

  /** `m` kept only where `cut` > 0, with no sleeves: an inner layer is built only where it shows, so it can't fight the one over it */
  const under = (out: number, cut: Field) => layer(out, cut, 1.0, false);
  /** how far inside the V of `low`..`wide` a point is, widened by `margin`; all round the neck above the chest */
  const inV = (low: number, wide: number, margin: number, slope = 1): Field => (p) =>
    Math.max(p[2] < -120 ? -1 : wide * Math.min(Math.max((p[1] - low) / (-170 - low), 0), 1) ** slope + margin - Math.abs(p[0] - cx), (1.4 - collar(p)) * 100);

  /** the neck loop's point at an angle round the neck (0 = front, + to his left) */
  const neckAt = (loop: V[], a: number) => {
    const off = (p: V) => Math.abs(Math.atan2(Math.sin(Math.atan2(p[0] - cx, p[2] + 95) - a), Math.cos(Math.atan2(p[0] - cx, p[2] + 95) - a)));
    return loop.reduce((best, p) => (off(p) < off(best) ? p : best));
  };
  // ---- the neck's own surface, ray by ray from its axis, so a collar fits this neck and no other (docs/art/wardrobe.md,
  // "Suit measurements")
  const NECK_Z = -105;
  const near = ([[f.head.P, f.head.F], [f.skin.P, f.skin.F]] as const).flatMap(([P, F]) =>
    F.map((t) => t.map((i) => P[i]!) as [V, V, V]).filter((t) => t.some((p) => p[1] > -215 && p[1] < -80 && Math.abs(p[0] - cx) < 160)));
  const reach = (a: number, y: number) => {
    const dx = Math.sin(a), dz = Math.cos(a);
    let best = 0;
    for (const [A, B, C] of near) {
      if ((A[1] < y && B[1] < y && C[1] < y) || (A[1] > y && B[1] > y && C[1] > y)) continue;
      // the triangle's edge points at this height, then where the ray crosses the line between them
      const cut: [number, number][] = [];
      for (const [p, q] of [[A, B], [B, C], [C, A]] as const) if (p[1] > y !== q[1] > y) {
        const k = (y - p[1]) / (q[1] - p[1]);
        cut.push([p[0] + (q[0] - p[0]) * k - cx, p[2] + (q[2] - p[2]) * k - NECK_Z]);
      }
      if (cut.length < 2) continue;
      const [[ax, az], [bx, bz]] = cut as [[number, number], [number, number]];
      // t * d = a + u * e
      const ex = bx - ax, ez = bz - az, det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-9) continue;
      const t = (ax * ez - az * ex) / det, u = (ax * dz - az * dx) / det;
      if (u >= 0 && u <= 1 && t > best && t < 135) best = t;
    }
    return best;
  };
  const seen = new Map<string, number>();
  /** the neck's radius at angle `a` (0 = front) and height `y`, evened out round and up the neck but never inside the skin */
  const radius = (a: number, y: number) => {
    const key = `${a.toFixed(3)},${y.toFixed(1)}`;
    let r = seen.get(key);
    if (r === undefined) {
      // (where the skin under the T-shirt is gone, the last of it above)
      for (let up = 4; up <= 40 && !reach(a, y); up += 4) y += 4;
      const around = [-0.24, -0.12, 0, 0.12, 0.24].flatMap((d) => [-5, 0, 5].map((e) => reach(a + d, y + e))).filter((v) => v > 0);
      seen.set(key, (r = around.length ? Math.max(reach(a, y), around.reduce((t, v) => t + v, 0) / around.length) : 65));
    }
    return r;
  };
  /** `gap` mm off the neck */
  const hug = (a: number, y: number, gap: number): V => {
    const r = radius(a, y) + gap;
    return [cx + Math.sin(a) * r, y, NECK_Z + Math.cos(a) * r];
  };
  // the collar line: low at the throat, high at the nape, with the band taller behind
  const COLLAR = { front: -172, back: -132, standFront: 17, standBack: 32, gap: 3.5, point: 64 };
  const rise = (a: number) => (1 - Math.cos(a)) / 2;
  const collarFoot = (a: number) => COLLAR.front + (COLLAR.back - COLLAR.front) * rise(a);
  const standTall = (a: number) => COLLAR.standFront + (COLLAR.standBack - COLLAR.standFront) * rise(a);
  const out_ = (p: V, by: number, up = 0): V => add(p, add(mul(norm([p[0] - cx, 0, p[2] + 95]), by), [0, up, 0]));
  /** the shirt's collar band on the collar line, open `gap` radians each side of the front, and the yoke down to `loop` */
  const band = (loop: V[], gap: number) => {
    const angles = Array.from({ length: 73 }, (_, i) => gap + ((2 * Math.PI - 2 * gap) * i) / 72);
    const stand = [0, 0.5, 1].map((k) => angles.map((a) => hug(a, collarFoot(a) + k * standTall(a), COLLAR.gap - 0.5 * k)));
    const yoke = [0, 0.33, 0.67].map((k) => angles.map((a, i) => {
      const from = neckAt(loop, a), y = from[1] + (stand[0]![i]![1] - from[1]) * k;
      const r0 = Math.hypot(from[0] - cx, from[2] - NECK_Z), r1 = radius(a, collarFoot(a)) + COLLAR.gap;
      const r = Math.max(r0 + (r1 - r0) * k, k > 0 ? radius(a, y) + 2 : r0);
      return [cx + Math.sin(a) * r, y, NECK_Z + Math.cos(a) * r] as V;
    }));
    return rim(grid([...yoke, ...stand]), 2);
  };
  /** collar leaves turned down from `fold` to `edge` (both by t: 0 = front, 1 = middle of the back), one per side */
  const leaves = (fold: (t: number, s: number) => V, edge: (t: number, s: number) => V, swell: number, steps = 50) =>
    merge(...[1, -1].map((s) => {
      const at = Array.from({ length: steps + 1 }, (_, i) => i / steps);
      const a = at.map((t) => fold(t, s)), b = at.map((t) => edge(t, s));
      const rows = [0, 0.3, 0.65, 1].map((k) => a.map((p, i) => {
        const q = lerp(p, b[i]!, k);
        return add(out_(q, swell * Math.sin(Math.PI * k) * 0.5), [0, 0, swell * Math.sin(Math.PI * k) * 0.5]);
      }));
      const m = grid(rows);
      return rim(s > 0 ? m : flip(m), 2.2);
    }));
  /** piecewise linear through points by t */
  const through = (keys: [number, V][], t: number): V => {
    const i = keys.findIndex(([k]) => k >= t);
    if (i <= 0) return keys[i < 0 ? keys.length - 1 : 0]![1];
    const [a, p] = keys[i - 1]!, [b, q] = keys[i]!;
    return lerp(p, q, (t - a) / (b - a));
  };

  const record = (shirt: { gap: number; top: number; fold: (t: number, s: number) => V; edge: (t: number, s: number) => V }, tie: { knotWide: number; knotTall: number }) => {
    const round = (gap: number) => {
      const p = Array.from({ length: 144 }, (_, i) => hug((2 * Math.PI * i) / 144, collarFoot((2 * Math.PI * i) / 144), gap));
      return p.reduce((t, a, i) => t + len(sub(p[(i + 1) % p.length]!, a)), 0);
    };
    const tip = shirt.edge(0.2, 1), front = shirt.edge(0, 1);
    // the silhouette from the front, three quarters and the side: the collar's width over the neck's at the same heights
    const silhouette = (yaw: number) => {
      const across = (p: V) => (p[0] - cx) * Math.cos(yaw) - (p[2] - NECK_Z) * Math.sin(yaw);
      const span = (p: V[]) => Math.max(...p.map(across)) - Math.min(...p.map(across));
      const turns = Array.from({ length: 72 }, (_, i) => (2 * Math.PI * i) / 72);
      const collar = [1, -1].flatMap((s) => Array.from({ length: 21 }, (_, i) => [shirt.fold(i / 20, s), ...(i / 20 >= 0.5 ? [shirt.edge(i / 20, s)] : [])]).flat());
      return span(collar) / span(turns.map((a) => hug(a, collarFoot(a) + standTall(a) / 2, 0)));
    };
    Object.assign(measured, {
      neck: round(0), collarBand: round(COLLAR.gap), easeAllRound: COLLAR.gap,
      standFront: COLLAR.standFront, standBack: COLLAR.standBack,
      pointLength: len(sub(tip, front)), spread: (2 * Math.atan2(tip[0] - front[0], front[1] - tip[1]) * 180) / Math.PI,
      showsAboveJacket: SHOWS, lapel: LAPEL, ...tie,
      silhouetteFront: silhouette(0), silhouetteThreeQuarter: silhouette(Math.PI / 4), silhouetteSide: silhouette(Math.PI / 2),
    });
  };
  // ---- the dress shirt: a point collar on its band, fitted to the neck; a placket where no tie covers it
  const dressShirt = (tie: boolean) => {
    const full = layer(1.5, () => 100, 1.0, false);
    const shown = under(1.5, inV(-365, 74, 34));
    const loop = neckLoop(full.body);
    const gap = tie ? 0.06 : 0.22;
    const top = collarFoot(gap) + standTall(gap), angle = (t: number) => gap + t * (Math.PI - gap);
    const fold = (t: number, s: number) => hug(s * angle(t), collarFoot(angle(t)) + standTall(angle(t)) + 0.5, COLLAR.gap + 1.5);
    // behind, the leaf comes down over the band
    const ring = (t: number, s: number) => hug(s * angle(t), collarFoot(angle(t)) - 4, 8.5);
    // the points: their length and the spread between them as the references give them
    const spread = tie ? 0.56 : 0.66;
    const tipX = (tie ? 7 : 17) + COLLAR.point * Math.sin(spread), tipY = top - COLLAR.point * Math.cos(spread);
    const edge = (t: number, s: number) =>
      // (round the back by angle: straight lines between a few points would cut through the neck)
      t >= 0.52 ? ring(t, s) : through([
        [0, [cx + s * (tie ? 7 : 17), top - 1, hug(s * gap, top, COLLAR.gap + 3)[2]]],
        [0.2, [cx + s * tipX, tipY, on(full.body, full.n, s * tipX, tipY, 8)[2]]],
        [0.38, hug(s * 1.15, collarFoot(1.15) - 6, 13)],
        [0.52, ring(0.52, s)],
      ], t);
    // the stitched edge of each leaf: what draws a white collar on a white shirt
    const lines = merge(...[1, -1].map((s) => tube(Array.from({ length: 41 }, (_, i) => add(edge((0.52 * i) / 40, s), [0, 0, 1])), 1.1, 6)));
    return { full, shown, loop, top, lines, fold, edge, gap, mesh: merge(shown.all, band(loop, gap), leaves(fold, edge, 2.5, 60), ...(tie ? [] : [ribbon(full, COLLAR.front - 6, -450, () => 0, () => 9, 1.4)])) };
  };
  {
    const closed = dressShirt(true), open = dressShirt(false);
    out['shirt-dress'] = [part('linen:dress-shirt', closed.mesh, '#e4e9f1', 0.75), part('plain:collar-stitch', closed.lines, '#9aa6b8', 0.8)];
    out['shirt-open'] = [
      part('linen:dress-shirt', open.mesh, '#e4e9f1', 0.75),
      part('plain:collar-stitch', open.lines, '#9aa6b8', 0.8),
      part('plain:pearl-buttons', buttons(open.full, 0, [-226, -266, -306, -346], 4, 4), '#c9cbd0', 0.35),
    ];
    // ---- the tie: a double Windsor seated in the collar (wide, symmetric, triangular), a dimple, the blade widening down
    const { full, top: bandTop, gap } = closed;
    const top = bandTop - 1, tall = 44, knotFoot = top - tall, wide = 46;
    const zTop = hug(gap, bandTop, COLLAR.gap)[2] - 4, zFoot = on(full.body, full.n, 0, knotFoot, 7)[2];
    const knot = grid(Array.from({ length: 12 }, (_, i) => {
      const v = (i - 1) / 10, k = Math.max(v, 0);
      const half = wide / 2 - (wide / 2 - 10) * k ** 1.15 - (v < 0 ? 4 : 0);
      return Array.from({ length: 17 }, (_, c): V => {
        const u = c / 8 - 1;
        const deep = 9 * (1 - Math.abs(u) ** 4) * (v < 0 ? 0.2 : v > 0.95 ? 0.75 : 1);
        return [cx + u * half, top - tall * k + (v < 0 ? -2 : -3 * u * u * (1 - k)), zTop + (zFoot - zTop) * k + deep];
      });
    }));
    const foot = -456;
    const blade = grid(Array.from({ length: 49 }, (_, i) => {
      const t = i / 48, y = knotFoot + 8 + (foot - knotFoot - 8) * t;
      const half = 9 + 26 * t ** 0.9, dimple = 4 * Math.exp(-(((knotFoot - y - 16) / 34) ** 2));
      return Array.from({ length: 13 }, (_, c): V => {
        const u = c / 6 - 1;
        const at = on(full.body, full.n, u * half, Math.min(y, knotFoot - 2), 0);
        return [cx + u * half, y, at[2] + 4.5 + 2 * (1 - u * u) - dimple * Math.exp(-((u / 0.3) ** 2)) + 2.5 * (1 - smooth(0, 0.12, t))];
      });
    }));
    record(closed, { knotWide: wide, knotTall: tall });
    out['tie'] = [part('silk:tie', merge(knot, rim(blade, 2)), '#6a1a28', 0.42)];
  }
  // the flannel shows only in the field jacket's opening, and is built only there
  const work = under(2.5, inV(-420, 56, 30, 0.6));
  {
    const loop = neckLoop(work.body);
    const front = opening(-250, 30);
    const shown = rim(clip(work.body, front), 2);
    out['shirt-flannel'] = [part('flannel:check-shirt', merge(shown, ribbon(work, -255, -450, () => 0, () => 10, 1.5)), '#6e3a30', 0.95)];
  }
  // ---- jackets and coats
  {
    // a tailored body over the torso: the T-shirt's surface smoothed (never inwards) so it hangs, not clings, with padded
    // shoulders, and sleeves with a little fold
    let draped = torso;
    for (let pass = 0; pass < 6; pass++) {
      const soft = relax(draped, 10, 0.6), softN = normals(soft);
      draped = { P: soft.P.map((p, i) => add(p, mul(softN[i]!, Math.max(0, dot(sub(torso.P[i]!, p), softN[i]!))))), F: torso.F };
    }
    const pad = (p: V) => smooth(90, 175, Math.abs(p[0] - cx)) * smooth(-300, -235, p[1]);
    const low = -368, wide = 74;
    const cut = opening(low, wide);
    const cutBody = offset(clip(draped, (p) => Math.min((collar(p) - 1.03) * 60, cut(p))), (p) => 11 + 5 * pad(p), 3);
    // a jacket's shoulder: the line runs on out from the neck and the upper arm's swell is pressed in
    const tailor = (m: Mesh): Mesh => ({
      P: m.P.map((p): V => {
        const dx = p[0] - cx, a = Math.abs(dx), high = smooth(-390, -280, p[1]);
        return [cx + Math.sign(dx) * (a - 0.3 * high * Math.max(a - 225, 0)), p[1] + 9 * smooth(95, 165, a) * smooth(255, 200, a) * smooth(-290, -235, p[1]), p[2]];
      }),
      F: m.F,
    });
    const shoulder = tailor(cutBody);
    const hem = Math.min(...torso.P.filter((p) => Math.abs(p[0] - cx) > 215).map((p) => p[1]));
    const sleeves = tailor(bumpy(offset(clip(arms, (p) => hem + 22 - p[1]), CLOTH + 12, 8), 1.6, 0.075));
    const suit = { body: shoulder, all: rim(merge(shoulder, sleeves), 3), n: normals(shoulder) };

    // notched lapels: rolled strips along the V, widest at their peak, cut in at the notch below the collar
    const widths: [number, number][] = [[low, 1], [-335, 28], [-300, 47], [-266, 62], [-238, LAPEL], [-222, 40], [-206, 58], [-192, 40], [-180, 26]];
    const lapel = (s: number) => {
      const rows = widths.flatMap(([y, w], i) => {
        const next = widths[i + 1];
        return (next ? [0, 0.34, 0.67] : [0]).map((k) => {
          const yy = y + ((next?.[0] ?? y) - y) * k, ww = w + ((next?.[1] ?? w) - w) * k;
          const inner = wide * Math.min((yy - low) / (-170 - low), 1) - 3;
          return [[0, 3], [0.14, 9], [0.34, 11], [0.62, 9], [0.86, 8], [1, 6]].map(([u, lift]) => on(suit.body, suit.n, s * Math.max(inner + ww * u!, 1), yy, lift!));
        });
      });
      const m = grid(rows);
      // the stitched edge, which draws the lapel's outline and notch
      return { face: rim(s > 0 ? m : flip(m), 5), seam: tube(rows.map((r) => r.at(-1)!), 1.6, 6) };
    };
    const [left, right] = [lapel(1), lapel(-1)];
    // the collar behind, from the gorge round the neck
    const loop = neckLoop(suit.body);
    // from the top of each lapel back round the neck, a finger's width below the shirt's collar
    // it hugs the shirt's collar from outside, lower by what of that should show, and folds down onto the shoulders
    const jacketTop = (a: number) => collarFoot(a) + standTall(a) - SHOWS;
    const down = (a: number, s: number): V => {
      const from = out_(neckAt(loop, s * a), 7, 4), r = Math.max(Math.hypot(from[0] - cx, from[2] - NECK_Z), radius(s * a, from[1]) + 30);
      return [cx + Math.sin(s * a) * r, from[1], NECK_Z + Math.cos(s * a) * r];
    };
    // from the top of each lapel (its last row) round to the middle of the back
    const turn = (t: number) => 1.4 + ((t - 0.3) / 0.7) * (Math.PI - 1.4);
    const coatFold = (t: number, s: number): V => hug(s * turn(t), jacketTop(turn(t)), 12);
    const coatEdge = (t: number, s: number): V => down(turn(t), s);
    const gorge = (s: number, x: number) => on(suit.body, suit.n, s * x, -180, 7);
    const coatCollar = leaves(
      (t, s) => (t >= 0.3 ? coatFold(t, s) : lerp(gorge(s, wide - 3), coatFold(0.3, s), t / 0.3)),
      (t, s) => (t >= 0.3 ? coatEdge(t, s) : lerp(gorge(s, wide + 23), coatEdge(0.3, s), t / 0.3)),
      3,
    );
    // closes the back: from the collar's fold down to the jacket's own neck line, under the leaf
    const behind = Array.from({ length: 49 }, (_, i) => -1.2 - ((2 * Math.PI - 2.4) * i) / 48).map((a) => -a);
    const yoke = rim(grid([
      behind.map((a) => hug(a, jacketTop(Math.acos(Math.cos(a))) - 3, 10)),
      behind.map((a) => down(Math.acos(Math.cos(a)), Math.sign(Math.sin(a)) || 1)),
      behind.map((a) => neckAt(loop, a)),
    ]), 2);
    const flap = (x: number, y0: number, y1: number, w: number) => ribbon(suit, y0, y1, () => x, () => w, 3.5, 6, 1);
    out['jacket-suit'] = [
      part('hopsack:suit', merge(suit.all, coatCollar, yoke, flap(122, -424, -446, 36), flap(-122, -424, -446, 36), flap(122, -290, -299, 27)), '#2c3850', 0.88),
      part('hopsack:lapels', merge(left.face, right.face), '#3a4a68', 0.72),
      part('plain:seams', merge(left.seam, right.seam), '#141a28', 0.8),
      part('plain:suit-buttons', merge(buttons(suit, 5, [low - 6], 8.5, 4), buttons(suit, 5, [-420], 8.5, 4)), '#151821', 0.35),
      part('linen:pocket-square', ribbon(suit, -281, -291, () => 122, () => 18, 3, 3, 0.5), '#e8e8e6', 0.8),
    ];
  }
  {
    const over = layer(6, opening(-470, 52, 0.35), 1.1);
    const loop = neckLoop(over.body);
    out['overshirt'] = [
      part('denim:overshirt', merge(over.all, turned(over, loop, 10, 20, 16, 0.75), lapels(over, -470, 46, 10, false), ribbon(over, -268, -275, () => 112, () => 40, 2.5, 2), ribbon(over, -268, -275, () => -112, () => 40, 2.5, 2)), '#3d5573', 0.95),
      part('metal:snaps', merge(buttons(over, 112, [-271], 5, 5), buttons(over, -112, [-271], 5, 5)), '#8a8d92', 0.35, 1),
    ];
  }
  {
    const jacket = layer(10, opening(-235, 26), 1.12);
    const loop = neckLoop(jacket.body);
    // the sheepskin collar: turned down, broad at the back, two pointed ends on the chest
    const angle = (t: number) => 0.42 + t * (Math.PI - 0.42);
    const ring = (t: number, s: number, by: number, up: number) => outside(out_(neckAt(loop, s * angle(t)), by, up), by + 4);
    const fur = bumpy(split(leaves(
      (t, s) => ring(t, s, 8, 12 + 10 * smooth(0, 0.6, t)),
      (t, s) => through([[0, on(jacket.body, jacket.n, s * 46, -212, 13)], [0.18, on(jacket.body, jacket.n, s * 100, -250, 12)], [0.4, on(jacket.body, jacket.n, s * 106, -196, 12)], [0.62, ring(0.62, s, 40, -12)], [0.8, ring(0.8, s, 40, -14)], [1, ring(1, s, 40, -16)]], t),
      9,
    )), 2.6, 0.55);
    out['jacket-flight'] = [
      part('leather:flight', merge(jacket.all, ribbon(jacket, -238, -450, () => 0, () => 7, 2), ribbon(jacket, -300, -306, () => 108, () => 38, 2.5, 3), ribbon(jacket, -300, -306, () => -108, () => 38, 2.5, 3)), '#4a2a17', 0.55),
      part('fur:shearling', fur, '#cdb892', 1),
      part('metal:zip', merge(ribbon(jacket, -236, -450, () => 0, () => 2.2, 5, 40, 0.3), disc(on(jacket.body, jacket.n, 0, -241, 8), 5)), '#b7a983', 0.35, 1),
    ];
  }
  const field = layer(11, opening(-420, 56, 0.6), 1.13);
  {
    const loop = neckLoop(field.body);
    // no collar: the scarf lies where it would be, and two layers that close together fight for depth
    const worn = bumpy(field.all, 1.3, 0.09);
    out['jacket-field'] = [
      part('canvas:field', merge(worn, ribbon(field, -296, -306, () => 125, () => 36, 4, 3), ribbon(field, -296, -306, () => -125, () => 36, 4, 3)), '#4b4a33', 0.98),
      part('canvas:patch', ribbon(field, -330, -384, () => -104, () => 26, 5, 6), '#5b4630', 1),
    ];
  }
  // ---- scarf
  {
    const base = layer(3, () => 100, 1.0, false);
    const loop = neckLoop(base.body);
    const round = (lift: number, spread: number, turn: number) =>
      loop.map((p, i) => outside(add(p, add(mul(norm([p[0] - cx, 0, p[2] + 95]), spread + 3 * Math.sin((i / loop.length) * 9 + turn)), [0, lift + 4 * Math.sin((i / loop.length) * 2 * Math.PI * 2 + turn), 0])), 15));
    const folds = (turn: number) => (t: number) => 11.5 + 3 * Math.sin(t * 19 + turn) + 1.5 * Math.sin(t * 47 + 2 * turn);
    const wraps = merge(tube(round(8, 9, 0), folds(0), 12, true), tube(round(-9, 17, 2.2), folds(2), 12, true));
    const fringe = (x: number, y: number, half: number) => merge(...Array.from({ length: 9 }, (_, i) => {
      const at = x + half * (i / 4 - 1);
      return tube([on(outer.body, outer.n, at, y + 2, 14), on(outer.body, outer.n, at + 1.5 * Math.sin(i * 2.3), y - 20, 13)], 1.8, 5);
    }));
    // the ends lie on whatever is outermost there: the jacket, or the shirt in its opening
    const both = merge(field.body, work.body), outer = { body: both, n: normals(both), all: both };
    const end = (x0: number, x1: number, y1: number, lift: number) => ribbon(outer, -178, y1, (t) => x0 + (x1 - x0) * t, (t) => 17 + 8 * t, lift, 40, 5);
    // every point of it stands off the jacket (and its bumps) along the jacket's normal; the shirt is far below that
    const over = normals(field.body);
    const off = (m: Mesh): Mesh => ({
      P: m.P.map((p) => {
        let near = 0;
        field.body.P.forEach((q, i) => len(sub(p, q)) < len(sub(p, field.body.P[near]!)) && (near = i));
        const n = over[near]!, to = sub(p, field.body.P[near]!), d = dot(to, n);
        return d < CLEAR && len(to) < 40 ? add(p, mul(n, CLEAR - d)) : p;
      }),
      F: m.F,
    });
    out['scarf'] = [part('knit:scarf', off(merge(bumpy(split(wraps), 1.1, 0.5), end(17, 46, -385, 12), end(-16, -30, -318, 12), fringe(46, -385, 25), fringe(-30, -318, 25))), '#77705f', 1)];
  }
  // ---- period: the black doublet and its white falling band
  {
    const doublet = layer(6, () => 100, 1.04);
    const loop = neckLoop(doublet.body);
    const top = (x: number, z: number) => Math.max(...doublet.body.P.filter((p) => Math.abs(p[0] - x) < 14 && Math.abs(p[2] - z) < 14).map((p) => p[1]), -1e3);
    const wing = (s: number) => {
      const path = Array.from({ length: 15 }, (_, i) => {
        const z = -200 + 190 * (i / 14), x = cx + s * (212 + 10 * Math.sin((Math.PI * i) / 14));
        const y = top(x, z);
        return (y > -900 ? [x, y + 3, z] : on(doublet.body, doublet.n, x - cx, -285, 3)) as V;
      });
      return tube(resample(path, 24, false), (t) => 4 + 9 * Math.sin(Math.PI * t), 10);
    };
    out['doublet'] = [
      part('velvet:doublet', merge(doublet.all, stand(loop, 13), wing(1), wing(-1), ribbon(doublet, -196, -450, () => 0, () => 11, 1.5)), '#0d0c0e', 0.85),
      part('silk:doublet-buttons', buttons(doublet, 0, Array.from({ length: 11 }, (_, i) => -204 - 23 * i), 5.5, 5), '#1b191c', 0.35),
    ];
    // lies on the doublet from the neck outward, wider over the shoulders, parted in front
    const band = clip(torso, (p) => Math.min((collar(p) - 1) * 60, (1.62 + 0.2 * smooth(30, 110, Math.abs(p[0] - cx)) - collar(p)) * 60, p[2] > -110 ? Math.abs(p[0] - cx) - 2.5 - Math.max(-p[1] - 190, 0) * 0.35 : 100));
    const flat = rim(offset(split(band), 11), 3);
    out['falling-band'] = [part('linen:falling-band', merge(flat, stand(loop, 17, 0.12, 4)), '#e9e4d6', 0.7)];
  }
  // ---- the state portrait: coat, then the mantle with its ermine
  {
    const coat = layer(7, () => 100, 1.04);
    const loop = neckLoop(coat.body);
    const braid = (x: number) => tube(Array.from({ length: 40 }, (_, i) => on(coat.body, coat.n, x + 2.5 * Math.sin(i * 2.1), -190 - 6.6 * i, 2.5)), 3.2, 6);
    out['coat-royal'] = [
      part('velvet:state-coat', merge(coat.all, stand(loop, 18, 0.1)), '#131f4a', 0.8),
      part('metal:gold-braid', merge(braid(15), braid(-15), braid(44), braid(-44), buttons(coat, 29, Array.from({ length: 8 }, (_, i) => -206 - 32 * i), 6.5, 4), tube([...stand(loop, 18, 0.1).P.filter((p) => p[1] > -170)].length > 3 ? resample(loop.map((p) => outside(add(p, add(mul(norm([p[0] - cx, 0, p[2] + 95]), 3), [0, 18, 0])), 6)), 72) : loop, 2.6, 6, true)), '#b98f3a', 0.35, 1),
      part('linen:cravat', merge(...[0, 1, 2, 3].map((i) => bumpy(split(ellipsoid(on(coat.body, coat.n, 0, -184 - 17 * i, 6), [24 - 3 * i, 13, 9], 10)), 2.2, 0.45))), '#ece8dc', 0.8),
    ];
    const open = (p: V) => (p[2] > -100 ? Math.abs(p[0] - cx) - 82 - Math.max(-p[1] - 180, 0) * 0.28 : 100);
    const mantle = layer(21, open, 1.3, true);
    const cape = offset(split(clip(torso, (p) => Math.min((collar(p) - 1.12) * 60, (2.55 - collar(p) + 0.25 * smooth(60, 150, Math.abs(p[0] - cx))) * 60, open(p) + 14))), 27);
    const fur = bumpy(rim(cape, 8), 1.8, 0.45);
    const edge = (s: number) => tube(Array.from({ length: 30 }, (_, i) => {
      const y = -215 - 8 * i;
      return on(mantle.body, mantle.n, s * (92 + Math.max(-y - 180, 0) * 0.28), y, 5);
    }), 12, 10);
    const trim = bumpy(merge(edge(1), edge(-1)), 1.8, 0.45);
    // the ermine tails: small dark tufts, evenly over the cape
    const n = normals(cape);
    const spots: V[] = [];
    const tails: Mesh[] = [];
    cape.P.forEach((p, i) => {
      if (p[2] < -130 || spots.some((q) => len(sub(p, q)) < 34)) return;
      spots.push(p);
      const out = n[i]!, down = norm(sub([0, -1, 0], mul(out, -out[1]))), side = norm(cross(down, out));
      const c = add(p, mul(out, 3.5));
      const leaf = ellipsoid([0, 0, 0], [3, 8.5, 2.6], 6);
      tails.push({ F: leaf.F, P: leaf.P.map((q) => add(c, add(add(mul(side, q[0] * (1 - q[1] / 16)), mul(down, -q[1])), mul(out, q[2])))) });
    });
    out['mantle-ermine'] = [
      part('velvet:mantle', mantle.all, '#6d0b14', 0.8),
      part('fur:ermine', merge(fur, trim), '#e9e5da', 1),
      part('fur:ermine-tails', merge(...tails), '#0c0a0a', 0.9),
      part('metal:mantle-clasp', merge(tube([on(mantle.body, mantle.n, 90, -218, 14), on(coat.body, coat.n, 45, -252, 12), on(coat.body, coat.n, 0, -262, 12), on(coat.body, coat.n, -45, -252, 12), on(mantle.body, mantle.n, -90, -218, 14)], 4.5, 8), disc(on(mantle.body, mantle.n, 90, -218, 16), 15), disc(on(mantle.body, mantle.n, -90, -218, 16), 15)), '#c9a045', 0.3, 1),
    ];
  }
  Object.assign(out, clown({ layer, neckLoop, outside, bumpy, part, on, axis: cx }));
  return out;
}
