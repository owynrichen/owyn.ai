// ?debug=1 lip-sync plot: the last few seconds of the mouth weights applied to the head (top visemes, jawOpen) and
// the audio loudness envelope on the same audible clock, plus the audio latency the player compensates for.
import type { VisemeWeights } from './lipsync';

const SECONDS = 3;
const COLORS: Record<string, string> = {
  viseme_PP: '#ff4d4d', viseme_FF: '#ff9f40', viseme_aa: '#4dd2ff', viseme_O: '#4d79ff', viseme_U: '#b84dff',
  viseme_E: '#4dff88', viseme_I: '#c8ff4d', jawOpen: '#ffffff',
};

export class LipPlot {
  readonly canvas = document.createElement('canvas');
  private rows: Array<{ t: number; w: VisemeWeights; env: number | null }> = [];
  private label = '';

  constructor(parent: HTMLElement) {
    Object.assign(this.canvas.style, {
      position: 'fixed', left: '8px', bottom: '8px', width: '360px', height: '120px', zIndex: '50',
      background: 'rgba(0,0,0,0.55)', pointerEvents: 'none', borderRadius: '4px',
    });
    this.canvas.width = 720;
    this.canvas.height = 240;
    parent.appendChild(this.canvas);
  }

  push(now: number, w: VisemeWeights, env: number | null, label: string) {
    this.rows.push({ t: now, w, env });
    while (this.rows.length && this.rows[0]!.t < now - SECONDS) this.rows.shift();
    this.label = label;
  }

  draw() {
    const c = this.canvas.getContext('2d');
    if (!c || !this.rows.length) return;
    const { width: W, height: H } = this.canvas;
    c.clearRect(0, 0, W, H);
    const t1 = this.rows.at(-1)!.t;
    const x = (t: number) => W - ((t1 - t) / SECONDS) * W;
    const y = (v: number) => H - 8 - v * (H - 40);
    const line = (get: (r: (typeof this.rows)[0]) => number | null, color: string, width = 2) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      let pen = false;
      for (const r of this.rows) {
        const v = get(r);
        if (v === null) {
          pen = false;
          continue;
        }
        if (pen) c.lineTo(x(r.t), y(v));
        else c.moveTo(x(r.t), y(v));
        pen = true;
      }
      c.stroke();
    };
    // envelope as a filled grey band
    line((r) => r.env, 'rgba(200,200,200,0.5)', 6);
    const keys = new Set<string>();
    for (const r of this.rows) for (const k of Object.keys(r.w)) keys.add(k);
    for (const k of keys) line((r) => r.w[k] ?? 0, COLORS[k] ?? 'rgba(255,255,255,0.35)', k === 'jawOpen' ? 1 : 2);
    c.fillStyle = '#fff';
    c.font = '20px monospace';
    c.fillText(this.label, 8, 24);
    c.font = '16px monospace';
    let lx = 8;
    for (const [k, col] of Object.entries(COLORS)) {
      c.fillStyle = col;
      c.fillText(k.replace('viseme_', ''), lx, H - 12 + 0);
      lx += 60;
    }
    c.fillStyle = 'rgba(200,200,200,0.8)';
    c.fillText('env', lx, H - 12);
  }
}
