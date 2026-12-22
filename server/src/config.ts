// All runtime configuration comes from the environment (ConfigMap + Secret in k8s, .env locally), so engines and
// the persona can be swapped without a rebuild. Secrets are never logged.
import { resolve } from 'node:path';

const env = (name: string, fallback = '') => process.env[name] ?? fallback;

export const config = {
  port: Number(env('PORT', '3000')),
  staticDir: resolve(env('STATIC_DIR', 'dist')),
  // Mounted from a ConfigMap in the cluster; re-read at every session start so a new persona needs no restart.
  personaFile: resolve(env('PERSONA_FILE', 'config/persona.default.md')),
  allowedOrigins: env('ALLOWED_ORIGINS')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  llm: {
    // Any OpenAI-compatible chat completions endpoint: Workers AI, Ollama, llama.cpp, vLLM, ...
    baseUrl: env('LLM_BASE_URL'),
    model: env('LLM_MODEL'),
    apiKey: env('LLM_API_KEY'),
    maxTokens: Number(env('LLM_MAX_TOKENS', '300')),
    // JSON merged into each request, e.g. {"chat_template_kwargs":{"enable_thinking":false}} to skip reasoning
    extraBody: JSON.parse(env('LLM_EXTRA_BODY', '{}')) as Record<string, unknown>,
  },
  stt: {
    provider: env('STT_PROVIDER', 'workers-ai'),
    model: env('STT_MODEL', '@cf/openai/whisper-large-v3-turbo'),
    accountId: env('CF_ACCOUNT_ID'),
    apiKey: env('CF_API_TOKEN'),
  },
  tts: {
    provider: env('TTS_PROVIDER', 'elevenlabs'),
    voiceId: env('ELEVENLABS_VOICE_ID'),
    apiKey: env('ELEVENLABS_API_KEY'),
    // low-latency model; eleven_multilingual_v2 sounds richer but starts slower
    modelId: env('ELEVENLABS_MODEL', 'eleven_flash_v2_5'),
    sampleRate: Number(env('TTS_SAMPLE_RATE', '24000')),
  },
  // cheap public-site limits (full hardening is Phase 4)
  limits: {
    maxReplyChars: Number(env('MAX_REPLY_CHARS', '600')),
    historyTurns: Number(env('HISTORY_TURNS', '6')),
    turnsPerMinute: Number(env('TURNS_PER_MINUTE', '6')),
  },
};
