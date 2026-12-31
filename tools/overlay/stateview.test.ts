// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Shot, StatesData } from './states.ts';
import { regionOf, stateView } from './stateview.ts';

const shot = (over: Partial<Shot> = {}): Shot => ({
  source: 'capture', title: 'Phone capture', clip: 'capture', t: 12.1, size: [720, 900], mouth: [260, 600, 460, 600], eyes: [200, 380, 520, 380], his: 'grin-his.jpg',
  heads: [{ head: 'head-owyn-b16', skin: 'b16-skin.webp', clay: 'b16-clay.webp', strength: 1, jaw: 0 }, { head: 'head-owyn-b17', clay: 'b17-clay.webp', strength: 0.65, jaw: 0.1 }],
  mm: [['width', 10, 3, 9.5]], ...over,
});
const data = (): StatesData => ({
  heads: ['head-owyn-b16', 'head-owyn-b17'], dir: 'states/',
  states: [
    { id: 'grin', label: 'Widest grin', group: 'Smiles', zoom: 'mouth', shots: [shot({ word: 'yes' })] },
    { id: 'eyes', label: 'Eyes', group: 'At rest', zoom: 'eyes', note: 'Mind the lids', shots: [shot({ clip: undefined, t: undefined, title: 'Photo', heads: shot().heads.map((h) => ({ ...h, strength: null })), mm: [] })] },
    { id: 'wide', label: 'Eyes wide', group: 'Eyes', zoom: 'eyes', shots: [] },
  ],
});
const button = (t: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === t)!;
const files = () => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src'));
const key = (type: string, k: string, on: Element = document.body) => on.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
let listeners: Array<[string, EventListener]>;
beforeEach(() => {
  document.head.innerHTML = document.body.innerHTML = '';
  listeners = [];
  const listen = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation(((t: string, f: EventListener) => { listeners.push([t, f]); listen(t, f); }) as never);
});
afterEach(() => { for (const [t, f] of listeners) document.removeEventListener(t, f); vi.restoreAllMocks(); vi.resetModules(); });

describe('state view', () => {
  it('puts him and every head side by side, with what is far off marked', () => {
    stateView(data());
    expect(files()).toEqual(['states/grin-his.jpg', 'states/b16-skin.webp', 'states/b17-clay.webp']);
    expect([...document.querySelectorAll('figcaption')].map((e) => e.textContent)).toEqual(['You', 'b16, as far as it goes', 'b17, at 65 %']);
    expect([...document.querySelectorAll('.far')].map((e) => e.textContent)).toEqual(['3.0']);
    expect(document.querySelector('h3')!.textContent).toContain('0:12.10, saying "yes"');
    expect(document.body.textContent).toContain('Not found in any recording: Eyes wide');
    button('Clay').click();
    expect(files()[1]).toBe('states/b16-clay.webp');
  });

  it('wipes by dragging and by the slider, and fades', () => {
    const v = stateView(data());
    button('Wipe').click();
    const pic = document.querySelector<HTMLElement>('.pic')!;
    pic.getBoundingClientRect = () => ({ left: 100, width: 400 }) as DOMRect;
    const drag = (x: number, buttons: number) => pic.dispatchEvent(Object.assign(new MouseEvent('pointermove', { clientX: x, buttons }), {}));
    drag(200, 0);
    expect(v.state().split).toBe(0.5);
    drag(200, 1);
    expect(v.state().split).toBe(0.25);
    expect(document.querySelector<HTMLElement>('.ours')!.style.clipPath).toMatch(/ 25%\)$/);
    const slider = document.querySelector<HTMLInputElement>('input[type=range]')!;
    slider.value = '0.75';
    slider.dispatchEvent(new Event('input'));
    expect(v.state().split).toBe(0.75);
    button('Overlay').click();
    slider.value = '0.3';
    slider.dispatchEvent(new Event('input'));
    drag(300, 1);
    expect(v.state()).toMatchObject({ opacity: 0.3, split: 0.75 });
    const select = document.querySelector('select')!;
    select.value = 'head-owyn-b16';
    select.dispatchEvent(new Event('change'));
    expect(files()).toEqual(['states/grin-his.jpg', 'states/b16-skin.webp']);
    key('keydown', 'b');
    expect(document.querySelector<HTMLElement>('.ours')!.style.opacity).toBe('0');
    key('keyup', 'b');
    expect(document.querySelector<HTMLElement>('.ours')!.style.opacity).toBe('0.3');
  });

  it('goes from face to face by click and arrow, and opens the moment in the video', () => {
    const play = vi.fn();
    const v = stateView(data(), document, play);
    [...document.querySelectorAll('a')].find((a) => a.textContent === 'open in the video')!.click();
    expect(play).toHaveBeenCalledWith('capture', 'head-owyn-b17', 12.1);
    key('keydown', 'ArrowDown');
    expect(v.state().state).toBe('eyes');
    expect(document.body.textContent).toContain('Mind the lids');
    expect(document.querySelectorAll('a')).toHaveLength(0);
    key('keydown', 'ArrowUp');
    key('keydown', 'x');
    expect(v.state().state).toBe('grin');
    button('Eyes').click();
    expect(v.state().state).toBe('eyes');
    v.page.hidden = true;
    key('keydown', 'ArrowUp');
    expect(v.state().state).toBe('eyes');
    button('Whole face').click();
    expect(v.state().zoom).toBe('face');
  });

  it('keeps the cut inside the picture and its size when the face is turned', () => {
    expect(regionOf(shot(), 'face')).toEqual([0, 0, 720, 900]);
    const [x, y, w, h] = regionOf(shot({ mouth: [20, 880, 220, 880] }), 'mouth');
    expect(x).toBe(0);
    expect(y + h).toBeCloseTo(900);
    expect(regionOf(shot({ eyes: [300, 380, 380, 380] }), 'eyes')[2]).toBeCloseTo(1.7 * Math.hypot(20, 220));
    expect(w).toBeGreaterThan(400);
  });

  it('starts with the states, and swaps with the videos when the page has both', async () => {
    const page = window as unknown as Record<string, any>;
    page.OVERLAY = [];
    page.STATES = data();
    await import('./main.ts');
    expect(button('States').classList.contains('on')).toBe(true);
    expect(button('Videos')).toBeUndefined();
    vi.resetModules();
    document.body.innerHTML = '';
    const openAt = vi.fn(() => true), pause = vi.fn();
    vi.doMock('./player.ts', () => ({ player: () => (document.body.append(document.createElement('main'), document.createElement('aside')), { openAt, pause }) }));
    page.OVERLAY = [{}];
    await import('./main.ts');
    const main = document.querySelector('main')!;
    expect(main.hidden).toBe(true);
    [...document.querySelectorAll('a')].find((a) => a.textContent === 'open in the video')!.click();
    expect([main.hidden, page.states.page.hidden]).toEqual([false, true]);
    button('States').click();
    expect(main.hidden).toBe(true);
    button('Videos').click();
    expect(main.hidden).toBe(false);
    expect(pause).toHaveBeenCalledTimes(2);
    vi.doUnmock('./player.ts');
  });
});
