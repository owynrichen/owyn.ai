// The smoke's verdict: measured numbers against data/art/realism-baseline.json. A number fails when it moves in its bad
// direction by more than its band; a good move beyond the band is reported so the baseline can be tightened. Numbers
// without a rule are recorded only. Bands are about twice the twin-head noise of tools/likeness/checklist.ts.
export interface Rule {
  match: RegExp;
  better: 'higher' | 'lower' | 'same';
  /** allowed change: the larger of abs and rel x |baseline| */
  abs: number;
  rel?: number;
}

const rule = (match: RegExp, better: Rule['better'], abs: number, rel?: number): Rule => ({ match, better, abs, rel });

export const RULES: Rule[] = [
  // clay beard (tools/realism/beard.ts)
  rule(/^beard\..*strandCoh$/, 'higher', 0.03),
  rule(/^beard\.coverage$/, 'same', 0.04),
  rule(/^beard\..*relief\./, 'higher', 0.1, 0.15),
  rule(/^beard\.parallax\.heightMm$/, 'higher', 0.5),
  rule(/^beard\.(profile|below)\.roughMm$/, 'higher', 0.03, 0.15),
  rule(/^beard\.(profile|below)\.thickMm$/, 'same', 0.4),
  rule(/^beard\.edgeWidthMm$/, 'same', 0.4, 0.1),
  rule(/^beard\.edgeSpecks$/, 'lower', 4, 0.1),
  rule(/^beard\.edgeJagMm$/, 'lower', 0.05, 0.1),
  rule(/^beard\.contactShadowDL$/, 'higher', 0.05),
  // hair (tools/likeness/hairqa.ts)
  rule(/^hairqa\..*\.coverage$/, 'same', 0.04),
  rule(/^hairqa\.scalp\.gapMm2$/, 'lower', 8),
  rule(/^hairqa\.beard\.gapMm2$/, 'lower', 8),
  rule(/^hairqa\.sideburn.\.mean$/, 'higher', 0.05),
  rule(/^hairqa\.sideburn.\.dip$/, 'lower', 0.25),
  rule(/^hairqa\..*\.sparkle$/, 'lower', 0.5, 0.25),
  rule(/^mouth\..*\.holePx$/, 'lower', 6),
  // lip sync (tools/lipsync/eval.ts, spec section 4); no rendering, so the bands are tight
  rule(/^lipsync\.(closure p\/b\/m closed|closure centre within 25 ms|f\/v tucked, seen >= 60 ms|ch\/sh\/zh\/jh flared|clips with \|lag\| <= 20 ms) %$/, 'higher', 3),
  rule(/^lipsync\.(closure centre \|err\| ms|aperture \|lag\| ms)$/, 'lower', 3),
  rule(/^lipsync\.(aperture|jaw) r$/, 'higher', 0.03),
  rule(/^lipsync\.stressed\/unstressed (aperture|jaw)$/, 'higher', 0.05),
  rule(/^lipsync\.rounded width % of neutral$/, 'lower', 2),
  rule(/^lipsync\.rounded protrusion mm$/, 'higher', 0.3),
  rule(/^lipsync\.f\/v upper teeth shown mm$/, 'higher', 0.3),
  rule(/^lipsync\.f\/v incisors to lip mm/, 'lower', 0.3),
  rule(/^lipsync\.ch\/sh squareness$/, 'higher', 0.05),
  rule(/^lipsync\.jaw velocity violations/, 'lower', 0.1),
  rule(/^lipsync\.jaw jerk/, 'lower', 1, 0.1),
  rule(/^lipsync\.(silent aperture|same-phoneme peak spread|lip asymmetry)/, 'lower', 1, 0.1),
  // render budget and speed
  rule(/^render\.(triangles|calls)$/, 'lower', 0, 0.02),
  rule(/^render\.shaderErrors$/, 'lower', 0),
];

/** fps below this is broken (SwiftShader on a CI runner; machines differ too much for a baseline) */
export const MIN_FPS = 0.2;

export interface Row { key: string; base?: number; now?: number; band?: number; status: 'ok' | 'FAIL' | 'improved' | 'new' | 'info' }

export function compare(base: Record<string, number>, now: Record<string, number>): Row[] {
  return [...new Set([...Object.keys(base), ...Object.keys(now)])].sort().map((key) => {
    const [a, b] = [base[key], now[key]];
    const r = RULES.find((x) => x.match.test(key));
    if (key === 'render.fps') return { key, base: a, now: b, band: MIN_FPS, status: (b ?? 0) >= MIN_FPS ? 'info' : 'FAIL' };
    if (!r) return { key, base: a, now: b, status: 'info' };
    if (a === undefined) return { key, now: b, status: 'new' };
    // a measure that disappeared (no beard to measure, say) is a regression
    if (b === undefined || !Number.isFinite(b)) return { key, base: a, status: 'FAIL' };
    const band = Math.max(r.abs, (r.rel ?? 0) * Math.abs(a));
    const d = b - a;
    const worse = r.better === 'higher' ? -d : r.better === 'lower' ? d : Math.abs(d);
    const status = worse > band + 1e-9 ? 'FAIL' : r.better !== 'same' && -worse > band + 1e-9 ? 'improved' : 'ok';
    return { key, base: a, now: b, band, status };
  });
}

export function table(rows: Row[]): string {
  const f = (x?: number) => (x === undefined ? '-' : String(Math.round(x * 1000) / 1000));
  const line = (r: Row) => `${r.status.padEnd(9)} ${r.key.padEnd(52)} ${f(r.base).padStart(10)} ${f(r.now).padStart(10)}  ±${f(r.band)}`;
  return [`${'status'.padEnd(9)} ${'number'.padEnd(52)} ${'baseline'.padStart(10)} ${'now'.padStart(10)}  band`, ...rows.map(line)].join('\n');
}
