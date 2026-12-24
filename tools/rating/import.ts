// Stores Owyn's downloaded answers in data/art/realism-ratings.jsonl (run ids, head hashes and numbers only) and prints
// per-head scores, his consistency and how often each metric agrees with him.
//   npm run rating:import [-- <rating-*.json> ...]     default: ~/Downloads and the session folders on the share
//   OWYN_RATINGS_FILE overrides the history file.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { agreement, consistency, scores, toRating, type Export, type Metrics, type Rating, type Session } from './lib.ts';
import { metricsOf, readJson, reviewDir, root } from './share.ts';

const history = process.env.OWYN_RATINGS_FILE ?? join(root, 'data/art/realism-ratings.jsonl');
const review = reviewDir();
const sessions = join(review, 'ratings');

const found = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => /^rating-.*\.json$/.test(f)).map((f) => join(dir, f)) : []);
const args = process.argv.slice(2);
const files = args.length
  ? args
  : [join(homedir(), 'Downloads'), ...(existsSync(sessions) ? readdirSync(sessions).map((s) => join(sessions, s)) : [])].flatMap(found);

const exports = new Map<string, Export['answers']>();
// oldest first, so a later download of the same session wins
for (const file of files.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)) {
  const e = readJson<Export>(file);
  if (!/^[\w-]+$/.test(e.session)) continue;
  const answers = exports.get(e.session) ?? {};
  for (const [pair, a] of Object.entries(e.answers ?? {})) answers[pair] = { ...answers[pair], ...a };
  exports.set(e.session, answers);
}

const ratings = new Map<string, Rating>(
  (existsSync(history) ? readFileSync(history, 'utf8').split('\n').filter(Boolean) : []).map((l) => JSON.parse(l) as Rating).map((r) => [r.session, r]),
);
for (const [id, answers] of exports) {
  const manifest = join(sessions, id, 'session.json');
  if (!existsSync(manifest)) {
    console.log(`✗ ${id}: no ${manifest}, skipped`);
    continue;
  }
  const rating = toRating(readJson<Session>(manifest), answers);
  ratings.set(id, rating);
  console.log(`✓ ${id}: ${rating.answers.length} answers`);
}
const all = [...ratings.values()];
if (!all.length) {
  console.log('No ratings yet. Download the answers from a sheet first (npm run rating:sheet).');
  process.exit(0);
}
writeFileSync(history, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
console.log(`✓ ${history}: ${all.length} session(s)`);

for (const [topic, rows] of Object.entries(scores(all))) {
  console.log(`\n${topic}: score (log-odds), wins/losses/ties`);
  for (const r of rows) console.log(`  ${r.score >= 0 ? '+' : ''}${r.score.toFixed(2)}  ${r.head}  ${r.wins}/${r.losses}/${r.ties}`);
}
const self = consistency(all);
if (self.n) console.log(`\nSame choice on repeated pairs: ${self.same}/${self.n} (${Math.round((100 * self.same) / self.n)} %)`);

const metrics = new Map<string, Metrics>();
for (const run of new Set(all.flatMap((r) => r.runs.map((x) => x.id)))) {
  const m = metricsOf(review, run);
  if (m) metrics.set(run, m);
}
const agreed = agreement(all, metrics);
if (agreed.length) console.log('\nMetric picks the head you picked (only where the runs differ beyond noise):');
for (const a of agreed.sort((x, y) => x.q.localeCompare(y.q) || y.agree / y.n - x.agree / x.n))
  console.log(`  ${a.q.padEnd(5)} ${a.check.padEnd(22)} ${a.agree}/${a.n} (${Math.round((100 * a.agree) / a.n)} %)`);
