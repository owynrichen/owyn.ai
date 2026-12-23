// Voice input controller: turns 20 ms mic frames into utterances on the session protocol (binary PCM16 frames, then
// audio.end, or audio.cancel for a false start). Hands-free mode uses the VAD; push-to-talk uses press/release.
// Independent of the browser audio APIs so it can be unit-tested.
import { EnergyVad, rms, type VadOptions } from './vad';
import { MAX_UTTERANCE_SECONDS } from '../shared/protocol';

export type VoiceMode = 'off' | 'ptt' | 'handsfree';

export type VoiceOptions = {
  sendAudio(pcm: ArrayBuffer): boolean;
  /** returns false when the utterance could not be sent (e.g. disconnected) */
  sendEnd(): boolean | void;
  sendCancel(): void;
  /** the visitor started talking (barge-in point) */
  onSpeechStart(): void;
  /** the utterance ended; `sent` is false when it was too short and cancelled */
  onSpeechEnd(sent: boolean): void;
  /** STT metering hook: audio seconds of each utterance sent */
  /** `seconds` sent (STT billing), `speechSeconds` of it actual speech (without preroll and hangover) */
  onUtterance?(seconds: number, speechSeconds: number): void;
  frameMs?: number;
  maxSeconds?: number;
  minSpeechMs?: number;
  prerollMs?: number;
  vad?: Partial<VadOptions>;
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

  constructor(private o: VoiceOptions) {
    this.frameMs = o.frameMs ?? 20;
    this.maxMs = Math.min(o.maxSeconds ?? 12, MAX_UTTERANCE_SECONDS) * 1000;
    this.minMs = o.minSpeechMs ?? 250;
    this.prerollFrames = Math.round((o.prerollMs ?? 300) / this.frameMs);
    this.vad = new EnergyVad({ frameMs: this.frameMs, ...o.vad });
  }

  get listening() {
    return this.capturing;
  }

  setMode(m: VoiceMode) {
    if (this.capturing) this.finish(m === 'off');
    this.mode = m;
    this.vad.reset();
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
    const ev = this.mode === 'handsfree' ? this.vad.push(this.level) : null;
    if (this.capturing) {
      this.send(pcm);
      this.elapsed += this.frameMs;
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
    this.lastEndpointMs = trailingSilenceMs;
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
