// Hats and glasses, built on the head as it is (face mm, origin between the eyes): a hat is the head's own surface above
// its rim plane, moved out and shaped; glasses rest on the nose and reach over the ears. `clip`: where hair is covered and
// not drawn (src/wardrobe.ts): above the plane n·p = d, inside the balls, and in the slab under a headset's band.
import { type fit, type V } from './fit.ts';
import { add, cross, dot, ellipsoid, flip, grid, lerp, merge, mul, norm, normals, offset, resample, rim, smooth, sub, tube, type Mesh } from './geo.ts';
import { hex, type Part } from './glb.ts';

type Fit = Awaited<ReturnType<typeof fit>>;
export type Clip = { plane?: [number, number, number, number]; balls?: [number, number, number, number][]; slab?: [number, number, number, number] };

export function headItems(f: Fit): Record<string, { parts: Part[]; clip: Clip }> {
  const { P, F } = f.head;
  // each triangle's corner and two edges, flat: the ray test runs tens of thousands of times
  const tri = new Float64Array(9 * F.length);
  F.forEach(([a, b, c], i) => tri.set([...P[a]!, ...sub(P[b]!, P[a]!), ...sub(P[c]!, P[a]!)], 9 * i));
  /** the furthest hit of the ray from `o` along `d` on the head, mm */
  const reach = (o: V, d: V) => {
    const [ox, oy, oz] = o, [dx, dy, dz] = d;
    let best = 0;
    for (let i = 0; i < tri.length; i += 9) {
      const ax = tri[i + 3]!, ay = tri[i + 4]!, az = tri[i + 5]!, bx = tri[i + 6]!, by = tri[i + 7]!, bz = tri[i + 8]!;
      const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx, det = ax * px + ay * py + az * pz;
      if (det < 1e-9 && det > -1e-9) continue;
      const sx = ox - tri[i]!, sy = oy - tri[i + 1]!, sz = oz - tri[i + 2]!, u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * az - sz * ay, qy = sz * ax - sx * az, qz = sx * ay - sy * ax, v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const t = (bx * qx + by * qy + bz * qz) / det;
      if (t > best) best = t;
    }
    return best;
  };
  const O: V = [0, 5, -80];

  /** the rim plane through a height at the front (z = 0) and one at the back (z = -160), tipped `roll` to his right */
  const rimPlane = (yFront: number, yBack: number, roll = 0): [number, number, number, number] => {
    const n = norm([-roll, 1, -(yFront - yBack) / 160]);
    return [n[0], n[1], n[2], dot(n, [0, yFront, 0])];
  };
  /**
   * The cap over the head above the plane: `around` x `rings`, from the top down to `below` mm under the rim. `shape` moves
   * each point: a = azimuth (0 = front), t = 0 at the top, 1 at the rim; returns extra mm along the ray and an offset.
   */
  const shell = (plane: [number, number, number, number], gap: number, shape: (a: number, t: number) => { out?: number; move?: V } = () => ({}), below = 5, around = 72, rings = 22) => {
    const n: V = [plane[0], plane[1], plane[2]], fwd = norm(sub([0, 0, 1], mul(n, n[2]))), side = cross(n, fwd);
    const height = dot(n, O) - plane[3];
    const ray = (a: number, el: number): V => {
      const flat = add(mul(fwd, Math.cos(a)), mul(side, Math.sin(a)));
      return norm(add(mul(flat, Math.cos(el)), mul(n, Math.sin(el))));
    };
    // where each azimuth's surface meets the plane
    const low = Array.from({ length: around }, (_, i) => {
      let lo = -1.2, hi = 1.55;
      for (let k = 0; k < 14; k++) {
        const el = (lo + hi) / 2, d = ray((2 * Math.PI * i) / around, el);
        if (height + (reach(O, d) + gap) * dot(d, n) > -below) hi = el;
        else lo = el;
      }
      return hi;
    });
    const rows: V[][] = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      rows.push(Array.from({ length: around }, (_, i) => {
        const a = (2 * Math.PI * i) / around, el = Math.PI / 2 + (low[i]! - Math.PI / 2) * t, d = ray(a, el), s = shape(a, t);
        return add(add(O, mul(d, reach(O, d) + gap + (s.out ?? 0))), s.move ?? [0, 0, 0]);
      }));
    }
    // even out the hollows the head's own surface leaves
    for (let pass = 0; pass < 4; pass++)
      for (let r = 1; r < rings; r++)
        rows[r] = rows[r]!.map((p, i) => lerp(p, mul(add(add(rows[r - 1]![i]!, rows[r + 1]![i]!), add(rows[r]![(i + 1) % around]!, rows[r]![(i + around - 1) % around]!)), 0.25), 0.5));
    const m = grid(rows, true);
    const out = normals(m).reduce((s, nr, i) => s + dot(nr, sub(m.P[i]!, O)), 0);
    return { mesh: out < 0 ? flip(m) : m, edge: rows[rings]!, rows };
  };
  const part = (name: string, mesh: Mesh, colour: string, rough: number, metal = 0): Part => ({ name, mesh, colour: hex(colour), rough, metal });
  const items: Record<string, { parts: Part[]; clip: Clip }> = {};

  // ---- the ears: the head's furthest points to each side
  const ear = (s: number): V => {
    const max = Math.max(...P.filter((p) => p[1] < 25 && p[1] > -50).map((p) => p[0] * s));
    const tip = P.filter((p) => p[0] * s > max - 9 && p[1] < 25 && p[1] > -50);
    return mul(tip.reduce(add, [0, 0, 0] as V), 1 / tip.length);
  };
  const L = ear(1), R = ear(-1);

  // ---- beanie: close on the head, slouched at the back, with a turned-up ribbed cuff
  {
    const plane = rimPlane(52, -22);
    const body = shell(plane, 5, (a, t) => ({ out: 3 * smooth(0.75, 0, t) + 0.8 * Math.sin(a * 36) * smooth(0.2, 0.6, t), move: [0, 14 * smooth(0.65, 0, t), -16 * smooth(0.65, 0, t)] }), 8, 96);
    const cuff = body.rows.slice(-6).map((row, r) => row.map((p, i) => add(O, mul(sub(p, O), 1 + (0.03 + 0.012 * Math.sin((i / 96) * Math.PI * 2 * 48)) * Math.min(1, Math.min(r, 5 - r) + 0.5)))));
    const roll = tube(body.edge.map((p) => add(O, mul(sub(p, O), 1.012))), 3.4, 8, true);
    const cuffMesh = grid(cuff, true);
    items['beanie'] = { parts: [part('knit:beanie', merge(body.mesh, orient(cuffMesh, O), roll), '#3b4a43', 1)], clip: { plane } };
  }
  // ---- beret: a soft flat disc, pulled down to his right, on a band
  {
    const plane = rimPlane(62, 14, 0.2);
    const n: V = [plane[0], plane[1], plane[2]];
    const body = shell(plane, 5, (a, t) => {
      const fwd = norm(sub([0, 0, 1], mul(n, n[2]))), side = cross(n, fwd);
      const flat = add(mul(fwd, Math.cos(a)), mul(side, Math.sin(a)));
      const puff = Math.sin(Math.PI * Math.min(t * 1.05, 1)) ** 0.7;
      const lean = 1 + 0.9 * smooth(0.2, -1, flat[0]);
      return { out: 9 * smooth(1, 0.3, t), move: add(mul(flat, 27 * puff * lean), mul(n, -10 * puff * t - 9 * puff * smooth(0.2, -1, flat[0]) + 3 * Math.sin(a * 3 + t * 4) * puff)) };
    }, 4, 80, 26);
    const band = tube(body.edge, 4.2, 8, true);
    const top = body.rows[0]![0]!;
    const stalk = tube([add(top, [0, -2, 0]), add(top, [-1, 9, -1])], 2.6, 8);
    items['beret'] = { parts: [part('velvet:beret', merge(body.mesh, band, stalk), '#171012', 0.9)], clip: { plane } };
  }
  // ---- the pilot's cap and headset
  /** a light aircraft (low wing, straight and square like a Cherokee's) as raised stitching on the front of the crown at `y` */
  const planeBadge = (crown: Mesh, y: number) => {
    const surface = (x: number, v: number): V => {
      let z = -1e3;
      for (const t of crown.F) {
        const [a, b, c] = t.map((i) => crown.P[i]!) as [V, V, V];
        const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        const l = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (v - c[1])) / d;
        const m = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (v - c[1])) / d;
        if (l >= -1e-6 && m >= -1e-6 && l + m <= 1 + 1e-6) z = Math.max(z, l * a[2] + m * b[2] + (1 - l - m) * c[2]);
      }
      return [x, v, z];
    };
    const SIZE = 0.82;
    // a shape as rows (height, half width) round x = 0, nose up; the ridges are the stitches
    const shape = (rows: [number, number][], steps: number, across: number) =>
      grid(rows.flatMap(([v, w], i) => {
        const next = rows[i + 1];
        return (next ? Array.from({ length: steps }, (_, k) => k / steps) : [0]).map((k) => {
          const vv = v + ((next?.[0] ?? v) - v) * k, ww = w + ((next?.[1] ?? w) - w) * k;
          return Array.from({ length: across + 1 }, (_, c): V => add(surface(SIZE * ww * ((2 * c) / across - 1), y + SIZE * vv), [0, 0, 1.8 + 0.6 * ((c + i + k * steps) % 2)]));
        });
      }));
    const fuselage = shape([[16, 0.8], [14, 2.6], [9, 3.4], [2, 3.4], [-8, 2], [-15, 1.2]], 3, 6);
    const wing = shape([[5.5, 22], [4.5, 24], [-2.5, 24], [-3.5, 22]], 3, 36);
    const tail = shape([[-10, 8], [-11, 9.5], [-14.5, 9.5], [-15.5, 8]], 2, 16);
    const prop = shape([[18.4, 8], [16.4, 8]], 2, 12);
    const m = merge(fuselage, wing, tail, prop);
    return normals(m).reduce((t, n) => t + n[2], 0) < 0 ? flip(m) : m;
  };
  const capPlane = rimPlane(52, -5);
  const cap = (() => {
    const body = shell(capPlane, 5, (a, t) => ({ out: 7 * smooth(1, 0, Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / 1.4) * smooth(0.1, 0.55, t) * smooth(1, 0.7, t) }), 5);
    const front = body.edge.map((p, i) => [p, Math.atan2(Math.sin((i / 72) * 2 * Math.PI), Math.cos((i / 72) * 2 * Math.PI))] as const).filter(([, a]) => Math.abs(a) < 0.95).sort((x, y) => x[1] - y[1]);
    const bill = [0, 0.25, 0.5, 0.75, 1].map((u) => front.map(([p, a]) => {
      const k = Math.cos((a / 0.95) * (Math.PI / 2)) ** 0.6;
      return add(p, [p[0] * 0.04 * u, 9 * u * k - 5 * u * u * (1 - k), 62 * u * k] as V);
    }));
    const brim = grid(bill);
    const peak = rim(normals(brim)[Math.floor(brim.P.length / 2)]![1] > 0 ? brim : flip(brim), 4);
    const top = body.rows[0]![0]!;
    return [
      part('canvas:cap', merge(body.mesh, peak, tube(body.edge, 2.2, 6, true), ellipsoid(add(top, [0, 2, 0]), [7, 4, 7], 8)), '#1f2a40', 0.9),
      part('plain:cap-badge', planeBadge(body.mesh, body.rows[17]![0]![1] - 2), '#dcd8cc', 0.75),
    ];
  })();
  const headset = (lift: number) => {
    const z = (L[2] + R[2]) / 2 - 4, c: V = [0, (L[1] + R[1]) / 2, z];
    const band = Array.from({ length: 33 }, (_, i) => {
      const a = Math.PI * (i / 32), d: V = [Math.cos(a), Math.sin(a), 0];
      return add(c, mul(d, Math.max(reach(c, d) + lift + 6 * Math.sin(a), 40)));
    });
    band[0] = add(L, [13, 16, -4]);
    band[32] = add(R, [-13, 16, -4]);
    const cups: Mesh[] = [], seals: Mesh[] = [];
    for (const [e, s] of [[L, 1], [R, -1]] as const) {
      const at: V = [e[0] + s * 13, e[1] - 4, e[2]];
      cups.push(ellipsoid(at, [16, 35, 27], 14));
      seals.push(tube(Array.from({ length: 24 }, (_, i) => add(at, [-s * 10, 31 * Math.cos((i / 24) * 2 * Math.PI), 23 * Math.sin((i / 24) * 2 * Math.PI)])), 8, 8, true));
    }
    // the microphone: from his left cup round to in front of the mouth's corner
    const boom = resample([add(L, [20, -20, 8]), [L[0] + 6, -52, -40], [62, -68, 12], [34, -66, reach([34, -66, -80], [0, 0, 1]) - 80 + 12]], 30, false);
    return [
      part('metal:headset-band', merge(tube(band, 3.4, 8), tube(boom, 1.8, 6)), '#8b9096', 0.4, 1),
      part('plain:headset-cups', merge(...cups, tube(band.slice(9, 24), 7, 10), ellipsoid(boom.at(-1)!, [9, 6, 6], 10)), '#14161a', 0.45),
      part('plain:headset-seals', merge(...seals), '#26211d', 0.8),
    ];
  };
  const cups = [L, R].map((e, i) => [e[0] + (i ? -8 : 8), e[1] - 4, e[2], 34] as [number, number, number, number]);
  const bandZ = (L[2] + R[2]) / 2 - 4;
  items['cap'] = { parts: cap, clip: { plane: capPlane } };
  items['headset'] = { parts: headset(12), clip: { balls: cups, slab: [bandZ - 20, bandZ + 20, 0, 0] } };
  items['cap-headset'] = { parts: [...cap, ...headset(17)], clip: { plane: capPlane, balls: cups } };

  // ---- aviators: on the nose's bridge, in front of the brows and lashes, the arms over and behind the ears
  {
    const corneaZ = Math.max(...f.eyes.flatMap((e) => e.P.map((p) => p[2])));
    // the lens' outline round its own middle (his left; mirrored for the right): flat top, deep drop toward the cheek
    const OUTLINE: [number, number][] = [[-22, 13], [-10, 17], [8, 18], [22, 16], [28, 9], [27, -4], [21, -17], [9, -24], [-4, -23], [-15, -16], [-22, -5], [-24, 6]];
    // rounded through its corners (Catmull-Rom)
    const n = OUTLINE.length;
    const round = OUTLINE.flatMap((_, i) => Array.from({ length: 8 }, (_, k) => {
      const [a, b, c, d] = [-1, 0, 1, 2].map((o) => OUTLINE[(i + o + n) % n]!) as [number[], number[], number[], number[]], t = k / 8;
      const at = (j: number) => 0.5 * (2 * b[j]! + (c[j]! - a[j]!) * t + (2 * a[j]! - 5 * b[j]! + 4 * c[j]! - d[j]!) * t * t + (3 * b[j]! - a[j]! - 3 * c[j]! + d[j]!) * t ** 3);
      return [at(0), at(1), 0] as V;
    }));
    const outline = resample(round, 64);
    const mid = 34, height = -3;
    const zAt = (x: number, front: number) => front - 0.0028 * x * x;
    // far enough forward to clear whatever the face keys bring under the lenses
    let surface = corneaZ + 9;
    for (const key of ['', ...f.keys]) {
      const q = key ? f.keyed(key) : P;
      for (const p of q) if (Math.abs(p[0]) > 17 && Math.abs(p[0]) < 64 && p[1] > height - 24 && p[1] < height + 19 && p[2] > -30) surface = Math.max(surface, p[2] + 0.0028 * p[0] * p[0]);
    }
    const front = surface + 4.5;
    const lens = (s: number): Mesh => {
      const rows = [0.02, 0.35, 0.68, 1].map((k) => outline.map((p) => {
        const x = s * (mid + p[0] * k), y = height + p[1] * k;
        return [x, y, zAt(x, front) + 1.6 * (1 - k * k)] as V;
      }));
      const m = grid(rows, true);
      return normals(m).reduce((t, n) => t + n[2], 0) < 0 ? flip(m) : m;
    };
    const rimOf = (s: number) => tube(outline.map((p) => [s * (mid + p[0]), height + p[1], zAt(s * (mid + p[0]), front)] as V), 1.25, 6, true);
    const at = (x: number, y: number): V => [x, y, zAt(x, front)];
    const bridge = merge(
      tube(resample([at(-12, height + 7), add(at(-6, height + 11), [0, 0, 2]), add(at(0, height + 12), [0, 0, 2]), add(at(6, height + 11), [0, 0, 2]), at(12, height + 7)], 16, false), 1.1, 6),
      tube([at(-25, height + 17.5), add(at(0, height + 18.5), [0, 0, 1]), at(25, height + 17.5)], 1.1, 6),
    );
    // the pads sit on the sides of the nose
    const pads = [1, -1].map((s) => {
      const y = height - 4, z = reach([s * 8, y, -60], [0, 0, 1]) - 60 + 1.5;
      return { pad: ellipsoid([s * 8.5, y, z], [1.8, 4, 1.4], 8), stem: tube([at(s * (mid - 23), height + 1), [s * 11, y + 1, z + 5], [s * 8.5, y, z]], 0.7, 5) };
    });
    // each arm runs along the head, rests on the root of the ear and hooks down behind it
    const temple = (e: V, s: number) => {
      const hinge: V = [s * (mid + 28), height + 9, zAt(s * (mid + 28), front)];
      // how wide the head is at a height and depth, so the arm stays just outside it
      const wide = (y: number, z: number, gap = 2.5): V => [s * (reach([0, y, z], [s, 0, 0]) + gap), y, z];
      // the root of the ear's top: the highest the head still stands out past the skull above it
      const skull = reach([0, 34, e[2]], [s, 0, 0]);
      let ear = 20;
      while (ear > -20 && reach([0, ear, e[2] + 4], [s, 0, 0]) < skull + 4) ear -= 1;
      const x = reach([0, ear + 7, e[2]], [s, 0, 0]) + 2;
      const along = [-18, -40, -58].map((z, i): V => wide(hinge[1] + (ear + 3 - hinge[1]) * ((i + 1) / 4), z, 3));
      const rest: V[] = [[s * (x + 1), ear + 3, e[2] + 14], [s * x, ear + 2, e[2] - 2], [s * x, ear - 5, e[2] - 13]];
      const hook = [[-18, 16], [-30, 19], [-40, 17]].map(([d, back]): V => wide(ear - d! * -1, e[2] - back!, 1.8));
      return tube(resample([hinge, add(hinge, [s * 1.5, 0, -9]), ...along, ...rest, ...hook], 56, false), (t) => (t > 0.8 ? 2.1 : 1.15), 6);
    };
    const clearance = front - surface;
    items['aviator'] = {
      parts: [
        part('lens:aviator', merge(lens(1), lens(-1)), '#2b3330', 0.04, 1),
        part('metal:aviator-frame', merge(rimOf(1), rimOf(-1), bridge, ...pads.map((p) => p.stem), temple(L, 1), temple(R, -1)), '#cdd1d6', 0.2, 1),
        part('plain:aviator-pads', merge(...pads.map((p) => p.pad)), '#8d9294', 0.2),
      ],
      clip: {},
    };
    console.log(`aviator: lens plane z ${front.toFixed(1)} mm (cornea ${corneaZ.toFixed(1)}), ${clearance.toFixed(1)} mm in front of the face at its closest, in every key`);
  }
  return items;
}

/** faces away from the point `c` */
function orient(m: Mesh, c: V): Mesh {
  return normals(m).reduce((s, n, i) => s + dot(n, sub(m.P[i]!, c)), 0) < 0 ? flip(m) : m;
}
