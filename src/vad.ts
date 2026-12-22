// Energy-based voice activity detector over 20 ms frames: an adaptive noise floor, a start threshold relative to it
// (plus an absolute minimum), a minimum speech run to start and a silence hangover to end. No model, no download:
// good enough to start; a neural VAD (Silero via onnxruntime-web) can replace it behind the same interface.

export type VadOptions = {
  frameMs: number;
  /** speech must exceed noise * ratio and minRms */
  ratio: number;
  minRms: number;
  /** consecutive speech needed to start */
  startMs: number;
  /** silence needed to end */
  hangoverMs: number;
};

export const DEFAULT_VAD: VadOptions = { frameMs: 20, ratio: 3, minRms: 0.012, startMs: 120, hangoverMs: 700 };

export type VadEvent = 'start' | 'end' | null;

export class EnergyVad {
  noise = 0.005;
  speaking = false;
  private run = 0; // ms of consecutive voiced frames (or silent frames while speaking)
  o: VadOptions;

  constructor(o: Partial<VadOptions> = {}) {
    this.o = { ...DEFAULT_VAD, ...o };
  }

  /** Temporarily stricter (e.g. while Owyn is talking, so leftover echo doesn't trigger barge-in). */
  strict = false;

  threshold() {
    const k = this.strict ? 2.2 : 1;
    return Math.max(this.o.minRms * k, this.noise * this.o.ratio * k);
  }

  /** Feeds one frame's RMS (0..1); returns 'start' / 'end' on transitions. */
  push(rms: number): VadEvent {
    const voiced = rms > this.threshold();
    // the noise floor follows quiet frames quickly and loud ones very slowly
    if (!voiced) this.noise += (rms - this.noise) * (rms < this.noise ? 0.2 : 0.05);
    else this.noise += (rms - this.noise) * 0.002;
    this.noise = Math.min(Math.max(this.noise, 0.0005), 0.05);

    const startMs = this.strict ? this.o.startMs * 2 : this.o.startMs;
    if (!this.speaking) {
      this.run = voiced ? this.run + this.o.frameMs : 0;
      if (this.run >= startMs) {
        this.speaking = true;
        this.run = 0;
        return 'start';
      }
    } else {
      this.run = voiced ? 0 : this.run + this.o.frameMs;
      if (this.run >= this.o.hangoverMs) {
        this.speaking = false;
        this.run = 0;
        return 'end';
      }
    }
    return null;
  }

  reset() {
    this.speaking = false;
    this.run = 0;
  }
}

export function rms(frame: Int16Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    const v = frame[i]! / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / Math.max(1, frame.length));
}
