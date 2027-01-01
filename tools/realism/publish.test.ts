import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/run';

const h = vi.hoisted(() => ({ root: '', calls: [] as string[][], bead: {} as Record<string, unknown>, budget: [] as string[], smoke: {} as Record<string, number>, broken: false, noIcons: false }));
vi.mock('../rating/share.ts', () => ({
  get root() { return h.root; },
  reviewDir: () => path.join(h.root, 'share/review'),
  readJson: (f: string) => JSON.parse(fs.readFileSync(f, 'utf8')),
}));
vi.mock('./budget.ts', () => ({ headBudget: () => ({ problems: h.budget }) }));
vi.mock('./job.ts', async (original) => ({ ...(await original<typeof import('./job')>()), codeHash: () => 'now' }));
vi.mock('node:child_process', () => ({
  execFileSync: (cmd: string, args: string[]) => {
    h.calls.push([cmd, ...args]);
    if (cmd === 'bd') return JSON.stringify([h.bead]);
    if (args.includes('realism:baseline')) {
      if (h.broken) throw new Error('chrome died');
      fs.writeFileSync(path.join(h.root, 'data/art/realism-baseline.json'), JSON.stringify({ 'public/models/head.glb': { sha256: 'new', numbers: h.smoke } }));
    }
    if (args.includes('icons')) {
      fs.mkdirSync(path.join(h.root, 'public'), { recursive: true });
      fs.writeFileSync(path.join(h.root, 'public/og.jpg'), 'new picture');
      if (h.noIcons) throw new Error('no chrome');
    }
    return '';
  },
}));
import { approvalProblem, failures } from './publish';
import { sha256, type Entry } from './job';
import { CHECKS } from '../likeness/checklist';

const NEW = 'head-owyn-c1';
const at = (f: string) => path.join(h.root, f);
const read = (f: string) => fs.readFileSync(at(f), 'utf8');
const passing = () => Object.fromEntries(CHECKS.filter((c) => c.block).map((c) => [c.id, [0, true]])) as Entry['checks'];
const entry = (run: string, sha: string, checks: Entry['checks'], over: Partial<Entry> = {}): Entry => ({ run, date: run, head: 'x', sha256: sha, suite: 2, gpu: 'G', code: 'now', checks, metrics: {}, ...over });
const history = (...e: Entry[]) => fs.writeFileSync(at('data/art/realism-history.jsonl'), e.map((x) => JSON.stringify(x)).join('\n') + '\n');
const publish = (...a: string[]) => runScript(() => import('./publish'), a, 'tools/realism/publish.ts');
let sha: string, liveSha: string;

beforeEach(() => {
  h.root = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-pub-'));
  for (const d of ['public/models', 'data/art', 'docs/art']) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at('public/models/head.glb'), 'old head');
  fs.writeFileSync(at(`public/models/${NEW}.glb`), 'new head');
  [sha, liveSha] = [sha256(at(`public/models/${NEW}.glb`)), sha256(at('public/models/head.glb'))];
  fs.writeFileSync(at('data/art/realism-baseline.json'), JSON.stringify({ 'public/models/head.glb': { sha256: liveSha, numbers: { 'lipsync.jaw r': 0.9 } } }));
  fs.writeFileSync(at('data/art/realism-anchors.json'), '{}');
  fs.writeFileSync(at('data/art/live-head.json'), JSON.stringify({ head: 'head-owyn-a9', sha256: liveSha }));
  for (const f of ['docs/STATUS.md', 'docs/art/pipeline.md']) fs.writeFileSync(at(f), 'a\n- <!-- live-head -->old<!-- /live-head -->\nb\n');
  h.bead = { id: 'owyn-r', title: `Owyn: review ${NEW}`, status: 'closed', labels: ['review'], close_reason: 'Approved, looks like me', closed_at: '2026-12-25' };
  Object.assign(h, { budget: [], smoke: { 'lipsync.jaw r': 0.9 }, broken: false, noIcons: false });
  h.calls.length = 0;
  vi.stubEnv('OWYN_REALISM_HISTORY', at('data/art/realism-history.jsonl'));
  history(entry('1', liveSha, passing()), entry('2', sha, passing()));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(h.root, { recursive: true, force: true });
});

const refused = async (why: string | RegExp, ...args: string[]) => {
  const r = await publish(...(args.length ? args : [NEW, '--bead', 'owyn-r']));
  expect(r.code).toBe(1);
  expect(r.err).toMatch(why);
  expect(read('public/models/head.glb')).toBe('old head');
};

describe('head:publish', () => {
  it('puts the head, its record, the baseline and the docs in place together, and commits nothing', async () => {
    expect((await publish(NEW, '--bead', 'owyn-r', '--dry-run')).code).toBe(0);
    expect(read('public/models/head.glb')).toBe('old head');
    const r = await publish(NEW, '--bead', 'owyn-r');
    expect(r.error).toBeUndefined();
    expect(read('public/models/head.glb')).toBe('new head');
    expect(JSON.parse(read('data/art/live-head.json'))).toMatchObject({ head: NEW, sha256: sha, run: '2', override: null, approval: { bead: 'owyn-r', reason: 'Approved, looks like me' } });
    expect(JSON.parse(read('data/art/realism-baseline.json'))['public/models/head.glb'].sha256).toBe('new');
    for (const f of ['docs/STATUS.md', 'docs/art/pipeline.md']) expect(read(f)).toMatch(new RegExp(`^a\\n- <!-- live-head -->Live head: \`${NEW}\`.*<!-- /live-head -->\\nb\\n$`));
    expect(h.calls.some((c) => c[0] === 'git')).toBe(false);
    expect(read('public/og.jpg')).toBe('new picture');
  });

  it('renders no icons with --skip-icons, and says so', async () => {
    const r = await publish(NEW, '--bead', 'owyn-r', '--skip-icons');
    expect(r.code).toBe(0);
    expect(r.out).toContain('npm run icons');
    expect(h.calls.some((c) => c.includes('icons'))).toBe(false);
  });

  it('puts everything back when the icons fail', async () => {
    h.noIcons = true;
    expect((await publish(NEW, '--bead', 'owyn-r')).error?.message).toContain('no chrome');
    expect(read('public/models/head.glb')).toBe('old head');
    expect(fs.existsSync(at('public/og.jpg'))).toBe(false);
  });

  it('refuses without a current run of this exact file', async () => {
    history(entry('1', liveSha, passing()), entry('2', sha, passing(), { code: 'old' }));
    await refused('has not measured this file');
    history(entry('2', sha, passing()));
    await refused('live head has not been measured');
  });

  it('refuses a blocking failure or a new failure, unless waived with a reason or overridden by Owyn', async () => {
    history(entry('1', liveSha, { ...passing(), 'shape.nme': [0.05, true] }), entry('2', sha, { ...passing(), 'beard.strands': [0.2, false], 'shape.nme': [0.5, false] }));
    await refused(/beard\.strands: blocking, 0\.2 fails \(at least 0\.45\)[\s\S]*shape\.nme: 0\.05 passes on the live head/);
    const ok = [NEW, '--bead', 'owyn-r', '--waive', 'beard.strands=he trimmed his beard'];
    await refused('shape.nme', ...ok);
    await refused('needs a reason', NEW, '--bead', 'owyn-r', '--waive', 'beard.strands=', '--waive', 'shape.nme=short');
    await refused("doesn't fail", NEW, '--bead', 'owyn-r', '--waive', 'mouth.hole=because I said so', '--override', 'I like it better');
    await refused('in words', NEW, '--bead', 'owyn-r', '--override', 'yes');
    expect((await publish(NEW, '--bead', 'owyn-r', '--override', 'I like it better', '--dry-run')).code).toBe(0);
    expect((await publish(...ok, '--waive', 'shape.nme=landmarks are off here')).code).toBe(0);
    expect(JSON.parse(read('data/art/live-head.json')).waivers).toEqual({ 'beard.strands': 'he trimmed his beard', 'shape.nme': 'landmarks are off here' });
  });

  it('never goes past a missing approval or a broken budget, override or not', async () => {
    const all = [NEW, '--override', 'I like it better'];
    await refused('approval is missing', ...all);
    h.bead.status = 'open';
    await refused("hasn't decided", ...all, '--bead', 'owyn-r');
    h.bead.status = 'closed';
    h.budget = ['9 MB is over 6 MB'];
    await refused('9 MB', ...all, '--bead', 'owyn-r');
  });

  it('puts everything back when the baseline fails or lip sync got worse', async () => {
    h.smoke = { 'lipsync.jaw r': 0.5 };
    expect((await publish(NEW, '--bead', 'owyn-r')).error?.message).toContain('lipsync.jaw r 0.9 -> 0.5');
    h.broken = true;
    expect((await publish(NEW, '--bead', 'owyn-r')).error?.message).toContain('chrome died');
    expect(read('public/models/head.glb')).toBe('old head');
    expect(JSON.parse(read('data/art/realism-baseline.json'))['public/models/head.glb'].sha256).toBe(liveSha);
    expect(JSON.parse(read('data/art/live-head.json')).head).toBe('head-owyn-a9');
  });

  it('needs a head by its own name, and docs with their line', async () => {
    expect((await publish()).error?.message).toContain('give one head');
    expect((await publish('head')).error?.message).toContain('name the head itself');
    fs.writeFileSync(at('docs/STATUS.md'), 'gone');
    await refused('lost its live-head line');
  });
});

describe('the approval', () => {
  const bead = { id: 'b', title: 'Owyn: look at head-owyn-c1', status: 'closed', labels: ['review'], close_reason: 'approved' };
  it('has to be his, about this head, and say yes', () => {
    expect(approvalProblem(bead, NEW)).toBeNull();
    expect(approvalProblem(undefined, NEW)).toContain('no such');
    expect(approvalProblem(bead, 'head-owyn-c')).toContain('not about');
    expect(approvalProblem({ ...bead, labels: [] }, NEW)).toContain('not one of');
    expect(approvalProblem({ ...bead, close_reason: 'Not approved: too smooth' }, NEW)).toContain('without');
    expect(approvalProblem({ ...bead, close_reason: undefined }, NEW)).toContain('no reason');
  });
});

it('treats a blocking check that was not measured as a failure, and small slips as noise', () => {
  const now = passing();
  delete now['mouth.hole'];
  expect(failures(entry('1', 's', now), undefined)).toEqual({ 'mouth.hole': 'blocking, and not measured' });
});
