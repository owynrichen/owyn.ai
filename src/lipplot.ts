// ?debug=1 lip-sync plot: the last few seconds of the mouth weights applied to the head (by channel) and
// the audio loudness envelope on the same audible clock, plus the audio latency the player compensates for.
import type { VisemeWeights } from './lipsync';

const SECONDS = 3;
// one colour per channel, either rig: closure, tuck, jaw, rounding, spread, tongue
const COLORS: Record<string, string> = {
  viseme_PP: '#ff4d4d', lipClosed: '#ff4d4d', mouthRollLower: '#ff9f40', lipTuck: '#ff9f40', jawOpen: '#ffffff',
  mouthPucker: '#b84dff', mouthFunnel: '#4d79ff', lipRound: '#4d79ff', mouthStretchLeft: '#4dff88', lipSpread: '#4dff88',
  tongueOut: '#ff7ad9', tongueTipUp: '#ff7ad9',
};
const LEGEND: Array<[string, string]> = [['PP', '#ff4d4d'], ['FV', '#ff9f40'], ['jaw', '#ffffff'], ['pucker', '#b84dff'], ['round', '#4d79ff'], ['spread', '#4dff88'], ['tongue', '#ff7ad9']];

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
    for (const [k, col] of LEGEND) {
      c.fillStyle = col;
      c.fillText(k, lx, H - 12);
      lx += 80;
    }
    c.fillStyle = 'rgba(200,200,200,0.8)';
    c.fillText('env', lx, H - 12);
  }
}
