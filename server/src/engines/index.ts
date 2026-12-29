// Picks the conversation engine from config. New providers are new adapters selected here by env.
import { config } from '../config.ts';
import { CascadeEngine } from './cascade.ts';
import { ElevenLabsTTS } from './elevenlabs-tts.ts';
import { HttpStreamTTS } from './http-stream-tts.ts';
import { FallbackLLM } from './fallback-llm.ts';
import { OpenAICompatLLM } from './openai-llm.ts';
import { WorkersAISTT } from './workers-ai-stt.ts';
import { WorkersAIDeepgramSTT } from './workers-ai-deepgram-stt.ts';
import { WorkersAIFluxSTT } from './workers-ai-flux-stt.ts';
import { ModelPictureCheck, OpenAICompatDescriber } from './openai-vision.ts';
import { ClefPictureCheck } from './workers-ai-clef.ts';
import { isPrivateUrl } from '../tools/net.ts';
import type { ConversationEngine, LLM, STT, StreamingSTT, TTS, Vision } from './types.ts';

export function createTTS(): TTS {
  const t = config.tts;
  if (t.provider === 'elevenlabs') {
    return new ElevenLabsTTS({ apiKey: t.apiKey, voiceId: t.voiceId, modelId: t.modelId, sampleRate: t.sampleRate, chunkSchedule: t.wsChunkSchedule, flush: t.wsFlush });
  }
  throw new Error(`Unknown TTS_PROVIDER: ${t.provider}`);
}

/** The fallback voice, or null when TTS_FALLBACK_PROVIDER is empty. */
export function createFallbackTTS(sampleRate: number): TTS | null {
  const f = config.tts.fallback;
  if (!f.provider) return null;
  if (f.provider === 'http') {
    if (!f.url) throw new Error('TTS_FALLBACK_PROVIDER=http needs TTS_FALLBACK_URL');
    return new HttpStreamTTS({ url: f.url, voice: f.voice, model: f.model, sampleRate });
  }
  throw new Error(`Unknown TTS_FALLBACK_PROVIDER: ${f.provider}`);
}

/** The reply LLM with its fallback. */
export function createLLM(): LLM {
  const l = config.llm;
  const fallback = l.fallback.model ? new OpenAICompatLLM({ ...l.fallback, maxTokens: l.maxTokens }) : null;
  return new FallbackLLM(new OpenAICompatLLM(l), fallback, { firstTokenTimeoutMs: l.firstTokenTimeoutMs });
}

export function createEngine(tts: TTS = createTTS(), llm: LLM = createLLM()): ConversationEngine {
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

/** The picture models when VISION=on and they are configured, else null and why (docs/architecture/vision-spec.md). */
export function createVision(): { vision: Vision | null; note: string } {
  const v = config.vision;
  const off = (note: string) => ({ vision: null, note: `off (${note})` });
  if (!v.enabled) return off('VISION');
  if (v.provider === 'workers-ai') {
    const { accountId, apiKey } = config.stt;
    if (v.localOnly) return off('VISION_LOCAL_ONLY is on and VISION_PROVIDER is not local');
    if (!accountId || !apiKey) return off('CF_ACCOUNT_ID or CF_API_TOKEN missing');
    // straight to Workers AI, never LLM_BASE_URL: that may be an AI Gateway, which can log and cache requests
    const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`;
    const describer = (model: string) => new OpenAICompatDescriber({ baseUrl, model, apiKey });
    const vision: Vision = {
      describer: describer(v.model || '@cf/deepseek-ai/deepseek-v4.1-flash-1214'),
      fallback: describer(v.fallbackModel || '@cf/google/gemma-4-26b-a4b-it'),
      checker: new ClefPictureCheck({ accountId, apiKey, model: v.checkModel || '@cf/cloudflare/clef-flash' }),
    };
    return { vision, note: `workers-ai ${vision.describer.model}` };
  }
  if (v.provider === 'openai-compat') {
    if (!v.baseUrl || !v.model) return off('VISION_BASE_URL or VISION_MODEL missing');
    if (v.localOnly && !isPrivateUrl(v.baseUrl)) return off('VISION_LOCAL_ONLY is on and VISION_BASE_URL is not a private address');
    const describer = (model: string) => new OpenAICompatDescriber({ baseUrl: v.baseUrl, model, apiKey: '' });
    const vision: Vision = {
      describer: describer(v.model),
      fallback: v.fallbackModel ? describer(v.fallbackModel) : null,
      checker: new ModelPictureCheck(describer(v.checkModel || v.model)),
    };
    return { vision, note: `openai-compat ${v.model}${v.localOnly ? ', local only' : ''}` };
  }
  throw new Error(`Unknown VISION_PROVIDER: ${v.provider}`);
}
