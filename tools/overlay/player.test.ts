// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEASURES } from './measure';
import { player, POINTS, tileOf, type ClipData } from './player';

let drawn: unknown[][];
let ops: string[];
let frameSeen: ((now: number, m: { mediaTime: number }) => void) | null;
const lm = (dx = 0) => POINTS.flatMap((id) => [1000 + dx + (id === 291 || id === 263 ? 400 : id === 61 || id === 33 ? -400 : 0), 2000]);
const clip = (over: Partial<ClipData> = {}): ClipData => {
  const n = 300;
  const mode = (id: string, label: string) => ({
    id, label, lm: Array.from({ length: n }, () => lm(5)), mm: Array.from({ length: n }, () => MEASURES.map((_, i) => i)), summary: [['Head on your face', '2 px']] as Array<[string, string]>,
    worst: [{ t0: 2, t1: 2.5, label: 'peppers', score: 0.8, top: [{ measure: 'width' as const, his: 1, ours: 4, gap: 3 }] }],
  });
  return {
    clip: 'reading', title: 'Reading', head: 'head-b10', fps: 30, n, video: 'media/a.mp4', tile: [640, 720], grid: [4, 2], words: [['peppers', 2, 2.5]], phones: [['P', 2, 2.1], ['EH1', 2.1, 2.3]],
    lm: Array.from({ length: n }, (_, i) => (i === 5 ? null : lm())), mm: Array.from({ length: n }, (_, i) => (i === 5 ? null : MEASURES.map(() => 0))), modes: [mode('lips', 'our lip-sync'), mode('curves', 'his curves')], ...over,
  };
};
const video = () => made.find((e) => e.tagName === 'VIDEO') as HTMLVideoElement & { currentTime: number };
let made: HTMLElement[];
let paused: boolean;
let callbacks: boolean;
let listeners: Array<[string, EventListener]>;

beforeEach(() => {
  document.head.innerHTML = document.body.innerHTML = '';
  localStorage.clear();
  drawn = [];
  ops = [];
  made = [];
  frameSeen = null;
  paused = callbacks = true;
  // the page lives as long as its player; here one document serves them all
  listeners = [];
  const listen = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation(((t: string, f: EventListener) => { listeners.push([t, f]); listen(t, f); }) as never);
  const g = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => t[k] ?? ((...a: unknown[]) => { if (k === 'drawImage') drawn.push([...a, t.globalAlpha, t.globalCompositeOperation]); else ops.push(k); }),
    set: (t, k: string, v) => { t[k] = v; return true; },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(g as never);
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const e = create(tag);
    made.push(e);
    if (tag === 'video') {
      Object.defineProperty(e, 'paused', { get: () => paused });
      Object.assign(e, {
        play: async () => { paused = false; e.dispatchEvent(new Event('play')); }, pause: () => { paused = true; e.dispatchEvent(new Event('pause')); },
        ...(callbacks ? { requestVideoFrameCallback: (f: typeof frameSeen) => { frameSeen = f; } } : {}),
      });
    }
    return e;
  }) as typeof document.createElement);
});
afterEach(() => {
  for (const [t, f] of listeners) document.removeEventListener(t, f);
  vi.restoreAllMocks();
});

const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!;
const change = (e: HTMLSelectElement | HTMLInputElement, v: string, type = 'change') => { e.value = v; e.dispatchEvent(new Event(type)); };
const selects = () => [...document.querySelectorAll('select')];
const key = (type: string, k: string, on: Element = document.body) => on.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
/** the tiles of the last picture, by number */
const tiles = (clear = true) => { const t = drawn.map((d) => Number(d[1]) / 640 + 4 * (Number(d[2]) / 720)); if (clear) drawn = []; return t; };

describe('overlay player', () => {
  it('opens a moment from the States view, on this head or the one it has', () => {
    const p = player([clip(), clip({ clip: 'capture', head: 'head-b11' })]);
    expect(p.openAt('capture', 'head-b10', 3)).toBe(true);
    expect(p.state()).toMatchObject({ clip: 'capture', head: 'head-b11', frame: 90 });
    p.pause();
    expect(p.openAt('nope', 'head-b10', 3)).toBe(false);
  });

  it('draws each view from the right tiles of the one video', () => {
    player([clip()]);
    drawn = [];
    button('Overlay').click();
    expect(drawn.map((d) => d.at(-2))).toEqual([1, 0.5]);
    expect(tiles()).toEqual([tileOf('his', 0), tileOf('over', 0)]);
    button('Side by side').click();
    expect(tiles()).toEqual([0, 2]);
    button('Edges').click();
    expect(tiles()).toEqual([4]);
    button('Difference').click();
    expect(drawn.at(-1)!.at(-1)).toBe('difference');
    change(selects()[2]!, '1');
    expect(tiles().slice(-2)).toEqual([0, 6]);
    expect(tileOf('edges', 1)).toBe(7);
    button('Wipe').click();
    expect(ops).toContain('clip');
  });

  it('steps by frames, aims at the middle of each, follows the video and loops a segment', () => {
    const p = player([clip()]);
    key('keydown', 'ArrowRight');
    expect(p.state().frame).toBe(1);
    expect(video().currentTime).toBeCloseTo(1.5 / 30);
    key('keydown', 'ArrowLeft');
    key('keydown', 'ArrowLeft');
    expect(p.state().frame).toBe(0);
    button('frame ▶').click();
    button('◀ frame').click();
    frameSeen!(0, { mediaTime: 10 / 30 });
    expect(p.state().frame).toBe(10);
    ([...document.querySelectorAll('ol a')][0] as HTMLElement).click();
    expect(p.state().loop).toEqual({ t0: 1.75, t1: 2.75 });
    expect(selects().at(-1)!.value).toBe('width');
    key('keydown', ' ');
    expect(button('Pause')).toBeDefined();
    frameSeen!(0, { mediaTime: 2.8 });
    expect(p.state().frame).toBe(53);
    button('Stop looping').click();
    expect(p.state().loop).toBeNull();
    key('keydown', ' ');
    expect(paused).toBe(true);
  });

  it('zooms in on his mouth or eyes, with landmarks, and hides the head while B is held', () => {
    player([clip()]);
    drawn = [];
    button('Mouth').click();
    expect(drawn[0]!.slice(1, 5)).toEqual([20, 120, 160, 160]);
    button('Eyes and brows').click();
    (document.querySelector('input[type=checkbox]') as HTMLInputElement).click();
    expect(ops).toContain('lineTo');
    button('Overlay').click();
    key('keydown', 'b');
    expect(drawn.at(-1)!.at(-2)).toBe(0);
    key('keyup', 'b');
    expect(drawn.at(-1)!.at(-2)).toBe(0.5);
    const [opacity, split] = [...document.querySelectorAll('input[type=range]')] as HTMLInputElement[];
    change(opacity!, '0.9', 'input');
    expect(drawn.at(-1)!.at(-2)).toBe(0.9);
    change(split!, '0.2', 'input');
    change(selects().find((s) => s.options[0]!.textContent === '1×')!, '0.25');
    expect(video().playbackRate).toBe(0.25);
    change(selects().at(-1)!, 'chin');
  });

  it('jumps on the timeline and drags the wipe', () => {
    const p = player([clip()]);
    const time = document.querySelector('#time')!;
    const stage = document.querySelector('#stage') as HTMLCanvasElement;
    time.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 190 }) as DOMRect;
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 720 }) as DOMRect;
    const at = (el: Element, type: string, x: number, y: number) => el.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, buttons: 1 }));
    at(time, 'pointerdown', 300, 5);
    expect(p.state().frame).toBe(150);
    at(time, 'pointerdown', 0, 100);
    expect(p.state().frame).toBe(60);
    at(stage, 'pointerdown', 64, 10); // not wiping
    button('Wipe').click();
    at(stage, 'pointermove', 64, 10);
    expect((document.querySelectorAll('input[type=range]')[1] as HTMLInputElement).value).toBe('0.1');
  });

  it('keeps notes with the moment, word, sound and widest gaps, and downloads them', async () => {
    const p = player([clip(), clip({ head: 'head-b9' }), clip({ clip: 'expressions', title: 'Expressions' })]);
    button('Add note here').click();
    expect(localStorage.length).toBe(0);
    p.seek(61);
    const text = document.querySelector('textarea')!;
    text.value = 'smile too flat';
    expect(key('keydown', ' ', text)).toBe(true); // typing isn't playing
    button('Add note here').click();
    const [note] = JSON.parse(localStorage.getItem('owyn-overlay-notes')!);
    expect(note).toMatchObject({ t: 2.033, clip: 'reading', head: 'head-b10', mode: 'lips', text: 'smile too flat', word: 'peppers', phone: 'P' });
    expect(note.gaps).toHaveLength(3);
    expect(note.gaps[0]).toEqual({ measure: 'cornerSkew', his: 0, ours: MEASURES.length - 1 });
    let saved: Blob | undefined;
    Object.assign(URL, { createObjectURL: (b: Blob) => { saved = b; return 'blob:x'; }, revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    button('Download notes').click();
    expect(saved!.size).toBeGreaterThan(100);
    click.mockRestore();

    const [clipSelect, headSelect] = selects();
    change(headSelect!, 'head-b9');
    expect(p.state()).toMatchObject({ head: 'head-b9', frame: 61 });
    change(clipSelect!, 'expressions');
    expect(p.state()).toMatchObject({ clip: 'expressions', frame: 0 });
    (document.querySelector('ul a') as HTMLElement).click();
    expect(p.state()).toMatchObject({ clip: 'reading', head: 'head-b10', frame: 61 });
    p.seek(0);
    (document.querySelector('ul a') as HTMLElement).click();
    expect(p.state().frame).toBe(61);
    button('×').click();
    expect(document.querySelectorAll('ul li')).toHaveLength(0);
  });

  it('keeps playing when the head changes, and stays stopped when it was', () => {
    player([clip(), clip({ head: 'head-b9' })]);
    const play = vi.spyOn(video(), 'play');
    change(selects()[1]!, 'head-b9');
    expect(play).not.toHaveBeenCalled();
    button('Play').click();
    change(selects()[1]!, 'head-b10');
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('works without frame callbacks or readable storage', () => {
    callbacks = false;
    localStorage.setItem('owyn-overlay-notes', '{broken');
    const p = player([clip()]);
    video().currentTime = 1;
    video().dispatchEvent(new Event('timeupdate'));
    expect(p.state().frame).toBe(30);
  });

  it('starts from the page’s clips', async () => {
    Object.assign(window, { OVERLAY: [clip()] });
    await import('./main');
    expect((window as never as { overlay: { state(): { head: string } } }).overlay.state().head).toBe('head-b10');
  });
});
