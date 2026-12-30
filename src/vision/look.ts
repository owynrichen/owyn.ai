// "What do you see?" on the page (docs/architecture/vision-spec.md, sections 2 to 4): the server's request, the notice,
// the camera, the covered preview, and one approved picture out. The picture sent is the bytes on screen; every other way
// out discards it. Nothing here is logged or kept.
import type { ClientMessage, ServerMessage, VisionCancelReason } from '../../shared/protocol';
import type { Box } from './boxes';
import { coversOf } from './covers';
import { TOO_DARK, CoverError, type CoveredPicture, type FaceCover } from './cover';
import { openPictureCamera } from './frame';
import { LookDialog } from './look-dialog';

/** Time to decide about a picture on screen; any touch or key starts it again. */
export const CHOICE_S = 20;
/** Give up this long before the server would, so a last-second "send" isn't refused. */
const MARGIN_MS = 3000;
const COUNTDOWN_S = 3;
/** Looking takes about 3 s; after this the label says it is still going. */
export const SLOW_MS = 4000;
/** The server gives up after 8 s. If it says nothing at all for this long, stop waiting. */
export const SILENT_MS = 15_000;
const DELETED_MS = 5000;

export const SAY = {
  none: 'No picture was sent.',
  late: "Time's up, so no picture was sent. Ask again whenever you like.",
  offline: 'The connection dropped, so no picture was sent.',
  lost: "The connection dropped. That picture is gone and won't be sent again.",
  refused: "Owyn didn't look at that picture, and it's gone. Ask again in a little while.",
  silent: "No answer about that picture. Ask again?",
  unchecked: "The picture couldn't be checked for faces, so there isn't one. Nothing was sent.",
} as const;

export type LookHost = {
  send(m: ClientMessage): boolean;
  /** the look-at's camera, while that is on */
  live(): { video: ImageBitmapSource; recent: readonly Box[] } | null;
  /** a turn is running: the server would refuse a picture */
  busy(): boolean;
  /** a picture went, or he will say why there is none: his turn starts */
  answering(): void;
  /** the server took no turn for the picture */
  refused(): void;
  /** the dialog opened or closed: he doesn't listen meanwhile */
  opened(open: boolean): void;
  shutter(): void;
  /** the camera is open for this picture */
  camera(on: boolean): void;
  noCamera(denied: boolean): void;
  /** what is happening to the picture, next to the AI label; '' = nothing */
  indicate(text: string): void;
  say(text: string): void;
};

class NoCamera extends Error {
  constructor(readonly denied: boolean) {
    super('no camera');
  }
}

export class LookFlow {
  private id = '';
  private noticed = false;
  /** bumped whenever what is in flight must not be shown any more */
  private run = 0;
  private cam: { video: HTMLVideoElement; close(): void } | null = null;
  private pic: CoveredPicture | null = null;
  private tapping = false;
  private failures = 0;
  /** what to tell the server if the visitor gives up now, when it isn't their choice */
  private because: VisionCancelReason | null = null;
  private expiry = 0;
  private choice = 0;
  private left = 0;
  private sentId = '';
  private sentTimer = 0;
  private dialog: LookDialog;

  constructor(
    root: HTMLElement,
    private cover: FaceCover,
    private host: LookHost,
    private openCamera: typeof openPictureCamera = openPictureCamera,
  ) {
    this.dialog = new LookDialog(root, {
      take: () => {
        this.noticed = true;
        void this.take();
      },
      send: () => this.send(),
      cancel: () => this.cancel('declined'),
      tap: (x, y) => void this.tap(x, y),
      active: () => {
        if (this.choice) this.left = CHOICE_S;
      },
    });
  }

  /** The dialog is open. */
  get open() {
    return !!this.id;
  }

  /** The server's messages about pictures. */
  message(m: Extract<ServerMessage, { type: 'vision.request' | 'vision.status' }>) {
    if (m.type === 'vision.request') this.request(m.id, m.expiresMs);
    else this.status(m.id, m.state);
  }

  private request(id: string, expiresMs: number) {
    if (this.id) this.close();
    this.id = id;
    this.failures = 0;
    this.expiry = window.setTimeout(() => this.cancel('timeout'), Math.max(0, expiresMs - MARGIN_MS));
    this.host.opened(true);
    this.dialog.open();
    // the models load while the visitor reads; take() reports what went wrong
    if (this.cover.state !== 'ready') this.cover.load().catch(() => {});
    if (this.noticed) void this.take();
    else this.dialog.notice();
  }

  /** Camera, countdown, one frame, covered. */
  private async take() {
    const run = ++this.run;
    const stale = () => run !== this.run;
    this.dropPicture();
    this.because = null;
    this.dialog.wait();
    try {
      if (!this.host.live()) {
        const cam = await this.openCamera().catch((err: Error) => {
          throw new NoCamera(err?.name === 'NotAllowedError' || err?.name === 'SecurityError');
        });
        if (stale()) return cam.close();
        this.cam = cam;
        this.host.camera(true);
      }
      if (this.cover.state !== 'ready') await this.cover.load();
      // time to get ready, and for a camera just opened to adjust to the light
      for (let s = COUNTDOWN_S; s > 0; s--) {
        if (stale()) return;
        this.dialog.count(s);
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (stale()) return;
      const frame = this.cam ? { video: this.cam.video, recent: [] } : this.host.live();
      if (!frame) throw new NoCamera(false);
      this.host.shutter();
      const pic = await this.cover.take(frame.video, frame.recent);
      if (stale()) return pic.discard();
      this.closeCamera();
      this.pic = pic;
      await this.show(pic, stale);
    } catch (err) {
      if (!stale()) this.failed(err);
    }
  }

  private async show(pic: CoveredPicture, stale: () => boolean) {
    await this.dialog.preview(pic);
    if (stale()) return;
    this.dialog.ready(pic);
    this.wait();
  }

  private async tap(x: number, y: number) {
    const pic = this.pic;
    if (!pic || this.tapping) return;
    const run = this.run;
    const stale = () => run !== this.run;
    this.tapping = true;
    this.stopWaiting();
    try {
      await pic.cover(x, y);
      if (!stale()) await this.show(pic, stale);
    } catch (err) {
      if (!stale()) this.failed(err);
    } finally {
      this.tapping = false;
    }
  }

  private failed(err: unknown) {
    this.run++;
    this.closeCamera();
    this.dropPicture();
    if (err instanceof NoCamera) {
      this.host.noCamera(err.denied);
      return this.cancel('no_camera');
    }
    if (err instanceof CoverError && err.reason === 'too-dark') this.dialog.problem(TOO_DARK);
    else {
      this.because = 'no_detector';
      if (++this.failures > 1) return this.cancel('no_detector');
      this.dialog.problem(SAY.unchecked);
    }
    this.wait();
  }

  /** Counts down to giving up, visibly. */
  private wait() {
    this.stopWaiting();
    this.left = CHOICE_S;
    this.dialog.left(this.left);
    this.choice = window.setInterval(() => {
      this.dialog.left(--this.left);
      if (this.left <= 0) this.cancel('timeout');
    }, 1000);
  }
  private stopWaiting() {
    clearInterval(this.choice);
    this.choice = 0;
  }

  private send() {
    const { pic, id } = this;
    if (!pic || this.tapping || this.host.busy()) return;
    let jpeg: Uint8Array;
    // before approve(), which ends the picture
    const covers = coversOf(pic.areas);
    try {
      jpeg = pic.approve(this.dialog.shown);
    } catch (err) {
      return this.failed(err);
    }
    const ok = this.host.send({ type: 'vision.frame', id, mime: 'image/jpeg', data: base64(jpeg), shown: [], covers });
    jpeg.fill(0);
    this.close();
    if (!ok) return this.host.say(SAY.offline);
    this.sentId = id;
    this.host.indicate('Picture sent');
    this.host.answering();
    this.later(SILENT_MS, () => this.silent());
  }

  private later(ms: number, run: () => void) {
    clearTimeout(this.sentTimer);
    this.sentTimer = window.setTimeout(run, ms);
  }

  private silent() {
    this.sentId = '';
    this.host.indicate('');
    this.host.say(SAY.silent);
    this.host.refused();
  }

  private status(id: string, state: 'received' | 'deleted' | 'refused') {
    if (!this.sentId || id !== this.sentId) return;
    if (state === 'received') {
      this.host.indicate('Picture sent, looking');
      return this.later(SLOW_MS, () => {
        this.host.indicate('Picture sent, still looking');
        this.later(SILENT_MS, () => this.silent());
      });
    }
    clearTimeout(this.sentTimer);
    this.sentId = '';
    if (state === 'refused') {
      this.host.indicate('');
      this.host.say(SAY.refused);
      return this.host.refused();
    }
    this.host.indicate('Picture deleted');
    this.later(DELETED_MS, () => this.host.indicate(''));
  }

  /** No picture for this request. */
  cancel(reason: VisionCancelReason) {
    if (!this.id) return;
    const { id } = this;
    const why = this.because ?? reason;
    this.close();
    const ok = this.host.send({ type: 'vision.cancel', id, reason: why });
    if (why === 'no_camera' || why === 'no_detector') {
      // he says so himself; on screen too, as he may be silent (no audio left today)
      if (ok) this.host.answering();
      if (why === 'no_detector') this.host.say(SAY.unchecked);
    } else this.host.say(why === 'timeout' ? SAY.late : SAY.none);
  }

  /** The connection is gone, and the server's side with it. Returns what to tell the visitor, if a picture was involved. */
  lost(): string | null {
    const say = this.id ? SAY.offline : this.sentId ? SAY.lost : null;
    if (this.id) this.close();
    if (this.sentId) {
      clearTimeout(this.sentTimer);
      this.sentId = '';
      this.host.indicate('');
    }
    return say;
  }

  private close() {
    this.run++;
    this.id = '';
    this.because = null;
    clearTimeout(this.expiry);
    this.closeCamera();
    this.dropPicture();
    this.dialog.close();
    this.host.opened(false);
  }

  private closeCamera() {
    if (!this.cam) return;
    this.cam.close();
    this.cam = null;
    this.host.camera(false);
  }

  private dropPicture() {
    this.stopWaiting();
    this.pic?.discard();
    this.pic = null;
  }
}

function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
