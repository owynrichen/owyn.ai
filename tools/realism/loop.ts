// The realism loop (owyn-9ah.72; docs/art/realism-loop.md "The loop"): turns knobs on one head, measures each change with the full
// suite, keeps what helps, and stops for Owyn. It never publishes: its candidates live on the share only.
//   npm run realism:loop -- --head b10 [--layers shading,texture] [--knobs texture.detail,...] [--rounds 10] [--hours 3] [--search bayes]
//   npm run realism:loop -- --resume <session>                 go on after Owyn closed the review bead (or a budget ran out);
//                                                              with --back from the head before his review, if he didn't like it
//   npm run realism:loop -- --resume <session> --built <glb>   measure the Blender build it asked for (layer `build`)
//   npm run realism:loop -- --stop <session>                   finish the running round, then stop
//   npm run realism:loop -- --list | --head b10 --dry-run      the knobs | what it would do first
// About 10 minutes a round. Prints and stores numbers only (data/art/realism-loop.jsonl); no image is opened here.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Row } from '../likeness/checklist.ts';
import { readJson, reviewDir, root } from '../rating/share.ts';
import { headBudget } from './budget.ts';
import { findHead, rowsOf, runSuite, sha256, stamp, withLock, type Nums } from './job.ts';
import { KNOBS, lookOf, settingsOf, type Layer, type Values } from './knobs.ts';
import { CAPS, heldOutAgrees, judge, keyOf, nextStep, overPhotos, score, splitPhotos, startValues, stopReason, type Round, type State } from './loop-lib.ts';

const { values: o } = parseArgs({
  options: {
    head: { type: 'string' }, layers: { type: 'string', default: 'shading,texture' }, knobs: { type: 'string' }, search: { type: 'string', default: 'steps' },
    rounds: { type: 'string', default: '10' }, hours: { type: 'string', default: '3' }, resume: { type: 'string' }, built: { type: 'string' }, stop: { type: 'string' },
    list: { type: 'boolean' }, back: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
  },
});
const python = process.env.OWYN_REALISM_PYTHON ?? join(homedir(), '.cache/owyn-ai/realism-py/bin/python');
const log = process.env.OWYN_REALISM_LOOP ?? join(root, 'data/art/realism-loop.jsonl');
const review = reviewDir();
const folder = (session: string) => {
  if (!/^[\w-]+$/.test(session)) throw new Error(`not a session: ${session}`);
  return join(review, `realism-loop-${session}`);
};
const heads = (session: string) => join(review, '../source/realism-loop', session); // skin images: not in review/
const save = (s: State) => writeFileSync(join(folder(s.session), 'state.json'), JSON.stringify(s, null, 1));
const names = Object.keys(KNOBS);

function pickKnobs(): { layers: Layer[]; knobs: string[] } {
  if (o.knobs) {
    const knobs = o.knobs.split(',');
    const unknown = knobs.filter((k) => !KNOBS[k]);
    if (unknown.length) throw new Error(`no knob ${unknown.join(', ')} (--list shows them)`);
    return { layers: [...new Set(knobs.map((k) => KNOBS[k]!.layer))], knobs };
  }
  const layers = o.layers.split(',') as Layer[];
  // what Owyn set himself is his: only by name
  const knobs = names.filter((k) => layers.includes(KNOBS[k]!.layer) && !KNOBS[k]!.owyns);
  if (!knobs.length) throw new Error('--layers takes shading, texture and build');
  return { layers, knobs };
}

function limits(): State['limits'] {
  const [rounds, hours] = [Number(o.rounds), Number(o.hours)];
  if (!(rounds >= 1 && rounds <= CAPS.rounds) || !(hours > 0 && hours <= CAPS.hours)) throw new Error(`at most ${CAPS.rounds} rounds and ${CAPS.hours} hours`);
  return { rounds, hours, accepted: 3, rejected: 10 };
}

type Photos = Record<string, Nums>;
/** A run's checklist over the photos that steer (`tune`) or the ones that don't (`held`). */
function rows(run: string, set: 'tune' | 'held'): Row[] {
  const dir = join(review, 'likeness-tests', run);
  const res = readJson<{ aggregate: Nums; perPhoto: Record<string, { metrics?: Nums }> }>(join(dir, 'results.json'));
  const per = readJson<{ perPhoto: Photos }>(join(dir, 'realism.json')).perPhoto;
  return rowsOf(dir, overPhotos(res.aggregate, per, res.perPhoto, splitPhotos(Object.keys(res.perPhoto))[set]));
}

/** The head with the texture knobs applied. With texture knobs in play even the start is encoded again, so rounds differ only in knobs. */
function makeHead(s: State, values: Values, n: number): string {
  const base = findHead(s.head, review);
  if (sha256(base) !== s.sha256) throw new Error(`${s.head} changed since this session started`);
  if (!s.layers.includes('texture')) return base;
  const raw = join(review, '../export/models', `${basename(base, '.glb')}.raw.glb`);
  const out = join(heads(s.session), `r${String(n).padStart(2, '0')}.glb`);
  mkdirSync(dirname(out), { recursive: true });
  execFileSync(python, ['tools/realism/texture.py', base, raw, out, ...settingsOf(values, 'texture').map(([k, v]) => `${k}=${v}`)], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  return out;
}

function measure(s: State, values: Values, target: string, built?: string): Round {
  const n = s.rounds.length, best = s.rounds[s.best];
  const glb = built ? resolve(built) : makeHead(s, values, n);
  const run = `loop-${s.session}-r${String(n).padStart(2, '0')}`;
  runSuite({ glb, run, label: `${s.head} loop round ${n}`, look: lookOf(values) || undefined });
  const now = rows(run, 'tune');
  const { ok, reasons, broken } = best ? judge(rows(best.run, 'tune'), now, target, headBudget(glb).problems) : { ok: true, reasons: [], broken: 0 };
  const round: Round = {
    n, run, values, parent: best?.run ?? '', target, verdict: !best ? 'start' : ok ? 'accepted' : 'rejected', reasons, score: score(now), broken,
    checks: Object.fromEntries(now.map((r) => [r.check.id, r.value === null ? null : Math.round(r.value * 1e4) / 1e4])),
  };
  s.rounds.push(round);
  if (ok) s.best = n;
  // a rejected round keeps its numbers only
  else for (const p of [join(review, 'likeness-tests', run, 'work'), join(review, 'likeness-tests', run, 'sheets'), ...(built || !s.layers.includes('texture') ? [] : [glb])]) rmSync(p, { recursive: true, force: true });
  save(s);
  appendFileSync(log, JSON.stringify({ session: s.session, head: s.head, sha256: s.sha256, date: new Date().toISOString(), ...round }) + '\n');
  console.log(`round ${n} ${round.verdict}: ${target}, ${changed(values) || 'as it is'}; total shortfall ${round.score.toFixed(1)}${reasons.length ? `\n  ${reasons.join('\n  ')}` : ''}`);
  return round;
}

const changed = (v: Values) => Object.entries(v).filter(([k, x]) => x !== KNOBS[k]!.start).map(([k, x]) => `${k} ${KNOBS[k]!.start} -> ${x}`).join(', ');

function propose(s: State, best: Row[]): { values: Values; target: string } | null {
  if (s.search === 'steps') return nextStep(s, best, new Set(s.rounds.map((r) => keyOf(r.values))));
  const input = JSON.stringify({ knobs: Object.fromEntries(s.knobs.map((k) => [k, [KNOBS[k]!.min, KNOBS[k]!.max]])), trials: s.rounds.map(({ values, score: x, broken }) => ({ values, score: x, broken })) });
  const values = JSON.parse(execFileSync(python, ['-W', 'ignore', 'tools/realism/propose.py'], { cwd: root, input, encoding: 'utf8' })) as Values;
  return { values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.round(v * 1e3) / 1e3])), target: 'score' };
}

/** Hands over to Owyn: a bead, a page entry and a blind sheet of the start against the best. Without an accepted change it only reports. */
function checkpoint(s: State, why: string) {
  const start = s.rounds.slice(0, Math.max(s.since, 1)).findLast((r) => r.verdict !== 'rejected')!, best = s.rounds[s.best]!;
  console.log(`\nstopped: ${why}`);
  if (best === start) {
    console.log('no change was accepted: nothing to review. Next: other knobs, the build layer, or a structural change by an agent.');
    return;
  }
  const taken = s.rounds.filter((r) => r.n > start.n && r.verdict === 'accepted');
  const against = heldOutAgrees(rows(start.run, 'held'), rows(best.run, 'held'), taken.map((r) => r.target));
  if (against.length) {
    console.log(`not proposed, the held-out photos disagree:\n  ${against.join('\n  ')}`);
    return;
  }
  const what = changed(best.values);
  const bead = (s.bead = execFileSync('bd', ['create', `Owyn: review the realism loop's candidate for ${s.head} (${s.session})`, '--type', 'task', '--priority', '2', '--parent', 'owyn-9ah', '--labels', 'review', '--no-inherit-labels', '--silent',
    '--description', `The loop changed: ${what}. Stopped because: ${why}. Numbers: review/realism-loop-${s.session}/ on the share. Rate the blind sheet, then close this bead with what you think; the loop continues with --resume ${s.session}. Nothing is published.`], { cwd: root, encoding: 'utf8' }).trim());
  s.since = s.rounds.length;
  s.before = start.n;
  save(s);
  writeFileSync(join(folder(s.session), 'review.json'), JSON.stringify({
    title: `Realism loop: a candidate for ${s.head}`, bead,
    questions: ['Rate the blind sheet under "Blind A/B rating session" below (the loop\'s start against its best).', `What changed, only after rating: open ${basename(folder(s.session))}/state.json. Is it better? Keep it, or go back?`],
  }, null, 2));
  execFileSync('npm', ['run', '-s', 'rating:sheet', '--', '--runs', `${start.run},${best.run}`, '--bead', bead], { cwd: root, stdio: 'inherit' });
  console.log(`✓ ${bead}: waiting for Owyn. Candidate: ${what}`);
}

async function go(s: State) {
  if (s.bead) {
    const [b] = JSON.parse(execFileSync('bd', ['show', s.bead, '--json'], { cwd: root, encoding: 'utf8' })) as Array<{ status: string }>;
    if (b?.status !== 'closed') throw new Error(`waiting for Owyn: ${s.bead} is ${b?.status ?? 'missing'}`);
  }
  const stopFile = join(folder(s.session), 'STOP');
  rmSync(stopFile, { force: true });
  const from = Date.now();
  await withLock(() => {
    if (o.built) {
      if (!s.waiting) throw new Error('this session is not waiting for a build');
      const { values, target } = JSON.parse(s.waiting) as { values: Values; target: string };
      delete s.waiting;
      measure(s, values, target, o.built);
    } else if (!s.rounds.length) measure(s, startValues(s.knobs), 'start');
    for (;;) {
      const best = rows(s.rounds[s.best]!.run, 'tune');
      const why = existsSync(stopFile) ? 'asked to stop' : stopReason(s, best, (Date.now() - from) / 3.6e6);
      if (why) return checkpoint(s, why);
      const next = propose(s, best);
      if (!next) return checkpoint(s, 'no knob left that could move a failing check');
      const build = settingsOf(next.values, 'build');
      if (build.length) {
        // Blender is on the art PC and shared with wiz-war: an agent runs it, one job at a time, after checking the PC
        s.waiting = JSON.stringify(next);
        save(s);
        console.log(`needs a Blender build of ${s.head} with ${build.map(([k, v]) => `${k}=${v}`).join(', ')} (${next.target}):\n  npm run art:check-pc, build through blendermcp, then npm run realism:loop -- --resume ${s.session} --built <glb>`);
        return;
      }
      measure(s, next.values, next.target);
    }
  });
}

if (o.list) {
  for (const [id, k] of Object.entries(KNOBS)) console.log(`${id.padEnd(24)} ${k.min} .. ${k.max}, now ${k.start}, step ${k.step}${k.owyns ? "  (Owyn's own value: only with --knobs)" : ''}  -> ${k.moves.join(' ')}`);
} else if (o.stop) {
  writeFileSync(join(folder(o.stop), 'STOP'), '');
  console.log('it stops after the running round');
} else if (o.resume) {
  const s = readJson<State>(join(folder(o.resume), 'state.json'));
  // a new budget; the rounds so far don't count against it
  s.limits = limits();
  s.since = s.rounds.length;
  if (o.back) {
    if (s.before === undefined) throw new Error('nothing was proposed yet');
    s.best = s.before;
  }
  await go(s);
} else {
  if (!o.head) throw new Error('--head <name>');
  if (o.search !== 'steps' && o.search !== 'bayes') throw new Error('--search steps|bayes');
  const { layers, knobs } = pickKnobs();
  if (o.search === 'bayes' && layers.includes('build')) throw new Error('the Bayesian search is for knobs that need no build');
  const glb = findHead(o.head, review);
  const s: State = {
    session: `${stamp()}-${randomBytes(2).toString('hex')}`, head: basename(glb, '.glb'), sha256: sha256(glb), layers, knobs, search: o.search, limits: limits(),
    started: new Date().toISOString(), rounds: [], best: 0, since: 0,
  };
  if (o['dry-run']) console.log(`${s.head}: ${knobs.length} knobs (${knobs.join(', ')}), at most ${s.limits.rounds} rounds or ${s.limits.hours} h, stops after ${s.limits.accepted} accepted`);
  else {
    mkdirSync(folder(s.session), { recursive: true });
    save(s);
    console.log(`session ${s.session}`);
    await go(s);
  }
}
