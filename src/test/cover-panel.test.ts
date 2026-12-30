// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoverPanel, EVERY_MS, EVERY_SLOW_MS } from '../camera/cover-panel';
import { CoverError, type CoveredPicture, type FaceCover } from '../vision';

let n = 0;
let hidden = false;
const pictures: Array<ReturnType<typeof picture>> = [];
/** every panel listens on the document: each is closed after its test */
const panels: CoverPanel[] = [];
function picture() {
  const p = {
    url: `blob:${++n}`,
    width: 512,
    height: 288,
    ms: 40,
    gone: false,
    areas: [
      { x: 0.1, y: 0.2, w: 0.3, h: 0.4, by: 'face' },
      { x: 0.5, y: 0.2, w: 0.2, h: 0.2, by: 'person' },
    ],
    cover: vi.fn(async (x: number, y: number) => {
      p.areas = [...p.areas, { x, y, w: 0.1, h: 0.1, by: 'tap' }];
      p.url = `blob:${++n}`;
    }),
    discard: vi.fn(() => void (p.gone = true)),
  };
  return p;
}
const fake = () => {
  const c = {
    state: 'idle',
    workers: 3,
    error: '',
    load: vi.fn(async () => void (c.state = 'ready')),
    take: vi.fn(async () => {
      const p = picture();
      pictures.push(p);
      return p as unknown as CoveredPicture;
    }),
  };
  return c;
};

const frame = { video: {} as ImageBitmapSource, recent: [] };
function open(cover = fake(), source: () => typeof frame | null = () => frame, slow = false) {
  const panel = new CoverPanel(cover as unknown as FaceCover, source, slow);
  panels.push(panel);
  document.body.append(panel.el);
  const $ = <T extends HTMLElement = HTMLElement>(q: string) => panel.el.querySelector<T>(q)!;
  const check = (q: string, v: boolean) => {
    const i = $<HTMLInputElement>(q);
    i.checked = v;
    i.dispatchEvent(new Event('change'));
  };
  return { panel, cover, $, check, text: () => $('pre').textContent! };
}
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
const visibility = (v: boolean) => {
  hidden = v;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  pictures.length = 0;
  hidden = false;
  document.body.innerHTML = '';
  Object.defineProperty(document, 'hidden', { get: () => hidden, configurable: true });
});
afterEach(() => {
  for (const p of panels.splice(0)) p.active = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('covered picture panel', () => {
  it('does nothing until shown, then takes a picture and shows it with its areas', async () => {
    const { panel, cover, $, check, text } = open();
    await tick(10_000);
    expect(cover.load).not.toHaveBeenCalled();
    panel.active = true;
    await tick();
    expect(cover.take).toHaveBeenCalledWith(frame.video, frame.recent);
    expect($('img').getAttribute('src')).toBe(pictures[0]!.url);
    expect([...$('.areas').children].map((c) => (c as HTMLElement).dataset.by)).toEqual(['face', 'person']);
    expect(text()).toMatch(/detectors ready, workers 3\n512x288 {2}find\+cover 40 ms {2}total \d+ ms\nface found 1\ntracked face 0\nwhole head \(person outline\) 1/);
    check('[data-cover-boxes]', false);
    expect($('.areas').hidden).toBe(true);
  });

  it.each([
    [false, EVERY_MS],
    [true, EVERY_SLOW_MS],
  ])('refreshes slowly (slow device %s)', async (slow, every) => {
    const { panel, cover } = open(fake(), undefined, slow);
    panel.active = true;
    await tick();
    await tick(every - 100);
    expect(cover.take).toHaveBeenCalledTimes(1);
    await tick(200);
    expect(cover.take).toHaveBeenCalledTimes(2);
  });

  it('never overlaps two runs, and drops one that finishes after the panel closed', async () => {
    const cover = fake();
    let finish!: (p: CoveredPicture) => void;
    cover.take.mockImplementation(() => new Promise((r) => (finish = r)));
    const { panel, $ } = open(cover);
    panel.active = true;
    await tick();
    $('[data-cover-take]').click();
    await tick(10_000);
    expect(cover.take).toHaveBeenCalledTimes(1);
    panel.active = false;
    const late = picture();
    finish(late as unknown as CoveredPicture);
    await tick();
    expect(late.discard).toHaveBeenCalled();
    expect($('img').hidden).toBe(true);
    await tick(10_000);
    expect(cover.take).toHaveBeenCalledTimes(1);
  });

  it('discards the picture and stops while the tab is hidden or the box is unchecked', async () => {
    const { panel, cover, $, check } = open();
    panel.active = true;
    await tick();
    visibility(true);
    expect(pictures[0]!.discard).toHaveBeenCalled();
    expect($('img').hasAttribute('src')).toBe(false);
    await tick(10_000);
    expect(cover.take).toHaveBeenCalledTimes(1);
    visibility(false);
    await tick();
    expect(cover.take).toHaveBeenCalledTimes(2);
    check('[data-cover-on]', false);
    expect(pictures[1]!.discard).toHaveBeenCalled();
    expect($('[data-cover-body]').hidden).toBe(true);
    await tick(10_000);
    expect(cover.take).toHaveBeenCalledTimes(2);
  });

  it('covers a tapped spot and stops refreshing so it stays', async () => {
    const { panel, cover, $, text } = open();
    panel.active = true;
    await tick();
    $('img').getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 100 }) as DOMRect;
    $('img').dispatchEvent(new MouseEvent('click', { clientX: 60, clientY: 70 }));
    await tick(10_000);
    expect(pictures[0]!.cover).toHaveBeenCalledWith(0.25, 0.5);
    expect($<HTMLInputElement>('[data-cover-auto]').checked).toBe(false);
    expect($('img').getAttribute('src')).toBe(pictures[0]!.url);
    expect(text()).toContain('tapped 1');
    expect(cover.take).toHaveBeenCalledTimes(1);
    pictures[0]!.cover.mockRejectedValueOnce(new CoverError('busy'));
    $('img').dispatchEvent(new MouseEvent('click'));
    await tick();
    expect($('img').hidden).toBe(false);
    pictures[0]!.cover.mockRejectedValueOnce(new CoverError('timeout'));
    $('img').dispatchEvent(new MouseEvent('click'));
    await tick();
    expect($('img').hidden).toBe(true);
    expect(text()).toContain('no picture: timeout');
  });

  it('shows no picture when the detectors fail, and only "take" tries again', async () => {
    const cover = fake();
    cover.load.mockImplementationOnce(async () => {
      cover.state = 'failed';
      cover.error = 'no picture: failed (self-test: yunet)';
      throw new CoverError('failed', 'self-test: yunet');
    });
    const { panel, $, text } = open(cover);
    panel.active = true;
    await tick(30_000);
    expect(cover.load).toHaveBeenCalledTimes(1);
    expect(text()).toContain('detectors failed (no picture: failed (self-test: yunet)); "take" tries again\nno picture: failed');
    expect($('img').hidden).toBe(true);
    $('[data-cover-take]').click();
    await tick();
    expect($('img').hidden).toBe(false);
  });

  it('says when a picture took longer than the visitor flow allows', async () => {
    const cover = fake();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 2500));
    const { panel, text } = open(cover);
    panel.active = true;
    await tick();
    expect(text()).toContain('over 2 s: the visitor flow would give up');
  });

  it('says why there is no picture: too dark, no frame, another error', async () => {
    const { panel, cover, $, text } = open();
    panel.active = true;
    await tick();
    cover.take.mockRejectedValueOnce(new CoverError('too-dark' as never));
    await tick(EVERY_MS);
    expect(pictures[0]!.discard).toHaveBeenCalled();
    expect(text()).toContain('no picture: too dark');
    cover.take.mockRejectedValueOnce('odd');
    await tick(EVERY_MS);
    expect(text()).toContain('no picture: odd');
    const other = open(fake(), () => null);
    other.panel.active = true;
    await tick();
    expect(other.text()).toContain('no picture: no-frame');
    expect($('img').hidden).toBe(true);
  });
});
