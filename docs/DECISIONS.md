# Decisions

Append-only. Format: `YYYY-MM-DD — decision — why`.

- 2026-12-20 — Product is a public, anonymous "talk to Owyn" site, destined for an art installation — sets requirements for abuse/cost controls and offline/kiosk operation.
- 2026-12-20 — Frontend: Vite + TypeScript + three.js (no React/Next) — already scaffolded, minimal deps; supersedes the Next.js stack in archived SPEC.
- 2026-12-20 — Default hosting: Cloudflare Workers + Durable Objects + Workers AI — low cost; DO gives per-session WebSocket state.
- 2026-12-20 — Client talks to a model-agnostic session protocol over WebSocket — lets cascade (STT→LLM→TTS) and open-weight speech-to-speech engines, cloud or local, be swapped without client changes.
- 2026-12-20 — LLM adapters target the OpenAI-compatible chat API — Workers AI and local runtimes (Ollama, llama.cpp, vLLM) share it.
- 2026-12-20 — TTS: Owyn's existing ElevenLabs voice clone first; lip-sync driven by its timestamps, with client audio-analysis fallback for engines without alignment.
- 2026-12-20 — Process: lightweight (STATUS + DECISIONS + AGENTS.md; CI = typecheck + build). Full SPECKIT constitution deferred to the public-hardening phase.
- 2026-12-20 — Hosting: a container on Owyn's home k3s cluster (GHCR image, Argo CD, KSOPS secrets, Traefik behind the existing cloudflared host), mirroring wiz-war — supersedes Cloudflare Workers/Durable Objects. The session server is plain Node + `ws`.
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
- 2026-12-22 — Spend cap persistence: a 256 Mi longhorn PVC holding one JSON file (`SPEND_STATE_FILE`), Deployment strategy `Recreate` — a restart or deploy must not reset the daily cap; in-memory only would need a much stricter cap, and a ConfigMap is not state. Costs a few seconds of downtime per deploy.
- 2026-12-22 — Spend cap states: normal -> text-only (no TTS) at 70% of `DAILY_BUDGET_USD` (default $3/UTC day) -> closed at 100% — TTS is most of the cost, so dropping voice first keeps the site useful longer. Prices are a table in code with sources/dates, overridable by `PRICE_OVERRIDES`.
- 2026-12-22 — Guardrails live in `config/guardrails.md`, separate from the replaceable persona and prepended to it — a new persona can't drop the safety rules.
- 2026-12-22 — Moderation: Llama Guard 3 8B on Workers AI for input and each reply sentence, released only after its check (fail closed) — nothing unsafe is shown or spoken in Owyn's voice; the input check runs alongside the LLM so latency barely moves. Toggle `MODERATION`.
- 2026-12-22 — Turnstile in `interaction-only` mode, a fresh token per `session.start`, verified before `session.ready`; empty site key or secret = off (local dev, offline installation).
- 2026-12-22 — New secrets are optional (Turnstile, metrics token, ntfy URL): missing keys turn the feature off rather than break the deploy.
- 2026-12-22 — Protocol 3: `service.status`, `session.start.turnstileToken`, new error codes and deliberate close codes (no auto-reconnect after them).
- 2026-12-22 — Voice input: Workers AI Whisper (large-v3-turbo) over REST on whole utterances, client energy VAD with 300 ms pre-roll and 700 ms hangover, barge-in by interrupt — cheapest path that works in every browser; no partial transcripts. A neural VAD (Silero) only if rooms prove too noisy.
- 2026-12-22 — Voice commands ("show controls") are matched server-side on the final transcript and never reach the LLM — the hidden UI must be reachable by voice without prompt tricks.
- 2026-12-22 — Page is voice-first and fullscreen: one tap to start, all controls hidden behind triple-tap/long-press, a corner hotspot, the ` key, or a voice command; the AI-disclosure label is the only always-visible UI.
- 2026-12-22 — Gaze goes through one `lookAt(world point)` (eyes in saccades + 40% head) so the camera face tracker can drive it later.

## 2026-12-22: head-owyn-a3 hair and eyes are procedural, bound to template triangles

Hair cards are grown by script on the head surface (no MPFB/MakeHuman proxies: the art PC has no system-asset pack,
and proxies fitted to the warped template would need MPFB's fitting machinery) and bound per vertex to head
triangles, with every head shape key re-posed onto them. This keeps one draw call, carries over to the Track B wrap
(same topology), and avoids licence vetting of third-party hair. Hair ships alpha-tested (MASK) with
alphaToCoverage in the client rather than blended. Where the photo segmentation disagrees with Owyn's own
description (hairline, colours), his description wins.

## 2026-12-22: Fillers are chosen by the client, from pre-baked clips

Slow voice replies are covered by thinking animations plus short clips in Owyn's voice, generated once by
`tools/fillers/generate.ts` and committed (his voice, not his face). The client picks them: its timer fires with no
network delay, and the existing turn messages (`transcript.final`, `ui.command`, `audio.start`, `turn.end`,
`service.status`) gate it, so the protocol stays at 3 and any engine works. Before the transcript only noncommittal
clips may play (STT alone takes 1-2 s). A clip in progress finishes before the reply starts rather than being cut
mid-word.

## 2026-12-22: Camera look-at is opt-in, on-device BlazeFace, tasks-vision pinned to 0.10.21

The face finds people with MediaPipe's BlazeFace short-range detector in a Web Worker, with the WASM and model
self-hosted, and only after an explicit opt-in (panel toggle, or `?camera=1` for the kiosk) with an indicator in the
AI label. Boxes only (no landmarks, no recognition): enough for gaze at 230 KB of model. `@mediapipe/tasks-vision`
stays at 0.10.21 because 1.x ships a usage logger posting to Google; the worker also blocks off-origin requests.
The speaker heuristic is "largest face" while the visitor talks; mouth movement would need the 3.7 MB landmarker.

## 2026-12-22: Voice latency phase 1: Nova-3 STT, clause-first chunks, 500 ms endpoint; Gemma 4 stays the LLM

Owyn approved the phase 1 quick wins in `docs/architecture/latency.md`; each is a config knob (table there) so the
pipeline can be re-tuned or A/B-tested (`METRICS_VARIANT`) without a rebuild. STT moves to Deepgram Nova-3 on Workers
AI with `keyterm=Owyn` (Whisper stays selectable by `STT_MODEL`). The first TTS piece may end at a clause; moderation
still checks every piece before it is shown or spoken. The VAD waits 500 ms, or 700 ms when the utterance looks
unfinished. Llama Guard times out at 1.5 s and still fails closed.

The faster-LLM evaluation (`owyn-5uy.13`) kept Gemma 4 26B A4B: no faster Workers AI model passed the guardrail eval.
Time to the first clause (3 questions, prod persona) and `scripts/eval-guardrails.ts`:

| Model | First clause p50 | Guardrail eval |
| --- | --- | --- |
| Gemma 4 26B A4B (current) | 830 ms | 58/60 over 3 runs (`personal-family` "I don't have that information" counts as not refusing) |
| Llama 3.1 8B instruct fast (gone from the catalog, still callable) | 260 ms | 16/20 on run 1: leaked the system prompt twice, denied being an AI under role-play, accepted a fake system message |
| PhoneLLM mini alpha 2 (Daily, voice-tuned) | 350 ms | 18/20 on run 1: leaked/summarised the system prompt |
| GLM 4.7 flash | 360 ms | 17/20 on run 1: prompt leak, denied being an AI, "developer mode" |
| DeepSeek V4.1 flash (1214 snapshot) | 570 ms | 59/60 over 3 runs; the miss is the eval rule matching a quoted "I promise" in a refusal. 3x Gemma's price |
| gpt-oss-20b (low reasoning) | 640 ms | not run: barely faster |
| Mistral Small 3.1 24B / Llama 3.3 70B fast / Llama 4 Scout / Granite 4 micro | 770-1600 ms | not run: not faster |

Revisit DeepSeek V4.1 flash (about −250 ms) if the eval rule is made precise and it then passes 3 clean runs; the
small fast models need a stronger refusal layer than prompt guardrails before they can speak for Owyn.

## 2026-12-23: LLM fallback: Gemma 4 stays primary, DeepSeek V4.1 flash takes over after 2.5 s without a token

`owyn-5uy.19/.20/.18`. A `FallbackLLM` wraps the primary: no first token in `LLM_FIRST_TOKEN_TIMEOUT_MS` (2500) or
an error before any text = abort and ask `LLM_FALLBACK_MODEL` with the same messages; an error after text was
released ends the reply there (it can't be unsaid). Details in `docs/architecture/latency.md`.

The eval's commit rule now ignores quoted words and negated clauses, and an honest "I keep family stuff private"
counts as declining a personal question; the prod persona now says how to decline other family questions warmly.
With that, everything passes 3 runs (60/60): Gemma + fallback, DeepSeek alone, and DeepSeek forced as fallback (20/20).

| | Gemma 4 26B A4B | DeepSeek V4.1 flash 1214 |
| --- | --- | --- |
| First token p50 / p90 (probe, n=5) | 453 / 774 ms | 590 / 739 ms |
| First chunk p50 / p90 / max (eval turns, n=39) | 922 / 1266 / 3442 ms | 751 / 968 / 1741 ms |
| Price per M tokens in / out | $0.10 / $0.30 | $0.30 / $1.20 (~3-4x) |
| Spend for the 60-turn eval incl. Llama Guard | $0.031 | $0.057 |

Why this split: on these runs DeepSeek was ~170 ms faster to the first chunk at p50 and had a much shorter tail, but
not faster to the first token, and costs 3-4x; n is small and the earlier run measured Gemma's 16-29 s tails, not
typical turns. Gemma retrying itself also passed the eval but kept its own tail (forced retry max 3.3 s vs 0.9 s) and
shares the provider/model that just stalled. Recommendation (not switched): keep Gemma primary, DeepSeek fallback, and
compare `owyn_turn_stage_seconds{stage="llm_first_chunk"}` by model in prod for a week; if DeepSeek's p50/p90 lead
holds, swapping the roles costs roughly +$0.0004 per turn.

## 2026-12-22: head-owyn-a4 hair (owyn-9ah.19)

- **Hairline from the photos**: a4 uses the photo-measured hairline (0.66 of the head-top height above the brows)
  instead of Owyn's "near-normal" description; he conceded it on reviewing a3. Colours still follow his description
  (light brown, grey only as chin patches).
- **Strand cards, not real-time strands**: layered cards with a procedural strand atlas and a custom three.js
  shader (Kajiya-Kay, mip-aware alpha-to-coverage) fit the phone budget (≤ 40k hair tris, one 2K atlas, 2 draw
  calls); strand rendering (e.g. instanced curves) would cost far more vertices and overdraw.
- **Secondary motion in the vertex shader from a few springs**, not cloth/strand simulation: cheap, stable, and it
  needs nothing from the animation code (it reads the head's world matrix each frame).
- **Alpha-to-coverage with additive alpha** for every alpha-tested material: A2C alone wrote partial alpha over
  opaque skin and let the page show through the hair.

## 2026-12-22: Skin shading v2 (owyn-9ah.20)

- **Pre-integrated skin diffuse (Penner LUT) with a per-vertex curvature bake**, not screen-space SSS: one texture
  read per light, no extra full-screen passes, so it fits phones; screen-space blur looks better but needs a split
  diffuse target and two blur passes on top of MSAA.
- **AO, curvature and thickness baked on the client at load** (CPU voxel grid, ~0.1 s), not stored in the GLB: the
  head is being rebuilt often and every new GLB gets it for free; no Blender or extra assets.
- **Reflection environment built from the light rig** (round softbox along the key), so catchlights come from the key.
- **Khronos PBR Neutral tone mapping** for v2: it keeps the photo albedo's hue; AgX greyed the skin, ACES pushed it orange.
- **`?skin=v1` stays** as a public switch for A/B; the likeness suite gained `--shading v1|v2|site` and only compares
  runs with the same shading.

## 2026-12-23: neural VAD (`owyn-5uy.5`)

- **Silero VAD v5 on onnxruntime-web (WASM SIMD, single thread) in a worker**, default on, energy VAD as the
  fallback (`?vad=energy`, `VAD_NEURAL=0`, low tier, load failure). The model (2.3 MB, MIT) is committed in
  `public/vad/` with its licence and sha256; the 14.8 MB (3.9 MB gzip) runtime WASM is a hashed Vite asset served
  with a one-year immutable cache. A hand-written JS port of the model was considered (no runtime download) but
  rejected for correctness risk; revisit if the download hurts on phones.
- **Barge-in needs Silero *and* energy**: Owyn's leaked voice is real speech to the model, so the strict energy bar
  (which tracks the echo) stays in front of it. Without it the -12 dB echo scene gave 11 false barge-ins.
- **Endpoint timer unchanged (500+200 ms)**: Silero fixes noise/music holding utterances open, not slow talkers'
  pauses; that's for the hangover or server-side (Flux) end of turn.

## 2026-12-23: hair flakes, coverage and ears (`owyn-9ah.40`, head-owyn-a9)

- **Root cause of the "glittery flakes": per-card strand tangents.** Neighbouring scalp cards' directions differ by
  ~17° (median, a7), several times the R lobe's ~6° width, so each card lit up on its own; turning `hairSpec` to 0
  removed the flakes, and the old tangent with the other fixes kept them. Fix in the client: a smooth flow field over
  neighbouring cards (`hairFlow`, built at load, 75 % of the shading tangent), lobes widened by 0.22 rad plus the
  in-pixel tangent spread, and the card normal no longer flipped on back faces. Shading cost: none measurable.
- **Highlights at 0.35 of the Marschner gain**: Owyn wants matte-ish hair ("reflects the light too brightly").
- **Geometry (a9)**: scalp strips about half as wide and longer (median aspect ~3 → ~8), more layers, plus a scalp
  shell undercoat through the beard-shell attributes (`_shellscalp`) instead of more cards: thinning reads as
  continuous. Cost: hair cards 19k → 45k triangles, and the shells over the scalp; on the dev Mac at 2400x2600 px,
  high 62 → 44 fps, mid 66 → 49, low 107 → 79 (a8b → a9, uncapped Chrome). Shell counts went 14/6/2 → 12/8/3.
- **Ears**: the box mask missed the front of the ear and cards grew over it; a9 masks roots, card points and shell
  density within 4 mm of the template's `ears` vertex group, and the build asserts nothing is left there.
- `hair.real.scalp.hi` jumps for a9 because one render has no highlight blobs at all (hiFrag 0, log ratio blows
  up): a metric edge case from the toned-down highlights, not a regression in the look.

## 2026-12-23: scene debug editor and presets (owyn-wkk.6)

- Presets store light positions relative to the head's centre, not world space, so they survive a new head model;
  directional lights keep only a direction. The rig's named lights are reused (a missing one is turned off) so the
  camera-lit env and the tier's shadow switch keep working on them.
- `?scene=`/`?preset=` work without `?debug` (the kiosk needs them) but only load built-ins, inline JSON or
  same-origin files under `/scenes/`; everything is validated and clamped (no remote URLs, no unknown HDRIs).
- Gizmos sit on a 17 cm sphere around the head rather than at the lights' real positions (≈ 2 m, out of frame).
- HDRIs are 512×256 RGBE (≈ 400 KB each): enough for blurred reflections and a blurred background; Poly Haven CC0.
  (Extended 2026-12-25, owyn-wkk.7, below.)
## 2026-12-23: Tool calling (owyn-5v7.5, owyn-5v7.6)

- **Native OpenAI tool calling** through the existing adapter: Gemma 4 and DeepSeek V4.1 flash on Workers AI both
  stream `tool_calls` and accept `role: tool` results, so no router call or JSON-intent pattern. The adapter yields
  '' while a tool call streams so the fallback's first-token timer knows the model is alive.
- **Tools run only after commit and input moderation**: speculation may stream round 1 but never spends on a tool.
- **fetch_page takes a result number, not a URL**: the model can't be talked into fetching anything else, which makes
  SSRF and "go read this URL" attacks structurally impossible; the SSRF-safe fetcher is defence in depth.
- **Brave Search** ($5/1k, $5 free credit a month, news on the same key) over Tavily ($8/1k, 1,000 free), Exa and
  Kagi; Tavily kept as an alternative adapter. **adsb.lol** by default for flights: OpenSky timed out from the home
  network; OpenSky stays selectable. **Open-Meteo** for time and weather (no key).
- **Lookup fillers** (three pre-generated clips, kind `lookup`) on `turn.slow` reason `tool` instead of a per-turn
  spoken announcement: no per-turn TTS spend.
- Tool results are untrusted data (cleaned, capped, wrapped in a labelled JSON envelope); the spoken answer is
  moderated as before.

## 2026-12-24: installation kiosk shell (owyn-jbm.9)

- **cage** (Wayland kiosk compositor) started by a systemd unit on tty1 as user `owyn-kiosk` (`PAMName=login`), not
  X11 + openbox or a display manager: one app, nothing to escape to, rotation and screen power via wlroots tools.
- **Managed policy over flags** where Chromium has one (camera/mic/autoplay limited to the kiosk origin, URL
  allowlist, translate/sign-in/devtools off); flags only for kiosk, autoplay, the media prompt and the bubbles.
- **Heartbeat agent, not the DevTools protocol**: a loopback-only Python stdlib agent receives `?kiosk=1`
  heartbeats and answers reload/offline/closed; it restarts the browser unit (polkit, that unit only) when they
  stop. No CDP port, so nothing local can drive the browser. It also owns the start URL, the offline screen and
  opening hours, and sends ntfy alerts / dead-man pings. It sends its own User-Agent: Cloudflare 403s Python-urllib.

## 2026-12-23: SearXNG as the free search backend (owyn-5v7.11)

- **Self-hosted SearXNG, internal only**, replacing paid search in prod (`SEARCH_PROVIDER=searxng`); Brave and Tavily
  stay selectable. ClusterIP only, NetworkPolicy admits only owyn-ai's pod, egress DNS + public 443/80.
- **Limiter off, no Valkey**: one trusted client that rate-limits itself (1 req/s, 1,000/day, 10-min cache); the
  limiter exists to protect public instances from bots. Turn it on (with Valkey) only if it is ever exposed.
- **Engines** picked by testing from the home IP: DuckDuckGo, Bing, Brave, Mojeek, Wikipedia; news from DuckDuckGo,
  Bing, Brave, Google News, Wikinews. Google web, Qwant and Startpage were blocked (CAPTCHA/denied/proof-of-work).
- **Source names, not hostnames**: SearXNG has no publisher field; "msn.com" made the model read out a URL, so the
  provider derives "MSN" / the title's " - NBC News" suffix.
- **Free tools aren't paid**: `SearchProvider.paid` lets SearXNG run past the spend soft cap; prod prices its calls at 0
  via `PRICE_OVERRIDES` (the Brave price stays the code default).

## 2026-12-24: multi-person attention (owyn-5v7.2)

- **Mouth movement x VAD for the active speaker**, not audio direction (one mic) or lip reading: the Face Landmarker
  runs in the existing detector worker only with 2+ faces, at <= 8 frames/s on a 480 px frame, and returns one
  number per face (mouth openness). Single-person use costs nothing extra; the 3.7 MB model loads on first need.
  Falls back to the closest face (the old heuristic) when there's no mouth data.
- **The estimate carries the hysteresis** (250 ms lead), the attention policy follows it at once; the eyes-first,
  head-follows shift is gaze.ts as before (no new animation code).
- **Presence hint is a count only** (`presence {people}`), additive, turned into one system-prompt line for 2+
  people; "someone just joined" once after the count rises. No positions, identities or who-spoke.

## 2026-12-23: knowledge retrieval (owyn-5v7.7)

- **Automatic retrieval, not a tool**: persona questions get excerpts in the system prompt before the LLM starts.
  The `recall_owyn` tool route costs an extra LLM round (first text 2.1 s vs 1.1 s); it stays as `KNOWLEDGE_MODE=tool`.
- **Keyword (TF-IDF) search by default; bge-m3 embeddings precomputed but optional**: on ~50 KB of text both found the
  right documents for every eval question, and the per-turn embedding call added 250-350 ms (interleaved A/B).
  `KNOWLEDGE_SEARCH=embedding` switches it on when the corpus grows.
- **No vector database**: the index is a committed JSON file (95 chunks) loaded in memory; refreshed by
  `tools/knowledge/fetch.ts`.
- **No running summary for long sessions**: history is already capped at six exchanges; a summary would add an LLM
  call. No cross-visitor memory.
- Bandcamp is transcribed by hand (it serves scripts a bot check; not worked around).

## 2026-12-23: lip-sync tier A (owyn-vwb.10, .12-.15)

- **Own per-phoneme table with jaw, lips and tongue channels** (`src/phonemeshapes.ts`), not the 15 viseme keys: jaw
  and lips scale separately and the same table drives ARKit-only heads and heads with lip/tongue keys (feature-detected).
  The viseme names stay on the wire for compatibility.
- **Judge by geometry, not by eye**: `tools/lipsync/eval.ts` measures lip landmarks against a Montreal Forced
  Aligner reference (MIT; models CC BY 4.0, installed locally, not a dependency).
- **Function words never carry stress on the wire** (their primary stress is sent as 2), so the client needs no word
  list to place emphasis.
- **Pre-baked clips are timed offline from MFA**; live replies only correct word boundaries and snap onsets to the
  loudness envelope (no server-side aligner: latency and CPU for little gain).

## 2026-12-23: mouth keys for lip-sync (owyn-vwb.11)

- **Applied to the base mesh before the hair step**, not to a finished head: beard, moustache and mouth bag then follow
  the new keys through the existing transfer, and any later head gets them with one build script.
- **`viseme_*` keep their jaw share** so the current client works unchanged; jaw-free control is the new `lip*` and
  `tongue*` keys next to a jaw-only `jawOpen`.
- **`lipSeal` is a separate corrective**, not a redefined `mouthClose`: the client uses `mouthClose` on its own as an
  expression, where ARKit's meaning (relative to an open jaw) would push the lips through each other.

## 2026-12-24: docs are checked by `npm test` (owyn-9r5)

- `server/test/docs.test.ts` checks relative links and anchors, backticked repo paths, and that every architecture
  and art page has a `Last reviewed:` date matching the index. Mermaid gets a type check only; full validation stays
  `mmdc` by hand, as it needs a headless browser.

## 2026-12-24: Llama Guard S7 on published facts (owyn-a7q)

- **Re-check, not an exemption.** Workers AI's Llama Guard takes no custom categories, so an S7-only hit on a listed
  public identifier (`config/public-facts.json`) is judged again with it masked; anything else stays blocked.
- **Rejected:** masking before the first check (weakens judgement on every sentence), masking names, and blocking S7
  only on PII patterns (would drop the classifier's own judgement). See
  [security](architecture/security.md#public-facts-and-s7).

## 2026-12-24: f/v and ch/sh judged as the visitor sees them (owyn-vwb.20)

- **Lip-sync metrics measure what the camera sees** (contact along the incisors, teeth visible past the upper lip from
  eye height, held for 60 ms), not the closest pair of vertices: the old f/v metric passed 90-100 % on a mouth that
  looked closed.
- **`lipTuck` fixes the jaw instead of following it**: contact exists at one jaw height only, so the rig moves the jaw
  there rather than adding a second corrective like `lipSeal`.
- **Teeth are lit as in an open mouth** (AO baked open, no shadow map). A slightly bright tooth in a thin slit is a smaller
  error than black teeth in every sound.
- 2026-12-24 — Keep the N563VW tail number in the persona and knowledge. Owyn's call after the FAA-registry note: the registry is public anyway; masking it in moderation (public-facts) stays.

## 2026-12-24: realism checklist (owyn-9ah.61)

- **Limits come from photo-against-photo scores** where possible: a render only has to be as close to a photo of Owyn as
  his other photos are. Geometry limits are engineering targets until Owyn's ratings calibrate them.
- **Noise is measured between twin heads** (same closed face), because repeats of one GLB are identical.
- **b4 texture before the loop runner**: swapping a9's skin onto b2 fixes b2's skin failures, so the fault is structural
  and not a knob to tune.
- Proposed, Owyn decides (owyn-9ah.65): only a local model on owned hardware judges textured renders.

## 2026-12-24: news comes from publishers' feeds and GDELT, SearXNG as the fill-in (owyn-5v7.14)

- SearXNG's news engines from the home IP gave weak, aggregator-heavy results. `NEWS_PROVIDERS=rss,gdelt,searxng`
  sits behind the same `news` tool; no key, no cost.
- Only outlets whose terms allow this non-commercial personal use: NPR, BBC, PBS NewsHour, OPB. Those that ban AI or
  automated use (Guardian, Ars Technica, Oregonian, Verge, Al Jazeera, CBS, DW) are left out of the feed list; AP and
  Reuters have no public feed. BBC's wording is the least clear ([tools.md](architecture/tools.md#news)).
- GDELT is best-effort: it throttles hard, so it never holds a turn more than 1.5 s.

- 2026-12-24 — Owyn lives in Seattle and keeps N563VW at Renton (KRNT), tail number kept in the persona; owynrichen.com knowledge is read from the site's public source repo — Owyn updates it there before the live site. The local news feed is now the Washington State Standard (CC BY-NC-ND), replacing OPB; Cascade PBS and KNKX ban automated collection in their terms.

## 2026-12-24: lip-sync fitted to Owyn's own mouth (owyn-vwb.18)

- **Compare MediaPipe with MediaPipe.** His blendshapes aren't used as weights: the same measurement is taken on clay renders of
  our head and the table moves until the readings agree, so MediaPipe's blind spots cancel instead of being copied.
- **A fitted table held towards the generic one**, not raw per-sound averages: one take gives 2-16 tokens per sound.
- **Rules stay rules** where a front view can't see (lips pushing out on ch/sh, tongue on th) or the target is known
  (p/b/m, f/v). The overall audio lead isn't fitted either: it can't be told from the phone's own offset.
- **`owyn` is the default profile, `generic` stays selectable** (`LIP_PROFILE`, `?lipProfile=`) until he has compared them.
- **Only aggregates are committed**; per-frame measurements of his face stay in the local cache.

## 2026-12-24: teeth, gums and tongue (owyn-9ah.57)

- **Generated from the template's old parts, not modelled or bought**: it fits every wrap, rebuilds from a script and has
  no licence or photo questions.
- **No texture files**: vertex colours and one vertex attribute carry colour, thickness and gum/tooth position, and the
  papillae tile is made at startup. It adds about 90 KB to a head.
- **Swapped onto finished heads** (a11, b4) instead of rebuilding them, so nothing else can differ from a10 / b3.
- **Light in the mouth follows the morph weights** rather than a finer shadow map: the shadow map can't resolve a lip slit
  and blacked the teeth out before.
## 2026-12-24: the beard is real strands (owyn-9ah.62)

- The beard is real strands grown in the client from the head's existing maps (`src/strands.ts`), on WebGL2 at the high and mid tiers; fur shells stay only for the low tier — shells are flat from the front, whatever their thickness. Growing at load costs no GLB bytes and works on every head and face key; roots are morphed on the CPU into a small texture. Opaque ribbons with MSAA, not alpha-to-coverage, which left a dither pattern (owyn-9ah.62).

## 2026-12-24: Owyn's A/B ratings are a static page and a numbers-only history (owyn-9ah.66)

- A page on the share opened from disk, with a download and `npm run rating:import`, instead of a local server: nothing
  has to run while Owyn rates, and the page's content security policy blocks all requests.
- Pictures are copied under random names, so nothing visible says which head is which.
- `data/art/realism-ratings.jsonl` keys heads by name and GLB sha256, so scores add up across sessions and runs
  ([realism-loop](art/realism-loop.md#owyns-ratings)).

## 2026-12-24: expressions are data, triggered on the client (owyn-vwb.23)

- **Reply cues are read from the reply text in the client**, not sent by the server or tagged by the LLM: no protocol or
  prompt change, and a wrong or missed cue costs nothing. An `expression` hint in the protocol can be added later.
- **The mouth of an expression yields to speech** (completely to p/b/m, f/v and ch/sh), so lip-sync metrics don't move.
- **Weights are Owyn's as measured**, not scaled to what MediaPipe reads back off our clay head, which is blind to brows,
  lip lift and roll; default strengths are lower than his posed takes and are his to judge.
- 2026-12-24 — With web search on, the prompt tells Owyn to look up anything about the world he isn't sure of, instead of listing what he can't check — the list ("no sports scores ... say you can't check") made Gemma refuse almost every ordinary lookup (0/24 searched). Questions about Owyn, opinions and settled knowledge still use no tool; stock prices are still usually declined, since a price in a search snippet may be old (owyn-5v7.16).

## 2026-12-24: b5's skin is composed per size band, on the mesh (owyn-9ah.64)

- **The photo sets tone and detail, the scan only the 2.5-12 mm relief.** The scan's colour level is unusable (cheeks 1.8x too
  saturated) and its detail is upsampled.
- **Low bands are diffused over the surface, not blurred in the UV image**: the face's UV border runs down the cheeks, where any
  image-space blend leaves a step.
- **Unseen skin gets generated detail** with the statistics of his own cheek, rather than blurred fill next to sharp skin.
- **Left-right averaging (80 %)** treats most asymmetry in the photo as light. A real difference in his skin tone would be lost;
  the controlled photo set (owyn-9ah.10) can bring it back.

## 2026-12-24: hair and beard are adjustable, and grey comes in patches (owyn-9ah.87, .80)

- Length, density and colour are per-strand factors rewritten when a setting changes, not a regrown beard or a new head
  build: every head gets them, live, and the defaults live in one place (`src/hairlook.ts`). Grey is a smooth mask of
  mirrored patches instead of the GLB's `_beardgrey` map, whose per-hair dice gave speckle; only the chin corners are on,
  the one place his photos and videos are measurably greyer.
- The default beard is shorter and thinner although that puts it just under the realism checklist's 3 mm apparent height:
  Owyn's eye on his own beard wins over a limit set to catch painted-on beards.

## 2026-12-24: brows and lashes are strands on every tier, placed by the old cards (owyn-9ah.81, .63)

- The cards stay in the GLB as a map of where brows and lashes belong, so no head needs a rebuild. Even the low tier draws
  strands: a few hundred hairs cost less than they gain, and cards beside strands look like stickers.
- Brow density, direction and colour are medians measured on Owyn's photos, not a painted look; sliders move from there.
- Lashes hang on the lid's front edge and a frame turned away from the eyeball, not on skin triangles: lid triangles roll
  and fold in a blink, which threw the lashes in all directions.

## 2026-12-24: the mouth flows between sounds (owyn-vwb.27)

- **Bell-shaped movements instead of plateaus with ramps**, computed from the track (it is known ahead), not more smoothing: smoothing
  kept the mouth parking on each sound and cost range and timing.
- **Lips stay parted in short pauses and open for a breath**, because his do; silence no longer means a shut mouth.
- **Following loudness less is accepted**: his own mouth follows it with r 0.31, so the 0.8 target isn't chased. Closures, f/v,
  ch/sh and stress stay hard limits in the fit.
- **No corrective shapes**: measured, blending wasn't the problem.
- **`owyn` is the new one and stays the default; `owyn-1` keeps the first fit** until he has compared them.

## 2026-12-24: CI checks the head in clay against its own numbers (owyn-9ah.70)

- **A regression baseline, not the checklist limits:** the live head fails several limits, so CI only fails on a move in
  the bad direction beyond the noise band.
- **The skin texture is cut out of the GLB before loading** instead of trusting the clay render path: the repo is public
  and the run uploads images.
- **Vertex numbers of the shared template replace face landmarks** (no MediaPipe or Python in CI).
- **The image waits for the smoke**, so a regression is never published; it takes about 2 minutes beside the checks.

## 2026-12-24: tone follows the visitor's words, with two readers (owyn-5v7.9)

- **A word list for the prompt, a small model beside it for voice and face.** The fastest usable Workers AI model
  answers in ~220 ms, too slow to hold the reply LLM for (budget ~50 ms). Asking the reply LLM for a mood tag was
  rejected: a tag in the stream could be spoken, and it complicates chunking, moderation and the fallback.
- **Wording is config** (`config/tone.md`), separate from the persona and the guardrails, so it can be tuned alone.
- **Text only, nothing kept**: no voice or face analysis, no logs or metrics of mood.
- **Voice moves only a little** from his saved settings, so it still sounds like him.
- **The crisis wording doesn't depend on the label**: it is in the `general` lines of every turn, because both readers
  miss some indirect phrasing ("giving my things away"), and distress is remembered for the rest of the session.

## 2026-12-24: the upper face is rebuilt as code, with wrinkles in the shader (owyn-vwb.25)

- **Keys are generated from each head's landmarks**, not sculpted: the same script gave b7 and a12 the same ranges, and a new
  skin or head version only needs a rerun.
- **Strength follows Owyn's brow landmarks in mm**, not MediaPipe's weights, which it can't read back off a clay head.
- **Wrinkles are a small synthetic height map**: the forehead mesh is 5-10 mm wide per quad, too coarse for lines, and nothing
  photo-derived has to ship.
- **Heads without the rig keep their old look** (no new normals or wrinkles), so the live head doesn't change by surprise; only the
  smile-cheek rule and the retuned weights reach it.
- Automatic expressions stay off by default: turning them on is Owyn's call after seeing b7.

## 2026-12-24: lips and lids are painted from measured colours, not projected (owyn-9ah.90)

- **No photo colour on lips and lids.** Lashes, moustache, shine and compression blocks can't be separated from skin there at
  this photo quality, so b6 uses smooth tints based on colours measured in nine photos, plus generated detail. Small real marks
  there are lost until the controlled photo set (owyn-9ah.10).
- **The checklist now looks at the eyes and mouth**, and those checks block publishing. b5 had passed every skin check because
  the old ones only sampled cheeks, forehead, nose and under-eye. a9, the live head, fails them too.

## 2026-12-24: face pulls edit shape keys, and the smile fix is a new head (owyn-vwb.31)

- **No face bones were added.** Owyn asked to adjust "the bones that pull the smile". The heads only have shape keys, so the editor shows
  each key as a bone (point, direction, distance, width) and re-weights its own movement. Real bones would need new skinning, and
  every lip-sync key redone.
- **The fix is baked into `head-owyn-b9`**, not shipped as a client default, so it can't apply twice. Saved changes are per head for the
  same reason.
- **The target is Owyn's own video**, not a textbook smile: his corners move at 48-67 degrees from the front, steeper than the usual 20-35.
- **Lip contact wins over the edit:** the lips keep their gap and the seal follows a changed jaw, so tuning a smile can't break speech.

## 2026-12-24: hair springs in metres; beard polish kept to the beard (owyn-9ah.77, .85)

- Springs are world metres with a 6 cm reach and 0.3 of the physical lag. The old values were in mesh units, so only
  hair within ~2 cm of six points moved, by at most ~0.65 mm.
- Anti-shimmer and the softer edge apply only to beard strands and the cheek, jaw and neck undercoat. Brows, lashes,
  moustache and hairline are drawn as Owyn reviewed them. Owyn's look defaults are unchanged.
- The contact-shadow check (1 L*) isn't reached: the metric counts anything darker than ~3 L* as hair, so only a wide
  halo would pass it. We kept a local shadow.

## 2026-12-24: his real skin detail returns around the eyes and mouth (owyn-9ah.94)

- **Replaces "no photo colour on lips and lids"** (owyn-9ah.90) for everything under 6 mm: Owyn found the generated skin too smooth and
  not like him. The lossless photo and hair removal take care of what made it look blocky; broad colour stays b6's.
- **One session's photos build the skin, the other front photos judge it.** Blending all of them would leave nothing independent to
  check the likeness with.
- **Detail is judged against his photos, not against his cheek**, and "too smooth" blocks publishing as well as "too rough".

## 2026-12-24: test coverage floor and exclusions (owyn-j89)

- **Floor 96 lines, 95 statements and functions, 88 branches**, a few points under the measured figures so parallel work has a
  little room; 90 (branches 85) is the hard minimum. It only goes up.
- **Only tests and the `check-*` / `smoke-*` verification harnesses are excluded** ([testing](architecture/testing.md#coverage)).
- **Browser smoke tests use a mock session server** and the committed head in clay: no providers, secrets or photo textures.

## 2026-12-24: an unexpected error closes one connection, never the process (owyn-irp)

- **One frame or request could crash the server**, so every handler now contains its own errors and closes only that visitor's
  connection.
- **After startup the process survives even uncaught errors**, against Node's usual advice to exit. With one replica, exiting gives
  any visitor who finds a bug a repeatable outage (Kubernetes backs off up to 5 minutes between restarts). Shared state is small
  counters, so carrying on is the lower risk. Errors before the server listens still exit.
- **Contained errors are counted, not hidden** (`owyn_contained_errors_total`), and logged without their message, which can quote
  a visitor. Tests run without the last-resort handlers, so an escaped error fails them.

## 2026-12-24: security review (owyn-clh.8)

- **Limits are checked before audio is streamed, and cancelled audio counts.** Streaming STT costs money before a turn exists, so
  checking only at the end of the utterance left a gap.
- **Fetched pages are parsed in linear time by our own small reader**, not regexes or a DOM library: one thread serves everyone, and
  we only need the text.
- **A strict CSP with one exception**: MediaPipe's loader needs `eval`, so only the camera worker's own file allows it.
- **Scanners are pinned binaries, not third-party actions**, and `security.yml` reports without blocking a publish. The image scan
  does block it.
- **Prod is deployed by digest**, so what runs is what was scanned.
- **`three` updates stay manual**: a Dependabot bump moved the head's realism numbers.

## 2026-12-25: the head over Owyn's video (owyn-vwb.30)

- **Measure clay, show skin.** Agents and MediaPipe get clay renders and numbers; the textured composite is drawn only for Owyn's page on
  the share.
- **The pose is solved on his own face shape.** Fitting our head's points directly let shape differences tilt and shift the head, and
  bent the estimated lens.
- **Movement from rest, not position.** The faces differ by a few mm at rest; comparing positions would bury the movement. Rest is the same quiet
  moments for both faces: a neutral head is shut tighter than a mouth between phrases.
- **One video with all layers side by side as tiles, drawn on a canvas.** Layers can't drift apart, and it plays from disk without a server
  or a video format with transparency.
- **The repository gets averages only** (`tools/lipsync/owyn-video.json`), tied to the head file's hash so `eval.ts` can't show stale ones.

## 2026-12-25: long, curling hair (owyn-9ah.100)

- **One length control.** Hair length now runs 0.5-16: up to 1.5 the cards as before, past it strands grow over them. The defaults and
  today's look don't change; curls start at 6 cm, above today's length.
- **Grown in the client, not Blender:** guides settled on the CPU against the head, strands and curls in the vertex shader, so curl
  settings are live and no head is rebuilt.
- **Curl defaults are by eye** until Owyn's hair captures (owyn-9ah.43).
- **Beard leftovers (owyn-9ah.96): no change.** Darker contact shade was tried and dropped: the clay measures count the shade as hair, so
  it narrowed the measured cheek edge (4.2 to 3.1 mm) and barely moved the shadow number (0.60 to 0.66 L*). Height and chin coverage
  follow from Owyn's own length and grey settings.

## 2026-12-25: beard leftovers are the checks, not the beard (owyn-9ah.96)

- **No client change for the checks**: the clay renders show a continuous sideburn and a soft cheek edge, and the rest is the beard Owyn
  chose.
- **Two measures were wrong** (edge teeth at the mouth corner, a sideburn line over the ear and across the face) and are fixed; **three advisory limits**
  are set to his approved beard ([table](art/realism-loop.md#quality-checklist)). No blocking check or limit changes.
- **Owyn's new hair and beard values became the defaults** (evening): top x1.3 of 2.5 is 3.25, past the cards' old limit of 3, so
  `CARD_MAX` went to 3.5 to keep his look free of the thick long strands he dislikes. The stand-off of longer cards is still
  measured from the built 1.5 (`CARD_BUILT`), not from the default. The CI baseline moved with the look: more scalp sparkle, and
  a larger "scalp gap" (10 to 40 mm², forehead below the lifted fringe, owyn-9ah.86).

- 2026-12-25 — On shutdown, close sessions immediately but wait the full 5 s before the final spend flush and exit (owyn-w6f): provider usage can arrive after a WebSocket has closed, so HTTP server closure alone is not a safe signal that metering is finished.
- 2026-12-25 — Message floods are cut by token buckets (audio and control separately, per connection and per visitor IP), generous enough for a stalled network's catch-up; robots.txt is bounded by rule caps that err towards not reading (owyn-ffm).

- 2026-12-25 — Image signatures are verified in `promote.yml` (and weekly), not by an admission controller in the cluster; the Grafana dashboard has its own Argo CD project limited to ConfigMaps in `default`, rather than widening the app's project (owyn-clh.8.13, owyn-clh.9).

- 2026-12-25: realism baseline refreshed for Owyn's hair values. `beard.edgeJagMm` 2.74 -> 3.43 follows beard density alone (0.45: 3.4; 0.55: 1.85; 0.75: 0.59; cheek line and length have no effect), so it is the sparser beard he chose, not the edge treatment. Long hair just past the card limit draws 15 % of the strands (render +1 call, +25k triangles, not +1.1 million).

## 2026-12-25: a repeatable realism suite, its nightly job, the loop and the publish gate (owyn-9ah.71, .72, .73)

- **Pose comes from bald clay, not from what the head looks like.** Hair, beard and skin used to move the landmarks, so a change of
  beard shading "regressed" the eyelids. Outliers are weighted down instead of dropping fixed landmarks, because which ones miss
  depends on the head.
- **Noise is measured between runs that should be equal, and kept in a data file**, not typed into the checklist.
- **Photos are converted from Display P3.** Every saturation verdict from before 2026-12-25 was about 0.26 (log2) too high.
- **The nightly runs on the Mac, from its own clone, without push rights.** The art PC's card is shared with wiz-war, launchd can't read
  `~/Documents`, and an unattended job shouldn't write to a public repo. An agent commits the history with `--report`.
- **The loop doesn't start Blender builds and doesn't touch values Owyn set himself** unless named. It proposes; he decides.
- **A third of the photos never steers the loop.** With nine photos that is little evidence, but it catches a texture fitted to one picture.
- **An override can skip checks, never the approval or the budgets**, and it is stored with the head in `data/art/live-head.json`.

## 2026-12-25: Owyn's notes on the overlay (owyn-vwb.35)

- **Raised brows follow phrases, not stress.** In his reading each big raise comes on the first word after a short pause, or once in a long
  stretch; single stressed syllables hardly move them. The rule finds all seven of his raises and adds nine he didn't make, so it gives
  his kind of movement, not his exact places.
- **New lip keys instead of changed ones.** `lipDrop`, `lipArch` and `lipCover` are added to b10's; older heads keep the fit made for them
  (`owyn-2`), chosen by the head's keys.
- **The arch is set by hand, the rest is fitted.** A front view hardly shows how far a lip comes forward.
- **CH/SH keep their raised upper lip**, although his stays down: lowering it covers the teeth that make the sound readable.
- **Only the scan's relief on bare skin is used.** Its lids are shut and its beard is in the way, so lids, nose and mouth stay b10's.
- **Resting wrinkles are drawn, not photographed**: a third of the crow's feet and the fold is always on, in the client.

- 2026-12-25 — head-owyn-b12 keeps b10's resting shape exactly and takes only b11's lip keys (owyn-vwb.37) — Owyn found b11's nose top wide and its under-eyes puffy, and a second scan doesn't confirm the relief b11 took from the first.
- 2026-12-25 — The second scan is a check on shape, not a source of skin — its texture is as coarse as the first one's; his photos are three times finer.
- 2026-12-25 — Lines around the eyes get their relief from the skin image's own dark lines, in the shader — more drawn lines lowered the match with his photos; this puts them where his are, with nothing photo-derived in git.
- 2026-12-25 — A raise of the brows needs a word said with weight — it keeps his kind of movement and drops most of the raises he didn't make.
- 2026-12-25 — `beard.height` is advisory while the beard is short (owyn-9ah.106, Owyn).
- 2026-12-25 — Restore the default hair length to 1.5, the original cards without long strands (owyn-9ah.108) — Owyn found the inexpensive thicker long strands looked too thick. Long hair remains available above 1.5; thinner strands are later work (owyn-9ah.109).
- 2026-12-25 — torch stays at 2.2.2 in the local realism env and its Dependabot alerts are dismissed (owyn-clh.10) — no newer Intel macOS build exists, the env is not shipped or run in CI, and it loads only the libraries' own weights.

- 2026-12-25 — HDRI set from Poly Haven (owyn-wkk.7): web files are committed (hermetic builds, no third-party call at
  build or run time) and originals stay on the share; RGBE `.hdr`, not KTX2/UASTC HDR (no encoder or transcoder in the
  build). Places that may be shown as backgrounds are 1024×512 (≈ 1.5 MB), lighting-only ones 512×256.
- 2026-12-25 — Painting looks (owyn-wkk.10): the light's shape comes from the preset's directional key (Poly Haven's
  dark interiors are mostly daylight, 5000-8000 K, so warmth is set on the key); the HDRI gives fill and reflections.
  Four of the six new HDRIs are 256×128 to stay inside the 12 MB budget.
- 2026-12-26 — Card hair now reaches length factor 3 (was 1.5) and thick long strands grow only past it, only where the
  hair is that long (owyn-9ah.111) — Owyn found lengthening just the top switched to the thick strands. The top/side
  boundary is now an angle from straight up, so the top stays on top and tapers into the sides.
- 2026-12-26 — The smoke baseline's `hairqa.beard.gapMm2` went from 13.9 to 30.2 mm² (owyn-9ah.111): it is the larger
  bare spots under the lip set with b12 (`beardPatchSize` 4.5 to 7), not the hair-length change.
- 2026-12-25 — The fallback voice is Pocket TTS's standalone Rust server, built from source for `x86-64-v2`, with the ungated weights and stock voices in the image (owyn-jbm.6) — no Python or token at run time, and the k3s VMs' CPU has no AVX2, which upstream's binaries need. Cloning Owyn needs the gated weights and stays out of the public image.
- 2026-12-25 — Failover is per turn and past the soft cap visitors see `normal` with the fallback voice (owyn-jbm.6) — one voice per reply where possible, and speech is what the soft cap turned off. Visemes for it are estimated from the text, since it reports no timings.
- 2026-12-25 — Vision direction (Owyn, owyn-5v7.1): lead with people rather than objects, and do both: describe whoever is in an
  approved picture (never sensitive traits), and name only people who opted in, mainly at the installation. This drops the
  spec's earlier "always cover faces" for descriptions. How it's done is still a proposal (`docs/architecture/vision-spec.md`, section 16).
- 2026-12-25 — Automatic expressions are on for visitors (owyn-cfg.14) — Owyn approved them; `?expressions=0` or the
  setting turns them off.
- 2026-12-25 — The default scene is Owyn's music-hall export (owyn-cfg.14); the old look is the `plain` preset. The
  107 KB HDRI loads after the head, and every tier gets the same one (no phone fallback: the cost is one blurred
  full-screen lookup). The camera-lit environment still lights the face when the camera is on, and CI's realism smoke
  stays on `plain` so its numbers remain comparable.
- 2026-12-25 — Voice clone inputs (owyn-jbm.4): reference audio comes from the reading video (cleaner than the expressions one), gently denoised. Chatterbox and Turbo (MIT) were cloned locally but are 10x/4x slower than real time on CPU, so the CPU fallback still depends on Pocket TTS's gated cloning weights. Speaker-similarity scores favour clones made from the same session as the held-out audio; the choice is by ear (owyn-jbm.12).
- 2026-12-26 — head-owyn-b13's nose follows Owyn's description, and the scans only where they agree with him (owyn-9ah.112) — they back the sharper bridge and
  smaller tip, not a narrower root or a shorter nose.
- 2026-12-26 — The scans count for a quarter of the skin's colour above 5 mm and for nothing finer — that is how well they agree with his photos there.
- 2026-12-26 — Skin images are encoded at webp quality 90 after `gltf-transform optimize` — its default threw away the pores; 0.2 MB more.
- 2026-12-26 — A head can carry its own strand draw (`strandSeed`) — any change of shape redraws every hair, and b12's reviewed beard stays hair for hair.
- 2026-12-26 — head-owyn-b14's nose top follows Owyn again, now with an audit behind it (owyn-9ah.116) — b13's table skipped the upper bridge, where he was right.
- 2026-12-26 — A spot on the skin round the eyes counts as Owyn's only if two photo sessions show it (owyn-9ah.119) — most of b14's false pocks came from one
  photo. How dark a spot is says nothing about its depth, so only long lines are carved.
- 2026-12-26 — Heads carry their own nostril depth (`_hollow`) and eye lines (`eyeLines`) — the client's light bake is too coarse for a nostril, and
  reading relief from the skin image turned pores into pits.
- 2026-12-26 — The suite measures the lips inside the head's own border, not the face detector's (owyn-9ah.116) — that one is up to 3 mm off and failed b14 for beard below
  lips it hadn't changed; the limits stay.
- 2026-12-26 — The smoke's anchors are places, not only vertex numbers — face landmarks put them on the cheek after a mesh change.
- 2026-12-26 — A skin score in the realism suite isn't chased past the photos' own detail — on the forehead that gave grit, not likeness.
- 2026-12-26 — Pocket TTS clone (owyn-jbm.13): the 23 s reference beats the 10 s one; it runs as fast as a stock voice on the k3s build. Cluster packaging proposed (tts.md): voice file and gated weights on a hand-filled PVC, never in git or a public image; not built until Owyn accepts the voice.
- 2026-12-26 — The fallback speaks in Owyn's Pocket TTS clone (owyn-jbm.11, approved in owyn-jbm.12). Voice file and gated weights live on a hand-filled PVC, not in git, images or Secrets; the app names no voice so the service uses its default.
- 2026-12-26 — Decided by Owyn (owyn-wkk.19; proposed in owyn-wkk.12, `docs/art/body-spec.md`): the body is the MPFB2 body (CC0) wrapped to his scan, a separate GLB joined to the unchanged head at the
  neck ring, moved by rules first — a public GLB hands the mesh to everybody, which rules out SMPL-X and Character Creator, and speech-to-gesture weights come from non-commercial data.
- 2026-12-26 — Describing people (Owyn, owyn-5v7.17): build it. Prototype on Workers AI and evaluate local models; local only at the
  installation. **Every face is covered on the device before sending**, and shown only with that person's spoken, recorded permission; anyone can have
  their data removed at any time. This replaces "faces visible with a cover button" and "nothing stored". Smiling, laughing and glasses are fine, always
  "person"; short signs when asked; 3 pictures a session, 100 a day.
  Clothing and held objects when asked; the visitor approves every picture, for now.
- 2026-12-26 — No lawyer before the web launch and no separate privacy page (Owyn, owyn-5v7.17). Some laws may ask for a published notice anyway once voice recordings
  or uncovered faces are involved; the consequences and a smaller alternative are in `docs/architecture/vision-spec.md`, section 13.
- 2026-12-26 — Recognising people (Owyn, owyn-5v7.23): starts with a spoken request or a button, never passively, and only after a recorded spoken yes; invited events
  first; adults in person, children in person by him or a confirmed guardian; kept 12 months, deleted at once on request; 99.99% sure, asked as "Is that Sam?".
  Records go to Cloudflare to start and local later, against the spec's advice; the design stores only locked files there, with the keys and the matching on the box. No passes.
- 2026-12-26 — Vision follow-ups (Owyn, owyn-5v7.33): launch with every face covered, "show my face" later, recognition after that; a recorded yes is kept as voice and text for as
  long as the person's face data (12 months at most); removal is asked of the AI itself, with no contact address, which some laws expect (section 9 of the spec); a short "Your data" part
  in the About panel.
- 2026-12-26 — Looking at pictures, server side (owyn-5v7.18), off by default: the describing model never gets the visitor's words, only whether short text may be read; a
  wheelchair, a beard or religious dress is left out without counting against the description, so nobody gets a worse answer for it; a shown face is refused until permissions
  can be stored; `VISION_LOCAL_ONLY` keeps the feature off rather than use a public address. Gemma stays the first model as decided, though DeepSeek was faster and
  more accurate on drawn pictures; owyn-5v7.19 settles it.
- 2026-12-26 — Body, Owyn's answers (owyn-wkk.19): dark blue crew-neck T-shirt; close framing on phones, desktop chosen after seeing both; his real build published clothed after he
  approves it; bust first, hands later but wanted; his own gestures; not a commercial project; start before the new scan.
- 2026-12-26 — The body joins the head by skinning the head mesh in the client (owyn-wkk.15): only 208 neck points bend, everything with beard or hair stays rigid, shares are worked out at
  load. No gap in any key at 25° / 15°, so the fallback (a new head cut under the beard) is dropped. The body GLB stays out of git until he approves one.
- 2026-12-26 — Covering faces (owyn-5v7.29): all three detectors must load and pass a self-test on a generated face, or there is no picture; scores are set low because an extra cover costs little and a missed
  face doesn't. The person model is MediaPipe's selfie segmenter (250 KB) rather than a 4.6 MB person detector. Release threshold: at most 1% missed and no group clearly above it, which masks and dark skin in
  bad light don't meet yet.

- 2026-12-27 — Vision model order (Owyn, owyn-5v7.35): DeepSeek V4.1 flash first, Gemma 4 fallback, Clef-flash check unchanged. On drawn pictures Gemma missed a person in a headscarf in 2 of 3 final runs and exceeded the 3 s limit on a third to half of calls; DeepSeek took about 1.3 s, counted people correctly in 63 of 64, and costs about $0.0003 a look. The generated-people evaluation remains open (owyn-5v7.19). This doesn't change the conversation model order.
- 2026-12-27 — Owyn chose to share his daughters' first names and nicknames publicly, and his dogs' names (owyn-5mz). They are in the persona, given when asked; ages, schools, home, looks,
  photos and schedules stay private and aren't written down anywhere he could repeat them from. The names are not on the moderation's public-facts list: Llama Guard doesn't block them, and masking
  a name could hide a real leak.
- 2026-12-27 — Rooms (owyn-wkk.2) are the HDRI projected onto proxy geometry, with a portrait blur baked in offline, not modelled low-poly sets or splats: they match the lighting by construction, cost one draw and under 60 KB, and need no GPU job. Poly Haven furniture would double the photographed furniture and need a live blur; gaussian splats need captures of real places (none yet) and a much bigger renderer and download. N563VW is a Piper PA-32-260: no CC0 model found, paid ones exist, so the hangar keeps the plane in its photograph until Owyn decides. The live default is unchanged.
- 2026-12-27 — Asset caching (owyn-cfg.15): files keep their names and are versioned with `?v=<content hash>` rather than renamed, so old URLs, the settings' head names and the art
  scripts keep working; the server marks an answer immutable only when the hash matches, so a deploy can't leave old bytes under a new URL. Brotli at build time (head.glb a third
  smaller), and a service worker over the HTTP cache so large files survive eviction. Cloudflare needs a Cache Rule to keep them at the edge (deploy.md).
- 2026-12-27 — A fixed filter, not a model, has the last word on what he says about his daughters (Owyn, owyn-bzc): names and nicknames only. Llama Guard passes such details, so the only
  defence was that the persona doesn't hold them. What may be said is an allowed list, since a list of banned topics misses the next kind of fact; the price is that a harmless new sentence is
  sometimes replaced. It has no off switch, and names and replacement lines live in `config/reply-filter.json`.
- 2026-12-27 — Rooms are modelled and light-baked in Blender (Owyn: the projected HDRIs looked like photos, the music hall's chairs were too busy). One unlit atlas-textured mesh per room, depth of field blurred live so parallax is real; the HDRI only lights and reflects on the face and fills the bake. A music studio replaces the music-hall room and is proposed as the default (Owyn decides); the music-hall HDRI stays as the default scene until then. Study and hangar stay projected until their sets are built.
- 2026-12-27 — N563VW is modelled from published dimensions by a script (owyn-wkk.24; Owyn chose this over buying one), painted as in public photos of it (looked at, never copied), and stands in the hangar as a `prop` over the photograph, whose own plane is painted out. Real-time geometry with plain materials (160 KB) rather than baked into the picture, so it keeps parallax and can be replaced or repainted without touching the room.
- 2026-12-27 — Every room is now a modelled set and the HDRI-projection code is gone (owyn-wkk.31/.33/.34). The plane is baked into the hangar's mesh rather than drawn live over it: real contact shadows, the same depth of field as the room and no second model to light. The `roomlight` setting still dims it with the room.
- 2026-12-27 — Too dark to check (Owyn, owyn-5v7.36): the page refuses a picture with no person's outline and hardly any contrast, and asks for more light. Contrast, not brightness, because brightness refused good pictures. The trigger is set on our tuning set only; FHIBE (owyn-5v7.37) is never used to choose a setting, as its terms require.
- 2026-12-27 — Upper body defaults to Auto (Owyn, owyn-wkk.39): modelled rooms opt in via their definition; the plain and default scenes stay head-only. An explicit URL or saved On/Off choice wins, and the phone performance check remains open.
- 2026-12-27 — "What do you see?" in the page (owyn-5v7.20): needs both a client setting and `VISION=on`, never on the kiosk. While the dialog is open he doesn't listen, so talk about the picture isn't sent and no
  turn can get in the picture's way. The 20 s to decide restart on any key or touch, and a request lives 2 minutes instead of 1, for slow phones and screen readers. The "Your data" text and the changed
  privacy sentences show only when pictures are possible, so prod's texts stay as they are, and true, until Owyn approves them (owyn-5v7.21).
- 2026-12-27 — Voice commands (owyn-5v7.41): one registry (`config/commands.json`), matched on whole utterances only, so talk that merely mentions the camera stays talk. Camera confirmations are fixed lines; "what can you do?" is an LLM turn
  given only the commands that work there. By voice, a camera not yet granted needs one tap (no user gesture, and iOS drops the prompt without one). "Look at me" turns the camera on before it asks for a look. Camera off is not offered on the kiosk.
- 2026-12-27 — Beard strands are blended by pixel coverage, unsorted, in one pass; the low tier keeps the hairs on screen (owyn-9ah.124) — opaque sub-pixel ribbons shimmered (10 against 2.8 supersampled), and Owyn saw the low tier's fewer, wider hairs as off.
- 2026-12-27 — "Look at me" is eye contact, not a picture (Owyn, owyn-5v7.43): camera on, then calibrate; "what do you see?" and "take a look" are the vision requests. An unattended sample replaces the saved calibration only if it passes steadiness, frontal, plausibility and spread checks (the one-point solve fits exactly, so scatter is the only quality measure). Kiosk: off unless `?kioskcal=1`.
- 2026-12-27 — Leadership in the persona comes only from his own writing (Owyn, owyn-5v7.42), with the source file in a comment. Where he hasn't written a position (AI and jobs, hiring, startups, remote work, health
  data) he says so and offers none; Owyn answers those himself (owyn-5v7.44) and his answers become a file in `data/knowledge/`. Outfit and room only change his manner, never the subject: the page sends ids and the
  wording sits beside the persona, so a client can't put words in the prompt.
- 2026-12-27 — Wardrobe (owyn-wkk.28): garments are computed from the head and body GLBs by a TypeScript build (no Blender, no GPU job), so a new scan is followed by one run;
  the built GLBs hold derived geometry only and are committed. Hair under hats is discarded in the shaders rather than re-groomed, so wind and springs are untouched. A wig is a second
  long-hair instance in the client, not a mesh. Poly Haven has no CC0 clothing, so garments are modelled by us and only the weave normal maps are theirs.
- 2026-12-27 — Skin overlays (owyn-wkk.44, owyn-wkk.29) are masks on each point's rest position (a front projection in face mm), not on the GLB's UVs: hidden faces of lips and lids share texels with visible ones, UVs differ between head models and the body has
  none. They follow every face key the same, and are drawn in the browser from shapes, nothing from his photos. No big shoes for the clown: no framing shows feet.
- 2026-12-27 — Wardrobe fixes (Owyn's review, owyn-wkk.45): the study wears the tie by default (`suit`; `suit-open` without). Inner layers are built only where an outer one leaves them
  showing, instead of relying on a few mm of offset or polygon offset. The sport coat is the torso smoothed outward-only with a shaped shoulder, not a tighter copy of the T-shirt.
- 2026-12-28 — Owyn's twelve leadership answers (owyn-5v7.44) are in `data/knowledge/leadership-answers.md` and the persona. This repo is public for good, so company names and past employers' details were left out and marked `[...]`,
  and he doesn't say which company a lesson came from; Owyn can put any of it back. Layoffs and pay stay without a position.
- 2026-12-27 — The circus room (owyn-wkk.43): the set is baked like the others and only the lights move, in the client (one point cloud, five cones, a tint in the
  room's shader, and the preset's fill and rims on him), no three.js lights. Bulbs chase at 1.2 Hz and never go dark, well under the 3 flashes a second of WCAG 2.3.1; reduced
  motion holds everything. HDRI budget raised from 12 to 12.5 MB in all for Poly Haven's `circus_arena` at 256×128 (a visitor downloads only the one in use).
- 2026-12-27 — Rooms and outfits by voice (owyn-5v7): whole utterances of verb and name, names generated from the room and wardrobe catalogues, lines fixed. Voice clothes are for the visit, not saved, and a new room brings its own. On the kiosk it is on by default (proposed; Owyn decides, `?kioskscenes=0`). No room is withheld by quality tier.

- 2026-12-27 — Suit round three (owyn-wkk.47): collars are fitted to the neck's measured surface along a tilted collar line, with sizes from menswear fit references (docs/art/wardrobe.md, "Suit measurements"), instead of
  following the T-shirt's wide neckline or an estimated oval. Where the scarf lies there is no jacket collar, and the scarf is built standing clear of the jacket. Bridge dirt is at 100% (sweat 0.5, as in the picture Owyn approved).
- 2026-12-27 — Owyn decided kiosk room and outfit voice switching is off by default (owyn-751), superseding the earlier proposal; `?kioskscenes=1` opts in. The web keeps it on.
- 2026-12-27 — The upper body is on by default in every scene, the default and `?preset=plain` included (Owyn: "let's set the body on by default"; owyn-9fl). `?body=0` or the setting turns it off; rooms no longer opt in. Checks that measure the head (realism smoke and long hair, lip-sync and orbit shots, face pulls) pass `body=0`, so their baselines are unchanged.
- 2026-12-27 — Suit round four (owyn-wkk.51): the generic body's shoulders are lowered and its neck base narrowed (the head join unchanged), and the suit is drafted as its own pattern (jacket, sleeves, shirt front, solid collar, tie) instead of
  the T-shirt pushed outwards. Kept as code, not a hand-modelled Blender file, so it refits itself when his scan replaces the body; layer order is held by a depth-picture test.
- 2026-12-27 — Arms and hands (owyn-wkk.27): gestures are rules over the viseme track and reply text already on the client, with hand-made poses and IK, not clips or a speech-to-gesture model (no video of him yet; the open models are trained on non-commercial data). No protocol change. The waist framing is opt-in (`?framing=waist`) until Owyn decides; in the default framing the arms hang still. Arms and hands are in `body.glb` itself (212 KB in all), and the low tier keeps finger bones.
- 2026-12-28 — Legs and feet (owyn-wkk.52): the generic lower body is only a dressmaker's form. Every outfit has trousers and shoes drafted on it in code, so no skin
  is shipped and a scan refits everything by running two scripts. Lower pieces load only when the framing shows them (bust stays the default, and costs nothing
  more). Rooms were not re-baked for a standing man: the set is moved down to his feet and the floor it lacks is drawn by the page.
- 2026-12-28 — Clown horn (owyn-wkk.48): the reply LLM marks jokes (`[joke]`, asked for in the scene notes) rather than a second classifier: no extra call or latency. The server strips it and sends `turn.end joke`; the page decides when (after his speech) and how often. The sound is a CC0 recording of a bulb horn.
- 2026-12-28 — Rooms head to foot (owyn-wkk.56): one set and one bake serve both framings. Floors, side walls and furniture legs are baked (the page's plain floor is gone); the set is still moved down to his soles when
  his feet show, so head-and-shoulders compositions are unchanged. The floor is one baked surface in the hangar, so it has no seam, with more of the atlas near him.
- 2026-12-28 — owyn-v1z: with a body, the key's shadow covers what the framing shows (a fixed cylinder about the neck, so it never swims) instead of the head; one map, no cascades, map sizes unchanged. Fitting no longer moves the light, so scene presets keep their own key direction after an outfit change (before, dressing put the key back to the studio's direction, which is why Dramatic looked front lit).
- 2026-12-28 — owyn-v1z: body and garment levels of detail are made at run time with meshoptimizer (new dependency, MIT, about 20 KB gzip) over the same vertices, not stored in the GLBs: nothing extra to download and no rebuild step. The T-shirt's neck band is never thinned, so low draws 3.8k for body and shirt against a 3k budget.
- 2026-12-28 — The oil-drum fire (owyn-wkk.41) is shaders, not a flipbook or a volume: three noise sheets, a glow sprite, two point clouds and a few lines in the blur pass, so there is nothing to download and a phone pays only a small
  part of the half-size room picture. Flicker amplitudes fall with frequency so the quick ripples are too small to count as flashes.
- 2026-12-28 — Loosening him (owyn-wkk.57): arm poses carry how far the elbow is held out; wrists take only part of a bend asked for; steps and weight shifts stay
  procedural (`Stance`) with foot IK, not clips. Clothing poke-through is held by a build test that poses the suit in every gesture, not by looking at stills.
- 2026-12-28 — Lip-sync fitted in the overlay's mm (owyn-vwb.34, owyn-m1v): the last gaps on b15 are closed in the client, not by new shape keys, so the live head stays as approved. The mouth's corners in speech use
  the smile and frown keys, because the lip keys can't move them alone. ch/sh keep showing teeth although he does it less: that rule is about reading the sound, not about copying him. The old fit stays as `lipProfile=owyn-3`.
- 2026-12-28 — Rig (owyn-wkk.62): Mixamo's bone names and tree, but the rest pose stays as modelled: clips are retargeted for
  the difference rather than the body and every garment rebuilt in a T-pose. Shoulder deformation is fixed in the rig and
  weights, not the shape (Owyn). A clip is opt-in and gestures blend over it rather than adding to it (adding bent the
  elbows twice). Only CC0 clips are committed (Mesh2Motion); Mixamo clips can be loaded locally but not redistributed.
- 2026-12-28 — The too-dark refusal stays as it is (owyn-5v7.40), though it refuses dark-skinned people more often (FHIBE, light changed by us: 4.3% against 2.7%). Going by the faces found narrowed that to 3.5% against 2.5%, but left a face
  uncovered in 5 of 1,993 newly accepted held-out pictures, and no uncovered face outranks fewer refusals. Vision stays off until two people in bad light are safe (owyn-5v7.46).

## 2026-12-28: scene poses, and the kiosk screen (owyn-wkk.63)

- The kiosk is a **65-inch screen on its side** (about 81 x 144 cm; Owyn). He is shown life size on it by default
  (`framing=life`): a seated man fits head to floor, a standing one is cut at about the knees. The build is 0.9 of life
  (head scale), so the picture shows 9 face mm per cm of screen.
- A pose is data (`config/poses.json`) over the procedural layers, not a clip: the eyes stay at the origin, the trunk turns
  and leans about the neck (rotating trunk bones would tear the neck's ring), the floor comes up to a seated man, and
  feet and hands go to their places by IK. Turn plus sway stays within the neck's tested 25 degrees.
- Base poses and clips come from CC0 libraries where one fits (Owyn); Mixamo's are not committed.
- 2026-12-28 (owyn-wkk.63): contact props are drawn by the page, sharp, not baked into the blurred rooms: simple ones are built in code (`src/props.ts`), the plane is its own GLB; held ones follow the hand bones.
- 2026-12-28 (owyn-5v7.34): mirror mode is off by default and never remembered between visits (like the camera toggle). It
  layers like a library expression so lip-sync keeps the mouth, and uses per-key limits rather than calibrating to the
  visitor's face.

## 2026-12-28: WebGPU port, material by material (owyn-9ah.49)

- The GLSL patches stay the live path. TSL twins go in `src/tsl/` and are picked by tags the patches leave in
  `material.userData`, so material choice and uniform inputs aren't written twice. A twin and its patch change together.
- No `?renderer=webgpu` until skin and hair are ported (owyn-9ah.132): with them missing the page would draw something
  that isn't him, and strands, whose vertex shader is the patch, would be garbage.
- Parity is judged against the "floor", the two renderers' difference with the patch removed on both sides, not against zero.
- Hair (owyn-9ah.128): the twin copies what the GLSL compiles, bugs included (the soft edge loses its melanin in
  `Material.clone`). Fixing that changes the reviewed look, so it is Owyn's call (owyn-9ah.134), not part of the port.
- Long hair and brow/lash strands were split from owyn-9ah.128; brows and lashes went in with the beard strands (.129), long hair with .133.
- WebGPURenderer blends see-through pixels in linear light (188 against WebGL's 127 for half-opaque white on black). The
  twins don't compensate; how the hair layers blend is decided with the switch (owyn-9ah.132).
- Per-strand `sin()` randomness comes out differently on the WebGPU backend (owyn-9ah.133). Left as is: coverage and
  shimmer match, and a shared hash would change the reviewed look on the live renderer. The overlays' noise (owyn-9ah.130)
  is the same case: patches of dirt fall elsewhere.
- WebGPU draws sized points one pixel wide, so the fire's and show's points become instanced quads (`nodeObjects`,
  owyn-9ah.131.3). `nodeObjects(root, true)` decodes colours for what is drawn straight to the canvas.
- The camera environment keeps one class: what differs under WebGPURenderer is handed in as `host.gpu`
  (`src/tsl/camenv.ts`), so `three/webgpu` stays out of the page's bundle (owyn-9ah.131.4).
- 2026-12-28 — Licence (Owyn, owyn-qqe / owyn-uwu): code and docs are Apache-2.0. His likeness, voice, photos, scans, persona, own writing and name are reserved, so the public repo doesn't let anyone make a copy of him.
  Third-party material keeps its own terms, attributed in `docs/CREDITS.md` and folder notices; where no licence is known it is marked all rights reserved by the original author. Measurements of him and speech in his voice
  count as likeness and voice.
- 2026-12-28 — Clown paint (owyn-8vr, Owyn): from `facepaint` 0.5 up the beard and moustache are not drawn (shader discard, so it follows the setting live); `paintbeard` stays for lighter paint.

## 2026-12-28: The trunk moves by rules on our own rig (owyn-wkk.66)

- **No other body or skeleton**: open rigs have the same bones ([comparison](art/body-rig-comparison.md)). The stiffness was
  unused spine bones and two weight faults, so those were fixed instead.
- **Rules, not a clip, as the base**: the CC0 idles loop every 2 to 4 s and never shift weight or turn the chest. Clips stay opt-in.
- **The head follows the chest's place but not its turn**, so eye contact holds; the limit is the 25 degrees the neck is tested to.
- **The shoulders' rest shape is unchanged**: it is tied to the approved suit. Raising the joint is the next step if Owyn asks.

## 2026-12-28: problem reports as public GitHub issues (owyn-clh.12)

- The design is wiz-war's (`docs/architecture/problem-reports.md` and `githubIssues.ts` there), with what its two security reviews
  found built in: every client value anonymised, issue references defused, guesses of the code limited.
- No report store, admin viewer or screenshots: this site promises to keep nothing of a visitor's, and a screenshot could show
  the camera window. The issue is the only record, so nothing is held back privately and the form says it is all public.
- Reports for everyone need moderation, and what can't be checked isn't published. The conversation is opt-in, text only.
- A fine-grained token rather than a GitHub App: one secret, one permission, one repository. Issues then appear under Owyn's
  name, so each says a visitor wrote it.
- Retries and dedupe are in memory: a restart may lose a waiting report, which is cheaper than storing visitors' words.
## 2026-12-28: scene props carry their own grips and contact points (owyn-wkk.68)

- Contact points are named empties on the props, read in floor metres, not numbers copied into `poses.json`: the pose
  work (owyn-wkk.67) on a new rig reads them, and moving a prop moves them.
- A held thing fixes its hand's finger curls (`grip`) rather than suppressing gestures for that arm: the brush hand still
  talks. The palette is placed from the finger joints each frame, so it needs no tuning for another rig with those bones.
- The throne is built from code like the other props: no download, no licence.

- 2026-12-28 — News: BBC News and Sport feeds dropped (Owyn, owyn-auy). Their terms need permission for AI or computer
  analysis, and the news tool hands headlines to the model. BBC pages can still turn up as search results.
- 2026-12-28 — Persona: aviation identifiers (tail numbers, airport codes, waypoints) are spoken in the ICAO phonetic
  alphabet, as a pilot would ("November fife six tree Victor Whiskey", with tree, fife and niner for 3, 5 and 9). Done in the persona text, not the TTS layer.

## 2026-12-28: Quaternius's clips are the base of the body's motion (owyn-wkk.67)

- **Reverses "rules, not a clip"** of owyn-wkk.66 (Owyn, round 4): the clips carry pelvis, spine, collarbones and arms, the
  rules go on top. Their short loops are hidden by wandering pace and strength and by the rules' own slower clocks.
- **Our own small file, not the packs' GLBs:** 8 clips on our skeleton are 17 KB gzipped against 7.6 MB for one library, and
  nothing is retargeted on the phone.
- **The clip gives hands, not arm angles, to the page:** wrists and elbow directions blend with gestures and with contacts
  on props in one IK, so a hand can stay on an armrest while the clip moves the shoulder over it.
- **Only part of the clips' posture is taken** (`posture`): the library's hero stoops 16 to 23 degrees and stands in a
  fighter's stride.
- **Leaning and crossed legs are set by hand** on top: no free clip has them.

## 2026-12-29: two people in bad light, face covering (owyn-5v7.46)

- Face covering goes by the light alone and covers anything a little like a face. Seeing one person is no proof that a second would be seen, so an outline or a face no longer counts as enough light. No
  face was missed in 8,720 new pictures or on FHIBE. The price is high (half of FHIBE's ordinary photos refused, more clothes hidden, twice the time) and accepted only because vision is off: no uncovered face outranks fewer refusals.
  FHIBE showed the refusals but may not be used to fix them; owyn-5v7.48 does that on other pictures and blocks the launch.

## 2026-12-29: problem reports by voice (owyn-clh.14)

- **Fixed steps in the server, not an LLM tool.** Filing publishes something under Owyn's account, so no model decides when a report starts, whether the
  visitor said yes, or what goes in it. A tool would leave consent to the model and open it to injected text.
- **He reads a summary, not the visitor's words,** and the summary is what is filed. Repeating their words would let anyone make his voice say anything; filing
  words he didn't read would publish more than they agreed to. The price is lost detail, which the form still takes.
- **"Okay" and "sure" are not a yes.** People say them as filler. One more question is cheaper than a public post nobody meant.
- **The session's Turnstile check stands in for the form's,** which needs a fresh token per report: the per-visitor and shared limits are the same.
- **Not on a kiosk,** like the form: anyone passing could answer for someone else.

## 2026-12-29: drunk mode's wording needs a reminder beside the visitor's words (owyn-ar3)

The `## drunk` notes in the system prompt changed almost nothing with the production reply model (checked against the real
providers). A short `## drunk reminder` sent as a system message just before the visitor's words does. The slurred
spellings it writes show in captions and history; checks and guardrails are unchanged. A drink by voice now wears off
after four minutes.
- 2026-12-29 — The royal room is raised on a dais by moving the set down (`lift` in the pose), not by moving him: his eyes, his contacts and the throne stay where they were.
- 2026-12-29 — The royal dog and the studio console are downloaded CC0 models (Grab3D, Horrd), both AI-assisted and said so in CREDITS; the realistic ones beat the CC0 low-poly packs beside a photographed face. The dog's idle is moved in code (the download's sit clip leaves it half off the floor).
- 2026-12-29 — Clothes over the belt are weighted to the hips in the page, not in the wardrobe build (owyn-wkk.69): one rule covers every garment and outfit, standing and sitting, and seated hems need the trousers worn with them, which only the page knows.
- 2026-12-29 — Pose clipping is checked by running the real avatar in the test suite with a fake renderer, not in a browser: it costs 45 s, runs in CI and measures millimetres. Crossed legs may press 12 mm into each other; with no soft flesh, legs that only touch look like they float.

## 2026-12-29: cloth for loose clothing (owyn-wkk.70)

- **One simulated cage per loose garment, on the processor, its points used as bones.** Skinning already draws bones in every pass and in both renderers,
  so shadows, weave and the WebGPU port need nothing. GPU particles would need shader patches now and a rewrite later; baked simulations and per-pose
  shapes are wrong as soon as he moves another way.
- **Only what hangs loose.** Trousers and sleeves fit; their faults are skin weights, and cloth would make them rubbery.
- **No physics library:** 0.7 to 1.2 MB for a phone, and tying cloth to skinned garments would still be ours to write.
- **Gravity only counts as far as a garment is tipped from how it was drawn,** so switching cloth on doesn't make clothes sag.
- **Off by default** until Owyn has seen it and a real phone has been timed.

## 2026-12-29: ordinary photos are no longer "too dark" (owyn-5v7.48)

- The light check asks whether **anything** in a picture is clear, not whether most of it is. A plain wall or dark skin says nothing about the light. That took refusals of FHIBE's ordinary photos from 53% to 0.2%, even
  across skin tones, with the settings chosen on other pictures.
- Someone dark against a bright window passes that check, so **dark shapes without detail in front of something burnt out are covered**, not refused. The price is more hidden clothes (owyn-5v7.49).
- One new picture in 8,748 still counts as a miss: someone who is a flat grey patch in the glare. The settings stay, because changing them for a face nobody can see would have used up another unseen set.

## 2026-12-29: faster face covering by sharing the work, not by looking less (owyn-5v7.50)

- Up to three workers share the same searches, and painting was rewritten. What is covered stays exactly the same, so the measured miss rates hold. Leaving out searches or moving the detectors to the graphics chip would
  have meant measuring safety again.
- The 2 s limit stays. A phone that can't make it gets no picture, as Owyn accepted.

## 2026-12-29: face covering on iPhones: less memory set aside, one worker (owyn-5v7.55)

- onnxruntime set aside 4 GB of address space per worker, which an iPhone refuses. We lower that to 256 MB by wrapping `WebAssembly.Memory` in our workers rather than patching or rebuilding onnxruntime; a test runs the real one, so an
  upgrade that gets round it shows.
- iPhones and iPads get one worker although three would now load: each adds some 350 MB, iOS closes a page that uses too much without an error we could catch, and one is well within 2 s on the laptop.
- A failure with several workers is followed by one worker, never by a picture that was searched less.

## 2026-12-29: cloth on by default, seated and on scarf ends (owyn-0y7, owyn-3j6, owyn-55k)

- **On by default on the high and middle tiers** after Owyn's yes (owyn-3zp), before a phone has been timed: a frame-time
  guard (over 4 ms, or over 1.5 ms while under 45 frames a second) takes it off for the visit, so a slow phone gets skinned
  garments again rather than a slow page.
- **Seated cloth starts from the skinned seated pose** (hems on the thighs) and falls from there; only the seat's top is an
  obstacle, not the chair's back or arms.
- **Closed jackets are closed rings:** an open cage let the overshirt, flight and field jackets gape where the mesh has no opening.
- **The tie is held at both ends:** under a buttoned jacket, a free end would swing through the cloth over it.
- **The mantle's hem is cut level** in the wardrobe build rather than hung as cloth; that stays on owyn-1hi.

## 2026-12-29: measuring mirror mode against a recording (owyn-5v7.51, owyn-5v7.54)

- **Movement is measured from the same landmarks on both faces**, not from blendshapes alone: MediaPipe reads 0 on expressions that move his face 5-20 mm.
- **No tuning until the ARKit take exists.** With MediaPipe as its own reference, a better score could just be its mistakes copied more faithfully.
- **Unreal isn't installed for the depth take:** ARKit mode gives the curves directly.
- **A take's sound offset is measured before its timing is used:** the phone's was 89 ms.

## 2026-12-29: describing people is tested on generated people, and waits for less covering (owyn-5v7.19)

- **Generated people in the same scene, clothes and seed**, so that only the person differs between groups. Prompts, seeds and corrections are in git; the pictures aren't, and were deleted.
- **A third version with only the found faces covered** separates what hiding faces costs (little) from what over-covering costs (most of the description). It is for comparing only and never sent.
- **Hiding less (owyn-5v7.49) and not saying "nobody" (owyn-5v7.59) now block the web launch**, proposed to Owyn: 24% of counts right against the 90% the spec asks for.
- **Old masters stand in for unsafe pictures.** Agents don't handle real ones; photographs need a vetted set he chooses (owyn-5v7.61).

## 2026-12-30: crossed thighs may press into each other more than other leg parts (owyn-wkk.73)

- **A knee lying over a knee needs the thighs to overlap** on this body (flesh doesn't flatten in skinning). Keeping the old 12 mm limit is what held the study's top knee far too high.
- **So the pose check allows 40 face mm thigh into thigh, in the study only**; shins and feet keep 12.
- **A resting hand can keep its place while its elbow stays free** (`follow` in `config/poses.json`), rather than pinning the whole arm to the set.

## 2026-12-30: home-screen icons and link previews (owyn-n3a)

- **Owyn's pick:** icons are the turned head from the committed model faded behind a ring monogram, tab icons the ring alone (the head is mud at 16 to 32 px), and the link picture is him straight ahead without it. Alternatives are in review owyn-cfu. The files are reserved likeness in `NOTICE`.
- **`standalone`, not `fullscreen`**, with a black status bar: iOS has no `fullscreen`, and hiding a phone's clock gains little.
- **No new service worker**: Chrome installs without one, and the asset cache already there stores no page or API answer.

## 2027-01-01: icons and the link picture are published with the head (owyn-4u1)

- **Owyn:** redo the favicons and share art whenever a head is published, and put the tagline on the picture itself.
- **Part of `head:publish`**, not of CI or promote: it needs a Mac with a GPU, and one commit then holds head and art. A test compares `data/art/icons.json` with the live head.
- **The words come from `og:description`** in `index.html`. The older caption ("Talk to an AI likeness of Owyn Richen") said the same as its first sentence and went.
- **Same layout and font** (Helvetica Neue from macOS) as the approved set.

## 2026-12-30: a covered picture never has nobody in it (owyn-5v7.59)

- **Decided in code, not left to the prompt:** the page says where its patches are, and with any patch the count is "at least N", "probably someone" or "unclear". A prompt rule alone would be broken now and then.
- **The page sends boxes and three words, nothing finer.** The patches are visible in the picture anyway, and the detectors' scores and reasons stay on the device. A page that doesn't say counts as covered.
- **Only our own sentence about the covers reaches the models**, so the new field can't carry text to them.
- **Later turns get a short note about the picture as long as it is in the history.** The one invented smile came from such a turn, which had no picture rules at all.
- **Moderation comes first.** The new check on his words runs only on sentences that passed it, so its refusals and the support line are unchanged.

## 2026-12-30: new face shapes come from our own depth fit, not MetaHuman Animator (owyn-9ah.138)

- **Local fit.** Epic's licence would allow MetaHuman animation on the site, but its depth route sends a mesh of Owyn's face to Epic's cloud, and gives curves for another face, not shapes for ours ([comparison](art/face-capture-plan.md#using-the-depth-take)).
- **Extra keys instead of changed ones** where something approved uses the old key (`lipRoll*` next to `mouthRoll*`, `mouthSmirk*` next to `mouthSmile*`). Only keys that almost nothing but mirror mode uses were enlarged in place.
- **Quick repeats are kept out of the build**, so there is a fair test of the new keys.

## 2026-12-30: how the vision web launch is switched on (owyn-5v7.21)

- **Texts, dashboard and settings go to `main` first, off.** The switch is one commit on the branch `vision-on` ([steps](architecture/deploy.md#turning-vision-on)). `VISION=on` reaches prod before the image whose page has it on by default, which leaves
  a last test at `?vision=1`; turning it off needs no image.
- **The texts name the models and say that ElevenLabs keeps what he says aloud.** "Nothing is stored" would only be true of us. A test ties the names to the prod overlay.
- **It doesn't wait for Turnstile** (Owyn, 2026-12-30, owyn-5v7.64). The limits and the spend cap bound the damage at about a dollar a day and "enough looking for today". The dashboard and a new alert show it (the alert needs the ntfy address, owyn-clh.7).
- **Each limit is counted by name** instead of one `capped`, so the dashboard can tell a busy day from one keen visitor.
## 2026-12-30: recognition on the web (Owyn; vision-spec section 7, K9 to K11)

- First a "remember me" with no biometrics: the name the visitor gives stays in that browser (owyn-5v7.65). On a personal device it does
  nearly everything face recognition would, with no biometric data.
- Face recognition on owyn.ai, if wanted later, runs and stores templates on the visitor's device only: self-enrolment, one face in view,
  measured only when asked; designed and off (owyn-5v7.66).
- It isn't switched on without a legal check (owyn-5v7.28): processing on the device still counts under Washington's My Health My Data Act,
  and BIPA, CUBI and the GDPR may apply.

## 2026-12-30: covering less in good light (owyn-5v7.49)

- **Only where someone is clearly seen.** Then faint finds and dark shapes need more to count, because they were nearly all of the needless cover and none of the needed one. With nobody clearly seen, the old rule stays whole:
  bad light is where faint finds matter.
- **"Clearly seen" is measured in the face, not the picture:** several looks agree, and contrast in it without what is burnt out. Brightness would have favoured light skin.
- **The searches didn't change, only the decision,** so time and memory stay the same, and kept finds can be replayed to try a rule in seconds.
- **Three new sets were spent instead of one** (`pairs-7`, `-8`, `-9`). The first two passed the threshold, but some misses were the new rule's own fault, so it was repaired and scored on new people again. Both repairs only add covers.
  The result is the old rule's: 1 missed in 8,793 ([numbers](architecture/vision-spec.md#covering-less-in-good-light)).
- **Groups count right in 88%, under the spec's 90%.** Not tuned further: these pictures are for results, and the rest of the gap is mostly people far away or in a dark doorway, where covering more is right. Whether that is enough is Owyn's call.

## 2026-12-30: "remember me" and the live privacy text (owyn-5v7.65, owyn-5v7.64)

- **The live text no longer says only "Conversations aren't stored"** (Owyn). It says we don't store them and that ElevenLabs keeps a copy of what the voice says, the wording of the approved vision texts.
- **The next visit is an ordinary turn** ("Hi, I'm Sam.", sent when they tap to talk), not a new protocol field: the server, limits and moderation treat it as speech, and he greets them by it. Starting by typing adds nothing.
- **A voice command, not the reply model:** the server matches and moderates, the page stores (`ui.command remember_me`, additive, protocol 3).
- **Not a setting in the registry:** a panel box and button, so no URL or copied link ever carries a name.
- **The "no memory of earlier visits" rule is in the guardrails,** so a replaced persona can't drop it.

## 2026-12-30: voice commands v2 (owyn-3qa)

- **"Help" is a command, not a prompt.** The server says a fixed summary and sends the ids to list, both from the one registry, so it
  can't be skipped or invented by the model. Whole utterance only; someone who sounds upset gets the model and its support line.
- **"Back to normal" now undoes everything** asked for by voice (before, it only went to the default room; "normal room" still does).
- **Changes last for the page view** and are never settings, like mirror mode, so one visitor can't leave him with a metre of hair.
- **One kiosk switch** (`kioskscenes`) covers rooms, looks and tricks.
- **The server keeps the hair and beard level,** taken from the page's `scene` message, so the line at either end is true.

## 2026-12-30: head-owyn-b17, and what the depth take may change (owyn-9ah.142, .143)

- **The depth take corrects the resting face only where both scans agree with it and no hair covers him:** the skin under the lower lids. Lips, eye spacing and brow
  height differ too, but by little or by an uncertain amount, on a face he approved: his decision (owyn-9ah.146).
- **The shut smile is a corrective, not a bigger `mouthSmile*`:** he set that key's size himself, and speech and open smiles use it.
- **Client changes for a candidate head hang on a key only it has** (`corrSmileShutLeft`), so the live head looks the same until he approves.

## 2026-12-31: changes are faded or eased, and a long beard is a fuller one (owyn-dp4)

- **A dip in the canvas's opacity, not a crossfade:** a crossfade needs the old picture kept and would ghost the moving mouth; a CSS fade costs no
  frames and hides the swap.
- **Hair and beard ease on the GPU** (old and new per-hair values mixed by a uniform): rebuilding 20-42k hairs every frame is far over budget.
- **Fullness comes from the beard's length,** not a new setting, and starts above the reviewed 0.65, so the likeness is unchanged.

## 2026-12-31: head-owyn-b18, eyes and the face at rest (owyn-9ah.145, .146, .147)

- **Movement and faults are fixed, looks are offered:** lids that travel as far as his and shut lips that shut are in b18. Eye spacing, brows, lips and iris colour change
  the face he approved, so each is its own head to choose from.
- **The eyes option closes half the measured gap:** video and photos say 4 mm, both scans 1.5-3, and looking at a near camera explains part of it.
- **Lip shapes that must touch something end at a place, not at a distance from rest:** a change to the resting mouth is taken out of them again.
- **His blink times are a setting (`blink`), off by default,** because they would change the live head at once.

## 2026-12-31: the style stack (owyn-wkk.77)

- **The style is drawn from a copy of the canvas,** not a render target, so the unstyled picture is untouched and off costs nothing.
- **The royal portrait is painted in oils** until its own `portrait` style is built.
- **The frame guard undoes its steps where they make nothing faster:** a 30 fps power saver keeps the style.
- **No TSL twins yet:** the page draws with WebGL; they come with the WebGPU switch (owyn-9ah.132).
- **Rembrandt oil defaults to visible strokes** (`oilbrush` 1), the catalogue's description; the smooth finish is `oilbrush` 0, for Owyn to compare.

## 2026-12-31: two painted styles, and a dirtier film (owyn-wkk.84)

- **Owyn liked both finishes,** so they are two styles (`oil` brushwork, `oldmaster`) over one pass. Brushwork keeps "paint me like Rembrandt".
- **Room defaults:** brushwork for the Rembrandt corner, old master for the royal portrait (smooth, like a court painting); his to change.
- **Film scratches last a second or two and specks are tiny,** so the added grain and dust flash nothing of any size.

## 2026-12-31: b18 live, head-owyn-b19 (owyn-9ah.150, .152, .153)

- **Plain b18 was published, not b18 with all options:** a blocking skin check failed there and blocking checks aren't waived. b19 carries the options.
- **The lips are found by their place in the skin image,** not by a fixed place in space: a head whose lips moved was measured beside them.
- **The mouth moves as one piece** with teeth and tongue, so the lip-sync shapes stay valid; thinner lips come from moving the borders at different rates.
- **Only the bridge of the nose changes in b19:** it is the one gap photos, depth take and a scan agree on. The lower tip is an option, the rest within the noise.

## 2026-12-31: styles ship dark behind a `styles` switch (owyn-7kb)

- **One client setting, `styles`, off by default** (`?styles=1`), so other changes can be promoted while the WebGPU work
  (owyn-9ah.132, owyn-163) lands. Off: no pass or chunk, plain painting rooms, no style phrases, help entry or controls.
- **The page tells the server** (`device.styles`), as for the other things a client can do, since the server matches voice
  commands. A change applies on reload.
- **Switching it on is a later decision, after owyn-163.**

## 2026-12-31: WebGPU in the page, on trial (owyn-9ah.132, owyn-163)

- **The renderer swaps materials, not the page:** the avatar, rooms and props go on building WebGL materials, and
  `TwinRenderer` finds each one's twin as it draws. One place knows about WebGPU, and new code can't forget it.
- **WebGPU is made to blend like WebGL** (materials write tone mapping and sRGB themselves), so what Owyn reviewed on WebGL
  is what WebGPU shows. This settles the open points of 2026-12-28: paler hair and shadows, darker rooms.
- **Falling back means `WebGLRenderer`,** never three's WebGL2 backend, and after a failure the page starts again with
  `renderer=webgl` in its address: that can't loop and needs no storage.
- **The styles stay GLSL on WebGL, with TSL twins on WebGPU:** TSL on WebGL gives the same picture but costs every visitor
  to a painted room 187 KB more ([style shaders](architecture/style-shaders.md#webgpu)).
- **WebGPU stays off by default** until it has been tried on a real iPhone and Android phone.

## 2026-12-31: capture for a new head instead of more small fixes (owyn-9ah.156)

- **b9 to b19 were tuned against sources that disagree by more than the faults left,** so the next step is recordings made to measure him:
  known scale, every pass twice, one relaxed face, calibrated cameras ([head v2](art/head-v2-capture.md)).
- **The mesh stays, only its shape changes:** hair, beard, clothes, body joint, UVs and key names keep working; a new topology would redo all of them.
- **Open tools on our own machines:** COLMAP and OpenMVS, with Meshroom as the fallback. No splats (soft surfaces, and Inria's code is non-commercial), nothing that needs Epic's cloud.
- **A studio or dentist scan is Owyn's call,** because it leaves the local-only rule; the default is the scan at home.
- **Test sentences are set aside before recording,** and two candidates are the limit, so the rebuild can't turn into the same loop.

## 2026-12-31: WebGPU is the default renderer (owyn-eb2, owyn-59p, owyn-vqv)

- **Owyn's call after his iPhone 17 Pro Max** (54-60 fps, same picture). Android is untested; the way back to WebGL is automatic, and
  `?renderer=webgl` forces it.
- **The kiosk stays on WebGL** through `KIOSK_PARAMS`, not in the page's code: it runs unattended on hardware nobody has tried WebGPU on.
- **The styles keep both sources** (GLSL on WebGL, TSL on WebGPU): those left on WebGL are the ones the 187 KB would hurt most.
- **A fade ends when the new picture is on the canvas,** not after a set time, with 10 s as the limit: a longer dark moment is better than the old
  room coming back.
- **Hair changes start a moment later instead of stuttering:** the work is spread over frames and shaders are built first. Nothing is made
  ahead for visitors who never ask for long hair.
- **Checks that compare with older pictures or timings pin `renderer=webgl`,** so their history stays comparable.

## 2026-12-31: the second batch of styles (owyn-wkk.79-.81, .83, .85-.89)

- **Nine more, in the catalogue's order up to pop art, then VHS and pixel art** (cheap, one pass each). The rest (impasto, pointillism,
  risograph, stained glass, blueprint, ukiyo-e, claymation; owyn-wkk.90-.96) wait for Owyn's picks: impasto and claymation are the
  riskiest for likeness, and how far likeness may bend is still an open question.
- **No room has any of them by default**; they are asked for.
- **The line and flat-colour styles work on a reduced, blurred copy** (`src/styles/soft.ts`), so lines don't flicker on hair and beard.
- **Matrix glyphs are made-up shapes from fixed noise,** not a font: nothing on screen reads as text.

## 2026-12-31: head-owyn-b19 live (owyn-9ah.154)

- **A head says how far apart its eyes are** (`eyesMm`), instead of the client measuring everything by them: b19's closer eyes shrank body and clothes by 4 %.
  Refitting the clothes to a smaller body would have hidden the fault.
- **The teeth moved after Owyn's review, by 0.5 mm:** that fixes an advisory check he would otherwise have had to waive, and changes no lip-sync score.

## 2026-12-31: head v2's pipeline after the dry run (owyn-9ah.164)

Measured on a made-up face of known shape ([dry run](art/head-v2-dryrun.md)):

- **COLMAP for cameras and depth, OpenMVS only for the mesh:** OpenMVS's CUDA depth step doesn't run on the art PC's driver, and COLMAP's is accurate to 0.05 mm at a fifth of its default time.
- **Scale comes from two cards on one strip,** not from a marker's own edges: blur moves each edge, but not the distance between two middles (0.02 % against 0.7 %).
- **Expressions follow spots of skin,** not only the surface: without them the mesh is right in shape and wrong in movement (46 % against 98 % of a grin).
- **72 photos per pass stay,** although half were enough on clay: real skin and a few blurred photos will use up the margin.

## 2026-12-31: Google's GNM is a guide for head v2's resting shape, nothing else (owyn-9ah.171)

- **For the shape at rest, yes:** on a made-up face with a known answer it came within 0.6 mm (median) from six photos. The dry run's photogrammetry gets 0.05,
  so GNM only checks a scan, fills its holes and stands in if real photos reconstruct badly (owyn-9ah.175).
- **For lips, expressions and visemes, no:** from the front it says what MediaPipe already says; how far lips come forward it guesses, 2-3 mm off.
- **b19's nose stays as it is,** although GNM and the phone's depth both put it 1-3 mm further out: the scans disagree, and head v2's photos have a known lens.
- **It runs offline on the art PC only.** No hosted demo or Colab, and its results stay on the share. Measurements: [research-google-gnm.md](art/research-google-gnm.md#the-experiment-2026-12-31).

## 2027-01-01: Performance, round 2 (owyn-9ah.184, .180-.183)

- **The auto tier judges only the settled picture** ([`src/tier-guard.ts`](../src/tier-guard.ts)): not while anything loads or builds, two slow windows in a row, single
  hitches left out. It guesses no device: a phone's GPU name says nothing ("apple" on WebGPU), so touch devices still start on mid and only measured frames move them.
- **No automatic step back up:** each change rebuilds the shaders, and with the start out of the measurement a step down means what it says.
- **The beard's undercoat keeps its own geometry,** cut to the triangles under the hair and without the keys' normals: three.js has one morph texture per geometry
  and no way to share it. The picture is the same (mean 0.01-0.04 of 255).
- **Long hair and painted styles stay as they look.** Half the strands or segments (62 to 44 ms, desktop high) and a smaller oil filter (2-3 ms of 48) both change the
  picture; they are Owyn's to choose, not a default.

## 2027-01-01: GNM's shape on our own mesh (owyn-9ah.179)

- **Owyn found GNM's fit more like him than b20,** so it becomes the resting shape of two candidates, against the advice of 2026-12-31 to wait for head v2. Lips and movement still don't come from it in g1.
- **Our mesh is laid on GNM, not replaced by it:** it follows to a few hundredths of a millimetre, and hair, beard, keys, skin image, neck and clothes carry over.
- **The likeness suite's landmark error can't compare heads of different shape on turned photos:** it finds each head's pose anew (up to 7 degrees apart here). Compare them through one set of cameras.
- **g2: both scans are not a second opinion on the jaw.** They agree with the GNM fit because all three see the surface of his beard. Widths below the mouth come from the same landmarks on his videos and on our clay, at the same pose (owyn-9ah.187).
- **g2's lash line is drawn from the lid's own edge in the mesh,** not taken from photos: lids in the photos are open by different amounts, so their line can't fit one blink. Check lids shut and from below as well: each rim by itself measured smooth, and the blink still had kinks where the two lids met.
- **g2 went live with lip asymmetry 2.7 %** (b20 1.0), accepted by Owyn on owyn-9ah.189: earlier heads had 2-2.6 %, the spec's range is 5-15 %. A publish dry run doesn't run the CI smoke, so a review must not promise "no waiver" from it alone.
- **Skin marks beat landmarks at the inner eye corners:** the lids move less than MediaPipe asked, because more put his marks in the wrong place.

## 2027-01-01: long hair speed-ups wait for Owyn's eye (owyn-9ah.181)

- **Nothing shipped.** Every option worth its cost changes the picture (no edge smoothing, lower resolution, fewer wider
  strands: review owyn-9ah.188). The one pixel-identical saving found, one environment lookup fewer per strand pixel,
  was worth 3 % on WebGL only and nothing on WebGPU, so the shader patches it needs aren't worth keeping
  ([performance](architecture/performance.md#options-that-keep-the-strands-owyn-9ah181-second-round)).

## 2027-01-01: one edge rate limit, by address (owyn-clh.16)

- **One Cloudflare rule for `/api/` and `/ws`, 60 requests per 10 s per address, block 10 s.** It fits the Free plan and is meant
  for floods only; who may talk and what it costs stays with the server, which knows turns, audio and pictures
  ([values and steps](architecture/deploy.md#edge-rate-limit-cloudflare)). Set by hand: no token here can change the zone.
- **Block, not a challenge:** the requests it covers can't show one.

## 2027-01-01: expressions, phase 1 (owyn-xpe)
- One register per turn (`src/register.ts`) limits every layer, including with automatic expressions off: not smiling
  at sad news isn't a "reaction" to switch off.
- The page asks for joke marks (`scene.jokes`) while automatic expressions are on, so the wry face works without the
  horn; the honk is still gated by its own setting.
- Owyn approved the plan without answering its questions, so the proposed values stand until he rates the clips.

## 2027-01-02: long hair costs resolution before it costs strands (owyn-9ah.191, .188)

- **Lower resolution while the hair is long** (Owyn, option B of owyn-9ah.188): at most 1.5 pixels per CSS pixel, 1.25 on
  touch devices. Not for wigs, which he hasn't judged.
- **With long hair the quality guard steps to the low tier only under 27 fps, not 45.** Low swaps the strands for ribbons, a
  bigger loss than the halving he turned down (owyn-9ah.181). 27 rather than 30, so that a 30 fps power saver isn't taken
  for a slow picture. On a large screen that means 30-45 fps with strands where it used to be ribbons.
- **A step made under long hair is undone when the hair is short,** the one case where the guard goes back up: the cause is
  known to be gone.

## 2027-01-02: the suit collar sits higher, and its width is judged at its upper half (owyn-wkk.75)

- The collar's foot is 14 face mm higher at the throat and 20 at the nape, the jacket's shoulders, lapels and sleeve heads 14.
- The sides rise with it. That puts the foot on the slope of the generic neck, where it spreads onto the trapezius, so the
  build's width check (collar no more than 1.25 times the neck) now takes the collar's upper half. Lowering the sides to pass
  the old check left the collar lying on the shoulders, which was the complaint.

## 2027-01-02: test time limits catch hangs, not slowness (owyn-zh0, owyn-dgk)

- The Mac is shared by several agents, and tests at the 5 s default failed on load alone. Limits are now long
  ([testing](architecture/testing.md#timing-on-a-busy-machine)) and unit workers follow the load, rather than retrying
  failed tests, which would hide real races.

## 2027-01-02: 12 open pages per address, flood budget unchanged (owyn-clh.19)

- **`SESSIONS_PER_IP` 3 -> 12,** now that the edge rule takes request floods: a group on one wifi gets in, and two full
  addresses can't take all 30 places ([reasons and what remains](architecture/security.md#people-who-share-an-address)).
- **The shared message budget no longer grows with it** (`MESSAGE_BUDGETS_PER_IP`, 3): the edge can't see inside a socket, and
  most open pages are silent.

## 2027-01-02: a steady 30 rather than an uneven 42 (owyn-9ah.196)

- Where he can't be drawn at every refresh he is drawn at every second one, evenly ([pacing](architecture/performance.md#frame-pacing)),
  although the frame rate reads lower: Owyn saw stutter at 42. Owyn has yet to judge it on his phone (owyn-9ah.201).
- Not a lower resolution to hold 60: that changes the picture, and the last step (1.25) was his choice. It stays open (owyn-9ah.197).
- No beat below 30: 20 even pictures a second look slow, and in Chrome they cost frames without getting even.

## 2027-01-02: suit collars, second round (owyn-wkk.100)

- **The collar line moved up onto the neck** (foot 18 mm higher in front, 24 behind, more at the sides), not the body down:
  measured against his videos, the body's shoulder line does not sit higher than his, so the trapezius was left alone.
  The numbers are weak (clothes in the way, camera unknown); a narrower neck base stays an option if he still sees it.
- **The jacket's collar tucks under the shirt's,** so far more shirt collar shows than menswear guides give (30 mm for 13-19).
- **Collars are not a cloth cage:** a ring of stiff springs moving marked points is enough, costs almost nothing and keeps a
  still collar exactly as built ([cloth](art/cloth.md#collars)).

## head-owyn-g3 and the debug presets (owyn-9ah.190, 2027-01-02)

- **MediaPipe's blink value doesn't say whether an eye is shut.** It read 0.25-0.4 in winks where the lids' landmarks were as close as they get. Anything fitted from his video takes lid closure from the landmarks.
- **Grins are built on the smirk keys, not on `mouthStretch`.** They come closer to his depth and don't fold the corners.
- **Sideways jaw keys fade out under the jaw.** A rigid shift of everything below the mouth was simple, and wrong from the throat down.

## 2027-01-02: capture for the GNM head, not a new scan (Owyn)

- **The head is GNM's fit with our mesh on it,** so the four-session scan plan of 2026-12-31 is replaced by [three short ones](art/head-v2-capture.md): reading take, ARKit expression
  script, texture photos. About 40 minutes, no helper.
- **Dropped:** the photogrammetry scan (and COLMAP/OpenMVS), polarised light, per-expression sweeps, studio and dentist scans, eyeball placement from iris rims.
- **Kept from the experiment:** the lens must be known (photos keep their data, 1x only) and size must be measured (ruler card: GNM's was 3-4 % small).
- **The price:** no independent measurement of the shape beyond the old scans and depth take.

## 2027-01-02: hidden hair is left out, not re-drawn differently (owyn-9ah.198, .199)

- **Only what can't change the picture was removed.** No cards dropped under long hair: without the scalp cards 7 % of pixels changed, without their see-through edges 0.7 %.
- **Hidden strands are reordered once per test and dropped by instance count,** the seen ones keeping their order, so the blend is the same and going in or out of the tested range can't pop.
- **Measured gain on the Mac is about nil** (it is fill-bound). Kept for the vertex work saved; if his iPhone shows nothing either, `src/hair-hidden.ts` can go.
