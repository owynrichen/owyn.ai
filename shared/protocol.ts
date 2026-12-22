// The session protocol between the client and any session server (docs/architecture/session-protocol.md).
// The client depends only on these messages, never on which STT/LLM/TTS or speech-to-speech engine is behind them.
// JSON text frames carry these messages; binary frames carry raw audio (client: PCM16 mono at the rate announced in
// session.start; server: the format announced in audio.start, which precedes a turn's first binary frame).

export const PROTOCOL_VERSION = 2;

/** Server audio for a turn: raw signed 16-bit little-endian mono PCM at `sampleRate`. */
export const PCM16_MIME = 'audio/pcm;encoding=s16le;channels=1';

/** Limits the server enforces; the client uses them for its UI. */
export const MAX_INPUT_CHARS = 500;

export type ClientMessage =
  | { type: 'session.start'; protocol: number; inputSampleRate?: number }
  | { type: 'text.input'; text: string }
  | { type: 'audio.end' }
  | { type: 'interrupt' };

/**
 * One timed mouth shape: `t` is seconds from the first sample of the turn's audio, `viseme` an Oculus viseme name
 * (`viseme_sil`, `viseme_PP`, `viseme_FF`, `viseme_TH`, `viseme_DD`, `viseme_kk`, `viseme_CH`, `viseme_SS`,
 * `viseme_nn`, `viseme_RR`, `viseme_aa`, `viseme_E`, `viseme_I`, `viseme_O`, `viseme_U`), held until the next item.
 */
export type Viseme = { t: number; viseme: string; weight: number };

export type TurnEndReason = 'complete' | 'interrupted' | 'error';

export type ServerMessage =
  | { type: 'session.ready'; protocol: number; sessionId: string }
  | { type: 'transcript.partial' | 'transcript.final'; text: string }
  | { type: 'reply.text.delta'; text: string }
  | { type: 'reply.text.done'; text: string }
  | { type: 'audio.start'; mimeType: string; sampleRate: number }
  | { type: 'visemes'; items: Viseme[] }
  | { type: 'turn.end'; reason: TurnEndReason }
  | { type: 'error'; code: ErrorCode; message: string };

export type ErrorCode = 'bad_json' | 'bad_request' | 'busy' | 'rate_limited' | 'too_long' | 'protocol' | 'engine' | 'internal';
