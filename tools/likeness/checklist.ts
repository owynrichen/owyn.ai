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
  /** how much the score moves when nothing that matters changed (data/art/realism-noise.json, from tools/realism/noise.ts).
   * Repeats of one GLB are identical and hide this. */
  noise?: number;
  /** blocks publishing head.glb; the others are reported */
  block?: boolean;
}

/** The measured noise band per check; `metrics` has it for every raw number. */
const NOISE: Nums = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../data/art/realism-noise.json'), 'utf8')).checks;

const get = (m: Nums, k: string) => (Number.isFinite(m[k]) ? m[k]! : null);
const over = (keys: string[], f: (v: number[]) => number) => (m: Nums) => {
  const v = keys.map((k) => get(m, k)).filter((x): x is number => x !== null);
  return v.length ? f(v) : null;
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const maxAbs = (v: number[]) => Math.max(...v.map(Math.abs));
const cross = (rs: string[], ch: string, bs: string[]) => rs.flatMap((r) => bs.map((b) => `real.tex.${r}.${ch}.${b}.log2`));
const PATCH = { periocular: 'around the eyes', perioral: 'around the mouth', lips: 'lips' };
const DETAIL = { lids: 'upper lids', underEye: 'under the eyes', crowsFeet: "crow's feet", canthus: 'inner eye corners', corners: 'mouth corners', lips: 'lips', lipBorder: 'lip border' };
const EYES = ['lids', 'underEye', 'crowsFeet', 'canthus'];
/** Detail missing, plus what is strong beyond the strongest of his photos (real lid folds and lip lines are far stronger than
 * cheek skin). Around the mouth, and in runs from before owyn-9ah.94, everything far stronger than the cheek counts. */
const blocks = (r: string) => (m: Nums) => {
  const flat = get(m, `real.patch.${r}.flat`), strong = get(m, `real.detail.${r}.strong`);
  const photos = [0, 1, 2].map((i) => get(m, `real.detail.photo.${r}.strong${i}`)).filter((x): x is number => x !== null);
  if (r === 'perioral' || flat === null || strong === null || !photos.length) return get(m, `real.patch.${r}.block`);
  return flat + Math.max(0, strong - Math.max(...photos));
};
const BARE = ['cheek', 'nose', 'underEye'];

/** Limits: log2 ratios to the photos allow what the photos differ by among themselves; perceptual and histogram scores
 * must reach the worst fifth of photo-against-photo pairs; geometry limits come from the hair spec and synthetic tests. */
const LIMITS: Check[] = [
  { id: 'skin.pores', what: 'skin detail 0.35-1.4 mm vs photos (log2; < 0 = too smooth)', value: over(cross(BARE, 'L', ['fine', 'pore']), mean), min: -0.4, max: 0.5, block: true },
  { id: 'skin.modelling', what: 'skin L* variation 1.4-5.6 mm vs photos (log2)', value: over(cross(BARE, 'L', ['mid', 'blotch']), mean), min: -0.6, max: 0.6 },
  { id: 'skin.redBlotch', what: 'redness mottling (a*) 1.4-5.6 mm vs photos (log2)', value: over(cross(['forehead', ...BARE], 'a', ['mid', 'blotch']), mean), min: -0.6, max: 0.4, block: true },
  { id: 'skin.saturation', what: 'cheek C*/L* vs photos (log2; > 0 = too saturated)', value: (m) => get(m, 'real.sat.cheek.log2'), min: -0.3, max: 0.3, block: true },
  { id: 'skin.regionTone', what: 'largest a*/b* offset of forehead, nose, under-eye against the cheek, vs photos', value: over(['forehead', 'nose', 'underEye'].flatMap((r) => ['da', 'db'].map((c) => `real.tone.${r}.${c}`)), maxAbs), max: 4 },
  { id: 'skin.bakedShade', what: 'shading left in the base colour (5-95 % ratio)', value: (m) => get(m, 'real.albedo.bakedShadeRatio'), max: 1.25 },
  { id: 'skin.asymmetry', what: 'left-right difference of the base colour (dE, 4 mm blur)', value: (m) => get(m, 'real.albedo.asymDE'), max: 2.5 },
  { id: 'skin.seams', what: 'steepest base-colour gradients on bare skin (p99, dE/mm)', value: (m) => get(m, 'real.albedo.seamSkinP99'), max: 4 },
  // eyes and mouth, base colour only (owyn-9ah.90); limits sit between his clean cheek (block and
  // outlier under 0.02, chroma 2.5 on a9, a10, b5) and what those heads score here; lips also get their own red border
  ...(['periocular', 'perioral', 'lips'] as const).flatMap((r): Check[] => [
    { id: `skin.${r}.block`, what: `${PATCH[r]}: area with detail missing or far too strong (fill, blur, hair, hard edges)`, value: blocks(r), max: r === 'lips' ? 0.15 : 0.05, block: true },
    { id: `skin.${r}.chroma`, what: `${PATCH[r]}: colour steps (a*b* gradient p95, per mm)`, value: (m) => get(m, `real.patch.${r}.chroma`), max: r === 'lips' ? 5.5 : 4, block: true },
    { id: `skin.${r}.outlier`, what: `${PATCH[r]}: area with odd colours`, value: (m) => get(m, `real.patch.${r}.outlier`), max: 0.05, block: true },
  ]),
  { id: 'skin.lips.bare', what: 'lips no redder than the cheek (share of area)', value: (m) => get(m, 'real.patch.lips.bare'), max: 0.1, block: true },
  // is it his skin there (owyn-9ah.94)? Limits: the usual 0.6 for ratios to photos; `match` has to beat what a photo scores
  // against the others' mirror images (0.39 over the eye regions, 0.40 at the inner corners; photos among themselves 0.52, 0.78)
  ...Object.entries(DETAIL).map(([r, what]): Check => ({
    id: `skin.${r}.detail`, what: `${what}: detail 0.35-2.8 mm vs photos (log2; < 0 = too smooth, > 0 = too rough)`, value: (m) => get(m, `real.detail.${r}.level`),
    min: -0.6, max: 0.6, block: !r.startsWith('lip'),
  })),
  { id: 'skin.underBeard.detail', what: 'philtrum and chin: detail vs his cheek (log2; hair hides them in the photos)', value: over(['philtrum', 'chin'].map((r) => `real.detail.${r}.bare`), (v) => Math.min(...v)), min: -0.6, max: 0.6 },
  { id: 'skin.eyes.even', what: 'around the eyes: detail spread as unevenly as real skin (log2 vs photos; < 0 = uniform, generated)', value: over(EYES.slice(1).map((r) => `real.detail.${r}.even`), mean), min: -0.6, block: true },
  { id: 'skin.eyes.match', what: 'around the eyes: folds and marks where his are (correlation with photos not used for the head)', value: over(EYES.map((r) => `real.detail.${r}.match`), mean), min: 0.4, block: true },
  { id: 'skin.canthus.match', what: 'inner eye corners: the same', value: (m) => get(m, 'real.detail.canthus.match'), min: 0.6, block: true },
  { id: 'beard.strands', what: 'strand coherence, chin from the front', value: (m) => get(m, 'real.beard.neutral.front.strandCoh'), min: 0.45, block: true },
  { id: 'beard.contrast', what: 'beard L* contrast 0.35-1.4 mm, chin and jaw, vs photos (log2; < 0 = flat)', value: over(cross(['chin', 'jaw'], 'L', ['fine', 'pore']), mean), min: -0.4, max: 0.6, block: true },
  { id: 'beard.height', what: 'apparent height under a 6 deg turn (mm)', value: (m) => get(m, 'real.beard.parallax.heightMm'), min: 0.7 }, // advisory while he wears it short (owyn-9ah.106)
  { id: 'beard.outline', what: 'chin outline roughness in profile (mm)', value: (m) => get(m, 'real.beard.neutral.profile.roughMm'), min: 0.3 },
  { id: 'beard.edgeWidth', what: 'cheek-edge transition (mm)', value: (m) => get(m, 'real.beard.neutral.edgeWidthMm'), min: 4, max: 15 },
  { id: 'beard.edgeSpecks', what: 'specks in the edge transition (per cm2)', value: (m) => get(m, 'real.beard.neutral.edgeSpecks'), max: 30, block: true },
  { id: 'beard.edgeJag', what: 'cheek-edge teeth (mm RMS)', value: (m) => get(m, 'real.beard.neutral.edgeJagMm'), max: 1.5 },
  { id: 'beard.contactShadow', what: 'beard darkens the skin beside it (L*, site light)', value: (m) => get(m, 'real.beard.site.contactShadowDL'), min: 0.5 },
  { id: 'beard.coverage', what: 'coverage error vs photos', value: (m) => get(m, 'hair.beardCoverageErr'), max: 0.2 },
  { id: 'hair.scalpGap', what: 'largest scalp gap (mm2)', value: (m) => get(m, 'hairqa.scalp.gapMm2'), max: 15 },
  { id: 'hair.sideburn', what: 'sideburn coverage dip (worse side)', value: over(['hairqa.sideburnL.dip', 'hairqa.sideburnR.dip'], (v) => Math.max(...v)), max: 0.25 },
  { id: 'eyes.aperture', what: 'eye opening error', value: (m) => get(m, 'eyeApertureErr'), max: 0.15 },
  { id: 'eyes.lidEdge', what: 'lid edge harder than the photos (log2)', value: (m) => get(m, 'edge.lids'), max: 0.3 },
  { id: 'mouth.hole', what: 'background through the open mouth (px)', value: over(['jawOpen50', 'aa', 'O'].map((s) => `mouth.${s}.holePx`), (v) => Math.max(...v)), max: 10, block: true },
  { id: 'mouth.innerLift', what: 'mouth interior lighter than the lips (L*)', value: over(['jawOpen50', 'aa', 'O'].map((s) => `mouth.${s}.innerLift`), (v) => Math.max(...v)), max: 3 },
  { id: 'shape.nme', what: 'landmark error', value: (m) => get(m, 'nme'), max: 0.08 },
];

export const CHECKS: Check[] = LIMITS.map((c) => ({ ...c, noise: NOISE[c.id] }));

/** Perceptual checks: the limit is the 80th percentile of photo-against-photo scores stored with the run. */
export const PERCEPTUAL = ['perc.lpips.skin', 'perc.lpips.beard', 'perc.lpips.eyes', 'perc.dists.face', 'perc.dists.beard', 'perc.dists.cheek', 'hist.cheek', 'hist.jaw', 'hist.moustache'];
export const perceptualChecks = (spread: Record<string, number[] | number>): Check[] =>
  PERCEPTUAL.flatMap((k) => {
    const s = spread[k];
    return Array.isArray(s) ? [{ id: k, what: `${k} vs photo-against-photo (median ${s[1]!.toFixed(2)})`, value: (m: Nums) => get(m, `real.${k}`), max: +s[2]!.toFixed(3), noise: NOISE[k] }] : [];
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

/** Lower is better: distance from the target (0 for two-sided log ratios), or outside the range. */
export function badness(c: Check, v: number): number {
  if (c.min !== undefined && c.max !== undefined) return c.min < 0 ? Math.abs(v) : Math.max(c.min - v, v - c.max, 0);
  return c.max !== undefined ? v : -v;
}

/** How far a value is outside its limits; 0 when it passes. */
export const shortfall = (c: Check, v: number) => Math.max((c.min ?? -Infinity) - v, v - (c.max ?? Infinity), 0);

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
