// Plays a turn's streamed PCM16 audio gaplessly on the Web Audio clock and turns the timed viseme track (or, when an
// engine sends none, the audio amplitude) into mouth weights for the avatar.
import type { Viseme } from '../shared/protocol';
import { DEFAULT_LIPSYNC, Envelope, envelopeOf, lipWeights, type LipSyncOptions, type VisemeWeights } from './lipsync';

export type { VisemeWeights } from './lipsync';
// a filler with this little left (seconds) finishes before the reply starts: cutting a phrase mid-word sounds worse
// than the reply starting a moment later, and the visitor is already hearing Owyn
const FINISH = 2.5;
const FADE = 0.12; // otherwise it fades out over this long
const MP3_DELAY = 0.025; // decoder priming silence at the start of a decoded MP3 clip

export class SpeechPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gain: GainNode | null = null;
  private sampleRate = 24000;
  private turnStart = 0; // AudioContext time of the turn's first sample
  private nextTime = 0; // where the next chunk is scheduled
  private sources: AudioBufferSourceNode[] = [];
  private track: Viseme[] = [];
  private env: Envelope | null = null;
  /** coarticulation and timing knobs (src/lipsync.ts) */
  lip: LipSyncOptions = { ...DEFAULT_LIPSYNC };
  private level = new Float32Array(1024);
  /** seconds of buffer before the first sample plays, to absorb network jitter (PLAYER_LEAD_MS) */
  lead = 0.08;
  /** ms from the turn's first audio frame arriving to its first sample playing (lead, or a filler finishing) */
  firstSampleDelayMs = 0;
  private active = false; // false after stop(), so frames still in flight from an interrupted turn are dropped
  private filler: { src: AudioBufferSourceNode; gain: GainNode; start: number; end: number; track: Viseme[]; env: Envelope } | null = null;

  /** Must be called from a user gesture at least once (browser autoplay rules). */
  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.analyser).connect(this.ctx.destination);
    }
    void this.ctx.resume();
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** 0..1 */
  setVolume(v: number) {
    if (this.gain) this.gain.gain.value = Math.max(0, Math.min(1, v));
    this.volume = v;
  }
  private volume = 1;

  /** Starts a new turn's audio (audio.start). */
  begin(sampleRate: number) {
    this.stopTurn();
    this.sampleRate = sampleRate;
    this.track = [];
    this.env = new Envelope(sampleRate);
    this.turnStart = 0;
    this.active = true;
  }

  addVisemes(items: Viseme[]) {
    if (!this.active) return;
    this.track.push(...items);
    // pieces may arrive slightly out of order (a held word, the end-of-sentence silence)
    if (items.length) this.track.sort((a, b) => a.t - b.t);
  }

  addAudio(pcm: ArrayBuffer) {
    const ctx = this.ctx;
    if (!ctx || !this.gain || !this.active || pcm.byteLength < 2) return;
    const view = new Int16Array(pcm, 0, pcm.byteLength >> 1);
    const buf = ctx.createBuffer(1, view.length, this.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < view.length; i++) ch[i] = view[i]! / 32768;
    this.env?.add(ch);
    if (!this.turnStart) {
      this.turnStart = this.nextTime = this.handOff(ctx.currentTime + this.lead);
      this.firstSampleDelayMs = Math.round((this.turnStart - ctx.currentTime) * 1000);
    }
    // if the network fell behind, re-anchor; the viseme clock shifts with it
    if (this.nextTime < ctx.currentTime) {
      const gap = ctx.currentTime + 0.02 - this.nextTime;
      this.nextTime += gap;
      this.turnStart += gap;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gain);
    src.start(this.nextTime);
    src.onended = () => (this.sources = this.sources.filter((s) => s !== src));
    this.sources.push(src);
    this.nextTime += buf.duration;
  }

  get playing() {
    return !!this.ctx && this.turnStart > 0 && this.ctx.currentTime < this.nextTime;
  }

  /** Plays a pre-baked filler clip with its viseme track (replacing any filler still playing). */
  playFiller(buf: AudioBuffer, track: Viseme[]) {
    const ctx = this.ctx;
    if (!ctx || !this.gain) return;
    this.stopFiller();
    const gain = ctx.createGain();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(gain).connect(this.gain);
    const start = ctx.currentTime + 0.02;
    src.start(start);
    this.filler = { src, gain, start, end: start + buf.duration, track, env: envelopeOf(buf, MP3_DELAY) };
    src.onended = () => {
      if (this.filler?.src === src) this.filler = null;
    };
  }

  get fillerPlaying() {
    return !!this.ctx && !!this.filler && this.ctx.currentTime < this.filler.end;
  }

  /**
   * Where the real reply's first sample goes when a filler may still be playing: after it, with a breath of a gap,
   * unless more than FINISH is left, when the filler fades out over FADE instead.
   */
  private handOff(at: number): number {
    const f = this.filler;
    const ctx = this.ctx!;
    if (!f || ctx.currentTime >= f.end) return at;
    const left = f.end - ctx.currentTime;
    if (left <= FINISH) return Math.max(at, f.end + 0.06);
    f.gain.gain.setValueAtTime(1, ctx.currentTime);
    f.gain.gain.linearRampToValueAtTime(0, ctx.currentTime + FADE);
    try {
      f.src.stop(ctx.currentTime + FADE + 0.01);
    } catch {
      /* already stopped */
    }
    f.end = ctx.currentTime + FADE;
    return Math.max(at, ctx.currentTime + FADE);
  }

  stopFiller() {
    try {
      this.filler?.src.stop();
    } catch {
      /* not started */
    }
    this.filler = null;
  }

  /** Stops everything: the reply and any filler. */
  stop() {
    this.stopFiller();
    this.stopTurn();
  }

  private stopTurn() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* not started */
      }
    }
    this.sources = [];
    this.track = [];
    this.env = null;
    this.turnStart = this.nextTime = 0;
    this.active = false;
  }

  /**
   * The context time of the sample reaching the speakers now: currentTime is when the graph renders, the listener
   * hears it outputLatency (+ baseLatency) later, plus any configured extra (Bluetooth often under-reports).
   */
  audibleTime(): number {
    const ctx = this.ctx!;
    const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + this.lip.latencyMs / 1000;
    return ctx.currentTime - lat;
  }

  /** What the mouth is driven by right now (debug view): clock, latency and loudness. */
  debugInfo(): { t: number; env: number | null; outputLatencyMs: number; baseLatencyMs: number; source: 'reply' | 'filler' | 'none' } {
    const ctx = this.ctx;
    if (!ctx) return { t: 0, env: null, outputLatencyMs: 0, baseLatencyMs: 0, source: 'none' };
    const now = this.audibleTime();
    const outputLatencyMs = Math.round((ctx.outputLatency || 0) * 1000);
    const baseLatencyMs = Math.round((ctx.baseLatency || 0) * 1000);
    if (this.turnStart && now >= this.turnStart && now < this.nextTime + 0.2) return { t: now - this.turnStart, env: this.env?.at(now - this.turnStart) ?? null, outputLatencyMs, baseLatencyMs, source: 'reply' };
    const f = this.filler;
    if (f && now < f.end + 0.2) return { t: now - f.start - MP3_DELAY, env: f.env.at(now - f.start - MP3_DELAY), outputLatencyMs, baseLatencyMs, source: 'filler' };
    return { t: 0, env: null, outputLatencyMs, baseLatencyMs, source: 'none' };
  }

  /** Mouth weights for "now" (on the audible clock, so the mouth matches what is heard, not what is rendered). */
  weights(): VisemeWeights {
    if (!this.ctx) return {};
    const now = this.audibleTime();
    const t = now - this.turnStart;
    // keep sampling a little past the end so the release curve closes the mouth smoothly
    if (this.turnStart && t >= -0.2 && now < this.nextTime + 0.2) return this.track.length ? lipWeights(this.track, t, this.lip, this.env) : this.amplitudeWeights();
    const f = this.filler;
    if (f && now < f.end + 0.2) return lipWeights(f.track, now - f.start - MP3_DELAY, this.lip, f.env);
    return {};
  }

  /** Fallback lip-sync for engines without alignment: loudness opens the jaw. */
  private amplitudeWeights(): VisemeWeights {
    const a = this.analyser;
    if (!a) return {};
    a.getFloatTimeDomainData(this.level);
    let sum = 0;
    for (const v of this.level) sum += v * v;
    const rms = Math.sqrt(sum / this.level.length);
    const open = Math.min(1, Math.max(0, (rms - 0.01) * 8));
    return { viseme_aa: open, viseme_O: open * 0.3 };
  }
}
