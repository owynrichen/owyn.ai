// Miss rate of the on-device face covering, by group (docs/architecture/vision-spec.md, "Miss rate"):
//   uv run tools/vision/fetch.py <folder>       # ~4 GB pass by, ~700 MB stay; never commit them, delete afterwards
//   npx tsx scripts/check-cover.ts <folder> [frames per picture, default 4; twice that for real people] [out.md]
// FHIBE (tools/vision/fhibe.py) is scored the same way, against its own hand-drawn faces: as taken, dimmed and backlit.
// Drives the client's own detectors (src/vision) in Chrome on frames made from the pictures. Only the held-out
// ones are scored: nobody in them was used for tuning, and their misses aren't looked at. SPLIT=tune scores the others.
// SPLIT=light (or light-held; both have been used for tuning) tries every kind of bad light, with one and two people.
// SPLIT=pairs-1 (then pairs-2, pairs-3; each once) does so on new people, and two people in ordinary light as well;
// SPLIT=pairs,tune,held,light,light-held is the same for tuning, real people included. HARD=1: only those seen from the
// side or with a mask. COUNT: that many pictures, picked by SEED. PAGES: how many at once. Exits 1 above the release threshold, overall or for a group.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { chromium, type Page } from 'playwright-core';
import { createServer } from 'vite';
import type { Box } from '../src/vision/boxes.ts';
import { bigEnough, casesFor, clearlyOver, lightCases, LIMIT, missed, plainCases, random, rates, table, type Case, type Picture, type Row, type Truth } from '../tools/vision/score.ts';

const [folder, perPicture = '4', out] = process.argv.slice(2);
if (!folder) throw new Error('usage: check-cover.ts <folder> [frames per picture] [out.md]');
const PORT = Number(process.env.OWYN_COVER_PORT ?? 8310);
const all = JSON.parse(readFileSync(`${folder}/index.json`, 'utf8')) as Picture[];
const fixes = JSON.parse(readFileSync(new URL('../tools/vision/truth-fixes.json', import.meta.url), 'utf8')) as Record<string, [number, number, number, number]>;
const splits = (process.env.SPLIT ?? 'held').split(',');
const pairs = splits.some((s) => s.startsWith('pairs'));
const light = pairs || splits.some((s) => s.startsWith('light'));
let pictures = all.filter((p) => p.split === 'fhibe' || splits.includes(p.split));
if (pairs || process.env.COUNT) {
  // mixed, so that any two may meet
  const order = random(Number(process.env.SEED ?? 5));
  pictures = pictures.filter((p) => !process.env.HARD || (p.set === 'mste' && (p.pose === 'side' || p.mask))).map((p) => [order(), p] as const).sort((a, b) => a[0] - b[0]).map(([, p]) => p).slice(0, Number(process.env.COUNT ?? Infinity));
}
const fhibe = pictures.some((p) => p.split === 'fhibe');

/** KEEP=<file>: everything found, for scripts/tune-cover.ts. Never of FHIBE, which may not choose a setting. */
const keep = fhibe ? undefined : process.env.KEEP;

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
const pages = await Promise.all(Array.from({ length: Number(process.env.PAGES ?? Math.max(1, Math.floor(cpus().length / 2) - 1)) }, open));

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

type Result = Case & { p: Picture; person: string; missed: boolean; refused: boolean; ms: number; hidden: { clothes: number; rest: number } };
const results: Result[] = [];
/** the misses of a tuning run, for scripts of one's own */
const misses: object[] = [];
const noFace: string[] = [];
/** frames left out, because cutting the person out took the face away */
let cutAway = 0;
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
    const chosen = light ? [undefined, ...(other ? (['beside', 'in front'] as const) : [])].flatMap((second) => {
        const cases = lightCases(pick, Number(perPicture) / 2, second);
        const ordinary = pairs ? lightCases(pick, second === 'in front' ? 2 : 1, second).map((k): Case => ({ ...k, effect: 'none', light: undefined })) : [];
        return [...cases, ...ordinary, ...(pairs ? plainCases(pick, second) : [])];
      }) : fhibe
      ? (['none', 'dark', 'backlit'] as const).map((effect): Case => ({ ...cases[0]!, effect }))
      : Array.from({ length: Number(perPicture) * (p.set === 'mste' ? 2 : 1) }, () => cases.splice(Math.floor(pick() * cases.length), 1)[0]!);
    for (const k of chosen) {
      const args = `${JSON.stringify(url)}, ${JSON.stringify(t)}, ${JSON.stringify(k)}, ${JSON.stringify(k.second && other) ?? 'undefined'}`;
      if (!(await page.evaluate(`m.usable(${args})`))) {
        cutAway++;
        continue;
      }
      const r = (await page.evaluate(`m.run(${args}, ${pairs || (fhibe && k.effect !== 'none')}, ${!!keep})`)) as { size: [number, number]; finds?: object; areas: Box[]; people: Array<{ face: Box; points: number[]; behind: Box | null }>; ms: number; refused: boolean; hidden: Result['hidden'] };
      const bad = r.people.filter((q) => missed(q.face, q.points, r.areas, q.behind, t.skin));
      if (bad.length && !fhibe) misses.push({ file: p.file, other: k.second && other!.p.file, refused: r.refused, ...k, bad, people: r.people, areas: r.areas });
      if (keep) appendFileSync(keep, `${JSON.stringify({ k, p, skin: t.skin, refused: r.refused, people: r.people, finds: r.finds })}\n`);
      results.push({ ...k, p, person: p.person, missed: bad.length > 0, refused: r.refused, ms: r.ms, hidden: r.hidden });
    }
    if (i % (pairs ? 50 : 200) === 0) console.error(`${i}/${pictures.length}, ${results.filter((r) => r.missed && !r.refused).length} missed`);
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
  if (pairs) return ['Bad', 'Ordinary'].flatMap((of): Array<[string, Row[]]> => {
    const some = rs.filter((r) => (r.effect === 'none') === (of === 'Ordinary'));
    return [[`${of} light, ${second}`, rates(some, () => 'all')], [`${of} light, ${second}: kind`, rates(some, (r) => [r.light?.window ? 'against a window' : r.effect === 'none' ? 'ordinary' : r.effect, r.backdrop === 'wall' ? 'plain wall' : r.backdrop === 'close' ? 'close-up' : r.size ? 'in a room' : 'as taken'].join(', '))], [`${of} light, ${second}: skin`, rates(some, skin)]];
  });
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
if (pairs) lines.push('Refused pictures were not looked at any further, so nothing in them counts as missed.', `Covered without need\n\n| Pictures | Clothes | Everything but the head |\n| --- | --- | --- |\n${[hidden('one person, ordinary light', results.filter((r) => r.effect === 'none' && !r.second && !r.refused)), hidden('one person, bad light', results.filter((r) => r.effect !== 'none' && !r.second && !r.refused))].join('\n')}`);
lines.push(`${results.length} frames; median ${Math.round(ms[ms.length >> 1]!)} ms with ${pages.length} at once; no reference face in ${noFace.length}; ${cutAway} left out, no face left after cutting out`);
console.log(lines.join('\n\n'));
if (out) writeFileSync(out, lines.join('\n\n') + '\n');
if (!fhibe) writeFileSync(`${folder}/missed.json`, JSON.stringify(misses));
const over = [real, made, fhibe ? results : []].filter((rs) => rs.length && total(rs).missedTaken / total(rs).taken > LIMIT).map((rs) => rs[0]!.p.set).concat(checks.flatMap(([title, rows]) => clearlyOver(rows).map((r) => `${title}: ${r.group}`)));
console.log(over.length ? `\nNOT READY, over ${LIMIT * 100}%:\n${over.join('\n')}` : '\nwithin the release threshold');
if (over.length) process.exitCode = 1;
