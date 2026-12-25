// The neural VAD: model windowing (fake ONNX runtime), the worker's message protocol and the main-thread scorer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SileroModel, SILERO_WINDOW } from './silero';
import { SileroScorer } from './silero-client';

const fake = vi.hoisted(() => ({
  inputs: [] as Float32Array[],
  states: [] as unknown[],
  fail: false,
  created: [] as unknown[],
}));

const ortFake = vi.hoisted(() => ({
  env: { wasm: {} as Record<string, unknown> },
  Tensor: class {
    constructor(public type: string, public data: any, public dims: number[]) {}
  },
  InferenceSession: {
    create: async (model: unknown, opts: unknown) => {
      fake.created.push({ model, opts });
      return {
        run: async (feeds: any) => {
          if (fake.fail) throw new Error('inference broke');
          fake.inputs.push(feeds.input.data);
          fake.states.push(feeds.state);
          return { output: { data: [fake.inputs.length / 10] }, stateN: `state${fake.inputs.length}` };
        },
      };
    },
  },
}));

vi.mock('onnxruntime-web/wasm', () => ortFake);
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.wasm?url', () => ({ default: '/assets/ort.wasm' }));

beforeEach(() => {
  Object.assign(fake, { inputs: [], states: [], fail: false, created: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Silero model', () => {
  it('scores 512-sample windows with the previous tail as context, carrying the state', async () => {
    const m = await SileroModel.create(ortFake as never, new ArrayBuffer(3));
    expect((fake.created[0] as any).model).toBeInstanceOf(Uint8Array);
    expect(await m.feed(new Int16Array(SILERO_WINDOW - 1))).toEqual([]);
    const loud = new Int16Array(SILERO_WINDOW + 1).fill(16384);
    expect(await m.feed(loud)).toEqual([
      { prob: 0.1, end: 512 },
      { prob: 0.2, end: 1024 },
    ]);
    expect(m.fed).toBe(1024);
    expect(m.lastMs).toBeGreaterThanOrEqual(0);
    expect(fake.inputs[0]).toHaveLength(64 + SILERO_WINDOW);
    expect(fake.inputs[1]![63]).toBe(0.5); // tail of the first window
    expect(fake.states[1]).toBe('state1');
    m.reset();
    expect(m.fed).toBe(0);
    await m.window(new Float32Array(SILERO_WINDOW));
    expect(fake.inputs.at(-1)![63]).toBe(0);
    expect((fake.states.at(-1) as any).dims).toEqual([2, 1, 128]);
    await SileroModel.create(ortFake as never, new Uint8Array(1));
  });
});

describe('Silero worker', () => {
  async function worker(response: Response = new Response(new Uint8Array(8))) {
    vi.resetModules();
    const out: any[] = [];
    const self: any = { postMessage: (m: unknown) => out.push(m) };
    const fetch = vi.fn(async () => response);
    vi.stubGlobal('self', self);
    vi.stubGlobal('location', { href: 'https://owyn.example/assets/w.js' });
    vi.stubGlobal('fetch', fetch);
    await import('./silero.worker');
    return { out, fetch, send: (data: unknown) => self.onmessage({ data }) };
  }
  const done = () => new Promise((r) => setTimeout(r, 0));

  it('loads the model from this origin, warms up, then scores frames in order', async () => {
    const w = await worker();
    w.send({ type: 'pcm', pcm: new Int16Array(512).buffer }); // before init: dropped
    w.send({ type: 'init', base: '/vad/' });
    await done();
    expect(w.fetch).toHaveBeenCalledWith('/vad/silero_vad_v5.onnx');
    expect(ortFake.env.wasm).toMatchObject({ numThreads: 1, proxy: false, wasmPaths: { wasm: 'https://owyn.example/assets/ort.wasm' } });
    expect(w.out).toEqual([expect.objectContaining({ type: 'ready', backend: 'wasm-simd-1t' })]);
    expect(fake.inputs).toHaveLength(1); // warm-up
    w.send({ type: 'reset' });
    w.send({ type: 'pcm', pcm: new Int16Array(1024).buffer });
    await done();
    expect(w.out.slice(1).map((m) => [m.type, m.end])).toEqual([
      ['prob', 512],
      ['prob', 1024],
    ]);
    fake.fail = true;
    w.send({ type: 'pcm', pcm: new Int16Array(512).buffer });
    await done();
    expect(w.out.at(-1)).toEqual({ type: 'error', message: 'Error: inference broke' });
  });

  it('reports a model that cannot be fetched', async () => {
    const w = await worker(new Response('', { status: 404 }));
    w.send({ type: 'init', base: '/vad/' });
    w.send({ type: 'unknown' });
    await done();
    expect(w.out).toEqual([{ type: 'error', message: 'Error: model 404' }]);
  });
});

describe('Silero scorer (main thread)', () => {
  class FakeWorker {
    static last: FakeWorker;
    posted: any[] = [];
    terminate = vi.fn();
    onmessage?: (e: { data: unknown }) => void;
    onerror?: (e: { message: string }) => void;
    constructor() {
      FakeWorker.last = this;
    }
    postMessage(m: unknown) {
      this.posted.push(m);
    }
    emit(data: unknown) {
      this.onmessage!({ data });
    }
  }
  let now = 0;
  beforeEach(() => {
    now = 0;
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.stubGlobal('Worker', FakeWorker);
  });

  it('initialises the worker, forwards copies of frames and reports scores with timing', () => {
    const s = new SileroScorer('/v/');
    const w = FakeWorker.last;
    expect(w.posted).toEqual([{ type: 'init', base: '/v/' }]);
    w.emit({ type: 'ready', loadMs: 42 });
    expect([s.ready, s.loadMs]).toEqual([true, 42]);
    const scores: number[][] = [];
    s.onScore = (p, end) => scores.push([p, end]);
    const pcm = new Int16Array(320).fill(7);
    s.feed(pcm);
    s.feed(pcm);
    expect(pcm.length).toBe(320);
    expect(new Int16Array(w.posted.at(-1).pcm)[0]).toBe(7);
    now = 100;
    w.emit({ type: 'prob', prob: 0.9, end: 512, ms: 4 });
    expect(scores).toEqual([[0.9, 512]]);
    expect(s.inferMs).toBeCloseTo(0.2);
    expect(s.worstMs).toBe(4);
    expect(s.lagMs).toBeCloseTo(5); // only the first frame is covered by sample 512
    s.reset();
    expect(w.posted.at(-1)).toEqual({ type: 'reset' });
    for (let i = 0; i < 70; i++) s.feed(pcm); // an unresponsive worker doesn't grow the queue forever
    vi.advanceTimersByTime(20_000);
    expect(s.failed).toBe(false);
    s.dispose();
    expect(w.terminate).toHaveBeenCalled();
    s.feed(pcm);
  });

  it.each<[string, (w: FakeWorker) => void, string]>([
    ['an error message', (w) => w.emit({ type: 'error', message: 'no wasm' }), 'no wasm'],
    ['a crash', (w) => w.onerror!({ message: 'crashed' }), 'crashed'],
    ['a silent crash', (w) => w.onerror!({ message: '' }), 'worker error'],
    ['a load timeout', () => vi.advanceTimersByTime(15000), 'load timeout'],
  ])('fails once on %s', (_n, break_, message) => {
    const s = new SileroScorer();
    const w = FakeWorker.last;
    break_(w);
    w.onerror!({ message: 'later' });
    expect([s.failed, s.error]).toEqual([true, message]);
    expect(w.terminate).toHaveBeenCalledTimes(1);
    s.feed(new Int16Array(320));
    s.reset();
    s.dispose();
  });

  it('fails when workers are unavailable', () => {
    vi.stubGlobal('Worker', undefined);
    const s = new SileroScorer();
    expect(s.failed).toBe(true);
  });
});
