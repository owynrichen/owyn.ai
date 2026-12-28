// Camera debug window (?debug=1, ?camdebug=1 or the panel's "Show camera debug"): the live camera image mirrored like
// a selfie, every face box with its track id and confidence, the current gaze target thick and labelled, the gaze
// point projected back onto the image (a crosshair: it should sit between the target's eyes), stats, and live
// calibration sliders with a "copy URL params" button for the kiosk. Drawn in the page only; nothing is sent anywhere.
import type { CameraGaze } from './camera';
import { cameraQuery, projectToImage } from './debug-math';
import { offAxisDeg } from './calibration';
import type { Calibrator } from './calibrate-flow';
import type { CameraEnvControl } from './env-control';
import { CoverPanel, type CoverSource } from './cover-panel';
import type { FaceCover } from '../vision';

const CSS = `
.camdbg[hidden] { display: none; }
.camdbg { display: flex; flex-direction: column; max-height: calc(100vh - 16px); position: fixed; left: 8px; bottom: 8px; width: 320px; z-index: 70; background: rgba(10, 12, 14, 0.88); color: #dfe; font: 11px/1.35 ui-monospace, Menlo, monospace; border-radius: 8px; box-shadow: 0 4px 18px rgba(0,0,0,.5); user-select: none; }
.camdbg header { flex-shrink: 0; display: flex; gap: 4px; align-items: center; padding: 4px 6px; cursor: move; background: rgba(255,255,255,.07); border-radius: 8px 8px 0 0; touch-action: none; }
.camdbg header b { flex: 1; font-weight: 600; }
.camdbg header button, .camdbg .row button { font: inherit; color: inherit; background: rgba(255,255,255,.12); border: 0; border-radius: 4px; padding: 1px 6px; cursor: pointer; }
.camdbg header button[aria-pressed="true"] { background: #2a6; }
.camdbg canvas { display: block; width: 100%; }
.camdbg .shot { position: relative; overflow: hidden; margin-top: 4px; }
.camdbg .shot img { display: block; width: 100%; cursor: crosshair; }
.camdbg .areas i { position: absolute; box-sizing: border-box; border: 1px solid; pointer-events: none; }
.camdbg .body { padding: 4px 6px 6px; min-height: 0; overflow-y: auto; }
.camdbg.collapsed .body { display: none; }
.camdbg pre { margin: 4px 0; white-space: pre-wrap; }
.camdbg label { display: grid; grid-template-columns: 44px 1fr 44px; gap: 4px; align-items: center; }
.camdbg input[type=range] { width: 100%; }
.camdbg canvas.envmap { width: 100%; image-rendering: pixelated; margin-top: 4px; }
.camdbg .row { display: flex; gap: 6px; align-items: center; margin-top: 4px; }
`;

const SIZES = { S: 220, M: 320, L: 480 } as const;
const COLOURS = { focus: '#ffd400', speaker: '#ff4fd8', asker: '#ff4fd8', share: '#b9f', glance: '#3cf', newcomer: '#ff8a00', none: '#fff' } as const;
const WHY = {
  focus: 'holding attention',
  speaker: 'active speaker',
  asker: 'answering whoever asked',
  share: 'sharing the answer with the group',
  glance: 'glance',
  newcomer: 'newcomer',
  none: '',
} as const;

export class CameraDebugWindow {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private stats: HTMLElement;
  private sliders: Record<'hfovDeg' | 'x' | 'y' | 'z', HTMLInputElement>;
  private flip: HTMLInputElement;

  constructor(
    private camera: CameraGaze,
    private calibrator: Calibrator,
  ) {
    if (!document.getElementById('camdbg-css')) {
      const st = Object.assign(document.createElement('style'), { id: 'camdbg-css', textContent: CSS });
      document.head.append(st);
    }
    const el = (this.el = document.createElement('section'));
    el.id = 'camera-debug';
    el.className = 'camdbg';
    el.hidden = true;
    el.setAttribute('aria-label', 'Camera debug');
    el.innerHTML = `
      <header><b>camera debug</b>${Object.keys(SIZES).map((k) => `<button data-size="${k}" aria-pressed="${k === 'M'}">${k}</button>`).join('')}<button data-collapse title="collapse">_</button></header>
      <canvas width="320" height="240"></canvas>
      <div class="body">
        <pre class="stats"></pre>
        <label>fov<input type="range" data-k="hfovDeg" min="30" max="130" step="1" /><output></output></label>
        <label>x m<input type="range" data-k="x" min="-1" max="1" step="0.01" /><output></output></label>
        <label>y m<input type="range" data-k="y" min="-1" max="1" step="0.01" /><output></output></label>
        <label>z m<input type="range" data-k="z" min="-1" max="1" step="0.01" /><output></output></label>
        <div class="row"><label style="display:flex;gap:4px"><input type="checkbox" data-flip />flip</label><button data-copy>copy URL params</button><span data-copied></span></div>
        <div class="row"><button data-cal="eyes">Calibrate: look at Owyn's eyes and click</button></div>
        <div class="row"><button data-cal="left">2-pt: face at window left edge</button><button data-cal="right">right edge</button><button data-cal="reset">reset</button></div>
        <pre class="cal"></pre>
        <div data-env hidden>
          <div class="row"><label style="display:flex;gap:4px"><input type="checkbox" data-env-on />camera lights the face</label></div>
          <label>light<input type="range" data-env-k min="0" max="1" step="0.05" /><output></output></label>
          <canvas class="envmap" width="64" height="32" title="camera environment (equirect; front of Owyn at 3/4 width)"></canvas>
          <pre class="env"></pre>
        </div>
      </div>`;
    document.body.append(el);
    this.canvas = el.querySelector('canvas')!;
    this.stats = el.querySelector('.stats')!;
    const s = (k: string) => el.querySelector<HTMLInputElement>(`input[data-k="${k}"]`)!;
    this.sliders = { hfovDeg: s('hfovDeg'), x: s('x'), y: s('y'), z: s('z') };
    this.flip = el.querySelector<HTMLInputElement>('input[data-flip]')!;
    this.syncControls();

    for (const [k, input] of Object.entries(this.sliders)) {
      input.addEventListener('input', () => {
        const v = Number(input.value);
        const cfg = this.camera.debugView().cfg;
        if (k === 'hfovDeg') this.camera.setConfig({ hfovDeg: v });
        else this.camera.setConfig({ offset: { ...cfg.offset, [k]: v } });
        this.syncControls();
      });
    }
    this.flip.addEventListener('change', () => this.camera.setConfig({ flipX: this.flip.checked }));
    el.querySelector('[data-copy]')!.addEventListener('click', () => {
      const q = '?' + cameraQuery(this.camera.debugView().cfg);
      const note = el.querySelector<HTMLElement>('[data-copied]')!;
      navigator.clipboard?.writeText(q).then(
        () => (note.textContent = 'copied'),
        () => (note.textContent = q),
      ) ?? (note.textContent = q);
      el.dataset.query = q;
    });
    const calNote = el.querySelector<HTMLElement>('.cal')!;
    el.querySelectorAll<HTMLButtonElement>('[data-cal]').forEach((b) =>
      b.addEventListener('click', async () => {
        const k = b.dataset.cal;
        if (k === 'reset') return this.calibrator.reset();
        calNote.dataset.msg = 'hold still...';
        calNote.dataset.msg = k === 'eyes' ? await this.calibrator.eyeContact() : await this.calibrator.edge(k as 'left' | 'right');
      }),
    );
    el.querySelectorAll<HTMLButtonElement>('[data-size]').forEach((b) =>
      b.addEventListener('click', () => {
        el.style.width = `${SIZES[b.dataset.size as keyof typeof SIZES]}px`;
        el.querySelectorAll('[data-size]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      }),
    );
    el.querySelector('[data-collapse]')!.addEventListener('click', () => {
      el.classList.toggle('collapsed');
      this.syncCover();
    });
    this.draggable(el.querySelector('header')!);
  }

  private env: CameraEnvControl | null = null;

  /** Adds the camera-lit environment's toggle, strength slider and env map thumbnail. */
  attachEnv(env: CameraEnvControl) {
    this.env = env;
    const box = this.el.querySelector<HTMLElement>('[data-env]')!;
    box.hidden = false;
    const on = box.querySelector<HTMLInputElement>('[data-env-on]')!;
    const k = box.querySelector<HTMLInputElement>('[data-env-k]')!;
    on.checked = env.wanted;
    k.value = String(env.light.opts.strength);
    (k.nextElementSibling as HTMLOutputElement).value = env.light.opts.strength.toFixed(2);
    on.addEventListener('change', () => (env.wanted = on.checked));
    k.addEventListener('input', () => {
      env.light.setStrength(Number(k.value));
      (k.nextElementSibling as HTMLOutputElement).value = Number(k.value).toFixed(2);
    });
  }

  private cover: CoverPanel | null = null;

  /** Adds the "what would be sent" panel (the `vision` setting). `slow`: a phone, so pictures come less often. */
  attachCover(cover: FaceCover, source: CoverSource, slow = false) {
    this.cover = new CoverPanel(cover, source, slow);
    this.el.querySelector('.body')!.append(this.cover.el);
    this.syncCover();
  }

  private syncCover() {
    if (this.cover) this.cover.active = this.visible && !this.el.classList.contains('collapsed');
  }

  private drawEnv() {
    const env = this.env;
    if (!env) return;
    env.light.wantThumb = this.visible;
    const c = this.el.querySelector<HTMLCanvasElement>('canvas.envmap')!;
    const img = env.light.thumb;
    if (img) c.getContext('2d')?.putImageData(img, 0, 0);
    this.el.dataset.envUpdates = String(env.light.stats().updates);
    this.el.querySelector<HTMLElement>('pre.env')!.textContent = env.debugLine();
  }

  private syncControls() {
    const cfg = this.camera.debugView().cfg;
    const vals = { hfovDeg: cfg.hfovDeg, x: cfg.offset.x, y: cfg.offset.y, z: cfg.offset.z };
    for (const [k, input] of Object.entries(this.sliders)) {
      const v = vals[k as keyof typeof vals];
      if (document.activeElement !== input) input.value = String(v);
      (input.nextElementSibling as HTMLOutputElement).value = k === 'hfovDeg' ? `${v.toFixed(0)}°` : v.toFixed(2);
    }
    this.flip.checked = cfg.flipX;
  }

  private draggable(handle: HTMLElement) {
    let from: { x: number; y: number; left: number; top: number } | null = null;
    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const r = this.el.getBoundingClientRect();
      from = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!from) return;
      const left = Math.min(innerWidth - 40, Math.max(0, from.left + e.clientX - from.x));
      const top = Math.min(innerHeight - 24, Math.max(0, from.top + e.clientY - from.y));
      Object.assign(this.el.style, { left: `${left}px`, top: `${top}px`, bottom: 'auto' });
    });
    const end = () => (from = null);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  set visible(v: boolean) {
    this.el.hidden = !v;
    this.syncCover();
  }
  get visible() {
    return !this.el.hidden;
  }

  /** Redraws the image, boxes, crosshair and stats (call a few times a second while visible). */
  draw() {
    if (this.el.hidden) return;
    const d = this.camera.debugView();
    const c = this.canvas;
    const W = (c.width = Math.round(this.el.clientWidth || 320));
    const H = (c.height = Math.round(W / d.aspect));
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    // mirrored like a selfie when flipX (the default), so boxes move the way the visitor does
    const mx = (u: number) => (d.cfg.flipX ? 1 - u : u) * W;
    ctx.save();
    if (d.cfg.flipX) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    if (d.video && d.video.readyState >= 2) ctx.drawImage(d.video, 0, 0, W, H);
    else {
      ctx.fillStyle = '#222';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();

    const target = d.attention.id;
    let targetText = 'no target (idle / pointer gaze)';
    let dist: number | null = null;
    ctx.font = '11px ui-monospace, Menlo, monospace';
    for (const t of d.tracks) {
      const b = t.box;
      const on = t.id === target;
      const colour = on ? COLOURS[d.attention.reason] : '#7f7';
      const x0 = Math.min(mx(b.x), mx(b.x + b.w));
      ctx.strokeStyle = colour;
      ctx.lineWidth = on ? 4 : 1;
      ctx.strokeRect(x0, b.y * H, b.w * W, b.h * H);
      const label = `#${t.id} ${(b.score * 100).toFixed(0)}%${on ? ' ' + d.attention.reason : ''}`;
      ctx.fillStyle = 'rgba(0,0,0,.6)';
      ctx.fillRect(x0, Math.max(0, b.y * H - 14), ctx.measureText(label).width + 6, 14);
      ctx.fillStyle = colour;
      ctx.fillText(label, x0 + 3, Math.max(11, b.y * H - 3));
      // mouth-activity meter under the box (only with 2+ faces and mouth samples); magenta = estimated speaker
      const act = d.activity.get(t.id);
      if (act !== undefined) {
        const y = Math.min(H - 6, (b.y + b.h) * H + 2);
        const talking = d.speaker.id === t.id && d.speaker.source === 'mouth';
        ctx.fillStyle = 'rgba(0,0,0,.6)';
        ctx.fillRect(x0, y, b.w * W, 5);
        ctx.fillStyle = talking ? '#ff4fd8' : '#7f7';
        ctx.fillRect(x0, y, b.w * W * act, 5);
        if (talking) ctx.fillText('speaking', x0, Math.min(H - 8, y + 16));
      }
      if (on) {
        const rel = { x: t.pos.x - d.cfg.offset.x, y: t.pos.y - d.cfg.offset.y, z: t.pos.z - d.cfg.offset.z };
        dist = Math.hypot(rel.x, rel.y, rel.z);
        targetText = `looking at #${t.id}: ${WHY[d.attention.reason]}`;
      }
    }
    this.el.dataset.target = target === null ? '' : String(target);
    this.el.dataset.reason = d.attention.reason;
    this.el.dataset.speaker = d.speaker.id === null ? '' : `${d.speaker.id}:${d.speaker.source}`;

    const p = d.headTarget && projectToImage(d.headTarget, d.viewer, d.aspect, d.cfg, d.eyes);
    this.el.dataset.crosshair = p ? `${p.u.toFixed(3)},${p.v.toFixed(3)}` : '';
    if (p) {
      const x = mx(p.u);
      const y = p.v * H;
      ctx.strokeStyle = '#f33';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 10, y);
      ctx.lineTo(x + 10, y);
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x, y + 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (target !== null) {
      ctx.fillStyle = 'rgba(0,0,0,.6)';
      ctx.fillRect(0, H - 16, ctx.measureText(targetText).width + 8, 16);
      ctx.fillStyle = COLOURS[d.attention.reason];
      ctx.fillText(targetText, 4, H - 4);
    }

    const s = this.camera.stats();
    const cfg = d.cfg;
    this.stats.textContent = [
      `${s.status}  det ${s.fps} fps  ${s.ms} ms/det  every ${s.interval} ms`,
      `faces ${s.faces}  ${targetText}${dist !== null ? `  ~${dist.toFixed(2)} m` : ''}`,
      `speaker ${s.speaker}  asker ${d.asker === null ? '-' : `#${d.asker}`}  mouths ${s.lmMs} ms`,
      `fov ${cfg.hfovDeg}  x ${cfg.offset.x}  y ${cfg.offset.y}  z ${cfg.offset.z}  flip ${cfg.flipX ? 1 : 0}`,
      'red crosshair = where the eyes aim',
    ].join('\n');
    // sanity: how far off straight-out-from-the-drawn-eyes the current target is (about 0° when you sit in front of the eyes)
    const tr = d.tracks.find((t) => t.id === target);
    const cal = this.el.querySelector<HTMLElement>('.cal')!;
    cal.textContent = [
      this.calibrator.describe(),
      `eyes on screen x ${d.eyes.x.toFixed(3)} y ${d.eyes.y.toFixed(3)} m  face ${(cfg.faceWidthM * 100).toFixed(1)} cm`,
      tr ? `target off-axis ${offAxisDeg(tr.pos, d.eyes).toFixed(1)}°` : 'target off-axis -',
      cal.dataset.msg ?? '',
    ].join('\n');
    this.syncControls();
    this.drawEnv();
  }
}
