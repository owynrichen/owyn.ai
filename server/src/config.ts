// All runtime configuration comes from the environment (ConfigMap + Secret in k8s, .env locally), so engines and
// the persona can be swapped without a rebuild. Secrets are never logged.
import { dirname, join, resolve } from 'node:path';
import type { VoiceTuning } from '../../shared/protocol.ts';

const env = (name: string, fallback = '') => process.env[name] ?? fallback;
const list = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  port: Number(env('PORT', '3000')),
  staticDir: resolve(env('STATIC_DIR', 'dist')),
  // Mounted from a ConfigMap in the cluster; re-read at every session start so a new persona needs no restart.
  personaFile: resolve(env('PERSONA_FILE', 'config/persona.default.md')),
  // how his outfit and room colour his manner (server/src/scene.ts); by default beside the persona, and optional
  sceneNotesFile: resolve(env('SCENE_NOTES_FILE') || join(dirname(env('PERSONA_FILE', 'config/persona.default.md')), 'scene-notes.md')),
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
    // no first token from the primary within this many ms = abort it and ask the fallback; 0 = no timeout
    firstTokenTimeoutMs: Number(env('LLM_FIRST_TOKEN_TIMEOUT_MS', '0')),
    // fallback model (empty = none); base URL, key and extra body default to the primary's (another provider later)
    fallback: {
      model: env('LLM_FALLBACK_MODEL'),
      baseUrl: env('LLM_FALLBACK_BASE_URL') || env('LLM_BASE_URL'),
      apiKey: env('LLM_FALLBACK_API_KEY') || env('LLM_API_KEY'),
      extraBody: JSON.parse(env('LLM_FALLBACK_EXTRA_BODY') || env('LLM_EXTRA_BODY', '{}')) as Record<string, unknown>,
    },
  },
  stt: {
    // workers-ai: Whisper models (JSON body) and Deepgram models (@cf/deepgram/*, raw audio) on Workers AI
    provider: env('STT_PROVIDER', 'workers-ai'),
    model: env('STT_MODEL', '@cf/openai/whisper-large-v3-turbo'),
    // words the STT should favour (Deepgram keyterm prompting; ignored by Whisper)
    keyterms: list(env('STT_KEYTERMS', 'Owyn')),
    // the streaming model's keyterms (Flux); empty = STT_KEYTERMS
    streamKeyterms: list(env('STT_STREAM_KEYTERMS', '')),
    // map an opening misheard name ("Hey, Owen.", "payout") to Owyn: on/off (server/src/engines/name-fix.ts)
    nameFix: env('STT_NAME_FIX', 'on') !== 'off',
    // JSON of extra provider options (Deepgram query parameters), e.g. {"smart_format":"true"}
    params: JSON.parse(env('STT_PARAMS', '{}')) as Record<string, string>,
    accountId: env('CF_ACCOUNT_ID'),
    apiKey: env('CF_API_TOKEN'),
    // Whisper language hint; empty = auto-detect
    language: env('STT_LANGUAGE', 'en'),
    // batch = transcribe the whole utterance after audio.end (STT_MODEL); stream = feed STT_STREAM_MODEL while the
    // visitor talks and let it decide the end of the turn (the batch model stays as the fallback)
    mode: (env('STT_MODE', 'batch') === 'stream' ? 'stream' : 'batch') as 'batch' | 'stream',
    streamModel: env('STT_STREAM_MODEL', '@cf/deepgram/flux'),
    // Flux end-of-turn confidence (0.5-0.9), eager end of turn (0.3-0.9, 0 = off) and the silence timeout
    eotThreshold: Number(env('STT_EOT_THRESHOLD', '0.7')),
    eagerEotThreshold: Number(env('STT_EAGER_EOT_THRESHOLD', '0')),
    eotTimeoutMs: Number(env('STT_EOT_TIMEOUT_MS', '3000')),
    // after audio.end, wait this long for the stream's final transcript before falling back to batch STT
    streamFallbackMs: Number(env('STT_STREAM_FALLBACK_MS', '1500')),
  },
  // turn.slow hint: a live turn with no reply chunk released to TTS this long after it started (0 = never; the LLM
  // falling back always sends it), so the client may play a short filler early
  turnSlowHintMs: Number(env('TURN_SLOW_HINT_MS', '450')),
  // speculative LLM start on the streaming STT's eager end of turn (needs STT_MODE=stream and STT_EAGER_EOT_THRESHOLD):
  // nothing is released until the end of turn confirms the transcript; caps bound the wasted tokens
  speculation: {
    enabled: env('SPECULATIVE_LLM', 'off') === 'on',
    maxPerUtterance: Number(env('SPECULATIVE_MAX_PER_UTTERANCE', '2')),
    maxPerMinute: Number(env('SPECULATIVE_PER_MINUTE', '10')),
  },
  // how the LLM stream is cut into TTS requests (server/src/engines/chunker.ts); the first piece decides TTFA
  chunker: {
    first: (env('CHUNK_FIRST', 'clause') === 'sentence' ? 'sentence' : 'clause') as 'clause' | 'sentence',
    firstMinChars: Number(env('CHUNK_FIRST_MIN_CHARS', '24')),
    firstMaxChars: Number(env('CHUNK_FIRST_MAX_CHARS', '0')),
    minChars: Number(env('CHUNK_MIN_CHARS', '20')),
    maxChars: Number(env('CHUNK_MAX_CHARS', '220')),
  },
  // client-side latency knobs, served in /api/config as `voice` (shared/protocol.ts VoiceTuning); empty = client default
  voice: { ...(env('LIP_PROFILE') ? { lipProfile: env('LIP_PROFILE') } : {}), ...Object.fromEntries(
    (
      [
        ['hangoverMs', 'VAD_HANGOVER_MS'],
        ['extendMs', 'VAD_EXTEND_MS'],
        ['minPhraseMs', 'VAD_MIN_PHRASE_MS'],
        ['tailRatio', 'VAD_TAIL_RATIO'],
        ['vadNeural', 'VAD_NEURAL'],
        ['vadProb', 'VAD_PROB'],
        ['vadNegProb', 'VAD_NEG_PROB'],
        ['vadStartMs', 'VAD_START_MS'],
        ['bargeProb', 'VAD_BARGE_PROB'],
        ['bargeMs', 'VAD_BARGE_MS'],
        ['playerLeadMs', 'PLAYER_LEAD_MS'],
        ['fillerShortAfterMs', 'FILLER_SHORT_AFTER_MS'],
        ['fillerShortHintMs', 'FILLER_SHORT_HINT_MS'],
        ['pauseMs', 'VAD_PAUSE_MS'],
        ['fillerLongAfterMs', 'FILLER_LONG_AFTER_MS'],
        ['lipAnticipationMs', 'LIP_ANTICIPATION_MS'],
        ['lipAttackMs', 'LIP_ATTACK_MS'],
        ['lipReleaseMs', 'LIP_RELEASE_MS'],
        ['lipSmoothMs', 'LIP_SMOOTH_MS'],
        ['lipLatencyMs', 'LIP_LATENCY_MS'],
        ['lipRefineMs', 'LIP_REFINE_MS'],
        ['lipProsody', 'LIP_PROSODY'],
        ['lipJaw', 'LIP_JAW'],
        ['lipLips', 'LIP_LIPS'],
        ['lipAsymmetry', 'LIP_ASYMMETRY'],
        ['lipVariation', 'LIP_VARIATION'],
        ['lipEnvelope', 'LIP_ENVELOPE'],
        ['lipGain', 'LIP_GAIN'],
      ] as const
    )
      .filter(([, k]) => env(k) !== '' && Number.isFinite(Number(env(k))))
      .map(([f, k]) => [f, Number(env(k))]),
  ) } as VoiceTuning,
  // voice commands handled before the LLM (shared/commands.ts); comma-separated phrases
  commands: {
    reveal: list(env('UI_REVEAL_PHRASES')),
    hide: list(env('UI_HIDE_PHRASES')),
  },
  tts: {
    provider: env('TTS_PROVIDER', 'elevenlabs'),
    voiceId: env('ELEVENLABS_VOICE_ID'),
    apiKey: env('ELEVENLABS_API_KEY'),
    // low-latency model; eleven_multilingual_v2 sounds richer but starts slower
    modelId: env('ELEVENLABS_MODEL', 'eleven_flash_v2_5'),
    sampleRate: Number(env('TTS_SAMPLE_RATE', '24000')),
    // http = one streaming request per sentence; ws = one stream-input WebSocket per reply, pre-opened when a visitor
    // starts talking, fed each sentence once it has passed moderation
    transport: (env('TTS_TRANSPORT', 'http') === 'ws' ? 'ws' : 'http') as 'http' | 'ws',
    // ws: generation_config.chunk_length_schedule (characters, 50-500 each); empty = ElevenLabs' default [120,160,250,290]
    wsChunkSchedule: list(env('TTS_WS_CHUNK_SCHEDULE', '50,120,160,250')).map(Number).filter((n) => n >= 50 && n <= 500),
    // ws: flush after the first piece only (later pieces follow the schedule) or after every piece
    wsFlush: (env('TTS_WS_FLUSH', 'first') === 'each' ? 'each' : 'first') as 'first' | 'each',
    // the second voice (server/src/engines/failover-tts.ts): used on primary errors and timeouts and past the spend soft
    // cap. Empty provider = no fallback; http = an HTTP TTS service (Pocket TTS, deploy/k8s/components/pocket-tts)
    fallback: {
      provider: env('TTS_FALLBACK_PROVIDER'),
      url: env('TTS_FALLBACK_URL'),
      voice: env('TTS_FALLBACK_VOICE', 'george'),
      model: env('TTS_FALLBACK_MODEL', 'pocket-tts'),
      // the fallback generates one sentence at a time, so a queued request may wait
      firstAudioTimeoutMs: Number(env('TTS_FALLBACK_TIMEOUT_MS', '10000')),
    },
    // with a fallback: the primary's first audio must arrive within this, later audio within the stall timeout
    firstAudioTimeoutMs: Number(env('TTS_FIRST_AUDIO_TIMEOUT_MS', '4000')),
    stallTimeoutMs: Number(env('TTS_STALL_TIMEOUT_MS', '5000')),
    // consecutive primary failures that open the circuit breaker, and how long it stays open before one retry
    breaker: { failures: Number(env('TTS_BREAKER_FAILURES', '3')), cooldownMs: Number(env('TTS_BREAKER_COOLDOWN_MS', '60000')) },
  },
  // public-site limits (docs/architecture/security.md)
  limits: {
    maxReplyChars: Number(env('MAX_REPLY_CHARS', '600')),
    historyTurns: Number(env('HISTORY_TURNS', '6')),
    turnsPerMinute: Number(env('TURNS_PER_MINUTE', '6')),
    turnsPerIpPerHour: Number(env('TURNS_PER_IP_PER_HOUR', '60')),
    sessionsPerIp: Number(env('SESSIONS_PER_IP', '12')),
    maxSessions: Number(env('MAX_SESSIONS', '30')),
    maxSessionSeconds: Number(env('MAX_SESSION_SECONDS', '900')),
    idleSeconds: Number(env('IDLE_SECONDS', '180')),
    // a connection that hasn't started its session (session.start, and the Turnstile check when on) by then is closed
    startSeconds: Number(env('START_SECONDS', '60')),
    // per-utterance cap (<= MAX_UTTERANCE_SECONDS) and per-session STT budget, in audio seconds
    maxUtteranceSeconds: Number(env('MAX_UTTERANCE_SECONDS', '15')),
    sttSecondsPerSession: Number(env('STT_SECONDS_PER_SESSION', '300')),
    // the same across an IP's sessions in a sliding hour (cancelled utterances count too)
    audioSecondsPerIpPerHour: Number(env('STT_SECONDS_PER_IP_PER_HOUR', '900')),
  },
  // inbound WebSocket messages per connection; one address's connections together get `perIp` times as much
  // (not SESSIONS_PER_IP times: most open pages are silent, and the edge can't see messages inside a socket).
  // Live audio is one frame every 20 ms (50/s); the burst covers a stalled network delivering a whole utterance at once
  messageRates: {
    audio: { perSecond: Number(env('AUDIO_FRAMES_PER_SECOND', '100')), burst: Number(env('AUDIO_FRAME_BURST', '1000')) },
    control: { perSecond: Number(env('CONTROL_MESSAGES_PER_SECOND', '10')), burst: Number(env('CONTROL_MESSAGE_BURST', '60')) },
    perIp: Number(env('MESSAGE_BUDGETS_PER_IP', '3')),
  },
  // Cf-Connecting-Ip is believed only from these hops (the cloudflared host); empty = trust it from anyone (warns)
  trustedProxyCidrs: env('TRUSTED_PROXY_CIDRS')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  spend: {
    // USD per UTC day across all sessions. Soft cap: voice off (text only). Hard cap: closed until 00:00 UTC.
    dailyBudgetUsd: Number(env('DAILY_BUDGET_USD', '3')),
    softCapFraction: Number(env('SPEND_SOFT_CAP_FRACTION', '0.7')),
    // JSON file for the day's counters (a small PVC in the cluster); empty = memory only, reset on restart
    stateFile: env('SPEND_STATE_FILE'),
    // JSON price overrides merged over server/src/guard/prices.ts, e.g. {"tts:elevenlabs":{"perUnit":0.00004}}
    priceOverrides: JSON.parse(env('PRICE_OVERRIDES', '{}')) as Record<string, { perUnit: number }>,
  },
  // tool calling (server/src/tools, docs/architecture/tools.md). TOOLS=off is the kill switch; each tool also needs
  // its provider's key (search) or is free (time, weather, flights). Tools run only after the end of turn is confirmed.
  tools: {
    enabled: env('TOOLS', 'off') === 'on',
    // which tools may be offered (comma-separated names); empty = every configured tool
    allow: list(env('TOOLS_ALLOW')),
    maxPerTurn: Number(env('TOOLS_MAX_PER_TURN', '2')),
    maxPerSession: Number(env('TOOLS_MAX_PER_SESSION', '8')),
    timeoutMs: Number(env('TOOL_TIMEOUT_MS', '4000')),
    // per result text, characters (a page, all snippets of a search)
    maxResultChars: Number(env('TOOL_RESULT_MAX_CHARS', '1500')),
    // calls per UTC day per tool, JSON merged over the defaults (server/src/tools/index.ts)
    perDay: JSON.parse(env('TOOL_DAILY_CAPS', '{}')) as Record<string, number>,
    search: {
      // brave | tavily | searxng (SEARXNG_URL, no key) | fixture (evals only: SEARCH_FIXTURE_FILE, no network)
      provider: env('SEARCH_PROVIDER', 'brave'),
      braveKey: env('BRAVE_SEARCH_API_KEY'),
      tavilyKey: env('TAVILY_API_KEY'),
      fixtureFile: env('SEARCH_FIXTURE_FILE'),
      // SearXNG base URL (in the cluster: http://searxng.searxng.svc:8080). Free, so the caps protect the upstream
      // engines from bans: one request per interval, a daily cap, and a cache for repeated queries
      searxngUrl: env('SEARXNG_URL'),
      searxngMinIntervalMs: Number(env('SEARXNG_MIN_INTERVAL_MS', '1000')),
      searxngPerDay: Number(env('SEARXNG_PER_DAY', '1000')),
      searxngCacheTtlMs: Number(env('SEARXNG_CACHE_TTL_MS', '600000')),
      country: env('SEARCH_COUNTRY', 'US'),
      count: Number(env('SEARCH_RESULTS', '4')),
    },
    // the news tool's sources in order of preference (server/src/tools/news.ts): rss, gdelt, searxng (or search =
    // whatever SEARCH_PROVIDER is); empty = the search provider alone
    news: {
      providers: list(env('NEWS_PROVIDERS')),
      feedsFile: resolve(env('NEWS_FEEDS_FILE', 'config/news-feeds.json')),
      cacheTtlMs: Number(env('NEWS_CACHE_TTL_MS', '720000')),
      count: Number(env('NEWS_RESULTS', '5')),
      gdeltLanguage: env('GDELT_SOURCE_LANG', 'english'),
      // FIPS country code or name without spaces (e.g. US); empty = any
      gdeltCountry: env('GDELT_SOURCE_COUNTRY'),
    },
    fetch: {
      maxBytes: Number(env('FETCH_MAX_BYTES', '400000')),
      timeoutMs: Number(env('FETCH_TIMEOUT_MS', '3500')),
    },
    flights: {
      // adsblol (free, no key) | opensky | off
      provider: env('FLIGHTS_PROVIDER', 'adsblol'),
      openskyClientId: env('OPENSKY_CLIENT_ID'),
      openskyClientSecret: env('OPENSKY_CLIENT_SECRET'),
    },
    // time, weather (Open-Meteo, no key)
    weather: env('WEATHER_TOOLS', 'on') !== 'off',
    // a short instructions file appended to the system prompt when tools are on (how to use and cite them)
    promptFile: resolve(env('TOOLS_PROMPT_FILE', 'config/tools.md')),
  },
  // retrieval over Owyn's public writing (server/src/knowledge, docs/architecture/knowledge.md). auto = questions
  // about Owyn get matching excerpts in the system prompt before the LLM starts; tool = a recall_owyn tool (needs
  // TOOLS=on; costs an extra LLM round); both; off
  knowledge: {
    mode: (['auto', 'tool', 'both', 'off'].includes(env('KNOWLEDGE_MODE', 'auto')) ? env('KNOWLEDGE_MODE', 'auto') : 'off') as 'auto' | 'tool' | 'both' | 'off',
    indexFile: resolve(env('KNOWLEDGE_INDEX_FILE', 'data/knowledge/index.json')),
    // must match the model the index was built with; queries are embedded with it (CF_ACCOUNT_ID, CF_API_TOKEN)
    embedModel: env('KNOWLEDGE_EMBED_MODEL', '@cf/baai/bge-m3'),
    // keyword = TF-IDF in memory (~0 ms; as good as embeddings on this small corpus, measured 2026-12-23); embedding =
    // embed the question on Workers AI (+250-350 ms per turn; keyword ranking after KNOWLEDGE_EMBED_TIMEOUT_MS)
    search: (env('KNOWLEDGE_SEARCH', 'keyword') === 'embedding' ? 'embedding' : 'keyword') as 'embedding' | 'keyword',
    embedTimeoutMs: Number(env('KNOWLEDGE_EMBED_TIMEOUT_MS', '350')),
    topK: Number(env('KNOWLEDGE_TOP_K', '3')),
    minScore: Number(env('KNOWLEDGE_MIN_SCORE', '0.5')),
    maxChars: Number(env('KNOWLEDGE_MAX_CHARS', '1800')),
  },
  // describing one approved picture (server/src/vision, docs/architecture/vision-spec.md). VISION=off is the kill switch
  vision: {
    enabled: env('VISION', 'off') === 'on',
    // workers-ai, or openai-compat for a model on our own machine (VISION_BASE_URL, VISION_MODEL)
    provider: env('VISION_PROVIDER', 'workers-ai'),
    // on = pictures may only go to a private address; anything else keeps the feature off
    localOnly: env('VISION_LOCAL_ONLY', 'off') === 'on',
    baseUrl: env('VISION_BASE_URL'),
    // empty = the provider's default (Workers AI: DeepSeek V4.1 flash, Gemma 4, Clef-flash; openai-compat: no fallback,
    // and the picture check asks VISION_MODEL). The fallback always runs at the same provider
    model: env('VISION_MODEL'),
    fallbackModel: env('VISION_FALLBACK_MODEL'),
    checkModel: env('VISION_CHECK_MODEL'),
    // per model call; a whole look gets at most VISION_TOTAL_MS
    timeoutMs: Number(env('VISION_TIMEOUT_MS', '3000')),
    totalMs: Number(env('VISION_TOTAL_MS', '8000')),
    // how long a request waits for the visitor's picture (camera prompt, covering, preview)
    requestMs: Number(env('VISION_REQUEST_MS', '120000')),
    perSession: Number(env('VISION_PER_SESSION', '3')),
    gapMs: Number(env('VISION_GAP_MS', '20000')),
    perIpPerHour: Number(env('VISION_PER_IP_PER_HOUR', '10')),
    perDay: Number(env('VISION_PER_DAY', '100')),
    // the describer's fixed prompt and the reply rules for that turn
    promptFile: resolve(env('VISION_PROMPT_FILE', 'config/vision.md')),
  },
  turnstile: {
    // both needed; either empty = Turnstile off (local dev, the offline installation)
    siteKey: env('TURNSTILE_SITE_KEY'),
    secret: env('TURNSTILE_SECRET'),
  },
  // sentiment-adaptive tone (server/src/mood.ts, docs/architecture/server.md). TONE=off turns all of it off
  tone: {
    enabled: env('TONE', 'on') !== 'off',
    file: resolve(env('TONE_FILE', 'config/tone.md')),
    // a small Workers AI model that runs beside the reply LLM to refine the word list's label; empty = word list only
    model: env('MOOD_MODEL'),
    // the most the first speech request waits for that model, ms
    waitMs: Number(env('MOOD_WAIT_MS', '50')),
    // per-mood ElevenLabs stability/style/speed; 'off' = always the voice's saved settings
    voice: env('TONE_VOICE', 'on') !== 'off',
  },
  guardrails: {
    // non-persona safety rules prepended to every system prompt; mounted like the persona
    file: resolve(env('GUARDRAILS_FILE', 'config/guardrails.md')),
    // the fixed check on what he says about his daughters (server/src/guard/reply-filter.ts): names and replacement lines.
    // It has no off switch; the server doesn't start without the file
    replyFilterFile: resolve(env('REPLY_FILTER_FILE', 'config/reply-filter.json')),
    // Llama Guard on input and on each reply sentence before it is shown or spoken (fails closed); 'off' disables
    moderation: env('MODERATION', 'on') !== 'off',
    moderationModel: env('MODERATION_MODEL', '@cf/meta/llama-guard-3-8b'),
    // per check; a timeout counts as unsafe (fail closed). Retries only after an error or timeout, within the same turn
    moderationTimeoutMs: Number(env('MODERATION_TIMEOUT_MS', '1500')),
    moderationRetries: Number(env('MODERATION_RETRIES', '0')),
  },
  http: {
    // idle keep-alive for provider connections (server/src/http.ts); 0 = Node's default (4 s)
    keepAliveMs: Number(env('HTTP_KEEPALIVE_MS', '60000')),
    // max sockets per origin; 0 = unlimited
    connections: Number(env('HTTP_CONNECTIONS', '0')),
    // origins warmed (HEAD) when a visitor starts talking; empty = off
    prewarmOrigins: list(env('HTTP_PREWARM_ORIGINS', 'https://api.cloudflare.com,https://api.elevenlabs.io')),
  },
  // problem reports filed as public GitHub issues (server/src/reports, docs/architecture/problem-reports.md). Off without a
  // token; operator = only with BUG_REPORTS_OPERATOR_TOKEN
  reports: {
    mode: (['on', 'operator'].includes(env('BUG_REPORTS')) ? env('BUG_REPORTS') : 'off') as 'off' | 'operator' | 'on',
    // fine-grained, this repository only, Issues read and write
    token: env('GITHUB_ISSUES_TOKEN'),
    repo: env('GITHUB_ISSUES_REPO', 'owynrichen/owyn.ai'),
    operatorToken: env('BUG_REPORTS_OPERATOR_TOKEN'),
    // tries, refused ones included
    perIpPerHour: Number(env('BUG_REPORTS_PER_IP_PER_HOUR', '5')),
    perHour: Number(env('BUG_REPORTS_PER_HOUR', '10')),
    perDay: Number(env('BUG_REPORTS_PER_DAY', '30')),
  },
  metrics: {
    // GET /metrics requires `Authorization: Bearer <token>`; empty = /metrics off
    token: env('PROMETHEUS_METRICS_TOKEN'),
    // label on owyn_turn_stage_seconds, to compare pipeline variants (A/B) on the same dashboard
    variant: env('METRICS_VARIANT', 'default'),
  },
};

// Streaming STT decides the end of the turn on the server (input.endpoint), so the client's VAD hangover is only the
// fallback: VAD_HANGOVER_STREAM_MS replaces VAD_HANGOVER_MS in that mode.
if (config.stt.mode === 'stream') {
  config.voice.serverEndpoint = true;
  const h = Number(env('VAD_HANGOVER_STREAM_MS'));
  if (env('VAD_HANGOVER_STREAM_MS') !== '' && Number.isFinite(h)) config.voice.hangoverMs = h;
}
