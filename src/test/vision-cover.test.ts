import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoverIn, CoverOut } from '../vision/cover.worker';
import { helpersFor, type Device } from '../vision/cover';
import { TOO_DARK, CoverError, FaceCover, openPictureCamera, type CoverReason, type FaceCoverOptions } from '../vision';

class FakeWorker {
  static all: FakeWorker[] = [];
  static auto = true;
  posted: CoverIn[] = [];
  terminated = false;
  onmessage: ((e: { data: CoverOut }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: CoverIn) {
    this.posted.push(m);
    if (!FakeWorker.auto || m.type === 'drop') return;
    queueMicrotask(() => this.answer(m));
  }
  answer(m: Exclude<CoverIn, { type: 'drop' }>, byte = m.id) {
    if (m.type === 'init') this.onmessage!({ data: { type: 'ready', id: m.id, ms: 1, workers: 1 + m.helpers } });
    else this.onmessage!({ data: { type: 'picture', id: m.id, jpeg: new Uint8Array([0xff, 0xd8, byte]).buffer, width: 512, height: 288, areas: [{ x: 0, y: 0, w: 1, h: 1, by: 'face' }], ms: 9 } });
  }
  terminate() {
    this.terminated = true;
  }
}
const last = () => FakeWorker.all.at(-1)!;
const blobs = new Map<string, Blob>();
const video = {} as ImageBitmapSource;
const make = (o: Partial<FaceCoverOptions> = {}) => new FaceCover({ enabled: true, helpers: 0, worker: () => new FakeWorker() as unknown as Worker, ...o });
const ready = async (o?: Partial<FaceCoverOptions>) => {
  const c = make(o);
  await c.load();
  return c;
};
const reason = async (p: Promise<unknown> | (() => unknown)): Promise<CoverReason | 'none'> => {
  try {
    await (typeof p === 'function' ? p() : p);
    return 'none';
  } catch (err) {
    expect(err).toBeInstanceOf(CoverError);
    return (err as CoverError).reason;
  }
};

beforeEach(() => {
  FakeWorker.all = [];
  FakeWorker.auto = true;
  blobs.clear();
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    const url = `blob:${++n}`;
    blobs.set(url, b as Blob);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => void blobs.delete(u));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FaceCover', () => {
  it('does nothing at all when the setting is off', async () => {
    const c = make({ enabled: false });
    expect(await reason(c.load())).toBe('off');
    expect(await reason(c.take(video))).toBe('off');
    c.dispose();
    expect(c.state).toBe('off');
    expect(FakeWorker.all).toEqual([]);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('takes no picture before the detectors are ready', async () => {
    const c = make();
    expect(await reason(c.take(video))).toBe('not-ready');
    expect(createImageBitmap).not.toHaveBeenCalled();
    const [a, b] = [c.load(), c.load()];
    expect(a).toBe(b);
    expect(c.state).toBe('loading');
    await a;
    expect(c.state).toBe('ready');
    expect(FakeWorker.all).toHaveLength(1);
  });

  it('approves exactly the bytes on screen, once', async () => {
    const c = await ready();
    const pic = await c.take(video, [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }]);
    expect(last().posted.at(-1)).toMatchObject({ type: 'take', recent: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }] });
    const shown = pic.url;
    const preview = new Uint8Array(await blobs.get(shown)!.arrayBuffer());
    expect(await reason(() => pic.approve('blob:other'))).toBe('not-shown');
    expect(pic.approve(shown)).toEqual(preview);
    expect(blobs.size).toBe(0);
    expect(last().posted.at(-1)).toEqual({ type: 'drop' });
    expect(await reason(() => pic.approve(shown))).toBe('gone');
    expect(await reason(pic.cover(0.5, 0.5))).toBe('gone');
  });

  it('a tapped spot makes a new version, and the old one can no longer be approved', async () => {
    const c = await ready();
    const pic = await c.take(video);
    const old = pic.url;
    const tapping = pic.cover(2, -1);
    expect(await reason(() => pic.approve(old))).toBe('busy');
    expect(await reason(pic.cover(0, 0))).toBe('busy');
    await tapping;
    expect(last().posted.at(-1)).toMatchObject({ type: 'tap', x: 1, y: 0 });
    expect(pic.url).not.toBe(old);
    expect(await reason(() => pic.approve(old))).toBe('not-shown');
    const preview = new Uint8Array(await blobs.get(pic.url)!.arrayBuffer());
    expect(pic.approve(pic.url)).toEqual(preview);
  });

  it('a new picture ends the old one, also while a spot is being covered', async () => {
    const c = await ready();
    const a = await c.take(video);
    FakeWorker.auto = false;
    const tap = reason(a.cover(0.5, 0.5));
    const next = c.take(video);
    expect(await reason(c.take(video))).toBe('busy');
    await vi.waitFor(() => expect(last().posted.at(-1)!.type).toBe('take'));
    const [t, k] = last().posted.filter((m) => m.type === 'tap' || m.type === 'take').slice(-2) as Array<Exclude<CoverIn, { type: 'drop' }>>;
    last().answer(t!, 77);
    last().answer(k!, 88);
    expect(await tap).toBe('gone');
    const b = await next;
    expect(b.approve(b.url)[2]).toBe(88);
  });

  it('a picture that takes too long is dropped with its worker, and loading starts afresh', async () => {
    const c = await ready({ timeoutMs: 20 });
    FakeWorker.auto = false;
    expect(await reason(c.take(video))).toBe('timeout');
    expect([c.state, last().terminated]).toEqual(['failed', true]);
    expect(await reason(c.take(video))).toBe('not-ready');
    FakeWorker.auto = true;
    await c.load();
    expect(FakeWorker.all).toHaveLength(2);
    expect((await c.take(video)).width).toBe(512);
  });

  it('a refused picture is no picture, but the next one needs no new start', async () => {
    const c = await ready();
    FakeWorker.auto = false;
    const refused = reason(c.take(video));
    await vi.waitFor(() => expect(last().posted.at(-1)!.type).toBe('take'));
    last().onmessage!({ data: { type: 'refused', id: (last().posted.at(-1) as { id: number }).id, reason: 'too-dark' } });
    expect(await refused).toBe('too-dark');
    expect([c.state, last().terminated]).toEqual(['ready', false]);
    FakeWorker.auto = true;
    expect((await c.take(video)).width).toBe(512);
    expect(TOO_DARK).toContain('more light');
  });

  it('an error in the worker ends everything, including the picture on screen', async () => {
    const c = await ready();
    const pic = await c.take(video);
    last().onmessage!({ data: { type: 'failed', message: 'broken' } });
    expect([c.state, c.error, pic.gone, last().terminated]).toEqual(['failed', 'no picture: failed (broken)', true, true]);
    expect(blobs.size).toBe(0);
  });

  it('a failed spot takes the picture with it', async () => {
    const c = await ready({ timeoutMs: 20 });
    const pic = await c.take(video);
    FakeWorker.auto = false;
    expect(await reason(pic.cover(0.5, 0.5))).toBe('timeout');
    expect(pic.gone).toBe(true);
  });

  it('reports a worker that cannot start, and a camera without a frame', async () => {
    expect(await reason(make({ worker: () => { throw new Error('blocked'); } }).load())).toBe('failed');
    FakeWorker.auto = false;
    const c = make();
    const loading = reason(c.load());
    last().onerror!({ message: '' });
    expect(await loading).toBe('failed');
    FakeWorker.auto = true;
    const d = await ready();
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('no data'));
    expect(await reason(d.take(video))).toBe('no-frame');
    expect(d.state).toBe('ready');
  });

  it('dispose drops the picture and can be loaded again', async () => {
    const c = await ready();
    const pic = await c.take(video);
    c.dispose();
    expect([c.state, pic.gone, last().terminated]).toEqual(['idle', true, true]);
    const late = { close: vi.fn() };
    await c.load();
    vi.mocked(createImageBitmap).mockImplementationOnce(async () => {
      c.dispose();
      return late as unknown as ImageBitmap;
    });
    expect(await reason(c.take(video))).toBe('not-ready');
    expect(late.close).toHaveBeenCalled();
  });

  it('starts the real worker file by default', async () => {
    const urls: string[] = [];
    vi.stubGlobal('Worker', class extends FakeWorker {
      constructor(url: URL) {
        super();
        urls.push(String(url));
      }
    });
    await new FaceCover({ enabled: true }).load();
    expect(urls[0]).toContain('cover.worker');
  });
});

describe('openPictureCamera', () => {
  it('opens the camera without sound and closes it again, also when it will not play', async () => {
    const track = { stop: vi.fn() };
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
    const element = { play: vi.fn(async () => {}), srcObject: null as unknown };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('document', { createElement: () => element });
    const cam = await openPictureCamera();
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    cam.close();
    expect([track.stop.mock.calls.length, element.srcObject]).toEqual([1, null]);
    element.play.mockRejectedValueOnce(new Error('no'));
    await expect(openPictureCamera()).rejects.toThrow('no');
    expect(track.stop).toHaveBeenCalledTimes(2);
  });
});

describe('how many workers', () => {
  const inits = () => FakeWorker.all.map((w) => (w.posted[0] as Extract<CoverIn, { type: 'init' }>).helpers);

  it('uses helpers only where there are cores and memory to spare', () => {
    const on = (d: Partial<Device>) => helpersFor({ userAgent: 'Android', hardwareConcurrency: 8, maxTouchPoints: 5, ...d });
    expect([undefined, 1, 2, 3, 4, 8, 16].map((hardwareConcurrency) => on({ hardwareConcurrency }))).toEqual([0, 0, 0, 1, 2, 2, 2]);
    expect([1, 2, 4, 8].map((deviceMemory) => on({ deviceMemory }))).toEqual([0, 0, 2, 2]);
    expect(on({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15' })).toBe(0);
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
    expect([on({ userAgent: mac, maxTouchPoints: 5 }), on({ userAgent: mac, maxTouchPoints: 0 })]).toEqual([0, 2]); // iPad, Mac
  });

  it('says how many there are', async () => {
    expect((await ready({ helpers: 2 })).workers).toBe(3);
    expect(inits()).toEqual([2]);
  });

  it('loads again without helpers when it fails with them, and reports a second failure', async () => {
    FakeWorker.auto = false;
    const c = make({ helpers: 2 });
    const loading = c.load();
    const failed = { type: 'failed', message: 'RangeError: Out of memory' } as const;
    last().onmessage!({ data: failed });
    await vi.waitFor(() => expect(inits()).toEqual([2, 0]));
    expect(FakeWorker.all[0]!.terminated).toBe(true);
    expect(await reason(c.take(video))).toBe('not-ready');
    last().answer(last().posted[0] as Extract<CoverIn, { type: 'init' }>);
    await loading;
    expect([c.state, c.workers]).toEqual(['ready', 1]);

    const d = make({ helpers: 1 });
    const never = reason(d.load());
    last().onmessage!({ data: failed });
    await vi.waitFor(() => expect(inits().slice(2)).toEqual([1, 0]));
    last().onmessage!({ data: failed });
    expect(await never).toBe('failed');
    expect([d.state, d.error]).toEqual(['failed', 'no picture: failed (RangeError: Out of memory)']);
    expect(FakeWorker.all).toHaveLength(4);
  });

  it('gives no picture when it fails with helpers, and does without them from then on', async () => {
    const c = await ready({ helpers: 2 });
    FakeWorker.auto = false;
    const taking = reason(c.take(video));
    await vi.waitFor(() => expect(last().posted).toHaveLength(2));
    last().onmessage!({ data: { type: 'failed', message: 'helper: worker error' } });
    expect(await taking).toBe('failed');
    FakeWorker.auto = true;
    await c.load();
    expect(inits()).toEqual([2, 0]);
  });

  it('does not try again after a timeout, or when it was closed while loading', async () => {
    FakeWorker.auto = false;
    expect(await reason(make({ helpers: 2, loadTimeoutMs: 5 }).load())).toBe('timeout');
    const c = make({ helpers: 2 });
    const loading = reason(c.load());
    c.dispose();
    expect(await loading).toBe('gone');
    expect(inits()).toEqual([2, 2]);
  });
});
