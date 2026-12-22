# Session protocol, engines and lip-sync

The browser talks to the session server over one WebSocket (`/ws`; `wss://` on https pages). The client depends only
on `shared/protocol.ts`; which LLM/TTS (or a future speech-to-speech model) sits behind it is server config.

## Messages (protocol 3)

JSON text frames carry messages; binary frames carry audio.

| Direction | Message | Meaning |
| --- | --- | --- |
| C -> S | `session.start {protocol, inputSampleRate?, turnstileToken?}` | First message. A protocol mismatch gets `error protocol`. With Turnstile on (`/api/config` returns `turnstileSiteKey`), a fresh token is required, else `error challenge_failed` and close 4003. The guardrails and persona are (re)loaded here. |
| C -> S | `text.input {text}` | A typed question (max `MAX_INPUT_CHARS` = 500). |
| C -> S | `interrupt` | Stop the current turn: cancels the in-flight LLM and TTS requests. |
| C -> S | `audio.end`, binary PCM16 | Reserved for voice input (Phase 2). |
| S -> C | `session.ready {protocol, sessionId, limits?}` | Session usable. `limits`: `{maxSessionSeconds, idleSeconds}`. |
| S -> C | `service.status {state, message?}` | After `session.ready` and on every change: `normal`, `text_only` (replies without audio) or `closed` (turns refused until 00:00 UTC). From the daily spend cap ([security.md](security.md#daily-spend-cap-serversrcguardspendts-pricests)). |
| S -> C | `reply.text.delta {text}` / `reply.text.done {text}` | Streamed reply text (captions); `done` carries the full text. |
| S -> C | `audio.start {mimeType, sampleRate}` | Before a turn's first audio frame. Today `audio/pcm;encoding=s16le;channels=1` at 24 kHz. |
| S -> C | binary | Raw PCM16 mono audio, in order, gapless within the turn. |
| S -> C | `visemes {items: [{t, viseme, weight}]}` | Timed mouth shapes; `t` is seconds from the turn's first audio sample, each held until the next. Optional: engines without alignment send none. |
| S -> C | `turn.end {reason}` | `complete`, `interrupted` or `error`. Sent when the server has sent everything; the client may still be playing. |
| S -> C | `error {code, message}` | `bad_json`, `bad_request`, `busy`, `rate_limited`, `too_long`, `protocol`, `engine`, `internal`, `challenge_failed`, `closed` (spend cap), `limited` (session caps; then close 4029), `session_ended` (idle 4000 or time limit 4001). `message` is safe to show. |

Close codes 4000/4001/4003/4029 (`CLOSE_CODES`) mean the server ended the session on purpose; the client then waits
for a click or key before reconnecting. With moderation on, `reply.text.delta` arrives a sentence at a time (each
sentence is released only after it passes the check), and a blocked reply ends with a canned refusal.
`GET /api/config` returns the public client config: `{turnstileSiteKey, serviceState}`.

Viseme names are the Oculus 15: `viseme_sil, viseme_PP, viseme_FF, viseme_TH, viseme_DD, viseme_kk, viseme_CH,
viseme_SS, viseme_nn, viseme_RR, viseme_aa, viseme_E, viseme_I, viseme_O, viseme_U`.

### Why raw PCM

The server sends 24 kHz PCM16 (48 KB/s) rather than MP3. The client converts each frame to an `AudioBuffer` and
schedules it back to back on the `AudioContext` clock, so:
- the viseme clock and the audio clock are the same clock (`ctx.currentTime - turnStart`), with no decoder delay to guess;
- it works the same in every browser (MediaSource with `audio/mpeg` is missing or flaky on iOS Safari, and
  `decodeAudioData` needs whole MP3 files, not arbitrary stream chunks);
- the server can count samples to place each sentence exactly on the turn timeline.
The bandwidth is fine for short spoken replies. Opus would be the next step if it matters.

## Turn flow

```mermaid
sequenceDiagram
  participant C as Browser
  participant S as Session (main.ts)
  participant E as CascadeEngine
  participant L as LLM (OpenAI-compatible)
  participant T as TTS (ElevenLabs)
  C->>S: session.start
  S-->>C: session.ready
  C->>S: text.input
  S->>E: runTextTurn(history, persona, AbortSignal)
  E->>L: POST /chat/completions (stream)
  loop SSE deltas
    L-->>E: delta
    E-->>C: reply.text.delta
  end
  Note over E: SentenceChunker emits sentence 1
  E->>T: stream/with-timestamps (sentence 1)
  T-->>E: PCM + character alignment
  E-->>C: audio.start, visemes, binary PCM
  Note over E: sentence 2 is requested as soon as sentence 1's audio starts
  E-->>C: reply.text.done
  E-->>C: more visemes + PCM, offset by the audio already sent
  S-->>C: turn.end (complete)
  opt Stop
    C->>S: interrupt
    S->>E: abort() cancels LLM and TTS fetches
    S-->>C: turn.end (interrupted)
  end
```

## Server engines (`server/src/engines/`)

- `types.ts`: `LLM.streamChat(messages, signal)` yields text; `TTS.speak(text, signal, previousText)` yields
  `{audio: PCM16, visemes?}`; `ConversationEngine.runTextTurn` emits protocol messages. `index.ts` picks adapters
  from env (`config.ts`).
- `openai-llm.ts`: any OpenAI-compatible `/chat/completions` with `stream: true` (Workers AI today; Ollama,
  llama.cpp, vLLM later). Only `delta.content` is used; reasoning deltas are dropped. `LLM_EXTRA_BODY` is merged into
  the request; prod sets `{"chat_template_kwargs":{"enable_thinking":false}}` because Gemma 4 otherwise thinks
  for seconds before answering.
- `elevenlabs-tts.ts`: `POST /v1/text-to-speech/{voice}/stream/with-timestamps?output_format=pcm_24000`, model
  `eleven_flash_v2_5` (lowest latency). The response is newline-delimited JSON with base64 audio and character
  alignment measured from the start of that request's audio. `previous_text` keeps prosody across sentences.
- `cascade.ts`: streams LLM text to the client, cuts it into sentences (`chunker.ts`: at least 20 chars, forced split
  past 220), speaks them in order with one sentence of prefetch, and shifts each sentence's visemes by the audio
  already sent (`samples / sampleRate`), adding `viseme_sil` at each sentence end.
- `visemes.ts`: grapheme -> viseme mapper (common digraphs like `th`, `sh`, `ch`, `ph`, `ee`, `oo` first, then single
  letters); repeats merge, vowels get weight 1, consonants 0.7, silence 0. A phonemizer can replace it later.
- `sse.ts`: SSE and NDJSON stream parsers.

Session (`main.ts`): the system prompt is `config/guardrails.md` + the persona from `PERSONA_FILE`, reloaded per
session; history capped at `HISTORY_TURNS` exchanges. Input <= 500 chars, one turn at a time (`busy`),
`TURNS_PER_MINUTE` per connection (default 6), reply capped at `MAX_REPLY_CHARS` (default 600; the LLM request is
aborted there) and `LLM_MAX_TOKENS`. Per-IP and global limits, Turnstile, the spend cap, moderation and metrics are in
[security.md](security.md). Engines report usage through `TurnOutput.usage(kind, model, units)` and take
`voice`, `inputCheck`, `moderate` and `refusal` in the turn context. Each turn logs its duration, time to first text
and audio and the day's spend, never the text.

## Client (`src/`)

- `session.ts`: `SessionClient`, reconnects with jittered backoff (0.5 s .. 15 s).
- `player.ts`: `SpeechPlayer` schedules PCM with a 120 ms lead, drops frames from an interrupted turn, and returns
  mouth weights per frame: from the viseme track (60 ms crossfade) or, if a turn has no visemes, from the
  `AnalyserNode` RMS (`viseme_aa` + some `viseme_O`), which is the fallback for engines without alignment.
- `avatar.ts`: `setVisemes(weights)` derives ARKit `jawOpen` from the visemes and smooths everything. If
  `/models/head.glb` loads (GLTFLoader + MeshoptDecoder), weights drive morph targets with the same names; otherwise
  the placeholder mouth scales.
- `audio.ts`: the recorder stays for Phase 2; the Record button says voice input is coming soon.

## Testing

`npm test` (vitest): viseme mapper, sentence chunker, SSE/NDJSON parsers, and the guards (limits, IP trust, spend
state machine and persistence, Turnstile, moderation parsing, metering and moderation gating in the cascade). End to end against real services:
`npx tsx scripts/smoke-ws.ts ws://127.0.0.1:3100/ws` checks event order and prints time to first text and audio. `scripts/eval-guardrails.ts` runs the adversarial
prompts ([security.md](security.md#guardrails-and-moderation-configguardrailsmd-serversrcguardmoderationts)).
