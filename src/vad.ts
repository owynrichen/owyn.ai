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
  /**
   * Slow-talker safeguard: wait this much longer when the utterance looks unfinished, i.e. it is shorter than
   * `minPhraseMs` of speech ("so...", "um"), or its last voiced 200 ms were still at least `tailRatio` of the
   * utterance's mean loudness (sentences usually trail off; a mid-phrase pause often doesn't). 0 = off.
   */
  extendMs: number;
  minPhraseMs: number;
  tailRatio: number;
};

export const DEFAULT_VAD: VadOptions = {
  frameMs: 20,
  ratio: 3,
  minRms: 0.012,
  startMs: 120,
  hangoverMs: 500,
  extendMs: 200,
  minPhraseMs: 600,
  tailRatio: 0.8,
};

export type VadEvent = 'start' | 'end' | null;

export class EnergyVad {
  noise = 0.005;
  speaking = false;
  private run = 0; // ms of consecutive voiced frames (or silent frames while speaking)
  private voicedMs = 0;
  private voicedSum = 0;
  private tail: number[] = [];
  /** the silence that ended the last utterance (hangoverMs, or more when extended) */
  lastHangoverMs = 0;
  /** utterances ended after an extended wait (for the debug overlay) */
  extended = 0;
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
        this.voicedMs = this.run;
        this.voicedSum = rms * (this.run / this.o.frameMs);
        this.tail = [rms];
        this.run = 0;
        return 'start';
      }
    } else {
      if (voiced) {
        this.run = 0;
        this.voicedMs += this.o.frameMs;
        this.voicedSum += rms;
        this.tail.push(rms);
        if (this.tail.length > 200 / this.o.frameMs) this.tail.shift();
      } else this.run += this.o.frameMs;
      if (this.run >= this.o.hangoverMs && (this.run >= this.o.hangoverMs + this.o.extendMs || !this.unfinished())) {
        if (this.run > this.o.hangoverMs) this.extended++;
        this.lastHangoverMs = this.run;
        this.speaking = false;
        this.run = 0;
        return 'end';
      }
    }
    return null;
  }

  /** Does the utterance so far look mid-phrase (see `extendMs`)? */
  unfinished(): boolean {
    if (this.o.extendMs <= 0) return false;
    if (this.voicedMs < this.o.minPhraseMs) return true;
    const mean = this.voicedSum / Math.max(1, this.voicedMs / this.o.frameMs);
    const tail = this.tail.reduce((a, b) => a + b, 0) / Math.max(1, this.tail.length);
    return tail >= mean * this.o.tailRatio;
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
