import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from '../test/script';

const h = vi.hoisted(() => ({ calls: [] as string[][], share: '' }));
vi.mock('node:child_process', () => ({
  execFileSync: (cmd: string, args: string[]) => {
    h.calls.push([cmd, ...args]);
    return JSON.stringify({ dev: { review: h.share } });
  },
}));

let dir: string;
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const uuid = '5707B484-4998-4F11-A2D2-55AF16B09262';
const likeness = (id: string, name: string, over: object = {}, files = ['model_0.png', 'model_30.png', `${uuid}_render.png`]) => {
  put(`likeness-tests/${id}/results.json`, JSON.stringify({ date: id, glb: `head-owyn-${name}.glb`, glbSha256: name.repeat(8), shading: 'v2', renderer: 'x (GPU)', aggregate: { 'real.sat.cheek.log2': name === 'b4' ? 0.05 : 0.8 }, ...over }));
  for (const f of files) put(`likeness-tests/${id}/work/${f}`, `${id}/${f}`);
};
beforeEach(() => {
  dir = h.share = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-rating-'));
  h.calls.length = 0;
  vi.stubEnv('OWYN_REVIEW_DIR', dir);
  vi.stubEnv('OWYN_RATINGS_FILE', path.join(dir, 'history.jsonl'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
afterAll(() => vi.restoreAllMocks());

const sheet = (...args: string[]) => runScript(() => import('./sheet'), args);
const imp = (...args: string[]) => runScript(() => import('./import'), args);

describe('review folder', () => {
  it('asks art-share for the folder, and refuses one that is not mounted', async () => {
    const { reviewDir, metricsOf, root } = await import('./share');
    expect(reviewDir()).toBe(dir);
    vi.stubEnv('OWYN_REVIEW_DIR', undefined);
    expect(reviewDir()).toBe(dir);
    expect(h.calls[0]).toEqual(['node', 'tools/art-share.mjs', 'paths']);
    expect(fs.existsSync(path.join(root, 'package.json'))).toBe(true);
    vi.stubEnv('OWYN_REVIEW_DIR', path.join(dir, 'gone'));
    expect(() => reviewDir()).toThrow(/mount the share/);
    expect(metricsOf(dir, 'nope')).toBeUndefined();
    likeness('r1', 'b4');
    expect(metricsOf(dir, 'r1')).toEqual({ values: { 'real.sat.cheek.log2': 0.05 }, spread: {} });
    put('likeness-tests/r1/realism.json', JSON.stringify({ spread: { a: 1 } }));
    expect(metricsOf(dir, 'r1')!.spread).toEqual({ a: 1 });
    put('likeness-tests/r1/realism.json', '{}');
    expect(metricsOf(dir, 'r1')!.spread).toEqual({});
  });
});

describe('rating:sheet', () => {
  beforeEach(() => {
    likeness('202601010000-b4', 'b4');
    likeness('202601020000-b4-real', 'b4', {}, ['model_0.png', 'model_30.png', 'real-front_rgb.png', `${uuid}_render.png`]);
    likeness('202601010000-a11', 'a11');
  });

  it('writes a blind sheet, copies renders under random names and asks for review', async () => {
    const r = await sheet('--runs', 'b4,a11', '--pairs', '4', '--topics', 'skin');
    expect(r.code).toBe(0);
    const [session] = fs.readdirSync(path.join(dir, 'ratings')).filter((f) => f !== 'review.json');
    const out = path.join(dir, 'ratings', session!);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'session.json'), 'utf8'));
    expect(manifest.runs.map((x: any) => x.id)).toEqual(['202601020000-b4-real', '202601010000-a11']); // realism run preferred
    expect(manifest.pairs).toHaveLength(4);
    const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    expect(html).not.toContain('head-owyn');
    expect(fs.readdirSync(path.join(out, 'img')).every((f) => /^[0-9a-f]{12}\.png$/.test(f))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'ratings/review.json'), 'utf8'))).toMatchObject({ bead: 'owyn-9ah.67', files: [`${session}/index.html`] });
    expect(h.calls).toEqual([['bd', 'label', 'add', 'owyn-9ah.67', 'review'], ['npm', 'run', '-s', 'review:index']]);
  });

  it('takes run ids, --no-index and --dry-run, and says when there are too few combinations', async () => {
    const dry = await sheet('--runs', '202601010000-b4,202601010000-a11', '--dry-run', '--views', 'front', '--pairs', '40');
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('(fewer than 40');
    expect(fs.existsSync(path.join(dir, 'ratings'))).toBe(false);
    await sheet('--runs', 'b4,a11', '--no-index', '--pairs', '2');
    expect(h.calls).toEqual([]);
  });

  it.each([
    [[], 'at least two'],
    [['--runs', 'b4,a11', '--pairs', '0'], '--pairs'],
    [['--runs', 'b4,a11', '--topics', 'nope'], '--topics takes'],
    [['--runs', 'b4,zz'], 'no usable run of head-owyn-zz'],
    [['--runs', '202601010000-b4,202601020000-b4-real'], 'same GLB'],
    [['--runs', 'b4,a11', '--views', 'open'], 'no view in all runs'],
  ])('rejects %j', async (args, message) => {
    const r = await sheet(...(args as string[]));
    expect(r.code).toBe(1);
    expect(r.err).toContain(message);
  });

  it('refuses to compare runs rendered differently unless told to', async () => {
    likeness('202601030000-c1', 'c1', { shading: undefined, renderer: 'x (SwiftShader)' });
    const r = await sheet('--runs', 'b4,202601030000-c1');
    expect(r.err).toContain('not comparable');
    expect((await sheet('--runs', 'b4,202601030000-c1', '--allow-mixed', '--dry-run')).out).toContain('v1 SwiftShader');
  });
});

describe('rating:import', () => {
  const session = {
    session: 's1', date: '2026-01-01', topics: ['skin'],
    runs: [{ id: 'ra', head: 'ha', glbSha256: 'a'.repeat(64), shading: 'v2', renderer: 'GPU' }, { id: 'rb', head: 'hb', glbSha256: 'b'.repeat(64), shading: 'v2', renderer: 'GPU' }],
    pairs: [{ a: 0, b: 1, view: 'front', flip: false }, { a: 0, b: 1, view: 'front', flip: true, of: 0 }],
  };

  it('stores the newest answers once per session and reports scores, consistency and metric agreement', async () => {
    likeness('ra', 'b4');
    likeness('rb', 'a11');
    put('ratings/s1/session.json', JSON.stringify(session));
    put('ratings/s1/rating-old.json', JSON.stringify({ session: 's1', answers: { 0: { skin: 2 }, 1: { skin: 1 } } }));
    put('ratings/s1/rating-new.json', JSON.stringify({ session: 's1', answers: { 0: { skin: -2 } } }));
    fs.utimesSync(path.join(dir, 'ratings/s1/rating-old.json'), 1000, 1000);
    put('ratings/s2/rating-x.json', JSON.stringify({ session: 'unknown', answers: {} }));
    put('ratings/s2/rating-y.json', JSON.stringify({ session: '../evil', answers: {} }));
    const r = await imp(...['ratings/s1/rating-new.json', 'ratings/s1/rating-old.json', 'ratings/s2/rating-x.json', 'ratings/s2/rating-y.json'].map((f) => path.join(dir, f)));
    expect(r.code).toBe(0);
    expect(r.out).toContain('✓ s1: 2 answers');
    expect(r.out).toContain('✗ unknown');
    expect(r.out).toContain('head'.slice(0, 1));
    expect(r.out).toContain('Same choice on repeated pairs: 1/1 (100 %)');
    expect(r.out).toContain('skin.saturation');
    const lines = fs.readFileSync(path.join(dir, 'history.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).answers.map((a: any) => a.v)).toEqual([-2, -1]);
    // importing again replaces the session rather than adding it
    await imp(path.join(dir, 'ratings/s1/rating-new.json'));
    expect(fs.readFileSync(path.join(dir, 'history.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('looks in Downloads and the session folders by default, and says when there is nothing', async () => {
    vi.stubEnv('HOME', dir);
    const none = await imp();
    expect(none.code).toBe(0);
    expect(none.out).toContain('No ratings yet');
    put('Downloads/rating-s1.json', JSON.stringify({ session: 's1' }));
    put('ratings/s1/session.json', JSON.stringify(session));
    expect((await imp()).out).toContain('✓ s1: 0 answers');
  });
});
