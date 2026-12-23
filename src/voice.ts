// Voice input controller: turns 20 ms mic frames into utterances on the session protocol (binary PCM16 frames, then
// audio.end, or audio.cancel for a false start). Hands-free mode uses the VAD; push-to-talk uses press/release.
// Independent of the browser audio APIs so it can be unit-tested.
import { EnergyVad, rms, type VadOptions } from './vad';
import { MAX_UTTERANCE_SECONDS } from '../shared/protocol';

export type VoiceMode = 'off' | 'ptt' | 'handsfree';

/**
 * A speech-probability source (Silero in a worker, src/silero-client.ts) fed the same 16 kHz frames. It scores in
 * windows of its own size, asynchronously, and reports each window's probability with the stream position (samples
 * fed so far) it covers up to. `failed` = use the energy VAD.
 */
export interface SpeechScorer {
  feed(pcm: Int16Array): void;
  reset(): void;
  readonly ready: boolean;
  readonly failed: boolean;
  onScore: ((prob: number, endSample: number) => void) | null;
}

// frames waiting for their probability before the VAD falls back to the last one seen (a stalled worker)
const MAX_PENDING = 8;

export type VoiceOptions = {
  sendAudio(pcm: ArrayBuffer): boolean;
  /** returns false when the utterance could not be sent (e.g. disconnected) */
  sendEnd(): boolean | void;
  sendCancel(): void;
  /** the visitor started talking (barge-in point) */
  onSpeechStart(): void;
  /** the utterance ended; `sent` is false when it was too short and cancelled */
  onSpeechEnd(sent: boolean): void;
  /**
   * Hands-free: the speech energy dropped for `pauseMs` (a provisional end of speech, well before the hangover or the
   * server's end of turn); `at` is when the last speech frame arrived. `onSpeechResume` takes it back.
   */
  onSpeechPause?(at: number): void;
  onSpeechResume?(): void;
  /** STT metering hook: audio seconds of each utterance sent */
  /** `seconds` sent (STT billing), `speechSeconds` of it actual speech (without preroll and hangover) */
  onUtterance?(seconds: number, speechSeconds: number): void;
  frameMs?: number;
  maxSeconds?: number;
  minSpeechMs?: number;
  prerollMs?: number;
  /** silence before onSpeechPause (ms) */
  pauseMs?: number;
  vad?: Partial<VadOptions>;
  /** clock (ms), performance.now by default */
  now?: () => number;
};

export class VoiceInput {
  mode: VoiceMode = 'off';
  level = 0;
  readonly vad: EnergyVad;
  private capturing = false;
  private elapsed = 0;
  private prerollMs = 0;
  private preroll: Int16Array[] = [];
  private frameMs: number;
  private maxMs: number;
  private minMs: number;
  private prerollFrames: number;
  /** silence (ms) the VAD waited before ending the last hands-free utterance; 0 for push-to-talk */
  lastEndpointMs = 0;
  /** total seconds sent this page load (STT cost counter) */
  sentSeconds = 0;
  private scorer: SpeechScorer | null = null;
  private pending: { pcm: Int16Array; rms: number; end: number; at: number }[] = [];
  /** silence (ms) before a provisional pause (onSpeechPause) */
  pauseMs: number;
  private paused = false;
  private lastVoicedAt = 0;
  /**
   * When the visitor really stopped talking in the last utterance (clock ms): the arrival of its last speech frame
   * (hands-free), or the release (push-to-talk). Filler timing and the turn trace are measured from here.
   */
  lastSpeechEndAt = 0;
  private now: () => number;
  private fed = 0;
  private prob = 0;
  /** frames decided on a stale probability because the scorer fell behind (debug) */
  stale = 0;

  constructor(private o: VoiceOptions) {
    this.frameMs = o.frameMs ?? 20;
    this.maxMs = Math.min(o.maxSeconds ?? 12, MAX_UTTERANCE_SECONDS) * 1000;
    this.minMs = o.minSpeechMs ?? 250;
    this.prerollFrames = Math.round((o.prerollMs ?? 300) / this.frameMs);
    this.vad = new EnergyVad({ frameMs: this.frameMs, ...o.vad });
    this.pauseMs = o.pauseMs ?? 160;
    this.now = o.now ?? (() => performance.now());
  }

  get listening() {
    return this.capturing;
  }

  setMode(m: VoiceMode) {
    if (this.capturing) this.finish(m === 'off');
    this.flush();
    this.mode = m;
    this.vad.reset();
    this.scorer?.reset();
    this.fed = 0;
  }

  /** Neural VAD on (a scorer) or off (null: energy only). */
  setScorer(s: SpeechScorer | null) {
    this.flush();
    if (this.scorer) this.scorer.onScore = null;
    this.scorer = s;
    this.fed = 0;
    if (s) {
      s.reset();
      s.onScore = (p, end) => this.scored(p, end);
    }
  }

  /** Which VAD decides right now. */
  get vadKind(): 'silero' | 'energy' {
    return this.scorer?.ready && !this.scorer.failed ? 'silero' : 'energy';
  }

  private scored(p: number, end: number) {
    this.prob = p;
    while (this.pending.length && this.pending[0]!.end <= end) {
      const f = this.pending.shift()!;
      this.process(f.pcm, f.rms, p, f.at);
    }
  }

  /** Decides the queued frames now (mode change, scorer swap, or a stalled scorer). */
  private flush() {
    const neural = this.vadKind === 'silero';
    for (const f of this.pending.splice(0)) this.process(f.pcm, f.rms, neural ? this.prob : undefined, f.at);
  }

  /** Stricter VAD while Owyn is talking, so his own voice leaking past echo cancellation doesn't interrupt him. */
  set ownerSpeaking(v: boolean) {
    this.vad.strict = v;
  }

  pttDown() {
    if (this.mode === 'ptt' && !this.capturing) this.begin();
  }

  pttUp() {
    if (this.mode === 'ptt' && this.capturing) this.finish(false);
  }

  /**
   * The server ended the utterance (streaming STT end of turn, `input.endpoint`): stop sending and acknowledge with
   * audio.end, even if the VAD would have called it too short (the server is already answering it).
   */
  endpoint() {
    if (this.capturing) this.finish(false, 0, true);
  }

  /** Cancels the utterance in progress (e.g. the visitor pressed stop). */
  cancel() {
    if (this.capturing) this.finish(true);
  }

  frame(pcm: Int16Array) {
    this.level = rms(pcm);
    if (this.mode === 'off') return;
    const s = this.scorer;
    if (this.mode === 'handsfree' && s?.ready && !s.failed) {
      this.fed += pcm.length;
      this.pending.push({ pcm, rms: this.level, end: this.fed, at: this.now() });
      s.feed(pcm);
      while (this.pending.length > MAX_PENDING) {
        const f = this.pending.shift()!;
        this.stale++;
        this.process(f.pcm, f.rms, this.prob, f.at);
      }
      return;
    }
    if (this.pending.length) this.flush();
    this.process(pcm, this.level, undefined, this.now());
  }

  /** `at`: when the frame arrived (clock ms), so a neural VAD's lag doesn't shift the end of speech. */
  private process(pcm: Int16Array, level: number, prob: number | undefined, at: number) {
    if (this.mode === 'off') return;
    const ev = this.mode === 'handsfree' ? this.vad.push(level, prob) : null;
    if (this.capturing) {
      this.send(pcm);
      this.elapsed += this.frameMs;
      if (this.mode === 'handsfree' && ev !== 'end') {
        const silent = this.vad.silentMs;
        if (silent === 0) {
          this.lastVoicedAt = at;
          if (this.paused) {
            this.paused = false;
            this.o.onSpeechResume?.();
          }
        } else if (!this.paused && silent >= this.pauseMs) {
          this.paused = true;
          this.o.onSpeechPause?.(this.lastVoicedAt);
        }
      }
      if (ev === 'end' || this.elapsed >= this.maxMs) this.finish(false, ev === 'end' ? this.vad.lastHangoverMs : 0);
      return;
    }
    this.preroll.push(pcm);
    if (this.preroll.length > this.prerollFrames) this.preroll.shift();
    if (ev === 'start') this.begin();
  }

  private begin() {
    this.capturing = true;
    this.elapsed = 0;
    this.paused = false;
    this.lastVoicedAt = this.now();
    this.o.onSpeechStart();
    for (const f of this.preroll) {
      this.send(f);
      this.elapsed += this.frameMs;
    }
    this.prerollMs = this.preroll.length * this.frameMs;
    this.preroll = [];
  }

  private send(pcm: Int16Array) {
    this.o.sendAudio(pcm.slice().buffer);
  }

  /** `trailingSilenceMs` is the VAD hangover, which doesn't count as speech. */
  private finish(cancel: boolean, trailingSilenceMs = 0, force = false) {
    this.capturing = false;
    this.paused = false;
    this.lastEndpointMs = trailingSilenceMs;
    this.lastSpeechEndAt = this.mode === 'handsfree' ? this.lastVoicedAt : this.now();
    if (this.mode === 'handsfree') this.vad.reset();
    const speechMs = this.elapsed - trailingSilenceMs - this.prerollMs;
    if (cancel || (speechMs < this.minMs && !force)) {
      this.o.sendCancel();
      this.o.onSpeechEnd(false);
      return;
    }
    if (this.o.sendEnd() === false) {
      this.o.onSpeechEnd(false);
      return;
    }
    this.sentSeconds += this.elapsed / 1000;
    this.o.onUtterance?.(this.elapsed / 1000, speechMs / 1000);
    this.o.onSpeechEnd(true);
  }
}
