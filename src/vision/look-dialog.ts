// The dialog of src/vision/look.ts: first-use notice, countdown, covered preview, and what went wrong. The rest of the
// page can't be reached while it is open; the AI label, with its camera and picture indicators, stays in view.
import type { CoveredPicture } from './cover';

export type LookActions = {
  take(): void;
  send(): void;
  cancel(): void;
  /** cover a spot, 0..1 in the picture */
  tap(x: number, y: number): void;
  /** the visitor is doing something */
  active(): void;
};

const NOTICE = `
  <p>This takes one picture. <strong>Your device covers every face first</strong>. If you then press send, the picture and a list of where the
  covers are go to Cloudflare's AI service, which describes the people and things in it so Owyn can answer. We don't store the picture, and
  nobody is identified.</p>
  <p>Covering can miss a face, so check the picture before you send it, and keep cards, letters and screens out of it.</p>
  <p>More under "Your data", in About.</p>`;
const STEP = 0.05;

type Action = { label: string; run(): void; main?: boolean; off?: boolean };

export class LookDialog {
  private el: HTMLElement;
  private title: HTMLElement;
  private text: HTMLElement;
  private shot: HTMLElement;
  private img: HTMLImageElement;
  private marker: HTMLElement;
  private note: HTMLElement;
  private clock: HTMLElement;
  private actions: HTMLElement;
  private at = { x: 0.5, y: 0.5 };
  private before: Element | null = null;
  /** URL of the picture that is really on screen, once it is */
  shown = '';

  constructor(
    private root: HTMLElement,
    private on: LookActions,
  ) {
    const el = (this.el = document.createElement('div'));
    el.id = 'look';
    el.className = 'look';
    el.hidden = true;
    el.innerHTML = `
      <div class="look-card" role="dialog" aria-modal="true" aria-labelledby="look-title" aria-describedby="look-text">
        <h2 id="look-title" tabindex="-1"></h2>
        <div id="look-text"></div>
        <div class="look-shot" role="application" tabindex="0" hidden
          aria-label="The picture. Arrow keys move a marker, Enter covers the spot under it.">
          <img alt="The picture as it would be sent, with faces covered" draggable="false" /><i class="look-marker" aria-hidden="true"></i>
        </div>
        <p class="look-note" role="status"></p>
        <p class="look-clock" aria-hidden="true"></p>
        <div class="look-actions"></div>
      </div>`;
    const $ = <T extends HTMLElement>(q: string) => el.querySelector<T>(q)!;
    this.title = $('h2');
    this.text = $('#look-text');
    this.shot = $('.look-shot');
    this.img = $<HTMLImageElement>('img');
    this.marker = $('.look-marker');
    this.note = $('.look-note');
    this.clock = $('.look-clock');
    this.actions = $('.look-actions');
    root.append(el);

    this.shot.addEventListener('click', (e) => {
      const r = this.img.getBoundingClientRect();
      if (this.shown && r.width && r.height) this.on.tap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    });
    this.shot.addEventListener('keydown', (e) => this.mark(e));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.on.cancel();
      this.on.active();
      // the page's own keys (push to talk, the panel) don't apply here
      e.stopPropagation();
    });
    el.addEventListener('pointerdown', () => this.on.active());
  }

  open() {
    this.before = document.activeElement;
    // everything but the messages, which screen readers still need
    for (const x of this.root.children) if (x !== this.el && x.id !== 'toast') x.toggleAttribute('inert', true);
    this.el.hidden = false;
  }

  close() {
    this.clear();
    this.el.hidden = true;
    for (const x of this.root.children) x.toggleAttribute('inert', false);
    if (this.before instanceof HTMLElement && this.before.isConnected) this.before.focus({ preventScroll: true });
    this.before = null;
  }

  notice() {
    this.stage('Let Owyn look?', NOTICE, [
      { label: 'Take a picture', run: this.on.take, main: true },
      { label: 'No thanks', run: this.on.cancel },
    ]);
  }

  /** The camera or the detectors are starting. */
  wait() {
    this.stage('Getting ready', '<p>Owyn is about to take one picture. He isn\'t listening while this is open.</p>', [{ label: 'Cancel', run: this.on.cancel }]);
  }

  count(s: number) {
    this.title.textContent = `Taking a picture in ${s}`;
    // said once, not every second
    if (!this.note.textContent) this.note.textContent = `Taking a picture in ${s} seconds.`;
  }

  /** Puts the picture on screen; `ready` lets the visitor act on it. Rejects if it can't be shown. */
  async preview(pic: CoveredPicture) {
    this.shown = '';
    if (this.shot.hidden) {
      this.stage('Is every face covered?', '<p>This is exactly the picture that will be sent, with a list of where the covers are. Tap anything else you want covered.</p>', this.choices(true));
      this.shot.hidden = false;
      this.at = { x: 0.5, y: 0.5 };
      this.place();
    }
    this.img.src = pic.url;
    await this.img.decode();
  }

  ready(pic: CoveredPicture) {
    this.shown = pic.url;
    const n = pic.areas.length;
    this.note.textContent = n ? `${n} ${n === 1 ? 'spot' : 'spots'} covered.` : 'No face was found, so nothing is covered. If you can see one, tap it.';
    // in place, so the keyboard stays where it is
    for (const b of this.actions.querySelectorAll('button')) b.disabled = false;
  }

  problem(text: string) {
    this.stage('No picture', '<p></p>', [
      { label: 'Try again', run: this.on.take, main: true },
      { label: 'Cancel', run: this.on.cancel },
    ]);
    this.text.firstElementChild!.textContent = text;
  }

  /** Seconds left to decide. */
  left(s: number) {
    this.clock.textContent = `Closes by itself in ${s} s`;
    if (s === 10) this.note.textContent = 'Closes by itself in 10 seconds. Press any key for more time.';
  }

  private choices(off: boolean): Action[] {
    return [
      { label: 'Send this picture', run: this.on.send, main: true, off },
      { label: 'Retake', run: this.on.take },
      { label: 'Cancel', run: this.on.cancel },
    ];
  }

  private stage(title: string, html: string, actions: Action[]) {
    this.clear();
    this.title.textContent = title;
    this.text.innerHTML = html;
    this.actions.replaceChildren(
      ...actions.map((a) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = a.label;
        b.className = a.main ? 'main' : '';
        b.disabled = !!a.off;
        b.addEventListener('click', () => a.run());
        return b;
      }),
    );
    // the heading, never a button: a key still held down must not take or send a picture
    this.title.focus({ preventScroll: true });
  }

  private clear() {
    this.shown = '';
    this.shot.hidden = true;
    this.img.removeAttribute('src');
    this.note.textContent = this.clock.textContent = '';
  }

  private mark(e: KeyboardEvent) {
    const step = e.shiftKey ? STEP / 5 : STEP;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (move) {
      this.at = { x: clamp(this.at.x + move[0]!), y: clamp(this.at.y + move[1]!) };
      this.place();
      this.note.textContent = `Marker ${Math.round(this.at.x * 100)}% across, ${Math.round(this.at.y * 100)}% down.`;
    } else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && this.shown) this.on.tap(this.at.x, this.at.y);
    else return;
    e.preventDefault();
  }

  private place() {
    this.marker.style.left = `${this.at.x * 100}%`;
    this.marker.style.top = `${this.at.y * 100}%`;
  }
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
