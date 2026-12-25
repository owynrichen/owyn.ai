// Prints coverage/coverage-summary.json (npm run test:coverage) as a Markdown table by area, for the CI job summary.
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';

type Count = { total: number; covered: number };
type Metrics = Record<'lines' | 'statements' | 'functions' | 'branches', Count>;
const KEYS = ['lines', 'statements', 'functions', 'branches'] as const;

export function areaOf(file: string): string {
  const parts = file.split('/');
  if (parts[0] === 'server') return 'server';
  if (parts[0] === 'src') return parts[1] === 'scenedebug' ? 'src/scenedebug' : 'src';
  return parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0]!;
}

const pct = (c: Count) => (c.total ? (100 * c.covered) / c.total : 100).toFixed(1) + '%';

export function summarize(summary: Record<string, Metrics>, root: string): string {
  const areas = new Map<string, Metrics>();
  for (const [file, metrics] of Object.entries(summary)) {
    if (file === 'total') continue;
    const area = areaOf(relative(root, file));
    const sum = areas.get(area) ?? (Object.fromEntries(KEYS.map((k) => [k, { total: 0, covered: 0 }])) as Metrics);
    for (const k of KEYS) {
      sum[k].total += metrics[k].total;
      sum[k].covered += metrics[k].covered;
    }
    areas.set(area, sum);
  }
  const row = (name: string, m: Metrics) => `| ${name} | ${KEYS.map((k) => pct(m[k])).join(' | ')} |`;
  return [
    '## Coverage',
    '',
    `| Area | ${KEYS.join(' | ')} |`,
    '| --- | ---: | ---: | ---: | ---: |',
    ...[...areas.keys()].sort().map((a) => row(a, areas.get(a)!)),
    row('**all**', summary.total!),
    '',
  ].join('\n');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  console.log(summarize(JSON.parse(readFileSync(new URL('../coverage/coverage-summary.json', import.meta.url), 'utf8')), root));
}
