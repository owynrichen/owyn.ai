# Status

_Last updated: 2026-12-20._ Tasks live in beads: run `bd ready`. This page is a short snapshot only.

## Where we are

- **Phase 0 (reset): done.** Repo flattened, one plan, decision log, beads, agent rules ported from wiz-war.
- **Hosting moved to k3s.** Node session server (`server/src/main.ts`) speaks the session protocol
  (`shared/protocol.ts`); it echoes text for now. The container and the GitOps setup are in `Dockerfile` and
  `deploy/k8s/` (`docs/architecture/deploy.md`).
- **Art workflow** ported from wiz-war as `owyn-*` skills (`docs/art/pipeline.md`). 14 HEIC photos are on the
  share in `owyn.ai-assets/Head/`.

## Next (see beads for detail)

- Phase 1: LLM adapter, ElevenLabs TTS with timestamps, WebSocket client with viseme-driven mouth.
- First deploy: fill and encrypt the secrets, set up DNS and the tunnel route (the checklist is in `docs/architecture/deploy.md`).
- Likeness spike from the photos.

## Waiting on Owyn

- Persona brief (drop it into the overlay's `persona.md`).
- ElevenLabs API key and a Cloudflare API token with Workers AI access, for the encrypted secret.
