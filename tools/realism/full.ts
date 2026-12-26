// The realism job (owyn-9ah.71; docs/art/realism-loop.md "The nightly job"): the full suite with photos on the live head and the
// candidates, on this Mac, with a numbers-only history and a page of what moved.
//   npm run realism:full                       the heads in data/art/realism-heads.json
//   npm run realism:full -- --head b10[,b8]    these heads only
//   npm run realism:full -- --if-changed       only heads whose file or measuring code changed since their last run
//   npm run realism:full -- --report           no runs: takes over the share's history (the nightly's), rewrites the page
// Exit code 1 if a head got worse than its last run. Renders stay on the share; the last KEEP runs per head keep theirs.
import { readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson, reviewDir, root } from '../rating/share.ts';
import { SUITE } from '../likeness/stable.ts';
import { addHistory, codeHash, entryOf, findHead, historyFile, readHistory, runSuite, sha256, shareHistory, stamp, withLock } from './job.ts';
import { isRegression, summarise, writeReport } from './report.ts';

const KEEP = 3;
const { values: o } = parseArgs({
  options: { head: { type: 'string' }, 'if-changed': { type: 'boolean' }, report: { type: 'boolean' }, 'share-only': { type: 'boolean' } },
});
const heads = readJson<{ live: string; candidates: string[] }>(join(root, 'data/art/realism-heads.json'));
const review = reviewDir();
const shared = shareHistory(review);

/** The job's own older runs lose their renders (about 170 MB each); the numbers stay. The share sometimes still lists files it has
 * just deleted, so a folder that won't go is left for the next run. */
function tidy(name: string) {
  const tests = join(review, 'likeness-tests');
  const mine = readdirSync(tests).filter((d) => /^full-\d{12}-/.test(d) && d.slice(18) === name).sort();
  for (const d of mine.slice(0, -KEEP)) for (const sub of ['work', 'sheets']) {
    try {
      rmSync(join(tests, d, sub), { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
    } catch (e) {
      console.warn(`left ${d}/${sub}: ${(e as Error).message}`);
    }
  }
}

if (!o.report) {
  await withLock(() => {
    const code = codeHash();
    for (const want of o.head ? o.head.split(',') : [heads.live, ...heads.candidates]) {
      const glb = findHead(want, review);
      const name = basename(glb, '.glb'), sha = sha256(glb);
      const done = readHistory(shared).find((e) => e.sha256 === sha && e.head === name && e.code === code && e.suite === SUITE && !e.look);
      if (o['if-changed'] && done) {
        console.log(`= ${name}: unchanged since ${done.run}`);
        continue;
      }
      const run = `full-${stamp()}-${name}`;
      const start = Date.now();
      addHistory(shared, [entryOf(runSuite({ glb, run, label: name }), code)]);
      tidy(name);
      console.log(`✓ ${run} (${Math.round((Date.now() - start) / 60000)} min)`);
    }
  });
}

const history = readHistory(shared);
// the nightly's own checkout is reset every night, so it leaves the repo's file alone
if (!o['share-only']) console.log(`✓ ${addHistory(historyFile(), history)} new run(s) in ${historyFile()}`);
const all = summarise(history, heads);
console.log(`✓ ${writeReport(review, all)}`);
for (const s of all) {
  const bad = s.sinceLast.filter(isRegression);
  console.log(`${s.entry.head}: ${s.passed}/${s.measured} pass, blocking: ${s.blocking.join(', ') || 'none'}; worse than its last run: ${bad.map((c) => c.id).join(', ') || 'nothing'}`);
  if (bad.length) process.exitCode = 1;
}
