// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { LipPlot } from '../lipplot';
import { fakeContext } from './fake-webgl';

describe('lip plot', () => {
  it('draws the last three seconds of mouth weights, envelope and legend', () => {
    const host = document.createElement('div');
    const plot = new LipPlot(host);
    expect(host.firstChild).toBe(plot.canvas);
    expect([plot.canvas.width, plot.canvas.height]).toEqual([720, 240]);
    const f = fakeContext();
    const get = vi.spyOn(plot.canvas, 'getContext').mockReturnValue(null);
    plot.draw();
    get.mockReturnValue(f.ctx as never);
    plot.draw();
    expect(f.calls).toHaveLength(0); // nothing pushed yet
    plot.push(0, { jawOpen: 1 }, 0.5, 'old');
    plot.push(4, { jawOpen: 0.5 }, null, 'mid');
    plot.push(5, { viseme_XX: 1 }, 0.2, 'latency 80 ms');
    plot.draw();
    const texts = f.of('fillText').map((c) => c[1]);
    expect(texts[0]).toBe('latency 80 ms');
    expect(texts).toEqual(expect.arrayContaining(['PP', 'tongue', 'env']));
    // the row 5 s old is gone: each line has two points
    expect(f.of('moveTo').length + f.of('lineTo').length).toBeLessThanOrEqual(2 * 3);
    expect(f.of('stroke')).toHaveLength(3); // envelope, jawOpen, viseme_XX
  });
});
