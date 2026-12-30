// The whole run with the browser, Python and ffmpeg faked: the page's answer is half of what the person did.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as vfs from '../test/vfs.ts';
import { runScript } from '../test/run.ts';
import { PYTHON } from '../lipsync/response.ts';

vi.mock('node:fs', async (real) => (await import('../test/vfs.ts')).fsMock(await real()));
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

const on = (t: number) => (t > 1.4 && t < 2.7 ? 1 : 0);
const rows = (f: (t: number) => object) => Array.from({ length: 81 }, (_, i) => ({ t: i / 20, ...f(i / 20) }));
const face = (k: number) => rows((t) => ({ m: { cornerOutL: k * on(t), cornerOutR: k * on(t), cornerUpL: k * on(t), cornerUpR: k * on(t) }, bs: { mouthSmileLeft: on(t), mouthSmileRight: on(t) } }));
const take = (extra = {}) => ({ video: 'a.mov', neutral: [[0, 1], [3, 4]], segments: [{ id: 'smile', hold: [1.5, 2.5] }, { id: 'smile', hold: [1.5, 2.5], quick: true }], ...extra });
let dirs: string[];

beforeEach(() => {
  vfs.reset();
  dirs = [];
  vi.stubEnv('OWYN_REVIEW_DIR', '/virtual/review');
  vfs.put('/virtual/review', 'a folder');
  vfs.put('/virtual/take/phone.take.json', take());
  execFileSync.mockReset();
  execFileSync.mockImplementation((bin: string, a: string[]) => {
    if (bin === PYTHON) vfs.put(a[2]!, face(a.includes('--half') ? 2 : 4));
    else if (bin === 'npx') {
      dirs.push(a[3]!);
      vfs.put(`${a[3]}/log.json`, { read: face(1), sent: face(1) });
      vfs.put(`${a[3]}/pair.mp4`, 'mp4');
    } else vfs.put(a.at(-1)!, 'mp4');
    return '';
  });
});
const go = (...a: string[]) => runScript(() => import('./run.ts'), ['/virtual/take/phone.take.json', ...a], 'run.ts');

describe('mirror run', () => {
  it('plays the take in clay and in his skin, scores the clay and writes table, results and video to the share', async () => {
    const r = await go();
    expect(r.error).toBeUndefined();
    expect(dirs.map((d) => d.split('/').at(-1))).toEqual(['clay', 'skin']);
    expect(r.out).toContain('| smile | 1.00 | 1.00 | 1.00 (0.75) | 8.0 | 50% | 1.00 |');
    expect(r.err).toContain('not in the take: frown');
    const saved = vfs.json('/virtual/review/mirror-fidelity/phone.results.json');
    expect(saved).toMatchObject({ take: 'phone', reference: 'MediaPipe on the full-size take' });
    expect(vfs.vfs.files.has('/virtual/review/mirror-fidelity/phone.mp4')).toBe(true);
  });
  it('takes ARKit values as the reference, and fails when a row got worse', async () => {
    vfs.put('/virtual/take/phone.take.json', take({ csv: 'a.csv' }));
    const line = (t: number) => `00:00:0${Math.floor(t)}:${String(Math.round((t % 1) * 60)).padStart(2, '0')}.0,61,${on(t)},${on(t)},0`;
    vfs.put('/virtual/take/a.csv', `Timecode,BlendShapeCount,MouthSmileLeft,MouthSmileRight,JawOpen\n${Array.from({ length: 81 }, (_, i) => line(i / 20)).join('\n')}`);
    vfs.put('/virtual/before.json', { rows: [{ id: 'smile', copied: 0.9 }] });
    const r = await go('--before', '/virtual/before.json', '--out', '/virtual/out');
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(1);
    expect(r.err).toContain('worse: smile: copied 0.9 -> 0.5');
    expect(vfs.json('/virtual/out/phone.results.json').reference).toBe('ARKit');
  });
  it('scores what is already in --work without playing again', async () => {
    await go('--work', '/virtual/work');
    execFileSync.mockClear();
    const r = await go('--work', '/virtual/work');
    expect(r.error).toBeUndefined();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});
