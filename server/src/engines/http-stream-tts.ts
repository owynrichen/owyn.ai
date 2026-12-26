// TTS adapter for an HTTP TTS service that streams a PCM16 mono WAV: POST <url>/tts with form fields `text` and
// optionally `voice_url` (Pocket TTS's own server, deploy/k8s/components/pocket-tts). The service gives no timings, so visemes
// are estimated from the text and the audio's pauses (./estimated-visemes.ts); leading and trailing silence is trimmed.
import type { SpeechChunk, TTS } from './types.ts';
import { EstimatedVisemes } from './estimated-visemes.ts';

export type HttpStreamOptions = {
  url: string;
  voice: string;
  /** model id, for the price table and metrics */
  model: string;
  /** what the service must produce (the turn's audio format) */
  sampleRate: number;
};

/** RMS (of full scale) below which a 10 ms frame counts as silent */
const SILENCE = 0.012;
/** silence kept before the first and after the last sound, frames of 10 ms */
const LEAD_FRAMES = 5;
const TAIL_FRAMES = 20;

/** the WAV header up to the data chunk: its length and sample rate, or null while incomplete */
function parseHeader(b: Buffer): { length: number; sampleRate: number } | null {
  if (b.length < 12) return null;
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw new Error('TTS service: not a WAV stream');
  let rate = 0;
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4);
    if (id === 'data') return { length: at + 8, sampleRate: rate };
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 16 <= b.length) {
      if (b.readUInt16LE(at + 8) !== 1 || b.readUInt16LE(at + 10) !== 1) throw new Error('TTS service: not PCM mono');
      rate = b.readUInt32LE(at + 12);
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

export class HttpStreamTTS implements TTS {
  readonly sampleRate: number;
  constructor(private o: HttpStreamOptions) {
    this.sampleRate = o.sampleRate;
  }

  get model() {
    return this.o.model;
  }

  async *speak(text: string, signal: AbortSignal): AsyncIterable<SpeechChunk> {
    const res = await fetch(`${this.o.url.replace(/\/+$/, '')}/tts`, {
      method: 'POST',
      signal,
      // no voice: the service's default (a cloned voice file, which it won't take by name)
      body: new URLSearchParams({ text, ...(this.o.voice ? { voice_url: this.o.voice } : {}) }),
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new Error(`TTS service HTTP ${res.status}`);
    }
    const frame = (this.sampleRate / 100) * 2;
    const visemes = new EstimatedVisemes(text);
    let pending: Buffer = Buffer.alloc(0);
    let header = false;
    let spoke = false;
    let held: Buffer[] = []; // silent frames not yet known to be inside the speech
    let sent = 0; // bytes of audio yielded
    const seconds = (bytes: number) => bytes / 2 / this.sampleRate;

    /** takes whole frames from `pending` and returns what can be played */
    const take = () => {
      const out: Buffer[] = [];
      let at = 0;
      for (; at + frame <= pending.length; at += frame) {
        const f = pending.subarray(at, at + frame);
        let sum = 0;
        for (let i = 0; i < f.length; i += 2) sum += (f.readInt16LE(i) / 32768) ** 2;
        const loud = Math.sqrt(sum / (f.length / 2)) > SILENCE;
        if (!loud) {
          held.push(f);
          if (!spoke && held.length > LEAD_FRAMES) held.shift();
        } else {
          for (const h of held) out.push(h);
          if (spoke) visemes.silence(seconds(sent + (out.length - held.length) * frame), seconds(sent + out.length * frame));
          held = [];
          out.push(f);
          spoke = true;
          visemes.sound(seconds(sent + out.length * frame));
        }
      }
      pending = pending.subarray(at);
      const audio = Buffer.concat(out);
      sent += audio.length;
      return audio;
    };
    const chunk = (audio: Buffer, final = false): SpeechChunk | null => {
      const v = visemes.take(seconds(sent + held.length * frame), final);
      return audio.length || v.length ? { audio, ...(v.length ? { visemes: v } : {}) } : null;
    };

    for await (const part of res.body) {
      pending = Buffer.concat([pending, part]);
      if (!header) {
        const h = parseHeader(pending);
        if (!h) continue;
        if (h.sampleRate !== this.sampleRate) throw new Error(`TTS service: ${h.sampleRate} Hz audio, need ${this.sampleRate}`);
        pending = pending.subarray(h.length);
        header = true;
      }
      const c = chunk(take());
      if (c) yield c;
    }
    if (!spoke) throw new Error('TTS service: no audio');
    const tail = Buffer.concat(held.slice(0, TAIL_FRAMES));
    held = [];
    sent += tail.length;
    const c = chunk(tail, true);
    if (c) yield c;
  }
}
