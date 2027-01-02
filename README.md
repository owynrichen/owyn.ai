# owyn.ai

A public "talk to Owyn" site, and later an art installation: a 3D likeness of Owyn Richen that listens, answers in his
cloned voice and lip-syncs. **It is an AI likeness, not Owyn.** It can be wrong and makes no commitments for him; an
"AI likeness" label saying so is always on screen.

Live at <https://owyn.ai>.

## Features

**Conversation**
- Hands-free voice after one tap, with barge-in (talk over it) and push-to-talk; typed input in the hidden panel.
- Streaming speech-to-text with server-side end of turn (Deepgram Flux on Workers AI, batch fallback).
- LLM with a fallback model when the primary is slow or fails; a replaceable Markdown persona, with a manner that can follow his outfit and room.
- Speech in Owyn's ElevenLabs voice clone, streamed as it is generated, with short pre-baked "hmm" fillers.
- An optional [drunk mode](docs/architecture/client.md#drunk-mode), off unless asked for.
- A [clown horn](docs/architecture/client.md#clown-horn) honks after some jokes when he's dressed for it.
- ["Remember me"](docs/architecture/client.md#remember-me): if asked, the visitor's first name is kept in their own browser for a year, and nothing else.
- [Voice commands](docs/architecture/client.md#voice-commands): camera on and off, eye-contact calibration ("look at me"), mirror mode ("copy me"), show and hide
  the controls, and "help", which says what you can ask and puts the list on screen.
- [Fun by voice](docs/architecture/voice-commands.md) (kiosk opt-in): outfits, rooms, growing and trimming his hair and beard (eased, a long beard fuller; clothes and rooms fade over), the joke horn, clown paint, wind, zoom; "back to normal" undoes it.
- [Styles](docs/architecture/style-shaders.md) over the whole picture (switched off for now, `?styles=1` to try them), by voice ("paint me like Rembrandt", "make it a comic", "sketch me", "enter the matrix" and more), menu or `?style=`; the Rembrandt corner (brushwork) and royal portrait (old master) are painted by default.
- [WebGPU](docs/architecture/client.md#webgpu-port-srctsl) draws him where the browser has it; the others get the same picture from WebGL (`?renderer=webgl` forces it).
- Retrieval over Owyn's public writing ([knowledge](docs/architecture/knowledge.md)).
- Tools: web search (self-hosted SearXNG), news (RSS feeds, GDELT, SearXNG), page fetch, time, weather and live flights
  ([tools](docs/architecture/tools.md)).

**The face**
- Optional [rooms](docs/architecture/client.md#rooms) behind the head (`?preset=musicstudio|study|hangar|rembrandt|royal|bridge|circus`), modelled and light-baked in Blender (in the hangar he leans on a [model of his plane](docs/art/plane.md)), lit to match an HDRI, with a little parallax.
- [A pose per room](docs/art/scene-poses.md): he sits in the study, warms his hands at the bridge's fire, paints at an easel, with the things he touches.
- `?framing=waist|knees|full` shows more of him, up to head to foot on the room's floor, with trousers and shoes for each outfit; he shifts his weight and talks with his hands, gestures that follow the reply's stresses and words ([client](docs/architecture/client.md#framing)). The skeleton is Mixamo's, and Quaternius's
  CC0 standing, sitting and talking clips move the whole body under them ([motion](docs/architecture/client.md#motion-from-clips-srcmotionts-srcclipsts-srcrigts)).
- A [wardrobe](docs/art/wardrobe.md): each room dresses him (suit in the study, flight jacket and aviators in the hangar, a wig for the state portrait, a clown in the circus with its running lights), or pick with `?outfit=`, `?hat=`, `?glasses=`, `?wig=`; `?outfit=clown` paints his face, and the bridge room leaves him sooty.
- A three.js head with skin, hair, beard and eye shading, idle life and thinking reactions; automatic expressions follow the conversation, restrained for sad or serious subjects ([client](docs/architecture/client.md#expressions)). The scene editor shows and adjusts [where each face movement pulls](docs/architecture/client.md#face-pulls).
- Tone that follows what the visitor says (glad, gentle, calm), in words, voice and expression; text only, nothing stored ([mood and tone](docs/architecture/session-protocol.md#visitor-mood-and-tone)).
- Lip-sync from timed phonemes, with coarticulation and emphasis brows and nods.
- Optional camera look-at, on-device: eye contact, attention across several people, an attract mode that greets
  people who walk up, and a mirror mode ("copy me") where he copies your expression.
- ["What do you see?"](docs/architecture/vision-spec.md): he describes one picture you approve, every face covered on your device first.
- A settings menu (every URL parameter is a setting) behind a triple-tap, long-press or the `` ` `` key.

**Safety and running it**
- Guardrails, input and per-sentence output moderation, a daily spend cap (text-only, then closed), rate limits and
  optional Turnstile ([security](docs/architecture/security.md)).
- "Report a problem" in the hidden panel, or "report a bug" said to him, files a cleaned, moderated public GitHub issue; off until its token is set
  ([problem reports](docs/architecture/problem-reports.md)).
- A kiosk shell for the installation box: Chromium under cage, watchdog, offline screen, opening hours
  ([kiosk](docs/architecture/kiosk.md)).

## Architecture

The browser speaks one session protocol over a WebSocket ([`shared/protocol.ts`](shared/protocol.ts)) and knows
nothing about the models behind it. Each provider is an adapter selected by environment config.

```mermaid
flowchart LR
  B[Browser or kiosk<br/>mic, audio, 3D head] <-->|session protocol| CF[Cloudflare tunnel]
  CF <--> S
  subgraph k3s[home k3s cluster, deployed by Argo CD]
    S[session server<br/>Node container] --> SX[SearXNG]
  end
  S --> AI[Workers AI<br/>STT, LLM, moderation]
  S --> EL[ElevenLabs<br/>voice clone TTS]
  S -.->|fallback| PT[Pocket TTS<br/>his cloned voice, CPU]
```

Start at [docs/architecture/README.md](docs/architecture/README.md) for the detail.

## Repository layout

| Path | What |
| --- | --- |
| `src/` | Browser client (Vite, TypeScript, three.js) |
| `server/` | Session server (`server/src`) and its tests |
| `shared/` | Session protocol and types used by both |
| `public/` | Static assets: the head GLB, filler clips, on-device models, HDRIs (`npm run hdri:fetch`) and rooms (`tools/blender/rooms.py`); icons, web app manifest and link picture ([Icons and link previews](docs/architecture/client.md#icons-and-link-previews)); all versioned and cached ([Asset caching](docs/architecture/client.md#asset-caching)) |
| `config/` | Guardrails, tool prompt, default persona and voice commands |
| `data/` | Public knowledge corpus and art metadata (numbers only) |
| `scripts/` | Local runners, smoke tests, evals and browser checks |
| `tools/` | Art, lip-sync, likeness, rating, VAD, voice-clone, filler and knowledge tooling |
| `deploy/` | Kubernetes and Argo CD manifests, SOPS-encrypted secrets |
| `kiosk/` | Installation kiosk: installer, agent, units, policy ([guide](kiosk/README.md)) |
| `docs/` | Plan, status, decisions, architecture and art docs |
| `.opencode/`, `.beads/` | Agent skills and commands; the issue tracker |
| `.specify/` | Spec Kit templates (not used day to day) |

## Getting started

Needs Node 26 or later.

```bash
npm ci
npm run server:prod   # session server on :3000 with the prod settings; secrets decrypted into memory (needs the sops key)
npm run server        # or: session server with code defaults and no secrets (protocol only, no real services)
npm run dev           # in a second terminal: Vite on :5173, proxies /api and /ws
```

To use your own provider accounts, set the variables read by [`server/src/config.ts`](server/src/config.ts) in the
environment.

```bash
npm run typecheck
npm run perf           # frame time, memory and start per tier and renderer (docs/architecture/performance.md)
npm run review:index   # one page of everything waiting for Owyn's review, written to the art share (review/index.html)
npm run overlay         # a head over Owyn's own videos: page for him on the art share, gaps in mm (docs/architecture/lipsync-spec.md 5.3)
npm run overlay:states  # each expression of his beside the head making it (private: share only)
npm run overlay:import  # his notes from that page into a bead
npm run rating:sheet -- --runs b4,a11   # blind A/B sheet of two or more heads for Owyn, on the art share
npm run rating:import  # store his answers (numbers only) and score the heads
npm test              # vitest: client, server, tools and docs checks
npm run test:coverage # the same with a coverage report and floor (docs/architecture/testing.md)
npm run test:browser  # headless Chrome smoke tests of the client against a mock server
npm run realism:smoke # the CI realism check: the committed head in clay vs data/art/realism-baseline.json
npm run realism:baseline # refresh that baseline after an intended change
npm run realism:full  # the full realism suite against Owyn's photos (Mac with the share)
npm run realism:loop  # tune a head's skin and shading by numbers, then stop for Owyn
npm run head:publish  # the only way to replace public/models/head.glb; renders the icons and link picture too
npm run icons         # render the icons and link picture from the live head again (Mac with Chrome)
npm run build         # production client in dist/
```

URL parameters for testing (for example `?debug=1`, `?clay=1`, `?camera=1`) are listed in
[settings](docs/architecture/settings.md).

## Deploy

1. Push to `main`: CI runs typecheck, tests, build and the [realism smoke](docs/art/realism-loop.md#ci-smoke), then
   publishes an image to GHCR.
2. Run the **promote** workflow (Actions): it commits the image tag to the production overlay.
3. Argo CD syncs the cluster. Rollback is reverting that commit.

Secrets are SOPS-encrypted in git. The persona is a Markdown file in the overlay and needs no rebuild. See
[deploy](docs/architecture/deploy.md).

## Likeness and art pipeline

The head is built in Blender from photos and a 3D scan of Owyn, scripted in `tools/blender/` and checked with
numeric [likeness tests](docs/art/likeness-tests.md). See the [pipeline](docs/art/pipeline.md).

Privacy rules:
- Owyn's photos, scan and everything derived from them stay on a private NAS share, never in git.
- AI agents never view them; they work from numbers and clay (untextured) renders.
- The exported web head (`public/models/head.glb`) is committed only after Owyn approves it.

## Working on the project

- Tasks are tracked with [beads](.beads/README.md): `bd prime`, `bd ready`, `bd update <id> --claim`, `bd close <id>`.
- [AGENTS.md](AGENTS.md) has the rules for agents and people: architecture rules, quality gates, parallel work in git
  worktrees, subagent model tiers and session hand-off.
- Documentation is part of "done": change the docs in the same commit. `npm test` checks links, paths and review dates.

## Licence

Code and documentation: [Apache-2.0](LICENSE), Copyright 2026 Owyn Richen.

**Not included:** Owyn's likeness (including the head model `public/models/head.glb` and the icons rendered from it), voice, photos, scans, persona,
own writing and name are all rights reserved. If you reuse the code, bring your own. Third-party text, models, assets,
data and software stay under their own terms. See [NOTICE](NOTICE) and [docs/CREDITS.md](docs/CREDITS.md).

## Docs map

| Doc | What it covers |
| --- | --- |
| [docs/CREDITS.md](docs/CREDITS.md) | Every outside source used: assets, models, services, data, libraries, tools, licences |
| [docs/STATUS.md](docs/STATUS.md) | What is live, in review and waiting |
| [docs/PLAN.md](docs/PLAN.md) | Goals and phases |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Dated, append-only decision log |
| [docs/architecture/README.md](docs/architecture/README.md) | Index of architecture and art pages, with reading order |
| [docs/architecture/session-protocol.md](docs/architecture/session-protocol.md) | Messages, engines, server pipeline |
| [docs/architecture/client.md](docs/architecture/client.md) | The page: voice, face, camera, settings, rendering |
| [docs/architecture/settings.md](docs/architecture/settings.md) | Every client setting (generated) |
| [docs/architecture/security.md](docs/architecture/security.md) | Threats, limits, moderation, privacy, review findings, key rotation, monthly checklist |
| [docs/architecture/problem-reports.md](docs/architecture/problem-reports.md) | Visitors' problem reports, filed as public GitHub issues |
| [docs/architecture/tts.md](docs/architecture/tts.md) | Speech output and the self-hosted fallback voice |
| [docs/architecture/tools.md](docs/architecture/tools.md) | Tool calling, search, weather, flights |
| [docs/architecture/knowledge.md](docs/architecture/knowledge.md) | Retrieval over Owyn's writing |
| [docs/architecture/latency.md](docs/architecture/latency.md) | Voice latency budget and tuning knobs |
| [docs/architecture/lipsync-spec.md](docs/architecture/lipsync-spec.md) | Lip-sync quality: diagnosis, design, metrics |
| [docs/architecture/deploy.md](docs/architecture/deploy.md) | Cluster, image, GitOps, secrets |
| [docs/architecture/kiosk.md](docs/architecture/kiosk.md) | Installation kiosk design |
| [docs/architecture/local-engines.md](docs/architecture/local-engines.md) | Options for running STT, LLM and TTS locally |
| [docs/architecture/vision-spec.md](docs/architecture/vision-spec.md) | Describing the people in one approved picture (on the web), and recognising those who signed up at the installation |
| [docs/architecture/style-shaders.md](docs/architecture/style-shaders.md) | Painterly and other styles over the picture: catalogue, pipeline, voice, phases |
| [docs/art/pipeline.md](docs/art/pipeline.md) | Photos and scan to web head |
| [docs/art/likeness-tests.md](docs/art/likeness-tests.md) | Numeric likeness and hair metrics |
| [docs/art/realism-checks.md](docs/art/realism-checks.md) | What each realism check measures, in plain words |
| [docs/art/realism-loop.md](docs/art/realism-loop.md) | Realism checklist, nightly job, improvement loop and publish gate |
| [docs/art/head-v2-capture.md](docs/art/head-v2-capture.md) | Plan for a new head: capture sessions and rebuild (nothing recorded yet) |
| [docs/art/head-v2-dryrun.md](docs/art/head-v2-dryrun.md) | The new head's pipeline tried on a made-up face: errors, times, fixes |
| [docs/art/mirror-capture.md](docs/art/mirror-capture.md) | Mirror mode: the comparison with Owyn's own face |
| [docs/art/face-capture-plan.md](docs/art/face-capture-plan.md) | Which recordings of his face to make next, and why |
| [docs/art/hair-and-beard-spec.md](docs/art/hair-and-beard-spec.md) | Hair and beard grooming, rendering, motion |
| [docs/art/body-spec.md](docs/art/body-spec.md) | Upper body and its movement (first test built, on by default in every scene) |
| [docs/art/wardrobe.md](docs/art/wardrobe.md) | Outfits, hats, glasses and wigs |
| [docs/art/cloth.md](docs/art/cloth.md) | Cloth that hangs and swings: options compared, hems, coat skirts and scarf ends, the frame-time guard |
| [docs/art/body-rig-comparison.md](docs/art/body-rig-comparison.md) | Open bodies and rigs compared with his, and what was fixed |
| [docs/art/scene-poses.md](docs/art/scene-poses.md) | Per-room poses and props: the options and what was chosen |
| [docs/art/hair-tech.md](docs/art/hair-tech.md) | First-round hair research (superseded for planning) |
| [docs/art/humanoit-evaluation.md](docs/art/humanoit-evaluation.md) | Evaluation of an external character tool |
| [docs/persona/draft.md](docs/persona/draft.md) | Persona drafting notes |
| [kiosk/README.md](kiosk/README.md) | Installing and operating the kiosk |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Short contribution guide |
| [SPECKIT-CONSTITUTION.md](SPECKIT-CONSTITUTION.md) | Aspirational engineering standards |

`docs/archive/` holds superseded specs, kept as history.
