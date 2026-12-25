# Voice latency: budget and plan

Last reviewed: 2026-12-25

What a visitor waits between finishing a sentence and hearing Owyn answer (time to first audio, TTFA), where that
time goes today, the options for cutting it, and the plan. Bead `owyn-5uy.7`; the follow-up work is filed as beads
under `owyn-5uy` (see the end of this page).

Status: phases 0-2 are built and live (streaming Flux STT, speculative LLM start, LLM fallback; WebSocket TTS stays
off). Sections 1-3 are the original 2026-12-22 analysis, kept as history: "today" there means before those changes.
Current prod values are in [Tuning knobs](#tuning-knobs).

## 1. Measured budget (2026-12-22)

Sources:

- **Live site**, Owyn on his phone (`kubectl -n owyn-ai logs deploy/owyn-ai`, the per-turn line from
  `server/src/main.ts`; times are from `audio.end` arriving at the server). Three voice turns: STT 1509 / 1564 /
  1778 ms, first text 2356 / 2886 / 2800 ms, first audio 2552 / 3119 / 3007 ms.
- **Per-stage probe**, `scripts/latency-probe.ts`, run from the Mac on the same home network as the cluster, prod
  models and voice, 4.5 s synthetic utterance (`say`), 3-6 calls per stage (about 40 paid calls in total, well under
  a cent). Secrets came from `sops -d` into the process environment only.
- **Network**, TCP+TLS handshake timed with Node from inside the pod.
- **Client**, constants in `src/vad.ts` (`hangoverMs` 700) and `src/player.ts` (`LEAD` 0.12 s).

| Stage (in order on the critical path) | Today p50 | p90 / range | Source |
| --- | --- | --- | --- |
| Endpointing: VAD silence hangover | 700 ms | fixed | `DEFAULT_VAD.hangoverMs` |
| Upload tail + `audio.end` (frames already streamed during speech) | ~30 ms | | RTT phone → Cloudflare → pod |
| STT: Whisper large-v3-turbo, Workers AI REST, 4.5 s clip | 2570 ms (probe), 1560 ms (live, shorter clips) | p90 7030 ms, min 1080 | probe, live logs |
| LLM (Gemma 4 26B A4B, Workers AI): first token | 390 ms | p90 430 | probe |
| LLM: first complete sentence (what TTS waits for) | 1070 ms | p90 1840, min 470 | probe |
| Llama Guard 3 8B check of that sentence (serial: starts when the sentence is complete) | 170 ms | p90 500-750 | probe |
| (Llama Guard on the input: parallel with the LLM, off the critical path) | 170 ms | p90 500 | probe |
| ElevenLabs flash v2.5 first audio bytes (HTTP stream) | 165 ms | p90 215 | probe; live "first audio - first text" 200-230 ms |
| Downlink + player lead | ~30 + 120 ms | | `LEAD` |
| **Perceived TTFA** | **~3.6-3.9 s** | **5+ s** | sum; matches Owyn's 3-4 s |

The server part (STT + LLM first sentence + guard + TTS) is 2.5-3.1 s live; the client adds ~0.85 s.

Network is not the problem. From the pod (Portland k3s), a fresh TCP+TLS handshake takes 17-21 ms to
`api.cloudflare.com` (anycast, colo SEA) and 26-33 ms to `api.elevenlabs.io` (34.8.184.191, Google Cloud, North
America); DNS is 2 ms cached, ~20 ms cold. A cold connection per request costs at most ~30 ms.

Candidates measured the same way (not in prod):

| Candidate | p50 | Notes |
| --- | --- | --- |
| Deepgram Nova-3 on Workers AI, REST, same clip | ~510 ms (n=4, 480-675) | 5x faster than Whisper; misheard "Owyn" as "alan" (fix with `keyterm`) |
| Whisper (base, `@cf/openai/whisper`) | ~1230 ms (n=4) | smaller is not much faster: queueing dominates |
| Llama 3.1 8B instruct fast: first sentence | 210 ms (n=3) | 5x faster than Gemma; persona quality unproven |
| ElevenLabs flash `optimize_streaming_latency=3` | 172 ms (n=3) | no gain over default; deprecated knob |
| ElevenLabs turbo v2.5 | 165 ms (n=3) | same first-byte as flash from here |

Takeaways, biggest first: **STT is ~45% of the wait** (and has an ugly tail), **the LLM's first sentence ~25%**,
**the VAD hangover ~20%**. Moderation and TTS are ~0.17 s each. Samples are small: rerun the probe and watch the
new stage metrics (below) before and after each change.

```mermaid
gantt
  title Today: end of speech to first audio (p50, ms)
  dateFormat x
  axisFormat %L
  section Client
  VAD hangover 700        :a, 0, 700
  section Server
  STT Whisper 1600        :b, 730, 2330
  LLM first sentence 1000 :c, 2330, 3330
  Guard sentence 170      :d, 3330, 3500
  TTS first bytes 170     :e, 3500, 3670
  section Client
  Downlink + lead 150     :f, 3670, 3820
```

## 2. Options

Savings are p50 against today. Protocol fit: the client only knows `shared/protocol.ts`; everything here except
server-side endpointing stays behind the server's engine interfaces.

### STT

| Option | Saves | Cost | Complexity / risk |
| --- | --- | --- | --- |
| **Nova-3 on Workers AI, REST** (`@cf/deepgram/nova-3`, raw audio body) | ~1.0-2.0 s, and the tail | $0.0052/min vs Whisper $0.0005/min ([pricing][cf-pricing]): ~$0.0004 per 5 s turn | Small: a body-format variant of the existing adapter, `STT_MODEL` switch. Add `keyterm=Owyn` |
| **Streaming STT while the visitor talks**: Flux (`@cf/deepgram/flux`, WebSocket, built-in end-of-turn with `eot_threshold`, `eager_eot_threshold`, `keyterm`) or Nova-3 WebSocket ([flux][cf-flux], [nova-3][cf-nova3]) | transcript ready ~100-200 ms after speech stops: another ~0.3 s over REST Nova-3, and enables the endpointing items below | Flux $0.0077/min, Nova-3 WS $0.0092/min | Medium: the client already streams 20 ms frames during speech, so the server just forwards them; no client change. Needs a WS client to Workers AI, reconnects, metering by streamed seconds |
| ElevenLabs Scribe v2 Realtime (~150 ms partials, $0.22-0.39/h) ([pricing][el-pricing], [blog][el-latency]) | as Flux | similar | Second STT vendor and key; Flux on the account we already use is simpler |
| AssemblyAI Universal streaming, Deepgram direct | as Flux | similar | Another vendor and secret; no advantage over Flux via Workers AI |
| Smaller Whisper on Workers AI | ~0.3 s | cheaper | Measured: queueing, not model size, dominates. Not worth it |
| Local whisper.cpp / faster-whisper on the art PC | ~0.3 s warm on GPU, no queue | free | The GPU is shared with wiz-war and Blender (one job at a time), and the art PC is not a service. Right for the offline installation, wrong for the public site |

### Endpointing

| Option | Saves | Risk |
| --- | --- | --- |
| Shorter energy-VAD hangover (700 → 450-500 ms) | 200-250 ms | Cuts off slow talkers mid-pause; needs device testing (`owyn-5uy.4`) |
| Semantic end of turn from Flux (`eot_threshold`, with `eot_timeout_ms` as the fallback) | typically 300-500 ms vs a 700 ms timer ([Deepgram Flux][dg-flux]) | Needs server-decided end of turn: an additive server → client message (e.g. `input.endpoint`) so the client stops sending and shows "thinking". Push-to-talk keeps `audio.end` |
| Smart Turn v3 (8 MB ONNX audio model, ~12-65 ms CPU) on the server or client ([Smart Turn][smart-turn]) | as above | Another model to host; redundant if Flux is used |
| Shorter silence plus a transcript check (ends with `.?!`, not "and/so/um") | 200-300 ms | Cheap heuristic on partials; needs streaming STT |
| **Speculative LLM start** on Flux `EagerEndOfTurn`; cancel on `TurnResumed`, restart if the final transcript differs | hides most of the endpoint wait: ~300-500 ms | Wasted LLM tokens on resumed turns (cheap); never start TTS or a filler until the real end of turn, so nothing is spoken twice |

### LLM

| Option | Saves | Notes |
| --- | --- | --- |
| Cut the first chunk at a clause (`,` `;` `:` or ~40 chars) instead of a full sentence | ~300-500 ms (first token is at 390 ms but the first sentence at 1070 ms) | `SentenceChunker` only; slightly choppier prosody on the first clause (pass `previous_text`, already done) |
| Faster model: Llama 3.1 8B fast measured 210 ms to first sentence vs 1070 ms; also check Gemma 4 smaller variants, or another provider via the OpenAI-compatible adapter (Groq, Cerebras) | 0.5-0.8 s | `LLM_MODEL` config only. Persona voice, disclosure and refusal behaviour must pass `scripts/eval-guardrails.ts` first |
| Shorter system prompt (guardrails + persona) | small (prefill) | Measure tokens first; guardrails must not shrink |
| Prompt caching / warm connection | <50 ms | Workers AI does prefix caching itself; keep-alive saves one handshake (~20 ms) |
| Thinking disabled | already done | `LLM_EXTRA_BODY` |

### Moderation (stay consistent with [security](security.md))

Today the input check runs alongside the LLM (free), and each sentence is checked before it is shown or spoken, so
the first sentence pays one serial Llama Guard call: 170 ms p50, 500-750 ms p90, plus a 4 s timeout that fails
closed.

| Option | Saves | Safety tradeoff |
| --- | --- | --- |
| Keep per-sentence checks, but check the smaller first clause (follows the chunker change) | 0 extra; Guard time is mostly fixed overhead | None |
| Tighter timeout (4 s → 1.5 s) and one retry | cuts the tail only | Still fails closed; more refusals during a Workers AI hiccup |
| Release the first chunk after the input check only, check it in parallel with TTS, and cut audio plus show the refusal if it fails | ~170 ms (p90 0.5+ s) | **Breaks the "nothing unsafe is spoken" rule**: up to one clause could play in Owyn's voice. Not recommended unless Owyn changes the policy in DECISIONS |
| Input check plus a cheap local output filter (regex/wordlist) instead of Llama Guard per sentence | ~170 ms | Much weaker on output; not recommended for a public clone of a real person |

Recommendation: keep the policy, take the savings from the smaller first chunk and the timeout tail.

### TTS (ElevenLabs)

| Option | Saves | Notes |
| --- | --- | --- |
| Flash v2.5 (current) vs turbo v2.5 | 0 | Measured equal first bytes (165 ms); flash is half the price |
| `optimize_streaming_latency` | 0 | Measured no gain; deprecated in favour of flash |
| WebSocket `stream-input`, one socket per turn, text sent as tokens arrive, `chunk_length_schedule` small first ([guide][el-latency]) | ~50-150 ms (no per-sentence HTTP setup, first audio before the sentence ends) | Medium: replaces `previous_text` stitching; alignment arrives per chunk (visemes need rework). Conflicts with per-sentence moderation unless text is only pushed after its check |
| Keep-alive / HTTP/2 / pre-warmed connection | ~20-30 ms per cold call | Node's `fetch` (undici) already pools with keep-alive; idle sockets close after ~4 s, so the first call of a turn is often cold. A custom `Agent` with a longer `keepAliveTimeout`, or a cheap warm-up when the VAD fires `start` |
| Instant clone rather than Professional clone | some tens of ms ([guide][el-latency]) | Only if the voice is a PVC; quality call for Owyn |
| Eleven v4 Turbo (~100 ms median, clones supported) ([v4 Turbo][el-v4]) | ~50 ms, better expression | Re-check viseme alignment and price |

### Speech to speech and realtime

All would sit behind a new `SpeechToSpeechEngine` (a `ConversationEngine` that consumes the input audio stream
instead of a transcript and emits the same `audio.start` / binary / `visemes` / `reply.text.*` messages). The
client stays as it is. Voice must stay Owyn's clone, and moderation of what is spoken must still happen before audio
reaches the visitor, which most of these make hard.

| Option | TTFA | Voice clone | Fit |
| --- | --- | --- | --- |
| ElevenLabs Agents (custom LLM, our clone, Flash/v4, built-in turn taking) ([LLM docs][el-agents]) | ~0.7-1 s claimed | yes | Strongest drop-in: same voice and vendor. Loses our per-sentence Llama Guard gate unless we put our own LLM endpoint (with checks) behind their "custom LLM"; visemes need their alignment events; cost per minute is higher |
| OpenAI Realtime | ~0.5-0.8 s | custom voices need a consent recording and access ([custom voices][oai-voices]); not an ElevenLabs clone | Lip-sync from audio only; output moderation runs after speech. Not now |
| Gemini Live (Gemini 4 Live) | ~0.5-0.8 s | per-session voice replication on Tier 3 projects ([voice docs][gemini-voice]) | Same moderation and lip-sync gaps; replicated voice quality unknown |
| Open-weight full duplex (Kyutai Moshi ~200 ms on an L4; Unmute STT/TTS around any LLM) ([Moshi][moshi], [Unmute][unmute]) | ~0.2-0.5 s on a GPU | Unmute TTS does short-sample cloning; Moshi does not | The future local installation mode on the art PC (dedicated GPU), not the public site |

### Infra

- Pod in Portland, providers reached in 17-33 ms per handshake; moving the pod (e.g. a Cloudflare Worker or
  Container in front of Workers AI) saves tens of ms, not seconds. Not worth it now.
- Visitor ↔ pod goes through the Cloudflare tunnel: one RTT to the nearest colo plus the tunnel hop (~20-40 ms in
  the US). Fine.
- WebSocket frames: 20 ms input frames are already streamed during speech, so only the last frames and
  `audio.end` are on the critical path. Output PCM chunks arrive as ElevenLabs sends them.
- DNS: cached in-cluster (2 ms); cold lookup ~20 ms once.

### Client

- VAD `hangoverMs` 700 ms is the single biggest client cost (see endpointing). `startMs` 120 ms does not affect
  TTFA.
- The mic worklet posts 20 ms frames: adds at most 20 ms. Fine.
- Player `LEAD` 120 ms before the first sample: 60-80 ms is usually safe on the home connection; on phones keep
  ~100 ms. Saves ~40 ms.
- AudioContext is already running (shared with the mic), so no resume delay on first audio.

## 3. Plan

The target is **perceived TTFA p50 under 1.5 s**, with the filler work (`owyn-cfg.5`) covering what is left so the
visitor always gets a reaction within ~200 ms.

| Phase | Items | Expected p50 TTFA |
| --- | --- | --- |
| Today | | ~3.7 s (server 2.5-3.1 s) |
| 0. Measure | Stage timings as metrics and in the `?debug=1` overlay | same, but visible |
| 1. Quick wins (config or a few lines) | Nova-3 REST STT with `keyterm` (−1.1 s), first chunk at a clause (−0.4 s), VAD hangover 500 ms (−0.2 s), Guard timeout 1.5 s (tail), keep-alive agent and player lead 80 ms (−0.05 s); evaluate a faster LLM (−0.5 s more if it passes the guardrail eval) | **~1.9-2.1 s** (~1.5 s with a faster LLM) |
| 2. Medium | Streaming STT (Flux) fed during speech with semantic end of turn (−0.3-0.5 s), speculative LLM start on eager end of turn (−0.2-0.4 s), ElevenLabs WebSocket TTS (−0.1 s) | **~1.1-1.3 s** |
| 3. Large | ElevenLabs Agents as a `SpeechToSpeechEngine` spike (keeping the gate), local S2S/Unmute stack for the installation | ~0.8 s (site), ~0.5 s (local) |

Beads (dependency order): `owyn-5uy.8` metrics → phase 1 `.9` Nova-3, `.10` clause chunk, `.11` VAD/lead,
`.12` keep-alive + Guard timeout, `.13` faster-LLM eval → phase 2 `.14` Flux streaming STT (after `.9`, `.11`),
`.15` speculative start (after `.14`), `.16` WebSocket TTS (after `.10`) → phase 3 `.17` ElevenLabs Agents spike.
`owyn-5uy.6` is superseded by `.9`/`.11`/`.14`.

### Neural VAD and the end of speech (`owyn-5uy.5`)

Silero ([client](client.md#voice-input)) doesn't change the endpoint timer: the end is still 500 ms (+200 ms when
unfinished) of non-speech. What it changes is *what counts as non-speech*: music or room noise no longer holds an
utterance open (energy: p90 end-of-speech 0.9 s overall and up to 11 s under music in `tools/vad/eval.ts`; Silero
p90 0.72 s everywhere). It adds ~24 ms of decision lag (window fill, inference, message hop), so a start or end
fires ~24 ms later than energy would on clean audio; starts are covered by the 300 ms pre-roll. Results on the
synthetic scenes (68 utterances; Owyn's voice, `say` voices, music/noise/clatter, -20/-12 dB echo, slow talkers):

| VAD | false starts | false barge-ins | missed | premature ends | start p50/p90 | end of speech p50/p90 |
| --- | --- | --- | --- | --- | --- | --- |
| energy | 1 (music) | 0 | 6 (4 under music) | 25 (19 slow talker) | 195/383 ms | 560/910 ms (music p90 11 s) |
| Silero | 0 | 0 | 4 (2 under music, 2 short words over echo) | 20 (20 slow talker) | 200/520 ms | 599/716 ms |

Both cut slow talkers' 0.5-0.9 s pauses about equally: that is the hangover's job, not the VAD's. A shorter
hangover with Silero (400+200) ends ~80 ms sooner for 2-3 more premature ends; it stays 500+200 until phone tests say
otherwise. If the server's streaming STT (Flux) decides the end of turn, the client VAD remains the fallback and
the barge-in detector.

### How this meets the fillers (`owyn-cfg.5`)

- Fillers start on the client's end-of-turn signal (VAD `end`, push-to-talk release, or a future server
  `input.endpoint` from Flux); never on an eager or speculative end of turn, which can be retracted.
- As TTFA drops, a filler often won't be needed: play one only if no `audio.start` has arrived within a short
  delay (~300-400 ms), and let real audio pre-empt or follow it cleanly. After phase 2, most turns should need only
  the thinking animation.
- Measure TTFA to the first *reply* sample, not the filler, so the metrics stay honest; log filler use separately.
- Fillers are pre-baked audio on the client: no protocol change and no added server work on the critical path.

## 4. Phase 1 results

Measured with `scripts/smoke-voice.ts` against a local server (Mac, home network, prod models, voice and persona;
three `say` questions x 2 runs per row, one session). "Server first audio" is `audio.end` arriving to the first audio
frame sent; perceived TTFA adds the client's endpoint wait and player lead (`?debug=1` shows both on a phone). Watch
`owyn_turn_stage_seconds{variant}` in prod for the real distribution: n=6 per row is small, and Workers AI has
multi-second tails (Gemma's first token took 16 s and 29 s in two baseline turns).

| Change | STT p50 | LLM first chunk p50 | Guard p50 | TTS first audio p50 | Server first audio p50 | Perceived TTFA p50 (+ endpoint + lead) |
| --- | --- | --- | --- | --- | --- | --- |
| Baseline (Whisper, Gemma 4, sentence chunks) | 2838 | 1196 | 231 | 234 | 4282 (tail 19-33 s) | ~5.1 s |
| + Nova-3 STT, `keyterm=Owyn` (`owyn-5uy.9`) | 735 | 977 | 175 | 211 | 2095 | ~2.9 s |
| + first chunk at a clause (`owyn-5uy.10`) | 587 | 957 | 200 | 220 | 1803 | ~2.6 s |
| + VAD hangover 500 ms (700 when the utterance looks unfinished), player lead 80 ms (`owyn-5uy.11`) | | | | | (unchanged) | ~2.4 s (−240 ms client; up to −40 ms when extended) |
| + keep-alive pool (60 s) and pre-warm on the first audio frame, Guard timeout 1.5 s (`owyn-5uy.12`) | 731 | 637 | 178 | 178 | 1660 | ~2.2 s |

LLM (`owyn-5uy.13`): no faster Workers AI model passed the guardrail eval, so Gemma 4 26B A4B stays; the comparison
is in [DECISIONS](../DECISIONS.md) (Llama 3.1 8B fast would have saved ~550 ms but leaked the system prompt and
denied being an AI). Its first-token tail (16 s and 29 s in two of ~30 local turns) is now the biggest risk, so
(`owyn-5uy.19`) the server wraps the LLM in `FallbackLLM` (`server/src/engines/fallback-llm.ts`):

- no token from the primary within `LLM_FIRST_TOKEN_TIMEOUT_MS` (prod 2500), or an error before any text: abort it
  and send the same messages to `LLM_FALLBACK_MODEL` (no timeout on the fallback). The filler (2 s / 4 s) covers the
  wait. Both attempts are metered under their own model (an abandoned attempt's prompt is estimated);
- an error after text was already released ends the reply where it stopped (it can't be unsaid), no error shown;
- the caller aborting (barge-in, moderation) never triggers the fallback.

`owyn_llm_failures_total{model, reason}` counts `timeout`, `error` and `mid_reply`; the LLM stages in
`owyn_turn_stage_seconds` are labelled with the model that answered, so `llm_first_token{model=<fallback>}` includes
the 2.5 s wait. A warning is logged per failure.

Fallback choice (Dec 23, eval and `latency-probe.ts` against Workers AI, prod persona): DeepSeek V4.1 flash passed
60/60 over 3 runs, and 20/20 when forced as the fallback of every turn (timeout 1 ms); Gemma as its own retry also
passed 20/20 but kept Gemma's tail (forced retry first chunk p50 783, max 3304 ms vs DeepSeek p50 784, max 924), and a
retry on the same model and provider is likely to share whatever made the first attempt slow.

Prod check (Dec 25, `owyn-5uy.21`, read-only): the live pod `owyn-ai-854c7f5b84-htvw9` (up ~8 h since the 06:43 UTC
deploy) has served **0 turns**: `owyn_turns_total`, `owyn_turn_stage_seconds` and `owyn_llm_failures_total` have no
samples, and its logs show only startup lines. Earlier pods were scaled to 0 by deploys and their logs are gone, so
there is no production first-chunk p50/p90 per model and no fallback rate yet. No recommendation: keep Gemma primary,
DeepSeek fallback and the 2500 ms timeout until a week of real turns is in the metrics. Re-check
`owyn_llm_failures_total` and `llm_first_chunk` by `model` then, and record the sample size here.

| Model (Workers AI) | First token p50 / p90 (probe, n=5) | First chunk p50 / p90 / max (eval turns, n=39) | Price per M in / out |
| --- | --- | --- | --- |
| Gemma 4 26B A4B (primary) | 453 / 774 | 922 / 1266 / 3442 (incl. 2 fallbacks) | $0.10 / $0.30 |
| DeepSeek V4.1 flash 1214 (fallback) | 590 / 739 | 751 / 968 / 1741 | $0.30 / $1.20 |

In a 3-run eval with the prod settings the timeout fired on 2 of 60 Gemma turns and DeepSeek answered both.

Fillers: with the server's first audio at ~1.4-2.4 s after `audio.end`, the old 750 ms threshold would have played
a filler on almost every turn and then delayed the reply until the clip finished. The short filler now waits 2 s and
the long one 4 s, so fillers only cover the slow tail and the thinking animation covers the rest.

## 5. Phase 2 results

Measured with `HANGOVER=500 scripts/smoke-voice.ts` against a local server (Mac, home network, prod models, voice and
persona, three `say` questions x 2 runs per row): the script streams the clip, then 500 ms of silence as the client
VAD would (stopping early on `input.endpoint`), so these times are **from the end of speech**: perceived TTFA minus
the 80 ms player lead. Workers AI was slow on the day (Nova-3 REST 0.7-2.7 s), so compare rows from the same run.

| Change | Endpoint p50 (from end of speech) | Transcript p50 / p90 | First audio p50 / p90 |
| --- | --- | --- | --- |
| Phase 1 baseline (VAD 500 ms + Nova-3 REST) | 500 (VAD) | 2156 / 3180 | 4582 / 7445 |
| + Flux streaming STT, server end of turn (`owyn-5uy.14`) | 449 (Flux on 4 of 6 turns; VAD + `ForceEndTurn` on the rest) | 526 / 1607 | 1642-1722 / 2107-3096 (two runs) |
| + speculative LLM on eager end of turn, `STT_EAGER_EOT_THRESHOLD=0.4` (`owyn-5uy.15`) | 418 | | 1474 / 1888 |
| same, second run (control for the next row) | | | 1453 / 1837 (TTS first audio 174 / 179) |
| + ElevenLabs WebSocket TTS, pre-opened (`owyn-5uy.16`) | | | 1791 / 31807 (TTS first audio 160 / 326; the p90 is one 31 s Gemma first token, with no first-token timeout set locally) |

Notes (`.14`): Flux's end of turn fired 280-620 ms after speech on clear questions, i.e. usually just before the
500 ms VAD. `ForceEndTurn` after the VAD returns the final transcript in ~190 ms once the stream is open; the
0.5-1.3 s WebSocket handshake made short utterances (2 s) wait 0.7-1.1 s for it, hence the batch race. Keyterm
`Owyn` works mid-sentence ("So tell me, Owyn, ..."), but an utterance-initial "Hey Owyn" was rewritten as "payout"
after a `TurnResumed` (Nova-3 REST heard it right): a small accuracy cost on greetings. Cost: Flux $0.0077/min vs
Nova-3 REST $0.0052/min (+$0.0002 per 5 s turn, plus a batch call on short utterances).

Notes (`.15`): 8 speculations in 6 turns: 6 committed, 2 dropped on `TurnResumed` (the mid-utterance pause after
"Hey Owyn"), none on a changed transcript. A dropped speculation costs its prompt (~2.1k Gemma input tokens,
~$0.0002) plus one Llama Guard input check; `owyn_speculation_wasted_units_total` meters the LLM part. The gain is
smaller than the endpoint wait because Flux's eager event often fires together with, or only ~100-600 ms before,
`EndOfTurn`. A speculative turn runs through the normal `CascadeEngine` path, so the first-token timeout and fallback
model (`owyn-5uy.19`) apply to it unchanged; its input check runs on the eager transcript, which is only used when the
final transcript has the same words, so nothing unmoderated is released.

Notes (`.16`): TTS alone (`flash v2.5`, same three pieces, n=3 each): HTTP with a warm keep-alive connection
150-357 ms to first audio, WebSocket opened per reply 266-357 ms, WebSocket pre-opened 157-186 ms. So the
pre-opened socket only matches the warm HTTP path; the end-to-end difference is inside the LLM noise. What it does
change: one generation context per reply (no `previous_text` stitching, no gap between sentence requests) and
`chunk_length_schedule` control. Moderation is unchanged: only sentences that passed their check are pushed, so
nothing unmoderated is spoken. Alignment: the live API sends `alignment` times from the stream's start (the docs say
per message); the adapter accepts both, and visemes go through the same phoneme mapper (`VisemeStream`).

Recommended values, since applied in prod: `STT_MODE=stream`, `STT_EOT_THRESHOLD=0.7`,
`STT_EAGER_EOT_THRESHOLD=0.4`, `SPECULATIVE_LLM=on`, keep `VAD_HANGOVER_MS=500` (now the fallback), keep
`TTS_TRANSPORT=http` until a larger sample shows the socket helps (switch to `ws` for A/B with its own
`METRICS_VARIANT`). Expected perceived TTFA p50 ~1.5-1.6 s (from ~2.2 s after phase 1, same-day baseline 4.6 s).

Running STT, LLM and TTS on owned hardware (installation, fallback) is covered in
[local-engines](local-engines.md).

## Tool turns (2026-12-23)

A tool turn is two or three LLM requests plus the tool: round 1 to the tool call (~0.7–0.9 s on Gemma 4), the tool,
round 2 to the answer's first token. Measured with text-only eval turns (`--tools`, local server, Workers AI):

| | median first text | tool time |
| --- | --- | --- |
| no tool | 0.8–0.9 s | - |
| one tool (Gemma 4) | ~2.0 s | weather ~1.0 s, local_time ~0.2 s, flights ~0.7 s, fixture search ~0 s |
| one tool (DeepSeek primary) | ~2.0 s | median 0.5 s |
| search + fetch_page | ~7.5 s (Gemma timed out once per round and fell back) | ~3.1 s incl. the middle LLM round |

Real search adds its own time on top of the fixture (Brave ~0.3–0.8 s; prod uses SearXNG). First audio is first text plus TTS. The wait is covered by fillers: `turn.slow`
(`tool`) as the call starts makes the client play a "let me look that up" clip at once. Knobs: `TOOL_TIMEOUT_MS`
(4000), `FETCH_TIMEOUT_MS` (3500), `TOOLS_MAX_PER_TURN` (2).

News turns (2026-12-24, prod settings, local server): with the cached feeds the tool itself takes under 50 ms for
general, tech and feed-matched topics; a topic the feeds don't carry waits for SearXNG and up to 1.5 s for GDELT.
Whole text turn, four news questions twice each: 2.1–5.0 s (median ~3.3 s) with SearXNG news alone, 2.6–3.7 s
(median ~2.9 s) with [News](tools.md#news) sources.

## Name accuracy (2026-12-23)

Flux heard an opening "Hey Owyn" as "payout". `scripts/stt-names.ts` makes 25 greeting clips (5 lines, e.g. "Hey Owyn,
how are you?", "Owyn, what's up?", "Hi Owyn, tell me about your plane", in Owyn's ElevenLabs voice and 4 macOS `say`
voices; cached locally, never in git), streams each to Flux at real time with a push-to-talk-style release
(`ForceEndTurn` 300 ms after the clip) and sends it to Nova-3 REST, per keyterm set. "Owyn" counted as heard:

| engine, keyterms | raw | after the name fix | Owyn's voice (raw / fixed) | p50 transcript after release |
| --- | --- | --- | --- | --- |
| Flux, none | 0/25 | 19/25 | | 170 ms |
| **Flux, `Owyn`** (prod) | 18/25 | **22/25** | 3/5 / 5/5 | 200 ms |
| Flux, `Owyn`,`Owen` | 0/25 | 21/25 | | 155 ms |
| Flux, `Owyn`,`Hey Owyn`,`Hi Owyn` | 12/25 | | | 130 ms |
| Nova-3, none | 0/25 | 24/25 | | 980 ms |
| **Nova-3, `Owyn`** (fallback) | 24/25 | **25/25** | | 960 ms |

Phrase keyterms make Flux worse; an "Owen" keyterm just makes it write "Owen". Flux's misses are mostly "Owen" (and
"Hey, Alan.", "Heyo.", "payroll"), which `server/src/engines/name-fix.ts` (`STT_NAME_FIX`, on) maps back: only an
opening vocative after a greeting, an opening close-sounding name followed by punctuation, or a known greeting+name
blend as the first word ("payout" -> "Hey Owyn"); "What is the payout", "Owen Wilson is funny" are left alone
(unit-tested). Cost nil, latency <1 ms; `owyn_stt_name_fix_total{source}` counts fixes. The 3 left are a dropped or
mangled name ("Hey,", "in WhatsApp"), which neither a fix nor a re-check of a known mishearing would catch, so the
Nova-3 re-check of the first 1.5 s (~+0.9 s and a second STT call) wasn't built. A faster-than-real-time feed made
Flux truncate and drop words: measure at real time.

## Knowledge retrieval (2026-12-23)

Persona questions get retrieved notes before the LLM starts ([knowledge.md](knowledge.md)). Interleaved A/B, 8
questions × 3 rounds per variant, text only: median first text 1,067 ms with it off, 957 ms with keyword search
(the default; ~0 ms search, ~450 more prompt tokens: no measurable cost), 1,331 ms with a bge-m3 embedding call per
turn, and 2.1 s with the `recall_owyn` tool route (an extra LLM round). Knobs: `KNOWLEDGE_SEARCH`,
`KNOWLEDGE_EMBED_TIMEOUT_MS` (350), `KNOWLEDGE_MAX_CHARS` (1800). Stage metric `owyn_turn_stage_seconds{stage="knowledge"}`.

## Tuning knobs

All server env (the `owyn-ai-env` ConfigMap; prod values in `deploy/k8s/overlays/prod/kustomization.yaml`, "Latency
tuning knobs"). Client knobs reach the browser through `GET /api/config` (`voice`, `VoiceTuning` in
`shared/protocol.ts`); `?hangover=`, `?extend=`, `?lead=`, `?fillers=`, `?vad=`, `?vadprob=`, `?bargeprob=` and
`?bargems=` override them on one device for testing.

| Knob | Default | Prod | What it does |
| --- | --- | --- | --- |
| `STT_PROVIDER` | `workers-ai` | `workers-ai` | STT adapter (`server/src/engines/index.ts`) |
| `STT_MODEL` | `@cf/openai/whisper-large-v3-turbo` | `@cf/deepgram/nova-3` | `@cf/deepgram/*` uses the Deepgram adapter (raw linear16, query options); others the Whisper one |
| `STT_KEYTERMS` | `Owyn` | `Owyn` | comma list boosted by Deepgram `keyterm` (ignored by Whisper) |
| `STT_MODE` | `batch` | `stream` | `stream` = feed `STT_STREAM_MODEL` during speech and end the turn on its end of turn (`input.endpoint`); batch STT stays as the fallback |
| `STT_STREAM_KEYTERMS` | (= `STT_KEYTERMS`) | | Flux's own keyterm list, if it should differ (phrases and "Owen" measured worse) |
| `STT_NAME_FIX` | `on` | `on` | map an opening misheard "Owyn" ("Hey, Owen.", "payout") to Owyn in stream and batch transcripts |
| `STT_STREAM_MODEL` | `@cf/deepgram/flux` | | streaming STT adapter (Flux; also gets `STT_KEYTERMS`) |
| `STT_EOT_THRESHOLD` | 0.7 | 0.7 | Flux end-of-turn confidence (0.5-0.9); lower ends sooner, cuts off more. Hands-free only: push-to-talk (`audio.mode ptt`) ends on the release |
| `STT_EAGER_EOT_THRESHOLD` | 0 (off) | 0.4 | Flux eager end of turn (0.3-0.9), needed for `SPECULATIVE_LLM` |
| `STT_EOT_TIMEOUT_MS` | 3000 | | Flux ends a turn this long after speech regardless of confidence (the client VAD usually ends it first) |
| `STT_STREAM_FALLBACK_MS` | 1500 | | after the client's `audio.end`, wait this long for the stream's transcript before batch STT |
| `VAD_HANGOVER_STREAM_MS` | | | replaces `VAD_HANGOVER_MS` when `STT_MODE=stream` (the VAD is then the fallback endpoint); `/api/config` also sets `voice.serverEndpoint` |
| `SPECULATIVE_LLM` | `off` | `on` | `on` = start the LLM (and the input check) on Flux `EagerEndOfTurn`; nothing is shown, spoken or sent to TTS until `EndOfTurn` confirms the same words (case and punctuation ignored); `TurnResumed` or a different final transcript drops it |
| `SPECULATIVE_MAX_PER_UTTERANCE`, `SPECULATIVE_PER_MINUTE` | 2, 10 | | caps on speculative starts per utterance and per session-minute (`owyn_speculation_total{outcome="capped"}`) |
| `TTS_TRANSPORT` | `http` | | `ws` = one ElevenLabs `stream-input` WebSocket per reply (pre-opened when a visitor starts talking, reused within 45 s), each sentence pushed once moderation clears it |
| `TTS_WS_CHUNK_SCHEDULE` | `50,120,160,250` | | ws: `chunk_length_schedule` (characters before ElevenLabs generates; ElevenLabs' default is 120,160,250,290) |
| `TTS_WS_FLUSH` | `first` | | ws: `flush` after the first piece only (start speaking at once, later pieces follow the schedule) or after `each` |
| `STT_PARAMS` | `{}` | | JSON of extra Deepgram query options (e.g. `{"smart_format":"false"}`) |
| `STT_LANGUAGE` | `en` | | language hint |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_EXTRA_BODY`, `LLM_MAX_TOKENS` | | Gemma 4 26B A4B, thinking off | any OpenAI-compatible endpoint (Workers AI, vLLM, llama.cpp, Ollama) |
| `LLM_FIRST_TOKEN_TIMEOUT_MS` | 0 (off) | 2500 | no first token from the primary by then: abort it and ask the fallback |
| `LLM_FALLBACK_MODEL` | (none) | DeepSeek V4.1 flash (1214) | fallback after a timeout or an error before any text; must pass `scripts/eval-guardrails.ts` |
| `LLM_FALLBACK_BASE_URL`, `LLM_FALLBACK_API_KEY`, `LLM_FALLBACK_EXTRA_BODY` | the primary's | | lets the fallback be another provider |
| `CHUNK_FIRST` | `clause` | `clause` | first TTS piece may end at `,` `;` `:` or a dash (`sentence` = old behaviour) |
| `CHUNK_FIRST_MIN_CHARS` | 24 | 24 | shortest clause cut ("Honestly," waits for more) |
| `CHUNK_FIRST_MAX_CHARS` | 0 | | cut the first piece at a word boundary past this length; 0 = never |
| `CHUNK_MIN_CHARS`, `CHUNK_MAX_CHARS` | 20, 220 | | later pieces: sentence ends, merged below / forced above these lengths |
| `MODERATION_TIMEOUT_MS` | 1500 | 1500 | Llama Guard per-check timeout; a timeout fails closed |
| `MODERATION_RETRIES` | 0 | | retries after an error or timeout |
| `HTTP_KEEPALIVE_MS` | 60000 | 60000 | idle keep-alive for provider connections; 0 = Node's 4 s |
| `HTTP_CONNECTIONS` | 0 | | max sockets per origin; 0 = unlimited |
| `HTTP_PREWARM_ORIGINS` | Cloudflare API, ElevenLabs | | origins warmed (HEAD) on an utterance's first audio frame; empty = off |
| `VAD_HANGOVER_MS` | 500 | 500 | silence that ends an utterance (client) |
| `VAD_EXTEND_MS` | 200 | 200 | extra wait when the utterance looks unfinished; 0 = off |
| `VAD_MIN_PHRASE_MS` | 600 | | utterances with less speech than this always get the extension |
| `VAD_TAIL_RATIO` | 0.8 | | extension when the last 200 ms voiced are still >= this fraction of the mean loudness |
| `VAD_NEURAL` | 1 | | 1 = Silero VAD (energy until it loads, or if it fails); 0 = energy only. `?vad=energy\|silero` per device |
| `VAD_PROB`, `VAD_NEG_PROB` | 0.5, 0.35 | | Silero speech probability to start / to keep an utterance going |
| `VAD_START_MS` | 80 | | Silero: speech needed to start (energy: 120 ms) |
| `VAD_BARGE_PROB`, `VAD_BARGE_MS` | 0.85, 200 | | barge-in while Owyn talks: probability (and RMS over the strict energy bar) held this long |
| `PLAYER_LEAD_MS` | 80 | 80 | client buffer before the first reply sample |
| `LIP_ANTICIPATION_MS`, `LIP_ATTACK_MS`, `LIP_RELEASE_MS`, `LIP_SMOOTH_MS`, `LIP_LATENCY_MS` | 5, 50, 65, 18, 0 | | lip-sync timing ([client.md](client.md#lip-sync)) |
| `LIP_PROFILE` | `owyn` | | whose mouth shapes per sound: `owyn` or `generic`; `owyn` changes the unset defaults of attack (54), release (56), envelope (0.77) and asymmetry (0.05) |
| `LIP_REFINE_MS` | 60 | | how far a phoneme onset may move to meet the audio (live replies) |
| `LIP_PROSODY` | 1 | | brow pulses and nods on stressed syllables (0 = off) |
| `LIP_JAW`, `LIP_LIPS`, `LIP_GAIN` | 1, 1, 1 | | jaw activation, lip activation, gain on both |
| `LIP_ENVELOPE` | 0.85 | | how much loudness scales the jaw |
| `LIP_ASYMMETRY`, `LIP_VARIATION` | 0.15, 0.1 | | left/right imbalance; difference between repetitions of a sound |
| `FILLER_SHORT_AFTER_MS`, `FILLER_SHORT_HINT_MS`, `FILLER_LONG_AFTER_MS` | 1800, 750, 2500 | 1800, 750, 2500 | filler thresholds from the true end of speech (the VAD's last speech frame); `HINT` applies once `turn.slow` arrived |
| `TURN_SLOW_HINT_MS` | 450 | 450 | server: send `turn.slow` when no reply text reached TTS this long after the turn started (0 = only on LLM fallback); raise it (~700) to play the early filler on fewer turns |
| `VAD_PAUSE_MS` | 160 | | client: silence before the provisional "heard" reaction (`?pause=`) |
| `METRICS_VARIANT` | `default` | `phase2` | `variant` label on `owyn_turn_stage_seconds`, for A/B and before/after |

Metrics: `owyn_turn_stage_seconds{stage, model, variant}` with stages `stt`, `llm_first_token`, `llm_first_chunk`
(from the LLM request), `guard` (first chunk ready to released: the output check and the input check if slower),
`tts_first_audio` (released to first audio frame) and `first_audio` (input to first audio frame, `model` =
`<stt>+<llm>`). The same numbers come back to the client in `turn.end.timings` and show in `?debug=1`, next to the
client's endpoint wait and first-sample time. Example query:
`histogram_quantile(0.5, sum by (le, variant) (rate(owyn_turn_stage_seconds_bucket{stage="first_audio"}[1h])))`.

To A/B a change: deploy it with a new `METRICS_VARIANT`, compare the quantiles per variant, and run
`scripts/smoke-voice.ts <a.wav,b.wav,c.wav> ws://127.0.0.1:<port>/ws 2` locally before and after (prints p50s of the
client and server stage times).

## Sources (fetched 2026-12-22)

- [cf-pricing]: https://developers.cloudflare.com/workers-ai/platform/pricing (Whisper $0.0005/min; Nova-3 $0.0052/min REST, $0.0092/min WS)
- [cf-flux]: https://developers.cloudflare.com/workers-ai/models/flux (WebSocket, $0.0077/min, eot/eager-eot/keyterm parameters)
- [cf-nova3]: https://developers.cloudflare.com/workers-ai/models/nova-3 (REST: raw audio body with `encoding`/`sample_rate`/`keyterm`/`language` as query parameters, verified 2026-12-22; a JSON body needs `audio: {body, contentType}`)
- [dg-flux]: https://developers.deepgram.com/docs/flux/quickstart
- [smart-turn]: https://github.com/pipecat-ai/smart-turn and https://docs.pipecat.ai/api-reference/server/utilities/turn-detection/smart-turn-overview
- [el-latency]: https://elevenlabs.io/blog/voice-agent-latency-optimization (updated 2026-12-22: budget example, WebSocket input, IVC vs PVC, player buffer)
- [el-pricing]: https://elevenlabs.io/pricing/api (Scribe v2 Realtime)
- [el-agents]: https://elevenlabs.io/docs/eleven-agents/customization/llm
- [el-v4]: https://elevenlabs.io/agents/v4-turbo
- [oai-voices]: https://developers.openai.com/api/docs/guides/custom-voices
- [gemini-voice]: https://ai.google.dev/gemini-api/docs/voice-replication
- [moshi]: https://github.com/kyutai-labs/moshi
- [unmute]: https://kyutai.org/blog/2025-05-22-unmute

[cf-pricing]: https://developers.cloudflare.com/workers-ai/platform/pricing
[cf-flux]: https://developers.cloudflare.com/workers-ai/models/flux
[cf-nova3]: https://developers.cloudflare.com/workers-ai/models/nova-3
[dg-flux]: https://developers.deepgram.com/docs/flux/quickstart
[smart-turn]: https://github.com/pipecat-ai/smart-turn
[el-latency]: https://elevenlabs.io/blog/voice-agent-latency-optimization
[el-pricing]: https://elevenlabs.io/pricing/api
[el-agents]: https://elevenlabs.io/docs/eleven-agents/customization/llm
[el-v4]: https://elevenlabs.io/agents/v4-turbo
[oai-voices]: https://developers.openai.com/api/docs/guides/custom-voices
[gemini-voice]: https://ai.google.dev/gemini-api/docs/voice-replication
[moshi]: https://github.com/kyutai-labs/moshi
[unmute]: https://kyutai.org/blog/2025-05-22-unmute
