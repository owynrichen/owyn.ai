# Decisions

Append-only. Format: `YYYY-MM-DD — decision — why`.

- 2026-12-20 — Product is a public, anonymous "talk to Owyn" site, destined for an art installation — sets requirements for abuse/cost controls and offline/kiosk operation.
- 2026-12-20 — Frontend: Vite + TypeScript + three.js (no React/Next) — already scaffolded, minimal deps; supersedes the Next.js stack in archived SPEC.
- 2026-12-20 — Default hosting: Cloudflare Workers + Durable Objects + Workers AI — low cost; DO gives per-session WebSocket state.
- 2026-12-20 — Client talks to a model-agnostic session protocol over WebSocket — lets cascade (STT→LLM→TTS) and open-weight speech-to-speech engines, cloud or local, be swapped without client changes.
- 2026-12-20 — LLM adapters target the OpenAI-compatible chat API — Workers AI and local runtimes (Ollama, llama.cpp, vLLM) share it.
- 2026-12-20 — TTS: Owyn's existing ElevenLabs voice clone first; lip-sync driven by its timestamps, with client audio-analysis fallback for engines without alignment.
- 2026-12-20 — Process: lightweight (STATUS + DECISIONS + AGENTS.md; CI = typecheck + build). Full SPECKIT constitution deferred to the public-hardening phase.
- 2026-12-20 — Hosting: a container on Owyn's home k3s cluster (GHCR image, Argo CD, KSOPS secrets, Traefik behind the existing cloudflared LXC), mirroring wiz-war — supersedes Cloudflare Workers/Durable Objects. The session server is plain Node + `ws`.
- 2026-12-20 — LLM and STT start on Workers AI via its REST API (OpenAI-compatible) from the container — cheap, and local models later are a base-URL change.
- 2026-12-20 — Repo is public (github.com/owynrichen/owyn.ai); public hostname `owyn.ai`. Photos and likeness sources stay on the NAS share, not git.
- 2026-12-20 — Persona is a Markdown file (`PERSONA_FILE`, `owyn-persona` ConfigMap), re-read every session — replaceable without code changes or rebuilds.
- 2026-12-20 — ElevenLabs voice ID `8OT1EcWoITI08lc3Hyhd` is config, not a secret (ConfigMap); the API key is a secret.
- 2026-12-20 — Process: beads for tasks (supersedes the STATUS "Next" list), wiz-war's agent conventions (worktrees, model tiers, architecture-docs rule) ported to AGENTS.md; art workflow via `owyn-*` OpenCode skills.
- 2026-12-21 — Likeness: free tools first. Track A, a MediaPipe landmark-fit head from photos (vetted, offline), unblocks lip-sync; Track B, a Scaniverse scan wrapped by an MPFB2 template, is the real likeness path. The FaceBuilder trial is kept as a fallback. FLAME and MetaHuman are out because of their licences.
- 2026-12-22 — Server audio is raw PCM16 24 kHz over the WebSocket, scheduled with Web Audio — one clock for audio and visemes, works in every browser (no MediaSource/MP3 chunk decoding); 48 KB/s is fine for short replies.
- 2026-12-22 — Lip-sync visemes come from ElevenLabs character timestamps through a grapheme→viseme mapper on the server; TTS runs per sentence as the LLM streams (eleven_flash_v2_5) — lowest latency to first audio without a phonemizer dependency.
- 2026-12-22 — Gemma 4 on Workers AI runs with thinking off (`LLM_EXTRA_BODY` `chat_template_kwargs.enable_thinking=false`) — otherwise it reasons for seconds before speaking.
- 2026-12-22 — Likeness is measured, not eyeballed by agents: `npm run art:likeness-test` renders the GLB with the client loader in headless Chrome at each photo's MediaPipe/PnP pose and scores landmarks, outline, colour, hard edges and open-mouth lip continuity offline on the Mac. Images stay on the share; only aggregate numbers are committed (`data/art/likeness-history.jsonl`). No face-recognition embeddings (InsightFace/ArcFace weights are non-commercial).
