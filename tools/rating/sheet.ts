// Writes a blind A/B sheet to review/ratings/<session>/ on the art share (docs/art/realism-loop.md "Owyn's ratings").
//   npm run rating:sheet -- --runs b4,b5,a11 [--views front,q34,photos,open] [--pairs 40] [--topics like,real,...]
//                           [--bead owyn-9ah.67] [--allow-mixed] [--dry-run] [--no-index]
// --runs takes likeness run ids, or head names (the newest GPU, v2, all-features run of head-owyn-<name>.glb,
// preferring one with --realism renders). Renders are copied byte for byte and never decoded.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { headKey, makePairs, page, selectViews, TOPICS, viewsOf, type Run, type Session, type Topic } from './lib.ts';
import { readJson, reviewDir, root } from './share.ts';

type Results = { date: string; glb: string; glbSha256: string; shading?: string; skinOff?: string; look?: string; renderer: string };

const { values: o } = parseArgs({
  options: {
    runs: { type: 'string' }, views: { type: 'string', default: 'front,q34,photos' }, pairs: { type: 'string', default: '40' },
    topics: { type: 'string', default: TOPICS.map((t) => t.id).join(',') }, bead: { type: 'string', default: 'owyn-9ah.67' },
    'allow-mixed': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'no-index': { type: 'boolean' },
  },
});
const fail = (message: string): never => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const names = list(o.runs ?? '');
if (names.length < 2) fail('give at least two heads or run ids: --runs b4,a11');
const count = Number(o.pairs);
if (!Number.isInteger(count) || count < 1) fail('--pairs must be a positive number');
const topics = list(o.topics) as Topic[];
const unknown = topics.filter((t) => !TOPICS.some((x) => x.id === t));
if (unknown.length || !topics.length) fail(`--topics takes ${TOPICS.map((t) => t.id).join(', ')}`);

const review = reviewDir();
const tests = join(review, 'likeness-tests');
// each read of the share is slow: once per file
const cache = new Map<string, Results | undefined>();
const results = (id: string) => {
  if (!cache.has(id)) cache.set(id, existsSync(join(tests, id, 'results.json')) ? readJson<Results>(join(tests, id, 'results.json')) : undefined);
  return cache.get(id);
};
const workFiles = (id: string) => (existsSync(join(tests, id, 'work')) ? readdirSync(join(tests, id, 'work')) : []);

function resolve(name: string): string {
  if (results(name)) return name;
  const found = readdirSync(tests)
    .flatMap((id) => {
      const r = results(id);
      if (!r || r.glb !== `head-owyn-${name}.glb` || r.shading !== 'v2' || r.skinOff || !r.renderer.includes('GPU')) return [];
      const files = workFiles(id);
      return files.includes('model_0.png') ? [{ id, date: r.date, realism: Number(files.includes('real-front_rgb.png')) }] : [];
    })
    .sort((a, b) => b.realism - a.realism || b.date.localeCompare(a.date));
  return found[0]?.id ?? fail(`no usable run of head-owyn-${name}.glb; make one with: npm run art:likeness-test -- --glb public/models/head-owyn-${name}.glb --label ${name} --shading v2 --realism --gpu`);
}

const ids = names.map(resolve);
const runs: Run[] = ids.map((id) => {
  const r = results(id)!;
  return { id, head: r.glb.replace(/\.glb$/, ''), glbSha256: r.glbSha256, shading: r.shading ?? 'v1', renderer: r.renderer.includes('GPU') ? 'GPU' : 'SwiftShader', ...(r.look ? { look: r.look } : {}) };
});
if (new Set(runs.map(headKey)).size < runs.length) fail('two of these runs show the same head');
if (!o['allow-mixed'] && new Set(runs.map((r) => `${r.shading} ${r.renderer}`)).size > 1)
  fail(`runs differ in shading or renderer, so are not comparable (--allow-mixed overrides): ${runs.map((r) => `${r.id} ${r.shading} ${r.renderer}`).join('; ')}`);

const files = viewsOf(ids.map(workFiles));
const common = [...files.keys()];
const views = selectViews(common, list(o.views));
if (!views.length) fail(`no view in all runs matches --views ${o.views}; common views: ${common.join(', ') || 'none'}`);

const random = () => randomInt(2 ** 40) / 2 ** 40;
const pairs = makePairs(runs.length, views, count, random);
const date = new Date().toISOString();
const session = `${date.slice(0, 16).replace(/[-:T]/g, '')}-${randomBytes(2).toString('hex')}`;
console.log(runs.map((r) => `${r.head}  ${r.id}  ${r.glbSha256.slice(0, 8)}  ${r.shading} ${r.renderer}`).join('\n'));
console.log(`${pairs.length} pairs (${pairs.filter((p) => p.of !== undefined).length} repeated) over ${views.length} views, ${topics.length} questions each`);
if (pairs.length < count) console.log(`(fewer than ${count}: there are no more head and view combinations)`);
if (o['dry-run']) process.exit(0);

const ratings = join(review, 'ratings');
const out = join(ratings, session);
mkdirSync(join(out, 'img'), { recursive: true });
const copied = new Map<string, string>();
const image = (run: number, view: string) => {
  const source = join(tests, ids[run]!, 'work', files.get(view)!);
  let name = copied.get(source);
  if (!name) {
    name = `img/${randomBytes(6).toString('hex')}${extname(source)}`;
    copyFileSync(source, join(out, name));
    copied.set(source, name);
  }
  return name;
};
const images = pairs.map((p): [string, string] => {
  const [a, b] = [image(p.a, p.view), image(p.b, p.view)];
  return p.flip ? [b, a] : [a, b];
});
const manifest: Session = { session, date, topics, runs, pairs };
writeFileSync(join(out, 'session.json'), JSON.stringify(manifest));
writeFileSync(join(out, 'index.html'), page(manifest, images));
writeFileSync(
  join(ratings, 'review.json'),
  JSON.stringify(
    {
      title: `Blind A/B rating session ${session}`,
      bead: o.bead,
      questions: [`Open ${session}/index.html (below), answer the ${pairs.length} pairs, then press "Download answers".`, 'Then: npm run rating:import'],
      files: [`${session}/index.html`],
    },
    null,
    2,
  ),
);
console.log(`✓ ${join(out, 'index.html')}`);
if (!o['no-index']) {
  execFileSync('bd', ['label', 'add', o.bead, 'review'], { cwd: root, stdio: 'ignore' });
  execFileSync('npm', ['run', '-s', 'review:index'], { cwd: root, stdio: 'inherit' });
}
