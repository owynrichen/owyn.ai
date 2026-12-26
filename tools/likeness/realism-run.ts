// Renders for the realism metrics (owyn-9ah.61; docs/art/realism-loop.md, docs/art/likeness-tests.md "Realism"):
// fixed views (whole head and close-ups) plus every photo's pose at twice the suite's resolution, each as shipped,
// without hair, and in clay with and without hair. realism.py turns them into numbers.
// Privacy: `*_rgb`, `*_skin` and `*_albedo` show Owyn's face: share only, never opened by an agent. `*_clayhair`,
// `*_claybald` and `*_normal` carry no photo or scan colour and are safe to view.
import path from 'node:path';

type Vec = number[];
export type RealView = { w: number; h: number; fullW: number; fullH: number; offX: number; offY: number; fy: number; R: number[][]; t: Vec } & Record<string, unknown>;
type Render = (view: object, file: string) => Promise<void>;

/** Camera looking at `m` (model space, m) from yaw/pitch degrees (pitch > 0: from above), `field` m across `px`. */
export function lookView(m: Vec, yawDeg: number, pitchDeg: number, field: number, px: number, d = 0.6): RealView {
  const a = (yawDeg * Math.PI) / 180, e = (pitchDeg * Math.PI) / 180;
  const fwd = [-Math.sin(a) * Math.cos(e), -Math.sin(e), -Math.cos(a) * Math.cos(e)];
  const right = [Math.cos(a), 0, -Math.sin(a)];
  const down = [
    fwd[1]! * right[2]! - fwd[2]! * right[1]!,
    fwd[2]! * right[0]! - fwd[0]! * right[2]!,
    fwd[0]! * right[1]! - fwd[1]! * right[0]!,
  ];
  const R = [right, down, fwd];
  const C = m.map((x, i) => x - d * fwd[i]!);
  return { w: px, h: px, fullW: px, fullH: px, offX: 0, offY: 0, fy: (px * d) / field, R, t: R.map((r) => -(r[0]! * C[0]! + r[1]! * C[1]! + r[2]! * C[2]!)) };
}

/** What the whole-head views look at: the middle of the head's rest box, about eye level. */
export const headCentre = (box: { min: Vec; max: Vec }): Vec => box.min.map((x, i) => (x + box.max[i]!) / 2);

/** The fixed views: [name, landmarks whose mean is the target, yaw, pitch, field in m]. */
export const FIXED_VIEWS = [
  ['front', [6], 0, 0, 0.28],
  ['q34R', [6], 35, 0, 0.28],
  ['q34L', [6], -35, 0, 0.28],
  ['profR', [234, 454], 88, 0, 0.3],
  ['profL', [234, 454], -88, 0, 0.3],
  ['below', [152], 0, -35, 0.2],
  ['cu-beardedgeR', [425, 434], 40, 0, 0.08],
  ['cu-beardedgeL', [205, 214], -40, 0, 0.08],
  ['cu-eyes', [168], 0, 0, 0.13],
  ['cu-mouth', [0, 17], 0, 0, 0.09],
] as const;

/** Beard parallax: [name, target landmarks, yaw]; each is rendered 3 deg either side of its yaw. */
const PARALLAX_VIEWS = [['front', [17, 152], 0], ['cheekR', [434, 397], 35], ['cheekL', [214, 172], -35]] as const;

export async function realismRenders(o: {
  render: Render; skinPoints: (v: object, pts: number[][]) => Promise<Array<Vec | null>>; site: Render | null; model3d: Array<Vec | null>; photos: Record<string, any>; poses: Record<string, any>; work: string; px?: number;
  /** The lips' true border (data/art/lip-border.json): landmark id -> place on the head. */
  lipBorder?: Record<string, Vec>;
}) {
  const { render, model3d, photos, poses, work } = o;
  const px = o.px ?? 900;
  const file = (n: string) => path.join(work, `real-${n}.png`);
  const project = (v: RealView, p: Vec) => {
    const q = v.R.map((r, i) => r[0]! * p[0]! + r[1]! * p[1]! + r[2]! * p[2]! + v.t[i]!);
    return [(v.fy * q[0]!) / q[2]! + v.fullW / 2 - v.offX, (v.fy * q[1]!) / q[2]! + v.fullH / 2 - v.offY];
  };
  const set = async (n: string, v: RealView, r: Render, passes: string[]) => {
    const kind: Record<string, object> = {
      rgb: {}, skin: { bald: true }, clayhair: { clayHair: true }, claybald: { clayHair: true, bald: true },
      albedo: { pass: 'albedo' }, normal: { pass: 'normal' },
    };
    for (const k of passes) await r({ ...v, ...kind[k] }, file(`${n}_${k}`));
    return Object.fromEntries(passes.map((k) => [k, file(`${n}_${k}`)]));
  };
  const fixed: Record<string, unknown> = {};
  for (const [name, ids, yaw, pitch, field] of FIXED_VIEWS) {
    const pts = ids.map((i) => model3d[i]).filter((p): p is Vec => !!p);
    if (!pts.length) continue;
    const v = lookView([0, 1, 2].map((i) => pts.reduce((a, p) => a + p[i]!, 0) / pts.length), yaw, pitch, field, px);
    const passes = name === 'front' ? ['rgb', 'skin', 'clayhair', 'claybald', 'albedo', 'normal'] : ['clayhair', 'claybald'];
    if (name === 'cu-eyes' || name === 'cu-mouth') passes.push('albedo', 'normal'); // blocks and odd colours (realism.py patch.*)
    fixed[name] = {
      mmPx: (field * 1000) / px,
      lm: model3d.map((p) => (p ? project(v, p) : null)),
      ...(name === 'cu-mouth' && o.lipBorder ? { lipBorder: Object.fromEntries(Object.entries(o.lipBorder).map(([i, p]) => [i, project(v, p)])) } : {}),
      files: await set(name, v, render, passes),
      site: o.site ? await set(`site-${name}`, v, o.site, ['clayhair', 'claybald']) : null,
    };
  }
  // small head turn: skin points under a grid, where they land in the turned view, and where 1 mm above them lands
  const parallax: Record<string, unknown> = {};
  for (const [name, ids, yaw] of PARALLAX_VIEWS) {
    const pts = ids.map((i) => model3d[i]).filter((p): p is Vec => !!p);
    if (!pts.length) continue;
    const c = [0, 1, 2].map((i) => pts.reduce((a, p) => a + p[i]!, 0) / pts.length);
    const field = 0.08;
    const [a, b] = [-3, 3].map((d) => lookView(c, yaw + d, 0, field, px));
    const grid = Array.from({ length: 196 }, (_, i) => [(((i % 14) + 1) * px) / 15, ((Math.floor(i / 14) + 1) * px) / 15]);
    const skin = await o.skinPoints(a!, grid);
    parallax[name] = {
      mmPx: (field * 1000) / px,
      points: skin.flatMap((s) => {
        if (!s) return [];
        const p = s.slice(0, 3), up = p.map((x, i) => x + 0.001 * s[3 + i]!);
        return [[project(a!, p), project(b!, p), project(a!, up), project(b!, up)]];
      }),
      a: await set(`px-${name}-a`, a!, render, ['clayhair', 'claybald']),
      b: await set(`px-${name}-b`, b!, render, ['clayhair']),
    };
  }
  const pairs: Record<string, unknown> = {};
  const K = 2; // pair resolution over the suite's crop
  for (const [name, ph] of Object.entries(photos)) {
    const b = ph.view;
    const v = { ...b, w: b.w * K, h: b.h * K, fullW: b.fullW * K, fullH: b.fullH * K, offX: b.offX * K, offY: b.offY * K, fy: b.fy * K, R: poses[name].R, t: poses[name].t };
    if ((ph.blend?.jawOpen ?? 0) > 0.25) v.morphs = ph.blend;
    pairs[name] = {
      k: K, size: v.w, view: b, mmPx: (1000 * poses[name].dist_m) / v.fy, yaw: poses[name].yaw_deg, blend: ph.blend, lm: ph.lm,
      files: await set(name, v, render, ['rgb', 'skin', 'clayhair', 'claybald']),
    };
  }
  return { fixed, parallax, pairs };
}
