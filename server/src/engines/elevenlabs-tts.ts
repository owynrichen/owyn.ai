// TTS adapter for ElevenLabs' streaming endpoint with character timestamps
// (POST /v1/text-to-speech/{voice_id}/stream/with-timestamps): newline-delimited JSON, each line base64 audio plus
// optional character alignment, with times measured from the start of that request's audio.
import type { SpeechChunk, TTS } from './types.ts';
import { ndjson } from './sse.ts';
import { VisemeStream } from './visemes.ts';

export type ElevenLabsOptions = { apiKey: string; voiceId: string; modelId: string; sampleRate: number };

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

  async *speak(text: string, signal: AbortSignal, previousText?: string): AsyncIterable<SpeechChunk> {
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.o.voiceId)}/stream/with-timestamps?output_format=pcm_${this.sampleRate}`;
    const res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'xi-api-key': this.o.apiKey },
      body: JSON.stringify({ text, model_id: this.o.modelId, ...(previousText ? { previous_text: previousText } : {}) }),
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
}
