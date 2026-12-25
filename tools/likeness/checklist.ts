// Realism checklist (owyn-9ah.61; docs/art/realism-loop.md "Quality checklist"): pass/fail per head from one or more
// `--realism` runs. Runs of one GLB (same sha256) are averaged. Numbers only.
//   npx tsx tools/likeness/checklist.ts <run id | results.json> ... [--json]     exit 1 if a head fails a blocking check
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

type Nums = Record<string, number>;
export interface Check {
  id: string;
  what: string;
  /** null = not measured in this run */
  value: (m: Nums) => number | null;
  min?: number;
  max?: number;
  /** how much the score moves between heads whose closed face is identical (a9/a10 and b2/b3, 2026-12-24): the solved
   * photo poses and landmarks shift a little with every GLB. Repeats of one GLB are identical and hide this. */
  noise?: number;
  /** blocks publishing head.glb; the others are reported */
  block?: boolean;
}

const get = (m: Nums, k: string) => (Number.isFinite(m[k]) ? m[k]! : null);
const over = (keys: string[], f: (v: number[]) => number) => (m: Nums) => {
  const v = keys.map((k) => get(m, k)).filter((x): x is number => x !== null);
  return v.length ? f(v) : null;
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const maxAbs = (v: number[]) => Math.max(...v.map(Math.abs));
const cross = (rs: string[], ch: string, bs: string[]) => rs.flatMap((r) => bs.map((b) => `real.tex.${r}.${ch}.${b}.log2`));
const PATCH = { periocular: 'around the eyes', perioral: 'around the mouth', lips: 'lips' };
const BARE = ['cheek', 'nose', 'underEye'];

/** Limits: log2 ratios to the photos allow what the photos differ by among themselves; perceptual and histogram scores
 * must reach the worst fifth of photo-against-photo pairs; geometry limits come from the hair spec and synthetic tests. */
export const CHECKS: Check[] = [
  { id: 'skin.pores', what: 'skin detail 0.35-1.4 mm vs photos (log2; < 0 = too smooth)', value: over(cross(BARE, 'L', ['fine', 'pore']), mean), min: -0.4, max: 0.5, block: true, noise: 0.07 },
  { id: 'skin.modelling', what: 'skin L* variation 1.4-5.6 mm vs photos (log2)', value: over(cross(BARE, 'L', ['mid', 'blotch']), mean), min: -0.6, max: 0.6, noise: 0.12 },
  { id: 'skin.redBlotch', what: 'redness mottling (a*) 1.4-5.6 mm vs photos (log2)', value: over(cross(['forehead', ...BARE], 'a', ['mid', 'blotch']), mean), min: -0.6, max: 0.4, block: true, noise: 0.054 },
  { id: 'skin.saturation', what: 'cheek C*/L* vs photos (log2; > 0 = too saturated)', value: (m) => get(m, 'real.sat.cheek.log2'), min: -0.3, max: 0.3, block: true, noise: 0.22 },
  { id: 'skin.regionTone', what: 'largest a*/b* offset of forehead, nose, under-eye against the cheek, vs photos', value: over(['forehead', 'nose', 'underEye'].flatMap((r) => ['da', 'db'].map((c) => `real.tone.${r}.${c}`)), maxAbs), max: 4, noise: 0.52 },
  { id: 'skin.bakedShade', what: 'shading left in the base colour (5-95 % ratio)', value: (m) => get(m, 'real.albedo.bakedShadeRatio'), max: 1.25, noise: 0.011 },
  { id: 'skin.asymmetry', what: 'left-right difference of the base colour (dE, 4 mm blur)', value: (m) => get(m, 'real.albedo.asymDE'), max: 2.5, noise: 0.043 },
  { id: 'skin.seams', what: 'steepest base-colour gradients on bare skin (p99, dE/mm)', value: (m) => get(m, 'real.albedo.seamGradP99'), max: 4.6, noise: 0.33 },
  // eyes and mouth, base colour only (owyn-9ah.90); limits sit between his clean cheek (block and
  // outlier under 0.02, chroma 2.5 on a9, a10, b5) and what those heads score here; lips also get their own red border
  ...(['periocular', 'perioral', 'lips'] as const).flatMap((r): Check[] => [
    { id: `skin.${r}.block`, what: `${PATCH[r]}: area with detail missing or far too strong (fill, blur, hair, hard edges)`, value: (m) => get(m, `real.patch.${r}.block`), max: r === 'lips' ? 0.15 : 0.05, block: true, noise: 0.01 },
    { id: `skin.${r}.chroma`, what: `${PATCH[r]}: colour steps (a*b* gradient p95, per mm)`, value: (m) => get(m, `real.patch.${r}.chroma`), max: r === 'lips' ? 5.5 : 4, block: true, noise: 0.1 },
    { id: `skin.${r}.outlier`, what: `${PATCH[r]}: area with odd colours`, value: (m) => get(m, `real.patch.${r}.outlier`), max: 0.05, block: true, noise: 0.01 },
  ]),
  { id: 'skin.lips.bare', what: 'lips no redder than the cheek (share of area)', value: (m) => get(m, 'real.patch.lips.bare'), max: 0.1, block: true, noise: 0.01 },
  { id: 'beard.strands', what: 'strand coherence, chin from the front', value: (m) => get(m, 'real.beard.neutral.front.strandCoh'), min: 0.45, block: true, noise: 0.013 },
  { id: 'beard.contrast', what: 'beard L* contrast 0.35-1.4 mm, chin and jaw, vs photos (log2; < 0 = flat)', value: over(cross(['chin', 'jaw'], 'L', ['fine', 'pore']), mean), min: -0.4, max: 0.6, block: true, noise: 0.052 },
  { id: 'beard.height', what: 'apparent height under a 6 deg turn (mm)', value: (m) => get(m, 'real.beard.parallax.heightMm'), min: 3, block: true, noise: 0.26 },
  { id: 'beard.outline', what: 'chin outline roughness in profile (mm)', value: (m) => get(m, 'real.beard.neutral.profile.roughMm'), min: 0.3, noise: 0.013 },
  { id: 'beard.edgeWidth', what: 'cheek-edge transition (mm)', value: (m) => get(m, 'real.beard.neutral.edgeWidthMm'), min: 4, max: 15, noise: 0.16 },
  { id: 'beard.edgeSpecks', what: 'specks in the edge transition (per cm2)', value: (m) => get(m, 'real.beard.neutral.edgeSpecks'), max: 30, block: true, noise: 1.5 },
  { id: 'beard.edgeJag', what: 'cheek-edge teeth (mm RMS)', value: (m) => get(m, 'real.beard.neutral.edgeJagMm'), max: 1.5, noise: 0.01 },
  { id: 'beard.contactShadow', what: 'beard darkens the skin beside it (L*, site light)', value: (m) => get(m, 'real.beard.site.contactShadowDL'), min: 1, noise: 0.01 },
  { id: 'beard.coverage', what: 'coverage error vs photos', value: (m) => get(m, 'hair.beardCoverageErr'), max: 0.15, noise: 0.023 },
  { id: 'hair.scalpGap', what: 'largest scalp gap (mm2)', value: (m) => get(m, 'hairqa.scalp.gapMm2'), max: 15, noise: 4.1 },
  { id: 'hair.sideburn', what: 'sideburn coverage dip (worse side)', value: over(['hairqa.sideburnL.dip', 'hairqa.sideburnR.dip'], (v) => Math.max(...v)), max: 0.25, noise: 0.27 },
  { id: 'eyes.aperture', what: 'eye opening error', value: (m) => get(m, 'eyeApertureErr'), max: 0.15, noise: 0.035 },
  { id: 'eyes.lidEdge', what: 'lid edge harder than the photos (log2)', value: (m) => get(m, 'edge.lids'), max: 0.3, noise: 0.07 },
  { id: 'mouth.hole', what: 'background through the open mouth (px)', value: over(['jawOpen50', 'aa', 'O'].map((s) => `mouth.${s}.holePx`), (v) => Math.max(...v)), max: 10, block: true },
  { id: 'mouth.innerLift', what: 'mouth interior lighter than the lips (L*)', value: over(['jawOpen50', 'aa', 'O'].map((s) => `mouth.${s}.innerLift`), (v) => Math.max(...v)), max: 3 },
  { id: 'shape.nme', what: 'landmark error', value: (m) => get(m, 'nme'), max: 0.08, noise: 0.02 },
];

/** Perceptual checks: the limit is the 80th percentile of photo-against-photo scores stored with the run. */
export const PERCEPTUAL: Record<string, number> = {
  'perc.lpips.skin': 0.0047,
  'perc.lpips.beard': 0.0068,
  'perc.lpips.eyes': 0.0085,
  'perc.dists.face': 0.003,
  'perc.dists.beard': 0.0082,
  'perc.dists.cheek': 0.025,
  'hist.cheek': 0.55,
  'hist.jaw': 1.5,
  'hist.moustache': 0.56,
}; // -> twin noise
export const perceptualChecks = (spread: Record<string, number[] | number>): Check[] =>
  Object.entries(PERCEPTUAL).flatMap(([k, noise]) => {
    const s = spread[k];
    return Array.isArray(s) ? [{ id: k, what: `${k} vs photo-against-photo (median ${s[1]!.toFixed(2)})`, value: (m: Nums) => get(m, `real.${k}`), max: +s[2]!.toFixed(3), noise }] : [];
  });

export interface Row { check: Check; value: number | null; noise: number; pass: boolean | null; marginal: boolean; }

/** Averages the runs, then applies the limits. `noise` is the twin noise or half the range between the runs, whichever is
 * larger; `marginal` = the limit is within that noise, so the verdict could flip. */
export function evaluate(runs: Nums[], checks: Check[]): Row[] {
  return checks.map((check) => {
    const v = runs.map((r) => check.value(r)).filter((x): x is number => x !== null);
    if (!v.length) return { check, value: null, noise: 0, pass: null, marginal: false };
    const value = mean(v);
    const noise = Math.max((Math.max(...v) - Math.min(...v)) / 2, check.noise ?? 0);
    const marginal = [check.min, check.max].some((l) => l !== undefined && Math.abs(value - l) < noise);
    return { check, value, noise, marginal, pass: value >= (check.min ?? -Infinity) && value <= (check.max ?? Infinity) };
  });
}

function main(args: string[]) {
  const ids = args.filter((a) => !a.startsWith('--'));
  const root = path.resolve(import.meta.dirname, '../..');
  let review = '';
  const dir = (id: string) => {
    if (id.endsWith('.json')) return path.dirname(id);
    review ||= JSON.parse(execFileSync('node', [path.join(root, 'tools/art-share.mjs'), 'paths']).toString()).dev.review;
    return path.join(review, 'likeness-tests', id);
  };
  type Spread = Record<string, number[] | number>;
  const heads = new Map<string, { name: string; runs: Nums[]; spread: Record<string, number[] | number> }>();
  for (const id of ids) {
    const r = JSON.parse(fs.readFileSync(path.join(dir(id), 'results.json'), 'utf8'));
    const f = path.join(dir(id), 'realism.json');
    const h = heads.get(r.glbSha256) ?? { name: r.label ?? r.glb, runs: [] as Nums[], spread: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).spread : ({} as Spread) };
    h.runs.push(r.aggregate);
    heads.set(r.glbSha256, h);
  }
  const cols = [...heads.values()].map((h) => ({ ...h, rows: evaluate(h.runs, [...CHECKS, ...perceptualChecks(h.spread)]) }));
  if (args.includes('--json')) console.log(JSON.stringify(cols.map((c) => ({ head: c.name, rows: c.rows.map((r) => ({ id: r.check.id, value: r.value, noise: r.noise, pass: r.pass, marginal: r.marginal })) })), null, 1));
  else {
    const f = (x: number) => x.toFixed(Math.abs(x) >= 10 ? 0 : 2);
    console.log(`| Check | Limit | Noise | ${cols.map((c) => c.name).join(' | ')} |\n| --- | --- | --- | ${cols.map(() => '---').join(' | ')} |`);
    cols[0]?.rows.forEach(({ check }, i) => {
      const lim = [check.min !== undefined ? `≥ ${check.min}` : '', check.max !== undefined ? `≤ ${check.max}` : ''].filter(Boolean).join(', ');
      console.log(`| ${check.block ? '**' : ''}\`${check.id}\`${check.block ? '**' : ''} ${check.what} | ${lim} | ${check.noise ?? '-'} | ${cols.map((c) => { const r = c.rows[i]!; return r.value === null ? '-' : `${r.pass ? '' : '✗ '}${f(r.value)}${r.marginal ? ' ~' : ''}`; }).join(' | ')} |`);
    });
    for (const c of cols) console.log(`\n${c.name}: ${c.rows.filter((r) => r.pass).length} pass, ${c.rows.filter((r) => r.pass === false).length} fail (${c.rows.filter((r) => r.pass === false && r.check.block).length} blocking)`);
  }
  // a blocking check that wasn't measured is not a pass
  if (cols.some((c) => c.rows.some((r) => r.check.block && !r.pass))) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main(process.argv.slice(2));
