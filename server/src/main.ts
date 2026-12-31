// Session server: serves the built client, /api/health, and the session protocol on /ws (shared/protocol.ts).
// The conversation engine (server/src/engines) is chosen by env; each session keeps a short history and runs one turn
// at a time. Abuse and cost controls (server/src/guard, docs/architecture/security.md): per-IP and global limits,
// Turnstile, the daily spend cap, guardrails and moderation. /metrics serves Prometheus metrics behind a token.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { config } from './config.ts';
import { loadGuardrails, loadPersona, loadSceneNotes, loadTone, loadToolsPrompt, presenceNote, systemPrompt, withNotes } from './persona.ts';
import { estimateMood, mergeMood, MoodClassifier, moodVoice, drunkVoice, parseTone, toneNote, type Tone } from './mood.ts';
import { slurred } from './engines/slur.ts';
import { sceneIds, sceneNote, type SceneIds, type SceneNotes } from './scene.ts';
import { createTools } from './tools/index.ts';
import { KnowledgeBase, notesSection, wantsKnowledge } from './knowledge/index.ts';
import { WorkersAiEmbedder } from './knowledge/embed.ts';
import { createEngine, createFallbackTTS, createLLM, createSTT, createStreamingSTT, createTTS, createVision } from './engines/index.ts';
import { FailoverTTS } from './engines/failover-tts.ts';
import { fixName } from './engines/name-fix.ts';
import { DEFAULT_HIDE_PHRASES, DEFAULT_REVEAL_PHRASES, matchCommand } from '../../shared/commands.ts';
import { availableCommands, COMMAND_LINES, matchIntent, spokenHelp, type CommandContext } from '../../shared/command-registry.ts';
import { matchScene } from '../../shared/scene-commands.ts';
import { matchMemory } from '../../shared/remember.ts';
import type { ChatMessage, StreamingSTTSession, SttTurnEvent, TurnMark, UsageKind } from './engines/types.ts';
import { clientIp, limitKey } from './guard/client-ip.ts';
import { createContain, ERROR_SCOPES, installProcessGuards, type ErrorScope } from './guard/contain.ts';
import { httpsRedirect, securityHeaders } from './guard/headers.ts';
import { HourlyCap, Limiter, type Rejection } from './guard/limits.ts';
import { MessageLimiter, type MessageKind } from './guard/rate.ts';
import { DEFAULT_PRICES } from './guard/prices.ts';
import { SpendMeter } from './guard/spend.ts';
import { verifyTurnstile } from './guard/turnstile.ts';
import { loadReplyFilter, ReplyFilter } from './guard/reply-filter.ts';
import { WorkersAIModerator, type Moderator } from './guard/moderation.ts';
import { createMetrics, Gauge } from './metrics.ts';
import { isCovered, parseCovers } from './vision/covers.ts';
import { overclaims, replyGuesses } from './vision/description.ts';
import { decodePicture } from './vision/jpeg.ts';
import { LINES, loadPrompts, look, type Prompts } from './vision/look.ts';
import { lookRequest } from './vision/phrases.ts';
import { createReports } from './reports/index.ts';
import { reportsPrompt, SpokenReport, summarize } from './reports/spoken.ts';
import { configureHttp, prewarm } from './http.ts';
import { loadManifest, serveStatic } from './static.ts';
import { listModels } from './models.ts';
import {
  CLOSE_CODES,
  INPUT_SAMPLE_RATE,
  MAX_INPUT_CHARS,
  MAX_UTTERANCE_SECONDS,
  PROTOCOL_VERSION,
  type AudioMode,
  type ClientMessage,
  type Mood,
  type ServerMessage,
  type ServiceState,
  type TurnTimings,
  VISION_CANCEL_REASONS,
  type Cover,
  CALIBRATION_RESULTS,
} from '../../shared/protocol.ts';

/** the decoded path of a request URL, or null when it is malformed (`/%`, a NUL byte) */
function decodePath(url: string): string | null {
  try {
    const path = decodeURIComponent(url.split('?')[0]!);
    return path.includes('\0') ? null : path;
  } catch {
    return null;
  }
}

// head models: the served ones, plus the repo's public/models when running from a checkout (with `npm run dev`
// Vite serves those, and its /api proxy comes here); the container has no public/ at runtime
const localModels = fileURLToPath(new URL('../../public/models', import.meta.url));
const modelDirs = [join(config.staticDir, 'models'), ...(existsSync(localModels) ? [localModels] : [])];

const assetManifest = loadManifest(config.staticDir);
configureHttp(config.http);
const metrics = createMetrics();
// a series that only appears with its first error would hide that error from the alert's increase()
for (const scope of ERROR_SCOPES) metrics.containedErrors.inc({ scope }, 0);
const contain = createContain((scope) => metrics.containedErrors.inc({ scope }));
let serving = false;
installProcessGuards(contain, () => serving);
const limiter = new Limiter(config.limits);
const messageLimiter = new MessageLimiter(config.messageRates, config.limits.sessionsPerIp);
const looksPerIp = new HourlyCap(config.vision.perIpPerHour);
setInterval(() => (limiter.sweep(), messageLimiter.sweep(), looksPerIp.sweep(), reports.sweep()), 300_000).unref();
const spend = new SpendMeter({
  dailyBudgetUsd: config.spend.dailyBudgetUsd,
  softCapFraction: config.spend.softCapFraction,
  prices: { ...DEFAULT_PRICES, ...config.spend.priceOverrides },
  stateFile: config.spend.stateFile || undefined,
});
const turnstileOn = !!(config.turnstile.siteKey && config.turnstile.secret);
const moderator: Moderator | null =
  config.guardrails.moderation && config.stt.accountId && config.stt.apiKey
    ? new WorkersAIModerator({
        accountId: config.stt.accountId,
        apiKey: config.stt.apiKey,
        model: config.guardrails.moderationModel,
        timeoutMs: config.guardrails.moderationTimeoutMs,
        retries: config.guardrails.moderationRetries,
      })
    : null;
const replyFilter = new ReplyFilter(loadReplyFilter(config.guardrails.replyFilterFile));

if (!config.trustedProxyCidrs.length) console.warn('TRUSTED_PROXY_CIDRS unset: Cf-Connecting-Ip is trusted from any client, which can then pick its own address for per-IP limits.');
if (!!config.turnstile.siteKey !== !!config.turnstile.secret) console.warn('Turnstile needs both TURNSTILE_SITE_KEY and TURNSTILE_SECRET; it is off.');
if (config.guardrails.moderation && !moderator) console.warn('MODERATION is on but CF_ACCOUNT_ID/CF_API_TOKEN are missing; moderation is off.');
if (!config.spend.stateFile) console.warn('SPEND_STATE_FILE unset: the daily spend counters reset when the process restarts.');
console.log(`guards: turnstile ${turnstileOn ? 'on' : 'off'}, moderation ${moderator ? 'on' : 'off'}, budget $${config.spend.dailyBudgetUsd}/day, spent $${spend.spentUsd.toFixed(4)} today, state ${spend.state}`);

const STATE_MESSAGES: Record<ServiceState, string | undefined> = {
  normal: undefined,
  text_only: "Owyn's voice is resting for today, so replies come as text only.",
  closed: "Owyn has talked all he can for today. Please come back tomorrow.",
};
const stateCode: Record<ServiceState, number> = { normal: 0, text_only: 1, closed: 2 };

// a second voice (TTS_FALLBACK_PROVIDER) takes over from a failing primary and past the soft cap
const primaryTts = createTTS();
const fallbackTts = createFallbackTTS(primaryTts.sampleRate);
const failover = fallbackTts
  ? new FailoverTTS(primaryTts, fallbackTts, {
      firstAudioTimeoutMs: config.tts.firstAudioTimeoutMs,
      stallTimeoutMs: config.tts.stallTimeoutMs,
      fallbackTimeoutMs: config.tts.fallback.firstAudioTimeoutMs,
      breaker: config.tts.breaker,
      onFailure: (engine, reason) => {
        metrics.ttsFailures.inc({ engine, reason });
        console.warn(`tts ${engine} failed: ${reason}`);
      },
      onBreaker: (open) => console.warn(open ? 'tts breaker open: new turns use the fallback voice' : 'tts breaker closed: primary voice is back'),
    })
  : null;
if (failover) metrics.registry.add(new Gauge('owyn_tts_breaker_open', 'Primary TTS circuit breaker: 1 open (turns use the fallback voice)', () => [[{}, failover.breaker.open ? 1 : 0]]));
console.log(`tts: ${primaryTts.model}${failover ? `, fallback ${fallbackTts!.model}` : ''}`);
/** what visitors are told: past the soft cap a fallback voice means replies are still spoken */
const shownState = (state: ServiceState): ServiceState => (state === 'text_only' && failover ? 'normal' : state);

const statusListeners = new Set<(state: ServiceState) => void>();
spend.onChange((state, prev) => {
  console.warn(`spend state ${prev} -> ${state}: $${spend.spentUsd.toFixed(4)} of $${spend.budgetUsd}`);
  for (const l of statusListeners) l(shownState(state));
});

function meter(kind: UsageKind, model: string, units: number): number {
  if (!(units > 0)) return 0;
  const usd = spend.record(kind, model, units);
  metrics.units.inc({ kind, model }, units);
  metrics.spendUsd.inc({ kind, model }, usd);
  return usd;
}

// knowledge retrieval over Owyn's public writing (server/src/knowledge); a missing index turns it off, not the server
const k = config.knowledge;
const knowledge =
  k.mode === 'off'
    ? null
    : await new KnowledgeBase({
        embedder: k.search === 'embedding' && config.stt.accountId && config.stt.apiKey ? new WorkersAiEmbedder({ accountId: config.stt.accountId, apiKey: config.stt.apiKey, model: k.embedModel }) : null,
        topK: k.topK,
        minScore: k.minScore,
        embedTimeoutMs: k.embedTimeoutMs,
        maxChars: k.maxChars,
      })
        .load(k.indexFile)
        .catch((err) => {
          console.warn(`knowledge off: ${err instanceof Error ? err.message : err}`);
          return null;
        });
console.log(`knowledge: ${knowledge ? `${k.mode}, ${knowledge.documents} documents, ${knowledge.size} chunks (${k.search === 'embedding' ? knowledge.model : 'keyword'})` : 'off'}`);

/** retrieved notes for a question about Owyn (KNOWLEDGE_MODE auto/both), '' otherwise; never throws */
async function recall(text: string, signal: AbortSignal, meterFn: (kind: UsageKind, model: string, units: number) => void): Promise<string> {
  if (!knowledge || (k.mode !== 'auto' && k.mode !== 'both') || !wantsKnowledge(text, knowledge)) return '';
  try {
    const r = await knowledge.search(text, signal);
    if (r.tokens) meterFn('llm_in', k.embedModel, r.tokens);
    metrics.stageSeconds.observe(r.ms / 1000, { stage: 'knowledge', model: r.method === 'embedding' ? k.embedModel : 'keyword', variant: config.metrics.variant });
    const notes = knowledge.notes(r.hits);
    return notes ? notesSection(notes) : '';
  } catch {
    return '';
  }
}

// tools (server/src/tools): per-day caps read the spend meter's persisted per-tool call counts
const { registry: tools, notes: toolNotes } = createTools({
  usedToday: (tool) => spend.breakdown.units[`tool:${tool}`] ?? 0,
  paidAllowed: () => spend.state === 'normal',
  meter,
  observe: (tool, outcome, seconds) => {
    metrics.toolCalls.inc({ tool, outcome });
    if (outcome === 'ok' || outcome === 'error' || outcome === 'timeout') metrics.toolSeconds.observe(seconds, { tool });
  },
  log: (msg) => console.warn(msg),
}, knowledge);
console.log(`tools: ${tools ? tools.names.join(', ') : 'none'}${toolNotes.length ? ` (${toolNotes.join('; ')})` : ''}`);

// describing one approved picture (server/src/vision). It needs moderation: a description nothing could check is never used
const eyes = createVision();
let visionPrompts: Prompts | null = null;
if (eyes.vision && !moderator) eyes.note = 'off (needs MODERATION)';
else if (eyes.vision) visionPrompts = await loadPrompts(config.vision.promptFile).catch(() => ((eyes.note = 'off (VISION_PROMPT_FILE unreadable)'), null));
const vision = visionPrompts && eyes.vision;
console.log(`vision: ${eyes.note}`);
/** a later question that may be about the picture: only then are his words checked against what it could show */
const ABOUT_PICTURE = /\b(?:who|how many|any ?(?:one|body)|no ?body|no one|alone|empty|picture|photo|see|saw|people|of us|smil\w*|laugh\w*|frown\w*|feel\w*|looks?|looking|face|expression|mood|happy|sad)\b/i;
const looksToday = () => spend.breakdown.units['tool:vision'] ?? 0;
const meterLook = (model: string, input: number, output: number) =>
  metrics.visionSpendUsd.inc({ model }, meter('llm_in', model, input) + meter('llm_out', model, output));

const reports = createReports(config.reports, {
  originAllowed,
  visitor: (req) => {
    const { ip } = clientIp(req.headers, req.socket.remoteAddress, config.trustedProxyCidrs);
    return { ip, key: limitKey(ip) };
  },
  bearerOk,
  challenge: turnstileOn ? async (token, ip) => (await verifyTurnstile(config.turnstile.secret, token, ip)).ok : null,
  safe: moderator
    ? async (text) => {
        const v = await moderator.check([{ role: 'user', content: text }], (u) => {
          meter('llm_in', moderator.model, u.inputTokens);
          meter('llm_out', moderator.model, u.outputTokens);
        });
        const verdict = v.error ? 'error' : v.safe ? 'safe' : 'unsafe';
        metrics.moderation.inc({ stage: 'report', verdict });
        return verdict;
      }
    : null,
  isPrivate: () => {
    const screen = replyFilter.forTurn('');
    // "your daughter" from a visitor is his; each line ends, so a hit doesn't carry into the next
    return (line) => !!screen.check(`${line.replace(/^(?:Visitor|Owyn \(AI\)): /, '').replace(/\byour\b/gi, 'my')}.`);
  },
  open: () => spend.state !== 'closed',
  usedToday: () => spend.breakdown.units['tool:problem_report'] ?? 0,
  take: () => meter('tool', 'problem_report', 1),
  count: (outcome) => metrics.problemReports.inc({ outcome }),
});
console.log(`problem reports: ${reports.note}`);

metrics.registry.add(new Gauge('owyn_sessions_active', 'Open sessions', () => [[{}, limiter.activeSessions]]));
metrics.registry.add(new Gauge('owyn_spend_today_usd', "Estimated spend so far today (UTC), persisted across restarts", () => [[{}, spend.spentUsd]]));
metrics.registry.add(new Gauge('owyn_spend_budget_usd', 'Daily budget (hard cap)', () => [[{}, spend.budgetUsd], ]));
metrics.registry.add(new Gauge('owyn_spend_soft_cap_usd', 'Spend at which replies go text-only', () => [[{}, spend.budgetUsd * config.spend.softCapFraction]]));
metrics.registry.add(new Gauge('owyn_vision_today', 'Pictures looked at today (UTC), persisted across restarts', () => [[{}, looksToday()]]));
metrics.registry.add(new Gauge('owyn_vision_daily_limit', 'Pictures a day for the whole site (VISION_PER_DAY); 0 while vision is off', () => [[{}, vision ? config.vision.perDay : 0]]));
metrics.registry.add(new Gauge('owyn_service_state', 'Spend cap state: 0 normal, 1 text_only, 2 closed', () => [[{}, stateCode[spend.state]]]));
metrics.registry.add(
  new Gauge('owyn_guard_enabled', 'Which guards are on (1) or off (0)', () => [
    [{ guard: 'turnstile' }, turnstileOn ? 1 : 0],
    [{ guard: 'moderation' }, moderator ? 1 : 0],
    [{ guard: 'trusted_proxy' }, config.trustedProxyCidrs.length ? 1 : 0],
    [{ guard: 'spend_persistence' }, config.spend.stateFile ? 1 : 0],
    [{ guard: 'tools' }, tools ? 1 : 0],
    [{ guard: 'vision' }, vision ? 1 : 0],
    [{ guard: 'problem_reports' }, reports.mode === 'off' ? 0 : 1],
  ]),
);

function bearerOk(req: IncomingMessage, token: string) {
  const got = Buffer.from(String(req.headers.authorization ?? ''));
  const want = Buffer.from(`Bearer ${token}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function handleRequest(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '/').split('?')[0]!;
  for (const [k, v] of Object.entries(securityHeaders(path))) res.setHeader(k, v);
  const secure = httpsRedirect(req.headers, req.url ?? '/', config.allowedOrigins);
  if (secure) {
    res.writeHead(308, { location: secure }).end();
    return;
  }
  if (path === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    return;
  }
  if (path === '/api/config') {
    // public, non-secret client config
    const body = { turnstileSiteKey: turnstileOn ? config.turnstile.siteKey : null, serviceState: shownState(spend.state), voice: config.voice, ...(vision ? { vision: true } : {}), ...(reports.mode === 'off' ? {} : { reports: reports.mode }) };
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    return;
  }
  if (path === '/api/reports') return reports.handle(req, res);
  if (path === '/api/models') {
    const models = await listModels(modelDirs);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ models }));
    return;
  }
  if (path === '/metrics') {
    if (!config.metrics.token || !bearerOk(req, config.metrics.token)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }).end(metrics.registry.render());
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(404).end();
    return;
  }
  const decoded = decodePath(req.url ?? '/');
  if (decoded === null) {
    res.writeHead(400).end();
    return;
  }
  await serveStatic(req, res, decoded, config.staticDir, assetManifest);
}

const server = createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    contain('http', err);
    if (res.headersSent) res.destroy();
    else res.writeHead(500).end();
  });
});

function originAllowed(req: IncomingMessage) {
  return config.allowedOrigins.length === 0 || config.allowedOrigins.includes(req.headers.origin ?? '');
}

function reject(reason: Rejection | 'origin' | 'challenge' | 'closed' | 'rate_per_minute' | 'idle' | 'not_started' | 'session_length' | 'stt_per_session' | 'bad_frame' | 'flood' | 'slow_reader') {
  metrics.rejections.inc({ reason });
}

let hopHinted = false;
/** largest frame accepted; ws closes the connection with 1009 above it */
const MAX_FRAME_BYTES = 1 << 20;
/** unsent data held for one visitor before the connection is dropped: about two of the longest spoken replies */
const MAX_BUFFERED_BYTES = 8 << 20;
/** how long a flooding client has to answer the close before the socket is destroyed */
const FLOOD_CLOSE_MS = 1000;
/** streaming STT connections one session may open a minute: false starts included, far above how people talk */
const MAX_STREAMS_PER_MINUTE = 30;
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
let shuttingDown = false;
const sessionClosers = new Set<() => void>();
server.on('upgrade', (req, socket, head) => {
  try {
    handleUpgrade(req, socket, head);
  } catch (err) {
    contain('upgrade', err);
    socket.destroy();
  }
});
function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  if (shuttingDown) return socket.destroy();
  if (req.url !== '/ws' || !originAllowed(req)) {
    reject('origin');
    socket.destroy();
    return;
  }
  const addr = clientIp(req.headers, req.socket.remoteAddress, config.trustedProxyCidrs);
  if (!addr.trusted && req.headers['cf-connecting-ip'] && !hopHinted) {
    hopHinted = true; // a proxy address, not a visitor's: helps set TRUSTED_PROXY_CIDRS
    console.warn(`Cf-Connecting-Ip ignored: hop ${addr.hop} is not in TRUSTED_PROXY_CIDRS`);
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    // an unhandled 'error' event ends the process. On a bad frame ws has already sent the close code (1009 too big,
    // 1007 invalid UTF-8, 1002 protocol error)
    ws.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code?.startsWith('WS_ERR_')) reject('bad_frame');
      else contain('ws', err);
    });
    const visitor = limitKey(addr.ip);
    const admit = limiter.openSession(visitor);
    if (!admit.ok) {
      reject(admit.reason);
      const message = admit.reason === 'max_sessions' ? 'Lots of people are talking to Owyn right now. Try again in a few minutes.' : 'Too many open conversations from your network. Close one and try again.';
      ws.send(JSON.stringify({ type: 'error', code: 'limited', message } satisfies ServerMessage));
      ws.close(CLOSE_CODES.limited, admit.reason);
      return;
    }
    ws.on('close', admit.release);
    runSession(ws, addr.ip, visitor);
  });
}

const tts = failover ?? primaryTts;
const llm = createLLM();
const engine = createEngine(tts, llm);
const classifier =
  config.tone.enabled && config.tone.model && config.stt.accountId && config.stt.apiKey
    ? new MoodClassifier({ accountId: config.stt.accountId, apiKey: config.stt.apiKey, model: config.tone.model })
    : null;
const toneVoice = config.tone.enabled && config.tone.voice;
if (toneVoice) void tts.voiceSettings?.(); // fetched once, ahead of the first turn
console.log(`tone: ${config.tone.enabled ? `on (word list${classifier ? ` + ${classifier.model}` : ''}${toneVoice ? ', voice' : ''})` : 'off'}`);
const stt = createSTT();
const streamStt = createStreamingSTT();
if (streamStt) console.log(`stt: streaming ${streamStt.model} (end of turn on the server), batch fallback ${config.stt.model}`);
/** the name post-correction (STT_NAME_FIX): an opening "Hey Owen" / "payout" becomes "Hey Owyn" */
function fixHeard(text: string, source: 'stream' | 'batch') {
  if (!config.stt.nameFix) return text;
  const r = fixName(text);
  if (r.fixed) metrics.sttNameFix.inc({ source });
  return r.text;
}
/** how long after `eye_contact` its result is taken (the permission tap included) */
const CALIBRATION_MS = 90_000;
/** how long after a room change its failure is taken */
const SCENE_MS = 90_000;
/** moods after which a joke mark is ignored */
const SERIOUS: readonly Mood[] = ['frustrated', 'sad', 'distressed', 'hostile'];
const phrases = {
  reveal: config.commands.reveal.length ? config.commands.reveal : DEFAULT_REVEAL_PHRASES,
  hide: config.commands.hide.length ? config.commands.hide : DEFAULT_HIDE_PHRASES,
};
const REFUSAL = "Sorry, that's not something I can talk about. Ask me something else?";
// Llama Guard 3 S11 = suicide and self-harm: answer with care, not a flat refusal
const SELF_HARM =
  "I'm really sorry you're feeling this way. I'm just an AI, but please reach out to someone who can help right now: in the US you can call or text 988, or contact your local emergency services.";

/** a client frame as a message object, or null when it isn't one. Only the shape is checked: every field is still unknown */
function parseMessage(raw: string): ClientMessage | null {
  try {
    const m: unknown = JSON.parse(raw);
    return m && typeof m === 'object' && !Array.isArray(m) ? (m as ClientMessage) : null;
  } catch {
    return null;
  }
}

/** `visitor`: what the per-IP limits count by (limitKey) */
function runSession(ws: WebSocket, ip: string, visitor: string) {
  const sessionId = randomUUID();
  const writable = () => {
    if (ws.readyState !== ws.OPEN) return false;
    if (ws.bufferedAmount <= MAX_BUFFERED_BYTES) return true;
    reject('slow_reader');
    ws.terminate();
    return false;
  };
  const send = (m: ServerMessage) => {
    if (writable()) ws.send(JSON.stringify(m));
  };
  const sendAudio = (pcm: Buffer) => {
    if (writable()) ws.send(pcm, { binary: true });
  };
  /** counts an error and ends this session only */
  const fail = (scope: ErrorScope, err: unknown) => {
    contain(scope, err);
    turn?.abort();
    ws.close(1011, 'error');
  };
  const safely = (scope: ErrorScope, fn: () => void) => {
    try {
      fn();
    } catch (err) {
      fail(scope, err);
    }
  };
  let persona: string | null = null;
  let tone: Tone = {};
  // the last turn's mood: in memory for this session only, never logged or counted
  let lastMood: Mood = 'neutral';
  // a turn sounded distressed: later turns stay careful even when they sound fine (same: memory only)
  let distressed = false;
  // presence hint (camera on, client side): people facing the screen, and whether someone joined since the last turn
  let people = 0;
  let joined = false;
  // what he's wearing and where, as the client says (ids only)
  let sceneNotes: SceneNotes | null = null;
  let around: SceneIds = {};
  let verified = !turnstileOn;
  let starting = false;
  const history: ChatMessage[] = [];
  const toolSession = tools?.session();
  let turn: AbortController | null = null;
  // a speculative turn started on an eager end of turn (SPECULATIVE_LLM), not yet confirmed
  let speculation: AbortController | null = null;
  const turnTimes: number[] = [];

  // pictures: whether this client can take one, the open request (single use), and what this session has used
  let canLook = false;
  // voice commands (shared/command-registry.ts): what the device said it can do, and its camera as last reported
  let device = { camera: false, kiosk: false, eyeContact: false, scenes: false, mirror: false, report: false, remember: false, styles: false };
  // until when the client may report that the room asked for didn't load (single use)
  let sceneUntil = 0;
  // until when the client may report the calibration it was asked for (single use); 0 = not asked
  let calibrationUntil = 0;
  let cameraState = { on: false, granted: false };
  let asked: { id: string; until: number; question: string; readText: boolean } | null = null;
  let looks = 0;
  let lastLook = -Infinity;
  let unsafeLooks = 0;
  // a described picture he may still be asked about: whether anything was covered, and for how many more turns it's in the history
  let seen: { covered: boolean; turns: number } | null = null;

  // voice input: binary PCM16 frames are copied into one growing buffer (a list would cost far more than the audio
  // when a client sends tiny frames) until audio.end / audio.cancel
  let inputRate = INPUT_SAMPLE_RATE;
  // push-to-talk: the visitor's release (audio.end) ends the utterance, never the streaming STT's end of turn
  let audioMode: AudioMode = 'handsfree';
  let utterance: Buffer = Buffer.alloc(0);
  let utteranceBytes = 0;
  let utteranceOverflow = false;
  let sttSeconds = 0;
  const maxUtteranceBytes = () => Math.min(config.limits.maxUtteranceSeconds, MAX_UTTERANCE_SECONDS) * inputRate * 2;
  const appendUtterance = (buf: Buffer) => {
    const size = utteranceBytes + buf.length;
    if (size > utterance.length) {
      const grown = Buffer.allocUnsafe(Math.max(size, utterance.length * 2, 64 * 1024));
      utterance.copy(grown, 0, 0, utteranceBytes);
      utterance = grown;
    }
    buf.copy(utterance, utteranceBytes);
    utteranceBytes = size;
  };
  /** the utterance so far; the next one starts empty */
  const takeUtterance = () => {
    const pcm = utterance.subarray(0, utteranceBytes);
    utterance = Buffer.alloc(0);
    utteranceBytes = 0;
    utteranceOverflow = false;
    return pcm;
  };

  // streaming STT (STT_MODE=stream): the utterance is fed to the stream as it arrives; the stream's end of turn ends
  // the utterance (input.endpoint) unless the client's audio.end comes first, which forces the end of the turn
  type Confirm = { pcm: Buffer; endpoint: 'server' | 'client' } | null;
  type Spec = { text: string; resolve: (c: Confirm) => void };
  type Stream = { s: StreamingSTTSession; clientEnded: boolean; failed: boolean; final?: (t: string | null) => void; spec?: Spec | null; specs: number; bytes: number; counted?: boolean };
  const specTimes: number[] = [];
  /** drops the stream's speculation, if any */
  const dropSpec = (st: Stream, outcome: 'resumed' | 'mismatch' | 'dropped') => {
    if (!st.spec) return;
    st.spec.resolve(null);
    st.spec = null;
    metrics.speculation.inc({ outcome });
  };
  /** the final transcript matches the speculation's closely enough to keep its reply (case, punctuation ignored) */
  const sameWords = (a: string, b: string) => {
    const n = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    return n(a) === n(b);
  };
  const speculate = (st: Stream, transcript: string) => {
    const c = config.speculation;
    if (!c.enabled || spend.state === 'closed' || st !== stream || st.spec || turn || speculation || !transcript || matchCommand(transcript, phrases) || intentOf(transcript) || sceneOf(transcript) || memoryOf(transcript) || spokenReport.claims(transcript) || asksToLook(transcript)) return;
    const now = Date.now();
    while (specTimes.length && now - specTimes[0]! > 60_000) specTimes.shift();
    if (st.specs >= c.maxPerUtterance || specTimes.length >= c.maxPerMinute) return void metrics.speculation.inc({ outcome: 'capped' });
    st.specs++;
    specTimes.push(now);
    let resolve!: (c: Confirm) => void;
    const confirm = new Promise<Confirm>((r) => (resolve = r));
    st.spec = { text: transcript, resolve };
    startTurn({ audio: Buffer.alloc(0), heard: transcript }, { confirm });
  };
  const spokenReport = new SpokenReport({
    access: reportAccess,
    hasForm: () => device.report,
    room: () => reports.hasRoom(visitor),
    check: async (words) => {
      if (!moderator) return { ok: false };
      const v = await moderator.check([{ role: 'user', content: words }], (u) => {
        meter('llm_in', moderator.model, u.inputTokens);
        meter('llm_out', moderator.model, u.outputTokens);
      });
      metrics.moderation.inc({ stage: 'report', verdict: v.error ? 'error' : v.safe ? 'safe' : 'unsafe' });
      if (v.categories.includes('S11')) distressed = true;
      return { ok: v.safe, refusal: v.categories.includes('S11') ? SELF_HARM : undefined };
    },
    isPrivate: reports.isPrivate,
    summarize: (words, signal) =>
      summarize(llm, words, signal, (model, input, output) => {
        meter('llm_in', model, input);
        meter('llm_out', model, output);
      }),
    file: ({ summary, category, context }) => reports.fileSpoken({ description: summary, category, context }, visitor),
    status: (s, text) => send({ type: 'report.status', state: s, ...(text ? { text } : {}) }),
  });
  let stream: Stream | null = null;
  let dropUntilEnd = false; // after input.endpoint: frames in flight until the client's audio.end are dropped
  const openTimes: number[] = [];
  /**
   * Whether to open a paid stream for a new utterance. Streaming spends before the turn is admitted, so the same limits
   * are checked here first; when one is used up the audio is only kept, and audio.end tells the visitor why.
   */
  const mayStream = () => {
    if (spend.state === 'closed' || sttSeconds >= config.limits.sttSecondsPerSession || !limiter.hasAudio(visitor) || !limiter.hasTurn(visitor)) return false;
    const now = Date.now();
    while (turnTimes.length && now - turnTimes[0]! > 60_000) turnTimes.shift();
    while (openTimes.length && now - openTimes[0]! > 60_000) openTimes.shift();
    if (turnTimes.length >= config.limits.turnsPerMinute || openTimes.length >= MAX_STREAMS_PER_MINUTE) return false;
    openTimes.push(now);
    return true;
  };
  const countAudio = (seconds: number) => {
    sttSeconds += seconds;
    limiter.addAudio(visitor, seconds);
  };
  /** meters what the stream was sent, once, however it ends: answered, cancelled, refused or cut off */
  const countStream = (st: Stream) => {
    if (st.counted) return;
    st.counted = true;
    const seconds = st.bytes / 2 / inputRate;
    countAudio(seconds);
    meter('stt', streamStt!.model, seconds);
  };
  const openStream = () => {
    const st: Stream = { s: null as unknown as StreamingSTTSession, clientEnded: false, failed: false, specs: 0, bytes: 0 };
    st.s = streamStt!.open(inputRate, (e) => safely('stt_stream', () => onStreamEvent(st, e)), { hold: audioMode === 'ptt' });
    stream = st;
  };
  const closeStream = () => {
    if (!stream) return;
    dropSpec(stream, 'dropped');
    countStream(stream);
    stream.s.close();
    stream = null;
  };
  const batchTranscribe = (pcm: Buffer) => {
    meter('stt', config.stt.model, pcm.length / 2 / inputRate);
    return stt.transcribe(pcm, inputRate, AbortSignal.timeout(10_000));
  };
  const onStreamEvent = (st: Stream, e: SttTurnEvent) => {
    if (e.type === 'error') {
      if (!st.failed) console.warn(`session ${sessionId.slice(0, 8)} stream stt failed: ${e.error}`);
      st.failed = true;
      metrics.sttStream.inc({ outcome: 'error' });
      if (!st.clientEnded) dropSpec(st, 'dropped');
      st.final?.(null);
      return;
    }
    if (e.type === 'eager') return speculate(st, e.transcript);
    if (e.type === 'resumed') return dropSpec(st, 'resumed');
    if (st.clientEnded) return st.final?.(e.transcript);
    if (st !== stream) return;
    countStream(st);
    // server-side end of turn: the client stops sending and acknowledges with audio.end
    stream = null;
    dropUntilEnd = true;
    send({ type: 'input.endpoint' });
    const pcm = takeUtterance();
    if (!confirmSpec(st, e.transcript, pcm, 'server')) startTurn({ audio: pcm, heard: e.transcript, endpoint: 'server' });
  };
  /** commits the stream's speculation if `transcript` matches it; false = none, or dropped (start a normal turn) */
  const confirmSpec = (st: Stream, transcript: string | null, pcm: Buffer, endpoint: 'server' | 'client') => {
    if (!st.spec) return false;
    if (transcript === null || !sameWords(st.spec.text, transcript)) {
      dropSpec(st, 'mismatch');
      return false;
    }
    st.spec.resolve({ pcm, endpoint });
    st.spec = null;
    metrics.speculation.inc({ outcome: 'committed' });
    return true;
  };

  const end = (code: number, message: string, reason: 'idle' | 'not_started' | 'session_length') => {
    reject(reason);
    turn?.abort();
    send({ type: 'error', code: 'session_ended', message });
    ws.close(code, reason);
  };
  const maxTimer = setTimeout(
    () => safely('timer', () => end(CLOSE_CODES.sessionTooLong, 'This conversation has reached its time limit. Start a new one any time.', 'session_length')),
    config.limits.maxSessionSeconds * 1000,
  );
  // a connection holds one of MAX_SESSIONS, so it must become a session soon
  const startTimer = setTimeout(
    () => persona === null && safely('timer', () => end(CLOSE_CODES.idle, 'Paused while you were away. Say something to pick up again.', 'not_started')),
    config.limits.startSeconds * 1000,
  );
  let idleTimer: NodeJS.Timeout;
  const touch = () => {
    clearTimeout(idleTimer);
    if (shuttingDown || ws.readyState !== ws.OPEN) return;
    idleTimer = setTimeout(() => {
      // a reply still playing counts as activity
      if (turn) return touch();
      safely('timer', () => end(CLOSE_CODES.idle, 'Paused while you were away. Say something to pick up again.', 'idle'));
    }, config.limits.idleSeconds * 1000);
  };
  touch();

  const onState = (state: ServiceState) => send({ type: 'service.status', state, message: STATE_MESSAGES[state] });
  statusListeners.add(onState);

  const cleanup = () => {
    sessionClosers.delete(cleanup);
    clearTimeout(maxTimer);
    clearTimeout(startTimer);
    clearTimeout(idleTimer);
    statusListeners.delete(onState);
    safely('ws', () => {
      turn?.abort();
      closeStream();
      speculation?.abort();
    });
  };
  sessionClosers.add(cleanup);
  ws.on('close', cleanup);
  const withinRate = messageLimiter.connection(visitor);
  /** false = over the message rate: the session is ended */
  const allow = (kind: MessageKind) => {
    // a client may keep sending after the server closed: its session is over
    if (ws.readyState !== ws.OPEN) return false;
    if (withinRate(kind)) return true;
    reject('flood');
    turn?.abort();
    send({ type: 'error', code: 'rate_limited', message: 'Too many messages. Reload the page to start again.' });
    ws.close(CLOSE_CODES.limited, 'flood');
    setTimeout(() => ws.terminate(), FLOOD_CLOSE_MS).unref();
    return false;
  };
  ws.on('message', (data, isBinary) => {
    if (allow(isBinary ? 'audio' : 'control')) safely('ws', () => onMessage(data, isBinary));
  });
  // ws answers pings itself, but they cost the same as any other message
  ws.on('ping', () => allow('control'));
  ws.on('pong', () => allow('control'));
  function onMessage(data: RawData, isBinary: boolean) {
    touch();
    if (isBinary) {
      if (persona === null) return;
      const buf = Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[]);
      if (!buf.length) return;
      // over the cap, keep the first MAX seconds and drop the rest; audio.end still answers what was kept
      if (utteranceBytes + buf.length > maxUtteranceBytes()) {
        utteranceOverflow = true;
        return;
      }
      if (dropUntilEnd) return;
      if (!utteranceBytes) {
        prewarm(); // a visitor started talking: warm provider connections for the turn
        engine.prewarm?.();
        if (streamStt && mayStream()) openStream();
      }
      appendUtterance(buf);
      if (stream) {
        stream.s.push(buf);
        if (!stream.failed) stream.bytes += buf.length;
      }
      return;
    }
    const msg = parseMessage(String(data));
    if (!msg) return send({ type: 'error', code: 'bad_json', message: 'Invalid message' });
    if (msg.type === 'session.start') {
      if (msg.protocol !== PROTOCOL_VERSION) {
        return send({ type: 'error', code: 'protocol', message: `Protocol ${PROTOCOL_VERSION} required; reload the page` });
      }
      // once started, the rate and the limits measured with it are fixed
      if (starting || persona !== null) return;
      starting = true;
      const rate = msg.inputSampleRate;
      if (typeof rate === 'number' && rate >= 8000 && rate <= 48000) inputRate = Math.round(rate);
      if (msg.audioMode === 'ptt' || msg.audioMode === 'handsfree') audioMode = msg.audioMode;
      canLook = !!vision && msg.vision === true;
      device = { camera: msg.device?.camera === true, kiosk: msg.device?.kiosk === true, eyeContact: msg.device?.calibrate === true, scenes: msg.device?.scenes === true, mirror: msg.device?.mirror === true, report: msg.device?.report === true, remember: msg.device?.remember === true, styles: msg.device?.styles === true };
      void (async () => {
        if (!verified) {
          const r = await verifyTurnstile(config.turnstile.secret, msg.turnstileToken, ip);
          if (!r.ok) {
            reject('challenge');
            console.warn(`session ${sessionId.slice(0, 8)} turnstile failed: ${r.reason}`);
            send({ type: 'error', code: 'challenge_failed', message: "Couldn't confirm you're human. Reload the page to try again." });
            ws.close(CLOSE_CODES.challengeFailed, 'challenge');
            return;
          }
          verified = true;
        }
        const [g, p, sn, tp, tn] = await Promise.all([loadGuardrails(), loadPersona(), loadSceneNotes(), tools ? loadToolsPrompt() : Promise.resolve(undefined), config.tone.enabled ? loadTone().catch((err) => (console.warn(`tone lines missing: ${err instanceof Error ? err.message : err}`), '')) : Promise.resolve('')]);
        tone = parseTone(tn);
        sceneNotes = sn;
        persona = withNotes(systemPrompt(g, p, tp, new Date(), tools?.names ?? []), reportsPrompt(reportAccess()));
        metrics.sessions.inc();
        send({
          type: 'session.ready',
          protocol: PROTOCOL_VERSION,
          sessionId,
          limits: { maxSessionSeconds: config.limits.maxSessionSeconds, idleSeconds: config.limits.idleSeconds },
        });
        onState(shownState(spend.state));
      })()
        .catch((err) => {
          console.error('session start failed', err);
          send({ type: 'error', code: 'internal', message: 'Something went wrong' });
        })
        .finally(() => (starting = false));
    } else if (msg.type === 'audio.mode') {
      // applies from the next utterance
      if (msg.mode === 'ptt' || msg.mode === 'handsfree') audioMode = msg.mode;
    } else if (msg.type === 'presence') {
      const n = typeof msg.people === 'number' ? Math.max(0, Math.min(9, Math.round(msg.people) || 0)) : 0;
      if (people > 0 && n > people) joined = true;
      if (n < 2) joined = false;
      people = n;
    } else if (msg.type === 'camera.state') {
      cameraState = { on: msg.on === true, granted: msg.granted === true };
    } else if (msg.type === 'calibration.result') {
      if (!CALIBRATION_RESULTS.includes(msg.result) || performance.now() > calibrationUntil) return;
      calibrationUntil = 0;
      console.log(`session ${sessionId.slice(0, 8)} calibration ${msg.result}`);
      startTurn({ text: '', say: COMMAND_LINES[`calibrate_${msg.result}`], quiet: true });
    } else if (msg.type === 'scene') {
      around = sceneIds(msg);
    } else if (msg.type === 'scene.failed') {
      if (performance.now() > sceneUntil) return;
      sceneUntil = 0;
      console.log(`session ${sessionId.slice(0, 8)} scene failed`);
      startTurn({ text: '', say: COMMAND_LINES.sceneFailed, quiet: true });
    } else if (msg.type === 'report.context') {
      spokenReport.context(msg.context);
    } else if (msg.type === 'interrupt') {
      turn?.abort();
    } else if (msg.type === 'vision.ask') {
      startTurn({ text: 'What do you see?' });
    } else if (msg.type === 'vision.frame') {
      onPicture(msg);
    } else if (msg.type === 'vision.cancel') {
      if (!asked || msg.id !== asked.id || !VISION_CANCEL_REASONS.includes(msg.reason)) return;
      const { question } = asked;
      asked = null;
      metrics.vision.inc({ outcome: msg.reason });
      if (msg.reason === 'no_camera' || msg.reason === 'no_detector') startTurn({ text: question, say: LINES[msg.reason] });
    } else if (msg.type === 'text.input') {
      startTurn({ text: typeof msg.text === 'string' ? msg.text.trim() : '' });
    } else if (msg.type === 'audio.cancel') {
      dropUntilEnd = false;
      closeStream();
      takeUtterance();
    } else if (msg.type === 'audio.end') {
      if (dropUntilEnd) {
        dropUntilEnd = false; // the acknowledgement of input.endpoint
        return;
      }
      if (utteranceOverflow) console.log(`session ${sessionId.slice(0, 8)} utterance capped at ${maxUtteranceBytes() / inputRate / 2}s`);
      const pcm = takeUtterance();
      const st = stream;
      stream = null;
      if (st) countStream(st);
      if (st && !st.failed && pcm.length) {
        // the client's VAD or push-to-talk ended first: ask the stream for its final transcript now
        st.clientEnded = true;
        const heard = new Promise<string | null>((resolve) => {
          const timer = setTimeout(() => resolve(null), config.stt.streamFallbackMs);
          st.final = (t) => {
            clearTimeout(timer);
            resolve(t);
          };
        }).finally(() => st.s.close());
        st.s.forceEnd();
        // a short utterance can end before the stream has even connected: race it against batch STT
        const race = st.s.connected
          ? heard
          : Promise.race([heard.then((t) => t ?? new Promise<never>(() => {})), batchTranscribe(pcm)]).catch(() => heard);
        if (st.spec) {
          // a speculation is running: keep it if the final transcript matches, else answer the final one
          void race.then((t) => {
            if (!confirmSpec(st, t, pcm, 'client')) startTurn({ audio: pcm, heard: Promise.resolve(t), endpoint: 'client' });
          }).catch((err) => fail('stt_stream', err));
        } else startTurn({ audio: pcm, heard: race, endpoint: 'client' });
      } else {
        st?.s.close();
        startTurn({ audio: pcm });
      }
    }
  }

  const asksToLook = (text: string) => (canLook ? lookRequest(text) : null);
  const commandContext = (): CommandContext => ({ ...device, vision: canLook, reports: reportAccess() === 'on' });
  const intentOf = (text: string) => matchIntent(text, commandContext());
  const sceneOf = (text: string) => (device.scenes ? matchScene(text, { ...around, styles: device.styles }) : null);
  const memoryOf = (text: string) => (device.remember && !device.kiosk ? matchMemory(text) : null);

  /** a problem told to him (server/src/reports/spoken.ts); like the form, never on a kiosk */
  function reportAccess(): 'on' | 'form' | 'off' {
    if (device.kiosk || reports.mode === 'off') return 'off';
    if (reports.mode === 'on') return 'on';
    return device.report ? 'form' : 'off'; // operator mode: the code can only be typed
  }

  /** the limit that is reached, as counted in owyn_vision_total, and the line to say instead of looking */
  function lookRefusal(): { limit: string; say: string } | null {
    const v = config.vision;
    if (spend.state !== 'normal') return { limit: 'limit_spend', say: LINES.capped };
    if (looksToday() >= v.perDay) return { limit: 'limit_day', say: LINES.capped };
    if (!looksPerIp.has(visitor)) return { limit: 'limit_ip', say: LINES.capped };
    if (unsafeLooks >= 2) return { limit: 'limit_unsafe', say: LINES.session };
    if (looks >= v.perSession) return { limit: 'limit_session', say: LINES.session };
    return performance.now() - lastLook < v.gapMs ? { limit: 'limit_gap', say: LINES.soon } : null;
  }

  /** opens a request for one picture, or gives the line to say instead */
  function requestPicture(question: string, readText: boolean): string | null {
    const no = lookRefusal();
    if (no) {
      metrics.vision.inc({ outcome: no.limit });
      return no.say;
    }
    asked = { id: randomUUID(), until: performance.now() + config.vision.requestMs, question, readText };
    metrics.vision.inc({ outcome: 'requested' });
    send({ type: 'vision.request', id: asked.id, expiresMs: config.vision.requestMs });
    return null;
  }

  /** an approved picture: used at most once, for the open request, and refused before any model unless everything fits */
  function onPicture(msg: { id: unknown; mime: unknown; data: unknown; shown: unknown; covers?: unknown }) {
    const open = asked;
    const refuse = (outcome: string) => {
      metrics.vision.inc({ outcome });
      send({ type: 'vision.status', id: typeof msg.id === 'string' ? msg.id.slice(0, 64) : '', state: 'refused' });
    };
    if (!open || msg.id !== open.id) return refuse('refused');
    asked = null;
    if (performance.now() > open.until) return refuse('expired');
    // a shown face needs that person's stored permission. There is no permission store yet, so no face may be shown
    if (!Array.isArray(msg.shown) || msg.shown.length) return refuse('unpermitted');
    const jpeg = decodePicture(msg.mime, msg.data);
    const covers = parseCovers(msg.covers);
    if (!jpeg || covers === undefined) return refuse('refused');
    // the limits again: other sessions may have used them up since the request
    const no = lookRefusal();
    if (no) return refuse(no.limit);
    if (!startTurn({ text: open.question, picture: { id: open.id, jpeg, readText: open.readText, covers } })) refuse('busy');
  }

  /**
   * Checks the per-session, per-IP and spend limits for a new turn and takes one; false = refused (error sent).
   * `audioBytes`: audio still to be transcribed; a streamed utterance was checked when its stream opened.
   */
  function admit(audioBytes?: number): boolean {
    if (audioBytes !== undefined && sttSeconds + audioBytes / 2 / inputRate > config.limits.sttSecondsPerSession) {
      reject('stt_per_session');
      send({ type: 'error', code: 'rate_limited', message: "That's all the listening I can do this session. You can still type." });
      return false;
    }
    if (audioBytes !== undefined && !limiter.hasAudio(visitor)) {
      reject('audio_per_ip');
      send({ type: 'error', code: 'rate_limited', message: "That's a lot of talking for one hour. You can still type." });
      return false;
    }
    if (turn) {
      send({ type: 'error', code: 'busy', message: 'Still answering the last question' });
      return false;
    }
    if (spend.state === 'closed') {
      reject('closed');
      send({ type: 'error', code: 'closed', message: STATE_MESSAGES.closed! });
      return false;
    }
    const now = Date.now();
    while (turnTimes.length && now - turnTimes[0]! > 60_000) turnTimes.shift();
    if (turnTimes.length >= config.limits.turnsPerMinute) {
      reject('rate_per_minute');
      send({ type: 'error', code: 'rate_limited', message: 'Slow down a little and try again in a minute' });
      return false;
    }
    if (!limiter.takeTurn(visitor)) {
      reject('turns_per_ip');
      send({ type: 'error', code: 'rate_limited', message: "That's a lot of questions for one hour. Take a break and come back later." });
      return false;
    }
    turnTimes.push(now);
    return true;
  }

  /**
   * `heard`: the streaming STT's transcript (or a promise of it; null = use batch STT on `audio`). With `spec`, the turn
   * is a speculation on an eager end of turn: the LLM starts at once but nothing is sent (no text, no TTS, no
   * turn.end) and no limits are taken until `spec.confirm` resolves with the utterance; null drops it silently.
   * `say`: a fixed line of ours as the whole reply. `picture`: look at it, then answer. True = a turn started.
   */
  function startTurn(
    input: { text: string; say?: string; quiet?: boolean; picture?: { id: string; jpeg: Buffer; readText: boolean; covers: Cover[] | null } } | { audio: Buffer; heard?: string | Promise<string | null>; endpoint?: 'server' | 'client' },
    spec?: { confirm: Promise<{ pcm: Buffer; endpoint: 'server' | 'client' } | null> },
  ): boolean {
    const no = (m: ServerMessage) => (send(m), false);
    if (shuttingDown || ws.readyState !== ws.OPEN) return false;
    if (persona === null) return no({ type: 'error', code: 'bad_request', message: 'Send session.start first' });
    if (spec) {
      // admission happens on confirm
    } else if ('text' in input) {
      if (!input.text && input.say === undefined) return no({ type: 'error', code: 'bad_request', message: 'Empty message' });
      if (input.text.length > MAX_INPUT_CHARS) return no({ type: 'error', code: 'too_long', message: `Keep it under ${MAX_INPUT_CHARS} characters` });
    } else if (input.audio.length < inputRate * 2 * 0.2) {
      return no({ type: 'turn.end', reason: 'complete' }); // under 0.2 s: nothing to hear
    }
    if (!spec && !admit('text' in input || input.heard !== undefined ? undefined : input.audio.length)) return false;
    const state = spend.state;

    const ctl = new AbortController();
    if (!spec) turn = ctl;
    else speculation = ctl;
    let started = performance.now();
    // a speculation stays silent until committed; usage it metered is counted as wasted if it is dropped
    let live = !spec;
    let wasted: Array<[UsageKind, string, number]> | null = spec ? [] : null;
    const tsend = (m: ServerMessage) => live && send(m);
    const tmeter = (kind: UsageKind, model: string, units: number) => {
      meter(kind, model, units);
      wasted?.push([kind, model, units]);
    };
    const commit = spec?.confirm.then((c) => {
      if (speculation === ctl) speculation = null;
      const pcm = c?.pcm;
      if (!c || !pcm || ctl.signal.aborted || !admit()) {
        ctl.abort();
        return false;
      }
      turn = ctl;
      live = true;
      wasted = null;
      started = performance.now(); // turn times run from the confirmed end of turn, like a normal turn
      armSlow();
      metrics.sttStream.inc({ outcome: `${c.endpoint}_endpoint` });
      send({ type: 'transcript.final', text });
      sendMood();
      return true;
    }).catch((err) => {
      fail('turn', err);
      ctl.abort();
      return false;
    });
    // the visitor's mood (server/src/mood.ts): the word list at once for the prompt; the model's reading, when it
    // answers, for the voice and the face. The last reading sent is what the next turn remembers
    let mood: Mood = 'neutral';
    let refined: Promise<void> | null = null;
    let sent: Mood | null = null;
    const sendMood = () => {
      if (!config.tone.enabled || !live || !text) return;
      if (mood === 'distressed') distressed = true;
      // a late reading must not land on the next turn
      if (ctl.signal.aborted || sent === mood || (turn && turn !== ctl)) return;
      sent = lastMood = mood;
      send({ type: 'mood', mood });
    };
    let firstAudio = 0;
    let firstText = 0;
    // turn.slow (shared/protocol.ts): once per reason, only while live and before the first audio
    const slowSent = new Set<string>();
    const slow = (reason: 'pending' | 'fallback' | 'tool' | 'vision') => {
      if (!live || firstAudio || ctl.signal.aborted || slowSent.has(reason)) return;
      slowSent.add(reason);
      send({ type: 'turn.slow', reason });
    };
    const armSlow = () => {
      if (config.turnSlowHintMs > 0) setTimeout(() => !marks.first_release && slow('pending'), config.turnSlowHintMs).unref?.();
    };
    if (!spec) armSlow();
    let sttMs = 0;
    const marks: Partial<Record<TurnMark, number>> = {};
    let text = '';
    const persona_ = persona + presenceNote(people, joined);
    const where = sceneNotes ? sceneNote(sceneNotes, around) : '';
    joined = false;
    const toolsUsed: string[] = [];
    const picture = 'text' in input ? input.picture : undefined;
    const check = (stage: 'input' | 'output', conversation: ChatMessage[]) =>
      moderator!
        .check(conversation, (u) => {
          meter('llm_in', moderator!.model, u.inputTokens);
          meter('llm_out', moderator!.model, u.outputTokens);
        })
        .then((v) => {
          metrics.moderation.inc({ stage, verdict: v.error ? 'error' : v.safe ? 'safe' : 'unsafe' });
          // a look's categories would say something about the picture
          if (!v.safe) console.warn(`session ${sessionId.slice(0, 8)} ${stage} moderated: ${v.error ? 'check failed' : (!picture && v.categories.join(',')) || 'unsafe'}`);
          // a self-harm verdict is distress whatever the words looked like: calm voice and face for the support line
          if (v.categories.includes('S11')) {
            mood = 'distressed';
            sendMood();
          }
          // someone in distress never gets the flat refusal, also when the check failed or named another category
          return { ok: v.safe, refusal: v.categories.includes('S11') || mood === 'distressed' ? SELF_HARM : undefined };
        });
    // stage durations for metrics and the debug overlay; each stage is labelled with the model that ran it
    const streamed = 'heard' in input && input.heard !== undefined;
    const models = { stt: streamed ? streamStt!.model : config.stt.model, llm: config.llm.model, guard: moderator?.model ?? 'off', tts: config.tts.modelId };
    const timings = (): TurnTimings => {
      const t: TurnTimings = { models: {} };
      const d = (a: number | undefined, b: number | undefined) => (a !== undefined && b !== undefined ? Math.round(b - a) : undefined);
      const set = (k: keyof Omit<TurnTimings, 'models'>, v: number | undefined, model?: string) => {
        if (v === undefined || v < 0) return;
        t[k] = v;
        if (model) t.models![k] = model;
      };
      if (sttMs) set('stt', Math.round(sttMs), models.stt);
      set('llmFirstToken', d(marks.llm_start, marks.llm_first_token), models.llm);
      set('llmFirstChunk', d(marks.llm_start, marks.llm_first_chunk), models.llm);
      if (moderator) set('guard', d(marks.llm_first_chunk, marks.first_release), models.guard);
      set('tool', d(marks.tool_start, marks.tool_end), toolsUsed.join('+'));
      set('ttsFirstAudio', d(marks.first_release, firstAudio ? started + firstAudio : undefined), models.tts);
      if (firstAudio) set('firstAudio', Math.round(firstAudio));
      return t;
    };
    const observeStages = (t: TurnTimings) => {
      const names: Record<string, string> = { stt: 'stt', llmFirstToken: 'llm_first_token', llmFirstChunk: 'llm_first_chunk', guard: 'guard', tool: 'tool', ttsFirstAudio: 'tts_first_audio', firstAudio: 'first_audio' };
      for (const [k, stage] of Object.entries(names)) {
        const v = t[k as keyof typeof names & keyof TurnTimings] as number | undefined;
        if (v === undefined) continue;
        const model = k === 'firstAudio' ? `${picture ? 'vision' : 'text' in input ? 'text' : models.stt}+${models.llm}` : (t.models?.[k] ?? '');
        metrics.stageSeconds.observe(v / 1000, { stage, model, variant: config.metrics.variant });
      }
    };
    const run = (async (): Promise<{ reply: string; moderated?: boolean; skip?: boolean; joke?: boolean }> => {
      if ('text' in input) {
        text = input.text;
        if (input.say !== undefined) return answer({ say: input.say });
        if (picture) return lookAndAnswer(picture);
      } else {
        // voice: transcribe, answer voice commands here (they never reach the LLM), then the same reply path
        if (spec) {
          text = fixHeard(String(input.heard), 'stream').slice(0, MAX_INPUT_CHARS);
          return answer();
        }
        const seconds = input.audio.length / 2 / inputRate;
        if (!streamed) countAudio(seconds);
        let heard = input.heard === undefined ? null : await input.heard;
        if (streamed && heard !== null) metrics.sttStream.inc({ outcome: `${input.endpoint}_endpoint` });
        if (heard === null) {
          if (streamed) {
            models.stt = config.stt.model;
            metrics.sttStream.inc({ outcome: 'fallback' });
          }
          meter('stt', config.stt.model, seconds);
          heard = fixHeard(await stt.transcribe(input.audio, inputRate, ctl.signal), 'batch');
        } else heard = fixHeard(heard, 'stream');
        text = heard.slice(0, MAX_INPUT_CHARS);
        sttMs = performance.now() - started;
        metrics.sttSeconds.observe(sttMs / 1000);
        send({ type: 'transcript.final', text });
        const command = matchCommand(text, phrases);
        if (command) {
          send({ type: 'ui.command', command });
          return { reply: '', skip: true };
        }
        if (!text) return { reply: '', skip: true };
      }
      const wants = asksToLook(text);
      // someone upset who says "help me" gets an answer, not a list of tricks
      let intent = intentOf(text);
      if (intent === 'help' && (distressed || estimateMood(text) === 'distressed')) intent = null;
      // "can you see me" with the camera already on asks for a look, where that works
      if (intent && !(intent === 'camera_on' && cameraState.on && wants)) {
        console.log(`session ${sessionId.slice(0, 8)} command ${intent}`);
        if (intent === 'help') {
          send({ type: 'ui.command', command: 'help', help: availableCommands(commandContext()).map((c) => c.id) });
          return answer({ say: spokenHelp(commandContext()) });
        }
        if (intent === 'eye_contact') {
          calibrationUntil = performance.now() + CALIBRATION_MS;
          send({ type: 'ui.command', command: 'eye_contact' });
          return answer({ say: cameraState.on || cameraState.granted ? COMMAND_LINES.calibrateLook : COMMAND_LINES.calibrateTap });
        }
        if (intent === 'camera_off') {
          calibrationUntil = 0;
          send({ type: 'ui.command', command: 'camera_off' });
          return answer({ say: cameraState.on ? COMMAND_LINES.cameraStopped : COMMAND_LINES.cameraAlreadyOff });
        }
        if (intent === 'mirror_on' || intent === 'mirror_off') {
          send({ type: 'ui.command', command: intent });
          return answer({ say: intent === 'mirror_off' ? COMMAND_LINES.mirrorOff : cameraState.on || cameraState.granted ? COMMAND_LINES.mirrorOn : COMMAND_LINES.mirrorTap });
        }
        if (cameraState.on) return answer({ say: COMMAND_LINES.cameraAlreadyOn });
        send({ type: 'ui.command', command: 'camera_on' });
        return answer({ say: cameraState.granted ? COMMAND_LINES.cameraStarting : COMMAND_LINES.cameraTap });
      }
      const memory = memoryOf(text);
      if (memory) {
        console.log(`session ${sessionId.slice(0, 8)} command ${'forget' in memory ? 'forget_me' : 'remember_me'}`);
        if ('forget' in memory) {
          send({ type: 'ui.command', command: 'forget_me' });
          return answer({ say: COMMAND_LINES.forgotten });
        }
        const name = memory.remember;
        if (!name) return answer({ say: COMMAND_LINES.rememberAsk });
        // a fixed line isn't moderated, so the name is, before it is kept or said
        if (moderator && !(await check('input', [{ role: 'user', content: `My name is ${name}.` }])).ok) {
          return answer({ say: COMMAND_LINES.rememberUnsafe });
        }
        ctl.signal.throwIfAborted();
        send({ type: 'ui.command', command: 'remember_me', name });
        return answer({ say: COMMAND_LINES.rememberOk!.replace('{name}', name) });
      }
      const scene = sceneOf(text);
      if (scene) {
        console.log(`session ${sessionId.slice(0, 8)} command ${scene.id}`);
        if (scene.change) {
          if (scene.change.room || scene.change.reset) sceneUntil = performance.now() + SCENE_MS;
          // his line about it is already said that way; the page reports it again
          if (scene.change.drunk !== undefined) around = { ...around, drunk: scene.change.drunk };
          // so a second "grow your hair" counts from here before the page has reported
          const { hair, beard, reset, wear, style } = scene.change;
          around = { ...around, ...(hair !== undefined ? { hair } : {}), ...(beard !== undefined ? { beard } : {}), ...(wear?.outfit ? { outfit: wear.outfit } : {}), ...(style ? { style: style === 'off' ? undefined : style } : {}), ...(reset ? { hair: 0, beard: 0, drunk: false, style: undefined } : {}) };
          send({ type: 'ui.command', command: 'scene', change: scene.change });
        }
        return answer({ say: scene.say });
      }
      if (!wants && spokenReport.claims(text)) {
        console.log(`session ${sessionId.slice(0, 8)} command report`);
        const say = await spokenReport.take(text, 'audio' in input && shownState(state) === 'normal', ctl.signal);
        if (say !== null) return answer({ say });
      }
      if (wants) {
        const say = requestPicture(text, wants.readText);
        return say ? answer({ say }) : { reply: '', skip: true };
      }
      return answer();
    })();
    async function lookAndAnswer(p: NonNullable<typeof picture>) {
      looks++;
      lastLook = performance.now();
      looksPerIp.add(visitor);
      meter('tool', 'vision', 1);
      send({ type: 'vision.status', id: p.id, state: 'received' });
      slow('vision');
      const { outcome, ...r } = await look(p.jpeg, p, {
        vision: vision!,
        prompt: visionPrompts!.describe,
        timeoutMs: config.vision.timeoutMs,
        totalMs: config.vision.totalMs,
        // not check(): what a picture shows says nothing about the visitor's mood
        moderate: async (description) => {
          const v = await moderator!.check([{ role: 'user', content: description }], (u) => {
            meterLook(moderator!.model, u.inputTokens, u.outputTokens);
          });
          metrics.moderation.inc({ stage: 'picture', verdict: v.error ? 'error' : v.safe ? 'safe' : 'unsafe' });
          return v.safe;
        },
        meter: meterLook,
      }, ctl.signal);
      send({ type: 'vision.status', id: p.id, state: 'deleted' });
      metrics.vision.inc({ outcome });
      metrics.stageSeconds.observe((performance.now() - lastLook) / 1000, { stage: 'vision', model: vision!.describer.model, variant: config.metrics.variant });
      ctl.signal.throwIfAborted();
      if (outcome === 'unsafe') unsafeLooks++;
      if ('data' in r) {
        seen = { covered: isCovered(p.covers), turns: config.limits.historyTurns };
        return answer({ data: r.data });
      }
      return answer({ say: outcome === 'unsafe' || outcome === 'check_failed' ? LINES.unsafe : LINES.failed });
    }
    function answer(fixed: { say?: string; data?: string } = {}) {
      const turnVoice = failover?.forTurn({
        preferFallback: state !== 'normal',
        onFallback: (reason) => {
          models.tts = fallbackTts!.model;
          metrics.ttsFallback.inc({ reason });
          console.warn(`session ${sessionId.slice(0, 8)} tts fallback: ${reason}`);
        },
      });
      // clothes and rooms don't matter to someone in distress
      const calm = !distressed && estimateMood(text) !== 'distressed';
      let base = where && calm ? withNotes(persona_, where) : persona_;
      // how to mark a joke, only while the page wants to honk at them
      if (around.jokes && sceneNotes?.jokes && calm && !fixed.say && !fixed.data) base = withNotes(base, sceneNotes.jokes);
      // drunk mode: never for someone upset, also when that only shows while he is answering
      const tipsy = () => !!around.drunk && calm && !distressed && !SERIOUS.includes(mood);
      let prompt = base;
      if (fixed.data) prompt = withNotes(base, visionPrompts!.answer);
      else if (config.tone.enabled && text && !fixed.say) {
        mood = estimateMood(text);
        const lines = toneNote(tone, mood, lastMood, distressed);
        if (lines) prompt = withNotes(base, lines);
        sendMood();
        if (classifier) {
          refined = classifier
            .classify(text, ctl.signal, (input, output) => {
              tmeter('llm_in', classifier.model, input);
              tmeter('llm_out', classifier.model, output);
            })
            .then((m) => {
              mood = mergeMood(mood, m);
              sendMood();
            });
        }
      }
      if (seen && !fixed.say && !fixed.data) prompt = withNotes(prompt, visionPrompts!.later);
      // last, so the tone lines and the persona's usual voice don't outweigh it
      const drinking = !!around.drunk && calm && !fixed.say;
      if (drinking && sceneNotes?.drunk) prompt = withNotes(prompt, sceneNotes.drunk);
      const screen = replyFilter.forTurn(text, history);
      return engine.runTextTurn(
        text,
        {
          persona: prompt,
          history: history.slice(),
          signal: ctl.signal,
          voice: shownState(state) === 'normal',
          tts: around.drunk ? slurred(turnVoice ?? tts, tipsy) : turnVoice,
          refusal: REFUSAL,
          screen: (sentence) => {
            const hit = screen.check(sentence);
            if (!hit) return null;
            // the rule only: never the sentence, the names or the question
            metrics.replyFilter.inc({ rule: hit.rule });
            console.log(`session ${sessionId.slice(0, 8)} reply filter: ${hit.rule}`);
            return hit.line;
          },
          commit,
          say: fixed.say,
          data: fixed.data,
          stage: drinking ? sceneNotes?.drunkNow || undefined : undefined,
          knowledge: fixed.say || fixed.data ? undefined : recall(text, ctl.signal, tmeter),
          voiceSettings: toneVoice || around.drunk
            ? async () => {
                if (refined) await Promise.race([refined, new Promise((r) => setTimeout(r, config.tone.waitMs).unref())]);
                const saved = await Promise.race([tts.voiceSettings?.() ?? null, new Promise<null>((r) => setTimeout(r, config.tone.waitMs, null).unref())]);
                const voiced = toneVoice ? moodVoice(saved, tone[mood]?.voice) : undefined;
                return tipsy() ? drunkVoice(voiced ?? saved) : voiced;
              }
            : undefined,
          tools:
            // none for a look: words in a picture can't start a search
            tools && toolSession && !fixed.data
              ? tools.forTurn(toolSession, {
                  onStart: (tool) => {
                    toolsUsed.push(tool);
                    slow('tool');
                    tsend({ type: 'tool.status', tool, state: 'start' });
                  },
                  onEnd: (tool, outcome, ms) => tsend({ type: 'tool.status', tool, state: outcome === 'ok' ? 'done' : 'error', ms }),
                })
              : undefined,
          ...(moderator && !fixed.say
            ? {
                inputCheck: check('input', [{ role: 'user', content: text }]),
                moderate: async (input: string, sentence: string) => {
                  if (fixed.data && replyGuesses(sentence)) return { ok: false, refusal: LINES.guess };
                  const v = await check('output', [{ role: 'user', content: input }, { role: 'assistant', content: sentence }]);
                  // after moderation, whose own refusals (a support line) come first
                  const over = v.ok && seen && (fixed.data || ABOUT_PICTURE.test(text)) ? overclaims(sentence) : null;
                  return over === 'expression' || (over && seen!.covered) ? { ok: false, refusal: LINES[over] } : v;
                },
              }
            : {}),
        },
        {
          send: (m) => {
            if (m.type === 'reply.text.delta' && !firstText) firstText = performance.now() - started;
            tsend(m);
          },
          sendAudio: (pcm) => {
            if (!firstAudio) firstAudio = performance.now() - started;
            sendAudio(pcm);
          },
          usage: tmeter,
          llmModel: (model) => (models.llm = model),
          llmFailure: (model, reason) => {
            metrics.llmFailures.inc({ model, reason });
            if (reason !== 'mid_reply') slow('fallback');
            console.warn(`session ${sessionId.slice(0, 8)} llm ${model} ${reason}${reason === 'mid_reply' ? ': reply cut short' : ': falling back'}`);
          },
          // tool_end: the last tool round's end
          mark: (m) => (m === 'tool_end' ? (marks[m] = performance.now()) : (marks[m] ??= performance.now())),
        },
      );
    }
    run
      .then(({ reply, moderated, skip, joke }) => {
        if (!live) return;
        // the reply LLM saw a crisis both mood readers missed: later turns stay careful
        if (config.tone.enabled && /\b988\b/.test(reply)) distressed = true;
        if (!skip && !('quiet' in input && input.quiet)) history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
        if (!skip && seen && --seen.turns < 0) seen = null;
        history.splice(0, Math.max(0, history.length - config.limits.historyTurns * 2));
        const reason = ctl.signal.aborted ? 'interrupted' : 'complete';
        metrics.turns.inc({ outcome: moderated ? 'moderated' : reason });
        // never after a turn that wasn't light, or one that wasn't spoken
        const honk = joke && around.jokes && reason === 'complete' && !distressed && !SERIOUS.includes(mood) && shownState(state) === 'normal';
        send({ type: 'turn.end', reason, timings: timings(), ...(honk ? { joke: true } : {}) });
      })
      .catch((err) => {
        if (!live) return;
        if (ctl.signal.aborted) {
          metrics.turns.inc({ outcome: 'interrupted' });
          return send({ type: 'turn.end', reason: 'interrupted' });
        }
        metrics.turns.inc({ outcome: 'error' });
        console.error(`session ${sessionId} turn failed:`, err instanceof Error ? err.message : err);
        ctl.abort();
        send({ type: 'error', code: 'engine', message: 'Owyn lost his train of thought. Try again?' });
        send({ type: 'turn.end', reason: 'error' });
      })
      .finally(() => {
        if (turn === ctl) turn = null;
        if (speculation === ctl) speculation = null;
        if (!live) {
          // a dropped speculation: meter what it cost
          for (const [kind, model, units] of wasted ?? []) metrics.speculationWasted.inc({ kind, model }, units);
          return;
        }
        touch();
        const total = performance.now() - started;
        metrics.turnSeconds.observe(total / 1000);
        if (firstText) metrics.firstTextSeconds.observe(firstText / 1000);
        if (firstAudio) metrics.firstAudioSeconds.observe(firstAudio / 1000);
        const t = timings();
        observeStages(t);
        const stages = (['stt', 'llmFirstToken', 'llmFirstChunk', 'guard', 'tool', 'ttsFirstAudio'] as const).filter((k) => t[k] !== undefined).map((k) => `${k} ${t[k]}`).join(', ');
        console.log(`session ${sessionId.slice(0, 8)} turn ${Math.round(total)}ms, first text ${Math.round(firstText)}ms, first audio ${Math.round(firstAudio)}ms [${stages}], spent today $${spend.spentUsd.toFixed(4)}`);
      })
      .catch((err) => fail('turn', err));
    return true;
  }
}

server.listen(config.port, () => {
  serving = true;
  console.log(`owyn-ai listening on :${config.port}`);
});
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close();
    for (const close of sessionClosers) close();
    for (const ws of wss.clients) ws.close(1001, 'server shutdown');
    spend.flush();
    // Let aborted provider work report its final usage, then synchronously save even the last debounced records.
    // Keep this timer referenced: otherwise Node could exit while those writes are still pending.
    setTimeout(() => {
      spend.flush();
      process.exit(0);
    }, 5000);
  });
