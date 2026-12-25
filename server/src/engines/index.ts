// Picks the conversation engine from config. New providers are new adapters selected here by env.
import { config } from '../config.ts';
import { CascadeEngine } from './cascade.ts';
import { ElevenLabsTTS } from './elevenlabs-tts.ts';
import { FallbackLLM } from './fallback-llm.ts';
import { OpenAICompatLLM } from './openai-llm.ts';
import { WorkersAISTT } from './workers-ai-stt.ts';
import { WorkersAIDeepgramSTT } from './workers-ai-deepgram-stt.ts';
import { WorkersAIFluxSTT } from './workers-ai-flux-stt.ts';
import type { ConversationEngine, STT, StreamingSTT, TTS } from './types.ts';

export function createTTS(): TTS {
  const t = config.tts;
  if (t.provider === 'elevenlabs') {
    return new ElevenLabsTTS({ apiKey: t.apiKey, voiceId: t.voiceId, modelId: t.modelId, sampleRate: t.sampleRate, chunkSchedule: t.wsChunkSchedule, flush: t.wsFlush });
  }
  throw new Error(`Unknown TTS_PROVIDER: ${t.provider}`);
}

export function createEngine(tts: TTS = createTTS()): ConversationEngine {
  const l = config.llm;
  const fallback = l.fallback.model ? new OpenAICompatLLM({ ...l.fallback, maxTokens: l.maxTokens }) : null;
  const llm = new FallbackLLM(new OpenAICompatLLM(l), fallback, { firstTokenTimeoutMs: l.firstTokenTimeoutMs });
  return new CascadeEngine(llm, tts, { maxReplyChars: config.limits.maxReplyChars, chunker: config.chunker, ttsTransport: config.tts.transport });
}

/** The streaming STT when STT_MODE=stream, else null (batch only). */
export function createStreamingSTT(): StreamingSTT | null {
  const s = config.stt;
  if (s.mode !== 'stream') return null;
  if (s.provider === 'workers-ai' && s.streamModel.startsWith('@cf/deepgram/flux')) {
    return new WorkersAIFluxSTT({
      accountId: s.accountId,
      apiKey: s.apiKey,
      model: s.streamModel,
      keyterms: s.streamKeyterms.length ? s.streamKeyterms : s.keyterms,
      eotThreshold: s.eotThreshold,
      eagerEotThreshold: s.eagerEotThreshold,
      eotTimeoutMs: s.eotTimeoutMs,
    });
  }
  throw new Error(`Unknown STT_STREAM_MODEL: ${s.streamModel}`);
}

export function createSTT(): STT {
  const s = config.stt;
  if (s.provider === 'workers-ai' && s.model.startsWith('@cf/deepgram/')) {
    return new WorkersAIDeepgramSTT({ accountId: s.accountId, apiKey: s.apiKey, model: s.model, language: s.language, keyterms: s.keyterms, params: s.params });
  }
  if (s.provider === 'workers-ai') {
    return new WorkersAISTT({ accountId: s.accountId, apiKey: s.apiKey, model: s.model, language: s.language });
  }
  throw new Error(`Unknown STT_PROVIDER: ${s.provider}`);
}
