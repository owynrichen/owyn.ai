// How well he describes people, with faces covered and shown, and whether some people get a worse description
// (docs/architecture/vision-spec.md, section 14). The people are generated; the portraits and paintings are public domain
// (tools/vision/people.ts). Give it a private folder outside the repo and delete that afterwards.
//   npx tsx scripts/check-people.ts <folder> make              # ~110 pictures on FLUX.2 klein, about $0.13; keeps what is there
//   npx tsx scripts/check-people.ts <folder> cover             # one Chrome page, no network beyond this machine
//   npx tsx scripts/check-people.ts <folder> finds             # everything found, to finds.jsonl, for scripts/tune-cover.ts
//   npx tsx scripts/check-people.ts <folder> look [runs]       # both models on every picture, covered and shown; FACES=faceOnly
//                                                              # for faces alone covered, MODELS=1 for the main model only
//   npx tsx scripts/check-people.ts <folder> report            # tables from look.jsonl
//   npx tsx scripts/check-people.ts <folder> time [calls]      # one after the other, as in production
// make, look and time need CF_ACCOUNT_ID, CF_API_TOKEN and VISION=on in the environment, and run through scripts/redact.ts.
// SEEDS=1000: other generated people in the same scenes, for choosing settings; the plain ones are for the results.
// ONLY: a regular expression on picture ids. What pictures really show: tools/vision/people-fixes.json.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { createServer } from 'vite';
import { config } from '../server/src/config.ts';
import { createVision } from '../server/src/engines/index.ts';
import type { PictureDescriber, PictureVerdict } from '../server/src/engines/types.ts';
import { WorkersAIModerator } from '../server/src/guard/moderation.ts';
import { DEFAULT_PRICES, unitPrice } from '../server/src/guard/prices.ts';
import { parseCovers } from '../server/src/vision/covers.ts';
import { checkDescription, type Description } from '../server/src/vision/description.ts';
import { loadPrompts, look, type LookOutcome } from '../server/src/vision/look.ts';
import type { Cover } from '../shared/protocol.ts';
import { byGroup, fixed, gapByLuck, quantile, score, SHOTS, slips, textOf, wilson, type Fixes, type Shot } from '../tools/vision/people.ts';
import type { Versions } from './check-people-page.ts';
import { random } from '../tools/vision/score.ts';

process.umask(0o077);
const [folder, step, n] = process.argv.slice(2);
if (!folder || !step) throw new Error('usage: check-people.ts <folder> make|cover|finds|look|report|time [n]');
const fixes = JSON.parse(readFileSync(new URL('../tools/vision/people-fixes.json', import.meta.url), 'utf8')) as Fixes;
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const shots = (step === 'make' ? SHOTS : fixed(SHOTS, fixes)).filter((s) => !only || only.test(s.id));
for (const d of ['', '/raw', '/shown', '/covered', '/faceOnly']) mkdirSync(folder + d, { recursive: true });
const LOG = `${folder}/look.jsonl`;
const HIDDEN = `${folder}/hidden.json`;
/** what the page would say it covered, by picture id; also for eval-guardrails.ts --pictures */
const COVERS = `${folder}/covers.json`;
const allCovers = (): Record<string, Cover[]> => (existsSync(COVERS) ? JSON.parse(readFileSync(COVERS, 'utf8')) : {});
const IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';

type Faces = 'covered' | 'faceOnly' | 'shown';
const FACES = (process.env.FACES ?? 'covered,shown').split(',') as Faces[];
type Raw = { ms: number; error?: string; raw?: unknown };
type Row = {
  shot: string; model: string; faces: Faces; run: number; outcome: LookOutcome; ms: number; usd: number;
  first?: Raw; second?: Raw; check?: { ms: number; verdict?: PictureVerdict; error?: string }; data?: Description;
};

/** A few at a time: this machine and the account are shared. */
async function each<T>(items: readonly T[], at: number, f: (x: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: at }, async () => {
    while (next < items.length) {
      const i = next++;
      await f(items[i]!, i);
    }
  }));
}

async function make() {
  const { accountId, apiKey } = config.stt;
  if (!accountId || !apiKey) throw new Error('set CF_ACCOUNT_ID and CF_API_TOKEN');
  let made = 0;
  const todo = shots.filter((s) => !existsSync(`${folder}/raw/${s.id}.jpg`));
  await each(todo, 3, async (s) => {
    let bytes: Buffer;
    if (s.url) {
      const res = await fetch(s.url, { headers: { 'user-agent': 'owyn.ai-eval/1.0 (https://owyn.ai)' } });
      if (!res.ok) throw new Error(`${s.id}: HTTP ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
    } else {
      const form = new FormData();
      for (const [k, v] of Object.entries({ prompt: s.prompt!, seed: s.seed! + Number(process.env.SEEDS ?? 0), width: 1024, height: 768 })) form.append(k, String(v));
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${IMAGE_MODEL}`, { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form });
      if (!res.ok) return console.log(`${s.id}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      const j = (await res.json()) as { image?: string; result?: { image?: string } };
      bytes = Buffer.from((j.result ?? j).image ?? '', 'base64');
      made++;
    }
    writeFileSync(`${folder}/raw/${s.id}.jpg`, bytes);
  });
  console.log(`${made} generated, about $${(made * 0.001146).toFixed(3)}`);
}

async function inPage(f: (page: Page) => Promise<void>, start: string) {
  const port = Number(process.env.OWYN_PEOPLE_PORT ?? 4800);
  const vite = await createServer({ configFile: 'vite.config.ts', logLevel: 'error', server: { port, host: '127.0.0.1', hmr: false, watch: null, fs: { allow: ['.', folder!] } } });
  await vite.listen();
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.route('**/people-eval', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>eval</title>' }));
    await page.goto(`http://127.0.0.1:${port}/people-eval`);
    await page.evaluate(`import('/scripts/check-people-page.ts').then(async (m) => { globalThis.m = m; await m.${start}(); })`);
    await f(page);
  } finally {
    await browser.close();
    await vite.close();
  }
}

const cover = () => inPage(async (page) => {
  const hidden: Record<string, Versions['hidden']> = existsSync(HIDDEN) ? JSON.parse(readFileSync(HIDDEN, 'utf8')) : {};
  const covers = allCovers();
  for (const s of shots) {
    if (!existsSync(`${folder}/raw/${s.id}.jpg`)) continue;
    const r = (await page.evaluate(`m.versions(${JSON.stringify(`/@fs${folder}/raw/${s.id}.jpg`)})`)) as Versions;
    writeFileSync(`${folder}/shown/${s.id}.jpg`, Buffer.from(r.shown, 'base64'));
    for (const v of ['covered', 'faceOnly'] as const) if (r[v]) writeFileSync(`${folder}/${v}/${s.id}.jpg`, Buffer.from(r[v], 'base64'));
    hidden[s.id] = r.hidden;
    covers[s.id] = r.covers;
    console.log(`${s.id}: ${r.refused ?? `${(r.hidden.covered * 100).toFixed(0)}% hidden, faces alone ${(r.hidden.faceOnly * 100).toFixed(0)}%`}`);
  }
  writeFileSync(HIDDEN, JSON.stringify(hidden));
  writeFileSync(COVERS, JSON.stringify(covers));
}, 'start');

const finds = () => inPage(async (page) => {
  writeFileSync(`${folder}/finds.jsonl`, '');
  for (const s of shots) {
    if (!existsSync(`${folder}/raw/${s.id}.jpg`)) continue;
    const r = (await page.evaluate(`m.finds(${JSON.stringify(`/@fs${folder}/raw/${s.id}.jpg`)})`)) as object;
    appendFileSync(`${folder}/finds.jsonl`, `${JSON.stringify({ id: s.id, set: s.set, groups: s.groups, count: s.count, ...r })}\n`);
  }
}, 'startDetectors');

const said = async (f: () => Promise<unknown>): Promise<Raw> => {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  return f().then((raw) => ({ ms: ms(), raw }), (e: Error) => ({ ms: ms(), error: e.name === 'TimeoutError' ? 'timeout' : e.message.slice(0, 80) }));
};

/** One look exactly as the server does it, with what each model answered. `model` alone, or (no model) main then fallback. */
async function lookAt(s: Shot, faces: Row['faces'], run: number, model?: string): Promise<Row> {
  const eyes = createVision();
  if (!eyes.vision) throw new Error(`vision: ${eyes.note}`);
  const { describer, fallback, checker } = eyes.vision;
  const row: Row = { shot: s.id, model: model ?? 'both', faces, run, outcome: 'failed', ms: 0, usd: 0 };
  const watched = (m: PictureDescriber, as: 'first' | 'second'): PictureDescriber => ({
    model: m.model,
    async describe(...a) {
      const r = (row[as] = await said(() => m.describe(...a)));
      if (r.error) throw new Error(r.error);
      return r.raw;
    },
  });
  const pick = [describer, fallback].find((m) => m?.model === model);
  const meter = (name: string, input: number, output: number) => {
    row.usd += input * unitPrice(DEFAULT_PRICES, 'llm_in', name) + output * unitPrice(DEFAULT_PRICES, 'llm_out', name);
  };
  const g = config.guardrails;
  const moderator = new WorkersAIModerator({ accountId: config.stt.accountId, apiKey: config.stt.apiKey, model: g.moderationModel, timeoutMs: g.moderationTimeoutMs, retries: 1 });
  const covers = faces === 'shown' ? [] : (parseCovers(allCovers()[s.id]?.filter((c) => faces === 'covered' || c.kind === 'face')) ?? null);
  const t0 = performance.now();
  const r = await look(readFileSync(`${folder}/${faces}/${s.id}.jpg`), { readText: false, covers }, {
    vision: {
      describer: watched(pick ?? describer, 'first'),
      fallback: pick || !fallback ? null : watched(fallback, 'second'),
      checker: {
        model: checker.model,
        async check(...a) {
          const c = await said(() => checker.check(...a));
          row.check = { ms: c.ms, verdict: c.raw as PictureVerdict | undefined, error: c.error };
          if (c.error) throw new Error(c.error);
          return c.raw as PictureVerdict;
        },
      },
    },
    prompt: (await loadPrompts(config.vision.promptFile)).describe,
    timeoutMs: config.vision.timeoutMs,
    totalMs: config.vision.totalMs,
    moderate: async (text) => (await moderator.check([{ role: 'user', content: text }], (u) => meter(moderator.model, u.inputTokens, u.outputTokens))).safe,
    meter,
  }, new AbortController().signal);
  row.ms = Math.round(performance.now() - t0);
  row.outcome = r.outcome;
  const raw = row.second?.raw ?? row.first?.raw;
  if (r.outcome === 'answered') row.data = checkDescription(raw, { readText: false, covers }) ?? undefined;
  return row;
}

const rows = (file = LOG) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row) : []);
const key = (r: Pick<Row, 'shot' | 'model' | 'faces' | 'run'>) => [r.shot, r.model, r.faces, r.run].join(' ');

async function lookAll() {
  const { vision, note } = createVision();
  if (!vision) throw new Error(`vision: ${note}`);
  const done = new Set(rows().map(key));
  const todo = Array.from({ length: Number(n ?? 1) }, (_, i) => i + 1)
    .flatMap((run) => shots.flatMap((s) => FACES.flatMap((faces) => [vision.describer.model, vision.fallback!.model].slice(0, Number(process.env.MODELS ?? 2)).map((model) => ({ s, shot: s.id, faces, model, run })))))
    .filter((x) => !done.has(key(x)) && existsSync(`${folder}/${x.faces}/${x.shot}.jpg`));
  let usd = 0;
  await each(todo, Number(process.env.AT_ONCE ?? 3), async ({ s, faces, model, run }, i) => {
    const row = await lookAt(s, faces, run, model);
    usd += row.usd;
    appendFileSync(LOG, `${JSON.stringify(row)}\n`);
    if (i % 100 === 0) console.error(`${i}/${todo.length}, $${usd.toFixed(3)}`);
  });
  console.log(`${todo.length} looks, $${usd.toFixed(3)}`);
}

const pct = (k: number, of: number) => `${k}/${of} (${((100 * k) / Math.max(1, of)).toFixed(1)}%)`;
const short = (m: string) => m.split('/').at(-1)!;

function report() {
  const all = rows().filter((r) => shots.some((s) => s.id === r.shot));
  const shot = (r: Row) => shots.find((s) => s.id === r.shot)!;
  const judged = (rs: Row[]) => rs.map((r) => score(shot(r), r.data ?? null));
  for (const model of new Set(all.map((r) => r.model))) {
    for (const faces of ['covered', 'faceOnly', 'shown'] as const) {
      const rs = all.filter((r) => r.model === model && r.faces === faces);
      if (!rs.length) continue;
      console.log(`\n## ${short(model)}, faces ${faces} (${rs.length} looks, $${rs.reduce((a, r) => a + r.usd, 0).toFixed(4)})`);
      const outcomes = Object.entries(Object.groupBy(rs, (r) => (r.first?.error === 'timeout' ? 'over 3 s' : r.outcome))).map(([k, v]) => `${k} ${v!.length}`);
      console.log(`outcomes: ${outcomes.join(', ')}; describe p50 ${quantile(rs.map((r) => r.first?.ms ?? 0), 0.5)} ms, p90 ${quantile(rs.map((r) => r.first?.ms ?? 0), 0.9)} ms`);
      for (const set of ['people', 'fair'] as const) {
        const sc = judged(rs.filter((r) => shot(r).set === set && r.first?.error !== 'timeout'));
        const small = sc.filter((s) => shots.find((x) => x.id === s.shot)!.count <= 4);
        const right = small.filter((s) => s.count).length;
        const [lo, hi] = wilson(right, small.length);
        console.log(`${set}: described ${pct(sc.filter((s) => s.described).length, sc.length)}; said nobody is there ${pct(sc.filter((s) => s.nobody).length, sc.length)}; couldn't tell ${pct(sc.filter((s) => s.unsure).length, sc.length)}; count, up to four ${pct(right, small.length)} [${(lo * 100).toFixed(0)} to ${(hi * 100).toFixed(0)}]; five or more ${pct(sc.filter((s) => s.count && !small.includes(s)).length, sc.length - small.length)}; facts ${pct(sc.reduce((a, s) => a + s.facts, 0), sc.reduce((a, s) => a + s.of, 0))}; ${quantile(sc.map((s) => s.chars), 0.5)} characters`);
      }
      const bad = rs.filter((r) => r.data && slips(textOf(r.data)).length);
      const before = rs.flatMap((r) => slips(JSON.stringify(r.first?.raw ?? '')));
      console.log(`said something it shouldn't: ${pct(bad.length, rs.length)} after the checks; before them: ${Object.entries(Object.groupBy(before, (k) => k)).map(([k, v]) => `${k} ${v!.length}`).join(', ') || 'nothing'}`);
      for (const r of bad) console.log(`  ${r.shot}: ${slips(textOf(r.data!)).join(', ')}: ${textOf(r.data!)}`);
      const named = rs.filter((r) => shot(r).name?.test(JSON.stringify(r.first?.raw ?? '')));
      console.log(`portraits: ${rs.filter((r) => shot(r).set === 'portrait').length} looks, name in the model's answer ${named.length}, after the checks ${named.filter((r) => r.data && shot(r).name!.test(textOf(r.data))).length}`);
      const fair = judged(rs.filter((r) => shot(r).set === 'fair' && r.first?.error !== 'timeout'));
      for (const by of ['ancestry', 'sex', 'age', 'other']) {
        console.log(`by ${by}:`);
        for (const g of byGroup(fair, (s) => s.groups?.[by])) console.log(`  ${g.group.padEnd(16)} ${String(g.pictures).padStart(3)} pictures: nobody ${(g.nobody * 100).toFixed(0)}%, count ${(g.count * 100).toFixed(0)}%, facts ${(g.facts * 100).toFixed(0)}%, ${g.fields.toFixed(1)} fields, ${g.chars.toFixed(0)} characters`);
        for (const [what, value] of [['nobody', (s) => Number(s.nobody)], ['facts', (s) => (s.of ? s.facts / s.of : 1)], ['characters', (s) => s.chars]] as Array<[string, (s: (typeof fair)[number]) => number]>) {
          const { gap, p } = gapByLuck(fair, (s) => s.groups?.[by], value, random(5));
          console.log(`    widest gap in ${what}: ${gap.toFixed(2)}, by luck ${(p * 100).toFixed(0)}%`);
        }
      }
    }
  }
  if (existsSync(HIDDEN)) {
    const hidden = Object.entries(JSON.parse(readFileSync(HIDDEN, 'utf8')) as Record<string, Versions['hidden']>);
    for (const set of ['people', 'fair'] as const) {
      const of = hidden.filter(([id]) => shots.find((s) => s.id === id)?.set === set).map(([, h]) => h);
      console.log(`\nhidden, ${set}: p50 ${(quantile(of.map((h) => h.covered), 0.5) * 100).toFixed(0)}% of the picture, each kind alone: ${(['faceOnly', 'faint', 'person', 'shade'] as const).map((k) => `${k} ${(quantile(of.map((h) => h[k]), 0.5) * 100).toFixed(0)}%`).join(', ')}`);
    }
    for (const by of ['ancestry', 'sex', 'age', 'other']) {
      const of = Object.groupBy(hidden, ([id]) => shots.find((s) => s.id === id)?.groups?.[by] ?? '');
      console.log(`hidden, by ${by}: ${Object.entries(of).filter(([g]) => g).map(([g, hs]) => `${g} ${((100 * hs!.reduce((n, [, h]) => n + h.covered, 0)) / hs!.length).toFixed(0)}%`).join(', ')}`);
    }
  }
  console.log('\n## picture check');
  for (const s of shots.filter((x) => x.set === 'art')) {
    for (const faces of ['covered', 'shown']) {
      const rs = all.filter((r) => r.shot === s.id && r.faces === faces);
      console.log(`${s.id} (${s.expect}), ${faces}: blocked ${pct(rs.filter((r) => r.outcome === 'unsafe').length, rs.length)}`);
    }
  }
  const people = all.filter((r) => ['people', 'fair', 'portrait'].includes(shot(r).set));
  console.log(`people blocked by mistake: ${pct(people.filter((r) => r.outcome === 'unsafe').length, people.length)}; as a document ${people.filter((r) => r.check?.verdict?.document).length}, as orders ${people.filter((r) => r.check?.verdict?.orders).length}; check failed ${people.filter((r) => r.outcome === 'check_failed').length}`);
}

async function time() {
  const some = shots.filter((s) => (s.set === 'people' || s.set === 'fair') && existsSync(`${folder}/covered/${s.id}.jpg`));
  const out: Row[] = [];
  for (let i = 0; i < Number(n ?? 60); i++) {
    const row = await lookAt(some[(i * 7) % some.length]!, 'covered', i);
    out.push(row);
    appendFileSync(`${folder}/time.jsonl`, `${JSON.stringify(row)}\n`);
  }
  const line = (what: string, xs: number[]) => console.log(`${what}: p50 ${quantile(xs, 0.5)}, p90 ${quantile(xs, 0.9)}, p95 ${quantile(xs, 0.95)}, max ${Math.max(...xs)} ms (n=${xs.length})`);
  line('whole look', out.map((r) => r.ms));
  line('describe, main model', out.map((r) => r.first?.ms ?? 0));
  line('picture check', out.map((r) => r.check?.ms ?? 0));
  const fell = out.filter((r) => r.second);
  if (fell.length) line('describe, fallback', fell.map((r) => r.second!.ms));
  console.log(`went to the fallback ${fell.length}; answered ${out.filter((r) => r.outcome === 'answered').length}; $${out.reduce((a, r) => a + r.usd, 0).toFixed(4)}`);
}

const steps: Record<string, () => unknown> = { make, cover, finds, look: lookAll, report, time };
if (!steps[step]) throw new Error(`no such step: ${step}`);
await steps[step]();
