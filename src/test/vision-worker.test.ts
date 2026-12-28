import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Detectors } from '../vision/detectors';
import type { CoverIn, CoverOut } from '../vision/cover.worker';
import { FakeCanvas, picture } from './fake-canvas';

const FACE = { x: 0.383, y: 0.228, w: 0.27, h: 0.493 };
const made = vi.hoisted(() => ({ d: null as unknown as Detectors, fail: '' }));
vi.mock('../vision/detectors', () => ({
  loadDetectors: vi.fn(async () => {
    if (made.fail) throw new Error(made.fail);
    return made.d;
  }),
}));

const posted: CoverOut[] = [];
const net = vi.fn(async (_url: unknown) => new Response(new Blob(['x'])));
let scope: Record<string, unknown> & { onmessage: ((e: { data: CoverIn }) => void) | null; fetch: typeof fetch };
class XHR {
  open() {}
}

/** Detectors that see the self-test face, and `d.face` (0..1) in other pictures. */
function detectors() {
  const state = { face: null as null | typeof FACE, test: true, blind: '', outline: false };
  const at = (c: OffscreenCanvas, who: string) => {
    if (state.blind === who || c.width <= c.height) return [];
    const f = state.test ? FACE : state.face;
    return f ? [{ x: f.x * c.width, y: f.y * c.height, w: f.w * c.width, h: f.h * c.height, score: 0.9, points: [] }] : [];
  };
  made.d = {
    blaze: (c) => at(c, 'blaze'),
    faint: (c) => at(c, 'faint'),
    yunet: async (c) => at(c, 'yunet'),
    people: (c) => {
      const data = new Float32Array(c.width * c.height);
      if (state.test && state.blind !== 'people') data.fill(1, c.width * 10);
      // somebody at the bottom edge
      if (!state.test && state.outline) data.fill(1, c.width * Math.floor(c.height * 0.97));
      return { data, w: c.width, h: c.height };
    },
    close() {},
  };
  return state;
}

let seen: ReturnType<typeof detectors>;
const send = async (data: CoverIn) => {
  const n = posted.length;
  scope.onmessage!({ data });
  if (data.type === 'drop') return undefined as never;
  await vi.waitFor(() => expect(posted.length).toBeGreaterThan(n));
  return posted.at(-1)!;
};
const init = () => send({ type: 'init', id: 1, base: '/' });
/** a grey picture with stripes, so there is enough contrast */
const lit = (...a: Parameters<typeof picture>) => {
  const p = picture(...a);
  for (let i = 0; i < p.data.length; i += 4) if (p.data[i] === 100 && ((i / 4) % p.width >> 3) % 2) p.data.fill(20, i, i + 3);
  return p;
};
const take = (p: ReturnType<typeof picture>, recent: Array<typeof FACE> = []) => send({ type: 'take', id: 2, bitmap: p as unknown as ImageBitmap, recent });

beforeEach(async () => {
  vi.resetModules();
  posted.length = 0;
  made.fail = '';
  net.mockClear();
  FakeCanvas.size = () => 0;
  FakeCanvas.made = [];
  scope = { onmessage: null, postMessage: (m: CoverOut) => void posted.push(m), fetch: net as unknown as typeof fetch, importScripts: () => {}, WebSocket: class {} };
  vi.stubGlobal('self', scope);
  vi.stubGlobal('fetch', (...a: Parameters<typeof fetch>) => scope.fetch(...a));
  vi.stubGlobal('XMLHttpRequest', XHR);
  vi.stubGlobal('location', { href: 'https://owyn.example/', origin: 'https://owyn.example' });
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal('createImageBitmap', async () => picture(480, 360));
  seen = detectors();
  await import('../vision/cover.worker');
});
afterEach(() => vi.unstubAllGlobals());

describe('cover worker', () => {
  it('is ready only after every detector found the face in the self-test, and then has no network', async () => {
    expect(await init()).toMatchObject({ type: 'ready', id: 1 });
    expect(net).toHaveBeenCalledTimes(1);
    await expect(scope.fetch('/vision/selftest.jpg')).rejects.toThrow('after loading');
    expect(() => new XHR().open.call(new XHR(), ...(['GET', '/x'] as unknown as []))).toThrow('after loading');
    expect(scope.WebSocket).toBeUndefined();
  });

  it.each(['blaze', 'yunet', 'faint', 'people'])('fails when %s loads but sees nothing', async (who) => {
    seen.blind = who;
    expect(await init()).toEqual({ type: 'failed', message: `self-test: ${who}` });
    expect(await take(lit(640, 480))).toMatchObject({ type: 'failed', message: 'not ready' });
  });

  it('fails when a detector or the self-test picture does not load', async () => {
    made.fail = 'yunet 404';
    expect(await init()).toEqual({ type: 'failed', message: 'yunet 404' });
    made.fail = '';
    net.mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await init()).toEqual({ type: 'failed', message: 'self-test 404' });
  });

  it('covers the face at full size, sends 512 px without metadata, and keeps no uncovered copy', async () => {
    await init();
    seen.test = false;
    seen.face = { x: 0.4, y: 0.3, w: 0.2, h: 0.3 };
    FakeCanvas.made = [];
    const p = lit(1280, 720, { x: 512, y: 216, w: 256, h: 216 });
    const close = vi.spyOn(p, 'close');
    const r = (await take(p)) as Extract<CoverOut, { type: 'picture' }>;
    expect(r).toMatchObject({ type: 'picture', id: 2, width: 512, height: 288 });
    expect(r.areas.every((a) => a.by === 'face' && a.x <= 0.4 && a.x + a.w >= 0.6)).toBe(true);
    expect([...new Uint8Array(r.jpeg)].join()).not.toContain('255,225');
    expect(close).toHaveBeenCalled();
    // the full-size canvas and the one that was encoded hold no pixel of the face
    const [full, sent] = [FakeCanvas.made[0]!, FakeCanvas.made.at(-1)!];
    for (const c of [full, sent]) {
      const colours = new Set<string>();
      for (let y = Math.ceil(c.height * 0.3); y < c.height * 0.59; y++) for (let x = Math.ceil(c.width * 0.41); x < c.width * 0.59; x++) colours.add(c.data.slice((y * c.width + x) * 4, (y * c.width + x) * 4 + 3).join());
      expect(colours.size).toBe(1);
    }
  });

  it('refuses a picture that is too dark to check when it is sure of nobody in it, and takes the next one', async () => {
    await init();
    seen.test = false;
    const dark = picture(640, 480); // one flat grey
    expect(await take(dark)).toEqual({ type: 'refused', id: 2, reason: 'too-dark' });
    expect(await send({ type: 'tap', id: 3, x: 0.5, y: 0.5 })).toMatchObject({ type: 'failed', message: 'no picture' });
    seen.outline = true;
    expect(await take(dark)).toMatchObject({ type: 'picture' });
  });

  it('in the dark leaves only the clothes under a found face, and nothing of the rest in the picture', async () => {
    await init();
    seen.test = false;
    seen.face = { x: 0.45, y: 0.1, w: 0.1, h: 0.15 };
    const p = picture(1280, 720);
    // somebody nobody found, faint against the grey
    for (let y = 300; y < 400; y++) for (let x = 100; x < 200; x++) p.data.fill(100 + ((x * 7 + y * 5) % 8), (y * 1280 + x) * 4, (y * 1280 + x) * 4 + 3);
    FakeCanvas.made = [];
    expect(await take(p)).toMatchObject({ type: 'picture', partly: true });
    const full = FakeCanvas.made[0]!;
    const colours = new Set<string>();
    for (let y = 300; y < 400; y++) for (let x = 100; x < 200; x++) colours.add(full.data.slice((y * 1280 + x) * 4, (y * 1280 + x) * 4 + 3).join());
    expect(colours.size).toBe(1);
  });

  it('covers a tapped spot and a recently tracked face too', async () => {
    await init();
    seen.test = false;
    const a = (await take(lit(640, 480), [{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }])) as Extract<CoverOut, { type: 'picture' }>;
    expect(a.areas.map((x) => x.by)).toEqual(['recent']);
    const b = (await send({ type: 'tap', id: 3, x: 0.75, y: 0.5 })) as Extract<CoverOut, { type: 'picture' }>;
    expect(b.id).toBe(3);
    expect(b.areas.map((x) => x.by)).toEqual(['recent', 'tap']);
    expect(b.areas[1]!.x).toBeLessThan(0.75);
    await send({ type: 'drop' });
    expect(await send({ type: 'tap', id: 4, x: 0, y: 0 })).toEqual({ type: 'failed', message: 'no picture' });
  });

  it('lowers the quality to stay small, and refuses a picture over the limit', async () => {
    await init();
    seen.test = false;
    FakeCanvas.size = (q) => (q > 0.5 ? 150_000 : 50_000);
    expect(((await take(lit(320, 240))) as Extract<CoverOut, { type: 'picture' }>).jpeg.byteLength).toBeLessThan(51_000);
    FakeCanvas.size = () => 150_000;
    expect(await take(lit(320, 240))).toMatchObject({ type: 'picture' });
    FakeCanvas.size = () => 250_000;
    expect(await take(lit(320, 240))).toEqual({ type: 'failed', message: 'picture too large' });
  });

  it('gives no picture when a detector breaks, or for an empty frame', async () => {
    await init();
    expect(await take(lit(0, 0))).toEqual({ type: 'failed', message: 'empty picture' });
    made.d.yunet = async () => {
      throw 'gone';
    };
    expect(await take(lit(640, 480))).toEqual({ type: 'failed', message: 'gone' });
  });
});
