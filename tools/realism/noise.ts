// The noise band of every number of the likeness suite: how far it moves between runs that differ in nothing that matters.
//   npm run realism:noise -- <run>:<run> [<run>:<run> ...]     writes data/art/realism-noise.json (commit it)
//   ... --dry-run                                              prints the check bands only
// Good pairs: heads with the same face at rest and the same skin (b6 and b7), and one head with and without `--jitter <seed>`.
// Repeats of one GLB are identical and say nothing. The band is the largest difference over the pairs.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { comparable } from '../likeness/stable.ts';
import { readJson, reviewDir, root } from '../rating/share.ts';
import { rowsOf, type Nums } from './job.ts';

type Run = { suite?: number; gpu?: string; renderer?: string; shading?: string; aggregate: Nums };

export function bands(pairs: Array<[Nums, Nums]>): Nums {
  const out: Nums = {};
  for (const [a, b] of pairs) for (const k of Object.keys(a)) if (Number.isFinite(b[k])) out[k] = Math.max(out[k] ?? 0, Math.abs(a[k]! - b[k]!));
  return Object.fromEntries(Object.entries(out).sort().map(([k, v]) => [k, Number(v.toPrecision(2))]));
}

function main(args: string[]) {
  const pairs = args.filter((a) => !a.startsWith('--')).map((p) => p.split(':') as [string, string]);
  if (!pairs.length || pairs.some((p) => p.length !== 2)) throw new Error('give pairs of run ids: <run>:<run>');
  const dir = (id: string) => join(reviewDir(), 'likeness-tests', id);
  const run = (id: string) => readJson<Run>(join(dir(id), 'results.json'));
  const checks = (id: string): Nums => Object.fromEntries(rowsOf(dir(id)).flatMap((r) => (r.value === null ? [] : [[r.check.id, r.value]])));
  for (const [a, b] of pairs) {
    const why = comparable(run(a), run(b));
    if (why.length) throw new Error(`${a} and ${b}: ${why.join('; ')}`);
  }
  const { suite, gpu } = run(pairs[0]![0]);
  const out = {
    suite, gpu, pairs: pairs.map((p) => p.join(' : ')),
    checks: bands(pairs.map(([a, b]) => [checks(a), checks(b)])),
    metrics: bands(pairs.map(([a, b]) => [run(a).aggregate, run(b).aggregate])),
  };
  console.log(Object.entries(out.checks).map(([k, v]) => `${k.padEnd(28)} ±${v}`).join('\n'));
  if (!args.includes('--dry-run')) writeFileSync(join(root, 'data/art/realism-noise.json'), JSON.stringify(out, null, 1) + '\n');
}

if (process.argv[1]?.endsWith('realism/noise.ts')) main(process.argv.slice(2));
