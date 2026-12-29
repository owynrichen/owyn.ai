// Engine interfaces. Adapters implement these; config.ts picks them; the session only sees ConversationEngine.
import type { ServerMessage, Viseme } from '../../../shared/protocol.ts';

/** `tool` messages carry a tool result for `toolCallId`; an assistant message may carry the tool calls it made. */
export type ChatMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; toolCalls?: ToolCall[]; toolCallId?: string };

/** A function call requested by the LLM; `arguments` is the model's raw JSON text (validated before anything runs). */
export type ToolCall = { id: string; name: string; arguments: string };

/** A tool offered to the LLM (OpenAI function-calling format: JSON-schema parameters). */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

/** Tool calling for one LLM request. */
export type ToolOptions = {
  tools: ToolSpec[];
  /** none = the model must answer in text (tools are still declared because the history may contain tool messages) */
  choice: 'auto' | 'none';
  /** the complete tool calls, once the response has finished (not called for an aborted or failed response) */
  onToolCalls(calls: ToolCall[]): void;
};

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  /** the model that used them, when it differs from `LLM.model` (a fallback) */
  model?: string;
};

/** Optional per-call notifications from an LLM that may switch models (FallbackLLM). */
export type LLMEvents = {
  /** a model starts answering: 'primary' first, then 'fallback' after a timeout or error */
  onAttempt?(model: string, role: 'primary' | 'fallback'): void;
  /** a model failed: before its first token ('timeout' | 'error') or after text was already yielded ('mid_reply') */
  onFailure?(model: string, reason: 'timeout' | 'error' | 'mid_reply'): void;
};

export interface LLM {
  readonly model: string;
  /**
   * Streams the assistant reply as text deltas. Aborting `signal` cancels the request. `onUsage` gets the provider's
   * token counts when it reports them (at most once per call). With `tools`, a streamed tool call yields '' (a keep-alive:
   * the model is working) and the calls arrive through `tools.onToolCalls` when the response ends.
   */
  streamChat(messages: ChatMessage[], signal: AbortSignal, onUsage?: (u: TokenUsage) => void, events?: LLMEvents, tools?: ToolOptions): AsyncIterable<string>;
}

/** One piece of synthesized speech: PCM16 mono audio and, when the engine provides it, timed visemes. */
export type SpeechChunk = {
  audio: Buffer;
  /** seconds from the start of this `speak` call's audio */
  visemes?: Viseme[];
};

/** ElevenLabs-style voice settings; an engine that has none ignores them */
export type VoiceSettings = { stability?: number; similarity_boost?: number; style?: number; speed?: number; use_speaker_boost?: boolean };

export interface TTS {
  readonly sampleRate: number;
  /** model id, for the price table */
  readonly model: string;
  /** Synthesizes `text` as a stream of chunks. `previousText` helps prosody continuity across sentences. */
  speak(text: string, signal: AbortSignal, previousText?: string, settings?: VoiceSettings): AsyncIterable<SpeechChunk>;
  /**
   * Optional: one streaming synthesis for a whole reply, fed text as it is cleared (TTS_TRANSPORT=ws). Chunks are
   * gapless; viseme times are seconds from the stream's first sample.
   */
  openStream?(signal: AbortSignal, settings?: VoiceSettings): SpeechStream;
  /** Optional: the voice's saved settings, which per-mood adjustments start from (null = unknown) */
  voiceSettings?(): Promise<VoiceSettings | null>;
  /** Optional: get a connection ready for the next `openStream` (called when a visitor starts talking). */
  prewarm?(): void;
}

export interface SpeechStream extends AsyncIterable<SpeechChunk> {
  /** text cleared for speech (already moderated) */
  push(text: string): void;
  /** no more text: generate the rest and finish */
  end(): void;
}

/** A moderation outcome; `refusal` replaces the default refusal line (e.g. a support pointer for self-harm). */
export type CheckResult = { ok: boolean; refusal?: string };

/** Checks whether `sentence` (a reply sentence, given the user's input) may be shown and spoken. */
export type ModerateFn = (input: string, sentence: string) => Promise<CheckResult>;

export type TurnContext = {
  /** the full system prompt (guardrails + persona) */
  persona: string;
  history: ChatMessage[];
  signal: AbortSignal;
  /** false = text-only turn (spend soft cap): no TTS */
  voice?: boolean;
  /** this turn's voice, when it differs from the engine's (FailoverTTS.forTurn) */
  tts?: TTS;
  /**
   * speculative turn: the LLM starts now, but nothing (text, TTS) is released until this resolves true; false = the
   * speculation was dropped (the caller also aborts `signal`)
   */
  commit?: Promise<boolean>;
  /** resolves false if the user's input must not be answered; checked before any reply text is released */
  inputCheck?: Promise<CheckResult>;
  /** output moderation, per sentence, before the sentence is shown or spoken */
  moderate?: ModerateFn;
  /**
   * a fixed check on each reply sentence, in order, after `moderate` passed it; a string replaces that sentence and the
   * rest of the reply (server/src/guard/reply-filter.ts)
   */
  screen?: (sentence: string) => string | null;
  /** spoken instead of the reply when a check fails */
  refusal?: string;
  /** asked once, before the turn's first speech request; absent or undefined = the voice's own settings */
  voiceSettings?: () => Promise<VoiceSettings | undefined>;
  /** untrusted data for this turn, already wrapped; follows the visitor's words in their message, never in `history` */
  data?: string;
  /** a short instruction of ours for this turn, sent as a system message right before the visitor's words; not in `history` */
  stage?: string;
  /** a fixed line of ours to say instead of asking the LLM */
  say?: string;
  /** tools the LLM may call this turn (server/src/tools); absent = none */
  tools?: TurnTools;
  /**
   * retrieved notes for this question (server/src/knowledge): a system-prompt section, awaited before the first LLM
   * request; '' or a rejection = none
   */
  knowledge?: Promise<string>;
};

/**
 * The tools of one turn. The engine runs calls only once the turn is committed and its input passed moderation (a
 * speculative turn never triggers a paid call). Results are untrusted data, already wrapped for the LLM.
 */
export interface TurnTools {
  readonly specs: ToolSpec[];
  /** calls this turn may still make (per-turn, per-session and per-day caps) */
  remaining(): number;
  /** runs one call; never throws: failures come back as a short error result for the LLM */
  run(call: ToolCall, signal: AbortSignal): Promise<string>;
}

export type UsageKind = 'llm_in' | 'llm_out' | 'tts' | 'stt' | 'tool';

/** Points in a turn the engine reports for latency metrics (server/src/main.ts turns them into stage times). */
export type TurnMark = 'llm_start' | 'llm_first_token' | 'llm_first_chunk' | 'first_release' | 'tool_start' | 'tool_end';

export type TurnOutput = {
  /** latency marks, each reported at most once per turn */
  mark?(m: TurnMark): void;
  send(m: ServerMessage): void;
  sendAudio(pcm: Buffer): void;
  /** the LLM model now answering (changes when the fallback takes over), and failures, for metrics and logs */
  llmModel?(model: string, role: 'primary' | 'fallback'): void;
  llmFailure?(model: string, reason: 'timeout' | 'error' | 'mid_reply'): void;
  /** meters paid usage (tokens, characters, audio seconds) */
  usage?(kind: UsageKind, model: string, units: number): void;
};

/** Runs one turn: emits protocol messages and binary audio. Must stop promptly when `signal` aborts. */
export interface ConversationEngine {
  /** optional: a visitor started talking, get connections ready for the reply */
  prewarm?(): void;
  runTextTurn(input: string, ctx: TurnContext, out: TurnOutput): Promise<{ reply: string; moderated?: boolean; joke?: boolean }>;
}

/**
 * A streaming STT turn event: `eager` = probably done (a transcript to speculate on), `resumed` = the visitor kept
 * talking after `eager`, `end` = end of turn with the final transcript (`forced` when the server asked for it),
 * `error` = the stream failed (`transcript` is the best partial so far).
 */
export type SttTurnEvent =
  | { type: 'eager' | 'resumed'; transcript: string }
  | { type: 'end'; transcript: string; forced?: boolean }
  | { type: 'error'; transcript: string; error: string };

/** One utterance streamed to the STT while the visitor talks. */
export interface StreamingSTTSession {
  /** the stream is open (audio pushed before this is queued) */
  readonly connected: boolean;
  push(pcm: Buffer): void;
  /** the client ended the utterance (VAD or push-to-talk): finish the turn now */
  forceEnd(): void;
  close(): void;
}

export interface StreamingSTT {
  readonly model: string;
  /**
   * `hold` (push-to-talk): the visitor decides the end of the turn, so the stream's own end of turn ends nothing:
   * no `eager`/`resumed`, and `end` only after forceEnd(), with everything heard since open().
   */
  open(sampleRate: number, onEvent: (e: SttTurnEvent) => void, opts?: { hold?: boolean }): StreamingSTTSession;
}

export interface STT {
  /** Transcribes one utterance of PCM16 mono audio. Aborting `signal` cancels the request. */
  transcribe(pcm: Buffer, sampleRate: number, signal: AbortSignal): Promise<string>;
}

/** What the picture check found; `unsafe` covers sexual and violent content. */
export type PictureVerdict = { unsafe: boolean; document: boolean; orders: boolean };

export type UsageFn = (inputTokens: number, outputTokens: number) => void;

/** Describes one JPEG as JSON matching `schema`. It gets a fixed prompt only: never the visitor's words or a name. */
export interface PictureDescriber {
  readonly model: string;
  /** resolves to the parsed JSON, still unchecked; rejects on any failure, without quoting the provider's answer */
  describe(jpeg: Buffer, prompt: string, schema: Record<string, unknown>, signal: AbortSignal, onUsage?: UsageFn): Promise<unknown>;
}

/** Rejects when it can't tell: the caller treats that as unsafe. */
export interface PictureChecker {
  readonly model: string;
  check(jpeg: Buffer, signal: AbortSignal, onUsage?: UsageFn): Promise<PictureVerdict>;
}

export type Vision = { describer: PictureDescriber; fallback: PictureDescriber | null; checker: PictureChecker };
