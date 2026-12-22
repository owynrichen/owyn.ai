# owyn.ai — Plan

A public "talk to Owyn" experience: a 3D likeness of Owyn that listens, answers in his voice, and lip-syncs. Runs on the web first, and later as a standalone art installation.

Status and decisions live in `docs/STATUS.md` and `docs/DECISIONS.md`. Older specs are in `docs/archive/` (superseded).

## Product constraints

- **Public and anonymous.** No login. Must be abuse-resistant and cost-capped.
- **Installation-ready.** Must eventually run in kiosk mode, unattended, ideally with no cloud dependency (local LLM + local voice).
- **Low cost first.** One small container on Owyn's home k3s cluster (Argo CD, Traefik, Cloudflare tunnel; see `docs/architecture/deploy.md`). Cloud models only where they're cheap: Workers AI over its REST API (LLM, Whisper) and the existing ElevenLabs voice clone.
- **Everything swappable.** LLM, STT, TTS, or a single bidirectional speech-to-speech model must be replaceable by config, not rewrites.

## Architecture

```
 Browser / Kiosk client                      Session server (Node container on k3s; same image locally)
 ┌──────────────────────────┐   WebSocket    ┌──────────────────────────────────────────────┐
 │ mic capture (PCM chunks) │ ─────────────▶ │ Session  ── persona + memory + guardrails    │
 │ audio playback           │ ◀───────────── │   │                                          │
 │ avatar (three.js, GLB)   │  session       │   ▼                                          │
 │  ← driven by viseme evts │  protocol      │ ConversationEngine (one of):                 │
 │ captions / UI            │                │   • CascadeEngine = STT → LLM → TTS adapters │
 └──────────────────────────┘                │   • SpeechToSpeechEngine (open-weight model) │
                                             └──────────────────────────────────────────────┘
```

### The key boundary: the session protocol

The client speaks only this protocol and knows nothing about which models are behind it. That is what makes engines (and local vs. cloud) interchangeable.

Client → server: `session.start`, `text.input`, `interrupt`, and (Phase 2) binary PCM16 + `audio.end`
Server → client: `transcript.partial|final`, `reply.text.delta|done`, `audio.start` + binary PCM16, `visemes` (timed), `turn.end`, `error`

The protocol is defined once in `shared/protocol.ts` and imported by both sides; details in `docs/architecture/session-protocol.md`.

### Adapter interfaces (server side)

- `LLM`: target the **OpenAI-compatible chat completions API**. Workers AI, Ollama, llama.cpp, LM Studio, and vLLM all speak it, so "local LLM" means changing a base URL.
- `STT`: Workers AI Whisper today; local whisper.cpp / faster-whisper later.
- `TTS`: ElevenLabs (streaming + character timestamps, used for lip-sync) today; local open-weight TTS later.
- `SpeechToSpeechEngine`: a full-duplex open-weight model replaces the whole cascade. It must emit the same events; if it can't provide alignment, the client falls back to audio-amplitude lip-sync.

### Lip-sync strategy (in priority order)

1. Timed alignment from the engine (ElevenLabs character timestamps → phoneme/viseme mapping).
2. Client-side audio analysis fallback (amplitude/spectral), which works with *any* engine.

### Avatar

- glTF/GLB with standard viseme + ARKit-style blendshapes, so any rigged head works.
- Built and tuned from Owyn's photos; Blender is the authoring tool (Blender MCP is available to the agent).

## Phases

**Phase 0: Reset (done)**
Flatten the repo, consolidate docs, add agent context files, and fix obvious prototype bugs.

**Phase 1: Text conversation, real services**
- ~~Session server + protocol~~ (done: `server/src/main.ts`, `shared/protocol.ts`).
- ~~LLM adapter (Workers AI via the OpenAI-compatible API) + persona system prompt.~~ (done)
- ~~ElevenLabs TTS adapter with timestamps → client plays audio and drives visemes.~~ (done: `server/src/engines/`)
- Done when: typing a question gets a spoken answer in Owyn's voice with timed mouth movement.

**Phase 2: Voice in**
- Mic → PCM streaming → Workers AI Whisper → transcript → same pipeline.
- Push-to-talk first; voice activity detection and barge-in (`interrupt`) next.

**Phase 3: Likeness (can run in parallel from Phase 1)**
- Spike: photos → rigged head with visemes → GLB, then swap it into the client.

**Phase 4: Public hardening**
- Rate limits per IP/session, Turnstile, daily spend caps, max session length.
- Persona guardrails + moderation, and a clear "this is an AI" disclosure.

**Phase 5: Local / installation mode**
- The same container run on a local machine, with local LLM / STT / TTS or a speech-to-speech engine (the art PC's RTX 2070 already runs Chatterbox TTS for wiz-war; candidates for Owyn's voice too).
- Kiosk shell: fullscreen, attract loop, auto-recovery, no keyboard needed.

**Later:** knowledge/RAG (a small in-cluster vector store), memory, analytics.

## Working agreements (move fast, don't lose context)

- Small vertical slices; each phase ends in something you can demo.
- Tasks live in beads (`bd ready`); each phase is an epic. `docs/STATUS.md` is a short snapshot, `AGENTS.md` has the agent rules.
- Record any non-obvious choice as a dated line in `docs/DECISIONS.md`.
- CI gates for now: typecheck + unit tests (vitest) + build. Tests get added for the protocol and adapters as they're written. The rest of the SPECKIT constitution applies from Phase 4.
