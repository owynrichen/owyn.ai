# Decisions

Append-only. Format: `YYYY-MM-DD — decision — why`.

- 2026-12-20 — Product is a public, anonymous "talk to Owyn" site, destined for an art installation — sets requirements for abuse/cost controls and offline/kiosk operation.
- 2026-12-20 — Frontend: Vite + TypeScript + three.js (no React/Next) — already scaffolded, minimal deps; supersedes the Next.js stack in archived SPEC.
- 2026-12-20 — Default hosting: Cloudflare Workers + Durable Objects + Workers AI — low cost; DO gives per-session WebSocket state.
- 2026-12-20 — Client talks to a model-agnostic session protocol over WebSocket — lets cascade (STT→LLM→TTS) and open-weight speech-to-speech engines, cloud or local, be swapped without client changes.
- 2026-12-20 — LLM adapters target the OpenAI-compatible chat API — Workers AI and local runtimes (Ollama, llama.cpp, vLLM) share it.
- 2026-12-20 — TTS: Owyn's existing ElevenLabs voice clone first; lip-sync driven by its timestamps, with client audio-analysis fallback for engines without alignment.
- 2026-12-20 — Process: lightweight (STATUS + DECISIONS + AGENTS.md; CI = typecheck + build). Full SPECKIT constitution deferred to the public-hardening phase.
