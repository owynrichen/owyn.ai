# Architecture and art docs

Index of every page in `docs/architecture/` and `docs/art/`. A change to a system updates its page and its
`Last reviewed:` date in the same commit (`AGENTS.md`); `npm test` checks that every page is listed here with the same
date.

## Reading order for newcomers

1. [../../README.md](../../README.md), then [../PLAN.md](../PLAN.md) and [../STATUS.md](../STATUS.md).
2. [session-protocol.md](session-protocol.md): the boundary between client and server.
3. [client.md](client.md), then [deploy.md](deploy.md) and [security.md](security.md).
4. As needed: tools, knowledge, latency, lip-sync, kiosk, local engines.
5. For the head: [../art/pipeline.md](../art/pipeline.md) and [../art/likeness-tests.md](../art/likeness-tests.md).

[../DECISIONS.md](../DECISIONS.md) says why things are the way they are.

## Architecture

| Page | Covers | Last reviewed |
| --- | --- | --- |
| [session-protocol.md](session-protocol.md) | WebSocket messages, engines, turn flow, visemes | 2027-01-01 |
| [client.md](client.md) | State machine, fillers, lip-sync, voice input, camera, attract, rendering | 2027-01-02 |
| [voice-commands.md](voice-commands.md) | Fun settings changeable by voice, their limits and reset; what "help" says and shows | 2026-12-31 |
| [style-shaders.md](style-shaders.md) | Painterly and other styles over the picture: what is built, catalogue, post stack, tiers, voice, phases | 2026-12-31 |
| [performance.md](performance.md) | Frame time, CPU, memory and start per tier and renderer: how to measure (`npm run perf`), budgets, frame pacing, what is left, the phone readout | 2027-01-02 |
| [settings.md](settings.md) | Every client setting and URL parameter (generated) | 2027-01-01 |
| [security.md](security.md) | Threat model, spend cap, limits, moderation, camera privacy, supply chain, review findings, key rotation, monthly checklist | 2027-01-02 |
| [problem-reports.md](problem-reports.md) | "Report a problem": the form, by voice, what is sent and published, limits, the GitHub token, turning it on | 2027-01-01 |
| [deploy.md](deploy.md) | Cluster topology, image, GitOps, secrets, SearXNG, edge caching, turning vision off | 2027-01-02 |
| [testing.md](testing.md) | Test suites, coverage and its floor, CI | 2027-01-01 |
| [tts.md](tts.md) | ElevenLabs and the self-hosted fallback voice: failover, lip-sync, the Pocket TTS service | 2026-12-29 |
| [tools.md](tools.md) | Tool calling, search providers, live-fact honesty | 2026-12-29 |
| [knowledge.md](knowledge.md) | Public corpus and retrieval | 2026-12-30 |
| [latency.md](latency.md) | Latency budget, phase results, tuning knobs | 2026-12-25 |
| [lipsync-spec.md](lipsync-spec.md) | Lip-sync diagnosis, mouth keys, options, evaluation, the overlay on Owyn's video, questions for Owyn, expression library | 2027-01-01 |
| [expressions-in-conversation.md](expressions-in-conversation.md) | When and how his face reacts while listening, thinking and talking: what runs today, the proposal, signals, rules, plan | 2027-01-01 |
| [kiosk.md](kiosk.md) | Installation kiosk shell, watchdog, venue privacy | 2026-12-31 |
| [local-engines.md](local-engines.md) | Local STT, LLM and TTS options and hardware | 2026-12-26 |
| [vision-spec.md](vision-spec.md) | Describing people built and on (web), the rest a proposal: describing people from one approved picture with every face covered on the device; recorded permissions, encryption and removal; recognising people who signed up (installation; on the web a name-only "remember me", on-device face recognition designed and off); models, legal notes, decisions | 2026-12-30 |

## Art

| Page | Covers | Last reviewed |
| --- | --- | --- |
| [../art/pipeline.md](../art/pipeline.md) | Photos and scan to web head; head history | 2027-01-02 |
| [../art/research-google-gnm.md](../art/research-google-gnm.md) | Google GNM: research and the experiment on the art PC | 2027-01-01 |
| [../art/plane.md](../art/plane.md) | The model of N563VW in the hangar room: sources, registration, rebuild | 2026-12-28 |
| [../art/likeness-tests.md](../art/likeness-tests.md) | Numeric likeness and hair metrics | 2026-12-31 |
| [../art/realism-checks.md](../art/realism-checks.md) | What each realism and CI smoke check measures (tables generated from the code) | 2026-12-28 |
| [../art/realism-loop.md](../art/realism-loop.md) | Realism checklist, findings, nightly job, improvement loop and publish gate | 2027-01-01 |
| [../art/hair-and-beard-spec.md](../art/hair-and-beard-spec.md) | Current hair and beard spec | 2026-12-31 |
| [../art/body-spec.md](../art/body-spec.md) | Body: phase 1, arms and legs built (automatic in modelled rooms), the rest planned; neck seam, clothes, body movement, capture instructions, decisions for Owyn | 2026-12-29 |
| [../art/wardrobe.md](../art/wardrobe.md) | Outfits with trousers and shoes, hats, glasses and wigs: catalogue, room defaults, build and refit, hair under hats | 2027-01-02 |
| [../art/cloth.md](../art/cloth.md) | Cloth for the whole wardrobe: ways compared, garment by garment, what is built (on by default, frame-time guard), cost | 2027-01-02 |
| [../art/body-rig-comparison.md](../art/body-rig-comparison.md) | Open bodies, rigs and clips (Quaternius, ActionForge, Mesh2Motion, Mixamo, Rigify, VRM) against ours: licences, bones, weights, what was fixed | 2026-12-28 |
| [../art/scene-poses.md](../art/scene-poses.md) | Options per room for how he stands or sits, the props needed and the pose system (default and circus built) | 2026-12-30 |
| [../art/head-v2-capture.md](../art/head-v2-capture.md) | Plan for a new head: what to record on purpose (rest scan, held expressions, reading, details), how to rebuild from it, targets, questions for Owyn | 2026-12-31 |
| [../art/head-v2-dryrun.md](../art/head-v2-dryrun.md) | The head v2 pipeline (COLMAP, OpenMVS, `tools/capture`) on a made-up face of known shape: error and time of each stage, what failed, how to run it | 2026-12-31 |
| [../art/mirror-capture.md](../art/mirror-capture.md) | Mirror mode: reference capture (Live Link Face), the comparison tool and its results | 2027-01-01 |
| [../art/face-capture-plan.md](../art/face-capture-plan.md) | What Owyn's first face capture is good for, its depth (our fit against MetaHuman Animator), and which recordings to make next | 2026-12-31 |
| [../art/hair-tech.md](../art/hair-tech.md) | First-round hair research (history) | 2026-12-24 |
| [../art/humanoit-evaluation.md](../art/humanoit-evaluation.md) | External character tool: reference only | 2026-12-23 |
