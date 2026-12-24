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
  share in `owyn.ai-assets/Head/`. head-owyn-a ships as `/models/head.glb`.
- **Likeness tests**: `npm run art:likeness-test` scores a head GLB against the photos (`docs/art/likeness-tests.md`);
  baseline recorded for head-owyn-a. head-owyn-a3 (hazel eyes, hair cards) is approved; head-owyn-a4 (strand-card hair with shading and sway, photo hairline) is a candidate awaiting Owyn's review.

- **Phase 4 (public hardening): built, not promoted.** Daily spend cap (text-only, then closed), per-IP/global
  limits, Turnstile, guardrails + Llama Guard moderation, AI disclosure label, Prometheus metrics + ntfy alerts
  (`docs/architecture/security.md`). Protocol v3.

- **Phase 2 (voice in) + 3b (page design): built, not promoted.** Hands-free voice after one tap (client VAD,
  barge-in, push-to-talk option), Workers AI Whisper STT, fullscreen head with portrait lighting, blinks/saccades/
  breathing and listening/thinking/speaking faces, gaze via `lookAt(target)`, all UI hidden behind a triple-tap /
  long-press, the top-right corner, the ` key or saying "show controls" (`docs/architecture/client.md`). First audio
  ~2.6-3 s after the visitor stops talking (+0.7 s VAD hangover).
- **Voice latency phase 1: built, not promoted** (`docs/architecture/latency.md`). Nova-3 STT with `keyterm=Owyn`,
  clause-first TTS chunks, 500 ms endpoint (700 ms for unfinished-sounding utterances), 80 ms player lead,
  keep-alive + pre-warm, Guard timeout 1.5 s; per-stage metrics and `?debug=1` timings. Server first audio p50
  ~4.3 s -> ~1.7 s locally; perceived ~2.2 s. Gemma 4 stays the LLM; DeepSeek V4.1 flash is the fallback after
  2.5 s without a first token (both pass the guardrail eval 60/60).
  Every knob is ConfigMap env. Local engines spec: `docs/architecture/local-engines.md`.

- **Lip-sync tier A: built, not promoted** (2026-12-23). Jaw/lip/tongue channels, stress, emphasis brows and nods,
  forced-alignment timing, eval tooling; metrics in `docs/architecture/lipsync-spec.md` 4.2. The full effect (F/V,
  tongue) needs a head with the owyn-vwb.11 keys.

## Next (see beads for detail)
- Attract mode (owyn-cfg.9) landed: try `?camera=1&attract=1&debug=1` on a laptop (step away, come back); kiosk browser flags for owyn-jbm.9 are in docs/architecture/client.md (Attract mode).
- Kiosk shell (owyn-jbm.9) is in `kiosk/` (cage + Chromium + watchdog agent; docs/architecture/kiosk.md): needs a promote (for the `?kiosk=1` heartbeat) and a try on real hardware.

- Hair: head-owyn-a9 (owyn-9ah.40: no flakes, even coverage, no ear hair, matte highlights) waits for Owyn's review (owyn-9ah.52); the client shading fix also improves a7 on the next promote.
- Promote the Phase 1 image and try it on https://owyn.ai.
- Try voice on a phone and in a noisy room; tune VAD (`?debug=1` shows TTFA and stage times; `?hangover=<ms>`,
  `?extend=<ms>`, `?lead=<ms>` try values on one device). Try the camera look-at (panel toggle or `?camera=1`, owyn-cfg.4 done) on a laptop webcam and a phone.
- Lip-sync mouth keys: head-owyn-a10 (= a9) and head-owyn-b3 (= b2) have separate jaw, lip and tongue keys (owyn-vwb.11, lipsync-spec.md §1.3); they wait for Owyn's review and for the tier-A blender (owyn-vwb.13).
- Likeness: Track A (free landmark-fit head from photos) now; Track B (Scaniverse scan + MPFB2 wrap) once Owyn's scan is in `owyn.ai-assets/Scan/`. FaceBuilder trial only as a fallback.

## Waiting on Owyn

- Before promoting Phase 4: add `TURNSTILE_SECRET`, `PROMETHEUS_METRICS_TOKEN`, `NTFY_WEBHOOK_URL` to
  `secret.enc.yaml` (optional; features stay off), set `TURNSTILE_SITE_KEY` and `TRUSTED_PROXY_CIDRS` in the prod overlay.

- Persona brief (drop it into the overlay's `persona.md`).
- Scaniverse head scan.
- Review head-owyn-a4 vs a3 (realistic hair; see beads, try it with `npm run dev` + `?head=head-owyn-a4`).
