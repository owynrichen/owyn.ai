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
import { SpeakerEstimator } from './speaker';
import type { Expression, Mouth, WorkerIn, WorkerOut } from './detector.worker';
import type { FaceReading } from './mirror';

export type CameraStatus = 'off' | 'starting' | 'on' | 'denied' | 'error';

/** One detection of the person looked at: where (relative to the camera), head yaw (0 = facing it) and faces in view. */
export type FaceSample = Vec3 & { yaw?: number; faces: number };

export type CameraStats = { status: CameraStatus; fps: number; ms: number; faces: number; target: string; interval: number; lmMs: number; speaker: string };

const now = () => performance.now() / 1000;

export class CameraGaze {
  status: CameraStatus = 'off';
  private stream: MediaStream | null = null;
  /** bumped by every start and stop, so a start that was overtaken leaves the newer one alone */
  private runs = 0;
  private video: HTMLVideoElement | null = null;
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private timer = 0;
  private busy = false;
  private interval: number;
  private tracker = new FaceTracker();
  private policy = new AttentionPolicy();
  readonly speaker = new SpeakerEstimator();
  private mouthAt = 0;
  private mirrorAt = 0;
  private lmMs = 0;
  private speech = false;
  private aspect = 4 / 3;
  private lastBoxes: FaceBox[] = [];
  private fps = 0;
  private ms = 0;
  private lastFaceAt = 0;
  /** boxes of the last second, for the face covering (src/vision) */
  private recent: Array<{ at: number; faces: FaceBox[] }> = [];
  private viewer: Vec3 = { x: 0, y: 0, z: 0 };
  private headTarget: Vec3 | null = null;
  /** where the avatar's eyes are drawn on the physical screen, metres from its centre (see eyesOnScreen) */
  eyes: Vec3 = { x: 0, y: 0, z: 0 };
  private sampling: FaceSample[] | null = null;
  private current: Attention = { target: null, id: null, reason: 'none' };
  /** mirror mode: also read the watched face's expression, at up to the detection rate */
  mirroring = false;
  onExpression: (r: FaceReading, flipX: boolean) => void = () => {};
  /** called whenever the status changes (indicator, toggle) */
  onStatus: (s: CameraStatus) => void = () => {};

  constructor(private cfg: CameraConfig) {
    this.tune();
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
        } else this.onFaces(m.faces, m.ms, m.mouths, m.lmMs, m.expressions);
      };
      w.onerror = (e) => reject(new Error(e.message));
      w.postMessage({ type: 'init', base: `${import.meta.env.BASE_URL}camera/` } satisfies WorkerIn);
    });
    return this.ready;
  }

  /** Asks for the camera (the permission prompt) and starts detecting. Resolves to the resulting status. */
  async start(): Promise<CameraStatus> {
    if (this.active) return this.status;
    const run = ++this.runs;
    this.setStatus('starting');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera API');
      const [stream] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }),
        this.initWorker(),
      ]);
      if (run !== this.runs) {
        stream.getTracks().forEach((t) => t.stop());
        return this.status;
      }
      this.stream = stream;
      const v = (this.video ??= Object.assign(document.createElement('video'), { muted: true, playsInline: true }));
      v.srcObject = stream;
      await v.play();
      if (run !== this.runs) return this.status;
      this.aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3;
      this.setStatus('on');
      this.schedule(0);
    } catch (err) {
      if (run !== this.runs) return this.status;
      this.stopStream();
      const name = (err as Error)?.name;
      this.setStatus(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error');
      console.warn('camera:', err);
    }
    return this.status;
  }

  stop() {
    this.runs++;
    this.stopStream();
    this.tracker.tracks = [];
    this.speaker.update(now(), [], false);
    this.lastBoxes = [];
    this.recent = [];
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
      // mouth movement only with 2+ faces, at mouthFps, on a larger frame (mouths are small at 320 px)
      const t = performance.now();
      const mouths = this.cfg.mouthFps > 0 && this.tracker.tracks.length > 1 && t - this.mouthAt >= 1000 / this.cfg.mouthFps - 20;
      if (mouths) this.mouthAt = t;
      // at the detection rate if the device keeps up, else at most half the time, so finding faces isn't starved
      const mirror = this.mirroring && t - this.mirrorAt >= Math.max(1000 / this.cfg.maxFps - 20, 2 * this.lmMs);
      if (mirror) this.mirrorAt = t;
      const w = mouths ? Math.max(480, this.cfg.frameWidth) : this.cfg.frameWidth;
      const bitmap = await createImageBitmap(v, { resizeWidth: w, resizeHeight: Math.round(w / this.aspect), resizeQuality: mouths || mirror ? 'medium' : 'low' });
      this.worker.postMessage({ type: 'frame', bitmap, ts: performance.now(), mouths, ...(mirror ? { mirror } : {}) } satisfies WorkerIn, [bitmap]);
    } catch {
      this.busy = false;
    }
    this.schedule(this.interval);
  }

  private onFaces(faces: FaceBox[], ms: number, mouths?: Mouth[], lmMs?: number, expressions?: Expression[]) {
    this.busy = false;
    if (lmMs !== undefined) this.lmMs += (lmMs - this.lmMs) * 0.2;
    const round = performance.now() - this.sentAt;
    this.ms += (ms - this.ms) * 0.2;
    // adaptive rate: back off when a detection takes most of the frame budget, recover slowly
    const min = 1000 / this.cfg.maxFps;
    // (mirror frames carry the landmarker and are paced on their own, in grab)
    if (!this.mirroring || lmMs === undefined) this.interval = round > this.interval * 0.7 ? Math.min(250, this.interval * 1.25) : Math.max(min, this.interval * 0.95);
    const t = now();
    if (this.lastFaceAt) this.fps += (1 / Math.max(1e-3, t - this.lastFaceAt) - this.fps) * 0.2;
    this.lastFaceAt = t;
    this.lastBoxes = faces;
    this.recent = [...this.recent.filter((r) => t - r.at <= 1), { at: t, faces }];
    this.tracker.update(t, faces.map((box) => ({ box, pos: faceToScreenSpace(box, this.aspect, this.cfg) })));
    if (mouths) this.addMouths(t, mouths);
    if (expressions && this.mirroring) this.addExpressions(expressions);
    const tr = this.sampling && this.tracker.tracks.find((x) => x.id === this.current.id);
    if (tr) {
      const o = this.cfg.offset;
      this.sampling!.push({ x: tr.pos.x - o.x, y: tr.pos.y - o.y, z: tr.pos.z - o.z, yaw: tr.box.yaw, faces: faces.length });
    }
  }

  /** Matches landmarked mouths to tracks (nearest box centre, inside the box) and feeds the speaker estimate. */
  addMouths(t: number, mouths: Mouth[]) {
    for (const m of mouths) {
      let best: { id: number; d: number } | null = null;
      for (const tr of this.tracker.tracks) {
        const b = tr.box;
        const d = Math.hypot(m.cx - (b.x + b.w / 2), m.cy - (b.y + b.h / 2));
        if (d < Math.max(b.w, b.h) * 0.6 && (!best || d < best.d)) best = { id: tr.id, d };
      }
      if (best) this.speaker.mouth(t, best.id, m.open);
    }
  }

  /** Passes on the expression of the person looked at (else the closest face). */
  addExpressions(faces: Expression[]) {
    const tracks = this.tracker.tracks;
    const track = tracks.find((t) => t.id === this.current.id) ?? [...tracks].sort((a, b) => b.box.w - a.box.w)[0];
    if (!track) return;
    const b = track.box;
    let best: { e: Expression; d: number } | null = null;
    for (const e of faces) {
      const d = Math.hypot(e.cx - (b.x + b.w / 2), e.cy - (b.y + b.h / 2));
      if (d < Math.max(b.w, b.h) * 0.6 && (!best || d < best.d)) best = { e, d };
    }
    if (best) this.onExpression(best.e, this.cfg.flipX);
  }

  /** Applies the speaker and attention tuning from the config. */
  private tune() {
    this.speaker.o = { ...this.speaker.o, switchS: this.cfg.speakerSwitchMs / 1000 };
    Object.assign(this.policy.o, { phraseS: this.cfg.phraseS, quietGlance: this.cfg.quietGlance, maxYaw: this.cfg.maxYaw });
  }

  /** How many people are in view and facing the screen (for the server's presence hint; no identities). */
  people(): number {
    return this.tracker.tracks.filter((t) => t.box.yaw === undefined || Math.abs(t.box.yaw) <= this.cfg.maxYaw).length;
  }

  /**
   * Per frame: who to look at, as a head-space point (null = nobody there). `viewer` is the avatar's "straight at
   * you" point (the screen centre).
   */
  update(state: ConvState, viewer: Vec3, speech = state === 'hearing'): Vec3 | null {
    if (this.status !== 'on') return null;
    // drop faces that haven't been confirmed lately (also covers a stalled detector)
    const t = now();
    this.tracker.tracks = this.tracker.tracks.filter((tr) => t - tr.lastSeen <= 0.8);
    this.speech = speech;
    const sp = this.speaker.update(t, this.tracker.tracks.map((tr) => ({ id: tr.id, w: tr.box.w })), speech);
    this.current = this.policy.pick(t, this.tracker.tracks, { state, speaker: sp });
    this.viewer = viewer;
    this.headTarget = this.current.target && screenToHead(this.current.target, viewer, this.cfg, this.eyes);
    return this.headTarget;
  }

  /** Attract mode: the current face tracks (ids, boxes; nothing else). */
  tracks() {
    return this.tracker.tracks;
  }

  /**
   * For one covered picture (src/vision/cover.ts): the live video and every face seen in the last second, 0..1. Null
   * while look-at is off; openPictureCamera (src/vision/frame.ts) is for that.
   */
  forPicture(): { video: HTMLVideoElement; recent: FaceBox[] } | null {
    if (this.status !== 'on' || !this.video) return null;
    return { video: this.video, recent: this.recent.filter((r) => now() - r.at <= 1).flatMap((r) => r.faces) };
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
      lmMs: Math.round(this.lmMs * 10) / 10,
      speaker: this.speaker.current.id === null ? '-' : `#${this.speaker.current.id} (${this.speaker.current.source}${this.speaker.current.source === 'mouth' ? ` ${Math.round(this.speaker.current.confidence * 100)}%` : ''})${this.speech ? ' speech' : ''}`,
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
      speaker: this.speaker.current,
      activity: this.speaker.activity,
      asker: this.policy.asker,
      viewer: this.viewer,
      eyes: this.eyes,
      headTarget: this.headTarget,
    };
  }

  /** The current target's detections over `ms`, each relative to the camera (metres). */
  async sampleFaces(ms = 1000): Promise<FaceSample[]> {
    const into: FaceSample[] = (this.sampling = []);
    await new Promise((r) => setTimeout(r, ms));
    this.sampling = null;
    return into;
  }

  /** The current target's position relative to the camera (metres), averaged over `ms`; null if nobody was seen. */
  async sampleTarget(ms = 1000): Promise<Vec3 | null> {
    const s = await this.sampleFaces(ms);
    if (!s.length) return null;
    const sum = s.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y, z: a.z + p.z }), { x: 0, y: 0, z: 0 });
    return { x: sum.x / s.length, y: sum.y / s.length, z: sum.z / s.length };
  }

  /** Live calibration from the debug window: new mapping values apply from the next detection. */
  setConfig(patch: Partial<Pick<CameraConfig, 'hfovDeg' | 'offset' | 'flipX' | 'faceWidthM' | 'mouthFps' | 'speakerSwitchMs' | 'phraseS' | 'quietGlance' | 'maxYaw'>>) {
    Object.assign(this.cfg, patch);
    this.tune();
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
