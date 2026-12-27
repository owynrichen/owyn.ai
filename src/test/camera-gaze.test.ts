// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Calibrator, type ScreenGeometry } from '../camera/calibrate-flow';
import { loadCalibration } from '../camera/calibration';
import type { FaceSample } from '../camera/camera';
import { CameraGaze } from '../camera/camera';
import { CameraEnvControl } from '../camera/env-control';
import type { FaceCover } from '../vision';
import { CameraDebugWindow, DEFAULT_CAMERA_CONFIG, GazeMarker } from '../camera';
import type { WorkerIn, WorkerOut } from '../camera/detector.worker';
import { fakeContext } from './fake-webgl';

class FakeWorker {
  static last: FakeWorker;
  static fail: 'init' | 'load' | null = null;
  posted: WorkerIn[] = [];
  onmessage: ((e: { data: WorkerOut }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(m: WorkerIn) {
    this.posted.push(m);
    if (m.type !== 'init') return;
    queueMicrotask(() => {
      if (FakeWorker.fail === 'init') this.send({ type: 'error', message: 'no model' });
      else if (FakeWorker.fail === 'load') this.onerror!({ message: 'no worker' });
      else this.send({ type: 'ready' });
    });
  }
  send(data: WorkerOut) {
    this.onmessage!({ data });
  }
  frames = () => this.posted.filter((m) => m.type === 'frame');
}

const track = { stop: vi.fn() };
let getUserMedia: ReturnType<typeof vi.fn>;
let permission: { state: string } | null | Error;
let hidden = false;

const face = (cx: number, w = 0.2) => ({ x: cx - w / 2, y: 0.3, w, h: w, score: 0.9 });
const mouth = (cx: number, open: number) => ({ cx, cy: 0.4, open });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  localStorage.clear();
  document.body.replaceChildren();
  FakeWorker.fail = null;
  hidden = false;
  permission = null;
  track.stop.mockClear();
  getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(navigator, 'permissions', {
    value: { query: async () => {
      if (permission instanceof Error) throw permission;
      return permission;
    } },
    configurable: true,
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const cfg = () => structuredClone(DEFAULT_CAMERA_CONFIG);
async function started(config = cfg()) {
  const cam = new CameraGaze(config);
  expect(await cam.start()).toBe('on');
  await vi.advanceTimersByTimeAsync(1);
  return cam;
}
/** one detection result, after `ms` */
async function detect(faces: ReturnType<typeof face>[], extra: Partial<Extract<WorkerOut, { type: 'faces' }>> = {}, ms = 100) {
  await vi.advanceTimersByTimeAsync(ms);
  FakeWorker.last.send({ type: 'faces', ts: 0, ms: 10, faces, ...extra });
}
const viewer = { x: 0, y: 0, z: 0.6 };

describe('camera gaze', () => {
  it('starts on request, detects frames from the video and looks at the face', async () => {
    const cam = new CameraGaze(cfg());
    const seen: string[] = [];
    cam.onStatus = (s) => seen.push(s);
    expect(cam.update('idle', viewer)).toBeNull();
    const starting = cam.start();
    expect(cam.active).toBe(true);
    expect(await cam.start()).toBe('starting');
    expect(await starting).toBe('on');
    expect(seen).toEqual(['starting', 'on']);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWorker.last.posted[0]).toMatchObject({ type: 'init' });
    expect(FakeWorker.last.frames()).toHaveLength(1);
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(HTMLVideoElement), { resizeWidth: 320, resizeHeight: 240, resizeQuality: 'low' });
    await detect([face(0.2)]);
    const target = cam.update('idle', viewer)!;
    expect(target.x).toBeGreaterThan(0.05); // image left = screen right
    expect(cam.people()).toBe(1);
    expect(cam.tracks()).toHaveLength(1);
    cam.preferTrack(cam.tracks()[0]!.id);
    cam.preferTrack(999);
    expect(cam.stats()).toMatchObject({ status: 'on', faces: 1, speaker: expect.stringContaining('size') });
    expect(cam.stats().target).toMatch(/^#1 /);
    expect(cam.debugView().headTarget).toEqual(target);
    // unconfirmed faces are dropped
    await vi.advanceTimersByTimeAsync(2000);
    expect(cam.update('idle', viewer)).toBeNull();
    expect(cam.stats().target).toBe('-');
  });

  it('gives the face covering its video and every face of the last second, and nothing while off', async () => {
    const cam = await started();
    await detect([face(0.2)]);
    await vi.advanceTimersByTimeAsync(400);
    await detect([]); // lost, but only just
    expect(cam.forPicture()).toMatchObject({ video: expect.any(HTMLVideoElement), recent: [{ w: 0.2 }] });
    await vi.advanceTimersByTimeAsync(1100);
    expect(cam.forPicture()!.recent).toEqual([]);
    cam.stop();
    expect(cam.forPicture()).toBeNull();
  });

  it('asks for mouth movement with two faces and names the one who talks', async () => {
    const cam = await started();
    await detect([face(0.3), face(0.7)]);
    await vi.advanceTimersByTimeAsync(300);
    expect(FakeWorker.last.frames().at(-1)).toMatchObject({ mouths: true });
    expect(createImageBitmap).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ resizeWidth: 480, resizeQuality: 'medium' }));
    for (let i = 0; i < 12; i++) {
      await detect([face(0.3), face(0.7)], { mouths: [mouth(0.3, 0), mouth(0.7, i % 2 ? 0.08 : 0), mouth(0.99, 1)], lmMs: 20 });
      cam.update('hearing', viewer);
    }
    expect(cam.stats().speaker).toMatch(/#2 \(mouth \d+%\) speech/);
    expect(cam.stats().lmMs).toBeGreaterThan(10);
  });

  it('slows down when detection takes too long and speeds back up', async () => {
    const cam = await started();
    await detect([], {}, 500);
    expect(cam.stats().interval).toBeGreaterThan(Math.round(1000 / 12));
    const slow = cam.stats().interval;
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(300);
      FakeWorker.last.send({ type: 'faces', ts: 0, ms: 5, faces: [] });
    }
    expect(cam.stats().fps).toBeGreaterThan(0);
    expect(cam.stats().interval).toBeGreaterThanOrEqual(Math.round(1000 / 12));
    expect(slow).toBeLessThanOrEqual(250);
  });

  it('waits while a frame is out, survives a failed grab and a detector error', async () => {
    await started();
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWorker.last.frames()).toHaveLength(1);
    FakeWorker.last.send({ type: 'error', message: 'bad frame' });
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('closed'));
    await vi.advanceTimersByTimeAsync(300);
    expect(FakeWorker.last.frames().length).toBeGreaterThan(1);
  });

  it('pauses while the tab is hidden', async () => {
    await started();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await detect([]);
    const n = FakeWorker.last.frames().length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(FakeWorker.last.frames()).toHaveLength(n);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(200);
    expect(FakeWorker.last.frames().length).toBeGreaterThan(n);
  });

  it('stops the camera and forgets the faces', async () => {
    const cam = await started();
    await detect([face(0.5)]);
    cam.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(cam.status).toBe('off');
    expect(cam.debugView().video).toBeNull();
    expect(cam.people()).toBe(0);
    await cam.start();
    expect(cam.status).toBe('on');
  });

  it('releases a camera granted after it was stopped', async () => {
    const cam = new CameraGaze(cfg());
    const starting = cam.start();
    cam.stop();
    expect(await starting).toBe('off');
    expect(track.stop).toHaveBeenCalled();
  });

  it('reports denial and failure', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    expect(await new CameraGaze(cfg()).start()).toBe('denied');
    FakeWorker.fail = 'init';
    expect(await new CameraGaze(cfg()).start()).toBe('error');
    FakeWorker.fail = 'load';
    expect(await new CameraGaze(cfg()).start()).toBe('error');
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    expect(await new CameraGaze(cfg()).start()).toBe('error');
  });

  it('auto start: at once if allowed, never if denied, else on the first gesture', async () => {
    permission = { state: 'granted' };
    const granted = new CameraGaze(cfg());
    await granted.autoStart();
    await vi.advanceTimersByTimeAsync(1);
    expect(granted.status).toBe('on');
    permission = { state: 'denied' };
    const denied = new CameraGaze(cfg());
    await denied.autoStart();
    expect(denied.status).toBe('denied');
    permission = { state: 'prompt' };
    getUserMedia.mockClear();
    const later = new CameraGaze(cfg());
    await later.autoStart();
    expect(getUserMedia).not.toHaveBeenCalled();
    dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(1);
    expect(later.status).toBe('on');
    dispatchEvent(new Event('keydown'));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('auto start without the Permissions API tries once, then waits for a gesture', async () => {
    permission = new Error('unknown name');
    const works = new CameraGaze(cfg());
    await works.autoStart();
    expect(works.status).toBe('on');
    getUserMedia.mockRejectedValueOnce(new Error('needs a gesture'));
    const later = new CameraGaze(cfg());
    await later.autoStart();
    expect(later.status).toBe('off');
    dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(1);
    expect(later.status).toBe('on');
  });
});

describe('calibration buttons', () => {
  const geom: ScreenGeometry = { eyes: { x: 0.05, y: 0.02, z: 0 }, left: { x: -0.2, y: 0.02, z: 0 }, right: { x: 0.2, y: 0.02, z: 0 } };

  it('needs the camera and a face', async () => {
    const cam = new CameraGaze(cfg());
    const cal = new Calibrator(cam, () => geom);
    expect(await cal.eyeContact()).toMatch(/Turn the camera on/);
    expect(await cal.edge('left')).toMatch(/eye-contact/);
    await cam.start();
    const p = cal.eyeContact();
    await vi.advanceTimersByTimeAsync(1100);
    expect(await p).toMatch(/No face seen/);
    expect(cal.describe()).toMatch(/none/);
  });

  /** takes a calibration sample with the face at image column `cx` */
  async function sample(cam: CameraGaze, cx: number, run: () => Promise<string>) {
    await detect([face(cx)]);
    cam.update('idle', viewer);
    const p = run();
    for (let i = 0; i < 5; i++) {
      await detect([face(cx)], {}, 100);
      cam.update('idle', viewer);
    }
    await vi.advanceTimersByTimeAsync(600);
    return p;
  }

  it('fits the camera offset from eye contact, then the scale from both edges, and can reset', async () => {
    const cam = await started();
    const cal = new Calibrator(cam, () => geom);
    const changed = vi.fn();
    cal.onChange = changed;
    expect(await sample(cam, 0.5, () => cal.eyeContact())).toMatch(/^Calibrated/);
    expect(cam.debugView().cfg.offset.x).toBeCloseTo(0.05, 1);
    expect(loadCalibration()).toMatchObject({ offset: cam.debugView().cfg.offset });
    expect(cal.describe()).toMatch(/calibrated .*x 0\.\d+.*residual/);
    expect(await sample(cam, 0.5, () => cal.edge('right'))).toMatch(/left edge first/);
    expect(await sample(cam, 0.75, () => cal.edge('left'))).toMatch(/Got left/);
    expect(await sample(cam, 0.25, () => cal.edge('right'))).toMatch(/Scale fitted: face width/);
    expect(cam.debugView().cfg.faceWidthM).not.toBe(DEFAULT_CAMERA_CONFIG.faceWidthM);
    expect(cal.describe()).toMatch(/face \d/);
    expect(changed).toHaveBeenCalledTimes(2);
    cal.reset();
    expect(loadCalibration()).toBeNull();
    expect(cam.debugView().cfg.faceWidthM).toBe(DEFAULT_CAMERA_CONFIG.faceWidthM);
    expect(cam.debugView().cfg.offset).toEqual(DEFAULT_CAMERA_CONFIG.offset);
    // a sample that catches nothing
    cam.stop();
    await cam.start();
    const p = cal.eyeContact();
    await vi.advanceTimersByTimeAsync(1100);
    expect(await p).toMatch(/No face/);
  });
});

describe('camera debug window', () => {
  let ctx: ReturnType<typeof fakeContext>;
  beforeEach(() => {
    ctx = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx.ctx as never);
    HTMLElement.prototype.setPointerCapture = () => {};
  });

  async function open() {
    const cam = await started();
    const cal = new Calibrator(cam, () => ({ eyes: { x: 0, y: 0, z: 0 }, left: { x: -0.2, y: 0, z: 0 }, right: { x: 0.2, y: 0, z: 0 } }));
    const w = new CameraDebugWindow(cam, cal);
    const $ = <T extends Element = HTMLElement>(q: string) => w.el.querySelector(q) as unknown as T;
    return { cam, cal, w, $ };
  }

  it('is hidden until shown, then draws the picture, boxes, crosshair and stats', async () => {
    const { cam, w } = await open();
    w.draw();
    expect(ctx.calls).toHaveLength(0);
    w.visible = true;
    expect(w.visible).toBe(true);
    w.draw();
    expect(ctx.of('drawImage')).toHaveLength(1);
    expect(w.el.dataset.target).toBe('');
    await detect([face(0.3), face(0.7)]);
    for (let i = 0; i < 12; i++) {
      await detect([face(0.3), face(0.7)], { mouths: [mouth(0.3, i % 2 ? 0.08 : 0), mouth(0.7, 0)] });
      cam.update('hearing', viewer);
    }
    w.draw();
    expect(w.el.dataset.target).toBe('1');
    expect(w.el.dataset.speaker).toBe('1:mouth');
    expect(w.el.dataset.reason).toBe('speaker');
    expect(w.el.dataset.crosshair).toMatch(/^0\.\d+,0\.\d+$/);
    expect(ctx.of('strokeRect')).toHaveLength(2);
    expect(ctx.of('fillText').map((c) => c[1])).toEqual(expect.arrayContaining(['speaking', 'looking at #1: active speaker']));
    expect(w.el.querySelector('.stats')!.textContent).toMatch(/faces 2.*looking at #1.*m\n/);
    expect(w.el.querySelector('.cal')!.textContent).toContain('target off-axis');
    cam.stop();
    w.draw();
    expect(ctx.of('fillRect').length).toBeGreaterThan(0);
    const drawn = ctx.of('drawImage').length;
    cam.setConfig({ flipX: false });
    w.draw();
    expect(ctx.of('drawImage')).toHaveLength(drawn); // no video once stopped
  });

  it('tunes the mapping live with sliders and flip, and copies the kiosk URL', async () => {
    const { cam, $, w } = await open();
    const slide = (k: string, v: string) => {
      const i = $<HTMLInputElement>(`input[data-k="${k}"]`);
      i.value = v;
      i.dispatchEvent(new Event('input'));
      return (i.nextElementSibling as HTMLOutputElement).value;
    };
    expect(slide('hfovDeg', '75')).toBe('75°');
    expect(slide('x', '0.2')).toBe('0.20');
    expect(cam.debugView().cfg).toMatchObject({ hfovDeg: 75, offset: { x: 0.2 } });
    const flip = $<HTMLInputElement>('[data-flip]');
    flip.checked = false;
    flip.dispatchEvent(new Event('change'));
    expect(cam.debugView().cfg.flipX).toBe(false);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    $('[data-copy]').click();
    await vi.advanceTimersByTimeAsync(1);
    expect(w.el.dataset.query).toContain('camfov=75');
    expect(w.el.dataset.query).toContain('camflip=0');
    expect($('[data-copied]').textContent).toBe('copied');
    writeText.mockRejectedValueOnce(new Error('blocked'));
    $('[data-copy]').click();
    await vi.advanceTimersByTimeAsync(1);
    expect($('[data-copied]').textContent).toContain('camera=1');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    $('[data-copied]').textContent = '';
    $('[data-copy]').click();
    expect($('[data-copied]').textContent).toContain('camera=1');
  });

  it('runs the calibration buttons and reports their message', async () => {
    const { $, cal, w } = await open();
    const reset = vi.spyOn(cal, 'reset');
    vi.spyOn(cal, 'eyeContact').mockResolvedValue('eyes done');
    vi.spyOn(cal, 'edge').mockImplementation(async (side) => `${side} done`);
    w.visible = true;
    for (const [button, msg] of [['eyes', 'eyes done'], ['left', 'left done'], ['right', 'right done']] as const) {
      $(`[data-cal="${button}"]`).click();
      await vi.advanceTimersByTimeAsync(1);
      w.draw();
      expect($('.cal').textContent).toContain(msg);
    }
    $('[data-cal="reset"]').click();
    expect(reset).toHaveBeenCalled();
  });

  it('resizes, collapses and drags, and keeps itself on screen', async () => {
    const { $, w } = await open();
    $('[data-size="L"]').click();
    expect(w.el.style.width).toBe('480px');
    expect($('[data-size="L"]').getAttribute('aria-pressed')).toBe('true');
    $('[data-collapse]').click();
    expect(w.el.classList.contains('collapsed')).toBe(true);
    const header = $('header');
    const pointer = (el: Element, type: string, x: number, y: number) => el.dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }), { pointerId: 1 }));
    pointer(header, 'pointermove', 10, 10);
    pointer($('[data-size="S"]'), 'pointerdown', 0, 0);
    pointer(header, 'pointermove', 10, 10);
    expect(w.el.style.left).toBe('');
    pointer(header, 'pointerdown', 0, 0);
    pointer(header, 'pointermove', 30, 40);
    expect(w.el.style.left).toBe('30px');
    pointer(header, 'pointermove', 99999, -10);
    expect(w.el.style.left).toBe(`${innerWidth - 40}px`);
    expect(w.el.style.top).toBe('0px');
    pointer(header, 'pointerup', 0, 0);
    pointer(header, 'pointermove', 0, 0);
    expect(w.el.style.left).toBe(`${innerWidth - 40}px`);
    new CameraDebugWindow((await open()).cam, new Calibrator(await started(), () => null!));
    expect(document.querySelectorAll('#camdbg-css')).toHaveLength(1);
  });

  it('runs the covered picture preview only while the window is open and unfolded', async () => {
    const { $, w } = await open();
    const cover = { state: 'ready', error: '', load: vi.fn(), take: vi.fn(async () => ({ url: 'blob:x', width: 1, height: 1, ms: 1, gone: false, areas: [], discard: vi.fn() })) };
    w.attachCover(cover as unknown as FaceCover, () => ({ video: {} as ImageBitmapSource, recent: [] }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(cover.take).not.toHaveBeenCalled();
    w.visible = true;
    await vi.advanceTimersByTimeAsync(1);
    expect(cover.take).toHaveBeenCalledTimes(1);
    $('[data-collapse]').click();
    await vi.advanceTimersByTimeAsync(5000);
    expect(cover.take).toHaveBeenCalledTimes(1);
    w.visible = false;
  });

  it('shows the camera env controls and thumbnail', async () => {
    const { $, w } = await open();
    const env = {
      wanted: true,
      light: { opts: { strength: 0.75 }, setStrength: vi.fn(), wantThumb: false, thumb: null as unknown, stats: () => ({ updates: 4 }) },
      debugLine: () => 'camenv on',
    };
    w.attachEnv(env as unknown as CameraEnvControl);
    expect($('[data-env]').hidden).toBe(false);
    const k = $<HTMLInputElement>('[data-env-k]');
    k.value = '0.5';
    k.dispatchEvent(new Event('input'));
    expect(env.light.setStrength).toHaveBeenCalledWith(0.5);
    const on = $<HTMLInputElement>('[data-env-on]');
    on.checked = false;
    on.dispatchEvent(new Event('change'));
    expect(env.wanted).toBe(false);
    w.visible = true;
    env.light.thumb = {};
    w.draw();
    expect(env.light.wantThumb).toBe(true);
    expect(ctx.of('putImageData')).toHaveLength(1);
    expect($('pre.env').textContent).toBe('camenv on');
    expect(w.el.dataset.envUpdates).toBe('4');
  });
});

describe('gaze marker', () => {
  it('rings the gaze point in front of the eyes, and hides without a target', () => {
    const m = new GazeMarker();
    const eyes = [{ x: 0.03, y: 0.13, z: 0.08 }, { x: -0.03, y: 0.13, z: 0.08 }];
    m.update(eyes, { x: 0, y: 0.13, z: 1 }, { x: 0, y: 0.13, z: 1 });
    expect(m.group.visible).toBe(true);
    expect(m.group.children[0]!.position.z).toBeCloseTo(0.38);
    m.update(eyes.slice(0, 1), { x: 0, y: 0.13, z: 1 }, { x: 0, y: 0, z: 1 });
    expect(m.group.children.map((c) => c.visible)).toEqual([true, true, false]);
    m.update(eyes, null, { x: 0, y: 0, z: 1 });
    expect(m.group.visible).toBe(false);
  });
});

describe('calibration by voice (checked)', () => {
  const geom: ScreenGeometry = { eyes: { x: 0.05, y: 0.02, z: 0 }, left: { x: -0.2, y: 0.02, z: 0 }, right: { x: 0.2, y: 0.02, z: 0 }, screen: { width: 0.4, height: 0.25 } };
  const sampled = (patch: Array<Partial<FaceSample>>): Calibrator => {
    const cam = new CameraGaze(cfg());
    cam.sampleFaces = async () => patch.map((p) => ({ x: 0, y: -0.12, z: 0.6, faces: 1, ...p }));
    return new Calibrator(cam, () => geom);
  };
  const six = (p: Partial<FaceSample> = {}) => Array.from({ length: 6 }, () => p);

  beforeEach(() => localStorage.clear());

  it('saves a steady face that looks straight at the screen', async () => {
    const cal = sampled(six());
    expect(await cal.eyeContactChecked()).toBe('ok');
    expect(loadCalibration()!.offset.y).toBeCloseTo(0.14);
    expect(loadCalibration()!.residualDeg).toBeCloseTo(0);
  });

  it.each([
    ['nobody', [], 'no_face'],
    ['a glimpse', [{}, {}], 'no_face'],
    ['a moving face', [...six(), { x: 0.15 }], 'unsteady'],
    ['leaning in', [...six(), { z: 0.4 }], 'unsteady'],
    ['a turned head', six({ yaw: 0.4 }), 'unsteady'],
    ['two people', six({ faces: 2 }), 'unsteady'],
    ['a camera a metre to the side', six({ x: -1 }), 'kept'],
    ['a camera far below the screen', six({ y: 0.5 }), 'kept'],
  ])('keeps the old one for %s', async (_name, samples, result) => {
    expect(await sampled(samples).eyeContactChecked()).toBe(result);
    expect(loadCalibration()).toBeNull();
  });

  it('does not replace a good calibration with a much shakier one', async () => {
    expect(await sampled(six()).eyeContactChecked()).toBe('ok');
    const before = loadCalibration();
    const shaky = Array.from({ length: 6 }, (_, i) => ({ x: i % 2 ? 0.035 : -0.035 }));
    expect(await sampled(shaky).eyeContactChecked()).toBe('kept');
    expect(loadCalibration()).toEqual(before);
  });

  it('collects each detection with its yaw and how many faces there were', async () => {
    const cam = await started();
    await detect([face(0.5)]);
    cam.update('idle', viewer);
    const p = cam.sampleFaces(1000);
    for (let i = 0; i < 4; i++) {
      await detect([face(0.5)], {}, 100);
      cam.update('idle', viewer);
    }
    await vi.advanceTimersByTimeAsync(700);
    const got = await p;
    expect(got.length).toBeGreaterThanOrEqual(4);
    expect(got[0]).toMatchObject({ faces: 1 });
  });
});

describe('camera restarted while still starting', () => {
  it('leaves the newer start alone', async () => {
    const stops: Array<() => void> = [];
    const gum = vi.mocked(navigator.mediaDevices.getUserMedia);
    const real = gum.getMockImplementation()!;
    const cam = await started();
    cam.stop();
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const track = { stop: vi.fn(() => stops.length) };
    gum.mockImplementationOnce(async () => (await slow, { getTracks: () => [track] }) as unknown as MediaStream);
    gum.mockImplementation(real);
    const first = cam.start();
    cam.stop();
    const second = cam.start();
    release();
    await vi.advanceTimersByTimeAsync(10);
    await Promise.all([first, second]);
    expect(cam.status).toBe('on');
    expect(track.stop).toHaveBeenCalled();
  });
});
