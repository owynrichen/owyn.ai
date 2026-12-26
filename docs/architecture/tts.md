# Speech output and the fallback voice

Last reviewed: 2026-12-26

Owyn speaks with his ElevenLabs voice clone. A second, self-hosted voice (Kyutai's
[Pocket TTS](https://github.com/kyutai-labs/pocket-tts), on CPU) can take over when ElevenLabs fails or the day's spend
reaches the soft cap. It is a **stock voice, not Owyn's**: local clones of him, Pocket TTS included, are waiting for his verdict
([Cloning Owyn](#cloning-owyn), bead `owyn-jbm.4`).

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

## Cloning Owyn

The reference audio comes from the two videos Owyn shared (`owyn.ai-assets/videos/`). Audio, transcripts, samples and
scores stay on the share (`owyn.ai-assets/voice/`, listening page `review/voice-clone/`), never in git. Everything runs
locally on the dev Mac except the ElevenLabs reference samples, which send only the test text.

```bash
tools/voice/setup.sh                        # venv in ~/.cache/owyn-voice (chatterbox-tts 0.1.7, torch 2.2.2)
py() { ~/.cache/owyn-voice/.venv/bin/python tools/voice/$1.py "${@:2}"; }
py extract                                  # WAV, mono, 44.1 kHz (ffmpeg 7.1 from imageio-ffmpeg 0.6.0)
py transcribe <share>/voice/*.wav           # faster-whisper large-v3-turbo, local
KMP_DUPLICATE_LIB_OK=TRUE py analyse        # VAD, SNR, clipping, speaker consistency, sound tags
py refs                                     # reference and held-out clips, room decay estimate
tools/voice/elevenlabs.sh                   # same sentences with the ElevenLabs clone
py render_cb chatterbox; py render_cb turbo
py score                                    # speaker similarity
py page <review bead id>                    # blind A/B/C page; then npm run review:index
```

### The source audio (2026-12-25)

Both are AAC 64 kb/s mono 44.1 kHz from a phone video, so the WAVs keep that loss. No music and no second voice found
(audio tagger and per-segment speaker embeddings); the tagger hears some dog or animal-like sounds in the expressions
clip. No clipped samples. Room decay (RT60, rough upper bound) 0.5-0.6 s: a small untreated room.

| Clip | Length | Speech (VAD) | Speech / noise floor | SNR |
| --- | --- | --- | --- | --- |
| lip-sync reading | 52.7 s | 34.6 s (66%) | -28 / -49 dBFS | 21 dB |
| facial expressions | 87.5 s | 32.0 s (37%) | -33 / -50 dBFS | 18 dB |

The reference is cut from the reading clip: `ref-23s.wav` (23 s) and `ref-10s.wav`, lightly denoised (ffmpeg
`highpass=f=60,afftdn=nr=8:nf=-49`), -23 LUFS; `ref-23s-raw.wav` is the same without denoise. Held out for scoring: the
tongue twisters of the reading (14 s) and the speech of the expressions clip (38 s).

### A/B, five sentences

Cosine similarity to the held-out real audio (two speaker-verification models, mean over both held-out clips), and CPU
speed on the dev Mac (i7-9750H, 6 threads, other work running).

| Voice | ECAPA | WavLM-SV | Generation time / audio length | First audio |
| --- | --- | --- | --- | --- |
| ElevenLabs clone (`eleven_flash_v2_5`) | 0.46 | 0.944 | cloud | ~0.3 s (0.5 s first request) |
| Chatterbox (0.5B, MIT) | 0.65 | 0.939 | ~10x | 27-47 s (whole sentence) |
| Chatterbox Turbo (350M, MIT) | 0.71 | 0.942 | ~4x | 12-20 s (whole sentence) |
| Real: the reference clip itself | 0.85 | 0.984 | | |
| Real: held-out reading vs expressions | 0.76 | 0.971 | | |
| Another speaker (macOS `Daniel`) | 0.01 | 0.667 | | |

- The scores favour the local clones: they copy the room and microphone of the reference, which the held-out audio
  shares. ElevenLabs' clone was made elsewhere. Owyn's ear decides.
- **Neither Chatterbox can be the CPU fallback**: far slower than real time, no streaming. They are candidates for a GPU
  box ([local engines](local-engines.md)). Chatterbox outputs carry Resemble's inaudible watermark.
- All fifteen samples transcribe back to the intended words. "Owyn" is spelled "Owen" in the test text for every voice.

In the first blind round (2026-12-26) Owyn preferred **A, original Chatterbox**, over ElevenLabs (B) and Turbo (C).

### Pocket TTS clone (2026-12-26)

Its cloning weights ([kyutai/pocket-tts](https://huggingface.co/kyutai/pocket-tts)) are gated: accept the terms, create
a read token and keep it in `tools/voice/secret.enc.yaml` (`stringData.HF_TOKEN`, local cloning only, in no deploy
manifest). The token stays in the fetch process's environment:

```bash
c=$(podman create owyn-pocket-tts) && podman cp $c:/models ~/.cache/owyn-voice/pocket-models && podman rm $c
HF_TOKEN="$(sops -d --extract '["stringData"]["HF_TOKEN"]' tools/voice/secret.enc.yaml)" py pocket_fetch
py pocket export ref-23s                                   # voice file: <share>/voice/pocket/ref-23s.safetensors
py pocket run localhost/owyn-pocket-tts ref-23s 2 pocket-ref-23s   # serve, time, keep the samples
py score; py page <review bead id>                         # added to the page as D
```

The voice file from the 23 s clip (14 MB) scored better than the one from the 10 s clip (6 MB): ECAPA 0.66 against
0.59, WavLM-SV 0.950 against 0.939 (the table's measures; Chatterbox 0.65 / 0.939, ElevenLabs 0.46 / 0.944). All samples
transcribe back to the intended words.

Speed on the dev Mac, in a podman VM with a 1-minute load of 4.5-9 from other work; the stock `george` in the same
runs as a control. First audio is the median over the five sentences.

| Build, CPUs | Owyn's clone: speed, first audio / first audible | `george` |
| --- | --- | --- |
| this image (`x86-64-v2`, as on k3s), 2 | 2.5x, 0.17 / 0.28 s | 2.6x, 0.12 / 0.26 s |
| this image, 4 | 2.6x, 0.11 / 0.19 s | 2.6x, 0.10 / 0.20 s |
| `x86-64-v3` (AVX2), 2 | 2.5x, 0.14 / 0.23 s | 2.6x, 0.12 / 0.26 s |
| `x86-64-v3`, 4 | 2.6x, 0.10 / 0.19 s | 2.2x, 0.12 / 0.21 s |

The clone costs about the same as a stock voice, and AVX2 made no clear difference here. The k3s nodes are still
unmeasured. Owyn's verdict on D is open (`owyn-jbm.12`).

### Packaging the clone for the cluster (plan, not done)

The voice file and the reference audio are derived from his voice: never in git, a public image or CI. The gated
weights don't go in the public image either.

| Option | For | Against |
| --- | --- | --- |
| **A small PVC (1 GiB), filled once by hand** (recommended) | no token in the cluster, no NAS dependency at run time, the exact layout tested locally | a manual copy step; redo it if the volume or the pinned weights change |
| NFS volume from the NAS share | no copy step | the fallback depends on the NAS; the pod gets a path into the share |
| Secret / ConfigMap | declarative | the 14 MB voice file is over the 1 MiB limit (a 10 s WAV would fit, but clones worse) and it would still need the gated weights |
| Private image or OCI artifact | versioned | a private registry and pull secret for one file |

With the PVC: it holds `~/.cache/owyn-voice/pocket-models` plus the voice file, copied with `kubectl cp` through a
short-lived pod, mounted read-only at `/models`; the container starts with `--default-voice /models/owyn.safetensors`.
The service rejects a file path in `voice_url`, so `HttpStreamTTS` must leave that field out when
`TTS_FALLBACK_VOICE` is empty (small code change, with a test). Also needed: check the Argo CD project allows a
PersistentVolumeClaim, and update [security](security.md#pocket-tts) (the pod then holds his voice; it keeps having no
Ingress).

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
