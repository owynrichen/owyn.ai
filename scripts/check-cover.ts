// Miss rate of the on-device face covering, by group (docs/architecture/vision-spec.md, "Miss rate"):
//   uv run tools/vision/fetch.py <folder>       # ~4 GB pass by, ~700 MB stay; never commit them, delete afterwards
//   npx tsx scripts/check-cover.ts <folder> [frames per picture, default 4; twice that for real people] [out.md]
// FHIBE (tools/vision/fhibe.py) is scored the same way, against its own hand-drawn faces: as taken, dimmed and backlit.
// Drives the client's own detectors (src/vision) in Chrome on frames made from the pictures. Only the held-out
// ones are scored: nobody in them was used for tuning, and their misses aren't looked at. SPLIT=tune scores the others.
// SPLIT=light-held (or light, light,tune for tuning) tries every kind of bad light, with one and two people. Exits 1 above the release threshold, overall or for a group.
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { chromium, type Page } from 'playwright-core';
import { createServer } from 'vite';
import type { Box } from '../src/vision/boxes.ts';
import { bigEnough, casesFor, clearlyOver, lightCases, LIMIT, missed, random, rates, table, type Case, type Picture, type Row, type Scored, type Truth } from '../tools/vision/score.ts';

const [folder, perPicture = '4', out] = process.argv.slice(2);
if (!folder) throw new Error('usage: check-cover.ts <folder> [frames per picture] [out.md]');
const PORT = Number(process.env.OWYN_COVER_PORT ?? 8310);
const all = JSON.parse(readFileSync(`${folder}/index.json`, 'utf8')) as Picture[];
const fixes = JSON.parse(readFileSync(new URL('../tools/vision/truth-fixes.json', import.meta.url), 'utf8')) as Record<string, [number, number, number, number]>;
const splits = (process.env.SPLIT ?? 'held').split(',');
const light = splits.some((s) => s.startsWith('light'));
const pictures = all.filter((p) => p.split === 'fhibe' || splits.includes(p.split));
const fhibe = pictures.some((p) => p.split === 'fhibe');

const vite = await createServer({ configFile: 'vite.config.ts', logLevel: 'error', server: { port: PORT, host: '127.0.0.1', hmr: false, watch: null, fs: { allow: ['.', folder] } } });
await vite.listen();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
async function open(): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.route('**/cover-eval', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>eval</title>' }));
  await page.goto(`http://127.0.0.1:${PORT}/cover-eval`);
  await page.evaluate(`import('/scripts/check-cover-page.ts').then(async (m) => { globalThis.m = m; await m.start(); })`);
  return page;
}
const pages = await Promise.all(Array.from({ length: Math.max(1, Math.floor(cpus().length / 2) - 1) }, open));

/** The face in the clean picture; the ones the reference got wrong were boxed by hand (truth-fixes.json). */
async function truthOf(page: Page, p: Picture, url: string): Promise<Truth> {
  if (p.truth) return p.truth;
  const t = (await page.evaluate(`m.truth(${JSON.stringify(url)})`)) as Truth;
  const fix = fixes[p.file];
  if (!fix) return t;
  const face = { x: fix[0] * t.w, y: fix[1] * t.h, w: fix[2] * t.w, h: fix[3] * t.h };
  const points = [[0.3, 0.4], [0.7, 0.4], [0.5, 0.6], [0.35, 0.78], [0.65, 0.78]].flatMap(([x, y]) => [face.x + x! * face.w, face.y + y! * face.h]);
  return { ...t, face, points };
}

type Result = Case & Scored & { p: Picture; ms: number; hidden: { clothes: number; rest: number } };
const results: Result[] = [];
const noFace: string[] = [];
/** pictures already looked at, for a second person */
const seen: Array<{ p: Picture; url: string; t: Truth }> = [];
let next = 0;
await Promise.all(pages.map(async (page) => {
  while (next < pictures.length) {
    const i = next++;
    const p = pictures[i]!;
    const url = `/@fs${folder}/${p.file}`;
    const t = await truthOf(page, p, url);
    if (!t.face) {
      noFace.push(p.file);
      continue;
    }
    const other = seen.filter((s) => s.p.person !== p.person).at(-1 - (i % 5));
    seen.push({ p, url, t });
    const pick = random(1000 + i);
    const cases = casesFor(pick);
    const chosen = light ? [undefined, ...(other ? (['beside', 'in front'] as const) : [])].flatMap((second) => lightCases(pick, Number(perPicture) / 2, second)) : fhibe
      ? (['none', 'dark', 'backlit'] as const).map((effect): Case => ({ ...cases[0]!, effect }))
      : Array.from({ length: Number(perPicture) * (p.set === 'mste' ? 2 : 1) }, () => cases.splice(Math.floor(pick() * cases.length), 1)[0]!);
    for (const k of chosen) {
      const r = (await page.evaluate(`m.run(${JSON.stringify(url)}, ${JSON.stringify(t)}, ${JSON.stringify(k)}, ${JSON.stringify(k.second && other)})`)) as { areas: Box[]; keep: Box[] | null; people: Array<{ face: Box; points: number[]; behind: Box | null }>; ms: number; refused: boolean; partly: boolean; poor: boolean; hidden: Result['hidden'] };
      results.push({ ...k, p, person: p.person, missed: !r.refused && r.people.some((q) => missed(q.face, q.points, r.areas, q.behind, t.skin, r.keep)), refused: r.refused, partly: r.partly, poor: r.poor, ms: r.ms, hidden: r.hidden });
    }
    if (i % 200 === 0) console.error(`${i}/${pictures.length}`);
  }
}));
await browser.close();
await vite.close();

const big = results.filter((r) => bigEnough(r));
const plain = big.filter((r) => r.effect === 'none' && !r.turn);
const real = big.filter((r) => r.p.set === 'mste');
const made = big.filter((r) => r.p.set === 'sfhq');
const tone = (r: Result) => (Number(r.p.mst) <= 3 ? 'light (1 to 3)' : Number(r.p.mst) <= 6 ? 'medium (4 to 6)' : 'dark (7 to 10)');
const total = (rs: Result[]) => rates(rs, () => 'all')[0]!;
/** Groups of fewer than ten people go together: too few to say anything, and too close to pointing at someone. */
const grouped = (rs: Result[], title: string) => {
  const of = (r: Result) => r.p.groups?.[title] ?? [];
  const few = new Set(rates(rs, of).filter((r) => r.people < 10).map((r) => r.group));
  return rates(rs, (r) => [...new Set(of(r).map((g) => (few.has(g) ? 'fewer than 10 people' : g)))]);
};
const taken = results.filter((r) => r.effect === 'none');
const relit = results.filter((r) => r.effect !== 'none');
/** Generated people have no measured skin tone; the region in the prompt stands in for it. */
const skin = (r: Result) => (r.p.set === 'mste' ? `real, ${tone(r)}` : `generated, ${r.p.region}`);
const checks: Array<[string, Row[]]> = light ? (['alone', 'beside', 'in front'] as const).flatMap((second): Array<[string, Row[]]> => {
  const rs = results.filter((r) => (r.second ?? 'alone') === second);
  return [[`Bad light, ${second}`, rates(rs, () => 'all')], [`Bad light, ${second}: kind`, rates(rs, (r) => r.effect)], [`Bad light, ${second}: skin`, rates(rs, skin)]];
}) : fhibe ? [
  ['Light', rates(results, (r) => (r.effect === 'none' ? 'as taken' : r.effect))],
  ...Object.keys(pictures[0]!.groups!).flatMap((title): Array<[string, Row[]]> => [[`As taken: ${title}`, grouped(taken, title)], [`Light changed: ${title}`, grouped(relit, title)]]),
] : [
  ['Real: skin tone (Monk scale)', rates(real, (r) => String(r.p.mst))],
  ['Real: skin tone group', rates(real, tone)],
  ['Real: skin tone group in the dark or against light', rates(real.filter((r) => r.effect === 'dark' || r.effect === 'backlit'), tone)],
  ['Real: skin tone in the dark or against light', rates(real.filter((r) => r.effect === 'dark' || r.effect === 'backlit'), (r) => String(r.p.mst))],
  ['Real: person', rates(real, (r) => r.person)],
  ['Real: pose', rates(real, (r) => String(r.p.pose))],
  ['Real: light when photographed', rates(real, (r) => (r.p.light === 'video' ? null : String(r.p.light)))],
  ['Real: wearing a mask', rates(real, (r) => (r.p.mask ? 'yes' : 'no'))],
  ['Generated: age', rates(made, (r) => String(r.p.age))],
  ['Generated: sex', rates(made, (r) => String(r.p.sex))],
  ['Generated: region in the prompt', rates(made, (r) => String(r.p.region))],
  ['Generated: hat, scarf or other headwear', rates(made, (r) => (r.p.headwear ? 'yes' : 'no'))],
  ['Generated: big or curly hair', rates(made, (r) => (r.p.hair ? 'yes' : 'no'))],
  ['Generated: glasses', rates(made, (r) => (r.p.glasses ? 'yes' : 'no'))],
];
const lines = fhibe || light ? checks.map(([title, rows]) => table(title, rows)) : [
  table('Every condition, big enough to recognise', [{ ...total(real), group: 'real people (MST-E)' }, { ...total(made), group: 'generated (SFHQ-T2I)' }, { ...total(plain), group: 'both, good conditions' }]),
  table('Face width in the sent picture, px (good conditions)', rates(results.filter((r) => r.size && r.effect === 'none' && !r.turn), (r) => String(Math.round(r.size * 0.4)))),
  table('Condition', rates(big, (r) => (!r.size ? 'as taken' : r.turn ? `turned ${Math.abs(r.turn)}°` : r.effect))),
  ...checks.map(([title, rows]) => table(title, rows)),
];
const ms = results.map((r) => r.ms).sort((a, b) => a - b);
const share = (rs: Result[], of: 'clothes' | 'rest') => `${((100 * rs.reduce((n, r) => n + r.hidden[of], 0)) / rs.length).toFixed(1)}%`;
const hidden = (name: string, rs: Result[]) => `| ${name} | ${share(rs, 'clothes')} | ${share(rs, 'rest')} |`;
if (!fhibe && !light) lines.push(`Covered without need\n\n| Pictures | Clothes | Everything but the head |\n| --- | --- | --- |\n${[hidden('as taken, real', real.filter((r) => !r.size)), hidden('as taken, generated', made.filter((r) => !r.size)), hidden('small in a room', results.filter((r) => r.size))].join('\n')}`);
/** Before owyn-5v7.40 every picture in poor light was refused; the others are covered exactly as they were. */
const compare = (name: string, rs: Result[]) => {
  const [old, fresh] = [rs.filter((r) => !r.poor), rs.filter((r) => r.poor && !r.refused)];
  const of = (q: Result[]) => `${q.filter((r) => r.missed).length} of ${q.length}`;
  return `| ${name} | ${rs.length} | ${rs.length - old.length} | ${rs.filter((r) => r.refused).length} | ${of(old)} | ${of(fresh)} |`;
};
lines.push(['| Before and after | Frames | Refused before | Refused now | Missed in those taken before and now | Missed in those taken only now |', '| --- | --- | --- | --- | --- | --- |', ...(light ? ['alone', 'beside', 'in front'].map((s) => compare(s, results.filter((r) => (r.second ?? 'alone') === s))) : [compare('all', fhibe ? results : big)])].join('\n'));
lines.push(`${results.length} frames; median ${Math.round(ms[ms.length >> 1]!)} ms with ${pages.length} at once; no reference face in ${noFace.length}`);
console.log(lines.join('\n\n'));
if (out) writeFileSync(out, lines.join('\n\n') + '\n');
if (!fhibe) writeFileSync(`${folder}/missed.json`, JSON.stringify(results.filter((r) => r.missed).map(({ p, ...r }) => ({ file: p.file, ...r }))));
const over = [real, made, fhibe ? results : []].filter((rs) => rs.length && total(rs).missed / total(rs).taken > LIMIT).map((rs) => rs[0]!.p.set).concat(checks.flatMap(([title, rows]) => clearlyOver(rows).map((r) => `${title}: ${r.group}`)));
console.log(over.length ? `\nNOT READY, over ${LIMIT * 100}%:\n${over.join('\n')}` : '\nwithin the release threshold');
if (over.length) process.exitCode = 1;
