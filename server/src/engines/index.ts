// Picks the conversation engine from config. New providers are new adapters selected here by env.
import { config } from '../config.ts';
import { CascadeEngine } from './cascade.ts';
import { ElevenLabsTTS } from './elevenlabs-tts.ts';
import { OpenAICompatLLM } from './openai-llm.ts';
import { WorkersAISTT } from './workers-ai-stt.ts';
import { WorkersAIDeepgramSTT } from './workers-ai-deepgram-stt.ts';
import type { ConversationEngine, STT, TTS } from './types.ts';

function createTTS(): TTS {
  const t = config.tts;
  if (t.provider === 'elevenlabs') {
    return new ElevenLabsTTS({ apiKey: t.apiKey, voiceId: t.voiceId, modelId: t.modelId, sampleRate: t.sampleRate });
  }
  throw new Error(`Unknown TTS_PROVIDER: ${t.provider}`);
}

export function createEngine(): ConversationEngine {
  const llm = new OpenAICompatLLM(config.llm);
  return new CascadeEngine(llm, createTTS(), { maxReplyChars: config.limits.maxReplyChars, chunker: config.chunker });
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
