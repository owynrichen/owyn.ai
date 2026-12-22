// Plays a turn's streamed PCM16 audio gaplessly on the Web Audio clock and turns the timed viseme track (or, when an
// engine sends none, the audio amplitude) into mouth weights for the avatar.
import type { Viseme } from '../shared/protocol';

export type VisemeWeights = Record<string, number>;

const LEAD = 0.12; // seconds of buffer before the first sample plays, to absorb network jitter
const BLEND = 0.06; // crossfade between consecutive visemes (seconds)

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
  private active = false; // false after stop(), so frames still in flight from an interrupted turn are dropped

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
    this.stop();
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
    if (!this.turnStart) this.turnStart = this.nextTime = ctx.currentTime + LEAD;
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

  stop() {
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
    if (!this.ctx || !this.playing) return {};
    const t = this.ctx.currentTime - this.turnStart;
    if (t < 0) return {};
    if (this.track.length) return sampleTrack(this.track, t);
    return this.amplitudeWeights();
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
