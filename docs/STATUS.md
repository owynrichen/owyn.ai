# Status

_Last updated: 2026-12-21._ Tasks live in beads: run `bd ready`. This page is a short snapshot only.

## Where we are

- **Phase 0 (reset): done.** Repo flattened, one plan, decision log, beads, agent rules ported from wiz-war.
- **Hosting moved to k3s.** Node session server (`server/src/main.ts`) speaks the session protocol
  (`shared/protocol.ts`); it echoes text for now. The container and the GitOps setup are in `Dockerfile` and
  `deploy/k8s/` (`docs/architecture/deploy.md`).
- **Live at https://owyn.ai** (Argo CD `owyn-ai-prod`, image pinned by `promote`). The server still echoes text.
- **Art workflow** ported from wiz-war as `owyn-*` skills (`docs/art/pipeline.md`). 14 HEIC photos are on the
  share in `owyn.ai-assets/Head/`.

## Next (see beads for detail)

- Phase 1: LLM adapter, ElevenLabs TTS with timestamps, WebSocket client with viseme-driven mouth.
- Likeness: Track A (free landmark-fit head from photos) now; Track B (Scaniverse scan + MPFB2 wrap) once Owyn's scan is in `owyn.ai-assets/Scan/`. FaceBuilder trial only as a fallback.

## Waiting on Owyn

- Persona brief (drop it into the overlay's `persona.md`).
- Scaniverse head scan.
