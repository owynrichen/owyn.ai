// The suit (docs/art/wardrobe.md, "The suit"), drafted like a pattern instead of grown from the T-shirt: a jacket with its own
// shoulder line, flat front and set-in sleeves, a shirt front a fixed depth under it, the tie a fixed depth over the shirt, and
// a collar with a band and leaves of real thickness that lie over the knot. Face mm; only the neck is measured off the body.
import { BONES, type fit, type V } from './fit.ts';
import { add, clip, cross, dot, ellipsoid, flip, front, grid, len, lerp, merge, mul, normals, norm, rim, smooth, solid, sub, tube, type Mesh } from './geo.ts';
import { hex, type Part } from './glb.ts';
import { WAIST } from './legs.ts';

type Fit = Awaited<ReturnType<typeof fit>>;
/** builds a part; `weights` gives each point its bones */
type MakePart = (name: string, mesh: Mesh, colour: string, rough: number, metal?: number) => Part;

/** the suit as built, in face mm (angles in degrees): held against the references by the build's test */
export const measured: Record<string, number> = {};
/** the outer faces in their order from inside out, for the build's test that nothing comes through what lies over it */
export const sheets: Record<string, Mesh> = {};

const NECK_Z = -105;
/** the collar line: low at the throat, high at the nape, the band taller behind; `ease` between neck and band */
const COLLAR = { front: -150, back: -96, standFront: 17, standBack: 30, ease: 3.5, point: 66 };
/** how far the jacket's shoulders, lapels and sleeve heads sit above where they were first drafted (owyn-wkk.75) */
const LIFT = 14;
/** above the collar's foot, behind and at the sides: where the turned-down leaf ends, and the top of the jacket's collar, tucked under it */
const LEAF = 3, TUCK = 9;
/** how far the leaf stands off the neck at its fold and at its edge */
const FOLD = 7, FLARE = 14;
/** the lapel at its widest, where the jacket closes, and half the opening at the collar */
const LAPEL = 74, BREAK = -372, OPEN = 66;
/** the shoulder seam's end: half width and height; the hem */
const SHOULDER = { x: 196, y: -188 + LIFT };
/** the jacket's hem: over the seat, level with the thumb's knuckle when the arm hangs */
const HEM = -795;
/** the bones the collar may move with */
const NECK = ['chest', 'neck', 'head'];
/** how much of the collarbone's lift the jacket's shoulder takes */
const GIRDLE = 0.8;
/** where the tie's blade ends: its point just over the belt (tools/wardrobe/legs.ts, WAIST) */
const TIE_END = WAIST - 6;
/** where the jacket's fronts begin to part under the buttons */
const QUARTERS = -462;
/** how far under the jacket the shirt lies, and the tie over the shirt */
const SHIRT = 9, TIE = 3.5;

const rise = (a: number) => (1 - Math.cos(a)) / 2;
// (the sides rise early: lower down they would lie on the slope of the shoulder's muscle, not round the neck)
const collarFoot = (a: number) => COLLAR.front + (COLLAR.back - COLLAR.front) * rise(a) ** 0.6;
const standTall = (a: number) => COLLAR.standFront + (COLLAR.standBack - COLLAR.standFront) * rise(a);
/** 0 in front, 1 at the sides and behind */
const aside = (a: number) => smooth(0.8, 1.4, Math.abs(Math.atan2(Math.sin(a), Math.cos(a))));
const jacketTop = (a: number) => collarFoot(a) - 4 + (TUCK + 4) * aside(a);
/** the jacket's neckline off the neck: the shirt shows under it in front; behind, it is tucked under the shirt's collar */
const neckGap = (a: number) => 13 - 4 * aside(a);

/** a smooth curve through the keys (Catmull-Rom), `per` points from each to the next */
function curve(keys: V[], per: number): V[] {
  const out: V[] = [];
  for (let i = 0; i + 1 < keys.length; i++) {
    const [p0, p1, p2, p3] = [keys[Math.max(i - 1, 0)]!, keys[i]!, keys[i + 1]!, keys[Math.min(i + 2, keys.length - 1)]!];
    for (let k = 0; k < per; k++) {
      const t = k / per;
      out.push([0, 1, 2].map((j) => 0.5 * (2 * p1[j]! + (p2[j]! - p0[j]!) * t + (2 * p0[j]! - 5 * p1[j]! + 4 * p2[j]! - p3[j]!) * t * t + (3 * p1[j]! - p0[j]! - 3 * p2[j]! + p3[j]!) * t ** 3)) as V);
    }
  }
  out.push(keys.at(-1)!);
  return out;
}

export function suit(f: Fit, part: MakePart, weigh: (m: Mesh) => number[][], sleeved: (m: Mesh) => Mesh): Record<string, Part[]> {
  const cx = f.boneAt.chest![0];
  const chest = BONES.map((b) => (b === 'chest' ? 1 : 0));
  /** what lies on the chest and round the collar moves with the chest alone, so no layer slides through another */
  // (their shoulders rise a little with the collarbones, by place alone, so every layer there moves as one)
  const onShoulder = (p: V) => {
    const s = p[0] > cx ? 'L' : 'R', k = GIRDLE * smooth(70, 175, Math.abs(p[0] - cx)) * smooth(-330, -235, p[1]);
    const at = BONES.indexOf(`clavicle.${s}`);
    return chest.map((c, i) => (i === at ? k : c * (1 - k)));
  };
  const still = (name: string, mesh: Mesh, colour: string, rough: number, metal = 0): Part => ({ ...part(name, mesh, colour, rough, metal), W: mesh.P.map(onShoulder) });

  // the collar's sides and back go with the neck's skin as the head turns, so the neck never comes through; its front
  // stays with the chest, as the tie under it does
  const skinAt = (p: V) => {
    // blended over the skin round the nearest point: one point each would leave the collar's edge ragged as the head turns
    const d2 = f.skin.P.map((q) => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2);
    const least = Math.min(...d2), blend = BONES.map(() => 0);
    d2.forEach((e, i) => {
      if (e < least + 1500) f.skin.W[i]!.forEach((v, b) => (blend[b]! += v * Math.exp(-(e - least) / 500)));
    });
    // only the neck's own bones: under the collar the nearest skin can be an arm's, which would drag the shirt
    // through the jacket in a gesture
    const w = blend.map((v, i) => (NECK.includes(BONES[i]!) ? v : 0)), sum = w.reduce((a, b) => a + b, 0);
    return sum > 0.01 ? w.map((v) => v / sum) : chest;
  };
  const collarPart = (name: string, mesh: Mesh, colour: string, rough: number): Part => ({
    ...part(name, mesh, colour, rough),
    W: mesh.P.map((p) => {
      // and only round the neck: further down the shirt stays with the chest, as the jacket over it does
      const k = (p[2] > -70 ? smooth(30, 75, Math.abs(p[0] - cx)) : 1) * smooth(-235 + LIFT, -190 + LIFT, p[1]);
      const w = skinAt(p);
      // low down it stays mostly with the chest, as the jacket's collar under it does, or a turn would cross the two
      const a = Math.abs(Math.atan2(p[0] - cx, p[2] - NECK_Z)), up = 0.5 + 0.5 * smooth(collarFoot(a), collarFoot(a) + standTall(a), p[1]);
      return chest.map((c, i) => c + (w[i]! - c) * k * up);
    }),
  });

  // ---- the neck: how far it reaches from its axis, ray by ray
  const near = ([[f.head.P, f.head.F], [f.skin.P, f.skin.F]] as const).flatMap(([P, F]) =>
    F.map((t) => t.map((i) => P[i]!) as [V, V, V]).filter((t) => t.some((p) => p[1] > -215 && p[1] < -40 && Math.abs(p[0] - cx) < 160)));
  const reach = (a: number, y: number) => {
    const dx = Math.sin(a), dz = Math.cos(a);
    let best = 0;
    for (const [A, B, C] of near) {
      if ((A[1] < y && B[1] < y && C[1] < y) || (A[1] > y && B[1] > y && C[1] > y)) continue;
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
  /** the neck's radius at angle `a` (0 = front) and height `y`, evened out but never inside the skin */
  const radius = (a: number, y: number) => {
    const key = `${a.toFixed(3)},${y.toFixed(1)}`;
    let r = seen.get(key);
    if (r === undefined) {
      // (where the skin under the collar is gone, the last of it above)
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

  // ---- the jacket's body: one column of the pattern for every angle round him, from the neckline over the shoulder to the hem
  const COLUMNS = 96;
  /** a point of a rounded rectangle round him: `side` to the sides, `fore` and `aft` to front and back (z) */
  const ringAt = (a: number, side: number, fore: number, aft: number, y: number, n = 2.8): V => {
    const s = Math.sin(a), c = Math.cos(a), round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / n);
    return [cx + side * round(s), y, NECK_Z + (c > 0 ? fore - NECK_Z : NECK_Z - aft) * round(c)];
  };
  const column = (a: number): V[] => {
    // up the side of the neck first, and only then out along the shoulder
    const N = hug(a, jacketTop(a), neckGap(a)), M = hug(a, jacketTop(a) - 2 - 17 * aside(a), neckGap(a) + 1.5);
    const c = Math.cos(a), high = (v: number) => SHOULDER.y + (v - SHOULDER.y) * c * c;
    // the shoulder line runs straight from the neck to the sleeve: square, with its edge where the seam is
    const S = ringAt(a, SHOULDER.x, 6, -222, high((c > 0 ? -256 : -244) + LIFT), 3.2);
    const keys = [ringAt(a, 180, 22, -232, -308 + LIFT / 2 + 10 * (1 - c * c)), ringAt(a, 166, 26, -230, -382), ringAt(a, 170, 26, -226, -465), ringAt(a, 168, 30, -224, -560), ringAt(a, 184, 38, -256, -690), ringAt(a, 188, 34, -252, HEM)];
    const yoke = Array.from({ length: 17 }, (_, i) => {
      const t = i / 17, p = lerp(M, S, t);
      // a little hollow by the neck, full out at the shoulder's end (the pad)
      return add(p, [0, -5 * Math.sin(Math.PI * Math.min(t / 0.85, 1)) * (1 - c * c), 3 * Math.sin(Math.PI * t) * Math.max(c, 0)]);
    });
    return [N, ...yoke, ...curve([S, ...keys], 7)];
  };
  const angles = Array.from({ length: COLUMNS + 1 }, (_, i) => -Math.PI + (2 * Math.PI * i) / COLUMNS);
  const columns = angles.map(column);
  const rows = columns[0]!.map((_, r) => columns.map((col) => col[r]!));
  // (rows run downwards and columns to his left, so this faces outwards)
  const torso = flip(grid(rows));
  const torsoN = normals(torso);
  /** the front of a surface at (x, y), x from the middle; where there is none, a little lower */
  const at = (m: Mesh, n: V[], x: number, y: number, lift = 0): V => {
    for (let dy = 0; dy < 60; dy += 3) {
      const hit = front(m, n, cx + x, y - dy);
      if (hit && hit.p[2] > NECK_Z) return add([hit.p[0], y, hit.p[2]], mul(hit.n, lift));
    }
    return [cx + x, y, NECK_Z + radius(0, COLLAR.front) + 8];
  };
  /** `d` mm down the column at angle `a`, and the jacket's outward direction there */
  const down = (a: number, d: number, lift: number): V => {
    const col = column(Math.atan2(Math.sin(a), Math.cos(a)));
    let left = d, i = 0;
    while (i + 2 < col.length && left > len(sub(col[i + 1]!, col[i]!))) (left -= len(sub(col[i + 1]!, col[i]!)), i++);
    const p = lerp(col[i]!, col[i + 1]!, Math.min(left / len(sub(col[i + 1]!, col[i]!)), 1));
    const along = norm(sub(col[i + 1]!, col[i]!)), round: V = [Math.cos(a), 0, -Math.sin(a)];
    return add(p, mul(norm(cross(along, round)), lift));
  };

  /** half the opening at a height: nothing where it buttons, wide at the collar */
  const open = (y: number) => OPEN * Math.min(Math.max((y - BREAK) / (-190 + LIFT - BREAK), 0), 1);
  /** below the lower button the fronts part again: the belt and the waistband show there */
  const quarters = (y: number) => Math.min(Math.max((QUARTERS - y) * 0.3, 0), 46);
  const jacketBody = clip(torso, (p) => (p[2] < NECK_Z ? 100 : p[1] < BREAK ? Math.abs(p[0] - cx) - quarters(p[1]) + (p[1] > QUARTERS ? 1 : 0) : Math.abs(p[0] - cx) - open(p[1])));

  /** a ring round the arm: `t` from the shoulder (0) over the elbow (1) to the wrist (2), `gap` mm off the skin */
  const armRing = (s: number, t: number, gap: number): V[] => {
    const [a, b] = (t < 1 ? ['upperarm', 'forearm'] : ['forearm', 'hand']).map((n) => f.boneAt[n + (s > 0 ? 'L' : 'R')]!) as [V, V];
    const c = lerp(a, b, t < 1 ? t : t - 1), axis = norm(sub(b, a));
    const out = norm(sub([s, 0, 0], mul(axis, s * axis[0]))), across = norm(cross(axis, out));
    const fore = across[2] < 0 ? mul(across, -1) : across;
    // how far the skin reaches from the axis, by angle round it
    const reach = new Array<number>(20).fill(0);
    for (const p of f.skin.P) {
      const d = sub(p, c), along = dot(d, axis);
      const u = dot(d, out), v = dot(d, fore), far = Math.hypot(u, v);
      if (Math.abs(along) > 22 || far > 75) continue;
      const k = Math.round((Math.atan2(v, u) / (2 * Math.PI)) * 20 + 20) % 20;
      reach[k] = Math.max(reach[k]!, far);
    }
    const all = Math.max(...reach);
    return Array.from({ length: 41 }, (_, i): V => {
      const g = (2 * Math.PI * i) / 40, k = i % 40 / 2;
      const near = [-1, 0, 1, 2].map((j) => reach[(Math.floor(k) + j + 20) % 20]!);
      const r = Math.max(...near, all * 0.7) + gap;
      return add(c, add(mul(out, r * Math.cos(g)), mul(fore, r * Math.sin(g))));
    });
  };
  /** the shirt's cuff, showing a finger below the jacket's sleeve */
  const cuffs = merge(...[1, -1].map((s) => {
    const rows = [1.84, 1.91, 1.98].map((t) => armRing(s, t, 7));
    const m = grid(rows);
    return rim(s > 0 ? m : flip(m), 2);
  }));

  // ---- sleeves: a ring at the armhole, the sleeve head over the shoulder, and down the arm
  const sleeve = (s: number) => {
    const ring = (mid: [number, number, number], out: [number, number], rz: number) =>
      // `out`: half the ring's diameter towards his side, as (x, y)
      Array.from({ length: 41 }, (_, i): V => {
        const a = (2 * Math.PI * i) / 40;
        return [cx + s * (mid[0] + out[0] * Math.cos(a)), mid[1] + out[1] * Math.cos(a), mid[2] + rz * Math.sin(a)];
      });
    const rings = [
      ring([178, -248 + LIFT, NECK_Z - 4], [18, 59], 60),
      ring([193, -247 + LIFT, NECK_Z - 5], [31, 48], 66),
      ring([199, -274 + 0.85 * LIFT, NECK_Z - 6], [39, 26], 68),
      ring([196, -322 + 0.4 * LIFT, NECK_Z - 8], [45, 8], 66),
      ring([204, -386, NECK_Z - 8], [44, 0], 58),
      // on down the arm: round its own axis from above the elbow to the wrist
      armRing(s, 0.82, 13),
      armRing(s, 1.12, 17),
      armRing(s, 1.5, 17),
      armRing(s, 1.92, 13),
    ];
    const lines = rings[0]!.map((_, i) => curve(rings.map((r) => r[i]!), 4));
    const m = grid(lines[0]!.map((_, r) => lines.map((l) => l[r]!)));
    const faces = s > 0 ? m : flip(m);
    return { mesh: faces, head: rings[0]! };
  };
  const [sleeveL, sleeveR] = [sleeve(1), sleeve(-1)];

  // ---- seams: along the top of each shoulder and round the armhole
  const raised = (path: V[], by: number) => path.map((p) => add(p, mul(norm([p[0] - cx, 1, p[2] - NECK_Z]), by)));
  const seams = merge(
    ...[1, -1].map((s) => tube(raised(column((s * Math.PI) / 2).slice(0, 19), 0.8), 1.7, 6)),
    ...[sleeveL, sleeveR].map((v) => tube(raised([...v.head.slice(32, 40), ...v.head.slice(0, 9)], 0.6), 1.2, 6)),
    tube(Array.from({ length: 12 }, (_, i) => at(torso, torsoN, 0, BREAK + ((QUARTERS - BREAK) * i) / 11, 1)), 1.4, 6), // (below that the fronts part)
  );

  // ---- lapels, lying on the front from the button to the gorge
  const widths: [number, number][] = [[BREAK, 1], [-340, 30], [-304 + LIFT / 2, 52], [-268 + LIFT, 68], [-240 + LIFT, LAPEL], [-228 + LIFT, 46], [-204 + LIFT, 8]];
  const lapel = (s: number) => {
    const lines = widths.flatMap(([y, w], i) => {
      const next = widths[i + 1];
      return (next ? [0, 0.25, 0.5, 0.75] : [0]).map((k) => {
        const yy = y + ((next?.[0] ?? y) - y) * k, ww = w + ((next?.[1] ?? w) - w) * k;
        return [[0, 2.5], [0.16, 6], [0.4, 7.5], [0.66, 6.5], [0.88, 5.5], [1, 4]].map(([u, lift]) => at(torso, torsoN, s * Math.max(open(yy) - 2 + ww * u!, 0), yy, lift!));
      });
    });
    const m = grid(lines);
    return { face: rim(s > 0 ? m : flip(m), 4), seam: tube(lines.map((r) => r.at(-1)!), 1.6, 6) };
  };
  const lapels = [lapel(1), lapel(-1)];

  // ---- the jacket's collar: up the neck under the shirt's, down onto the shoulders, and forward to meet the lapels
  const TURN = 1.05;
  const jacketCollar = (() => {
    const fold = (a: number): V => hug(a, jacketTop(a), neckGap(a) + 0.5);
    const spots = Array.from({ length: 101 }, (_, i) => -1 + i / 50);
    const ROWS = [0, 0.33, 0.67, 1];
    const line = (u: number): V[] => {
      const s = Math.sign(u) || 1, t = Math.abs(u); // u: -1 = his right front, 0 = behind, 1 = his left front
      const a = s * (Math.PI - (Math.PI - TURN) * Math.min(t / 0.75, 1));
      const back = [fold(a), down(a, 14, 0.8), down(a, 30, 4), down(a, 44, 7)];
      if (t <= 0.75) return back;
      // forward and down to the gorge, lying on the jacket
      const k = (t - 0.75) / 0.25;
      const bend = (p: V, via: V, q: V) => lerp(lerp(p, via, k), lerp(via, q, k), k);
      const on = (out: number, y: number) => at(torso, torsoN, s * (open(y) + out), y, 8);
      const top = bend(back[0]!, on(5, -156 ), on(3, -180)), edge = bend(back[3]!, on(46, -160), on(58, -186));
      return ROWS.map((r, i) => lerp(lerp(top, edge, r), back[i]!, (1 - k) ** 3));
    };
    const lines = spots.map(line);
    const m = grid(ROWS.map((k, i) => lines.map((l) => add(l[i]!, [0, 0, 2 * Math.sin(Math.PI * k)]))));
    // (the two halves run the other way round from each other: face whichever way is out)
    const n = normals(m), mid = 50;
    const out = lines.map((l) => l.at(-1)!);
    // how free each point is: nothing where it is tucked under the shirt's collar, and at the lapels
    const free = m.P.map((p, i) => [p, ROWS[Math.floor(i / spots.length)]! * (1 - smooth(0.7, 0.85, Math.abs(spots[i % spots.length]!)))] as const);
    return { mesh: n[mid]![2] > 0 ? flip(m) : m, seam: tube([lines[0]![0]!, ...out, lines.at(-1)![0]!], 1.5, 6), free };
  })();
  /** how free to swing each point of `m` is: as its nearest in `from` */
  const swings = (m: Mesh, from: readonly (readonly [V, number])[]) => m.P.map((p) => {
    let best = 0, d = Infinity;
    for (const [q, k] of from) {
      const e = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      if (e < d) [best, d] = [k, e];
    }
    return best;
  });
  const flapped = (part: Part, from: readonly (readonly [V, number])[]): Part => ({ ...part, flap: swings(part.mesh, from) });
  // closes what would be seen between the collar and the jacket's neckline
  const under = flip(grid([0, 1].map((k) => Array.from({ length: 81 }, (_, i): V => {
    const a = TURN + ((2 * Math.PI - 2 * TURN) * i) / 80;
    return k ? down(a, 3, 0) : hug(a, jacketTop(a) - 1, 3.5);
  }))));

  const pocket = (x: number, y: number, half: number, deep: number, lift: number) =>
    rim(flip(grid([0, 0.5, 1].map((k) => Array.from({ length: 7 }, (_, i) => at(torso, torsoN, x + half * (i / 3 - 1), y - deep * k, lift))))), 2.5);
  const button = (y: number) => ellipsoid(at(torso, torsoN, 5, y, 4), [8.5, 8.5, 4], 8);

  const jacket: Part[] = [
    still('hopsack:suit', merge(rim(jacketBody, 3), under, pocket(112, -545, 36, 20, 2.5), pocket(-112, -545, 36, 20, 2.5), pocket(114, -300, 27, 8, 2.5)), '#2c3850', 0.88),
    // the sleeves alone hang from the arms
    part('hopsack:sleeves', sleeved(merge(rim(sleeveL.mesh, 3), rim(sleeveR.mesh, 3))), '#2c3850', 0.88),
    still('hopsack:lapels', merge(lapels[0]!.face, lapels[1]!.face), '#35445f', 0.72),
    // the collar by itself: its outer edge is stiff cloth (src/collar.ts)
    flapped(still('hopsack:collar', solid(jacketCollar.mesh, 2.5), '#35445f', 0.72), jacketCollar.free),
    still('plain:seams', merge(seams, lapels[0]!.seam, lapels[1]!.seam), '#141a28', 0.8),
    flapped(still('plain:collar-seam', jacketCollar.seam, '#141a28', 0.8), jacketCollar.free),
    still('plain:suit-buttons', merge(button(BREAK - 6), button(-428)), '#151821', 0.35),
    part('linen:cuffs', cuffs, '#e4e9f1', 0.75),
    still('linen:pocket-square', pocket(114, -292, 18, 9, 4), '#e8e8e6', 0.8),
  ];

  // ---- the shirt: its front lies `SHIRT` under the jacket's, the band stands on the neck, the leaves turn down from it
  // (above the collar's foot it stays inside the band, or it would come out over the leaves)
  const tucked = (p: V): V => {
    const a = Math.atan2(p[0] - cx, p[2] - NECK_Z), foot = collarFoot(Math.abs(a)), r = Math.hypot(p[0] - cx, p[2] - NECK_Z);
    if (p[1] < foot - 14) return p;
    const k = Math.min((radius(a, p[1]) + COLLAR.ease - 2.5) / r, 1);
    return [cx + (p[0] - cx) * k, p[1], NECK_Z + (p[2] - NECK_Z) * k];
  };
  const inner: Mesh = { P: torso.P.map((p, i) => tucked(sub(p, mul(torsoN[i]!, SHIRT)))), F: torso.F };
  // (no lower than the tie: below it the jacket is closed)
  const shirtFront = clip(inner, (p) => (p[2] < -80 ? -1 : Math.min(OPEN + 26 - 14 * smooth(-230, -190, p[1]) - Math.abs(p[0] - cx), p[1] - WAIST + 30)));
  const innerN = normals(shirtFront);
  const bandSheet = (gap: number) => {
    const round = Array.from({ length: 97 }, (_, i) => gap + ((2 * Math.PI - 2 * gap) * i) / 96);
    const tall = (a: number) => standTall(Math.acos(Math.cos(a)));
    const foot = (a: number) => collarFoot(Math.acos(Math.cos(a)));
    return grid([-10, 0, 0.5, 1].map((k) => round.map((a) => (k < 0 ? hug(a, foot(a) + k, COLLAR.ease - 1.5) : hug(a, foot(a) + k * tall(a), COLLAR.ease - 0.5 * k)))));
  };

  // the knot: a double Windsor, wide and symmetrical, its top between the band and under the leaves
  const knotTop = COLLAR.front + COLLAR.standFront - 3, knotTall = 40, knotWide = 38, knotFoot = knotTop - knotTall;
  const zTop = hug(0, knotTop, COLLAR.ease)[2] + 7, zFoot = at(shirtFront, innerN, 0, knotFoot)[2] + 11;
  const knotZ = (x: number, y: number) => {
    const k = Math.min(Math.max((knotTop - y) / knotTall, 0), 1), half = knotWide / 2 - (knotWide / 2 - 10) * k ** 1.15;
    return zTop + (zFoot - zTop) * k - 7 * Math.min(Math.abs(x) / half, 1) ** 2;
  };
  const knot = (() => {
    const face = grid(Array.from({ length: 13 }, (_, i) => {
      const k = i / 12, y = knotTop - knotTall * k, half = knotWide / 2 - (knotWide / 2 - 10) * k ** 1.15;
      return Array.from({ length: 17 }, (_, c): V => {
        const x = half * (c / 8 - 1);
        return [cx + x, y, knotZ(x, y)];
      });
    }));
    return solid(flip(face), 7);
  })();
  const blade = flip(grid(Array.from({ length: 61 }, (_, i) => {
    const t = i / 60, y = knotFoot + 6 + (TIE_END + 2 - knotFoot - 6) * t;
    const half = (10 + 19 * t ** 0.9) * Math.min(1, 0.06 + (1 - t) / 0.08), dimple = 2 * Math.exp(-(((knotFoot - y - 14) / 30) ** 2));
    return Array.from({ length: 13 }, (_, c): V => {
      const u = c / 6 - 1, p = at(shirtFront, innerN, u * half, y);
      // under the knot it comes up to the knot's own depth
      const up = (1 - smooth(0, 0.14, t)) * Math.max(zFoot - 9 - p[2] - TIE, 0);
      return [p[0], y, p[2] + TIE + 1.2 * (1 - u * u) - dimple * Math.exp(-((u / 0.3) ** 2)) + up];
    });
  })));

  const collarLeaves = (tie: boolean) => {
    const gap = tie ? 0.05 : 0.24, top = collarFoot(gap) + standTall(gap);
    const spread = tie ? 0.47 : 0.66, startX = tie ? 3 : 16;
    const tipX = startX + COLLAR.point * Math.sin(spread), tipY = top - COLLAR.point * Math.cos(spread);
    const flat = (x: number, y: number, lift: number): V => at(shirtFront, innerN, x, y, lift);
    const sheet = (s: number) => {
      const fold = (t: number): V => {
        const a = gap + t * (Math.PI - gap);
        return hug(s * a, collarFoot(a) + standTall(a) + 0.5, FOLD);
      };
      const behind = (a: number): V => hug(s * a, collarFoot(a) + LEAF, FLARE);
      const keys: [number, V][] = [[0, [cx + s * startX, top - 1, hug(s * gap, top, COLLAR.ease + 3)[2]]], [0.2, flat(s * tipX, tipY, 7)], [0.36, hug(s * 1.1, collarFoot(1.1) - 2, FLARE)], [0.5, behind(gap + 0.5 * (Math.PI - gap))]];
      // one smooth outline from the throat over the point to the side
      const front = curve([keys[0]![1], keys[1]![1]], 10), side = curve([keys[1]![1], keys[2]![1], keys[3]![1], behind(gap + 0.64 * (Math.PI - gap))], 10).slice(0, 21);
      const edge = (t: number): V => {
        if (t >= 0.5) return behind(gap + t * (Math.PI - gap));
        const [line, k] = t <= 0.2 ? [front, t / 0.2] : [side, (t - 0.2) / 0.3];
        const x = k * (line.length - 1), i = Math.min(Math.floor(x), line.length - 2);
        return lerp(line[i]!, line[i + 1]!, x - i);
      };
      const ts = Array.from({ length: 61 }, (_, i) => i / 60);
      const lines = Array.from({ length: 11 }, (_, r) => ts.map((t): V => {
        const k = r / 10, p = lerp(fold(t), edge(t), k);
        let q: V = add(p, mul(norm([p[0] - cx, 0, p[2] - NECK_Z]), 2 * Math.sin(Math.PI * k)));
        // behind the point it goes down round the neck, not straight across to the edge
        const round = smooth(0.3, 0.5, t);
        if (round > 0) q = lerp(q, hug(s * (gap + t * (Math.PI - gap)), q[1], FOLD + (FLARE - FOLD) * Math.sin((Math.PI / 2) * k)), round);
        if (t > 0.34) return q;
        // over the shirt's front, and over the knot: never level with either
        const x = q[0] - cx;
        let z = Math.max(q[2], flat(x, Math.min(q[1], COLLAR.front - 2), 0)[2] + 4);
        if (tie && Math.abs(x) < knotWide / 2 + 5 && q[1] > knotFoot - 4) z = Math.max(z, knotZ(x, q[1]) + 5);
        return [q[0], q[1], z];
      }));
      const m = grid(lines);
      const free = lines.flatMap((l, r) => l.map((q) => [q, (r / 10) ** 1.5] as const));
      return { mesh: s > 0 ? m : flip(m), edge: lines[10]!.slice(0, 31), tip: flat(s * tipX, tipY, 7), start: keys[0]![1], free };
    };
    const [l, r] = [sheet(1), sheet(-1)];
    const faces = merge(l.mesh, r.mesh);
    // the grid's faces point outwards on his left; make sure of it
    const n = normals(l.mesh), outwards = l.mesh.P.reduce((t, p, i) => t + n[i]![0] * (p[0] - cx) + n[i]![2] * (p[2] - NECK_Z), 0);
    const leaves = outwards < 0 ? flip(faces) : faces;
    return { gap, top, left: l, free: [...l.free, ...r.free], leaves, stitch: merge(tube(l.edge.map((p) => add(p, [0, 0, 0.8])), 0.9, 6), tube(r.edge.map((p) => add(p, [0, 0, 0.8])), 0.9, 6)) };
  };
  const shirt = (tie: boolean): { parts: Part[]; collar: ReturnType<typeof collarLeaves>; band: Mesh } => {
    const collar = collarLeaves(tie), band = bandSheet(collar.gap);
    const placket = (): Mesh => rim(flip(grid(Array.from({ length: 31 }, (_, i) => [-9, 0, 9].map((x) => at(shirtFront, innerN, x, -192 + ((TIE_END + 192) * i) / 30, 1.6))))), 1.5);
    const parts = [
      // (open at the neck, it parts in a V)
      collarPart('linen:dress-shirt', merge(rim(tie ? shirtFront : clip(shirtFront, (p) => -190 + 1.1 * Math.abs(p[0] - cx) - p[1]), 2), ...(tie ? [] : [placket()])), '#d5dce8', 0.75),
      // the band stands on the neck; the leaves are stiff cloth (src/collar.ts)
      collarPart('linen:band', solid(band, 1.8), '#f1f4f9', 0.6),
      flapped(collarPart('linen:collar', solid(collar.leaves, 2), '#f1f4f9', 0.6), collar.free),
      flapped(collarPart('plain:collar-stitch', collar.stitch, '#8794a9', 0.8), collar.free),
    ];
    if (!tie) parts.push(still('plain:pearl-buttons', merge(...[-232 + LIFT, -272 + LIFT, -312, -352].map((y) => ellipsoid(at(shirtFront, innerN, 0, y, 3.6), [4, 4, 2], 8))), '#c9cbd0', 0.35));
    return { parts, collar, band };
  };
  const closed = shirt(true), unbuttoned = shirt(false);

  Object.assign(sheets, { sleeves: merge(sleeveL.mesh, sleeveR.mesh), shirt: shirtFront, blade, knot, leaves: closed.collar.leaves, band: closed.band, jacket: jacketBody, lapels: merge(lapels[0]!.face, lapels[1]!.face) });

  // ---- what the build's test holds against the references
  {
    const round = (ease: number) => {
      const p = Array.from({ length: 144 }, (_, i) => {
        const a = (2 * Math.PI * i) / 144, b = Math.acos(Math.cos(a));
        return hug(a, collarFoot(b), ease);
      });
      return p.reduce((t, a, i) => t + len(sub(p[(i + 1) % p.length]!, a)), 0);
    };
    const { tip, start } = closed.collar.left;
    // the upper half of the collar's width over the neck's (its foot spreads with the trapezius), seen from the front, three quarters and the side
    const silhouette = (yaw: number) => {
      const across = (p: V) => (p[0] - cx) * Math.cos(yaw) - (p[2] - NECK_Z) * Math.sin(yaw);
      const span = (p: V[]) => Math.max(...p.map(across)) - Math.min(...p.map(across));
      const neck = Array.from({ length: 72 }, (_, i) => {
        const a = (2 * Math.PI * i) / 72, b = Math.acos(Math.cos(a));
        return hug(a, collarFoot(b) + standTall(b) / 2, 0);
      });
      return span(closed.band.P.slice(closed.band.P.length / 2)) / span(neck);
    };
    // the shoulder from the front: the jacket's top line, out from the collar to the sleeve's head
    const all = [...jacketBody.P, ...sleeveL.mesh.P];
    const top = (x: number) => Math.max(...all.filter((p) => Math.abs(p[0] - cx - x) < 4).map((p) => p[1]));
    const width = (y: number) => 2 * Math.max(...sleeveL.mesh.P.filter((p) => Math.abs(p[1] - y) < 6).map((p) => p[0] - cx));
    Object.assign(measured, {
      neck: round(0), collarBand: round(COLLAR.ease), standFront: COLLAR.standFront, standBack: COLLAR.standBack,
      pointLength: len(sub(tip, start)), spread: (2 * Math.atan2(Math.abs(tip[0] - start[0]), start[1] - tip[1]) * 180) / Math.PI,
      showsAboveJacket: standTall(Math.PI) - LEAF, lapel: LAPEL, knotWide, knotTall,
      shoulderSlope: (Math.atan2(top(130) - top(190), 60) * 180) / Math.PI,
      shoulderWidth: Math.max(width(-250), width(-270), width(-290), width(-310)),
      silhouetteFront: silhouette(0), silhouetteThreeQuarter: silhouette(Math.PI / 4), silhouetteSide: silhouette(Math.PI / 2),
    });
  }

  return {
    'shirt-dress': closed.parts,
    'shirt-open': unbuttoned.parts,
    tie: [still('silk:tie', merge(knot, rim(blade, 1.5)), '#6a1a28', 0.42)],
    'jacket-suit': jacket,
  };
}
