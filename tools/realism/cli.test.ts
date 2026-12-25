// The realism job, its nightly wrapper, the loop and the noise command, with the suite, Python, beads and launchd faked.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({
  calls: [] as string[][], home: '', beadStatus: 'open', noise: '', noShare: false,
  /** the metrics of the run made for these arguments */
  metrics: (_args: string[]) => ({}) as Record<string, number>, perPhoto: (_args: string[]) => ({}) as Record<string, Record<string, number>>,
}));
vi.mock('node:os', async (original) => {
  const real = await original<typeof import('node:os')>();
  return { ...real, homedir: () => h.home || real.homedir() };
});
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const writeFileSync = ((f: any, d: any, o: any) => (String(f).endsWith('data/art/realism-noise.json') ? void (h.noise = String(d)) : real.writeFileSync(f, d, o))) as typeof real.writeFileSync;
  return { ...real, writeFileSync, default: { ...real, writeFileSync } };
});
vi.mock('node:child_process', () => ({
  execFileSync: (cmd: string, args: string[], o?: { input?: string }) => {
    h.calls.push([cmd, ...args]);
    if (cmd === 'npx' && args[1] === 'tools/likeness/run.ts') {
      const run = args[args.indexOf('--run-id') + 1]!, dir = path.join(process.env.OWYN_REVIEW_DIR!, 'likeness-tests', run);
      fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
      const perPhoto = h.perPhoto(args);
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ runId: run, date: `2026-${run}`, glb: path.basename(args[args.indexOf('--glb') + 1]!), glbSha256: 's', suite: 2, gpu: 'G', aggregate: h.metrics(args), perPhoto: Object.fromEntries(Object.keys(perPhoto).map((k) => [k, {}])) }));
      fs.writeFileSync(path.join(dir, 'realism.json'), JSON.stringify({ perPhoto }));
    }
    if (args[0] === 'tools/realism/texture.py') fs.writeFileSync(args[3]!, fs.readFileSync(args[1]!));
    if (args.includes('tools/realism/propose.py')) return JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(o!.input!).knobs as Record<string, number[]>).map(([k, r]) => [k, (r[0]! + r[1]!) / 2 + 0.01 * JSON.parse(o!.input!).trials.length])));
    if (cmd === 'bd' && args[0] === 'create') return 'owyn-new\n';
    if (cmd === 'bd' && args[0] === 'show') return JSON.stringify([{ status: h.beadStatus }]);
    if (cmd === 'git' && args[0] === 'clone') {
      fs.mkdirSync(args.at(-1)!, { recursive: true });
      fs.writeFileSync(path.join(args.at(-1)!, 'package-lock.json'), '{}');
    }
    if (h.noShare && args[0] === '-e') throw new Error('ETIMEDOUT');
    if (cmd === 'launchctl' && args[0] === 'bootout') throw new Error('not loaded');
    return '';
  },
}));

let dir: string, review: string, glb: string;
const lines = (f: string) => fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const suites = () => h.calls.filter((c) => c[2] === 'tools/likeness/run.ts');
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-rcli-'));
  review = path.join(dir, 'review');
  fs.mkdirSync(path.join(review, 'likeness-tests'), { recursive: true });
  glb = path.join(dir, 'export/models/head-owyn-zz.glb');
  fs.mkdirSync(path.dirname(glb), { recursive: true });
  // a GLB header the budget check can read, with every required shape key
  const names = fs.readFileSync(fileURLToPath(new URL('./budget.ts', import.meta.url)), 'utf8').match(/`(browDownLeft[^`]+)`/)![1]!.split(/\s+/);
  const json = Buffer.from(JSON.stringify({ meshes: [{ name: 'head', extras: { targetNames: names }, primitives: [{ indices: 0 }, {}] }], accessors: [{ count: 300 }] }));
  const b = Buffer.alloc(20 + json.length);
  b.write('glTF', 0);
  b.writeUInt32LE(json.length, 12);
  json.copy(b, 20);
  fs.writeFileSync(glb, b);
  Object.assign(h, { home: path.join(dir, 'home'), beadStatus: 'open', noise: '', metrics: () => ({ nme: 0.05 }), perPhoto: () => ({}) });
  h.calls.length = 0;
  vi.stubEnv('OWYN_REVIEW_DIR', review);
  vi.stubEnv('OWYN_REALISM_CACHE', path.join(dir, 'cache'));
  vi.stubEnv('OWYN_REALISM_HISTORY', path.join(dir, 'history.jsonl'));
  vi.stubEnv('OWYN_REALISM_LOOP', path.join(dir, 'loop.jsonl'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('realism:full', () => {
  const full = (...a: string[]) => runScript(() => import('./full'), a);
  it('measures a head, stores numbers on the share and in the repo, and writes the page', async () => {
    const r = await full('--head', 'zz');
    expect(r.error).toBeUndefined();
    expect(suites()).toHaveLength(1);
    expect(lines(path.join(review, 'realism/history.jsonl'))[0]).toMatchObject({ head: 'head-owyn-zz', metrics: { nme: 0.05 } });
    expect(lines(path.join(dir, 'history.jsonl'))).toHaveLength(1);
    expect(fs.existsSync(path.join(review, 'realism/index.html'))).toBe(true);
    expect((await full('--report')).out).toContain('0 new run(s)');
  });

  it('skips what it measured before, and keeps only the newest renders', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T01:00Z') });
    for (let i = 1; i <= 4; i++) {
      vi.setSystemTime(new Date(`2026-01-01T0${i}:00Z`));
      await full('--head', 'zz', '--share-only');
    }
    expect(fs.existsSync(path.join(dir, 'history.jsonl'))).toBe(false);
    const kept = (t: string) => fs.existsSync(path.join(review, 'likeness-tests', `full-20260101${t}-head-owyn-zz/work`));
    expect([kept('0100'), kept('0200'), kept('0400')]).toEqual([false, true, true]);
    // the fake suite stores another hash than the file's, so mark the last run as this file's
    const file = path.join(review, 'realism/history.jsonl'), all = lines(file);
    const { sha256 } = await import('./job');
    all.at(-1).sha256 = sha256(glb);
    fs.writeFileSync(file, all.map((e) => JSON.stringify(e)).join('\n') + '\n');
    h.calls.length = 0;
    expect((await full('--head', 'zz', '--if-changed')).out).toContain('unchanged since');
    expect(suites()).toHaveLength(0);
  });

  it('exits 1 when a head of the list got worse than its last run', async () => {
    const e = (run: string, v: number, p: boolean) => ({ run, date: run, head: 'head', sha256: 's', suite: 2, gpu: 'G', code: 'c', checks: { 'mouth.hole': [v, p] }, metrics: {} });
    fs.mkdirSync(path.join(review, 'realism'), { recursive: true });
    fs.writeFileSync(path.join(review, 'realism/history.jsonl'), [e('1', 0, true), e('2', 90, false)].map((x) => JSON.stringify(x)).join('\n') + '\n');
    const r = await full('--report');
    expect(r.code).toBe(1);
    expect(r.out).toContain('worse than its last run: mouth.hole');
    expect(fs.readFileSync(path.join(review, 'realism/index.html'), 'utf8')).toContain('mouth.hole</b> now fails: 0.00 → 90');
  });
});

describe('realism:noise', () => {
  const noise = (...a: string[]) => runScript(() => import('./noise'), a, 'tools/realism/noise.ts');
  const put = (id: string, nme: number, gpu = 'G') => {
    fs.mkdirSync(path.join(review, 'likeness-tests', id), { recursive: true });
    fs.writeFileSync(path.join(review, 'likeness-tests', id, 'results.json'), JSON.stringify({ suite: 2, gpu, aggregate: { nme } }));
    fs.writeFileSync(path.join(review, 'likeness-tests', id, 'realism.json'), '{}');
  };
  it('writes the band per check and per number, from comparable runs only', async () => {
    put('a', 0.05);
    put('b', 0.052);
    put('c', 0.05, 'other');
    expect((await noise('a:b', '--dry-run')).out).toContain('shape.nme');
    expect(h.noise).toBe('');
    await noise('a:b');
    expect(JSON.parse(h.noise)).toMatchObject({ suite: 2, gpu: 'G', pairs: ['a : b'], checks: { 'shape.nme': 0.002 }, metrics: { nme: 0.002 } });
    expect((await noise('a:c')).error?.message).toContain('different renderers');
    expect((await noise()).error?.message).toContain('pairs');
  });
});

describe('realism:nightly', () => {
  const nightly = (...a: string[]) => runScript(() => import('./nightly'), a);
  beforeEach(() => void vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin'));
  const plist = () => path.join(h.home, 'Library/LaunchAgents/ai.owyn.realism.plist');

  it('installs its own checkout and a launchd job, runs it, and removes both', async () => {
    expect((await nightly()).out).toContain('not installed');
    expect((await nightly('install')).error).toBeUndefined();
    const text = fs.readFileSync(plist(), 'utf8');
    expect(text).toContain('<string>run</string>');
    expect(text).toContain('.cache/owyn-ai/nightly');
    expect(h.calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['git clone', 'npm ci', 'launchctl bootout', 'launchctl bootstrap']);
    fs.mkdirSync(path.join(h.home, '.cache/owyn-ai/nightly/node_modules'));
    fs.writeFileSync(path.join(h.home, '.cache/owyn-ai/nightly.log'), 'last line');
    expect((await nightly('status')).out).toMatch(/installed: .*\nlast line/);
    h.calls.length = 0;
    await nightly('now');
    await nightly('run');
    expect(h.calls.map((c) => c.slice(0, 3).join(' '))).toEqual([expect.stringContaining('launchctl kickstart'), `${process.execPath} -e require("fs").readdirSync(process.argv[1])`, 'git fetch -q', 'git reset -q', 'npx tsx tools/realism/full.ts']);
    expect(h.calls.at(-1)).toEqual(expect.arrayContaining(['--if-changed', '--share-only']));
    h.noShare = true;
    expect((await nightly('run')).error?.message).toContain('click Allow');
    h.noShare = false;
    await nightly('uninstall');
    expect(fs.existsSync(plist())).toBe(false);
  });

  it('is for macOS', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    expect((await nightly('install')).error?.message).toContain('macOS only');
  });
});

describe('realism:loop', () => {
  const loop = (...a: string[]) => runScript(() => import('./loop'), a);
  const value = (args: string[], k: string) => Number(args.join(' ').match(new RegExp(`${k}:([\\d.]+)`))?.[1] ?? NaN);
  const session = (out: string) => out.match(/session (\S+)/)![1]!;
  const state = (s: string) => JSON.parse(fs.readFileSync(path.join(review, `realism-loop-${s}/state.json`), 'utf8'));
  /** skin.pores fails at the start and gets better with the client's detail strength */
  const pores = (args: string[]) => -1.2 + 5 * ((Number.isNaN(value(args, 'detail')) ? 0.09 : value(args, 'detail')) - 0.09);
  const steady = { 'real.sat.cheek.log2': 0 };
  beforeEach(() => {
    h.metrics = (a) => ({ ...steady, 'real.tex.cheek.L.fine.log2': pores(a) });
    h.perPhoto = (a) => Object.fromEntries(['p1', 'p2', 'p3'].map((p) => [p, { 'tex.cheek.L.fine.log2': pores(a) }]));
  });

  it('lists its knobs, plans without running, and refuses bad options', async () => {
    expect((await loop('--list')).out).toContain("Owyn's own value");
    const dry = await loop('--head', 'zz', '--dry-run');
    expect(dry.out).toContain('at most 10 rounds or 3 h');
    expect(dry.out).not.toContain('beardLength');
    expect(suites()).toHaveLength(0);
    for (const [args, why] of [
      [[], '--head'], [['--head', 'zz', '--rounds', '31'], 'at most 30 rounds'], [['--head', 'zz', '--hours', '9'], 'at most'], [['--head', 'zz', '--knobs', 'nope'], 'no knob nope'],
      [['--head', 'zz', '--layers', 'x'], '--layers takes'], [['--head', 'zz', '--search', 'x'], '--search'], [['--head', 'zz', '--search', 'bayes', '--layers', 'build'], 'needs? no build'], [['--resume', '../x'], 'not a session'],
    ] as const) expect((await loop(...args)).error?.message).toMatch(new RegExp(why));
  });

  it('accepts what helps, hands Owyn a blind sheet, and waits for him', async () => {
    const r = await loop('--head', 'zz', '--knobs', 'shading.detail,shading.rough');
    expect(r.error).toBeUndefined();
    const s = state(session(r.out));
    expect(s.rounds.map((x: any) => x.verdict)).toEqual(['start', 'accepted', 'accepted', 'accepted']);
    expect(s.rounds.at(-1).values['shading.detail']).toBeCloseTo(0.21);
    expect(r.out).toContain("Owyn's turn");
    const start = s.rounds[0].run, best = s.rounds[3].run;
    expect(h.calls).toContainEqual(['npm', 'run', '-s', 'rating:sheet', '--', '--runs', `${start},${best}`, '--bead', 'owyn-new']);
    expect(JSON.parse(fs.readFileSync(path.join(review, `realism-loop-${s.session}/review.json`), 'utf8')).bead).toBe('owyn-new');
    expect(lines(path.join(dir, 'loop.jsonl'))).toHaveLength(4);
    expect((await loop('--resume', s.session)).error?.message).toContain('waiting for Owyn');
    // he didn't like it: go on from where the loop started
    h.beadStatus = 'closed';
    h.metrics = () => steady;
    h.perPhoto = () => ({});
    const again = await loop('--resume', s.session, '--back');
    expect(state(s.session).best).toBe(0);
    expect(again.out).toContain('stopped:');
    // nothing of this ever touches the client's models
    expect(h.calls.flat().join(' ')).not.toMatch(/public\/models|head:publish|git (push|commit)/);
  });

  it('drops the renders of rejected rounds and proposes nothing when nothing helped', async () => {
    h.metrics = () => ({ ...steady, 'real.tex.cheek.L.fine.log2': -1 });
    h.perPhoto = () => ({});
    const r = await loop('--head', 'zz', '--knobs', 'texture.detail', '--rounds', '2');
    const s = state(session(r.out));
    expect(s.rounds.map((x: any) => x.verdict)).toEqual(['start', 'rejected', 'rejected']);
    expect(r.out).toContain('nothing to review');
    const at = (n: number) => path.join(review, 'likeness-tests', s.rounds[n].run, 'work');
    expect([fs.existsSync(at(0)), fs.existsSync(at(1))]).toEqual([true, false]);
    expect(fs.readdirSync(path.join(dir, 'source/realism-loop', s.session))).toEqual(['r00.glb']);
    expect(h.calls.some((c) => c[0] === 'bd')).toBe(false);
    fs.appendFileSync(glb, 'x');
    expect((await loop('--resume', s.session)).error?.message).toContain('changed since this session started');
  });

  it('keeps a candidate back when the held-out photos disagree', async () => {
    h.perPhoto = (a) => ({ p1: { 'tex.cheek.L.fine.log2': pores(a) }, p2: { 'tex.cheek.L.fine.log2': -1.2 - (pores(a) + 1.2) }, p3: { 'tex.cheek.L.fine.log2': pores(a) } });
    const r = await loop('--head', 'zz', '--layers', 'shading');
    expect(r.out).toContain('the held-out photos disagree');
    expect(h.calls.some((c) => c[0] === 'bd')).toBe(false);
  });

  it('searches with Optuna when asked, and stops on request', async () => {
    const r = await loop('--head', 'zz', '--knobs', 'shading.detail', '--search', 'bayes', '--rounds', '1');
    const s = state(session(r.out));
    expect(s.rounds[1]).toMatchObject({ target: 'score', values: { 'shading.detail': 0.135 } });
    expect((await loop('--stop', s.session)).out).toContain('stops after');
    expect(fs.existsSync(path.join(review, `realism-loop-${s.session}/STOP`))).toBe(true);
  });

  it('asks an agent for Blender builds instead of starting them', async () => {
    h.metrics = () => ({ ...steady, 'hairqa.scalp.gapMm2': 900 });
    h.perPhoto = () => ({});
    const r = await loop('--head', 'zz', '--knobs', 'build.CROWN_DENSITY');
    expect(r.out).toContain('needs a Blender build of head-owyn-zz with CROWN_DENSITY=1.2');
    const s = session(r.out);
    expect(suites()).toHaveLength(1);
    h.metrics = () => ({ ...steady, 'hairqa.scalp.gapMm2': 5 });
    await loop('--resume', s, '--built', glb, '--rounds', '1');
    expect(state(s).rounds[1]).toMatchObject({ verdict: 'accepted', target: 'hair.scalpGap' });
    expect((await loop('--resume', s, '--built', glb)).error?.message).toMatch(/waiting/);
  });
});
