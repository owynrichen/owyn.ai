// STT adapter for Deepgram models on Workers AI (@cf/deepgram/nova-3) over the REST API: raw linear16 audio as the
// body, Deepgram options in the query string (keyterm prompting, smart_format, language). Batch, like Whisper, but
// ~5x faster here (docs/architecture/latency.md). Flux (streaming, end of turn) is a separate WebSocket adapter.
import type { STT } from './types.ts';

export type DeepgramSTTOptions = {
  accountId: string;
  apiKey: string;
  model: string;
  language?: string;
  /** boosted terms, e.g. ["Owyn"]: Nova-3 `keyterm`, repeated */
  keyterms?: string[];
  /** extra query parameters, e.g. {"smart_format":"true"} */
  params?: Record<string, string>;
};

type RunResult = {
  success?: boolean;
  result?: { results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> } };
  errors?: Array<{ message?: string }>;
};

export class WorkersAIDeepgramSTT implements STT {
  constructor(private o: DeepgramSTTOptions) {}

  url(sampleRate: number) {
    const q = new URLSearchParams({ encoding: 'linear16', sample_rate: String(sampleRate), smart_format: 'true', ...this.o.params });
    if (this.o.language) q.set('language', this.o.language);
    for (const k of this.o.keyterms ?? []) q.append('keyterm', k);
    return `https://api.cloudflare.com/client/v4/accounts/${this.o.accountId}/ai/run/${this.o.model}?${q}`;
  }

  async transcribe(pcm: Buffer, sampleRate: number, signal: AbortSignal): Promise<string> {
    const res = await fetch(this.url(sampleRate), {
      method: 'POST',
      signal,
      headers: { 'content-type': `audio/l16;rate=${sampleRate}`, authorization: `Bearer ${this.o.apiKey}` },
      body: new Uint8Array(pcm),
    });
    const json = (await res.json().catch(() => ({}))) as RunResult;
    if (!res.ok || json.success === false) {
      throw new Error(`STT HTTP ${res.status}: ${(json.errors?.map((e) => e.message).join('; ') ?? '').slice(0, 300)}`);
    }
    return (json.result?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim();
  }
}
