// Engine interfaces. Adapters implement these; config.ts picks them; the session only sees ConversationEngine.
import type { ServerMessage, Viseme } from '../../../shared/protocol.ts';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface LLM {
  /** Streams the assistant reply as text deltas. Aborting `signal` cancels the request. */
  streamChat(messages: ChatMessage[], signal: AbortSignal): AsyncIterable<string>;
}

/** One piece of synthesized speech: PCM16 mono audio and, when the engine provides it, timed visemes. */
export type SpeechChunk = {
  audio: Buffer;
  /** seconds from the start of this `speak` call's audio */
  visemes?: Viseme[];
};

export interface TTS {
  readonly sampleRate: number;
  /** Synthesizes `text` as a stream of chunks. `previousText` helps prosody continuity across sentences. */
  speak(text: string, signal: AbortSignal, previousText?: string): AsyncIterable<SpeechChunk>;
}

/** Runs one turn: emits protocol messages and binary audio. Must stop promptly when `signal` aborts. */
export interface ConversationEngine {
  runTextTurn(
    input: string,
    ctx: { persona: string; history: ChatMessage[]; signal: AbortSignal },
    out: { send(m: ServerMessage): void; sendAudio(pcm: Buffer): void },
  ): Promise<{ reply: string }>;
}
