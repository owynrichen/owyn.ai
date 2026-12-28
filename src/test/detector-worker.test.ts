import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerIn, WorkerOut } from '../camera/detector.worker';

const mp = vi.hoisted(() => ({ detector: null as unknown, landmarker: null as unknown, fail: '' }));
vi.mock('@mediapipe/tasks-vision', () => ({
  FaceDetector: { createFromOptions: vi.fn(async () => {
    if (mp.fail === 'detector') throw new Error('no wasm');
    return mp.detector;
  }) },
  FaceLandmarker: { createFromOptions: vi.fn(async () => {
    if (mp.fail === 'landmarker') throw new Error('no task');
    return mp.landmarker;
  }) },
}));

const posted: WorkerOut[] = [];
const realFetch = vi.fn(async (_u: unknown) => 'ok');
const opened: unknown[][] = [];
let status = 200;

class XHR {
  responseText = 'globalThis.__loaded = (globalThis.__loaded ?? 0) + 1';
  status = 0;
  open(...a: unknown[]) {
    opened.push(a);
  }
  send() {
    this.status = status;
  }
}
const scope = { fetch: realFetch as unknown as typeof fetch, postMessage: (m: WorkerOut) => posted.push(m), importScripts: (..._u: string[]) => {}, onmessage: null as null | ((e: { data: WorkerIn }) => Promise<void>) };

const send = (data: WorkerIn) => scope.onmessage!({ data });
const bitmap = () => ({ width: 320, height: 240, close: vi.fn() }) as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> };
const detection = (x: number, keypoints?: Array<{ x: number; y: number }>) => ({ boundingBox: { originX: x, originY: 48, width: 64, height: 64 }, categories: [{ score: 0.8 }], keypoints });

async function load() {
  vi.resetModules();
  posted.length = 0;
  await import('../camera/detector.worker');
}

beforeAll(() => {
  vi.stubGlobal('self', scope);
  vi.stubGlobal('XMLHttpRequest', XHR);
  vi.stubGlobal('location', { href: 'https://owyn.example/', origin: 'https://owyn.example' });
});
beforeEach(async () => {
  mp.fail = '';
  status = 200;
  scope.fetch = realFetch as unknown as typeof fetch;
  await load();
});

describe('detector worker', () => {
  it('refuses any request that leaves the origin', async () => {
    await expect(scope.fetch('https://evil.example/x')).rejects.toThrow('off-origin');
    await expect(scope.fetch(new Request('https://evil.example/y'))).rejects.toThrow('off-origin');
    expect(await scope.fetch('/camera/wasm/a.wasm')).toBe('ok');
    const x = new XMLHttpRequest();
    expect(() => x.open('GET', 'https://evil.example/')).toThrow('off-origin');
    x.open('GET', '/camera/x');
    expect(opened.at(-1)).toEqual(['GET', '/camera/x']);
  });

  it('loads MediaPipe scripts without importScripts', () => {
    const g = globalThis as { __loaded?: number };
    g.__loaded = 0;
    scope.importScripts('/camera/wasm/a.js', '/camera/wasm/b.js');
    expect(g.__loaded).toBe(2);
    status = 404;
    expect(() => scope.importScripts('/camera/wasm/c.js')).toThrow('404');
  });

  it('says ready, or why not', async () => {
    await send({ type: 'init', base: '/camera/' });
    expect(posted).toEqual([{ type: 'ready' }]);
    mp.fail = 'detector';
    await load();
    await send({ type: 'init', base: '/camera/' });
    expect(posted).toEqual([{ type: 'error', message: 'no wasm' }]);
    const b = bitmap();
    await send({ type: 'frame', bitmap: b, ts: 1 });
    expect(posted).toHaveLength(1);
    expect(b.close).toHaveBeenCalled();
  });

  it('returns normalised face boxes with a rough head yaw, and only that', async () => {
    mp.detector = {
      detectForVideo: () => ({ detections: [detection(32, [{ x: 0.2, y: 0 }, { x: 0.3, y: 0 }, { x: 0.3, y: 0.1 }]), detection(160), { categories: [] }] }),
    };
    await send({ type: 'init', base: '/camera/' });
    const b = bitmap();
    await send({ type: 'frame', bitmap: b, ts: 7 });
    expect(posted[1]).toMatchObject({ type: 'faces', ts: 7 });
    expect((posted[1] as Extract<WorkerOut, { type: 'faces' }>).faces).toEqual([
      { x: 0.1, y: 0.2, w: 0.2, h: 64 / 240, score: 0.8, yaw: expect.closeTo(0.5) },
      { x: 0.5, y: 0.2, w: 0.2, h: 64 / 240, score: 0.8 },
    ]);
    expect(b.close).toHaveBeenCalled();
  });

  it('measures mouths on asked frames once the landmarker has loaded', async () => {
    mp.detector = { detectForVideo: () => ({ detections: [detection(0), detection(160)] }) };
    const points = Array.from({ length: 153 }, (_, i) => ({ x: 0.25, y: i === 14 ? 0.55 : i === 152 ? 0.7 : i === 10 ? 0.3 : 0.5 }));
    points[0] = { x: 0.15, y: 0.5 };
    points[1] = { x: 0.35, y: 0.5 };
    mp.landmarker = { detectForVideo: () => ({ faceLandmarks: [points] }) };
    await send({ type: 'init', base: '/camera/' });
    await send({ type: 'frame', bitmap: bitmap(), ts: 1, mouths: true });
    expect(posted[1]).not.toHaveProperty('mouths');
    await send({ type: 'frame', bitmap: bitmap(), ts: 2, mouths: true });
    const m = posted[2] as Extract<WorkerOut, { type: 'faces' }>;
    expect(m.mouths).toEqual([{ cx: 0.25, cy: 0.5, open: expect.closeTo(0.125) }]);
    expect(m.lmMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(m)).not.toContain('faceLandmarks');
  });

  it('in mirror mode also gives the expression and head angles of even one face, still without landmarks', async () => {
    mp.detector = { detectForVideo: () => ({ detections: [detection(0)] }) };
    const setOptions = vi.fn(async () => {});
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    mp.landmarker = {
      setOptions,
      detectForVideo: () => ({ faceLandmarks: [[{ x: 0.2, y: 0.4 }, { x: 0.4, y: 0.6 }]], faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.5 }] }], facialTransformationMatrixes: [{ data: identity }] }),
    };
    await send({ type: 'init', base: '/camera/' });
    await send({ type: 'frame', bitmap: bitmap(), ts: 1, mirror: true });
    await send({ type: 'frame', bitmap: bitmap(), ts: 2, mirror: true });
    const m = posted[2] as Extract<WorkerOut, { type: 'faces' }>;
    expect(m.expressions).toEqual([{ cx: expect.closeTo(0.3), cy: expect.closeTo(0.5), blendshapes: { jawOpen: 0.5 }, yaw: 0, pitch: -0, roll: 0 }]);
    expect(m).not.toHaveProperty('mouths');
    expect(setOptions).not.toHaveBeenCalled(); // made expressive from the start
    await send({ type: 'frame', bitmap: bitmap(), ts: 3 });
    expect(posted[3]).not.toHaveProperty('expressions');
  });

  it('gives up on mouths if the landmarker fails, and reports a failed frame', async () => {
    mp.fail = 'landmarker';
    mp.detector = { detectForVideo: () => ({ detections: [detection(0), detection(160)] }) };
    await send({ type: 'init', base: '/camera/' });
    await send({ type: 'frame', bitmap: bitmap(), ts: 1, mouths: true });
    await new Promise((r) => setTimeout(r));
    expect(posted).toContainEqual({ type: 'error', message: 'landmarker: no task' });
    await send({ type: 'frame', bitmap: bitmap(), ts: 2, mouths: true });
    expect(posted.at(-1)).not.toHaveProperty('mouths');
    mp.detector = { detectForVideo: () => { throw new Error('boom'); } };
    await load();
    await send({ type: 'init', base: '/camera/' });
    const b = bitmap();
    await send({ type: 'frame', bitmap: b, ts: 3 });
    expect(posted.at(-1)).toEqual({ type: 'error', message: 'boom' });
    expect(b.close).toHaveBeenCalled();
  });
});
