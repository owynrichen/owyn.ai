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
  },
};
