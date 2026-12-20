# Status

_Last updated: 2026-12-20_

## Current phase: 0 — Reset

### Done
- Re-reviewed the project and rewrote the plan (`docs/PLAN.md`); old SPEC/PLAN archived.
- Flattened the repo (was nested in `owyn.ai/owyn.ai/`), removed logs/dist, tracked `package-lock.json`.
- Added `AGENTS.md`, `docs/DECISIONS.md`, and this file.

### What exists in code (prototype, pre-plan)
- `src/`: Vite + three.js scene with a placeholder sphere head, browser SpeechSynthesis, and a letter-based mouth heuristic.
- `worker/index.js`: legacy service-worker-format stub (`/api/transcribe`, `/api/ask` echo).
- `worker/_local_dev_worker.js`: Node stub of the same endpoints.

### Next
1. Fix the prototype bug: `setupAudioControls` is re-created on every Speak click, which adds duplicate Record listeners.
2. Add `typecheck` script + tsconfig; make CI run typecheck + build only.
3. Start Phase 1: `shared/protocol.ts`, Worker → module format + TS + Durable Object session.

### Open questions / needs from Owyn
- ElevenLabs voice ID + API key (store as Worker secret `ELEVENLABS_API_KEY`, voice in `ELEVENLABS_VOICE_ID`).
- Cloudflare account to deploy to.
- Photos for the likeness spike (front, 3/4, profile, even lighting).
- Persona: tone, topics to avoid, how Owyn introduces himself.
