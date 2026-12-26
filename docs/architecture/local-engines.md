# Local engines: STT, LLM and TTS on owned hardware

Last reviewed: 2026-12-26

Options for running the voice pipeline on hardware Owyn owns: for the art installation (offline, no per-minute cost,
no provider in the loop) and as a fallback for the public site (provider outage, the daily spend cap). Bead
`owyn-jbm.3`; follow-ups are beads under `owyn-jbm` (end of this page). Latency terms as in [latency](latency.md).

Status: research plus CPU measurements on the Mac (Pocket TTS and its clone of Owyn, Chatterbox clones), except the TTS fallback, which is built: `HttpStreamTTS`, a
Pocket TTS service and the failover are described in [tts.md](tts.md) (stock voice; not yet turned on). Nothing was
installed on the art PC (it is shared with wiz-war; see the measurement plan).

## How local engines plug in

Everything stays behind the existing interfaces (`server/src/engines/types.ts`), selected by env, so the client and
the session protocol do not change:

```mermaid
flowchart LR
  C[browser] -- session protocol --> S[session server]
  S -- "STT (STT_PROVIDER)" --> STT[local STT service<br/>OpenAI-style /v1/audio/transcriptions]
  S -- "LLM (LLM_BASE_URL)" --> LLM[llama.cpp / vLLM / Ollama<br/>OpenAI /v1/chat/completions]
  S -- "moderation (MODERATION_*)" --> G[Llama Guard on the same LLM server]
  S -- "TTS (TTS_PROVIDER)" --> TTS[local TTS service<br/>streamed PCM + word times]
```

| Stage | Today | Local adapter | Work |
| --- | --- | --- | --- |
| LLM | `OpenAICompatLLM` (Workers AI) | the same class: set `LLM_BASE_URL` to llama.cpp `llama-server`, vLLM or Ollama (all serve `/v1/chat/completions` with SSE and `stream_options.include_usage`) | config only (`owyn-jbm.2`) |
| STT | `WorkersAISTT`, `WorkersAIDeepgramSTT` | new `OpenAICompatSTT`: multipart `POST /v1/audio/transcriptions` (served by speaches/faster-whisper-server, whisper.cpp `server`, NVIDIA Parakeet via NeMo or sherpa-onnx wrappers). `STT_PROVIDER=openai-compat`, `STT_BASE_URL` | small adapter |
| Moderation | `WorkersAIModerator` (Llama Guard 3 8B) | Llama Guard 3 8B (or 1B) GGUF on the same llama.cpp server; a `ChatModerator` that calls `/v1/chat/completions` and reuses `parseVerdict` | small adapter; keeps the fail-closed rule in [security](security.md) |
| TTS | `ElevenLabsTTS` | `HttpStreamTTS` (built, [tts.md](tts.md)): POST text, stream PCM16 back; visemes estimated from the text. A model with word times would feed `alignmentToVisemes` instead | built for Pocket TTS |
| Speech to speech | none | `SpeechToSpeechEngine` (`owyn-jbm.1`, latency.md section 2) | larger; moderation is the hard part |

Pricing (`server/src/guard/prices.ts`): local models cost nothing per call, so add `PRICE_OVERRIDES` entries with
`perUnit: 0` for their model ids (the unknown-model fallback is deliberately pessimistic).

### NetworkPolicy egress

The pod's egress (`deploy/k8s/components/home/networkpolicy.yaml`) allows only HTTPS to public addresses; private,
CGNAT (Tailscale `100.64.0.0/10`) and link-local ranges are blocked on purpose. Each local engine host needs its own
rule, by address and port (NetworkPolicy cannot match host names), e.g. for an inference box at `<box IP>`
serving the LLM on 8080, STT on 8001 and TTS on 8002:

```yaml
    # local inference box (docs/architecture/local-engines.md); plain HTTP on the LAN
    - to:
        - ipBlock:
            cidr: <box IP>/32
      ports:
        - { port: 8080, protocol: TCP }
        - { port: 8001, protocol: TCP }
        - { port: 8002, protocol: TCP }
```

Prefer a dedicated LAN address over the art PC's Tailscale address (allowing `100.x` would open the whole tailnet to
the pod unless it is a /32). These services have no authentication of their own: bind them to the LAN interface, put
a bearer token in front if the server supports one (`llama-server --api-key`, vLLM `--api-key`; the adapters already
send `LLM_API_KEY`), and keep them off the Cloudflare tunnel. For the offline installation the server runs on the
same box or LAN, without the cluster, so none of this applies there. The kiosk shell on that box then points at
`http://localhost:3000/` ([kiosk.md](kiosk.md#local-mode)).

## Keeping Owyn's voice

The ElevenLabs clone cannot be exported, so a local voice is a new clone from a clean recording of Owyn (stored on
the NAS share, never in git, like his photos). It needs an A/B listening test against the ElevenLabs voice before it
speaks to anyone. The first one is made: Chatterbox and Chatterbox Turbo clones against ElevenLabs, with numbers
in [tts.md](tts.md#cloning-owyn). On the Mac's CPU they run 10x and 4x slower than real time, so they need a GPU;
the Pocket TTS clone runs on CPU at about 2.5x real time.

| Model | Licence (weights) | Cloning | Speed | Fit |
| --- | --- | --- | --- | --- |
| **Kyutai Pocket TTS** (100M; English variants down to 2M) | code MIT, weights CC-BY 4.0; the cloning weights are gated behind accepting Kyutai's terms (consent required for cloning) | zero-shot from a ~10-20 s clip, exportable voice state | CPU only, ~200 ms to first audio (Kyutai), streaming. Measured on the dev Mac (2019 Intel i7-9750H, standalone binary, stock voice): 1.9-2.5x real time, 26-34 ms per 80 ms frame | **Best fallback**: no GPU, so it can run on the k3s nodes or beside the art PC's GPU jobs. Word-timestamp fork exists for visemes |
| **Chatterbox** (Resemble, 0.5B) / **Chatterbox Turbo** (350M) | MIT (outputs carry Resemble's inaudible watermark) | zero-shot from 5-15 s | original: ~1x real time on the 2070 (wiz-war), a few seconds a line: too slow for conversation; Turbo is built for low latency (streaming, ~0.2-0.3 s first audio on a 24 GB card, vendor claim) | **Best quality local voice**; already installed in ComfyUI on the art PC for wiz-war (`../wiz-war/docs/architecture/audio-voice.md`). Needs a GPU |
| Kyutai TTS 1.6B (Unmute) | CC-BY 4.0 | only from voice embeddings Kyutai publishes; their embedding model is not released, so Owyn's voice is not possible today | streaming, ~0.2 s on an L4 | Not for Owyn's voice |
| F5-TTS | code MIT, weights **CC-BY-NC 4.0** | zero-shot | ~0.15 RTF on a 3090, not streaming-native | Non-commercial only: acceptable for an art piece, risky for the site. Second choice |
| XTTS v2 (Coqui; community fork `coqui-tts`) | **Coqui Public Model License** (non-commercial), the company is gone | zero-shot from 6 s | ~0.2-0.3 s first chunk on a 24 GB card | Licence dead end; skip |
| Moshi (Kyutai full duplex) | CC-BY 4.0 | none (fixed voices) | ~200 ms on an L4 | Not Owyn's voice; would need a voice-conversion stage |

STT and LLM candidates:

| Stage | Model | Licence | Notes |
| --- | --- | --- | --- |
| STT | NVIDIA Parakeet TDT 0.6B v3 | CC-BY 4.0 | very fast on any CUDA GPU (well under 100 ms for a 5 s clip), ~2 GB VRAM; English plus 24 European languages |
| STT | faster-whisper large-v3-turbo (int8) | MIT | ~0.3-0.7 s for a 5 s clip on a 2070-class GPU; the most mature servers (speaches) |
| STT | Kyutai STT 1B (en/fr), streaming | CC-BY 4.0 | transcribes while the visitor talks, with semantic end-of-turn: the local version of Flux |
| LLM | Gemma 4 26B A4B (prod model), Q4 GGUF ~16 GB | Gemma terms | same persona and guardrail behaviour as prod (58/60 eval); needs a 24 GB card for headroom |
| LLM | 7-9B instruct models, Q4 ~5 GB | various | fit 8 GB, but every small model tried failed the guardrail eval (DECISIONS, `owyn-5uy.13`) |
| Guard | Llama Guard 3 8B Q4 (~5 GB) or 1B | Llama 3.1 community licence | same categories as prod; 1B is weaker |

## What the art PC can do (RTX 2070, 8 GB)

Not measured on the art PC yet: it runs wiz-war's ComfyUI jobs and the hair work in Blender, one GPU job at a time.
Estimates, from the models' published numbers and wiz-war's Chatterbox experience:

| Stack on the 2070 | VRAM | p50 server first audio (est.) | Verdict |
| --- | --- | --- | --- |
| Parakeet STT + 8B LLM Q4 + Llama Guard 1B + Pocket TTS (CPU) | ~2 + 5 + 1 GB: just fits, nothing else on the GPU | ~0.9-1.2 s (STT 0.1, LLM first clause 0.4-0.6 with the system prompt cached, guard 0.1, TTS 0.2) | Fast enough, but the 8B model fails the guardrails: **not for the public**, fine for a supervised demo |
| Same with Chatterbox instead of Pocket TTS | over 8 GB | ~2-4 s (non-streaming Chatterbox) | No |
| Gemma 4 26B A4B partly offloaded to CPU RAM | 8 GB + ~10 GB RAM | LLM first clause 1.5-3 s | Too slow |

So the 2070 can host a **demo** stack or a single component (Pocket TTS needs no GPU at all; Parakeet STT is
small), but not the full public-quality pipeline, and never while wiz-war is generating. It is not a service host:
it sleeps, reboots for updates and runs other jobs.

### Measurement plan (art PC, when Owyn says go)

Only when `npm run art:check-pc` shows the ComfyUI queue idle and no Blender job is running; nothing goes into
ComfyUI's Python environment (wiz-war learned that the hard way).

1. **Pocket TTS on the art PC's CPU** (standalone Windows binary, no Python, ~8 MB plus ~200 MB of weights): first
   audio and real-time factor with a stock voice, then with a 20 s clip of Owyn after accepting the cloning terms on
   Hugging Face. Zero GPU use, so it can run any time.
2. **Chatterbox through the ComfyUI node that is already installed**: one sentence per job through the ComfyUI API
   with Owyn's reference clip, wall time per job (the same path wiz-war uses; no install).
3. With Owyn's OK (downloads of several GB): llama.cpp's Windows CUDA build with an 8B Q4 GGUF and Llama Guard 3 1B,
   `llama-server` on the LAN, then `scripts/latency-probe.ts`-style timings and `scripts/eval-guardrails.ts` against
   a local session server with `LLM_BASE_URL` pointed at it.
4. Parakeet or faster-whisper in a separate venv, timed on the same `say` clips as latency.md.

## Recommended hardware tiers

Prices are approximate (Dec 2026); check before buying. Latency is p50 server first audio for the full local
cascade with Owyn's cloned voice, then add the client's ~0.6 s (endpoint wait and player lead).

| Tier | Example | Approx. cost | What runs | Server first audio (est.) | Notes |
| --- | --- | --- | --- | --- | --- |
| 0. Fallback only | existing k3s nodes (CPU) | $0 | Pocket TTS with Owyn's voice (plus cloud STT/LLM) | TTS ~0.2-0.3 s | Keeps a voice when ElevenLabs is down or over budget; the rest stays on Workers AI |
| 1. Art PC as is | RTX 2070 8 GB | $0 | demo stack above | ~1 s | small LLM fails the guardrails; shared GPU |
| 2. **Used 24 GB GPU** (recommended) | used RTX 3090 in the art PC (or a small Linux box) | ~$700-900 for the card (~$1,300-1,600 for a box) | Parakeet + Gemma 4 26B A4B Q4 + Llama Guard 3 8B + Chatterbox Turbo, all resident (~22 GB) | **~0.6-0.9 s** (STT <0.1, LLM 0.25-0.4, guard 0.1, TTS 0.2-0.3) | Prod-equivalent LLM and guard, so the eval carries over. A dedicated box keeps wiz-war's GPU free |
| 2b. Newer 32 GB card | RTX 5090 | ~$2,500-3,000 | the same, with room for Kyutai streaming STT or a bigger model | ~0.5-0.8 s | Faster, not necessary |
| 3. Apple Silicon | Mac mini / Studio, 64 GB unified memory | ~$2,000-3,000 | MLX or llama.cpp Metal for the LLM and guard, Pocket TTS (MLX), Parakeet/Whisper via MLX | ~1.0-1.5 s (LLM prefill and Chatterbox are slower on Metal) | Silent, low power, good for a gallery; Chatterbox on MPS is the weak point |
| 4. Jetson | AGX Orin 64 GB (~$2,000); AGX Thor (~$3,500) | | Orin: 8B-class LLM comfortably, 26B MoE slowly | Orin ~1.5-2.5 s; Thor ~0.8-1.2 s | Embedded and fanless options for an installation, but ARM CUDA wheels make the Python TTS stack harder |

## Recommendation

1. **Now, cheap: a local voice fallback.** Record a clean 20-60 s clip of Owyn (on the share), A/B Pocket TTS and
   Chatterbox clones against ElevenLabs, and if one is close enough add `HttpStreamTTS` plus a small TTS service on
   the k3s nodes (Pocket TTS, CPU). Use it when ElevenLabs fails or the spend cap reaches `text_only`, so the site
   keeps a voice. Disclose nothing new: it is still Owyn's AI likeness.
2. **For the installation: a tier-2 box** (used RTX 3090, 24 GB) running llama.cpp (Gemma 4 26B A4B + Llama Guard 3 8B),
   Parakeet STT and Chatterbox Turbo, behind the adapters above. Expected ~0.6-0.9 s server first audio, faster than
   the cloud path, with the same guardrail model.
3. Keep the art PC for art. Use it only for the measurement plan and for voice A/B listening tests.
4. Later, the local speech-to-speech route (`owyn-jbm.1`): Kyutai streaming STT plus the cascade above is the
   practical "Unmute"-style stack; Moshi itself cannot speak in Owyn's voice.

Follow-up beads under `owyn-jbm`: the voice reference recording and A/B test, `OpenAICompatSTT` and `HttpStreamTTS`
adapters and the chat-based moderator, the art PC measurement plan, the TTS fallback on the cluster, and the tier-2
hardware decision (Owyn).

## Sources (fetched 2026-12-22)

- Pocket TTS: https://github.com/kyutai-labs/pocket-tts (MIT code; https://huggingface.co/kyutai/pocket-tts CC-BY 4.0, gated cloning weights)
- Chatterbox / Turbo: https://huggingface.co/ResembleAI/chatterbox, https://huggingface.co/ResembleAI/chatterbox-turbo (MIT)
- F5-TTS weights: https://huggingface.co/SWivid/F5-TTS (CC-BY-NC 4.0)
- XTTS v2: https://huggingface.co/coqui/XTTS-v2 (Coqui Public Model License)
- Kyutai STT / TTS / Moshi: https://huggingface.co/kyutai/stt-1b-en_fr, https://huggingface.co/kyutai/tts-1.6b-en_fr, https://huggingface.co/kyutai/moshiko-pytorch-bf16 (CC-BY 4.0)
- Parakeet TDT 0.6B v3: https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3 (CC-BY 4.0)
- wiz-war's Chatterbox setup on the art PC: `../wiz-war/docs/architecture/audio-voice.md`
