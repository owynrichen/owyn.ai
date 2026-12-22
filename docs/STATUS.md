# Status

_Last updated: 2026-12-22._ Tasks live in beads: run `bd ready`. This page is a short snapshot only.

## Where we are

- **Phase 0 (reset): done.** Repo flattened, one plan, decision log, beads, agent rules ported from wiz-war.
- **Hosting moved to k3s.** Node session server (`server/src/main.ts`) speaks the session protocol
  (`shared/protocol.ts`, v2). The container and the GitOps setup are in `Dockerfile` and
  `deploy/k8s/` (`docs/architecture/deploy.md`).
- **Live at https://owyn.ai** (Argo CD `owyn-ai-prod`, image pinned by `promote`). Until the next promote it still runs the echo server.
- **Phase 1 (typed conversation): built.** Type a question -> Workers AI (Gemma 4) streams the reply -> ElevenLabs
  speaks it per sentence in Owyn's voice -> the mouth follows timed visemes (`docs/architecture/session-protocol.md`).
  ~0.8 s to first text, ~1.7-1.9 s to first audio locally.
- **Art workflow** ported from wiz-war as `owyn-*` skills (`docs/art/pipeline.md`). 14 HEIC photos are on the
  share in `owyn.ai-assets/Head/`.

## Next (see beads for detail)

- Promote the Phase 1 image and try it on https://owyn.ai.
- Phase 2: voice in (Workers AI Whisper over the session).
- Likeness: Track A (free landmark-fit head from photos) now; Track B (Scaniverse scan + MPFB2 wrap) once Owyn's scan is in `owyn.ai-assets/Scan/`. FaceBuilder trial only as a fallback.

## Waiting on Owyn

- Persona brief (drop it into the overlay's `persona.md`).
- Scaniverse head scan.
