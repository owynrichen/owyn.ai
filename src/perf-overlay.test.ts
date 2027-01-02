// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvatarStats } from './avatar';
import { perfText, showPerf } from './perf-overlay';

const stats = { renderer: 'webgpu', shading: 'v2 mid (auto)', pixelRatio: 1.5, cloth: '-', drawCalls: 20, triangles: 1000, tiers: ['0.4 s mid: first choice'] } as AvatarStats;

afterEach(() => vi.unstubAllGlobals());

describe('perf overlay', () => {
  it('sums up the frames', () => {
    const t = perfText([10, 10, 10, 60], stats, 'a phone', 2500);
    expect(t).toContain('fps 44');
    expect(t).toContain('worst 60  over 50 ms: 1');
    expect(t).toContain('head drawn at 2.5 s');
    expect(perfText([], stats, '', 0)).toContain('fps 0');
    expect(t).not.toContain('long frames');
  });

  it('says why the tier is what it is, the first choice and the latest, within what a report holds', () => {
    const tiers = ['0.4 s mid: first choice', ...Array.from({ length: 14 }, (_, i) => `${i + 1}.0 s ${'x'.repeat(95)}`)];
    const t = perfText([17], { ...stats, tiers }, '', 2000, [[38_200, 505.4]]);
    expect(t).toContain('long frames: 505 ms at 38.2 s');
    expect(t).toContain('0.4 s mid: first choice\n...\n');
    expect(t).toContain('14.0 s x');
    expect(t).not.toContain('\n1.0 s x');
    expect(t.length).toBeLessThan(1100);
    expect(perfText([17], { ...stats, tiers: [] }, '', 0)).toMatch(/tier:$/);
  });

  it('counts a frozen second, but not a hidden page', () => {
    let next: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const shown = showPerf({ stats: () => stats, device: () => '' });
    const t0 = performance.now(), text = () => document.querySelector('.perf pre')!.textContent!;
    next(t0 + 600);
    next(t0 + 2600);
    expect(text()).toMatch(/long frames: 2000 ms at/);
    document.dispatchEvent(new Event('visibilitychange'));
    next(t0 + 9600);
    for (let i = 1; i < 9; i++) next(t0 + 9600 + i * 600);
    expect(text()).not.toContain('7000 ms');
    expect(text().match(/600 ms at/g)).toHaveLength(6); // the last few
    shown.remove();
  });

  it('writes the numbers, copies them and goes away', async () => {
    let next: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const shown = showPerf({ stats: () => stats, device: () => 'a phone' });
    const t0 = performance.now();
    next(t0 + 16);
    next(t0 + 700);
    next(t0 + 20_000);
    expect(document.querySelector('.perf pre')!.textContent).toContain('webgpu');
    const button = document.querySelector<HTMLButtonElement>('.perf button')!;
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe('Copied'));
    writeText.mockRejectedValueOnce(new Error('no'));
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe('Select the text'));
    const send = document.querySelectorAll<HTMLButtonElement>('.perf button')[1]!;
    expect(send.hidden).toBe(true);
    shown.remove();
    const open = vi.fn();
    let offered = false;
    const again = showPerf({ stats: () => stats, device: () => 'a phone', report: { ready: () => offered, open } });
    const button2 = () => document.querySelectorAll<HTMLButtonElement>('.perf button')[1]!;
    next(performance.now() + 600);
    expect(button2().hidden).toBe(true);
    offered = true;
    next(performance.now() + 1200);
    expect(button2().hidden).toBe(false);
    button2().click();
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^Performance readout \(\?perf=1\):\nfps [\s\S]*v2 mid \(auto\)/));
    expect(open.mock.calls[0]![0]).not.toContain('a phone');
    again.remove();
    expect(document.querySelector('.perf')).toBeNull();
  });
});
