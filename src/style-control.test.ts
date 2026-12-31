// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { StyleControl, StyleGuard, type StyleHost, type StyleMask } from './style-control';
import type { StyleFrame, StylePass } from './styles';
import { createStyle } from './styles';
import { fakeRenderer } from './test/fake-webgl';
import { STYLE_IDS } from '../shared/styles';

const MASK: StyleMask = { weight: 1, face: [0.5, 0.5, 0.2, 0.3], eyeL: [0.4, 0.6, 0.05, 0.03], eyeR: [0.6, 0.6, 0.05, 0.03], mouth: [0.5, 0.4, 0.1, 0.05] };

function setup(o: { reduced?: boolean; fail?: boolean } = {}) {
  let drawn = (_dt: number) => {};
  let held = () => false;
  let fps = 60;
  const frames: StyleFrame[] = [];
  const disposed: string[] = [];
  const host: StyleHost = {
    renderer: fakeRenderer(),
    tier: () => 'mid',
    fps: () => fps,
    reducedMotion: () => !!o.reduced,
    mask: () => MASK,
    onDrawn: (fn) => (drawn = fn),
    holdTier: (fn) => (held = fn),
  };
  const gaveUp = vi.fn();
  const load = async () => ({
    createStyle: async (id: string): Promise<StylePass> => {
      if (o.fail) throw new Error('no shader');
      return { render: (f) => void frames.push({ ...f }), dispose: () => void disposed.push(id) };
    },
  });
  const control = new StyleControl(host, gaveUp, load as never);
  const run = async (seconds: number, dt = 1 / 60) => {
    for (let t = 0; t < seconds - 1e-9; t += dt) {
      drawn(dt);
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  return { control, run, frames, disposed, gaveUp, held: () => held(), setFps: (v: number) => (fps = v) };
}

const on = { strength: 1, guard: true };

describe('style control', () => {
  it('draws nothing without a style', async () => {
    const s = setup();
    await s.run(1);
    expect(s.frames).toHaveLength(0);
    expect(s.held()).toBe(false);
    s.control.draw();
  });

  it('fades a style in over 0.4 s and out over 0.3 s, then costs nothing', async () => {
    const s = setup();
    s.control.show('oil', on);
    await s.run(0.2);
    expect(s.control.state().k).toBeGreaterThan(0.2);
    expect(s.control.state().k).toBeLessThan(0.8);
    await s.run(0.4);
    expect(s.control.state()).toMatchObject({ shown: 'oil', k: 1, level: 'full' });
    expect(s.frames.at(-1)!.mix).toBe(1);
    s.control.show(null, on);
    await s.run(0.35);
    expect(s.disposed).toEqual(['oil']);
    const n = s.frames.length;
    await s.run(0.5);
    expect(s.frames).toHaveLength(n);
  });

  it('goes through the plain picture from one style to another', async () => {
    const s = setup();
    s.control.show('oil', on);
    await s.run(1);
    s.control.show('silent', { strength: 0.5, guard: true });
    await s.run(0.15);
    expect(s.control.state().shown).toBe('oil');
    await s.run(1);
    expect(s.control.state().shown).toBe('silent');
    expect(s.disposed).toEqual(['oil']);
    expect(s.frames.at(-1)!.mix).toBe(0.5);
  });

  it('fades faster with reduced motion and tells the style to hold still', async () => {
    const s = setup({ reduced: true });
    s.control.show('oil', on);
    await s.run(0.15);
    expect(s.control.state().k).toBe(1);
    expect(s.frames.at(-1)!.still).toBe(true);
  });

  it('keeps the plain picture when a style cannot be made', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const s = setup({ fail: true });
    s.control.show('oil', on);
    await s.run(0.5);
    expect(s.control.state().shown).toBeNull();
    expect(s.frames).toHaveLength(0);
  });

  it('drops a pass that arrives after the style is no longer wanted', async () => {
    const s = setup();
    s.control.show('oil', on);
    await s.run(1 / 60, 1 / 60);
    s.control.show(null, on);
    await s.run(0.1);
    expect(s.frames).toHaveLength(0);
  });

  it('steps down where frames are slow, gives up with a note, and retries when asked', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const s = setup();
    s.control.show('oil', on);
    await s.run(0.5);
    expect(s.held()).toBe(true);
    // each step helps, but not enough
    for (const [level, fps] of [['lite', 20], ['grade', 25], ['off', 40]] as const) {
      await s.run(151 / fps, 1 / fps);
      expect(s.control.state().level).toBe(level);
    }
    await s.run(1);
    expect(s.gaveUp).toHaveBeenCalledOnce();
    expect(s.control.state().shown).toBeNull();
    s.control.retry();
    await s.run(1);
    expect(s.control.state()).toMatchObject({ shown: 'oil', level: 'full' });
  });

  it('leaves the guard off when asked to', async () => {
    const s = setup();
    s.control.show('oil', { strength: 1, guard: false });
    await s.run(20, 0.1);
    expect(s.control.state().level).toBe('full');
    expect(s.held()).toBe(false);
    s.control.retry();
  });
});

describe('style frame guard', () => {
  const feed = (g: StyleGuard, fps: number, frames = 150) => {
    let changed = false;
    for (let i = 0; i < frames; i++) changed = g.frame(1 / fps) || changed;
    return changed;
  };

  it('keeps a style that runs well, and lets the tier go on', () => {
    const g = new StyleGuard();
    g.start(60);
    expect(feed(g, 55)).toBe(false);
    expect(g.settled).toBe(true);
    expect(g.level).toBe(0);
  });

  it('restores the style where the frame rate is only capped', () => {
    const g = new StyleGuard();
    g.start(60);
    feed(g, 30);
    feed(g, 30);
    expect(g.level).toBe(2);
    feed(g, 30);
    expect(g.level).toBe(0);
    feed(g, 30);
    expect(g.settled).toBe(true);
    expect(g.level).toBe(0);
  });

  it('counts no frames once off', () => {
    const g = new StyleGuard();
    g.start(60);
    for (const fps of [10, 15, 20]) feed(g, fps);
    expect(g.level).toBe(3);
    expect(feed(g, 5)).toBe(false);
  });
});

describe('style passes', () => {
  it('copies the canvas and draws over it', async () => {
    for (const id of STYLE_IDS) {
      const renderer = fakeRenderer();
      renderer.setSize(400, 800);
      const pass = await createStyle(id, renderer, 'mid');
      for (const level of ['full', 'lite', 'grade'] as const)
        for (const tier of ['high', 'low'] as const) pass.render({ mix: 1, level, tier, mask: MASK, brush: 0.5, time: 1, still: level === 'lite' });
      expect(renderer.copies).toBe(6);
      expect(renderer.renders.at(-1)!.target).toBeNull();
      renderer.setSize(200, 100);
      pass.render({ mix: 0.5, level: 'full', tier: 'mid', mask: MASK, time: 2, still: false });
      pass.dispose();
    }
  });

  it('knows no other style', async () => {
    await expect(createStyle('nope', fakeRenderer(), 'mid')).rejects.toThrow(/no such style/);
  });
});
