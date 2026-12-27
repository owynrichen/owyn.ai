// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowPictures, onRevealGesture, renderShell, setPanel, toast, type Shell } from './ui';
import { mountDisclosure } from './guard';
import { MAX_INPUT_CHARS } from '../shared/protocol';

let coarse = false;
let ui: Shell;

beforeEach(() => {
  vi.useFakeTimers();
  coarse = false;
  vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  ui = renderShell(root);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('shell', () => {
  it('renders every handle, with the panel hidden and input limited', () => {
    for (const el of Object.values(ui)) expect(el).toBeInstanceOf(HTMLElement);
    expect(ui.panel.hidden).toBe(true);
    expect(ui.input.maxLength).toBe(MAX_INPUT_CHARS);
    expect(ui.startBtn.disabled).toBe(true);
  });

  it('setPanel shows the panel, marks the hotspot and focuses the input only with a fine pointer', () => {
    setPanel(ui, true);
    expect(ui.panel.hidden).toBe(false);
    expect(ui.hotspot.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.classList.contains('panel-open')).toBe(true);
    expect(document.activeElement).toBe(ui.input);
    setPanel(ui, false);
    expect(document.body.classList.contains('panel-open')).toBe(false);
    ui.input.blur();
    coarse = true;
    setPanel(ui, true);
    expect(document.activeElement).not.toBe(ui.input);
  });

  it('toast shows for its time; a newer one restarts it; empty clears it', () => {
    toast(ui, 'a');
    vi.advanceTimersByTime(3000);
    toast(ui, 'b', 1000);
    vi.advanceTimersByTime(999);
    expect(ui.toast.textContent).toBe('b');
    expect(ui.toast.classList.contains('show')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(ui.toast.classList.contains('show')).toBe(false);
    toast(ui, 'c');
    toast(ui, '');
    expect(ui.toast.classList.contains('show')).toBe(false);
  });
});

describe('pictures', () => {
  it('says that nothing leaves the browser until pictures are possible, then says what does', () => {
    mountDisclosure();
    const visible = () => [...document.querySelectorAll<HTMLElement>('[data-pictures]')].filter((e) => !e.hidden).map((e) => e.textContent).join(' ');
    expect(visible().match(/ever leave your browser|images leave\s+your browser/g)).toHaveLength(2);
    expect(visible()).not.toContain('exception');
    allowPictures();
    expect(visible()).not.toMatch(/leave\s+your browser/);
    expect(visible().match(/with one exception/g)).toHaveLength(2);
    expect(visible()).toContain('Your data');
  });
});

describe('reveal gestures', () => {
  let el: HTMLElement;
  const reveal = vi.fn();
  let orbit = false;
  const ev = (type: string, x = 0, y = 0, t = 0) => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, cancelable: true });
    if (t) Object.defineProperty(e, 'timeStamp', { value: t });
    el.dispatchEvent(e);
    return e;
  };
  const tap = (t: number) => {
    ev('pointerdown');
    ev('pointerup', 0, 0, t);
  };
  beforeEach(() => {
    reveal.mockClear();
    orbit = false;
    el = document.createElement('div');
    onRevealGesture(el, reveal, () => orbit);
  });

  it('three taps within 700 ms reveal; spread out they do not', () => {
    tap(1000);
    tap(1100);
    expect(reveal).not.toHaveBeenCalled();
    tap(1200);
    expect(reveal).toHaveBeenCalledTimes(1);
    tap(3000);
    tap(3800);
    tap(4600);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('a 700 ms press reveals once, and its release is not a tap', () => {
    ev('pointerdown');
    vi.advanceTimersByTime(700);
    ev('pointerup', 0, 0, 100);
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('a drag, a cancel or leaving does not reveal', () => {
    ev('pointerdown');
    ev('pointermove', 5, 5);
    ev('pointermove', 20, 0);
    ev('pointerup', 20, 0, 100);
    vi.advanceTimersByTime(1000);
    for (const type of ['pointercancel', 'pointerleave']) {
      ev('pointerdown');
      ev(type);
      vi.advanceTimersByTime(1000);
    }
    expect(reveal).not.toHaveBeenCalled();
  });

  it('no long-press while orbit is on, and the context menu is blocked', () => {
    orbit = true;
    ev('pointerdown');
    vi.advanceTimersByTime(1000);
    expect(reveal).not.toHaveBeenCalled();
    expect(ev('contextmenu').defaultPrevented).toBe(true);
  });

  it('works without a pressOff callback', () => {
    el = document.createElement('div');
    onRevealGesture(el, reveal);
    ev('pointerdown');
    vi.advanceTimersByTime(700);
    expect(reveal).toHaveBeenCalled();
  });
});
