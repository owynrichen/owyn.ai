// Camera look-at: finds faces in the webcam image, on this device, and turns them into a gaze target for
// `avatar.lookAt`. Off until the visitor turns it on (hidden panel toggle) or the page has ?camera=1 (installation).
// Frames never leave the browser: a hidden <video> is downscaled to an ImageBitmap and handed to a worker
// (detector.worker.ts); only face boxes come back. Detection runs at <= maxFps, slows down when the device can't
// keep up, and pauses while the tab is hidden.
import type { Vec3 } from '../gaze';
import type { ConvState } from '../state';
import type { CameraConfig } from './config';
import { faceToScreenSpace, screenToHead, type FaceBox } from './mapping';
import { AttentionPolicy, FaceTracker, type Attention } from './attention';
import type { WorkerIn, WorkerOut } from './detector.worker';

export type CameraStatus = 'off' | 'starting' | 'on' | 'denied' | 'error';

export type CameraStats = { status: CameraStatus; fps: number; ms: number; faces: number; target: string; interval: number };

const now = () => performance.now() / 1000;

export class CameraGaze {
  status: CameraStatus = 'off';
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private timer = 0;
  private busy = false;
  private interval: number;
  private tracker = new FaceTracker();
  private policy = new AttentionPolicy();
  private aspect = 4 / 3;
  private lastBoxes: FaceBox[] = [];
  private fps = 0;
  private ms = 0;
  private lastFaceAt = 0;
  private viewer: Vec3 = { x: 0, y: 0, z: 0 };
  private headTarget: Vec3 | null = null;
  /** where the avatar's eyes are drawn on the physical screen, metres from its centre (see eyesOnScreen) */
  eyes: Vec3 = { x: 0, y: 0, z: 0 };
  private sampling: Vec3[] | null = null;
  private current: Attention = { target: null, id: null, reason: 'none' };
  /** called whenever the status changes (indicator, toggle) */
  onStatus: (s: CameraStatus) => void = () => {};

  constructor(private cfg: CameraConfig) {
    this.interval = 1000 / cfg.maxFps;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTimeout(this.timer);
      else if (this.status === 'on') this.schedule(0);
    });
  }

  get active() {
    return this.status === 'on' || this.status === 'starting';
  }

  private setStatus(s: CameraStatus) {
    this.status = s;
    this.onStatus(s);
  }

  private initWorker() {
    this.ready ??= new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' });
      this.worker = w;
      w.onmessage = (e: MessageEvent<WorkerOut>) => {
        const m = e.data;
        if (m.type === 'ready') resolve();
        else if (m.type === 'error') {
          if (this.status === 'starting') reject(new Error(m.message));
          console.warn('camera:', m.message);
          this.busy = false;
        } else this.onFaces(m.faces, m.ms);
      };
      w.onerror = (e) => reject(new Error(e.message));
      w.postMessage({ type: 'init', base: `${import.meta.env.BASE_URL}camera/` } satisfies WorkerIn);
    });
    return this.ready;
  }

  /** Asks for the camera (the permission prompt) and starts detecting. Resolves to the resulting status. */
  async start(): Promise<CameraStatus> {
    if (this.active) return this.status;
    this.setStatus('starting');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera API');
      const [stream] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }),
        this.initWorker(),
      ]);
      if (this.status !== 'starting') {
        stream.getTracks().forEach((t) => t.stop());
        return this.status;
      }
      this.stream = stream;
      const v = (this.video ??= Object.assign(document.createElement('video'), { muted: true, playsInline: true }));
      v.srcObject = stream;
      await v.play();
      this.aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3;
      this.setStatus('on');
      this.schedule(0);
    } catch (err) {
      this.stopStream();
      const name = (err as Error)?.name;
      this.setStatus(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error');
      console.warn('camera:', err);
    }
    return this.status;
  }

  stop() {
    this.stopStream();
    this.tracker.tracks = [];
    this.lastBoxes = [];
    this.current = { target: null, id: null, reason: 'none' };
    this.headTarget = null;
    this.setStatus('off');
  }

  private stopStream() {
    clearTimeout(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (this.status === 'on' && !document.hidden) this.timer = window.setTimeout(() => void this.grab(), ms);
  }

  private sentAt = 0;
  private async grab() {
    const v = this.video;
    if (this.status !== 'on' || !v || !this.worker || v.readyState < 2) return this.schedule(this.interval);
    if (this.busy) return this.schedule(this.interval / 2);
    this.busy = true;
    this.sentAt = performance.now();
    try {
      this.aspect = v.videoWidth / v.videoHeight || this.aspect;
      const w = this.cfg.frameWidth;
      const bitmap = await createImageBitmap(v, { resizeWidth: w, resizeHeight: Math.round(w / this.aspect), resizeQuality: 'low' });
      this.worker.postMessage({ type: 'frame', bitmap, ts: performance.now() } satisfies WorkerIn, [bitmap]);
    } catch {
      this.busy = false;
    }
    this.schedule(this.interval);
  }

  private onFaces(faces: FaceBox[], ms: number) {
    this.busy = false;
    const round = performance.now() - this.sentAt;
    this.ms += (ms - this.ms) * 0.2;
    // adaptive rate: back off when a detection takes most of the frame budget, recover slowly
    const min = 1000 / this.cfg.maxFps;
    this.interval = round > this.interval * 0.7 ? Math.min(250, this.interval * 1.25) : Math.max(min, this.interval * 0.95);
    const t = now();
    if (this.lastFaceAt) this.fps += (1 / Math.max(1e-3, t - this.lastFaceAt) - this.fps) * 0.2;
    this.lastFaceAt = t;
    this.lastBoxes = faces;
    this.tracker.update(t, faces.map((box) => ({ box, pos: faceToScreenSpace(box, this.aspect, this.cfg) })));
    const tr = this.sampling && this.tracker.tracks.find((x) => x.id === this.current.id);
    if (tr) {
      const o = this.cfg.offset;
      this.sampling!.push({ x: tr.pos.x - o.x, y: tr.pos.y - o.y, z: tr.pos.z - o.z });
    }
  }

  /**
   * Per frame: who to look at, as a head-space point (null = nobody there). `viewer` is the avatar's "straight at
   * you" point (the screen centre).
   */
  update(state: ConvState, viewer: Vec3): Vec3 | null {
    if (this.status !== 'on') return null;
    // drop faces that haven't been confirmed lately (also covers a stalled detector)
    const t = now();
    this.tracker.tracks = this.tracker.tracks.filter((tr) => t - tr.lastSeen <= 0.8);
    this.current = this.policy.pick(t, this.tracker.tracks, { state });
    this.viewer = viewer;
    this.headTarget = this.current.target && screenToHead(this.current.target, viewer, this.cfg, this.eyes);
    return this.headTarget;
  }

  /** Attract mode: the current face tracks (ids, boxes; nothing else). */
  tracks() {
    return this.tracker.tracks;
  }

  /** Attract mode: hold attention on track `id` (the person being greeted). */
  preferTrack(id: number) {
    if (this.tracker.tracks.some((t) => t.id === id)) this.policy.prefer(id, now());
  }

  stats(): CameraStats {
    const p = this.current.target;
    return {
      status: this.status,
      fps: Math.round(this.fps * 10) / 10,
      ms: Math.round(this.ms * 10) / 10,
      faces: this.tracker.tracks.length,
      target: this.current.id === null || !p ? '-' : `#${this.current.id} ${this.current.reason} (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) m`,
      interval: Math.round(this.interval),
    };
  }

  /**
   * Debug window only: the live video and what the tracker/attention see. The video element never leaves the page.
   */
  debugView() {
    return {
      video: this.status === 'on' ? this.video : null,
      aspect: this.aspect,
      cfg: this.cfg,
      boxes: this.lastBoxes,
      tracks: this.tracker.tracks,
      attention: this.current,
      viewer: this.viewer,
      eyes: this.eyes,
      headTarget: this.headTarget,
    };
  }

  /** The current target's position relative to the camera (metres), averaged over `ms`; null if nobody was seen. */
  async sampleTarget(ms = 1000): Promise<Vec3 | null> {
    this.sampling = [];
    await new Promise((r) => setTimeout(r, ms));
    const s = this.sampling;
    this.sampling = null;
    if (!s.length) return null;
    const sum = s.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y, z: a.z + p.z }), { x: 0, y: 0, z: 0 });
    return { x: sum.x / s.length, y: sum.y / s.length, z: sum.z / s.length };
  }

  /** Live calibration from the debug window: new mapping values apply from the next detection. */
  setConfig(patch: Partial<Pick<CameraConfig, 'hfovDeg' | 'offset' | 'flipX' | 'faceWidthM'>>) {
    Object.assign(this.cfg, patch);
  }

  /**
   * ?camera=1: start now if the camera is already allowed, otherwise on the first user gesture (the first-run tap).
   * iOS Safari (and some Chrome setups) refuse or silently drop getUserMedia without a gesture when the permission
   * isn't granted yet. Without the Permissions API, try once and fall back to the gesture if that fails.
   */
  async autoStart(): Promise<void> {
    let state: string | null = null;
    try {
      state = (await navigator.permissions?.query({ name: 'camera' as PermissionName }))?.state ?? null;
    } catch {
      state = null; // Firefox/older Safari don't know the 'camera' permission name
    }
    if (state === 'denied') return void this.setStatus('denied');
    if (state === 'granted') return void this.start();
    if (state === null && (await this.start()) === 'on') return;
    if (this.status !== 'off' && this.status !== 'denied' && this.status !== 'error') return;
    if (state === null) this.setStatus('off');
    const go = () => {
      removeEventListener('pointerup', go, true);
      removeEventListener('keydown', go, true);
      if (!this.active) void this.start();
    };
    addEventListener('pointerup', go, true);
    addEventListener('keydown', go, true);
  }
}
