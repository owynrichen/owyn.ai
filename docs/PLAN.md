# owyn.ai — Plan

A public "talk to Owyn" experience: a 3D likeness of Owyn that listens, answers in his voice, and lip-syncs. Runs on the web first, and later as a standalone art installation.

Status and decisions live in `docs/STATUS.md` and `docs/DECISIONS.md`. Older specs are in `docs/archive/` (superseded).

## Product constraints

- **Public and anonymous.** No login. Must be abuse-resistant and cost-capped.
- **Installation-ready.** Must eventually run in kiosk mode, unattended, ideally with no cloud dependency (local LLM + local voice).
- **Low cost first.** One small container on Owyn's home k3s cluster (Argo CD, Traefik, Cloudflare tunnel; see `docs/architecture/deploy.md`). Cloud models only where they're cheap: Workers AI over its REST and WebSocket APIs (LLM, STT, moderation) and the existing ElevenLabs voice clone.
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

Client → server: `session.start`, `text.input`, binary PCM16 + `audio.end`, `interrupt`
Server → client: `transcript.final`, `reply.text.delta|done`, `audio.start` + binary PCM16, `visemes` (timed), `turn.end`, `error`

The protocol is defined once in `shared/protocol.ts` and imported by both sides; details in `docs/architecture/session-protocol.md`.

### Adapter interfaces (server side)

- `LLM`: target the **OpenAI-compatible chat completions API**. Workers AI, Ollama, llama.cpp, LM Studio, and vLLM all speak it, so "local LLM" means changing a base URL.
- `STT`: Deepgram Flux / Nova-3 on Workers AI today; local whisper.cpp / faster-whisper later.
- `TTS`: ElevenLabs (streaming + character timestamps, used for lip-sync) today; local open-weight TTS later.
- `SpeechToSpeechEngine`: a full-duplex open-weight model replaces the whole cascade. It must emit the same events; if it can't provide alignment, the client falls back to audio-amplitude lip-sync.

### Lip-sync strategy (in priority order)

1. Timed alignment from the engine (ElevenLabs character timestamps → phoneme/viseme mapping).
2. Client-side audio analysis fallback (amplitude/spectral), which works with *any* engine.

### Avatar

- glTF/GLB with standard viseme + ARKit-style blendshapes, so any rigged head works.
- Built and tuned from Owyn's photos; Blender is the authoring tool (Blender MCP is available to the agent).

## Phases

Snapshot 2026-12-24; detail in `docs/STATUS.md` and beads.

| Phase | Goal | State |
| --- | --- | --- |
| 0. Reset | flatten the repo, one plan, agent context | done |
| 1. Text conversation | session server, protocol, LLM, voice clone, lip-sync | done, live |
| 2. Voice in | streaming mic, VAD, barge-in, push-to-talk | done, live; phone tests open |
| 3. Likeness | photos and scan to a rigged head with visemes; page design | largely done (a9 live); scan-based head and groom in progress; next, a head measured from recordings made for it ([head v2](art/head-v2-capture.md), waits for Owyn) |
| 4. Public hardening | limits, Turnstile, spend cap, guardrails, moderation, disclosure | done, live; optional keys pending |
| 5. Local / installation | kiosk shell; local STT, LLM and TTS | kiosk built (needs hardware); CPU TTS fallback built, not yet on (`docs/architecture/tts.md`); other local engines pending (`docs/architecture/local-engines.md`) |
| 6. Body, scenes, installation piece | torso, environments, wardrobe, window/painting display | started (scene editor, hair wind, first rooms, first wardrobe) |
| 7. Perception and tools | camera input, research and current events | started (attention, attract, tools, search, knowledge) |

Later: memory beyond a session, analytics.

## Working agreements (move fast, don't lose context)

- Small vertical slices; each phase ends in something you can demo.
- Tasks live in beads (`bd ready`); each phase is an epic. `docs/STATUS.md` is a short snapshot, `AGENTS.md` has the agent rules.
- Record any non-obvious choice as a dated line in `docs/DECISIONS.md`.
- CI gates: typecheck + tests (vitest, including docs checks) + build. The SPECKIT constitution is aspirational.
