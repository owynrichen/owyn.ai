# Speech output and the fallback voice

Last reviewed: 2026-12-29

Owyn speaks with his ElevenLabs voice clone. A second, self-hosted voice (Kyutai's
[Pocket TTS](https://github.com/kyutai-labs/pocket-tts), on CPU) takes over when ElevenLabs fails or the day's spend
reaches the soft cap. It is also his voice: a Pocket TTS clone he approved on 2026-12-26
([Cloning Owyn](#cloning-owyn)).

Status: the service is in the prod overlay with his voice on a [cluster volume](#the-cluster-volume); the app uses it
once it runs an image that omits the voice name (see [Turning it on](#turning-it-on)).

```mermaid
flowchart LR
  S[session server<br/>FailoverTTS] -->|HTTPS 443| EL[ElevenLabs<br/>primary]
  S -->|HTTP :8000, in-cluster| P[pocket-tts pod<br/>Owyn's clone, CPU]
  V[(volume: weights<br/>and his voice file)] -->|read-only| P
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
| `TTS_FALLBACK_VOICE` | `george` | the stock voice asked for (the image holds `george`, `bill_boerst`, `michael`, `stuart_bell`, `marius`); empty = name none, so the service uses its `--default-voice`: Owyn's clone in the cluster |
| `TTS_FALLBACK_MODEL` | `pocket-tts` | the id in metrics and the price table |
| `TTS_FALLBACK_TIMEOUT_MS` | 10000 | first audio and stall limit for the fallback (it generates one sentence at a time, so requests queue) |
| `TTS_FIRST_AUDIO_TIMEOUT_MS` | 4000 | the primary's first audio, when there is a fallback |
| `TTS_STALL_TIMEOUT_MS` | 5000 | the primary's longest gap between audio |
| `TTS_BREAKER_FAILURES` / `TTS_BREAKER_COOLDOWN_MS` | 3 / 60000 | circuit breaker |

`TTS_SAMPLE_RATE` must stay 24000 (Pocket TTS's rate) when a fallback is set.

## Lip-sync with the fallback

The client needs a viseme track: without one, the mouth would follow loudness only until the server's end-of-sentence
silence, then stay shut. Pocket TTS reports no timings, so `EstimatedVisemes` places each word from its phoneme count
(0.057 s each, fitted on 20 `george` sentences, 9% mean error on their length), re-anchors at pauses heard after
punctuation, and fits the last words to where the sound ended. Visemes reach the client with or before their audio
(at most 80 ms late in a local run). It is rougher than ElevenLabs' character timings; the client's onset refinement
and loudness gate hide part of it.

## Drunk mode

Off unless asked for ([client](client.md#drunk-mode)). What each engine can do:

- **ElevenLabs** takes voice settings per request (stability, style, speed 0.7-1.2) but has no slur. `drunkVoice`
  (`server/src/mood.ts`) lowers stability by 0.3 (not below 0.15), raises style by 0.35 and slows to 0.8, over the
  mood's settings.
- **Pocket TTS** takes only text and a voice per request (temperature is fixed at startup), so only the text changes.
- **Both** get the text bent by `server/src/engines/slur.ts`: up to two lowercase words in five get a drawn-out vowel, a
  softened s or a dropped g, and about one piece in four a "hic". Names, sentence starts, numbers and words the reply
  already drew out are left alone. Visemes follow the audio.

The wording comes from the [scene notes](session-protocol.md#outfit-and-scene), in two parts. `## drunk` goes at the end
of the system prompt, after the tone lines. `## drunk reminder` is sent as a system message right before the visitor's
words: the reply model ignored the system prompt alone and kept writing sober. The model now spells some words slurred
itself, so captions, checks and history carry those; the mechanical slur stays voice only. Neither part encourages
drinking, and he stays off flying and driving; guardrails and the reply filter are unchanged. A visitor who sounds
frustrated, sad, distressed or hostile gets a sober voice, also when that only shows while he is answering, and one in
distress gets neither part of the wording for the rest of the session. The recorded fillers were made sober, so none
play.

## The Pocket TTS service

`deploy/pocket-tts/Dockerfile`: the upstream standalone server (Rust, no Python), built from the pinned v4.0.1 commit
with `Cargo.lock`, on a distroless non-root base pinned by digest, with the model and voices baked in at the revisions
that release pins (295 MB image). It runs with a read-only root filesystem and downloads nothing (`HF_HUB_OFFLINE=1`).
CI (`image-tts`) smoke-tests, scans, publishes and signs `ghcr.io/owynrichen/owyn.ai-pocket-tts`.

- **The image holds only public material:** the ungated weights without voice cloning (CC-BY 4.0; attribution in the
  image's `/licenses`) and stock voices. Nothing of Owyn's and no gated weights; no token in the cluster.
- **CPU target.** The k3s VMs have a virtual CPU with SSE4.2 and no AVX2, so the image is built for `x86-64-v2`
  (upstream's binaries need AVX2 and would crash there). `--quantize` is much slower on this build: don't use it.
- **Manifests** (`deploy/k8s/components/pocket-tts`): Deployment (1 replica, uid 65532, 100m / 896 Mi requests,
  2 CPU / 1536 Mi limits), ClusterIP Service `pocket-tts:8000`, NetworkPolicies ([security](security.md#pocket-tts)), and the
  [volume](#the-cluster-volume), mounted read-only over `/models`; it starts with
  `--default-voice /models/owyn.safetensors` and uses the `Recreate` strategy (the volume is ReadWriteOnce).

## Measured (2026-12-25)

On the development Mac (Intel i7-9750H, 6 cores), busy with other work, with a stock voice. The cluster
is [measured below](#measured-on-the-cluster-2026-12-26).

| Build and limits | First audio from the service | Speed |
| --- | --- | --- |
| upstream AVX2 binary, 4 threads | ~100 ms | 3.5x real time |
| this image (`x86-64-v2`), 4 CPUs | 105-140 ms | 2.6x |
| this image, 2 CPUs (the manifest) | 130-260 ms | 2.1-2.5x |
| this image, 1 CPU | 170-260 ms | 1.5x |
| this image, 2 CPUs, `--quantize` | 0.3-1.4 s | 1.4x |

Through `HttpStreamTTS` (which drops the leading silence) the first audible audio took 280-370 ms. Memory: 460-730 MB with a stock voice.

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

The clone costs about the same as a stock voice, and AVX2 made no clear difference here. Owyn approved D as the backup voice
(`owyn-jbm.12`); [the nodes' speed](#measured-on-the-cluster-2026-12-26) is below.

### The cluster volume

PVC `pocket-tts-voice` (1 GiB, Longhorn, ReadWriteOnce, never pruned by Argo CD) holds the model cache with the gated
cloning weights, and `owyn.safetensors`, the voice file exported from the 23 s clip. The voice file is derived from his
voice: it is never in git, an image or CI. A volume was chosen over a Secret (14 MB is over the 1 MiB limit), an NFS
mount of the share (the fallback would depend on the NAS) and a private image.

It is filled once, by hand, from the dev machine:

```bash
tools/voice/fill-volume.sh    # needs the local model cache (above), the share and kubectl
```

The script creates the PVC, runs a short-lived pod that mounts it, streams the files in, compares checksums and removes
the pod. Run it again after new weights (a new pinned Pocket TTS release) or a new voice file, then
`kubectl -n owyn-ai rollout restart deploy/pocket-tts`. If the volume is lost, refill it; until then the fallback fails
and replies stay text.

## Turning it on

Done on 2026-12-26: image verified (`scripts/verify-image.sh`), component and image pin in
`deploy/k8s/overlays/prod`, volume filled. A change to the `owyn-ai-env` ConfigMap doesn't restart the app, so it picks
the fallback up at its next rollout:

1. Promote an owyn.ai image that omits the voice name when `TTS_FALLBACK_VOICE` is empty
   ([deploy](deploy.md#gitops-flow)). An older image sends an empty name, which the service refuses, and replies that
   needed the fallback stay text.
2. Check the startup log line `tts: eleven_flash_v2_5, fallback pocket-tts`, and the service's speed:
   `kubectl -n owyn-ai logs deploy/pocket-tts` prints `...x faster than real-time` per request.

For a new image of the service itself: verify it, then edit its tag and digest in the overlay (the promote workflow
doesn't).

### Measured on the cluster (2026-12-26)

On `ubuntu-k3s-agent1`, 2 CPUs, his cloned voice: 1.6x real time (1.61-1.66 per request), first audio 0.39 s and first
audible sound 0.59 s (median, through a port-forward from the dev Mac), 870 MiB after use. Above the 1.3x floor, so the
`x86-64-v2` build and the VMs' virtual CPU are enough for one visitor speaking at a time.

A forced failover was checked end to end without touching the public app: a local session server with prod settings,
`TTS_FIRST_AUDIO_TIMEOUT_MS=1`, `TTS_FALLBACK_VOICE=` and the cluster's service through
`kubectl -n owyn-ai port-forward svc/pocket-tts 8765:8000`. The turn logged `tts fallback: timeout` and spoke 10.5 s
in the clone with 137 visemes, first audio 1.7 s after the typed question.

## Local use

```bash
podman build -t owyn-pocket-tts deploy/pocket-tts
podman run --rm -p 8000:8000 --read-only owyn-pocket-tts
TTS_FALLBACK_PROVIDER=http TTS_FALLBACK_URL=http://127.0.0.1:8000 npm run server:prod
```
