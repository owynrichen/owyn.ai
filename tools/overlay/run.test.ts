// The overlay from end to end with the browser, Python and ffmpeg faked: "Owyn" moves his mouth corners twice as far as
// "our head", and both faces are plain projections of the same points.
import { homedir } from 'node:os';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { fake, resetBrowser } from '../test/browser.ts';
import { runScript } from '../test/run.ts';
import { readingInVfs } from '../lipsync/test/reading.ts';
import { CACHE, PYTHON } from '../lipsync/response.ts';
import { TAKES } from '../lipsync/takes.ts';
import { project, type Pt } from './measure.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
vi.mock('playwright-core', async () => (await import('../test/browser.ts')).playwright);
vi.mock('vite', async (real) => ({ ...(await real<object>()), ...(await import('../test/browser.ts')).vite }));
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

const KEEP = `${homedir()}/.cache/owyn-ai/overlay`;
const pose = { R: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], t: [0, 0.1, 0.6] };
const cam = { fy: 900, w: 1080, h: 720 };
const on = (i: number) => [i === 291 ? 0.025 : i === 61 ? -0.025 : 0.06 * Math.sin(i), 0.1 + 0.06 * Math.cos(i), 0.1];
/** the face with its corners raised by `up` metres, seen in the picture (less the crop) */
const seen = (up: number, dx = 0): Pt[] => Array.from({ length: 478 }, (_, i) => {
  const [x, y, z] = on(i) as [number, number, number];
  const p = project([x, y + (i === 291 || i === 61 ? up : 0), z], pose, cam);
  return [p[0] - dx, p[1]];
});
const shapes = (smile: number) => ({ mouthSmileLeft: smile, mouthSmileRight: smile, eyeBlinkLeft: 0, eyeBlinkRight: 0, jawOpen: 0.1 });
const smiling = (t: number) => (t > 1.2 && t < 3 ? 1 : 0);
const track = (seconds: number) => {
  const t = Array.from({ length: seconds * 30 }, (_, i) => i / 30).filter((_, i) => i !== 9); // one dropped frame
  return { w: 1080, h: 720, t, lm: t.map((x, i) => (i === 20 ? null : seen(0.01 * smiling(x)))), bs: t.map((x, i) => (i === 20 ? null : shapes(smiling(x)))) };
};

let rendered: Array<{ view: Record<string, any>; page: string }>;
let faceFound: boolean;
beforeEach(() => {
  vfs.reset();
  resetBrowser();
  readingInVfs();
  vfs.put('tools/lipsync/owyn-video.json', null);
  rendered = [];
  faceFound = true;
  vi.stubEnv('OWYN_REVIEW_DIR', '/virtual/review');
  vi.stubGlobal('window', { likeness: {
    ready: true, load: async () => ({ keys: ['mouthSmileLeft', 'lipClosed'] }), raycast: () => Array.from({ length: 478 }, (_, i) => on(i)),
    render: (view: object) => (rendered.push({ view, page: fake.visited.at(-1)! }), `data:image/png;base64,${Buffer.from('png').toString('base64')}`),
    eyeballs: () => [{ c: [0.03, 0.13, 0.1], r: 0.012 }, { c: [-0.03, 0.13, 0.1], r: 0.012 }],
  } });
  vfs.put('/virtual/review', 'a folder');
  for (const c of ['reading', 'expressions']) vfs.put(`${KEEP}/${c}/track.json`, null); // never the real one
  for (const h of ['b10', 'b9']) vfs.put(`/virtual/export/models/head-owyn-${h}.glb`, h);
  vfs.vfs.dirs.set('/virtual/review/video-overlay/media', ['expressions-head-owyn-b10.js', 'reading-head-owyn-b9.js', 'reading-head-owyn-b10.js', 'reading-head-owyn-b10.mp4']);
  execFileSync.mockReset();
  execFileSync.mockImplementation((bin: string, [, cmd, from, to]: string[]) => {
    if (bin !== PYTHON) return '';
    if (cmd === 'solve') vfs.put(to!, { fy: 900, poses: vfs.json(from!).lm.map(() => pose), info: { focalPx: 900, followMm: 0.8, placeMm: 2.4, followPx: { median: 1.7 }, placePx: { median: 5 } } });
    if (cmd === 'compose') vfs.put(vfs.json(from!).out, 'mp4');
    if (cmd === 'check') return JSON.stringify({ frames: 1, modes: { lips: { rmsPx: 5, p95Px: 6 }, curves: null } });
    if (cmd !== 'track') return '';
    if (from!.endsWith('.mp4')) vfs.put(to!, track(from!.includes('expressions') ? Math.ceil(TAKES[0]![2]) + 1 : 6));
    else {
      const frames = [...vfs.vfs.files.keys()].filter((f) => f.startsWith(`${from}/`)).length;
      const rest = from!.endsWith('-model') || from!.endsWith('rest-clay');
      const lm = Array.from({ length: frames }, (_, i) => (faceFound ? seen(rest ? 0 : 0.005 * smiling(i / 30), 220) : null));
      vfs.put(to!, { w: 640, h: 720, t: lm.map((_, i) => i / 30), lm, bs: lm.map((_, i) => shapes(rest ? 0 : 0.5 * smiling(i / 30))) });
    }
    return '';
  });
});
const overlay = (...args: string[]) => runScript(() => import('./run.ts'), args);
const OUT = '/virtual/review/video-overlay';

describe('overlay', () => {
  it('writes the player, its data and the gap report for the reading', async () => {
    const { out, error } = await overlay('--clips', 'reading', '--record');
    expect(error).toBeUndefined();
    expect(vfs.text(`${OUT}/index.html`)!.match(/media\/[\w-]+\.js/g)).toEqual(['media/reading-head-owyn-b10.js', 'media/reading-head-owyn-b9.js', 'media/expressions-head-owyn-b10.js']);
    expect(vfs.text(`${OUT}/player.js`)).toBe('/* bundled */');
    expect(vfs.text(`${OUT}/media/reading-head-owyn-b10.mp4`)).toBe('mp4');
    const data = JSON.parse(vfs.text(`${OUT}/media/reading-head-owyn-b10.js`)!.slice('OVERLAY.push('.length, -3));
    expect(data).toMatchObject({ clip: 'reading', fps: 30, n: 180, tile: [640, 720] });
    expect(data.mm[60][1]).toBeCloseTo(10, 0);
    expect(data.modes[0].mm[60][1]).toBeCloseTo(5, 0);
    expect(data.lm[21]).toBeNull();
    const gaps = vfs.json(`${OUT}/media/reading-head-owyn-b10.gaps.json`);
    expect(gaps.modes.lips.measures.cornerUp['range, % of his']).toBe(50);
    expect(gaps.modes.lips).not.toHaveProperty('mm');
    expect(out).toContain('cornerUp');
    // what is measured is clay; the skin is drawn see-through and never handed to the landmark model
    const clay = rendered.filter((r) => r.view.clayHair);
    const skin = rendered.filter((r) => !r.view.clayHair);
    expect(skin).toHaveLength(2 * 180);
    expect(skin.every((r) => r.view.transparent)).toBe(true);
    expect(clay.every((r) => r.view.clayMouth && !r.view.transparent)).toBe(true);
    expect(execFileSync.mock.calls.filter((c) => c[1][1] === 'track').map((c) => c[1][2]).some((d: string) => d.includes('skin'))).toBe(false);
    // the record in the repository has averages only
    const { runs } = vfs.json('tools/lipsync/owyn-video.json');
    expect(runs['reading/head-owyn-b10'].modes.lips.measures.cornerUp['range, % of his']).toBe(50);
    expect(JSON.stringify(runs)).not.toMatch(/"(worst|lm|poses|words)"/);
    expect(fake.closed).toBe(2);
  }, 30_000); // multiple 30 fps tracks and image/landmark measurements

  it('compares each expression he performs, on every head asked for', async () => {
    const wav = vfs.vfs.files.get(`${CACHE}/script.wav`)!;
    vfs.put(`${KEEP}/expressions.json`, vfs.json(`${CACHE}/script.json`));
    vfs.put(`${KEEP}/expressions.wav`, wav);
    const { error } = await overlay('--clips', 'expressions', '--heads', 'b10,/virtual/export/models/head-owyn-b9.glb', '--record', '--seconds', String(Math.ceil(TAKES[0]![2])), '--nudge', '9,0,1.1');
    expect(error).toBeUndefined();
    const data = JSON.parse(vfs.text(`${OUT}/media/expressions-head-owyn-b9.js`)!.slice('OVERLAY.push('.length, -3));
    expect(data.modes[0].label).toBe('our lip-sync and expressions');
    expect(data.modes[0].worst.map((w: { label: string }) => w.label)).toContain(TAKES[0]![0]);
    const { runs } = vfs.json('tools/lipsync/owyn-video.json');
    expect(Object.keys(runs)).toEqual(['expressions/head-owyn-b10', 'expressions/head-owyn-b9']);
    expect(runs['expressions/head-owyn-b9'].modes.lips.takes).toHaveProperty(TAKES[0]![0]);
    const skin = rendered.find((r) => r.view.transparent)!;
    expect(skin.view.t[0]).toBeCloseTo((9 * 0.6) / 900);
    expect(skin.view.t[2]).toBeCloseTo(0.6 / 1.1);
  }, 30_000); // the full first expression, two heads, and several modes

  it('plays a capture: his neutral moments are the rest, each expression is a take', async () => {
    vfs.put('/virtual/cap/phone.take.json', { video: 'phone.mp4', neutral: [[0, 1]], segments: [{ id: 'smile', hold: [1.4, 2.8] }] });
    vfs.put(`${KEEP}/capture/track.json`, null);
    vfs.put(`${KEEP}/capture.json`, vfs.json(`${CACHE}/script.json`));
    vfs.put(`${KEEP}/capture.wav`, vfs.vfs.files.get(`${CACHE}/script.wav`)!);
    expect((await overlay('--take', '/virtual/cap/phone.take.json', '--heads', 'b10')).error).toBeUndefined();
    const data = JSON.parse(vfs.text(`${OUT}/media/capture-head-owyn-b10.js`)!.slice('OVERLAY.push('.length, -3));
    expect(data.modes[0].label).toBe('the key for each expression');
    expect(vfs.json(`${OUT}/media/capture-head-owyn-b10.gaps.json`).modes.lips.takes.smile.his.cornerUp).toBeCloseTo(10, 0);
    expect(rendered.some((r) => r.view.morphs?.mouthSmileLeft === 1)).toBe(true);
  }, 30_000); // a complete track, drawn and measured

  it('reports again without drawing, from a clip list, and can stay in clay', async () => {
    vfs.put('/virtual/clips.json', [{ id: 'syn', title: 'Made up', video: '/virtual/syn.mp4', alignment: `${CACHE}/script.json`, wav: `${CACHE}/script.wav` }]);
    vfs.vfs.dirs.set('/virtual/o/media', []);
    const args = ['--config', '/virtual/clips.json', '--out', '/virtual/o', '--clay'];
    expect((await overlay(...args)).error).toBeUndefined();
    expect(rendered.every((r) => r.view.clayHair)).toBe(true);
    const before = rendered.length;
    const { out } = await overlay(...args, '--report-only');
    expect(rendered).toHaveLength(before);
    expect(out).toContain('syn, head-owyn-b10: resting face');
  }, 30_000); // draws a complete track and remeasures it in report-only mode

  it('measures a face-pull preset in clay only, and leaves the share alone', async () => {
    const shared = () => [...vfs.vfs.files.keys()].filter((f) => f.startsWith(OUT));
    const before = shared();
    const { error, out } = await overlay('--clips', 'reading', '--heads', 'b10', '--preset', 'video', '--numbers');
    expect(error).toBeUndefined();
    expect(shared()).toEqual(before);
    expect(rendered.every((r) => r.view.clayHair)).toBe(true);
    expect(vfs.json(`${KEEP}/reading/head-owyn-b10-video.gaps.json`)).toMatchObject({ head: 'head-owyn-b10-video', video: null });
    expect(out).not.toContain('index.html');
    expect((await overlay('--clips', 'reading', '--heads', 'b10', '--preset', 'nope')).error).toMatchObject({ message: expect.stringContaining('owyn, b9, video, mid') });
  });

  it('--sample hands the fit his mouth and a model of ours, and nothing else', async () => {
    const { error, out } = await overlay('--clips', 'reading', '--heads', 'b10', '--numbers', '--sample', '30');
    expect(error).toBeUndefined();
    expect(out).toContain('30 mouths measured');
    const m = vfs.json(`${CACHE}/overlay-head-owyn-b10.json`);
    expect(m.x).toHaveLength(30);
    expect(m.his).toHaveLength(180);
    expect(m.his[21]).toBeNull();
    // his corners go up 10 mm, in eye-corner distances
    expect(m.his[60][12] - m.his[0][12]).toBeCloseTo(10 / 34, 1);
    expect(m.rest.length).toBeGreaterThan(0);
    expect(vfs.vfs.files.has(`${KEEP}/reading/head-owyn-b10.gaps.json`)).toBe(false);
    expect(rendered.every((r) => r.view.clayHair)).toBe(true);
  });

  it('--at measures single moments, with close-ups on request, and writes nothing else', async () => {
    const shared = () => [...vfs.vfs.files.keys()].filter((f) => f.startsWith(OUT));
    const before = shared();
    const { error, out } = await overlay('--clips', 'reading', '--heads', 'b10', '--at', '2,5.9', '--stills', '/virtual/stills');
    expect(error).toBeUndefined();
    expect(out).toMatch(/reading 2 s, head-owyn-b10, lips: .*mouthSmileLeft/);
    expect(out).toContain('cornerUp');
    expect(shared()).toEqual(before);
    const files = [...vfs.vfs.files.keys()].filter((f) => f.startsWith('/virtual/stills/'));
    expect(files).toHaveLength(2 * 2 * 2 * 2 * 2); // moments, ways of driving, mouth and eyes, angles, clay and skin
    expect(files).toContain('/virtual/stills/reading-2.00-lips-mouth35-head-owyn-b10-clay.png');
    expect((await overlay('--clips', 'reading', '--heads', 'b10', '--at', '2', '--clay')).error).toBeUndefined();
    expect(out).not.toContain('index.html');
  }, 30_000);

  it('stops, and closes the browser, when the head has no face to find', async () => {
    faceFound = false;
    expect((await overlay('--clips', 'reading')).error?.message).toContain('no face found');
    expect(fake.closed).toBe(2);
  });

  it('aligns a recording utterance by utterance and puts the times back', async () => {
    vfs.put('/virtual/said.json', [[2, 3, 'one'], [5, 6, 'two']]);
    execFileSync.mockImplementation((_bin: string, args: string[]) => {
      if (args[0] === 'align') vfs.put(`${args[4]}/u000.json`, { tiers: { phones: { entries: [[0.1, 0.2, 'W']] }, words: { entries: [[0.1, 0.4, 'one']] } } });
    });
    const { out } = await overlay('align', '/virtual/a.wav', '/virtual/said.json', '/virtual/out.json');
    expect(out).toContain('1/2 utterances aligned, not: 1');
    expect(vfs.json('/virtual/out.json').tiers.words.entries).toEqual([[2.1, 2.4, 'one']]);
  });
});
