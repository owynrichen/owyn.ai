// The session protocol between the client and any session server (docs/PLAN.md#the-key-boundary-the-session-protocol).
// The client depends only on these messages, never on which STT/LLM/TTS or speech-to-speech engine is behind them.
// JSON text frames carry these messages; binary frames carry raw audio (client: PCM16 mono at the rate announced in
// session.start; server: the format announced in audio.start).

export const PROTOCOL_VERSION = 1;

export type ClientMessage =
  | { type: 'session.start'; protocol: number; inputSampleRate?: number }
  | { type: 'text.input'; text: string }
  | { type: 'audio.end' }
  | { type: 'interrupt' };

/** One timed mouth shape, in seconds from the start of the turn's audio. */
export type Viseme = { t: number; viseme: string; weight: number };

export type ServerMessage =
  | { type: 'session.ready'; protocol: number; sessionId: string }
  | { type: 'transcript.partial' | 'transcript.final'; text: string }
  | { type: 'reply.text.delta'; text: string }
  | { type: 'reply.text.done'; text: string }
  | { type: 'audio.start'; mimeType: string; sampleRate?: number }
  | { type: 'visemes'; items: Viseme[] }
  | { type: 'turn.end' }
  | { type: 'error'; code: string; message: string };
