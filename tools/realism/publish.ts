// The publish gate (owyn-9ah.73; docs/art/realism-loop.md "Publish checklist"): the only way public/models/head.glb changes.
//   npm run head:publish -- <head> --bead <Owyn's review bead> [--waive "skin.x=reason"]... [--skip-icons] [--dry-run]
//   npm run head:publish -- <head> --bead <id> --override "<Owyn's own reason>"      his word over every failing check
// Refuses unless: the full suite measured this exact file with today's code; every blocking check passes and nothing that passes
// on the live head fails (or it is waived, or Owyn overrides); size, triangles and shape keys fit; his bead is closed with
// "approved"; lip sync, mouth and render cost in the CI smoke are no worse. Then it copies the head, refreshes the CI realism baseline, writes data/art/live-head.json and the "Live head"
// lines in the docs, and renders the icons and link picture from it (tools/icons/make.ts), all for one commit, which it leaves to you. tools/realism/live-head.test.ts holds CI to the same record.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { SUITE } from '../likeness/stable.ts';
import { PUBLIC, RECORD } from '../icons/set.ts';
import { readJson, root } from '../rating/share.ts';
import { headBudget } from './budget.ts';
import { compare } from './compare.ts';
import { alike, allChecks, codeHash, findHead, historyFile, latest, readHistory, sha256, type Entry } from './job.ts';

export type Bead = { id: string; title: string; description?: string; status: string; close_reason?: string; closed_at?: string; labels?: string[] };
export type Live = {
  head: string; sha256: string; date: string; run: string | null; suite: number;
  /** check id -> [value, passes] of the run this decision rests on */
  checks: Entry['checks'];
  waivers: Record<string, string>; override: string | null; approval: { bead: string; date: string; reason: string } | null; note?: string;
};
export const LIVE = 'data/art/live-head.json';
export const DOCS = ['docs/STATUS.md', 'docs/art/pipeline.md'];
/** The generated line in each of DOCS, between its markers. */
export const LINE = /(<!-- live-head -->)[^\n]*(<!-- \/live-head -->)/;
export const liveLine = (l: Pick<Live, 'head' | 'sha256' | 'date'>) => `Live head: \`${l.head}\` (sha256 \`${l.sha256.slice(0, 12)}\`, since ${l.date.slice(0, 10)}), as \`public/models/head.glb\`.`;

/** The checks that stand in the way: blocking ones that don't pass, and any that pass on the live head and fail here beyond noise. */
export function failures(now: Entry, live: Entry | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of allChecks()) {
    const [v, p] = now.checks[c.id] ?? [null, null], [was, passed] = live?.checks[c.id] ?? [null, null];
    if (c.block && !p) out[c.id] = v === null ? 'blocking, and not measured' : `blocking, ${v} fails (${[c.min !== undefined ? `at least ${c.min}` : '', c.max !== undefined ? `at most ${c.max}` : ''].filter(Boolean).join(', ')})`;
    else if (passed && p === false && Math.abs(v! - was!) > (c.noise ?? 0)) out[c.id] = `${was} passes on the live head, ${v} fails here`;
  }
  return out;
}

/** Owyn's approval: a closed review bead that names this head and says "approved" (and not "not approved"). */
export function approvalProblem(bead: Bead | undefined, head: string): string | null {
  if (!bead) return 'no such bead';
  if (bead.status !== 'closed') return `${bead.id} is ${bead.status}: Owyn hasn't decided`;
  if (!`${bead.title} ${bead.description ?? ''}`.match(new RegExp(`\\b${head}\\b`))) return `${bead.id} is not about ${head}`;
  if (!bead.labels?.includes('review') || !/^Owyn\b/.test(bead.title)) return `${bead.id} is not one of Owyn's reviews (label review, title "Owyn: ...")`;
  if (!/\bapproved\b/i.test(bead.close_reason ?? '') || /\bnot (yet )?approved\b/i.test(bead.close_reason ?? '')) return `${bead.id} was closed without "approved": ${bead.close_reason ?? 'no reason'}`;
  return null;
}

const numbers = (file: string) => readJson<Record<string, { numbers: Record<string, number> }>>(file)['public/models/head.glb']?.numbers ?? {};

function main(argv: string[]) {
  const { values: o, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { bead: { type: 'string' }, waive: { type: 'string', multiple: true, default: [] }, override: { type: 'string' }, 'dry-run': { type: 'boolean' }, 'skip-icons': { type: 'boolean' } },
  });
  if (positionals.length !== 1) throw new Error('give one head: npm run head:publish -- head-owyn-b10 --bead <id>');
  const glb = findHead(positionals[0]!), head = basename(glb, '.glb'), sha = sha256(glb);
  if (head === 'head') throw new Error('name the head itself (head-owyn-...), not head.glb');
  const problems: string[] = [];

  const history = readHistory(historyFile()), code = codeHash();
  const run = latest(history, (e) => e.sha256 === sha && e.suite === SUITE && e.code === code && !e.look);
  const before = readJson<Live>(join(root, LIVE));
  const waivers = Object.fromEntries(o.waive.map((w) => [w.split('=')[0]!, w.split('=').slice(1).join('=').trim()]));
  if (!run) problems.push(`the full suite has not measured this file with today's code: npm run realism:full -- --head ${head}`);
  else {
    const live = latest(history, (e) => e.sha256 === before.sha256 && e.code === code && alike(run)(e));
    if (!live && sha !== before.sha256) problems.push('the live head has not been measured with today\'s code, so nothing shows that this one is no worse: npm run realism:full -- --head head');
    const failed = failures(run, live);
    for (const [id, why] of Object.entries(failed)) if (!o.override && !waivers[id]) problems.push(`${id}: ${why}`);
    for (const id of Object.keys(waivers)) if (!failed[id] && allChecks().some((c) => c.id === id)) problems.push(`${id} is waived but doesn't fail`);
    for (const [id, why] of Object.entries(waivers)) if (why.length < 10) problems.push(`the waiver of ${id} needs a reason in words`);
  }
  if (o.override !== undefined && o.override.trim().length < 10) problems.push('--override needs Owyn\'s reason in words');
  problems.push(...headBudget(glb).problems);

  const bead = o.bead ? (JSON.parse(execFileSync('bd', ['show', o.bead, '--json'], { cwd: root, encoding: 'utf8' })) as Bead[])[0] : undefined;
  const no = o.bead ? approvalProblem(bead, head) : `Owyn's approval is missing: --bead <his review of ${head}>`;
  if (no) problems.push(no);
  for (const f of DOCS) if (!LINE.test(readFileSync(join(root, f), 'utf8'))) problems.push(`${f} has lost its live-head line`);

  if (problems.length) {
    console.error(`✗ ${head} can't be published:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`✓ ${head} (${sha.slice(0, 12)}) may be published: ${bead!.id} "${bead!.close_reason}"${o.override ? `, override: ${o.override}` : ''}`);
  if (o['dry-run']) return;

  const icons = o['skip-icons'] ? [] : [...Object.values(PUBLIC), RECORD];
  const files = ['public/models/head.glb', 'data/art/realism-baseline.json', 'data/art/realism-anchors.json', LIVE, ...DOCS, ...icons];
  const undo = mkdtempSync(join(tmpdir(), 'owyn-publish-'));
  for (const [i, f] of files.entries()) if (existsSync(join(root, f))) copyFileSync(join(root, f), join(undo, String(i)));
  try {
    copyFileSync(glb, join(root, 'public/models/head.glb'));
    // the CI smoke finds its places on the face by vertex number, and a rebuilt head may number them differently
    execFileSync('npx', ['tsx', 'tools/realism/anchors.ts'], { cwd: root, stdio: 'inherit' });
    execFileSync('npm', ['run', '-s', 'realism:baseline'], { cwd: root, stdio: 'inherit' });
    // refreshing accepts any number, so what the photo suite doesn't cover is compared here
    const worse = compare(numbers(join(undo, '1')), numbers(join(root, files[1]!))).filter((r) => r.status === 'FAIL' && /^(lipsync|mouth|render)\./.test(r.key) && !waivers[r.key]);
    if (worse.length && !o.override) throw new Error(`worse than the live head in the CI smoke: ${worse.map((r) => `${r.key} ${r.base} -> ${r.now}`).join('; ')}`);
    const live: Live = {
      head, sha256: sha, date: new Date().toISOString(), run: run!.run, suite: SUITE, checks: run!.checks, waivers, override: o.override?.trim() ?? null,
      approval: { bead: bead!.id, date: bead!.closed_at ?? '', reason: bead!.close_reason! },
    };
    writeFileSync(join(root, LIVE), JSON.stringify(live, null, 1) + '\n');
    for (const f of DOCS) writeFileSync(join(root, f), readFileSync(join(root, f), 'utf8').replace(LINE, `$1${liveLine(live)}$2`));
    // reads the record just written, so the icons carry this head's id
    if (!o['skip-icons']) execFileSync('npm', ['run', '-s', 'icons'], { cwd: root, stdio: 'inherit' });
  } catch (e) {
    for (const [i, f] of files.entries()) {
      if (existsSync(join(undo, String(i)))) copyFileSync(join(undo, String(i)), join(root, f));
      else rmSync(join(root, f), { force: true });
    }
    throw new Error(`nothing was changed: ${(e as Error).message}`);
  } finally {
    rmSync(undo, { recursive: true, force: true });
  }
  if (o['skip-icons']) console.log('! --skip-icons: run `npm run icons` before committing, or CI fails (the icons are of the old head)');
  console.log(`✓ in place. Look at the diff of the baseline, read the docs around the live-head lines, then commit together:\n  git add -f ${files.filter((f) => existsSync(join(root, f))).join(' ')} data/art/realism-history.jsonl`);
}

if (process.argv[1]?.endsWith('realism/publish.ts')) main(process.argv.slice(2));
