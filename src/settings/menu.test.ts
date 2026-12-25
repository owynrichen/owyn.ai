// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsMenu, type MenuOptions } from './menu';
import { Settings, settings } from './store';

// each case renders the whole menu; jsdom plus coverage is slow on a busy machine
vi.setConfig({ testTimeout: 30_000 });

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
let host: HTMLElement;
const make = (search = '', o: MenuOptions = {}, dev = false) => {
  const s = new Settings({ search, storage: mem(), dev });
  return { s, menu: new SettingsMenu(s, host, o) };
};
const q = <T extends HTMLElement = HTMLInputElement>(sel: string) => host.querySelector<T>(sel)!;
const ctl = <T extends HTMLElement = HTMLInputElement>(key: string) => q<T>(`[data-key="${key}"]`);
const fire = (el: HTMLInputElement | HTMLSelectElement, value: string | boolean, type = 'change') => {
  if (typeof value === 'boolean') (el as HTMLInputElement).checked = value;
  else el.value = value;
  el.dispatchEvent(new Event(type));
};
const status = () => q('.set-status').textContent;

beforeEach(() => {
  document.body.innerHTML = '<div></div>';
  host = document.body.firstElementChild as HTMLElement;
});

describe('settings menu', () => {
  it('shows only public settings until Advanced is switched on, keeping open groups open', () => {
    const { s } = make();
    expect(ctl('captions')).not.toBeNull();
    expect(ctl('hangover')).toBeNull();
    q<HTMLDetailsElement>('details[data-group="view"]').open = true;
    fire(q('#set-advanced'), true);
    expect(s.advanced).toBe(true);
    expect(ctl('hangover')).not.toBeNull();
    expect(q<HTMLDetailsElement>('details[data-group="view"]').open).toBe(true);
    expect(document.activeElement).toBe(q('#set-advanced'));
  });

  it('locks Advanced on while ?debug=1 is what unlocks it', () => {
    make('?debug=1');
    expect(q('#set-advanced').checked).toBe(true);
    expect(q('#set-advanced').disabled).toBe(true);
  });

  it('writes each kind of control to the store and marks URL values', () => {
    const { s } = make('?debug=1&mic=off&sss=0');
    expect(q('[data-row="mode"] [data-url]').hidden).toBe(false);
    expect(ctl('sss').value).toBe('0');
    fire(ctl('captions'), true);
    expect(s.bool('captions')).toBe(true);
    fire(ctl<HTMLSelectElement>('mode') as never, 'ptt');
    expect(s.str('mode')).toBe('ptt');
    expect(q('[data-row="mode"] [data-url]').hidden).toBe(true);
    for (const [v, want] of [['1', true], ['', null], ['0', false]] as const) {
      fire(ctl('sss'), v);
      expect(s.bool('sss')).toBe(want);
    }
    fire(ctl('expr'), 'warm');
    expect(s.str('expr')).toBe('warm');
    fire(ctl('expr'), '');
    expect(s.str('expr')).toBeNull();
    fire(ctl('hangover'), '900', 'input');
    expect(s.num('hangover')).toBe(900);
  });

  it('shows "auto" sliders at the live value with a button back to auto', () => {
    const { s } = make('?debug=1', { current: (k) => (k === 'hangover' ? 700 : undefined) });
    const out = (k: string) => ctl(k).parentElement!.querySelector('output')!.textContent;
    expect(out('hangover')).toBe('auto (700 ms)');
    expect(ctl('hangover').value).toBe('700');
    expect(out('extend')).toBe('auto');
    s.set('hangover', 400);
    expect(out('hangover')).toBe('400 ms');
    const auto = q<HTMLButtonElement>('[data-auto="hangover"]');
    expect(auto.hidden).toBe(false);
    auto.click();
    expect(s.num('hangover')).toBeNull();
    expect(auto.hidden).toBe(true);
    // a focused slider isn't moved under the visitor's finger
    ctl('hangover').focus();
    ctl('hangover').value = '1000';
    s.set('captions', true);
    expect(ctl('hangover').value).toBe('1000');
  });

  it('aims the wind by clicking the compass, ignoring the centre', () => {
    const { s } = make();
    const dial = q<HTMLButtonElement>('[data-compass="winddir"]');
    dial.getBoundingClientRect = () => ({ left: 0, top: 0, width: 20, height: 20 }) as DOMRect;
    dial.dispatchEvent(new MouseEvent('click', { clientX: 11, clientY: 10 }));
    expect(s.num('winddir')).toBeNull();
    dial.dispatchEvent(new MouseEvent('click', { clientX: 20, clientY: 10 }));
    expect(s.num('winddir')).toBe(90);
    expect(dial.innerHTML).toContain('rotate(-90)');
  });

  it('runs group actions, and resets one group or everything', () => {
    const run = vi.fn();
    const { s } = make('', { actions: { view: [{ id: 'reset-view', label: 'Reset view', run }] } });
    q<HTMLButtonElement>('[data-action="reset-view"]').click();
    expect(run).toHaveBeenCalled();
    expect(q('[data-reset="view"]').textContent).toBe('Reset view settings');
    s.set('captions', true);
    s.set('orbit', true);
    q<HTMLButtonElement>('[data-reset="view"]').click();
    expect([s.bool('orbit'), s.bool('captions'), status()]).toEqual([false, true, 'Reset.']);
    q<HTMLButtonElement>('[data-act="reset-all"]').click();
    expect([s.bool('captions'), status()]).toEqual([false, 'All settings reset.']);
  });

  it('offers a reload once a reload setting changes', () => {
    const reload = vi.fn();
    const { s } = make('?debug=1', { reload });
    expect(q('.set-reload').hidden).toBe(true);
    s.set('tier', 'low');
    expect(q('.set-reload').hidden).toBe(false);
    q<HTMLButtonElement>('[data-act="reload"]').click();
    expect(reload).toHaveBeenCalled();
  });

  it('reloads the page by default', () => {
    const reload = vi.fn();
    make();
    vi.stubGlobal('location', { reload });
    q<HTMLButtonElement>('[data-act="reload"]').click();
    expect(reload).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('copies a URL with the settings, or selects it when the clipboard refuses', async () => {
    const copy = vi.fn(async () => {});
    make('?captions=1', { copy });
    q<HTMLButtonElement>('[data-act="copy"]').click();
    await vi.waitFor(() => expect(status()).toBe('URL copied.'), { timeout: 10_000 });
    expect(copy).toHaveBeenCalledWith(`${location.origin}/?captions=1`);
    expect(q('#set-url').value).toBe(`${location.origin}/?captions=1`);
    copy.mockRejectedValueOnce(new Error('denied'));
    q<HTMLButtonElement>('[data-act="copy"]').click();
    await vi.waitFor(() => expect(status()).toContain('Copy the URL'), { timeout: 10_000 });
  });

  it('uses the clipboard by default', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    make();
    q<HTMLButtonElement>('[data-act="copy"]').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled(), { timeout: 10_000 });
    vi.unstubAllGlobals();
  });

  it('fills a choices setting at runtime, escaping names and keeping an unlisted value', async () => {
    const { s } = make('?head=mine', { choices: async () => [{ value: 'a', label: '<A & "B">' }] });
    await vi.waitFor(() => expect(ctl('head').textContent).toContain('<A & "B">'), { timeout: 10_000 });
    expect(ctl('head').value).toBe('mine');
    s.set('head', 'a');
    expect(ctl('head').value).toBe('a');
  });

  it('hides dev-only settings in production builds', () => {
    const { s } = make('?debug=1');
    expect(s.dev).toBe(false);
  });
});

describe('page settings', () => {
  it('are resolved once from the page URL', () => {
    history.replaceState(null, '', '/?captions=1');
    expect(settings()).toBe(settings());
    expect(settings().bool('captions')).toBe(true);
  });
});
