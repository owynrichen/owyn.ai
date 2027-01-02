// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvatarStats, Picture } from './avatar';
import { pacingText, perfText, showPerf, type Shown } from './perf-overlay';
import { REPORT_LIMITS } from '../shared/reports';

const pace = { refresh: 1000 / 60, every: 1, clock: 1, work: 12, held: 0, free: null };
const stats = { renderer: 'webgpu', shading: 'v2 mid (auto)', pixelRatio: 1.5, cloth: '-', drawCalls: 20, triangles: 1000, tiers: ['0.4 s mid: first choice'], pace } as AvatarStats;
const frames = (gaps: number[], spans = {}): Shown[] => gaps.map((gap, i) => ({ at: i, gap, ms: 4, spans }));

afterEach(() => vi.unstubAllGlobals());

/** the readout, and a function that draws a picture `at` ms from now */
function start(more = {}) {
  let hear: ((p: Picture) => void) | null = null;
  const t0 = performance.now();
  const shown = showPerf({ stats: () => stats, device: () => 'a phone', onPicture: (fn) => void (hear = fn), ...more });
  return { shown, listening: () => !!hear, text: () => document.querySelector('.perf pre')!.textContent!, next: (at: number, p: Partial<Picture> = {}) => hear!({ at: t0 + at, gap: 0, drawn: true, late: 0, ms: 3, spans: { draw: 2 }, ...p }) };
}

describe('perf overlay', () => {
  it('sums up the frames', () => {
    const t = perfText(frames([10, 10, 10, 60]), stats, 'a phone', 2500);
    expect(t).toContain('fps 44');
    expect(t).toContain('worst 60  over 50 ms: 1');
    expect(t).toContain('head drawn at 2.5 s');
    expect(perfText([], stats, '', 0)).toContain('fps 0');
    expect(t).not.toContain('long frames');
  });

  it('says how even they were and what took the time', () => {
    const shown = frames([17, 33, 17, 33, 50, 80]);
    shown[2]!.spans = { hair: 9, draw: 2 };
    shown[3]!.spans = { draw: 4 };
    const t = pacingText(shown, { ...pace, every: 2, free: 23.6 }).join('\n');
    expect(t).toContain('display 60 Hz, 1 in 2 (alone 23.6 ms)  gpu done 12 ms');
    expect(t).toContain('1/2/3/4+ refreshes: 33% 33% 17% 17%  uneven 83%');
    expect(t).toContain('hair 1.5/9, draw 1.0/4');
  });

  it('says why the tier is what it is, the first choice and the latest, within what a report holds', () => {
    const tiers = ['0.4 s mid: first choice', ...Array.from({ length: 14 }, (_, i) => `${i + 1}.0 s ${'x'.repeat(95)}`)];
    const parts = Object.fromEntries(['page', 'pose', 'cloth', 'room', 'draw', 'hair', 'style'].map((k) => [k, 12.3]));
    const t = perfText(frames([17, 17], parts), { ...stats, tiers }, '', 2000, Array.from({ length: 6 }, () => ({ at: 38_200, gap: 505.4, why: 'between frames 480' })));
    expect(t).toContain('505 ms at 38.2 s (between frames 480)');
    expect(t).toContain('0.4 s mid: first choice\n...\n');
    expect(t).toContain('14.0 s x');
    expect(t).not.toContain('\n1.0 s x');
    expect(t.length).toBeLessThan(REPORT_LIMITS.description - 100);
    expect(perfText(frames([17]), { ...stats, tiers: [] }, '', 0)).toMatch(/tier:$/);
  });

  it('counts a frozen second and says what held it, but not a hidden page', () => {
    const { shown, next, text } = start();
    next(600);
    next(1000, { drawn: false, spans: { hair: 900 } });
    next(2600);
    expect(text()).toMatch(/long frames: 2000 ms at [\d.]+ s \(between frames 1081\)/);
    next(2700, { drawn: false, spans: { hair: 700 } });
    next(3500);
    expect(text()).toContain('(hair 700)');
    document.dispatchEvent(new Event('visibilitychange'));
    next(10_600);
    for (let i = 1; i < 9; i++) next(10_600 + i * 600);
    expect(text()).not.toContain('7100 ms');
    expect(text().match(/600 ms at/g)).toHaveLength(6); // the last few
    shown.remove();
  });

  it('writes the numbers, copies them and goes away', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const one = start();
    one.next(16);
    one.next(700);
    one.next(20_000);
    expect(one.text()).toContain('webgpu');
    const button = document.querySelector<HTMLButtonElement>('.perf button')!;
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe('Copied'));
    writeText.mockRejectedValueOnce(new Error('no'));
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe('Select the text'));
    const send = document.querySelectorAll<HTMLButtonElement>('.perf button')[1]!;
    expect(send.hidden).toBe(true);
    one.shown.remove();
    expect(one.listening()).toBe(false);
    const open = vi.fn();
    let offered = false;
    const two = start({ report: { ready: () => offered, open } });
    const button2 = () => document.querySelectorAll<HTMLButtonElement>('.perf button')[1]!;
    two.next(600);
    expect(button2().hidden).toBe(true);
    offered = true;
    two.next(1200);
    expect(button2().hidden).toBe(false);
    button2().click();
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^Performance readout \(\?perf=1\):\nfps [\s\S]*v2 mid \(auto\)/));
    expect(open.mock.calls[0]![0]).not.toContain('a phone');
    two.shown.remove();
    expect(document.querySelector('.perf')).toBeNull();
  });
});
