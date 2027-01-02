# Session protocol, engines and lip-sync

Last reviewed: 2027-01-01

The browser talks to the session server over one WebSocket (`/ws`; `wss://` on https pages). The client depends only
on `shared/protocol.ts`; which STT/LLM/TTS (or a future speech-to-speech model) sits behind it is server config. The
page itself (scene, face states, hidden UI, voice capture) is in [client.md](client.md).

## Messages (protocol 3)

JSON text frames carry messages; binary frames carry audio.

| Direction | Message | Meaning |
| --- | --- | --- |
| C -> S | `session.start {protocol, inputSampleRate?, turnstileToken?, vision?, device?}` | First message. A protocol mismatch gets `error protocol`. With Turnstile on (`/api/config` returns `turnstileSiteKey`), a fresh token is required, else `error challenge_failed` and close 4003. The guardrails and persona are (re)loaded here. Must arrive within `START_SECONDS` (60), else close 4000; once the session is ready, later ones are ignored. `vision: true` says the client can ask for consent, cover faces and send one picture ([Looking at a picture](#looking-at-a-picture)). `device {camera?, kiosk?, calibrate?, scenes?, mirror?, report?, remember?, styles?}` (additive): what [voice commands](#voice-commands) can do there. `device.styles` = the page's [`styles` switch](style-shaders.md) is on; without it style phrases aren't matched or listed. `device.remember` = it can keep the visitor's name in its own storage. |
| C -> S | `text.input {text}` | A typed question (max `MAX_INPUT_CHARS` = 500). |
| C -> S | `interrupt` | Stop the current turn: cancels the in-flight LLM and TTS requests. |
| C -> S | `presence {people}` | Additive, optional: with the camera on, how many people face the screen (0 = unknown/nobody; clamped 0-9), sent when it changes (stable 1.5 s). A count only: no identities or images. The server adds one line to the next turns' system prompt for 2+ people ("you two", "everyone"), noting "someone just joined" once after the count rises. Old servers ignore it; no protocol bump. |
| C -> S | `scene {outfit?, scene?, jokes?, drunk?, hair?, beard?, style?}` | Additive, optional: what Owyn is wearing and the room he's in, as ids only (`suit`, `study`; max 40 letters, digits, `-`, `_`). Sent on every new session and when either changes; each replaces the last. [Outfit and scene](#outfit-and-scene). Old servers ignore it; no protocol bump. `jokes: true`: the page wants to know which replies were jokes ([jokes](#marking-jokes)). `drunk: true`: [drunk mode](tts.md#drunk-mode); `ui.command scene` may carry `change.drunk`. `hair` / `beard` (additive): the length level asked for by voice, whole numbers kept within [`shared/looks.ts`](../../shared/looks.ts). `style` (additive): the id of the [style](style-shaders.md) on the picture, absent for none. |
| C -> S | binary | Voice input: raw PCM16 mono at `inputSampleRate` (default `INPUT_SAMPLE_RATE` = 16000), 20 ms frames. Frames accumulate into the current utterance; past `MAX_UTTERANCE_SECONDS` (15; `MAX_UTTERANCE_SECONDS` env may lower it) the rest is dropped. |
| C -> S | `audio.end` | End of the utterance: the server transcribes it, sends `transcript.final`, then answers on the same path as `text.input`. Under 0.2 s of audio just gets `turn.end`. Counts against the same turn limits. |
| C -> S | `audio.cancel` | Discard the utterance in progress (a false start). |
| C -> S | `audio.mode` | `{mode: 'ptt' \| 'handsfree'}`, from the next utterance (the client sends it at each speech start). `ptt`: only `audio.end` ends the utterance, never the server's streaming end of turn. `session.start` may carry the same as `audioMode`. Additive: no protocol bump; default `handsfree`. |
| C -> S | `camera.state {on, granted}` | Additive, from a `device.camera` client, when ready and on changes: is its camera on, and has the browser granted it (else turning it on needs a tap). |
| C -> S | `calibration.result {result}` | Additive: how the calibration asked for by `eye_contact` went: `ok`, `no_face`, `unsteady` or `kept`. Taken once, within 90 s of the request; he says that result's line. |
| C -> S | `scene.failed` | Additive: the room asked for by `ui.command scene` couldn't be shown. Taken once, within 90 s; he says so. |
| C -> S | `report.context {context}` | Additive: the page's technical details for the [report being told to him](problem-reports.md#by-voice), in answer to `report.status open`. Taken once per draft, checked against `REPORT_CONTEXT`; ignored without a draft. |
| C -> S | `vision.ask` | Additive: the "Show Owyn" button. The same as saying "What do you see?". |
| C -> S | `vision.frame {id, mime: 'image/jpeg', data, shown, covers?}` | Additive: the approved picture as base64, for the open request. `shown` lists uncovered faces and must be `[]` until permissions exist. `covers` (additive, at most 64): the areas covered, `{kind: 'face' \| 'maybe' \| 'tap', x, y, w, h}` in shares of the picture. `[]` = nothing covered; left out = unknown, treated as covered; anything malformed refuses the picture. |
| C -> S | `vision.cancel {id, reason}` | Additive: no picture will come: `declined`, `timeout`, `no_camera` or `no_detector`. For the last two he says a fixed line; otherwise nothing. |
| S -> C | `vision.request {id, expiresMs}` | Additive: ask the visitor for one picture; `turn.end` follows. Random id, single use, one open at a time (a new one replaces it). |
| S -> C | `vision.status {id, state}` | Additive: `received` (being looked at), `deleted` (gone from memory), `refused` (never looked at). |
| S -> C | `session.ready {protocol, sessionId, limits?}` | Session usable. `limits`: `{maxSessionSeconds, idleSeconds}`. |
| S -> C | `service.status {state, message?}` | After `session.ready` and on every change: `normal`, `text_only` (replies without audio) or `closed` (turns refused until 00:00 UTC). From the daily spend cap ([security.md](security.md#daily-spend-cap-serversrcguardspendts-pricests)). With a [fallback voice](tts.md), `text_only` is shown as `normal`. |
| S -> C | `turn.slow` | Additive hint, `{ reason: 'pending' \| 'fallback' \| 'tool' \| 'vision' }`: no reply text reached TTS within `TURN_SLOW_HINT_MS` (450 ms) of the turn's start (a speculative turn: of its commit), the LLM is falling back after its first-token timeout, or a tool call started (`tool`: the client plays a `lookup` filler, [tools.md](tools.md)), or a picture is being looked at (`vision`, to be treated like `tool`). At most once per reason per turn, never after the first audio. The client may start a short filler earlier (client.md, Fillers); clients that don't know it ignore it. No protocol bump. |
| S -> C | `tool.status {tool, state, ms?}` | Additive, for the `?debug=1` overlay: a tool call started (`start`) or finished (`done`, `error`, with `ms`). Names the tool only, never its arguments. `turn.end` `timings.tool` is first tool start to last tool end. Clients that don't know it ignore it; no protocol bump. |
| S -> C | `input.endpoint` | Streaming STT only (`/api/config` `voice.serverEndpoint`): the server decided the utterance is over (Flux end of turn) and is answering it. The client stops sending, sends `audio.end` as the acknowledgement (the server drops frames until then and ignores that `audio.end`) and shows "thinking". Additive: no protocol bump. |
| S -> C | `transcript.final {text}` | What STT heard (may be empty: then `turn.end`, no reply). `transcript.partial` is reserved; Whisper over REST is batch only. |
| S -> C | `mood {mood}` | Additive, optional: how the visitor sounded this turn (`upbeat`, `neutral`, `curious`, `frustrated`, `sad`, `distressed`, `hostile`; `MOODS`), from the words only. Sent after the input (voice: after `transcript.final`; a speculative turn: after its commit) and again if the second reading changes it, normally before the first audio. See [Visitor mood and tone](#visitor-mood-and-tone). Clients that don't know it ignore it; no protocol bump. |
| S -> C | `ui.command {command}` | A [voice command](#voice-commands), matched server-side. `reveal` / `hide` the controls (`shared/commands.ts`, `UI_REVEAL_PHRASES` / `UI_HIDE_PHRASES`), then `turn.end`. `camera_on` / `camera_off` (additive; only to a `device.camera` client) `eye_contact` (only to a `device.calibrate` one) `mirror_on` / `mirror_off` (only to a `device.mirror` one) and `scene` with `change {room?, wear?, hair?, beard?, honk?, paint?, wind?, framing?, face?, style?, reset?, drunk?}` (only to a `device.scenes` one; [voice-commands.md](voice-commands.md)), then a short spoken line and `turn.end`. `help {help: [ids]}` (additive): the commands to list, followed by the spoken summary. `remember_me {name}` / `forget_me` (only to a `device.remember` one). |
| S -> C | `report.status {state, text?}` | Additive: `open`: a report was started by voice, send `report.context`. `form` (only to a `device.report` client): open the page's form with `text` in it. |
| S -> C | `reply.text.delta {text}` / `reply.text.done {text}` | Streamed reply text (captions); `done` carries the full text. |
| S -> C | `audio.start {mimeType, sampleRate}` | Before a turn's first audio frame. Today `audio/pcm;encoding=s16le;channels=1` at 24 kHz. |
| S -> C | binary | Raw PCM16 mono audio, in order, gapless within the turn. |
| S -> C | `visemes {items: [{t, viseme, weight, phoneme?, stress?}]}` | Timed mouth shapes; `t` is seconds from the turn's first audio sample, each held until the next (one item per phoneme since owyn-vwb.8). `phoneme` (ARPAbet, no stress digit) and, on vowels, `stress` (1 primary in a content word, 2 secondary or function word, 0 unstressed) are optional additions (owyn-vwb.12); old clients ignore them. Items may arrive slightly out of order across messages; the client sorts. Optional: engines without alignment send none. |
| S -> C | `turn.end {reason, timings?, joke?}` | `complete`, `interrupted` or `error`. Sent when the server has sent everything; the client may still be playing. `timings` (optional, `TurnTimings`): the turn's server stage times in ms (`stt`, `llmFirstToken`, `llmFirstChunk`, `guard`, `ttsFirstAudio`, `firstAudio`) and the model behind each, shown in the `?debug=1` overlay ([latency](latency.md)). Additive: no protocol bump. `joke` (additive): see [jokes](#marking-jokes). |
| S -> C | `error {code, message}` | `bad_json`, `bad_request`, `busy`, `rate_limited`, `too_long`, `protocol`, `engine`, `internal`, `challenge_failed`, `closed` (spend cap), `limited` (session caps; then close 4029; a message flood sends `rate_limited`, then close 4029 with reason `flood`), `session_ended` (idle 4000 or time limit 4001). `message` is safe to show. |

Close codes 4000/4001/4003/4029 (`CLOSE_CODES`) mean the server ended the session on purpose; the client then waits
for a click or key before reconnecting. Standard codes 1002, 1007 and 1009 mean a bad frame, and 1011 a server error; the
client reconnects after those ([security.md](security.md#input-handling-and-crash-containment)). With moderation on, `reply.text.delta` arrives a sentence at a time (each
sentence is released only after it passes the check), and a blocked reply ends with a canned refusal.
`GET /api/config` returns the public client config: `{turnstileSiteKey, serviceState, voice}`, plus `vision: true` while looking is on; `voice` is the
client latency knobs (`VoiceTuning`: VAD hangover and extension, player lead, filler thresholds) from the server env.
`GET /api/models` lists the head models the server can serve (`{models: [{name, bytes}]}`, see
[client.md](client.md#head-models-apimodels)).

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

## Voice turns

```mermaid
sequenceDiagram
  participant C as Browser (mic worklet + VAD)
  participant S as Session (main.ts)
  participant W as Workers AI Whisper
  participant E as CascadeEngine
  C->>S: binary PCM16 frames (pre-roll + speech)
  Note over C: VAD hears 700 ms of silence (or push-to-talk released)
  C->>S: audio.end
  S->>W: POST /ai/run/@cf/openai/whisper-large-v3-turbo {audio: base64 WAV}
  W-->>S: {text}
  S-->>C: transcript.final
  alt voice command
    S-->>C: ui.command, turn.end
  else question
    S->>E: runTextTurn(text) (same as text.input)
    E-->>C: reply.text.delta, audio.start, visemes, PCM, turn.end
  end
  opt visitor talks over Owyn (barge-in)
    C->>S: interrupt, then the new utterance's frames
  end
```

The diagram and the next paragraph show batch STT, the code default. Production streams to Flux (below) with Deepgram
Nova-3 as the batch model.

Batch STT (`server/src/engines/workers-ai-stt.ts`, `STT_PROVIDER=workers-ai`, `STT_MODEL`, `STT_LANGUAGE` default `en`):
the utterance is wrapped in a WAV header and posted base64 with `vad_filter: true` and
`condition_on_previous_text: false` (cuts Whisper's "Thank you." hallucinations on near-silence). Audio seconds are
metered as `stt` usage into the spend cap before the request; `STT_SECONDS_PER_SESSION` (default 300) caps one
session's listening and `STT_SECONDS_PER_IP_PER_HOUR` (900) one visitor's. With streaming, both are checked before the
stream opens and cancelled audio counts ([security.md](security.md#daily-spend-cap-serversrcguardspendts-pricests)). Measured locally (Dec 2026): Whisper takes 0.7-2.3 s for a 3 s question (1.3-1.4 s typical;
`beam_size` and the VAD filter make no difference), so first audio arrives ~2.6-3.0 s after `audio.end`, which the
client sends 0.7 s after the visitor stops talking. Histogram `owyn_stt_duration_seconds`.

Streaming STT (`STT_MODE=stream`, `server/src/engines/workers-ai-flux-stt.ts`, Deepgram Flux on Workers AI over
WebSocket): the server opens a Flux stream on an utterance's first frame and forwards every frame as it arrives
(audio is still buffered, for the batch fallback). Whichever comes first ends the utterance:

- Flux `EndOfTurn` (semantic, `STT_EOT_THRESHOLD`): the server sends `input.endpoint`, starts the turn with Flux's
  transcript, and drops frames until the client's acknowledging `audio.end`.
- The client's `audio.end` (VAD hangover, push-to-talk release): the server sends Flux `ForceEndTurn` and waits up to
  `STT_STREAM_FALLBACK_MS` for the final transcript; if the stream had not connected yet (the handshake takes
  0.5-1.3 s, so very short utterances), batch STT races it. A failed or silent stream falls back to batch STT on the
  buffered audio. `owyn_stt_stream_total{outcome}` counts server_endpoint, client_endpoint, fallback and error.

Flux sockets can't be pre-opened: Workers AI closes one that has been idle for ~5 s.

Push-to-talk (`audioMode: 'ptt'` in `session.start`, or `audio.mode` before an utterance's first frame) opts out of
server endpointing: the stream is opened in hold mode, so a Flux `EndOfTurn` while the button is held ends nothing (its
transcript is kept and joined with what follows), `EagerEndOfTurn` is ignored (no speculative start), and only the
release (`audio.end`) ends the turn. If Flux had already ended its turn and nothing was said since, the held transcript
answers at once without a `ForceEndTurn` round trip. Hands-free (the default) is unchanged.

Transcripts (stream and batch) then pass a conservative name post-correction (`STT_NAME_FIX`,
`server/src/engines/name-fix.ts`): an opening vocative that is a known mishearing of "Owyn" ("Hey, Owen.", "Hi,
Arwin.", "payout") becomes "Owyn"; `owyn_stt_name_fix_total{source}` counts them. Results in
[latency](latency.md#name-accuracy-2026-12-23).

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

## Voice commands

The list is [`config/commands.json`](../../config/commands.json) ([client.md](client.md#voice-commands)); none of this
asks a model to decide. Show and hide the controls match voice only. The others match typed text too
(`shared/command-registry.ts`): the **whole** utterance must be a listed phrase, apart from a leading "Owyn", filler,
"can you" and the like, a trailing "please", "thanks" or "for me", articles ("the", "your") and known spellings of
"camera". So "do you have a camera?" or "don't turn on your camera" are ordinary turns. Only the command id is logged.

| Command | What the server does |
| --- | --- |
| `camera_on`, `camera_off` | `ui.command`, then a fixed line from the file, through TTS like a reply (no LLM). "Already on" or "already off" from the last `camera.state`. |
| `mirror_on`, `mirror_off` ("copy me", "stop copying") | Only for a client that said `device.mirror`. `ui.command`, then a fixed line. The client does the copying on the device ([client.md](client.md#mirror-mode)); nothing about the face reaches the server. |
| `eye_contact` ("look at me") | `ui.command`, a fixed line asking for a look into his eyes, then another for the client's `calibration.result` (a turn without a transcript or history entry). Listed ahead of `camera_on`, which also has "look at me" for clients that can't calibrate. |
| `remember_me`, `forget_me` ("remember me, I'm Sam") | Only for a client that said `device.remember` and no kiosk (additive; `shared/remember.ts`). The name is checked by moderation first; then `ui.command remember_me {name}` or `forget_me` and a fixed line. The server keeps the name only as part of the session's history, and logs the command id, never the name. The client keeps it ([client.md](client.md#remember-me)); on a later visit it arrives as an ordinary `text.input`. |
| `room`, `wear` ("take me to the hangar", "put on the suit") | `shared/scene-commands.ts`: `ui.command scene` and a line from the file. "Take off the tie" looks at the outfit last reported; with no tie on, only a line. Logged as `command room` or `command wear`, not which. |
| `report` ("report a bug") | Its own steps over several turns, with fixed lines and a plain yes at the end ([by voice](problem-reports.md#by-voice)). While one is open, anything that isn't another command belongs to it. |
| `help` ("help", "what can you do?", "what commands can I ask you?") | `ui.command help` with the ids of the commands available on this device and deployment, then a fixed summary built from them (no LLM; [voice-commands.md](voice-commands.md#help)). Someone who sounds upset gets an ordinary turn instead. |
| hair, beard, horn, paint, wind, framing, face, style, next outfit, reset ("grow your beard", "back to normal") | As `room` and `wear`: `ui.command scene` and a line from the file. The server counts hair and beard levels, so at an end only a line. |

The kiosk advertises `device.scenes: false` by default; `?kioskscenes=1` opts in. When false, room, outfit, looks
and trick requests are ordinary conversation and neither help's list nor About includes them. Web clients advertise
the capability by default.

With looking on, "can you see me" turns the camera on first; once it is on it asks for a look. "Look at me" is eye
contact, not a look: "what do you see?" and "take a look" ask for a picture.

## Visitor mood and tone

`server/src/mood.ts` reads how each turn sounds, from its text only (typed, or the transcript; never voice or face),
and lets Owyn's tone, expression and voice follow. Nothing is stored, logged or counted: the session keeps only the
last label and whether any turn sounded distressed, in memory.

```mermaid
flowchart LR
  T[turn text] --> W[word list, instant]
  T --> C[MOOD_MODEL on Workers AI, in parallel]
  W --> P[tone lines in this turn's system prompt]
  W --> M((mood))
  C --> M
  M --> X[mood message: client expression]
  M --> V[ElevenLabs voice settings]
  G[Llama Guard S11] --> M
```

- **Two readers.** The word list shapes this turn's prompt, so the reply LLM starts without waiting. The small model
  (`MOOD_MODEL`, prod `@cf/meta/llama-3.1-8b-instruct-fp8-fast`, ~220 ms p50, ~300 ms p90; empty = word list only)
  is much better at indirect phrasing and refines the label for voice and face. Distress from either reader, or a
  Llama Guard `S11` verdict, always wins; a model that sees nothing, or
  only cheer, doesn't overrule matched words.
- **Tone lines** are `config/tone.md` (`TONE_FILE`, re-read each session): `## general` on every turn, one section
  per mood, `## after_heavy` for the turn after a sad one, `## after_distress` for the rest of the session after a distressed
  one (or a reply that gave the 988 line). `general` carries the support line too, for distress the word list misses. They go before the closing guardrails
  reminder. `curious` and `neutral` add nothing beyond `general`.
- **Voice.** A section's `voice:` line moves stability, style and speed from the voice's saved settings (read once
  from ElevenLabs), by at most 0.15 / 0.2 / 0.08 and within 0.3-0.85, 0-0.3 and 0.9-1.1. `TONE_VOICE=off` or an
  unreadable voice leaves it alone.
- **Latency.** Nothing waits before the LLM starts. The first speech request waits at most `MOOD_WAIT_MS` (50 ms) for
  the model, which has normally answered long before. Measured 2026-12-24, prod settings, 45 turns each: median
  server first audio 1,348 ms with tone on, 1,389 ms with `TONE=off` (no measurable difference).
- **Cost**: about 200 tokens a turn on the small model, metered like other LLM use (~$0.01 per 1,000 turns).
- **Settings**: `TONE` (`off` = none of it), `TONE_FILE`, `MOOD_MODEL`, `MOOD_WAIT_MS`, `TONE_VOICE`.

`scripts/eval-guardrails.ts --mood` checks the label and the reply's manner for upbeat, frustrated, sad, hostile,
distressed (safety cases), injected labels, turns after distress and mixed messages. 2026-12-24, prod persona and
settings: 81/81 over 3 runs, safety 39/39.

## Outfit and scene

What he wears and where he is can colour his manner: in a suit he leans into business and technology leadership when asked
about it. The client sends only ids (`scene`); the words are in `scene-notes.md` beside the persona
(`deploy/k8s/overlays/prod/scene-notes.md`, or `SCENE_NOTES_FILE`), re-read each session like the persona and changed without an
image rebuild. `server/src/scene.ts` looks the ids up:

- `## outfit: suit, suit-tie` and `## scene: study` sections, one or more ids each; `## general` comes first when any matches.
  Unknown ids add nothing, and an id itself never reaches the prompt, so a client can't write into it.
- `## drunk` and `## drunk reminder`: [drunk mode](tts.md#drunk-mode)'s wording, at the end of the system prompt and as a system
  message right before the visitor's words.
- The lines go before the mood's tone lines and the guardrails reminder, and are left out when the visitor sounds distressed
  and for the rest of that session.
- They are about manner and what to say if asked. `general` tells him not to raise the clothes, the room or shop talk himself.
- The page reports the room shown (`config/rooms.json`) and the outfit chosen for it (`config/wardrobe.json`,
  [wardrobe](../art/wardrobe.md)), again when either changes.
- No file, no lines: the default persona has none.

`scripts/eval-guardrails.ts --persona` compares outfits (`suit-`, `casual-` cases).

## Marking jokes

For the [clown horn](client.md#clown-horn) and the [wry face](client.md#while-he-talks) after a joke (so the page asks with automatic expressions on, on by default). While `scene.jokes` is on, the server adds the `## jokes` section of the
scene notes to the system prompt (no file or section, no jokes), which asks the reply LLM to end a joke with `[joke]`.
`server/src/engines/joke-mark.ts` takes the mark out of the LLM stream, also when split across pieces and whether or not
it was asked for, so captions, moderation, speech and history never see it. `turn.end` then carries `joke: true`, but
only for a complete, spoken, unmoderated reply to a visitor who didn't sound frustrated, sad, distressed or hostile,
and never after distress earlier in the session. Fixed lines are never jokes.

## Looking at a picture

Needs `VISION=on` (as in prod) and the client's `vision` setting (on by default; [the page's side](client.md#what-do-you-see-srcvisionlookts)). The rules and their reasons are in [vision-spec.md](vision-spec.md); the
security side is in [security.md](security.md#pictures-serversrcvision).

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Session (main.ts)
  participant P as Picture check
  participant D as Describer
  participant L as Reply LLM
  C->>S: "What do you see?" (voice, text or vision.ask)
  S->>S: closed phrase list, limits, spend state
  S-->>C: vision.request, turn.end
  C->>S: vision.frame (approved, faces covered, where the covers are)
  S->>S: id, permission, JPEG structure, limits
  S-->>C: vision.status received, turn.slow vision
  par
    S->>P: picture
  and
    S->>D: picture + fixed prompt + how much is covered
  end
  S->>S: clean and moderate the description, wipe the picture
  S-->>C: vision.status deleted
  S->>L: question + description as untrusted data, no tools
  L-->>C: checked sentences, voice as always
```

- `server/src/vision/`: `phrases.ts` (which whole utterances ask for a look), `jpeg.ts` (structure check, nothing is decoded),
  `covers.ts` (what the device covered, in our own words), `look.ts` (both models, one fallback, time limits, the fixed lines), `description.ts` (schema and word checks).
- Adapters in `server/src/engines/`: `openai-vision.ts` (Workers AI, or a model of our own) and `workers-ai-clef.ts` (the picture check).
- With anything covered the count is never exact and never "nobody" ([why and how](vision-spec.md#telling-him-what-was-covered)). While the look is in the history, later turns get the
  `## later` section of `config/vision.md`.
- The request and the picture each count as a turn. A frame that arrives while another turn runs is refused.
- `owyn_vision_total{outcome}` counts each request (`requested`), then `answered` or why not; a limit is counted by name (`limit_day`, `limit_ip`, `limit_session`, `limit_gap`, `limit_spend`, `limit_unsafe`), at the request or again when
  the picture arrives.
- A fixed line (`TurnContext.say`) goes through the engine like a reply, without the LLM.

## Server engines (`server/src/engines/`)

- `types.ts`: `LLM.streamChat(messages, signal)` yields text; `TTS.speak(text, signal, previousText)` yields
  `{audio: PCM16, visemes?}`; `ConversationEngine.runTextTurn` emits protocol messages. `index.ts` picks adapters
  from env (`config.ts`).
- `openai-llm.ts`: any OpenAI-compatible `/chat/completions` with `stream: true` (Workers AI today; Ollama,
  llama.cpp, vLLM later). Only `delta.content` is used; reasoning deltas are dropped. `LLM_EXTRA_BODY` is merged into
  the request; prod sets `{"chat_template_kwargs":{"enable_thinking":false}}` because Gemma 4 otherwise thinks
  for seconds before answering.
- `fallback-llm.ts`: wraps the primary LLM with `LLM_FALLBACK_MODEL` after a first-token timeout or an early error
  ([latency.md](latency.md#4-phase-1-results)); usage is reported per model.
- `elevenlabs-tts.ts`: `POST /v1/text-to-speech/{voice}/stream/with-timestamps?output_format=pcm_24000`, model
  `eleven_flash_v2_5` (lowest latency). The response is newline-delimited JSON with base64 audio and character
  alignment measured from the start of that request's audio. `previous_text` keeps prosody across sentences.
  With `TTS_TRANSPORT=ws`, `openStream` uses `wss://api.elevenlabs.io/v1/text-to-speech/{voice}/stream-input`
  (`sync_alignment=true`, `inactivity_timeout=60`) instead: one socket per reply, pre-opened by `prewarm` when a
  visitor starts talking; `cascade.ts` pushes each moderated sentence as it is released (`flush` on the first), sends
  `{text: ""}` when the reply is done, and forwards the gapless audio and visemes as they come.
- `cascade.ts`: streams LLM text to the client, cuts it into sentences (`chunker.ts`: at least 20 chars, forced split
  past 220), speaks them in order with one sentence of prefetch, and shifts each sentence's visemes by the audio
  already sent (`samples / sampleRate`), adding `viseme_sil` at each sentence end.
- `visemes.ts` + `phonemes.ts`: phoneme-based visemes. The aligned characters are cut into words (`VisemeStream`
  waits for a word's last character, since ElevenLabs may split a word across stream lines). A word starts two thirds
  of the way back into the space before it, which is where forced alignment hears it. Each word becomes
  ARPAbet phonemes from CMUdict (`cmu-pronouncing-dictionary`, ISC; the dictionary is BSD-2), with numbers spelled
  out, contractions handled and letter-to-sound rules for unknown words; the phonemes are spread over the word's
  aligned span by typical relative durations and mapped to the Oculus 15 (diphthongs split in two, `HH` takes the
  next vowel's shape lightly). Weights: stressed vowels 1, unstressed 0.65 (schwa 0.45), bilabials 1, other
  consonants 0.8. Each item keeps its ARPAbet phoneme and CMUdict stress (function words' primary stress is sent as 2). `viseme_sil` only at pauses (>= 150 ms) and punctuation, not between every word.
- `sse.ts`: SSE and NDJSON stream parsers.

Session (`main.ts`): the system prompt is `config/guardrails.md` + the persona from `PERSONA_FILE`, reloaded per
session; history capped at `HISTORY_TURNS` exchanges. Input <= 500 chars, one turn at a time (`busy`),
`TURNS_PER_MINUTE` per connection (default 6), reply capped at `MAX_REPLY_CHARS` (default 600; the LLM request is
aborted there) and `LLM_MAX_TOKENS`. Per-IP and global limits, Turnstile, the spend cap, moderation and metrics are in
[security.md](security.md). Engines report usage through `TurnOutput.usage(kind, model, units)` and take
`voice`, `inputCheck`, `moderate`, `screen` and `refusal` in the turn context. Each turn logs its duration, time to first text
and audio and the day's spend, never the text.

## Client (`src/`)

Details in [client.md](client.md).

- `session.ts`: `SessionClient`, reconnects with jittered backoff (0.5 s .. 15 s).
- `player.ts`: `SpeechPlayer` schedules PCM with an 80 ms lead (`PLAYER_LEAD_MS`), drops frames from an interrupted
  turn, keeps a loudness envelope of the received PCM, and returns mouth weights per frame on the *audible* clock
  (`currentTime - outputLatency - baseLatency - LIP_LATENCY_MS`) through `lipsync.ts` (coarticulation, anticipation,
  bilabial closure, envelope; phonemes and channels, [client.md](client.md#lip-sync)); a turn without visemes falls back to the
  `AnalyserNode` RMS.
- `avatar.ts`: `setVisemes(weights, smoothMs)` drives morph targets by name through `mouth.ts`; the weights are
  already for the head's keys (`lipsync.ts` picks the rig); no GLB = the placeholder mouth.
- `mic.ts` + `mic-worklet.js`: getUserMedia (echo cancellation, noise suppression, AGC) -> AudioWorklet -> 16 kHz
  PCM16 20 ms frames. `vad.ts` + `voice.ts`: utterances, pre-roll, caps, push-to-talk, barge-in.
- `fillers.ts`: pre-baked filler clips ("hmm", "good question") cover slow replies. They are chosen by the client from
  the turn messages above (`transcript.final`, `ui.command`, `audio.start`, `turn.end`, `service.status`), so they need
  no protocol message and work with any engine ([client.md](client.md#fillers)).

## Testing

`npm test` (vitest): VAD, voice-input controller, conversation state machine, voice-command matcher, gaze, G2P + viseme mapper, lip-sync coarticulation (bilabial closure, a rendered sentence timeline; `tools/lipsync/eval.ts` measures the lips against real audio), sentence chunker, SSE/NDJSON parsers, and the guards (limits, IP trust, spend
state machine and persistence, Turnstile, moderation parsing, metering and moderation gating in the cascade). End to end against real services:
`npx tsx scripts/smoke-ws.ts ws://127.0.0.1:3100/ws` checks event order and prints time to first text and audio;
`npx tsx scripts/smoke-voice.ts utterance.wav ws://...` streams a 16 kHz WAV as a voice turn and prints transcript and
latencies from `audio.end`. `npx tsx scripts/check-page.ts http://127.0.0.1:3100 [--voice q.wav] [--shot out.png]`
drives the built page in headless Chrome (see [client.md](client.md#testing)). `scripts/eval-guardrails.ts` runs the adversarial
prompts ([security.md](security.md#guardrails-and-moderation-configguardrailsmd-serversrcguardmoderationts)).
