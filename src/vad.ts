// Voice activity detector over 20 ms frames. Energy mode: an adaptive noise floor, a start threshold relative to it
// (plus an absolute minimum), a minimum speech run to start and a silence hangover to end. Neural mode (when a speech
// probability comes with the frame, from Silero in src/silero.ts): the probability decides speech vs non-speech, with
// hysteresis (start above `prob`, keep going above `negProb`), and energy is only a loose pre-gate. Both share the
// hangover, the slow-talker extension and the stricter barge-in while Owyn is talking.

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
  /** neural mode: speech probability to start (and keep going: `negProb`), with energy above noise * gateRatio */
  prob: number;
  negProb: number;
  gateRatio: number;
  /** neural mode: consecutive speech needed to start */
  neuralStartMs: number;
  /** while Owyn is talking (barge-in): a confident probability held this long (neural), or 2x startMs (energy) */
  bargeProb: number;
  bargeMs: number;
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
  prob: 0.5,
  negProb: 0.35,
  gateRatio: 1.5,
  neuralStartMs: 80,
  bargeProb: 0.85,
  bargeMs: 200,
};

export type VadEvent = 'start' | 'end' | null;

export class EnergyVad {
  /** the last speech probability seen (neural mode), -1 in energy mode */
  lastProb = -1;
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

  /** Is this frame speech? Energy only, or (with a probability) the neural decision behind a loose energy gate. */
  voiced(rms: number, prob?: number): boolean {
    if (prob === undefined) return rms > this.threshold();
    // while Owyn talks his leaked voice *is* speech to the model: only speech louder than the echo can barge in
    if (this.strict && !this.speaking) return prob >= this.o.bargeProb && rms > this.threshold();
    const gate = rms > Math.max(this.o.minRms * 0.25, this.noise * this.o.gateRatio);
    return gate && prob >= (this.speaking ? this.o.negProb : this.o.prob);
  }

  /** Feeds one frame's RMS (0..1) and, in neural mode, its speech probability; returns 'start' / 'end' on transitions. */
  push(rms: number, prob?: number): VadEvent {
    this.lastProb = prob ?? -1;
    const voiced = this.voiced(rms, prob);
    // the noise floor follows quiet frames quickly and loud ones very slowly (while strict, Owyn's echo counts as
    // quiet, so the barge-in bar rises with it)
    const loud = rms > this.threshold();
    if (!loud) this.noise += (rms - this.noise) * (rms < this.noise ? 0.2 : 0.05);
    else this.noise += (rms - this.noise) * 0.002;
    this.noise = Math.min(Math.max(this.noise, 0.0005), 0.05);

    const neural = prob !== undefined;
    const startMs = this.strict ? (neural ? this.o.bargeMs : this.o.startMs * 2) : neural ? this.o.neuralStartMs : this.o.startMs;
    if (!this.speaking) {
      // barge-in (neural): a leaky count, so one dip below the high bar inside a word doesn't restart it
      const leaky = neural && this.strict;
      this.run = voiced ? this.run + this.o.frameMs : leaky ? Math.max(0, this.run - 2 * this.o.frameMs) : 0;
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

  /** ms of non-speech since the last speech frame while an utterance is open (0 when the last frame was speech). */
  get silentMs(): number {
    return this.speaking ? this.run : 0;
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
