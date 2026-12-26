// The generated parts of docs/art/realism-checks.md: limits, blocking and noise from checklist.ts and compare.ts, the
// words from checks-explained.ts.
import { MIN_FPS, RULES, type Rule } from '../realism/compare';
import { CHECKS, PERCEPTUAL, perceptualChecks, type Check } from './checklist';
import { EXPLAIN, FAMILIES, SMOKE } from './checks-explained';

/** Every check id's definition. The perceptual limits come from the photos in each run, so they carry none here. */
export const documented = (): Check[] => [...CHECKS, ...perceptualChecks(new Proxy({}, { get: () => [0, 0, Infinity] }))];
export const familyOf = (id: string) => FAMILIES.find((f) => f.prefixes.some((p) => id.startsWith(p)));

const cell = (s: string) => s.replaceAll('|', '\\|');

function limit(c: Check): string {
  if (PERCEPTUAL.includes(c.id)) return 'at most the photo-against-photo score';
  if (c.min !== undefined && c.max !== undefined) return `${c.min} to ${c.max}`;
  return c.min !== undefined ? `at least ${c.min}` : `at most ${c.max}`;
}

export function checksSection(): string {
  const checks = documented();
  const of = (i: number) => checks.filter((c) => familyOf(c.id) === FAMILIES[i]);
  const blocking = (cs: Check[]) => cs.filter((c) => c.block).length;
  const count = [
    '| Family | Checks | Blocking |', '| --- | --- | --- |',
    ...FAMILIES.map((f, i) => `| ${f.title} | ${of(i).length} | ${blocking(of(i))} |`),
    `| **Total** | **${checks.length}** | **${blocking(checks)}** |`,
  ].join('\n');
  const families = FAMILIES.map((f, i) => [
    `### ${f.title}`, '', f.intro, '',
    '| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |', '| --- | --- | --- | --- | --- |',
    ...of(i).map((c) => {
      const e = EXPLAIN[c.id]!;
      const lim = `${limit(c)}${c.noise === undefined ? '' : ` (±${c.noise})`}`;
      return `| \`${c.id}\`${c.block ? '<br>**blocks**' : ''} | ${lim} | ${cell(e.what)} | ${cell(e.why)} | ${cell(e.weak ?? '')} |`;
    }),
  ].join('\n')).join('\n\n');
  return `${count}\n\n${families}`;
}

function ruleText(key: string, r: Rule | undefined): string {
  if (key === 'render.fps') return `below ${MIN_FPS}`;
  if (!r) return 'recorded only';
  const way = r.better === 'higher' ? 'falls' : r.better === 'lower' ? 'rises' : 'moves either way';
  const by = [r.abs || !r.rel ? String(r.abs) : '', r.rel ? `${r.rel * 100} %` : ''].filter(Boolean).join(' or ');
  return by === '0' ? `${way} at all` : `${way} by more than ${by}${r.abs && r.rel ? ' (the larger)' : ''}`;
}

/** One rule for the whole row, or each rule with the numbers it applies to. */
function fails(keys: string[]): string {
  const by = new Map<string, string[]>();
  for (const k of keys) {
    const text = ruleText(k, RULES.find((r) => r.match.test(k)));
    by.set(text, [...(by.get(text) ?? []), `\`${k.slice(k.indexOf('.') + 1)}\``]);
  }
  if (by.size < 2) return [...by.keys()][0] ?? 'not measured on the current head';
  return [...by].map(([text, ks]) => `${ks.join(', ')}: ${text}`).join('; ');
}

/** `keys`: the numbers in the CI baseline. */
export function smokeSection(keys: string[]): string {
  return [
    '| Numbers | What they measure | The build fails when a number |', '| --- | --- | --- |',
    ...SMOKE.map((s) => `| ${cell(s.name)} | ${cell(s.what)} | ${cell(fails(keys.filter((k) => s.match.test(k))))} |`),
  ].join('\n');
}

export const DOC = 'docs/art/realism-checks.md';
export const BASELINE = 'data/art/realism-baseline.json';

export const smokeKeys = (baseline: string): string[] => [
  ...new Set(Object.values(JSON.parse(baseline) as Record<string, { numbers: Record<string, number> }>).flatMap((h) => Object.keys(h.numbers))),
];

/** The doc with its two generated blocks rewritten. */
export function render(doc: string, baseline: string): string {
  const put = (text: string, name: string, body: string) => {
    const [start, end] = [`<!-- ${name}:start -->`, `<!-- ${name}:end -->`];
    const a = text.indexOf(start), b = text.indexOf(end);
    if (a < 0 || b < a) throw new Error(`${DOC} has lost its ${name} markers`);
    return `${text.slice(0, a + start.length)}\n${body}\n${text.slice(b)}`;
  };
  return put(put(doc, 'checks', checksSection()), 'smoke', smokeSection(smokeKeys(baseline)));
}
