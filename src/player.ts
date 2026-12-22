// Plays a turn's streamed PCM16 audio gaplessly on the Web Audio clock and turns the timed viseme track (or, when an
// engine sends none, the audio amplitude) into mouth weights for the avatar.
import type { Viseme } from '../shared/protocol';

export type VisemeWeights = Record<string, number>;

const BLEND = 0.06; // crossfade between consecutive visemes (seconds)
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
  private level = new Float32Array(1024);
  /** seconds of buffer before the first sample plays, to absorb network jitter (PLAYER_LEAD_MS) */
  lead = 0.08;
  /** ms from the turn's first audio frame arriving to its first sample playing (lead, or a filler finishing) */
  firstSampleDelayMs = 0;
  private active = false; // false after stop(), so frames still in flight from an interrupted turn are dropped
  private filler: { src: AudioBufferSourceNode; gain: GainNode; start: number; end: number; track: Viseme[] } | null = null;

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
    this.turnStart = 0;
    this.active = true;
  }

  addVisemes(items: Viseme[]) {
    if (this.active) this.track.push(...items);
  }

  addAudio(pcm: ArrayBuffer) {
    const ctx = this.ctx;
    if (!ctx || !this.gain || !this.active || pcm.byteLength < 2) return;
    const view = new Int16Array(pcm, 0, pcm.byteLength >> 1);
    const buf = ctx.createBuffer(1, view.length, this.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < view.length; i++) ch[i] = view[i]! / 32768;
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
    this.filler = { src, gain, start, end: start + buf.duration, track };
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
    this.turnStart = this.nextTime = 0;
    this.active = false;
  }

  /** Mouth weights for "now". */
  weights(): VisemeWeights {
    if (!this.ctx) return {};
    const t = this.ctx.currentTime - this.turnStart;
    if (this.playing && t >= 0) return this.track.length ? sampleTrack(this.track, t) : this.amplitudeWeights();
    const f = this.filler;
    if (f && this.fillerPlaying) return sampleTrack(f.track, this.ctx.currentTime - f.start - MP3_DELAY);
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

/** The active viseme at time t, crossfaded with the previous one. Exported for tests. */
export function sampleTrack(track: Viseme[], t: number): VisemeWeights {
  let i = -1;
  for (let k = 0; k < track.length && track[k]!.t <= t; k++) i = k;
  if (i < 0) return {};
  const cur = track[i]!;
  const prev = track[i - 1];
  const f = Math.min(1, (t - cur.t) / BLEND);
  const w: VisemeWeights = {};
  if (prev && f < 1) w[prev.viseme] = prev.weight * (1 - f);
  w[cur.viseme] = (w[cur.viseme] ?? 0) + cur.weight * f;
  return w;
}
