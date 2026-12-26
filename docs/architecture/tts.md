# Speech output and the fallback voice

Last reviewed: 2026-12-25

Owyn speaks with his ElevenLabs voice clone. A second, self-hosted voice (Kyutai's
[Pocket TTS](https://github.com/kyutai-labs/pocket-tts), on CPU) can take over when ElevenLabs fails or the day's spend
reaches the soft cap. It is a **stock voice, not Owyn's**: cloning him locally waits for a reference recording
(bead `owyn-jbm.4`).

Status: built and tested; **not turned on** in the cluster until the steps in [Turning it on](#turning-it-on).

```mermaid
flowchart LR
  S[session server<br/>FailoverTTS] -->|HTTPS 443| EL[ElevenLabs<br/>primary]
  S -->|HTTP :8000, in-cluster| P[pocket-tts pod<br/>stock voice, CPU]
```

## The adapters (`server/src/engines/`)

Everything is behind the `TTS` interface (`types.ts`); the client and the session protocol don't change.

| File | What it does |
| --- | --- |
| `elevenlabs-tts.ts` | the primary: audio with character timings, over HTTP or WebSocket |
| `http-stream-tts.ts` | `HttpStreamTTS`: `POST <url>/tts` (form `text`, `voice_url`), reads a streamed 24 kHz PCM16 mono WAV, trims the silence before (to 50 ms) and after (to 200 ms) |
| `estimated-visemes.ts` | lip-sync timing for a voice that reports none |
| `failover-tts.ts` | `FailoverTTS`: primary, fallback and circuit breaker |

## When the fallback speaks

The choice is made per turn (`forTurn`), and a turn that has moved to the fallback stays there.

| Reason (metric label) | When |
| --- | --- |
| `error` | the primary fails: HTTP error, refused or closed connection, quota |
| `timeout` | no audio from the primary within `TTS_FIRST_AUDIO_TIMEOUT_MS`, or a gap longer than `TTS_STALL_TIMEOUT_MS` |
| `breaker` | `TTS_BREAKER_FAILURES` failures in a row opened the breaker: turns skip the primary for `TTS_BREAKER_COOLDOWN_MS`, then one request at a time tries it again |
| `spend` | the day's spend is past the [soft cap](security.md#daily-spend-cap-serversrcguardspendts-pricests) |

- A sentence that already played partly is not repeated; the next one uses the fallback.
- If the fallback fails too, the reply stays on screen as text. A voice problem never fails a turn.
- Past the soft cap, visitors are told the service is `normal` (they hear replies), while
  `owyn_service_state` still reads 1. The hard cap closes the site as before: the LLM and STT still cost money.
- With `TTS_TRANSPORT=ws` the primary is one stream per reply: if it fails before any audio, the fallback speaks the
  whole reply; after audio, only the sentences cleared later.
- Per-mood voice settings apply to the primary only. Fillers and greetings are pre-baked clips in the clone's voice, so
  they sound different from a fallback reply.

Logs name the reason, never the text: `session <id> tts fallback: timeout`, `tts breaker open: ...`. Metrics:
`owyn_tts_fallback_total{reason}`, `owyn_tts_failures_total{engine,reason}`, `owyn_tts_breaker_open`, and characters
under `owyn_usage_units_total{kind="tts",model="pocket-tts"}` (priced at 0). Dashboard panel "Fallback voice"; alert
`OwynAiTtsFailing`.

## Settings

Server environment (`server/src/config.ts`); none of them is a client setting.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TTS_FALLBACK_PROVIDER` | empty | empty = no fallback (the soft cap means text only); `http` = an HTTP TTS service |
| `TTS_FALLBACK_URL` | empty | e.g. `http://pocket-tts:8000`; required with `http` |
| `TTS_FALLBACK_VOICE` | `george` | the stock voice asked for; the image holds `george`, `bill_boerst`, `michael`, `stuart_bell`, `marius` |
| `TTS_FALLBACK_MODEL` | `pocket-tts` | the id in metrics and the price table |
| `TTS_FALLBACK_TIMEOUT_MS` | 10000 | first audio and stall limit for the fallback (it generates one sentence at a time, so requests queue) |
| `TTS_FIRST_AUDIO_TIMEOUT_MS` | 4000 | the primary's first audio, when there is a fallback |
| `TTS_STALL_TIMEOUT_MS` | 5000 | the primary's longest gap between audio |
| `TTS_BREAKER_FAILURES` / `TTS_BREAKER_COOLDOWN_MS` | 3 / 60000 | circuit breaker |

`TTS_SAMPLE_RATE` must stay 24000 (Pocket TTS's rate) when a fallback is set.

`george` was picked as the stock voice closest to the clone by median pitch (126 Hz, the clone's fillers 169 Hz) and
long-term spectrum among ten male voices; `bill_boerst` scores about the same. Nobody has listened and chosen yet.

## Lip-sync with the fallback

The client needs a viseme track: without one, the mouth would follow loudness only until the server's end-of-sentence
silence, then stay shut. Pocket TTS reports no timings, so `EstimatedVisemes` places each word from its phoneme count
(0.057 s each, fitted on 20 `george` sentences, 9% mean error on their length), re-anchors at pauses heard after
punctuation, and fits the last words to where the sound ended. Visemes reach the client with or before their audio
(at most 80 ms late in a local run). It is rougher than ElevenLabs' character timings; the client's onset refinement
and loudness gate hide part of it.

## The Pocket TTS service

`deploy/pocket-tts/Dockerfile`: the upstream standalone server (Rust, no Python), built from the pinned v4.0.1 commit
with `Cargo.lock`, on a distroless non-root base pinned by digest, with the model and voices baked in at the revisions
that release pins (295 MB image). It runs with a read-only root filesystem and downloads nothing (`HF_HUB_OFFLINE=1`).
CI (`image-tts`) smoke-tests, scans, publishes and signs `ghcr.io/owynrichen/owyn.ai-pocket-tts`.

- **No Hugging Face token.** The stock voices use the ungated weights without voice cloning (CC-BY 4.0; attribution in
  the image's `/licenses`). Cloning (`owyn-jbm.4`) needs the gated weights Owyn has accepted the terms for: a token in a
  SOPS secret and an init step that fetches them, never weights or his voice baked into the public image.
- **CPU target.** The k3s VMs have a virtual CPU with SSE4.2 and no AVX2, so the image is built for `x86-64-v2`
  (upstream's binaries need AVX2 and would crash there). `--quantize` is much slower on this build: don't use it.
- **Manifests** (`deploy/k8s/components/pocket-tts`): Deployment (1 replica, uid 65532, 100m / 768 Mi requests,
  2 CPU / 1536 Mi limits), ClusterIP Service `pocket-tts:8000`, NetworkPolicies ([security](security.md#pocket-tts)).

## Measured (2026-12-25)

On the development Mac (Intel i7-9750H, 6 cores), busy with other work; the cluster nodes' virtual CPUs are not yet
measured.

| Build and limits | First audio from the service | Speed |
| --- | --- | --- |
| upstream AVX2 binary, 4 threads | ~100 ms | 3.5x real time |
| this image (`x86-64-v2`), 4 CPUs | 105-140 ms | 2.6x |
| this image, 2 CPUs (the manifest) | 130-260 ms | 2.1-2.5x |
| this image, 1 CPU | 170-260 ms | 1.5x |
| this image, 2 CPUs, `--quantize` | 0.3-1.4 s | 1.4x |

Through `HttpStreamTTS` (which drops the leading silence) the first audible audio took 280-370 ms. Memory: 460-730 MB.

**Node sizing:** 2 vCPUs and 1 GB free on one node. Generation is serial, so one pod keeps up with about two visitors
speaking at once at 2x real time; below 1x real time playback would stutter. If the nodes prove too slow, pass the
host CPU through to the VMs (`cpu: host`) and build with `TARGET_CPU=x86-64-v3`, or raise the limit to 3-4 CPUs.

## Turning it on

1. Wait for CI's `image-tts` job, then make the GHCR package `owyn.ai-pocket-tts` **public** (new packages are private).
2. In `deploy/k8s/overlays/prod/kustomization.yaml` add `- ../../components/pocket-tts` under `components`, and under
   `images` the name, tag and digest
   (`kustomize edit set image ghcr.io/owynrichen/owyn.ai-pocket-tts:<sha>@sha256:...`), after
   `scripts/verify-image.sh ghcr.io/owynrichen/owyn.ai-pocket-tts@sha256:...`.
3. Promote an owyn.ai image that has this code ([deploy](deploy.md#gitops-flow)), then commit and push the overlay.
4. Check: `kubectl -n owyn-ai get pods`, the startup log line `tts: eleven_flash_v2_5, fallback pocket-tts`, and the
   service's speed on the node: `kubectl -n owyn-ai logs deploy/pocket-tts` prints `...x faster than real-time` per
   request. To hear it on the site, set `SPEND_SOFT_CAP_FRACTION` to `0` for a test and put it back.

No new secret and no Argo CD project change are needed (Deployment, Service and NetworkPolicy are already allowed).

## Local use

```bash
podman build -t owyn-pocket-tts deploy/pocket-tts
podman run --rm -p 8000:8000 --read-only owyn-pocket-tts
TTS_FALLBACK_PROVIDER=http TTS_FALLBACK_URL=http://127.0.0.1:8000 npm run server:prod
```
