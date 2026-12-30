// The garments (docs/art/wardrobe.md), in layers over the body's T-shirt surface: every one is that surface (and the skin of
// the arms below its sleeves) cut to shape and moved out by its layer's distance, with collars, lapels and trim of its own.
// Face mm. Weights come from the nearest point of the body, so a garment moves as the body does.
import { HELPED } from '../../src/body.ts';
import { ARM_BONES, BONES, HAND_BONES, type fit, type V } from './fit.ts';
import { add, clip, compact, cross, dot, ellipsoid, flip, front, grid, len, lerp, loops, merge, mul, normals, norm, offset, relax, resample, rim, smooth, sub, tube, weld, type Field, type Mesh } from './geo.ts';
import { hex, type Part } from './glb.ts';
import { clown } from './clown.ts';
import { suit } from './suit.ts';

type Fit = Awaited<ReturnType<typeof fit>>;

/** how far the body's shirt is from the skin (tools/blender/body_build.py) */
const CLOTH = 7;

/** the most a forearm's sleeve is let out, mm */
const SLEEVE_EASE = 6;

/** rounds of evening out the weights under the shoulder */
const EVEN = 14;

/** the scarf's room over the jacket */
const CLEAR = 5;

export function garments(f: Fit): Record<string, Part[]> {
  const shirt = f.shirt;
  const torso = weld({ P: shirt.P, F: shirt.F.filter((t) => t.every((i) => f.band[i]! < 0.5)) });
  const sum = (w: number[], bones: number[]) => bones.reduce((t, i) => t + w[i]!, 0);
  const cx = f.boneAt.chest![0];
  // the arms from the shoulder to the wrists: sleeves are cut from them
  const wrists = [1, -1].map((s) => ({ s, at: f.boneAt[s > 0 ? 'handL' : 'handR']!, from: f.boneAt[s > 0 ? 'forearmL' : 'forearmR']! }));
  /** > 0 above the wrist, in mm along the forearm */
  const aboveWrist = (p: V) => {
    const w = wrists[p[0] > cx ? 0 : 1]!, along = norm(sub(w.at, w.from));
    return Math.abs(p[0] - cx) < 160 ? 1 : dot(sub(w.at, p), along) - 6;
  };
  const arms = clip(weld(compact({ P: f.skin.P, F: f.skin.F.filter((t) => t.every((i) => Math.abs(f.skin.P[i]![0] - cx) > 160 && sum(f.skin.W[i]!, ARM_BONES) > 0.35)) })), aboveWrist);

  /** extra room in a sleeve below the elbow, mm: most along the forearm, a little still at the cuff */
  const forearm = (p: V) => {
    const w = wrists[p[0] > cx ? 0 : 1]!;
    if (Math.abs(p[0] - cx) < 160) return 0;
    const along = sub(w.at, w.from), t = dot(sub(p, w.from), along) / dot(along, along);
    return SLEEVE_EASE * smooth(-0.35, 0.2, t) * (1 - 0.35 * smooth(0.7, 1, t));
  };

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
    const low = 68 + 10 * smooth(-45, 45, d[2]);
    return Math.hypot(d[0] / 98, Math.min(d[1], 0) / low, d[2] / 122);
  };

  /** where sleeves were cut, by 4 mm cells: their edges and bumps stay within one of them */
  const cells = new Set<string>();
  const cell = (p: V, x = 0, y = 0, z = 0) => `${Math.round(p[0] / 4) + x},${Math.round(p[1] / 4) + y},${Math.round(p[2] / 4) + z}`;
  const sleeves_ = (m: Mesh) => (m.P.forEach((p) => cells.add(cell(p))), m);
  const sleeved = (p: V) => [-1, 0, 1].some((x) => [-1, 0, 1].some((y) => [-1, 0, 1].some((z) => cells.has(cell(p, x, y, z)))));

  /** a layer: the torso and arms cut where `cut` > 0, moved out `layer` mm, edges turned in */
  const layer = (out: number, cut: Field, neck = 1.02, sleeves = true) => {
    const body = offset(clip(torso, (p) => Math.min((collar(p) - neck) * 60, cut(p))), out);
    const sleeve = sleeves ? sleeves_(offset(clip(arms, cut), (p) => CLOTH + out - 1.8 + forearm(p))) : { P: [], F: [] };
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
  const source = [...shirt.P.map((p, i) => [p, shirt.W[i]!] as const), ...f.skin.P.map((p, i) => [p, f.skin.W[i]!] as const).filter(([p, w]) => p[1] < -150 && sum(w, HAND_BONES) < 0.3)];
  // Below the shoulder a sleeve goes with the arm alone: at rest it lies close to the trunk, and the nearest point of the body
  // can be the trunk's, which tears the cloth out into sheets as the arm lifts.
  const ofArm = source.filter(([p, w]) => Math.abs(p[0] - cx) > 150 && sum(w, ARM_BONES) > 0.5);
  const nearest = (from: typeof source, p: V) => {
    let best = from[0]!, d = Infinity;
    for (const s of from) {
      if ((s[0][0] - cx) * (p[0] - cx) < 0 && from === ofArm) continue;
      const e = (s[0][0] - p[0]) ** 2 + (s[0][1] - p[1]) ** 2 + (s[0][2] - p[2]) ** 2;
      if (e < d) [best, d] = [s, e];
    }
    return best[1];
  };
  // (the body of a garment goes exactly as the T-shirt under it does, its sleeve stubs included)
  const ofShirt = source.slice(0, shirt.P.length);
  /** which points of `m` belong to a sleeve: a piece joined by its triangles that lies mostly where sleeves were cut */
  const inSleeve = (m: Mesh) => {
    const up = m.P.map((_, i) => i);
    const top = (i: number): number => (up[i] === i ? i : (up[i] = top(up[i]!)));
    for (const [a, b, c] of m.F) up[top(b)] = up[top(c)] = top(a);
    const count = new Map<number, [number, number]>();
    m.P.forEach((p, i) => {
      const n = count.get(top(i)) ?? count.set(top(i), [0, 0]).get(top(i))!;
      n[0] += sleeved(p) ? 1 : 0;
      n[1]++;
    });
    return m.P.map((_, i) => count.get(top(i))![0] > 0.7 * count.get(top(i))![1]);
  };
  /** under the shoulder, weights evened out along the cloth: offset from the body, it can pick up both sides of an armpit */
  const even = (m: Mesh, W: number[][]) => {
    const near = m.P.map(() => new Set<number>());
    for (const t of m.F) for (const a of t) for (const b of t) if (a !== b) near[a]!.add(b);
    let now = W;
    for (let round = 0; round < EVEN; round++)
      now = now.map((w, i) => {
        const k = 0.6 * smooth(-270, -330, m.P[i]![1]);
        if (!k || !near[i]!.size) return w;
        return w.map((v, b) => v + ([...near[i]!].reduce((s, j) => s + now[j]![b]!, 0) / near[i]!.size - v) * k);
      });
    return now;
  };
  /** the helper bone's share of the upper arm's weight by a point's own height, so a sleeve and the arm in it agree */
  const helped = (p: V, w: number[]) => {
    const s = p[0] > cx ? 'L' : 'R', upper = BONES.indexOf(`upperarm.${s}`), help = BONES.indexOf(`upperarmhelp.${s}`);
    const both = w[upper]! + w[help]!;
    if (!both) return w;
    const from = f.boneAt[`upperarm${s}`]!, along = sub(f.boneAt[`forearm${s}`]!, from);
    const k = 1 - smooth(HELPED[0], HELPED[1], dot(sub(p, from), along) / dot(along, along));
    return w.map((v, b) => (b === upper ? both * (1 - k) : b === help ? both * k : v));
  };
  const weigh = (m: Mesh) => {
    const sleeve = inSleeve(m);
    const evened = even(m, m.P.map((p, i) => {
      const any = nearest(source, p), k = smooth(-285, -370, p[1]);
      if (!sleeve[i]) return p[1] < -220 && Math.abs(p[0] - cx) < 190 ? nearest(ofShirt, p) : any;
      if (!k) return any;
      const own = nearest(ofArm, p);
      return any.map((v, b) => v + (own[b]! - v) * k);
    }));
    return evened.map((w, i) => helped(m.P[i]!, w));
  };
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
  const out_ = (p: V, by: number, up = 0): V => add(p, add(mul(norm([p[0] - cx, 0, p[2] + 95]), by), [0, up, 0]));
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

  Object.assign(out, suit(f, part, weigh, sleeves_));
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
    // ribbed knit: the ridges run along each wrap
    const ribbed = (path: V[], r: (t: number) => number): Mesh => {
      const sides = 36, m = tube(path, r, sides, true);
      return offset(m, (p) => {
        const i = m.P.indexOf(p), around = (i % sides) / sides;
        return 1.3 * Math.abs(Math.sin(Math.PI * around * 12)) - 0.65;
      }, 0);
    };
    const wraps = merge(ribbed(round(8, 9, 0), folds(0)), ribbed(round(-9, 17, 2.2), folds(2)));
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
    // where the two ends come out from under the wraps, tied once
    const tie = tube([[-30, -200, 0], [-8, -214, 8], [16, -212, 6], [30, -196, 0]].map(([x, y, lift]) => on(outer.body, outer.n, x!, y!, 17 + lift!)), (t) => 9 + 7 * Math.sin(Math.PI * t), 16);
    const all = off(merge(wraps, tie, end(17, 46, -385, 12), end(-16, -30, -318, 12), fringe(46, -385, 25), fringe(-30, -318, 25)));
    // stripes: two bands near the foot of each end, and one round each wrap at intervals
    const striped = (t: [number, number, number]) => {
      const [x, y] = [0, 1].map((k) => (all.P[t[0]]![k]! + all.P[t[1]]![k]! + all.P[t[2]]![k]!) / 3) as [number, number];
      const foot = x - cx > 0 ? -385 : -318;
      if (y < -232) return (y > foot + 14 && y < foot + 26) || (y > foot + 36 && y < foot + 42);
      return Math.sin((x - cx) * 0.085 + y * 0.03) > 0.86;
    };
    const cut = (keep: boolean) => compact({ P: all.P, F: all.F.filter((t) => striped(t) === keep) });
    out['scarf'] = [part('knit:scarf', cut(false), '#8a8069', 1), part('knit:scarf-stripes', cut(true), '#5e2f2a', 1)];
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
    // (cut level above the body surface's own lower edge, which is ragged and, this far out, stood off the coat's)
    const mantle = layer(21, (p) => Math.min(open(p), p[1] + 645), 1.3, true);
    const cape = offset(split(clip(torso, (p) => Math.min((collar(p) - 1.12) * 60, (2.55 - collar(p) + 0.25 * smooth(60, 150, Math.abs(p[0] - cx))) * 60, open(p) + 14))), 27);
    const fur = bumpy(rim(cape, 8), 1.8, 0.45);
    const edge = (s: number) => tube(Array.from({ length: 30 }, (_, i) => {
      const y = -215 - 8 * i;
      return on(mantle.body, mantle.n, s * (92 + Math.max(-y - 180, 0) * 0.28), y, 5);
      // (low down there is no front left to lie on, and the point falls round to his side: the trim stops before that)
    }).filter((p) => p[2] > -60), 12, 10);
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
