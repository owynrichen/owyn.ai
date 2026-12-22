// STT adapter for Workers AI Whisper (@cf/openai/whisper-large-v3-turbo) over the REST API:
// POST /accounts/{id}/ai/run/{model} with {audio: base64 WAV}. Batch only (no partial transcripts); the model's VAD
// filter drops silence, which also stops Whisper's "Thank you." hallucinations on near-empty clips.
import type { STT } from './types.ts';

export type WorkersAISTTOptions = { accountId: string; apiKey: string; model: string; language?: string };

type RunResult = { success?: boolean; result?: { text?: string }; errors?: Array<{ message?: string }> };

export class WorkersAISTT implements STT {
  constructor(private o: WorkersAISTTOptions) {}

  async transcribe(pcm: Buffer, sampleRate: number, signal: AbortSignal): Promise<string> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.o.accountId}/ai/run/${this.o.model}`;
    const res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
      body: JSON.stringify({
        audio: wav(pcm, sampleRate).toString('base64'),
        task: 'transcribe',
        ...(this.o.language ? { language: this.o.language } : {}),
        vad_filter: true,
        condition_on_previous_text: false,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as RunResult;
    if (!res.ok || json.success === false) {
      throw new Error(`STT HTTP ${res.status}: ${(json.errors?.map((e) => e.message).join('; ') ?? '').slice(0, 300)}`);
    }
    return (json.result?.text ?? '').trim();
  }
}

/** Wraps PCM16 mono in a WAV header. */
export function wav(pcm: Buffer, sampleRate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
