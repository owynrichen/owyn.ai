// @vitest-environment jsdom
// The visitor's side of "what do you see?" (src/vision/look.ts and its dialog), with the face covering, camera and
// server faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage } from '../../shared/protocol';
import { CoverError, TOO_DARK, type CoveredPicture, type FaceCover } from '../vision';
import { CHOICE_S, LookFlow, SAY, SILENT_MS, SLOW_MS, type LookHost } from '../vision/look';

const BYTES = [0xff, 0xd8, 1, 2, 3];
let urls = 0;
const pictures: ReturnType<typeof makePicture>[] = [];
function picture(areas = 1) {
  const p = makePicture(areas);
  pictures.push(p);
  return p;
}
function makePicture(areas: number) {
  const p = {
    url: `blob:x/${++urls}`,
    areas: Array.from({ length: areas }, () => ({ by: 'face', x: 0.1, y: 0.2, w: 0.3, h: 0.4 })),
    discard: vi.fn(),
    cover: vi.fn(async (_x: number, _y: number) => {
      p.url = `blob:x/${++urls}`;
      p.areas.push({ by: 'tap', x: 0.5, y: 0.5, w: 0.1, h: 0.1 });
    }),
    approve: vi.fn((shown: string) => {
      if (shown !== p.url) throw new CoverError('not-shown');
      return new Uint8Array(BYTES);
    }),
  };
  return p;
}

let cover: { state: string; load: ReturnType<typeof vi.fn>; take: ReturnType<typeof vi.fn> };
let host: { [K in keyof LookHost]: ReturnType<typeof vi.fn> };
let cam: { video: object; close: ReturnType<typeof vi.fn> };
let openCamera: ReturnType<typeof vi.fn>;
let decode: ReturnType<typeof vi.fn>;
let root: HTMLElement;
let flow: LookFlow;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="app"><button id="opener"></button><div id="toast"></div></div>';
  root = document.getElementById('app')!;
  pictures.length = 0;
  cover = { state: 'ready', load: vi.fn(async () => void (cover.state = 'ready')), take: vi.fn(async () => picture() as unknown as CoveredPicture) };
  const h = { send: true, live: null, busy: false } as Record<string, unknown>;
  host = Object.fromEntries(['send', 'live', 'busy', 'answering', 'refused', 'opened', 'shutter', 'camera', 'noCamera', 'indicate', 'say'].map((k) => [k, vi.fn(() => h[k])])) as typeof host;
  cam = { video: {}, close: vi.fn() };
  openCamera = vi.fn(async () => cam);
  decode = vi.fn(async () => {});
  HTMLImageElement.prototype.decode = decode as never;
  flow = new LookFlow(root, cover as unknown as FaceCover, host as unknown as LookHost, openCamera as never);
});
afterEach(() => {
  vi.useRealTimers();
  delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
});

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const el = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(`#look ${q}`)!;
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('#look button')].find((b) => b.textContent === label)!;
const labels = () => [...root.querySelectorAll('#look button')].map((b) => b.textContent);
const hidden = () => root.querySelector<HTMLElement>('#look')!.hidden;
const request = (id = 'r1', expiresMs = 120_000) => flow.message({ type: 'vision.request', id, expiresMs });
const status = (state: 'received' | 'deleted' | 'refused', id = 'r1') => flow.message({ type: 'vision.status', id, state });
const sent = () => host.send.mock.calls.map(([m]) => m as ClientMessage);
const key = (target: HTMLElement, k: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
/** through the notice and the countdown, to the preview */
async function preview() {
  request();
  button('Take a picture').click();
  await tick(3000);
}

describe('asking and taking', () => {
  it('shows the notice once per page, then takes one picture, and closes the camera again', async () => {
    document.getElementById('opener')!.focus();
    request();
    expect(hidden()).toBe(false);
    expect(el('h2').textContent).toBe('Let Owyn look?');
    expect(el('#look-text').textContent).toContain('Your device covers every face first');
    expect(document.activeElement).toBe(el('h2'));
    expect(document.getElementById('opener')!.hasAttribute('inert')).toBe(true);
    expect(document.getElementById('toast')!.hasAttribute('inert')).toBe(false);
    expect(host.opened).toHaveBeenLastCalledWith(true);
    // nothing before the yes
    expect(openCamera).not.toHaveBeenCalled();
    button('Take a picture').click();
    await tick();
    expect(host.camera).toHaveBeenLastCalledWith(true);
    expect(el('h2').textContent).toBe('Taking a picture in 3');
    expect(el('.look-note').textContent).toBe('Taking a picture in 3 seconds.');
    await tick(1000);
    expect(el('h2').textContent).toBe('Taking a picture in 2');
    expect(cover.take).not.toHaveBeenCalled();
    await tick(2000);
    expect(host.shutter).toHaveBeenCalledOnce();
    expect(cover.take).toHaveBeenCalledWith(cam.video, []);
    expect(cam.close).toHaveBeenCalledOnce();
    expect(host.camera).toHaveBeenLastCalledWith(false);
    expect(el('h2').textContent).toBe('Is every face covered?');
    expect(labels()).toEqual(['Send this picture', 'Retake', 'Cancel']);
    expect(el('.look-note').textContent).toBe('1 spot covered.');

    button('Cancel').click();
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'declined' }]);
    expect(pictures[0]!.discard).toHaveBeenCalled();
    expect(host.say).toHaveBeenCalledWith(SAY.none);
    expect(hidden()).toBe(true);
    expect(document.activeElement?.id).toBe('opener');
    expect(document.getElementById('opener')!.hasAttribute('inert')).toBe(false);

    request('r2');
    await tick();
    expect(el('h2').textContent).toBe('Taking a picture in 3');
  });

  it('"no thanks" costs nothing and opens no camera; the next request asks again', async () => {
    request();
    button('No thanks').click();
    await tick(5000);
    expect(openCamera).not.toHaveBeenCalled();
    expect(host.answering).not.toHaveBeenCalled();
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'declined' }]);
    request('r2');
    expect(labels()).toContain('No thanks');
  });

  it("uses the look-at's camera while that is on, with the faces it tracked", async () => {
    const live = { video: {}, recent: [{ x: 0, y: 0, w: 0.1, h: 0.1 }] };
    host.live.mockReturnValue(live);
    await preview();
    expect(openCamera).not.toHaveBeenCalled();
    expect(host.camera).not.toHaveBeenCalled();
    expect(cover.take).toHaveBeenCalledWith(live.video, live.recent);
  });

  it('a look-at camera switched off during the countdown is no camera', async () => {
    host.live.mockReturnValueOnce({ video: {}, recent: [] });
    await preview();
    expect(cover.take).not.toHaveBeenCalled();
    expect(host.noCamera).toHaveBeenCalledWith(false);
  });

  it('loads the detectors first, and starts loading while the visitor reads', async () => {
    cover.state = 'idle';
    let loaded = () => {};
    cover.load.mockImplementation(() => new Promise<void>((r) => (loaded = () => ((cover.state = 'ready'), r()))));
    request();
    expect(cover.load).toHaveBeenCalledOnce();
    button('Take a picture').click();
    await tick(5000);
    expect(el('h2').textContent).toBe('Getting ready');
    loaded();
    await tick(3000);
    expect(cover.take).toHaveBeenCalledOnce();
  });

  it('cancelling closes the camera at once, also when it opens late or a picture is still being covered', async () => {
    request();
    button('Take a picture').click();
    await tick(1500);
    key(el('h2'), 'Escape');
    expect(cam.close).toHaveBeenCalledOnce();
    await tick(5000);
    expect(cover.take).not.toHaveBeenCalled();

    let opened = (_: unknown) => {};
    openCamera.mockImplementation(() => new Promise((r) => (opened = r)));
    request('r2');
    await tick();
    flow.cancel('declined');
    opened(cam);
    await tick();
    expect(cam.close).toHaveBeenCalledTimes(2);

    openCamera.mockResolvedValue(cam);
    let took = (_: unknown) => {};
    cover.take.mockImplementation(() => new Promise((r) => (took = r)));
    request('r3');
    await tick(3000);
    flow.cancel('declined');
    const late = picture();
    took(late);
    await tick();
    expect(late.discard).toHaveBeenCalled();
    expect(hidden()).toBe(true);
  });

  it('a new request replaces the open one', async () => {
    await preview();
    request('r2');
    expect(pictures[0]!.discard).toHaveBeenCalled();
    await tick(3000);
    button('Send this picture').click();
    expect(sent()).toMatchObject([{ type: 'vision.frame', id: 'r2' }]);
  });
});

describe('the covered preview', () => {
  it('sends exactly the version on screen, and nothing before it is on screen', async () => {
    let shown = () => {};
    decode.mockImplementation(() => new Promise<void>((r) => (shown = r)));
    await preview();
    expect(button('Send this picture').disabled).toBe(true);
    shown();
    await tick();
    expect(button('Send this picture').disabled).toBe(false);
    expect(el<HTMLImageElement>('img').src).toBe(pictures[0]!.url);
    const { url } = pictures[0]!;
    button('Send this picture').click();
    expect(pictures[0]!.approve).toHaveBeenCalledWith(url);
    expect(sent()).toEqual([{ type: 'vision.frame', id: 'r1', mime: 'image/jpeg', data: Buffer.from(BYTES).toString('base64'), shown: [], covers: [{ kind: 'face', x: 0.1, y: 0.2, w: 0.3, h: 0.4 }] }]);
    expect(host.answering).toHaveBeenCalledOnce();
    expect(host.indicate).toHaveBeenLastCalledWith('Picture sent');
    expect(hidden()).toBe(true);
    expect(el('img').hasAttribute('src')).toBe(false);
  });

  it('a tap covers that spot; until the new version is on screen nothing can be sent', async () => {
    await preview();
    vi.spyOn(el('img'), 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50, width: 400, height: 200 } as DOMRect);
    let shown = () => {};
    decode.mockImplementation(() => new Promise<void>((r) => (shown = r)));
    el('.look-shot').dispatchEvent(new MouseEvent('click', { clientX: 200, clientY: 200, bubbles: true }));
    expect(pictures[0]!.cover).toHaveBeenCalledWith(0.25, 0.75);
    button('Send this picture').click();
    await tick();
    button('Send this picture').click();
    el('.look-shot').dispatchEvent(new MouseEvent('click', { clientX: 200, clientY: 200, bubbles: true }));
    expect(sent()).toEqual([]);
    shown();
    await tick();
    expect(el('.look-note').textContent).toBe('2 spots covered.');
    button('Send this picture').click();
    expect(sent()).toHaveLength(1);
    expect(pictures[0]!.cover).toHaveBeenCalledOnce();
  });

  it('works from the keyboard: arrows move the marker, Enter covers, and no key held down sends', async () => {
    await preview();
    expect(document.activeElement).toBe(el('h2'));
    const shot = el('.look-shot');
    shot.focus();
    key(shot, 'ArrowRight');
    key(shot, 'ArrowUp', { shiftKey: true });
    expect(el('.look-note').textContent).toBe('Marker 55% across, 49% down.');
    expect(el('.look-marker').style.left).toBe('55%');
    key(shot, 'Enter', { repeat: true });
    key(shot, 'a');
    expect(pictures[0]!.cover).not.toHaveBeenCalled();
    key(shot, 'Enter');
    expect(pictures[0]!.cover.mock.calls[0]![0]).toBeCloseTo(0.55);
    await tick();
    expect(document.activeElement).toBe(shot);
    // the page's own keys stay out of it
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    key(shot, ' ');
    window.removeEventListener('keydown', outside);
    expect(outside).not.toHaveBeenCalled();
  });

  it('says so when no face was found', async () => {
    cover.take.mockResolvedValue(picture(0));
    await preview();
    expect(el('.look-note').textContent).toContain('No face was found');
  });

  it('retake drops the picture and takes another for the same request', async () => {
    await preview();
    button('Retake').click();
    expect(pictures[0]!.discard).toHaveBeenCalled();
    await tick(3000);
    button('Send this picture').click();
    expect(pictures[1]!.approve).toHaveBeenCalled();
    expect(sent()).toMatchObject([{ id: 'r1' }]);
  });

  it('no choice in 20 s cancels; any key or touch gives more time', async () => {
    await preview();
    await tick((CHOICE_S - 10) * 1000);
    expect(el('.look-note').textContent).toContain('Closes by itself in 10 seconds');
    key(el('h2'), 'Tab');
    await tick((CHOICE_S - 1) * 1000);
    expect(hidden()).toBe(false);
    el('.look-card').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await tick((CHOICE_S - 1) * 1000);
    expect(hidden()).toBe(false);
    await tick(1000);
    expect(hidden()).toBe(true);
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'timeout' }]);
    expect(host.say).toHaveBeenCalledWith(SAY.late);
  });

  it('gives up shortly before the server would', async () => {
    request('r1', 10_000);
    await tick(6999);
    expect(hidden()).toBe(false);
    await tick(1);
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'timeout' }]);
  });

  it('waits while a turn runs, as the server would refuse the picture', async () => {
    await preview();
    host.busy.mockReturnValue(true);
    button('Send this picture').click();
    expect(sent()).toEqual([]);
    expect(pictures[0]!.approve).not.toHaveBeenCalled();
  });

  it.each([
    ['a spot that cannot be covered', () => pictures[0]!.cover.mockRejectedValue(new CoverError('failed')), () => key(el('.look-shot'), 'Enter')],
    ['a version that is not the one shown', () => pictures[0]!.approve.mockImplementation(() => { throw new CoverError('not-shown'); }), () => button('Send this picture').click()],
  ])('%s takes the picture with it', async (_name, broken, act) => {
    await preview();
    broken();
    act();
    await tick();
    expect(sent()).toEqual([]);
    expect(pictures[0]!.discard).toHaveBeenCalled();
    expect(el('#look-text').textContent).toBe(SAY.unchecked);
  });

  it('leaves the page alone when cancelled while a spot is being covered', async () => {
    await preview();
    let fail = (_: Error) => {};
    pictures[0]!.cover.mockImplementation(() => new Promise((_r, no) => (fail = no)));
    key(el('.look-shot'), 'Enter');
    flow.cancel('declined');
    fail(new CoverError('gone'));
    await tick();
    expect(hidden()).toBe(true);
    expect(sent()).toHaveLength(1);
  });
});

describe('when there is no picture', () => {
  it.each([['NotAllowedError', true], ['NotFoundError', false]])('%s: he says he cannot see', async (name, denied) => {
    openCamera.mockRejectedValue(Object.assign(new Error(), { name }));
    await preview();
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'no_camera' }]);
    expect(host.noCamera).toHaveBeenCalledWith(denied);
    expect(host.answering).toHaveBeenCalledOnce();
    expect(hidden()).toBe(true);
  });

  it('too dark: says so, offers another go, and giving up is the visitor\'s choice', async () => {
    cover.take.mockRejectedValue(new CoverError('too-dark'));
    await preview();
    expect(el('#look-text').textContent).toBe(TOO_DARK);
    expect(cam.close).toHaveBeenCalled();
    expect(labels()).toEqual(['Try again', 'Cancel']);
    for (let i = 0; i < 3; i++) {
      button('Try again').click();
      await tick(3000);
    }
    expect(el('#look-text').textContent).toBe(TOO_DARK);
    button('Cancel').click();
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'declined' }]);
    expect(host.answering).not.toHaveBeenCalled();
  });

  it('a failing detector gets one more try, then he says he cannot look; there is no "send anyway"', async () => {
    cover.take.mockImplementation(async () => {
      cover.state = 'failed';
      throw new CoverError('timeout');
    });
    await preview();
    expect(labels()).toEqual(['Try again', 'Cancel']);
    button('Try again').click();
    await tick(3000);
    expect(cover.load).toHaveBeenCalledOnce();
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'no_detector' }]);
    expect(host.answering).toHaveBeenCalledOnce();
    expect(host.say).toHaveBeenCalledWith(SAY.unchecked);
  });

  it('giving up after a failed check reports the check, and a load that fails is one too', async () => {
    cover.state = 'failed';
    cover.load.mockRejectedValue(new CoverError('failed'));
    await preview();
    expect(cover.take).not.toHaveBeenCalled();
    host.send.mockReturnValue(false);
    button('Cancel').click();
    expect(sent()).toEqual([{ type: 'vision.cancel', id: 'r1', reason: 'no_detector' }]);
    expect(host.answering).not.toHaveBeenCalled();
  });
});

describe('after sending', () => {
  const send = async () => {
    await preview();
    button('Send this picture').click();
  };
  const indicated = () => host.indicate.mock.calls.map(([t]) => t);

  it('shows sent, looking, slow, deleted, then nothing', async () => {
    status('received');
    await send();
    status('received', 'other');
    expect(indicated()).toEqual(['Picture sent']);
    status('received');
    await tick(SLOW_MS);
    status('deleted');
    await tick(5000);
    expect(indicated()).toEqual(['Picture sent', 'Picture sent, looking', 'Picture sent, still looking', 'Picture deleted', '']);
    expect(host.say).not.toHaveBeenCalled();
  });

  it('says when the server refused it', async () => {
    await send();
    status('refused');
    expect(host.refused).toHaveBeenCalledOnce();
    expect(host.say).toHaveBeenCalledWith(SAY.refused);
    await tick(60_000);
    expect(host.say).toHaveBeenCalledOnce();
  });

  it.each([[false, SILENT_MS], [true, SLOW_MS + SILENT_MS]])('stops waiting for a silent server (received: %s)', async (received, ms) => {
    await send();
    if (received) status('received');
    await tick(ms);
    expect(host.say).toHaveBeenCalledWith(SAY.silent);
    expect(host.refused).toHaveBeenCalledOnce();
    expect(indicated().at(-1)).toBe('');
  });

  it('a lost connection ends it: nothing is sent later or again', async () => {
    expect(flow.lost()).toBeNull();
    await send();
    expect(flow.lost()).toBe(SAY.lost);
    await tick(60_000);
    expect(sent()).toHaveLength(1);
    expect(indicated()).toEqual(['Picture sent', '']);

    request('r2');
    await tick(3000);
    expect(flow.lost()).toBe(SAY.offline);
    expect(pictures[1]!.discard).toHaveBeenCalled();
    expect(sent()).toHaveLength(1);

    request('r3');
    await tick(3000);
    host.send.mockReturnValue(false);
    button('Send this picture').click();
    expect(host.say).toHaveBeenCalledWith(SAY.offline);
    expect(indicated()).toHaveLength(2);
    flow.cancel('declined');
    expect(sent()).toHaveLength(2);
  });
});
