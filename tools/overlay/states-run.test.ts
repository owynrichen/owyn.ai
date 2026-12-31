// The States page from end to end with the browser and Python faked: "he" smiles twice as far as our head's key at full strength can.
import { homedir } from 'node:os';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { runScript } from '../test/run.ts';
import { project, type Pt } from './measure.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);
vi.mock('vite', async (real) => ({ ...(await real<object>()), ...(await import('../test/browser.ts')).vite }));
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

const KEEP = `${homedir()}/.cache/owyn-ai/overlay`;
const pose = { R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], t: [0, 0.1, 0.6] };
const cam = { fy: 900, w: 1080, h: 720 };
const on = (i: number): [number, number, number] => [i === 291 ? 0.025 : i === 61 ? -0.025 : 0.06 * Math.sin(i), 0.1 + 0.06 * Math.cos(i), 0.1];
const seen = (up: number): Pt[] => Array.from({ length: 478 }, (_, i) => {
  const [x, y, z] = on(i);
  return project([x + (i === 291 ? up : i === 61 ? -up : 0), y + (i === 291 || i === 61 ? up : 0), z], pose, cam);
});
const shapes = { eyeBlinkLeft: 0, eyeBlinkRight: 0, jawOpen: 0.1 };
const S = '/virtual/share', OUT = `${S}/review/head-owyn-b17-states`;

let views: Array<Record<string, any>>;
let last: Array<Record<string, any>>;
beforeEach(() => {
  vfs.reset();
  resetBrowser();
  views = [];
  last = [];
  vi.stubEnv('OWYN_REVIEW_DIR', `${S}/review`);
  vi.stubGlobal('window', { likeness: {
    ready: true, load: async () => ({ keys: ['mouthSmileLeft', 'mouthSmileRight', 'jawOpen'] }), raycast: () => [],
    render: (view: object) => (views.push(view), last.push(view), `data:image/png;base64,${Buffer.from('png').toString('base64')}`),
    eyeballs: () => [{ c: [0.03, 0.13, 0.1], r: 0.012 }, { c: [-0.03, 0.13, 0.1], r: 0.012 }],
  } });
  vfs.put(`${S}/review`, 'a folder');
  vfs.vfs.dirs.set(`${OUT}/states`, []);
  for (const h of ['b16', 'b17']) vfs.put(`${S}/export/models/head-owyn-${h}.glb`, h);
  vfs.put(`${S}/cap/phone.take.json`, { video: 'phone.mov', neutral: [[0, 1]], segments: [{ id: 'smile', hold: [2, 3] }, { id: 'jaw-left', hold: [3.2, 3.6], note: 'unsure' }] });
  for (const c of ['capture', 'expressions', 'reading']) {
    const t = Array.from({ length: 120 }, (_, i) => i / 30);
    const smiling = (x: number) => (c !== 'reading' && x >= 2 && x <= 3 ? 0.01 : 0);
    vfs.put(`${KEEP}/${c}/track.json`, { w: 1080, h: 720, t, lm: t.map((x) => seen(smiling(x))), bs: t.map((x) => ({ ...shapes, mouthSmileLeft: smiling(x) * 90 })) });
    vfs.put(`${KEEP}/${c}.json`, c === 'expressions' ? { tiers: { words: { entries: [[1.9, 3.1, 'smile']] } } } : null);
    for (const h of ['b16', 'b17']) {
      vfs.put(`${KEEP}/${c}/head-owyn-${h}-solve.json`, { fy: 900, poses: t.map(() => pose) });
      vfs.put(`${KEEP}/${c}/head-owyn-${h}-model3d.json`, Array.from({ length: 478 }, (_, i) => on(i)));
    }
  }
  execFileSync.mockReset();
  execFileSync.mockImplementation((_bin: string, [, cmd, from, to]: string[]) => {
    if (cmd === 'photos') vfs.put(to!, [{ file: 'a.jpg', w: 1080, h: 720, focal: 900, lm: seen(0), bs: shapes }, { file: 'b.jpg', w: 1080, h: 720, focal: 900, lm: seen(0.004), bs: shapes }, { file: 'c.jpg', w: 1, h: 1, focal: 1, lm: null, bs: null }]);
    if (cmd === 'solve') vfs.put(to!, { fy: 900, poses: [pose] });
    if (cmd === 'pack') for (const f of [...vfs.vfs.files.keys()]) if (f.startsWith(`${from}/`)) vfs.put(f.replace('.png', '.webp'), 'webp');
    if (cmd === 'grab') for (const i of vfs.json(from!)) vfs.put(i.out, 'jpg');
    if (cmd === 'track') {
      // our landmarks in the picture that was drawn, moved 5 mm by the smile key at 1
      vfs.put(to!, { w: 1, h: 1, t: [], bs: [], lm: last.map((v) => seen(0.005 * (v.morphs.mouthSmileLeft ?? 0)).map(([x, y]) => [(x * v.fy) / 900 - v.offX, (y * v.fy) / 900 - v.offY])) });
    }
    last = [];
    return '';
  });
});
const run = (...a: string[]) => runScript(() => import('./states-run.ts'), ['--take', `${S}/cap/phone.take.json`, ...a]);
const data = () => JSON.parse(vfs.text(`${OUT}/states/states.js`)!.slice('STATES = '.length, -2));

describe('overlay states', () => {
  it('finds each face, matches our strength to his and writes pictures and page', async () => {
    const { error, out } = await run();
    expect(error).toBeUndefined();
    const d = data();
    const of = (id: string) => d.states.find((s: { id: string }) => s.id === id).shots;
    const smile = of('smile');
    expect(smile.map((s: { title: string }) => s.title)).toEqual(['Phone capture, held on purpose', 'Expressions video']);
    expect(smile[0].t).toBeGreaterThanOrEqual(2);
    expect(smile[1].word).toBe('smile');
    expect(smile[0].heads.map((h: { strength: number }) => h.strength)).toEqual([1, 1]);
    const up = smile[0].mm.find((r: unknown[]) => r[0] === 'cornerUp');
    expect(up[1]).toBeCloseTo(10, 0);
    expect(up[3]).toBeCloseTo(5, 0);
    expect(of('jaw-left')[0]).toMatchObject({ title: expect.stringContaining('label uncertain'), heads: [{ strength: null }, { strength: null }] });
    expect(of('eyes')).toHaveLength(5);
    expect(of('shut-smile').some((s: { title: string }) => s.title.startsWith('Photo'))).toBe(true);
    expect(of('wink-left')).toEqual([]);
    expect(vfs.text(`${OUT}/states/${smile[0].his}`)).toBe('jpg');
    expect(vfs.vfs.files.has(`${OUT}/states/${smile[0].heads[1].skin}`)).toBe(true);
    expect(vfs.text(`${OUT}/index.html`)).toContain('states/states.js');
    expect(out).toContain('head-owyn-b17 at 1');
    // skin is only ever drawn see-through for the page; what is measured is clay
    expect(views.filter((v) => !v.clayHair).every((v) => v.transparent)).toBe(true);
    expect(fake.closed).toBe(4);
  }, 30_000);

  it('does one state again, in clay, with another head\'s camera and the clips beside it', async () => {
    expect((await run('--clay')).error).toBeUndefined();
    vfs.vfs.dirs.set(`${S}/review/player/media`, ['reading-head-owyn-b17.js']);
    vfs.put(`${KEEP}/capture/head-owyn-b18-solve.json`, null);
    vfs.put(`${S}/export/models/head-owyn-b18.glb`, 'b18');
    vfs.put(`${OUT}/states/old.webp`, 'left over');
    vfs.vfs.dirs.set(`${OUT}/states`, ['old.webp', 'states.js']);
    const { error } = await run('--clay', '--heads', 'b17,b18', '--like', 'b17', '--only', 'smile', '--out', OUT, '--clips', `${S}/review/player`);
    expect(error).toBeUndefined();
    const d = data();
    expect(d.states.find((s: { id: string }) => s.id === 'smile').shots[0].heads[1]).toEqual({ head: 'head-owyn-b18', clay: expect.stringContaining('b18-clay.webp'), strength: 1, jaw: 0 });
    expect(d.states.find((s: { id: string }) => s.id === 'eyes').shots).toHaveLength(5);
    expect(vfs.vfs.files.has(`${OUT}/states/old.webp`)).toBe(false);
    expect(vfs.text(`${OUT}/index.html`)).toContain('../player/media/reading-head-owyn-b17.js');
    expect(vfs.text(`${OUT}/index.html`)).toContain('c.video = "../player/" + c.video');
  }, 30_000);

  it('--measure keeps both faces at rest for eyes.py, and draws no pictures', async () => {
    await run('--heads', 'b16,b17', '--measure');
    const pairs = vfs.json(`${KEEP}/eyes.json`) as Array<Record<string, any>>;
    expect(pairs.map((p) => p.source)).toEqual(expect.arrayContaining(['capture', 'expressions', 'reading']));
    for (const p of pairs) {
      expect(Object.keys(p.ours)).toEqual(['head-owyn-b16', 'head-owyn-b17']);
      expect(p.eyes['head-owyn-b17']).toHaveLength(2);
      expect(p.his).toHaveLength(478);
    }
    expect(vfs.text(`${OUT}/states/states.js`)).toBeUndefined();
  });

  it('stops when our face is not found at rest', async () => {
    const real = execFileSync.getMockImplementation()!;
    execFileSync.mockImplementation((bin: string, a: string[]) => {
      const r = real(bin, a);
      if (a[1] === 'track') vfs.put(a[3]!, { w: 1, h: 1, t: [], bs: [], lm: Array(40).fill(null) });
      return r;
    });
    expect(String((await run('--clay')).error)).toContain('no face found at rest');
  });
});
