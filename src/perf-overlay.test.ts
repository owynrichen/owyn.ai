// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvatarStats } from './avatar';
import { perfText, showPerf } from './perf-overlay';

const stats = { renderer: 'webgpu', shading: 'v2 mid (auto)', pixelRatio: 1.5, cloth: '-', drawCalls: 20, triangles: 1000 } as AvatarStats;

afterEach(() => vi.unstubAllGlobals());

describe('perf overlay', () => {
  it('sums up the frames', () => {
    const t = perfText([10, 10, 10, 60], stats, 'a phone', 2500);
    expect(t).toContain('fps 44');
    expect(t).toContain('worst 60  over 50 ms: 1');
    expect(t).toContain('head drawn at 2.5 s');
    expect(perfText([], stats, '', 0)).toContain('fps 0');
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
    shown.remove();
    expect(document.querySelector('.perf')).toBeNull();
  });
});
