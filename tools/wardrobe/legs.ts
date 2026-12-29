// Trousers, breeches, stockings, belts and shoes (docs/art/wardrobe.md, "Below the waist"), drafted on the lower-body form
// (tools/wardrobe/legs-form.glb): trousers are that surface pushed out and reshaped to a pattern's widths, shoes are lasted
// round the form's feet, so a new body needs one run. Face mm; the floor is where the form's feet stand, less the soles.
import type { Legs, V } from './fit.ts';
import { add, clip, cross, dot, ellipsoid, flip, front, grid, len, lerp, merge, mul, norm, normals, offset, relax, resample, rim, smooth, sub, tube, type Mesh } from './geo.ts';
import { hex, type Part } from './glb.ts';

/** how thick a sole is, below the form's feet: the floor */
export const SOLE = 14;
/** the trousers' waist line (the belt's top) */
export const WAIST = -568;
/** below this the legs are apart */
const CROTCH = -800;

type Keys = [number, number][];
const at = (keys: Keys, y: number) => {
  if (y >= keys[0]![0]) return keys[0]![1];
  const i = keys.findIndex(([k]) => k <= y);
  if (i < 0) return keys.at(-1)![1];
  const [a, p] = keys[i - 1]!, [b, q] = keys[i]!;
  return p + ((q - p) * (a - y)) / (a - b);
};
const bell = (x: number, mid: number, wide: number) => Math.exp(-(((x - mid) / wide) ** 2));
/** the angle between two angles */
const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** every triangle as four */
function split(m: Mesh): Mesh {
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
}

export function lowerGarments(legs: Legs): Record<string, Part[]> {
  const form = legs.form;
  const cx = legs.joints['hips']![0];
  const floor = legs.floor - SOLE;
  const knee = legs.joints['shinL']![1];
  const side = (p: V) => (p[0] > cx ? 1 : -1);

  // ---- the middle of each leg's section by height
  const mids = [1, -1].map((s) => {
    const table: V[] = [];
    for (let y = 0; y <= 200; y++) {
      const h = -10 * y;
      const near = form.P.filter((p) => side(p) === s && Math.abs(p[1] - h) < 25 && (h > legs.floor + 110 || p[2] < -40));
      const span = (k: number) => (Math.min(...near.map((p) => p[k]!)) + Math.max(...near.map((p) => p[k]!))) / 2;
      table[y] = near.length ? [span(0), h, span(2)] : table[y - 1]!;
    }
    for (let y = 200; y >= 0; y--) table[y] ??= table[y + 1]!;
    return (y: number): V => {
      const k = Math.min(Math.max(-y / 10, 0), 199.999), i = Math.floor(k);
      return lerp(table[i]!, table[i + 1]!, k - i);
    };
  });
  const mid = (s: number, y: number) => mids[s > 0 ? 0 : 1]!(y);

  // ---- weights: of the nearest point of the form, on the same leg
  // (`leg`: a piece that goes round one leg, past the middle, follows that leg all round)
  const weigh = (m: Mesh, leg?: number) =>
    m.P.map((p) => {
      let best = 0, d = Infinity;
      for (let i = 0; i < form.P.length; i++) {
        const q = form.P[i]!;
        if (p[1] < CROTCH && side(q) !== (leg ?? side(p))) continue;
        const e = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
        if (e < d) [best, d] = [i, e];
      }
      return legs.W[best]!;
    });
  const part = (name: string, mesh: Mesh, colour: string, rough: number, metal = 0): Part => ({ name, mesh, colour: hex(colour), rough, metal, W: weigh(mesh) });

  type Cut = {
    waist: number;
    /** mm off the body over the hips and seat */
    ease: number;
    /** mm the waist and belt are drawn in under a shirt that hangs over them (nobody sees that they are closer than his skin) */
    tuck?: number;
    /** the leg's own radius by height: the trousers are never narrower than the body plus `ease` */
    radius: Keys;
    /** where the leg ends, by the angle round it (0 = front) */
    hem: (a: number) => number;
    crease?: number;
    /** folds where the leg meets the shoe, at the knee */
    broken?: number;
    wrinkle?: number;
    folds?: (a: number, y: number) => number;
  };

  /** the outward distance of the cloth from the leg's middle at angle `a` */
  const leg = (c: Cut, r: number, a: number, y: number) => {
    let want = Math.max(r + c.ease, at(c.radius, y) * (1 - 0.05 * Math.abs(Math.sin(a))));
    want += (c.crease ?? 0) * (bell(turn(a, 0), 0, 0.16) + 0.7 * bell(turn(a, Math.PI), 0, 0.16)) * smooth(-840, -940, y);
    const h = y - c.hem(a), ahead = Math.max(Math.cos(a), 0), behind = Math.max(-Math.cos(a), 0);
    want += (c.broken ?? 0) * (8 * bell(h, 45, 13) * ahead - 5 * bell(h, 72, 15) * ahead + 3 * bell(h, 30, 12) * Math.sin(3 * a));
    want += (c.wrinkle ?? 0) * (3.5 * Math.sin(y * 0.11 + Math.sin(a * 2) * 1.5) * bell(y, knee, 55) * (0.3 + behind) + 1.6 * Math.sin(y * 0.05 + a * 3) * Math.sin(y * 0.021 - a * 2));
    return want + (c.folds?.(a, y) ?? 0);
  };

  /** the cloth over the form: the hips pushed out along the normals, the legs reshaped round their middles */
  const trousers = (c: Cut, fine: boolean): Mesh => {
    const low = Math.min(...[0, 0.5, 1, 1.5].map((k) => c.hem(k * Math.PI)));
    let body = clip(form, (p) => Math.min(c.waist + 40 - p[1], p[1] - low + 60));
    if (fine) body = relax(split(body), 2, 0.4);
    else body = relax(body, 1, 0.3);
    const n = normals(body);
    const P = body.P.map((p, i): V => {
      const y = p[1], s = side(p), m = mid(s, y);
      const out = add(p, mul(n[i]!, c.ease - (c.tuck ?? 0) * smooth(c.waist - 95, c.waist - 45, y)));
      const t = smooth(CROTCH + 60, CROTCH - 90, y);
      if (!t) return out;
      const dx = p[0] - m[0], dz = p[2] - m[2], r = Math.hypot(dx, dz) || 1;
      const a = Math.atan2(dx * s, dz), want = leg(c, r, a, y);
      const q: V = [m[0] + (dx / r) * want, y, m[2] + (dz / r) * want];
      const to = lerp(out, q, t);
      // the legs don't run into each other
      to[0] = s > 0 ? Math.max(to[0], cx + 2.5) : Math.min(to[0], cx - 2.5);
      return to;
    });
    // the form's knees and calves are smoothed out of the cloth
    return clip(relax({ P, F: body.F }, fine ? 4 : 1, 0.5), (p) => {
      const s = side(p), m = mid(s, p[1]);
      return Math.min(c.waist - p[1], p[1] < CROTCH - 100 ? p[1] - c.hem(Math.atan2((p[0] - m[0]) * s, p[2] - m[2])) : 100);
    });
  };

  /** a point of a leg's cloth at angle `a` (0 front, +outer side), `lift` mm out */
  const onLeg = (c: Cut, cloth: Mesh, s: number, y: number, a: number, lift: number): V => {
    const m = mid(s, y), dx = Math.sin(a) * s, dz = Math.cos(a);
    let best = 0;
    for (const t of cloth.F) {
      const [A, B, C] = t.map((i) => cloth.P[i]!) as [V, V, V];
      if ((A[1] < y && B[1] < y && C[1] < y) || (A[1] > y && B[1] > y && C[1] > y)) continue;
      if (side(A) !== s && y < CROTCH) continue;
      const cut: [number, number][] = [];
      for (const [p, q] of [[A, B], [B, C], [C, A]] as const) if (p[1] > y !== q[1] > y) {
        const k = (y - p[1]) / (q[1] - p[1]);
        cut.push([p[0] + (q[0] - p[0]) * k - m[0], p[2] + (q[2] - p[2]) * k - m[2]]);
      }
      if (cut.length < 2) continue;
      const [[ax, az], [bx, bz]] = cut as [[number, number], [number, number]];
      const ex = bx - ax, ez = bz - az, det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-9) continue;
      const t2 = (ax * ez - az * ex) / det, u = (ax * dz - az * dx) / det;
      if (u >= -1e-6 && u <= 1 + 1e-6 && t2 > best && t2 < 200) best = t2;
    }
    if (!best) best = at(c.radius, y);
    return [m[0] + dx * (best + lift), y, m[2] + dz * (best + lift)];
  };
  /** a line down both legs */
  const seam = (c: Cut, cloth: Mesh, a: number, from: number, to: (s: number) => number, r: number, lift = 0.6) =>
    merge(...[1, -1].map((s) => tube(Array.from({ length: 28 }, (_, i) => onLeg(c, cloth, s, from + ((to(s) - from) * i) / 27, a, lift)), r, 5)));

  /** the waistline on the front of the cloth */
  const belly = (cloth: Mesh, n: V[], x: number, y: number, lift: number): V => {
    const hit = front(cloth, n, cx + x, y);
    return hit ? add(hit.p, mul(hit.n, lift)) : [cx + x, y, 0];
  };
  const band = (cloth: Mesh, waist: number, tall: number, lift: number) => rim(offset(clip(cloth, (p) => p[1] - (waist - tall)), lift, 0), 2.5);
  const belt = (cloth: Mesh, waist: number, colour: string, buckle: string): Part[] => {
    const strap = band(cloth, waist - 1, 30, 3.2), n = normals(strap);
    const y = waist - 16, o = (x: number, dy: number) => belly(strap, n, x, y + dy, 2.5);
    const frame = tube([o(-22, 13), o(0, 14), o(22, 13), o(23, 0), o(22, -13), o(0, -14), o(-22, -13), o(-23, 0)], 3, 6, true);
    return [part('leather:belt', strap, colour, 0.45), part('metal:buckle', merge(frame, tube([o(-20, 0), o(4, 1.5)], 2, 5)), buckle, 0.3, 1)];
  };
  const loopsAt = (cloth: Mesh, waist: number) => {
    const n = normals(cloth);
    return merge(...[-95, -48, 48, 95].map((x) => tube([belly(cloth, n, x, waist - 1, 5), belly(cloth, n, x, waist - 18, 7), belly(cloth, n, x, waist - 36, 3)], 3.4, 5)));
  };
  const fly = (cloth: Mesh, waist: number) => {
    const n = normals(cloth);
    return tube(Array.from({ length: 12 }, (_, i) => belly(cloth, n, 11 * (1 - smooth(0.75, 1, i / 11)), waist - 34 - 17 * i, 1)), 1.2, 5);
  };

  const out: Record<string, Part[]> = {};
  /** the cloth of a pair of trousers at both levels of detail (src/wear.ts shows `_hi` or `_lo` by the tier) */
  const pair = (name: string, c: Cut, colour: string, rough: number, extra: (cloth: Mesh) => Mesh = () => ({ P: [], F: [] })) => {
    const fine = trousers(c, true), coarse = trousers(c, false);
    return { fine, parts: [part(`${name}_hi`, merge(rim(fine, 2.5), extra(fine)), colour, rough), part(`${name}_lo`, rim(coarse, 2.5), colour, rough)] };
  };

  // ---- suit trousers: a medium break over the shoe, pressed creases
  {
    const c: Cut = { waist: WAIST, ease: 5, radius: [[-880, 92], [knee, 72], [floor + 250, 66], [floor, 63]], hem: (a) => floor + 78 + 16 * Math.cos(a), crease: 5, broken: 0.8, wrinkle: 0.12 };
    const t = pair('hopsack:suit-trousers', c, '#2c3850', 0.88, (m) => merge(band(m, c.waist, 42, 1.5), loopsAt(m, c.waist), fly(m, c.waist)));
    out['trousers-suit'] = [...t.parts, part('plain:creases', merge(seam(c, t.fine, 0, -920, () => floor + 140, 0.9), seam(c, t.fine, Math.PI, -950, () => floor + 110, 0.9)), '#3a4764', 0.8), ...belt(t.fine, c.waist, '#17120f', '#c9cbd0')];
  }
  // ---- jeans: straight in the leg (no closer at the calf than at the knee), stitched seams, bunched at the ankle
  const jeansCut = (worn: number): Cut => ({ waist: WAIST - 18, ease: 4.5, tuck: 9, radius: worn ? [[-880, 86], [knee, 70], [floor + 250, 66], [floor, 62]] : [[-880, 90], [knee, 75], [floor + 250, 73], [floor, 68]], hem: (a) => floor + 72 + 12 * Math.cos(a), broken: 0.6 + worn * 0.4, wrinkle: 0.3 + worn * 0.5 });
  const stitching = (c: Cut, fine: Mesh, colour: string) =>
    part('plain:stitching', merge(seam(c, fine, Math.PI / 2, -700, (s) => floor + 90 + 0 * s, 0.9, 0.3), seam(c, fine, -Math.PI / 2, -880, () => floor + 90, 0.9, 0.3), fly(fine, c.waist)), colour, 0.8);
  {
    const c = jeansCut(0);
    const t = pair('denim:jeans', c, '#31496e', 0.95, (m) => merge(band(m, c.waist, 40, 1.6), loopsAt(m, c.waist)));
    out['jeans'] = [...t.parts, stitching(c, t.fine, '#b78a4a'), ...belt(t.fine, c.waist, '#3d2616', '#8a8d92')];
  }
  {
    const c = jeansCut(0.6);
    const t = pair('denim:jeans-worn', c, '#46566b', 0.98, (m) => merge(band(m, c.waist, 40, 1.6), loopsAt(m, c.waist)));
    const patch = rim(grid([0, 1, 2, 3, 4].map((r) => Array.from({ length: 7 }, (_, i) => onLeg(c, t.fine, 1, knee + 48 - 24 * r, -0.55 + 0.18 * i, 2.4)))), 2);
    out['jeans-worn'] = [...t.parts, stitching(c, t.fine, '#7a5f3a'), part('canvas:knee-patch', flip(patch), '#54452f', 1), ...belt(t.fine, c.waist, '#2a1c10', '#6b6459')];
  }
  {
    const c: Cut = { waist: WAIST - 12, ease: 5, tuck: 9, radius: [[-880, 90], [knee, 68], [floor + 250, 60], [floor, 57]], hem: (a) => floor + 74 + 12 * Math.cos(a), crease: 2, broken: 0.6, wrinkle: 0.2 };
    const t = pair('canvas:chinos', c, '#8b744f', 0.95, (m) => merge(band(m, c.waist, 40, 1.5), loopsAt(m, c.waist), fly(m, c.waist)));
    out['chinos'] = [...t.parts, ...belt(t.fine, c.waist, '#4a2c16', '#b7a983')];
  }
  // ---- flight trousers: roomy, bloused into the boots, cargo pockets
  {
    const c: Cut = { waist: WAIST - 6, ease: 7, tuck: 9, radius: [[-880, 98], [knee, 82], [floor + 300, 76], [floor + 215, 84], [floor + 175, 54]], hem: () => floor + 172, wrinkle: 0.6, folds: (a, y) => 4 * bell(y, floor + 205, 30) * Math.sin(a * 5 + y * 0.12) };
    const pockets = (m: Mesh) => merge(...[1, -1].flatMap((s) => [[knee + 190, knee + 45, 5], [knee + 205, knee + 165, 9]].map(([y0, y1, lift]) => {
      const sheet = grid([0, 1, 2, 3].map((r) => Array.from({ length: 9 }, (_, i) => onLeg(c, m, s, y0! + ((y1! - y0!) * r) / 3, 1.0 + 0.14 * i, lift!))));
      return rim(s > 0 ? flip(sheet) : sheet, 4);
    })));
    const t = pair('canvas:flight-trousers', c, '#474b32', 0.97, (m) => merge(band(m, c.waist, 42, 1.5), loopsAt(m, c.waist), pockets(m), fly(m, c.waist)));
    out['trousers-flight'] = [...t.parts, ...belt(t.fine, c.waist, '#24261a', '#22231f')];
  }

  // ---- period: breeches to below the knee, stockings under them
  const garter = (c: Cut, cloth: Mesh, y: number, r: number) => merge(...[1, -1].map((s) => tube(Array.from({ length: 24 }, (_, i) => onLeg(c, cloth, s, y, -Math.PI + (i / 24) * 2 * Math.PI, 1.5)), r, 8, true)));
  const stockings = (top: number) => offset(clip(form, (p) => Math.min(top - p[1], p[1] - (legs.floor + 45))), 2.5, 1);
  const breeches = (name: string, c: Cut, colour: string, rough: number) => {
    const t = pair(name, c, colour, rough, (m) => merge(band(m, c.waist, 40, 1.5), fly(m, c.waist)));
    return t;
  };
  {
    const c: Cut = { waist: WAIST, ease: 6, radius: [[-840, 105], [-930, 118], [knee + 50, 62], [knee - 60, 52]], hem: () => knee - 45, wrinkle: 0.6, folds: (a, y) => 6 * Math.sin(a * 12) * bell(y, -930, 90) };
    const t = breeches('velvet:breeches', c, '#0f0e11', 0.85);
    out['breeches-doublet'] = [...t.parts, part('silk:garters', garter(c, t.fine, knee - 30, 6), '#262228', 0.4), part('knit:hose', stockings(knee - 20), '#141316', 0.9)];
  }
  {
    const c: Cut = { waist: WAIST, ease: 4, radius: [[-880, 88], [knee + 60, 62], [knee - 70, 50]], hem: () => knee - 55, wrinkle: 0.2 };
    const t = breeches('velvet:royal-breeches', c, '#e4dccb', 0.75);
    const buttons = merge(...[1, -1].flatMap((s) => [0, 1, 2, 3].map((i) => ellipsoid(onLeg(c, t.fine, s, knee + 40 - 24 * i, 1.45, 2), [5, 5, 4], 8))));
    out['breeches-royal'] = [...t.parts, part('metal:knee-buttons', buttons, '#c9a045', 0.3, 1), part('silk:knee-bands', garter(c, t.fine, knee - 42, 7), '#d9cfb8', 0.5), part('silk:white-stockings', stockings(knee - 30), '#f1ede4', 0.55)];
  }
  // the state coat goes on to the knee: skirts from under its hem, open in front
  {
    const top = -640, end = knee + 40, gap = 0.24;
    const reach = (a: number, y: number) => {
      let best = 0;
      for (const p of form.P) if (Math.abs(p[1] - y) < 30) best = Math.max(best, (p[0] - cx) * Math.sin(a) + (p[2] - legs.joints['hips']![2]) * Math.cos(a));
      return best;
    };
    const rows = Array.from({ length: 17 }, (_, r) => {
      const k = r / 16, y = top + (end - top) * k;
      return Array.from({ length: 57 }, (_, i): V => {
        const a = gap * (1 + 0.8 * k) + ((2 * Math.PI - 2 * gap * (1 + 0.8 * k)) * i) / 56;
        const d = Math.max(reach(a, y), reach(a, top) * (1 + 0.1 * k)) + 12 + 30 * k + 9 * k * Math.sin(a * 11);
        return [cx + Math.sin(a) * d, y, legs.joints['hips']![2] + Math.cos(a) * d];
      });
    });
    const sheet = grid(rows);
    const edge = [...rows.map((r) => r[0]!), ...rows.at(-1)!, ...rows.map((r) => r.at(-1)!).reverse()];
    const hips = legs.W[0]!.map((_, i) => (i === 0 ? 1 : 0));
    const still = (name: string, mesh: Mesh, colour: string, rough: number, metal = 0): Part => ({ ...part(name, mesh, colour, rough, metal), W: mesh.P.map(() => hips) });
    out['coat-royal-skirt'] = [still('velvet:coat-skirt', sheet, '#131f4a', 0.8), still('metal:skirt-braid', tube(edge, 4, 6), '#b98f3a', 0.35, 1)];
  }
  // ---- the clown's: baggy, ruffled at the ankle, in dots
  {
    const c: Cut = { waist: WAIST + 10, ease: 24, radius: [[-880, 122], [knee, 115], [floor + 260, 122], [floor + 150, 112]], hem: () => floor + 140, folds: (a, y) => 7 * Math.sin(a * 6 + Math.sin(y * 0.03) * 2) * Math.sin(y * 0.035) };
    const t = pair('canvas:clown-trousers', c, '#f2c11d', 0.85);
    const n = normals(t.fine), spots: V[] = [], dots: Mesh[][] = [[], [], []];
    t.fine.P.forEach((p, i) => {
      if (p[1] > c.waist - 90 || spots.some((q) => len(sub(p, q)) < 90)) return;
      spots.push(p);
      const o = n[i]!, up = norm(sub([0, 1, 0], mul(o, o[1]))), across = norm(cross(up, o)), mid_ = add(p, mul(o, 2));
      const disc = ellipsoid([0, 0, 0], [15, 15, 3], 6);
      dots[spots.length % 3]!.push({ F: disc.F, P: disc.P.map((q) => add(mid_, add(add(mul(across, q[0]), mul(up, q[1])), mul(o, q[2])))) });
    });
    const frills = [1, -1].map((s) => {
      const rows = [0, 1, 2].map((k) => Array.from({ length: 49 }, (_, i): V => {
        const a = -Math.PI + (i / 48) * 2 * Math.PI, wave = Math.sin(i * 1.6);
        const m = mid(s, floor + 140), r = [108, 128, 146][k]! + 7 * k * wave;
        return [m[0] + s * Math.sin(a) * r, floor + 152 - 30 * k + 8 * k * wave, m[2] + Math.cos(a) * r];
      }));
      const g = grid(rows);
      return rim(s > 0 ? g : flip(g), 1.5);
    });
    const frill = { ...part('linen:trouser-frill', merge(...frills), '#d3141c', 0.75), W: frills.flatMap((m, i) => weigh(m, i ? -1 : 1)) };
    out['trousers-clown'] = [...t.parts, part('plain:trouser-red-dots', merge(...dots[0]!), '#d3141c', 0.7), part('plain:trouser-blue-dots', merge(...dots[1]!), '#1356c4', 0.7), part('plain:trouser-green-dots', merge(...dots[2]!), '#12914a', 0.7), frill, part('plain:ankles', stockings(floor + 230), '#f4f0ea', 0.8)];
  }

  // ---- shoes, lasted round the form's feet
  type Foot = { heel: V; ahead: V; across: V; long: number; wide: (u: number) => [number, number]; top: (u: number) => number; s: number };
  const feet: Foot[] = [1, -1].map((s) => {
    const pts = form.P.filter((p) => side(p) === s && p[1] < legs.floor + 130);
    const low = pts.filter((p) => p[1] < legs.floor + 45);
    const zs = low.map((p) => p[2]), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const mean = (l: V[]) => mul(l.reduce(add, [0, 0, 0] as V), 1 / l.length);
    const a = mean(low.filter((p) => p[2] < z0 + 40)), b = mean(low.filter((p) => p[2] > z1 - 40));
    const ahead = norm([b[0] - a[0], 0, b[2] - a[2]]), across: V = [ahead[2], 0, -ahead[0]];
    const u0 = Math.min(...low.map((p) => dot(sub(p, a), ahead))), u1 = Math.max(...low.map((p) => dot(sub(p, a), ahead)));
    const heel = add(a, mul(ahead, u0));
    heel[1] = floor;
    const long = u1 - u0;
    const slab = (u: number) => {
      for (let w = 14; ; w += 8) {
        const near = pts.filter((p) => Math.abs(dot(sub(p, heel), ahead) - Math.min(Math.max(u, 6), long - 8)) < w);
        if (near.length > 3) return near;
      }
    };
    const table = Array.from({ length: 33 }, (_, i) => {
      const u = (long * i) / 32, near = slab(u), x = near.map((p) => dot(sub(p, heel), across));
      return [Math.min(...x), Math.max(...x), Math.max(...near.map((p) => p[1]))] as [number, number, number];
    });
    const get = (u: number, k: number) => {
      const t = Math.min(Math.max((u / long) * 32, 0), 31.999), i = Math.floor(t);
      const sm = (j: number) => (table[Math.max(j - 1, 0)]![k]! + 2 * table[j]![k]! + table[Math.min(j + 1, 32)]![k]!) / 4;
      return sm(i) + (sm(i + 1) - sm(i)) * (t - i);
    };
    return { heel, ahead, across, long, wide: (u: number) => [get(u, 0), get(u, 1)], top: (u: number) => get(u, 2), s };
  });

  type Last = {
    /** mm over the foot */
    room: number;
    /** beyond the toes */
    toe: number;
    /** how blunt the toe is: more is squarer */
    blunt?: number;
    /** top of the upper at the ankle, above the floor */
    collar: number;
    sole: number;
    /** a clown's bulb */
    bulb?: number;
    heeled?: boolean;
  };
  /** the upper's outline at `u` mm from the heel: middle, half width, top */
  const section = (f: Foot, l: Last, u: number) => {
    const end = f.long + l.toe, from = -l.room;
    const [lo, hi] = f.wide(u);
    const back = Math.min(Math.max((u - from) / 42, 0), 1), tip = Math.min(Math.max((end - u) / (48 + l.toe * 0.4), 0), 1);
    const round = Math.sqrt(1 - (1 - back) ** 2) * (1 - (1 - tip) ** (l.blunt ?? 2)) ** (1 / (l.blunt ?? 2));
    const bulb = l.bulb ? l.bulb * bell(u, end - 70, 60) : 0;
    const half = ((hi - lo) / 2 + l.room + bulb * 0.6) * round;
    const high = Math.min(Math.max(f.top(u) - floor + l.room, 34 + bulb), l.collar) + bulb;
    return { mid: (lo + hi) / 2, half: Math.max(half, 0.5), top: l.sole + Math.max(high - l.sole, 8) * (0.35 + 0.65 * round) };
  };
  const place = (f: Foot, u: number, x: number, y: number): V => add(add(f.heel, mul(f.ahead, u)), add(mul(f.across, x), [0, y, 0]));
  const stations = (from: number, to: number, n = 30) => Array.from({ length: n + 1 }, (_, i) => from + (to - from) * (i / n));
  /** faces out, whichever way the grid was wound */
  const outward = (m: Mesh, about: V): Mesh => {
    const n = normals(m);
    return m.P.reduce((t, p, i) => t + dot(n[i]!, sub(p, about)), 0) < 0 ? flip(m) : m;
  };
  const upper = (f: Foot, l: Last, from = -l.room, to = f.long + l.toe, lift = 0): Mesh => {
    const rows = stations(from, to).map((u) => {
      const s = section(f, l, u);
      return Array.from({ length: 17 }, (_, i) => {
        const a = (Math.PI * i) / 16, c = Math.cos(a);
        return place(f, u, s.mid + Math.sign(c) * Math.abs(c) ** 0.72 * (s.half + lift), l.sole - 1 + Math.sin(a) ** 0.8 * (s.top - l.sole + 1 + lift));
      });
    });
    return outward(grid(rows), place(f, f.long / 2, section(f, l, f.long / 2).mid, l.sole));
  };
  const sole = (f: Foot, l: Last, from = -l.room, to = f.long + l.toe, y0 = 0, y1 = l.sole, out_ = 3.5): Mesh => {
    const rows = stations(from, to).map((u) => {
      const s = section(f, l, u), w = s.half + out_;
      return [[-w, y1], [-w - 0.5, (y0 + y1) / 2], [-w + 2, y0], [0, y0], [w - 2, y0], [w + 0.5, (y0 + y1) / 2], [w, y1], [0, y1], [-w, y1]].map(([x, y]) => place(f, u, s.mid + x!, y!));
    });
    const m = grid(rows);
    const caps = [rows[0]!, rows.at(-1)!].map((r) => ({ P: r, F: Array.from({ length: r.length - 2 }, (_, i) => [0, i + 1, i + 2] as [number, number, number]) }));
    return merge(outward(m, place(f, f.long / 2, section(f, l, f.long / 2).mid, (y0 + y1) / 2)), outward(caps[0]!, place(f, f.long / 2, 0, y1)), outward(caps[1]!, place(f, f.long / 2, 0, y1)));
  };
  /** a line over the upper at `u`, from side to side between the angles `a` and pi - a */
  const over = (f: Foot, l: Last, u: (a: number) => number, a0: number, r: number, lift = 1) =>
    tube(Array.from({ length: 17 }, (_, i) => {
      const a = a0 + ((Math.PI - 2 * a0) * i) / 16, uu = u(a), s = section(f, l, uu), c = Math.cos(a);
      return place(f, uu, s.mid + Math.sign(c) * Math.abs(c) ** 0.72 * (s.half + lift), l.sole - 1 + Math.sin(a) ** 0.8 * (s.top - l.sole + 1 + lift));
    }), r, 5);
  /** the upper's opening round the ankle, or a boot's shaft up the leg */
  const shaft = (f: Foot, high: number, gap: number): Mesh => {
    const rows = [floor + 62, floor + 100, floor + (high + 100) / 2, floor + high].map((y, k) => {
      const m = mid(f.s, y);
      const reach = Array.from({ length: 24 }, (_, i) => {
        const a = (2 * Math.PI * i) / 24;
        let best = 30;
        for (const p of form.P) {
          if (side(p) !== f.s || Math.abs(p[1] - y) > 18) continue;
          const dx = p[0] - m[0], dz = p[2] - m[2], d = dx * Math.sin(a) + dz * Math.cos(a);
          if (turn(Math.atan2(dx, dz), a) < 0.3 && (k > 0 || d < 55)) best = Math.max(best, d);
        }
        return best;
      });
      return Array.from({ length: 25 }, (_, i): V => {
        const a = (2 * Math.PI * (i % 24)) / 24, r = (reach[(i + 23) % 24]! + 2 * reach[i % 24]! + reach[(i + 1) % 24]!) / 4 + gap;
        return [m[0] + Math.sin(a) * r, y, m[2] + Math.cos(a) * r];
      });
    });
    return rim(outward(grid(rows), mid(f.s, floor + high / 2)), 3);
  };
  const shoes = (make: (f: Foot) => [string, Mesh, string, number, number?][]) => {
    const all = feet.map(make);
    return all[0]!.map(([name, , colour, rough, metal], i) => part(name, merge(...all.map((s) => s[i]![1])), colour, rough, metal));
  };
  const laces = (f: Foot, l: Last, from: number, n: number) => merge(...Array.from({ length: n }, (_, i) => over(f, l, () => from - 13 * i, 1.12, 2.1, 1.8)));

  out['shoes-oxford'] = shoes((f) => {
    const l: Last = { room: 5, toe: 20, collar: 84, sole: 14 };
    return [
      ['leather:oxford', upper(f, l), '#121011', 0.22],
      ['leather:oxford-sole', merge(sole(f, l, -l.room, f.long + l.toe, 3, 14, 2.5), sole(f, l, -l.room, f.long * 0.24, 0, 4, 2.5)), '#0b0807', 0.6],
      ['plain:oxford-seams', merge(over(f, l, (a) => f.long * 0.73 + 8 * Math.sin(a), 0.06, 1), laces(f, l, f.long * 0.6, 4)), '#050404', 0.5],
    ];
  });
  out['sneakers'] = shoes((f) => {
    const l: Last = { room: 7, toe: 16, collar: 94, sole: 24, blunt: 2.4 };
    return [
      ['canvas:sneaker', upper(f, l), '#c9c6bd', 0.9],
      ['plain:sneaker-sole', merge(sole(f, l, -l.room, f.long + l.toe, 0, 24, 3), upper(f, l, f.long - 24, f.long + l.toe, 1.5)), '#eeebe2', 0.55],
      ['plain:sneaker-trim', merge(over(f, l, (a) => f.long * 0.5 - 40 * Math.sin(a), 0.1, 2.4), laces(f, l, f.long * 0.66, 5)), '#2d3440', 0.8],
    ];
  });
  const boot = (name: string, colour: string, lace: string, high: number, rough: number) => {
    out[name] = shoes((f) => {
      const l: Last = { room: 9, toe: 18, collar: 112, sole: 22, blunt: 2.6 };
      return [
        ['leather:boot', merge(upper(f, l), shaft(f, high, 9)), colour, rough],
        ['plain:boot-sole', sole(f, l, -l.room, f.long + l.toe, 0, 22, 5), '#14100c', 0.85],
        ['plain:boot-laces', merge(laces(f, l, f.long * 0.6, 6), over(f, l, () => f.long * 0.76, 0.06, 1.3)), lace, 0.8],
      ];
    });
  };
  boot('boots-brown', '#5a3820', '#2a1a0e', 185, 0.55);
  boot('boots-black', '#17161a', '#0b0b0c', 215, 0.4);
  boot('boots-worn', '#4a3a2a', '#1d1610', 190, 0.85);
  /** the square buckle across a shoe's tongue */
  const clasp = (f: Foot, l: Last, u: number, half: number) => {
    const s = section(f, l, u), s2 = section(f, l, u + 34);
    const c = [place(f, u, s.mid - half, s.top + 1), place(f, u, s.mid + half, s.top + 1), place(f, u + 34, s2.mid + half, s2.top + 3), place(f, u + 34, s2.mid - half, s2.top + 3)];
    return tube(resample(c, 24), 3.6, 6, true);
  };
  const court = (name: string, colour: string, rough: number, buckle: string, tongue: string) => {
    out[name] = shoes((f) => {
      const l: Last = { room: 5, toe: 18, collar: 72, sole: 26, blunt: 3 };
      return [
        ['leather:court', merge(upper(f, l), over(f, l, () => f.long * 0.56, 0.5, 7, 2)), colour, rough],
        // a block heel and a thin sole: the arch stays clear of the floor
        ['leather:court-sole', merge(sole(f, l, -l.room, f.long * 0.26, 0, 26, 0), sole(f, l, f.long * 0.26, f.long + l.toe, 17, 26, 1.5), sole(f, l, f.long * 0.6, f.long + l.toe, 0, 18, 1)), tongue, 0.4],
        ['metal:shoe-buckle', clasp(f, l, f.long * 0.54, 25), buckle, 0.25, 1],
      ];
    });
  };
  court('shoes-period', '#1b1210', 0.4, '#8a8d92', '#0d0908');
  court('shoes-buckle', '#0e0c0d', 0.15, '#d0a63e', '#7a0f14');
  out['shoes-clown'] = shoes((f) => {
    const l: Last = { room: 16, toe: 150, collar: 108, sole: 22, bulb: 48, blunt: 2.2 };
    return [
      ['leather:clown-shoe', upper(f, l), '#c3121a', 0.2],
      ['plain:clown-sole', sole(f, l, -l.room, f.long + l.toe, 0, 22, 6), '#f2c11d', 0.6],
      ['linen:clown-laces', merge(laces(f, l, f.long * 0.7, 5), over(f, l, () => f.long * 0.95, 0.06, 5), ellipsoid(place(f, f.long * 0.56, section(f, l, f.long * 0.56).mid, section(f, l, f.long * 0.56).top + 12), [22, 14, 14], 10)), '#f4f0ea', 0.7],
    ];
  });
  return out;
}
