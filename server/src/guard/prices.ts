// Price table for spend metering, in USD per unit. Keys are `<kind>:<provider-or-model>`; units are tokens for LLMs,
// characters for TTS and audio seconds for STT. Override any entry with PRICE_OVERRIDES (JSON) without a rebuild.
// Unknown models fall back to the `*` entry of their kind, which is deliberately pessimistic.

export type PriceTable = Record<string, { perUnit: number }>;

export const DEFAULT_PRICES: PriceTable = {
  // Workers AI, https://developers.cloudflare.com/workers-ai/platform/pricing/ (checked 2026-12-22):
  // gemma-4-26b-a4b-it $0.100/M input, $0.300/M output tokens
  'llm_in:@cf/google/gemma-4-26b-a4b-it': { perUnit: 0.1e-6 },
  'llm_out:@cf/google/gemma-4-26b-a4b-it': { perUnit: 0.3e-6 },
  // deepseek-v4.1-flash-1214 $0.30/M input ($0.006/M cached), $1.20/M output tokens
  'llm_in:@cf/deepseek-ai/deepseek-v4.1-flash-1214': { perUnit: 0.3e-6 },
  'llm_out:@cf/deepseek-ai/deepseek-v4.1-flash-1214': { perUnit: 1.2e-6 },
  // llama-guard-3-8b $0.484/M input, $0.030/M output tokens
  'llm_in:@cf/meta/llama-guard-3-8b': { perUnit: 0.484e-6 },
  'llm_out:@cf/meta/llama-guard-3-8b': { perUnit: 0.03e-6 },
  // llama-3.1-8b-instruct-fp8-fast (the mood reading) $0.045/M input, $0.384/M output tokens
  'llm_in:@cf/meta/llama-3.1-8b-instruct-fp8-fast': { perUnit: 0.045e-6 },
  'llm_out:@cf/meta/llama-3.1-8b-instruct-fp8-fast': { perUnit: 0.384e-6 },
  // clef-flash (the picture check) $0.038/M input tokens, output free (checked 2026-12-26)
  'llm_in:@cf/cloudflare/clef-flash': { perUnit: 0.038e-6 },
  'llm_out:@cf/cloudflare/clef-flash': { perUnit: 0 },
  // embeddings for knowledge retrieval: bge-m3 $0.012/M input tokens
  'llm_in:@cf/baai/bge-m3': { perUnit: 0.012e-6 },
  // fallback for other LLMs: roughly a 70B model's price ($0.293/M in, $2.253/M out)
  'llm_in:*': { perUnit: 0.3e-6 },
  'llm_out:*': { perUnit: 2.3e-6 },
  // whisper-large-v3-turbo $0.0005 per audio minute
  'stt:@cf/openai/whisper-large-v3-turbo': { perUnit: 0.0005 / 60 },
  // deepgram nova-3 $0.0052 per audio minute over HTTP
  'stt:@cf/deepgram/nova-3': { perUnit: 0.0052 / 60 },
  // deepgram flux $0.0077 per audio minute over WebSocket (streamed seconds)
  'stt:@cf/deepgram/flux': { perUnit: 0.0077 / 60 },
  'stt:*': { perUnit: 0.0052 / 60 },
  // ElevenLabs API, https://elevenlabs.io/pricing/api (checked 2026-12-22): Flash/Turbo $0.04 per 1K characters,
  // Multilingual v2 / v3 / v4 $0.08 per 1K. Plan credits are pre-paid, so this is an upper bound for overage.
  'tts:eleven_flash_v2_5': { perUnit: 0.04e-3 },
  'tts:eleven_turbo_v2_5': { perUnit: 0.04e-3 },
  'tts:eleven_multilingual_v2': { perUnit: 0.08e-3 },
  'tts:*': { perUnit: 0.08e-3 },
  // the fallback voice runs on our own nodes (deploy/k8s/components/pocket-tts)
  'tts:pocket-tts': { perUnit: 0 },
  // tools, per call (server/src/tools). Brave Search API, https://api-dashboard.search.brave.com/documentation/pricing
  // (checked 2026-12-23): $5 per 1,000 requests (web and news), $5 of free credit a month. Tavily (SEARCH_PROVIDER=
  // tavily): $8 per 1,000 basic searches after 1,000 free credits a month; override with PRICE_OVERRIDES. The page
  // fetch, Open-Meteo (time, weather) and adsb.lol / OpenSky (flights) are free.
  'tool:web_search': { perUnit: 0.005 },
  'tool:news': { perUnit: 0.005 },
  'tool:*': { perUnit: 0 },
};

export type UsageKind = 'llm_in' | 'llm_out' | 'tts' | 'stt' | 'tool';

export function unitPrice(table: PriceTable, kind: UsageKind, model: string): number {
  return (table[`${kind}:${model}`] ?? table[`${kind}:*`] ?? { perUnit: 0 }).perUnit;
}
