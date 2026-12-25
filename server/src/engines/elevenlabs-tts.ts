// TTS adapter for ElevenLabs. HTTP (`speak`): the streaming endpoint with character timestamps
// (POST /v1/text-to-speech/{voice_id}/stream/with-timestamps), newline-delimited JSON, each line base64 audio plus
// optional character alignment, with times measured from the start of that request's audio. WebSocket
// (`openStream`, TTS_TRANSPORT=ws): /v1/text-to-speech/{voice_id}/stream-input, one socket per reply, text pushed as
// it is cleared; with sync_alignment each audio message carries `alignment` {chars, charStartTimesMs,
// charDurationsMs}, mapped to visemes on the stream's clock (seconds from its first sample).
import WebSocket from 'ws';
import type { SpeechChunk, SpeechStream, TTS, VoiceSettings } from './types.ts';
import { ndjson } from './sse.ts';
import { VisemeStream } from './visemes.ts';

export type ElevenLabsOptions = {
  apiKey: string;
  voiceId: string;
  modelId: string;
  sampleRate: number;
  /** WebSocket mode: generation_config.chunk_length_schedule (each 50-500 characters) */
  chunkSchedule?: number[];
  /** WebSocket mode: flush (generate now) after the first pushed piece only, or after every piece */
  flush?: 'first' | 'each';
};

type WsMessage = {
  audio?: string | null;
  isFinal?: boolean | null;
  alignment?: { chars: string[]; charStartTimesMs: number[]; charDurationsMs: number[] } | null;
  error?: string;
  message?: string;
};

/** an idle pre-opened socket is used only within this window (the server's inactivity_timeout is 60 s) */
const POOL_MAX_AGE_MS = 45_000;

type Line = {
  audio_base64?: string;
  alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } | null;
};

export class ElevenLabsTTS implements TTS {
  readonly sampleRate: number;
  constructor(private o: ElevenLabsOptions) {
    this.sampleRate = o.sampleRate;
  }

  get model() {
    return this.o.modelId;
  }

  async *speak(text: string, signal: AbortSignal, previousText?: string, settings?: VoiceSettings): AsyncIterable<SpeechChunk> {
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.o.voiceId)}/stream/with-timestamps?output_format=pcm_${this.sampleRate}`;
    const res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'xi-api-key': this.o.apiKey },
      body: JSON.stringify({ text, model_id: this.o.modelId, ...(previousText ? { previous_text: previousText } : {}), ...(settings ? { voice_settings: settings } : {}) }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`TTS HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
    }
    const mapper = new VisemeStream();
    let odd: Buffer | null = null; // keep PCM16 frames whole across chunk boundaries
    for await (const line of ndjson<Line>(res.body)) {
      let audio = Buffer.from(line.audio_base64 ?? '', 'base64');
      if (odd) {
        audio = Buffer.concat([odd, audio]);
        odd = null;
      }
      if (audio.length % 2) {
        odd = audio.subarray(audio.length - 1);
        audio = audio.subarray(0, audio.length - 1);
      }
      const a = line.alignment;
      const v = a?.characters?.length
        ? mapper.push({ characters: a.characters, starts: a.character_start_times_seconds, ends: a.character_end_times_seconds })
        : [];
      const visemes = v.length ? v : undefined;
      if (audio.length || visemes) yield { audio, visemes };
    }
    const tail = mapper.end();
    if (tail.length) yield { audio: Buffer.alloc(0), visemes: tail };
  }

  private saved: Promise<VoiceSettings | null> | null = null;

  voiceSettings(): Promise<VoiceSettings | null> {
    return (this.saved ??= fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(this.o.voiceId)}/settings`, {
      headers: { 'xi-api-key': this.o.apiKey },
      signal: AbortSignal.timeout(5000),
    })
      .then(async (res) => (res.ok ? ((await res.json()) as VoiceSettings) : null))
      .catch(() => null)
      .then((s) => {
        if (!s) this.saved = null; // try again next time
        return s;
      }));
  }

  private pooled: { ws: WebSocket; at: number } | null = null;

  private connect() {
    const q = new URLSearchParams({
      model_id: this.o.modelId,
      output_format: `pcm_${this.sampleRate}`,
      sync_alignment: 'true',
      inactivity_timeout: '60',
    });
    const ws = new WebSocket(`wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.o.voiceId)}/stream-input?${q}`, {
      headers: { 'xi-api-key': this.o.apiKey },
    });
    ws.on('error', () => {}); // surfaced by the stream that uses it
    return ws;
  }

  prewarm() {
    const p = this.pooled;
    if (p && Date.now() - p.at < POOL_MAX_AGE_MS && p.ws.readyState <= WebSocket.OPEN) return;
    p?.ws.terminate();
    this.pooled = { ws: this.connect(), at: Date.now() };
  }

  private take() {
    const p = this.pooled;
    this.pooled = null;
    if (p && Date.now() - p.at < POOL_MAX_AGE_MS && p.ws.readyState <= WebSocket.OPEN) return p.ws;
    p?.ws.terminate();
    return this.connect();
  }

  openStream(signal: AbortSignal, settings?: VoiceSettings): SpeechStream {
    const ws = this.take();
    const sr = this.sampleRate;
    const chunks: SpeechChunk[] = [];
    let done = false;
    let error: Error | null = null;
    let wake: (() => void) | null = null;
    const notify = () => wake?.();
    const outbox: string[] = [];
    const sendJson = (m: unknown) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
      else outbox.push(JSON.stringify(m));
    };
    sendJson({
      text: ' ',
      ...(settings ? { voice_settings: settings } : {}),
      ...(this.o.chunkSchedule?.length ? { generation_config: { chunk_length_schedule: this.o.chunkSchedule } } : {}),
    });
    const flushOpen = () => {
      for (const m of outbox.splice(0)) ws.send(m);
    };
    if (ws.readyState === WebSocket.OPEN) flushOpen();
    else ws.once('open', flushOpen);

    const mapper = new VisemeStream();
    let samples = 0;
    let odd: Buffer | null = null;
    const finish = (err?: Error) => {
      if (done) return;
      if (err && !signal.aborted) error = err;
      const tail = mapper.end();
      if (tail.length) chunks.push({ audio: Buffer.alloc(0), visemes: tail });
      done = true;
      notify();
      if (ws.readyState === WebSocket.OPEN) ws.close();
      else ws.terminate();
    };
    const onMessage = (data: WebSocket.RawData) => {
      let m: WsMessage;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      if (m.error || (m.message && !m.audio)) return finish(new Error(`TTS WS: ${String(m.error ?? m.message).slice(0, 300)}`));
      if (m.audio) {
        const offset = samples / sr;
        let audio = Buffer.from(m.audio, 'base64');
        if (odd) {
          audio = Buffer.concat([odd, audio]);
          odd = null;
        }
        if (audio.length % 2) {
          odd = audio.subarray(audio.length - 1);
          audio = audio.subarray(0, audio.length - 1);
        }
        samples += audio.length / 2;
        const a = m.alignment;
        // The docs say times are relative to each message's audio, but the live API (2026-12-23) sends them from the
        // stream's start: accept both (relative ones start near 0, absolute ones near this message's offset)
        const base = a?.charStartTimesMs?.length && a.charStartTimesMs[0]! / 1000 + 0.25 < offset ? offset : 0;
        const v = a?.chars?.length
          ? mapper.push({
              characters: a.chars,
              starts: a.charStartTimesMs.map((t) => base + t / 1000),
              ends: a.charStartTimesMs.map((t, i) => base + (t + (a.charDurationsMs[i] ?? 0)) / 1000),
            })
          : [];
        chunks.push({ audio, visemes: v.length ? v : undefined });
        notify();
      }
      if (m.isFinal) finish();
    };
    ws.on('message', (data) => {
      try {
        onMessage(data);
      } catch (err) {
        // an odd answer (e.g. a malformed alignment) fails this reply, not the process
        finish(err instanceof Error ? err : new Error('TTS WS: bad message'));
      }
    });
    ws.on('unexpected-response', (_req, res) => {
      res.resume();
      finish(new Error(`TTS WS HTTP ${res.statusCode}`));
    });
    ws.on('error', (err) => finish(err));
    ws.on('close', (code, reason) => finish(code === 1000 ? undefined : new Error(`TTS WS closed ${code} ${String(reason).slice(0, 200)}`)));
    signal.addEventListener('abort', () => finish(), { once: true });

    let pushed = 0;
    const flush = this.o.flush ?? 'first';
    return {
      push(text: string) {
        if (done || !text) return;
        pushed++;
        // text messages should end with a space; flush forces generation below the chunk schedule
        sendJson({ text: text.endsWith(' ') ? text : `${text} `, ...(flush === 'each' || pushed === 1 ? { flush: true } : {}) });
      },
      end() {
        if (done) return;
        sendJson({ text: '' });
      },
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const c = chunks.shift();
          if (c) {
            yield c;
            continue;
          }
          if (error) throw error;
          if (done) return;
          await new Promise<void>((r) => (wake = r));
          wake = null;
        }
      },
    };
  }
}
