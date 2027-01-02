// Plays a turn's streamed PCM16 audio gaplessly on the Web Audio clock and turns the timed viseme track (or, when an
// engine sends none, the audio amplitude) into mouth weights for the avatar.
import type { Viseme } from '../shared/protocol';
import { NO_PROSODY, prosodyAt, type Prosody } from './prosody';
import { DEFAULT_LIPSYNC, Envelope, envelopeOf, lipWeights, type LipSyncOptions, type VisemeWeights } from './lipsync';

export type { VisemeWeights } from './lipsync';
// a filler never delays the reply by more than this (seconds): one that ends within it finishes, a longer one is cut
// at its next word gap within it (or faded out over FADE when there is none)
export const MAX_DELAY = 0.15;
const FADE = 0.06;
/** further than this from the audio clock, the mouth's time jumps to it */
const CLOCK_JUMP = 0.08;
const GAP = 0.02; // silence between a filler and the reply

/**
 * The next word gap in a loudness envelope (RMS per 10 ms frame) from `from` seconds, within `within` seconds: the
 * offset (s) of the first frame quieter than a tenth of the clip's peak (or 0.01), or null.
 */
export function wordGap(values: number[], from: number, within: number): number | null {
  const peak = values.reduce((a, b) => Math.max(a, b), 0);
  const quiet = Math.max(0.01, peak * 0.1);
  const i0 = Math.max(0, Math.ceil(from * 100));
  for (let i = i0; i <= Math.floor((from + within) * 100) && i < values.length; i++) if (values[i]! < quiet) return Math.max(0, i / 100 - from);
  return null;
}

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
    // iOS: a sound started inside the gesture warms the output path, so the first filler isn't late or silent
    if (!this.warmed) {
      this.warmed = true;
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      src.connect(this.ctx.destination);
      src.start();
    }
  }
  private warmed = false;

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** 0..1 */
  setVolume(v: number) {
    if (this.gain) this.gain.gain.value = Math.max(0, Math.min(1, v));
    this.volume = v;
  }
  private volume = 1;

  private effectEnd = 0;
  /** A sound that isn't his voice (the clown horn), at `level` under the volume setting. */
  playEffect(buf: AudioBuffer, level: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, level * this.volume));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(gain).connect(ctx.destination);
    src.start();
    this.effectEnd = ctx.currentTime + buf.duration;
  }

  get effectPlaying() {
    return !!this.ctx && this.ctx.currentTime < this.effectEnd;
  }

  /** The sound of a picture being taken: two soft clicks. */
  shutter() {
    const ctx = this.ctx;
    if (!ctx) return;
    const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.12), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const t = i / ctx.sampleRate;
      d[i] = (Math.random() * 2 - 1) * 0.4 * this.volume * (Math.exp(-t * 250) + (t > 0.07 ? Math.exp(-(t - 0.07) * 250) : 0));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start();
  }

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
    this.filler = { src, gain, start, end: start + buf.duration, track, env: envelopeOf(buf) };
    src.onended = () => {
      if (this.filler?.src === src) this.filler = null;
    };
  }

  get fillerPlaying() {
    return !!this.ctx && !!this.filler && this.ctx.currentTime < this.filler.end;
  }

  /**
   * Where the real reply's first sample goes when a filler may still be playing (`at`: where it would go anyway). The
   * reply is never held back more than MAX_DELAY: a filler ending within that finishes (plus a GAP); otherwise it
   * stops at its next word gap if there is one in time (a short fade), or fades out over FADE from now.
   */
  private handOff(at: number): number {
    const f = this.filler;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (!f || now >= f.end) return at;
    if (f.end + GAP <= at + MAX_DELAY) return Math.max(at, f.end + GAP);
    const gap = wordGap(f.env.values, now - f.start, Math.max(0, at + MAX_DELAY - GAP - 0.02 - now));
    const stop = now + (gap ?? 0);
    const fade = gap === null ? FADE : 0.02;
    f.gain.gain.setValueAtTime(1, stop);
    f.gain.gain.linearRampToValueAtTime(0, stop + fade);
    try {
      f.src.stop(stop + fade + 0.01);
    } catch {
      /* already stopped */
    }
    f.end = stop + fade;
    return Math.max(at, f.end + GAP);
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
    return this.heard ?? this.clockNow();
  }

  private clockNow() {
    const ctx = this.ctx!;
    const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + this.lip.latencyMs / 1000;
    return ctx.currentTime - lat;
  }

  private heard: number | null = null;
  /**
   * A frame of `dt` seconds. The audio clock goes in steps of its own (up to a buffer at a time) and the latency it reports
   * wavers, which would show in the mouth: between frames time goes by the picture's clock, and is led to the audio's.
   */
  tick(dt: number) {
    if (!this.ctx) return;
    const now = this.clockNow();
    const next = this.heard === null ? now : this.heard + dt;
    this.heard = this.ctx.state !== 'running' || Math.abs(now - next) > CLOCK_JUMP ? now : next + (now - next) * 0.1;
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
    if (f && now < f.end + 0.2) return { t: now - f.start, env: f.env.at(now - f.start), outputLatencyMs, baseLatencyMs, source: 'filler' };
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
    if (f && now < f.end + 0.2) return lipWeights(f.track, now - f.start, { ...this.lip, aligned: true }, f.env);
    return {};
  }

  /** The reply being heard and the time in its track, for the hands (fillers have none). */
  speech(): { track: Viseme[]; t: number } | null {
    if (!this.ctx || !this.turnStart) return null;
    const now = this.audibleTime();
    const t = now - this.turnStart;
    return t >= -0.6 && now < this.nextTime + 0.3 ? { track: this.track, t } : null;
  }

  /** Emphasis (brows, nod) for "now", from the same track and clock as weights(). */
  prosody(): Prosody {
    if (!this.ctx || !(this.lip.prosody > 0)) return NO_PROSODY;
    const now = this.audibleTime();
    const t = now - this.turnStart;
    let p = NO_PROSODY;
    if (this.turnStart && t >= -0.2 && now < this.nextTime + 0.5) p = prosodyAt(this.track, t, this.env);
    else if (this.filler && now < this.filler.end + 0.5) p = prosodyAt(this.filler.track, now - this.filler.start, this.filler.env);
    return { brow: p.brow * this.lip.prosody, nod: p.nod * this.lip.prosody, lift: p.lift * Math.min(1.4, this.lip.prosody) };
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
    return { jawOpen: open * 0.45, mouthFunnel: open * 0.15 };
  }
}
