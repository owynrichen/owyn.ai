# Client: the page

Last reviewed: 2027-01-02

A voice-first, fullscreen head. One tap starts it (browsers need a gesture for audio and the mic), then the visitor
just talks. Everything else is hidden. The client speaks only the session protocol
([session-protocol.md](session-protocol.md)); the public-site guards (AI disclosure, Turnstile, service status) live in
`src/guard/` ([security.md](security.md)).

## Modules (`src/`)

| File | Role |
| --- | --- |
| `App.ts` | Wiring: session, player, voice input, avatar, UI, state machine, debug overlay. |
| `ui.ts` | DOM shell, first-run moment, hidden panel, reveal gestures, settings (localStorage `owyn.settings`). |
| `avatar.ts` | three.js renderer, lighting, framing, morph targets, clay mode. |
| `pacer.ts` | When to draw and what time the picture shows: an even beat, and one clock for all movement ([Frame pacing](performance.md#frame-pacing)). |
| `spans.ts`, `perf-overlay.ts` | What each part takes of a frame, and the `?perf=1` readout ([On a phone](performance.md#on-a-phone)). |
| `life.ts` | Blinks, breathing, head micro-motion, idle eye wander, per-state expressions, thinking sub-phases. |
| `facerig.ts` | Upper-face rules after the mouth: cheeks with a smile, correctives, blink against a raised lid, normals for the face keys ([Expressions](#expressions)). |
| `cloth.ts` | Loose parts of garments as cloth ([Wardrobe](#wardrobe-srcwardrobets-srcwearts)). |
| `collar.ts` | Stiff collars that give a little ([cloth](../art/cloth.md#collars)). |
| `layers.ts` | Overlays on skin, hair and clothes: face paint, dirt, sweat, grime, the clown's nose ([Skin overlays](#skin-overlays-srclayersts)). |
| `layers.ts` | Overlays on skin, hair and clothes: face paint, dirt, sweat, grime, the clown's nose ([Skin overlays](#skin-overlays-srclayersts)). |
| `lipline.ts` | Contact shade along the lip line ([Skin shading](#skin-shading-and-lighting)). |
| `wrinkles.ts` | Expression wrinkle map and shader part ([Skin shading](#skin-shading-and-lighting)). |
| `facepulls.ts` | Shape keys shown and changed as if they were face bones: where, which way, how far, how wide ([Face pulls](#face-pulls)). |
| `pullpresets.ts`, `pullpresets.json` | Named sets of face pulls per head: built-in and saved ([Face pulls](#face-pulls)). |
| `expressions.ts`, `expressions.json` | Owyn's expression library, its player and triggers ([Expressions](#expressions)). |
| `owynpresets.ts`, `owynpresets.json` | Debug presets from Owyn's capture take ([Expressions](#expressions)). |
| `expressiontune.ts` | Hand-tuned recipe values: saved on the device, copied and imported as a diff ([Expressions panel](#expressions-panel)). |
| `fillers.ts` | Filler policy (`FillerScheduler`, pure) and loading of the pre-baked clips in `public/fillers/`. |
| `gaze.ts` | `Gaze.lookAt(target)`: eyes (saccades) + head. |
| `vision/` | "What do you see?": one camera picture with every face covered on the device, sent once the visitor approves it. |
| `camera/` | Opt-in camera look-at: on-device face detection (worker), mapping, smoothing, attention policy. |
| `attract/` | Attract mode: presence from face tracks, greeting clips, hand-off to conversation (pure state machines + `AttractController`). |
| `report/` | "Report a problem": recent errors and lines said (in memory), and the form (lazy chunk) ([problem-reports.md](problem-reports.md)). |
| `state.ts` | Conversation state machine (pure). |
| `mic.ts`, `mic-worklet.js` | getUserMedia -> AudioWorklet -> 16 kHz PCM16 20 ms frames. |
| `vad.ts`, `voice.ts` | VAD state machine (energy, or neural with an energy pre-gate); utterances, pre-roll, caps, push-to-talk, barge-in (pure, unit-tested). |
| `silero.ts`, `silero.worker.ts`, `silero-client.ts` | Neural VAD: Silero v5 on onnxruntime-web (WASM SIMD, 1 thread) in a worker. |
| `wasm-memory.ts` | Keeps onnxruntime from setting aside 4 GB per worker ([why](#covered-pictures-srcvision)). |
| `player.ts`, `session.ts`, `head.ts` | PCM playback + lip-sync clock, WebSocket client, GLB parsing. |
| `lipsync.ts`, `lipplot.ts` | Viseme track + loudness envelope -> mouth weights (coarticulation, pure); the `?debug=1` plot. |
| `scenedebug/` | Scene presets (the default scene), rooms and debug editor (lazy chunks; `?scenedebug=1`, `?scene=`, `?preset=`), see [Scene debug editor](#scene-debug-editor-srcscenedebug). |
| `strands.ts` | The beard, moustache, sideburns and hairline fringe as instanced strands grown from the head's maps (high and mid tiers). |
| `longhair.ts` | Long, curling scalp hair: guides settled against the head, strands, curls, card fallback. |
| `hair-hidden.ts` | Which long strands his head hides, so that they are not drawn ([Hair](#hair-srchairts-head-owyn-a4)). |
| `gpu.ts`, `tsl/` | The page on WebGPU, the default, and the way back to WebGL ([WebGPU port](#webgpu-port-srctsl)). |
| `brows.ts` | Eyebrows and eyelashes as strands, grown from the head's brow and lash cards (every tier). |
| `hairlook.ts` | Length, density, colour and grey patches of hair and beard: the settings' defaults and their maths. |
| `hair.ts` | Strand-card hair shading (Marschner fit, smooth flow-field tangents) and spring-driven secondary motion, installed by `parseHeadGlb()`. |

## State machine

```mermaid
stateDiagram-v2
  [*] --> intro
  intro --> idle: tap
  idle --> hearing: speech starts (VAD / push-to-talk)
  hearing --> thinking: speech pauses (VAD, provisional) or audio.end sent
  thinking --> hearing: speech resumes before the utterance was sent
  hearing --> idle: too short (audio.cancel)
  idle --> thinking: text.input
  thinking --> speaking: audio.start
  thinking --> idle: turn.end without audio (command, empty, text-only)
  speaking --> idle: turn.end received and playback finished
  speaking --> hearing: visitor talks (barge-in: interrupt)
  thinking --> hearing: visitor talks (barge-in: interrupt)
```

The state shows only on the face (`life.ts`): **idle** a slight smile, glances around; **hearing** brows up, eyes a
little wider, holds eye contact, leans in and tilts the head; **thinking** brows draw in, lips press, eyes look up
and away, fewer blinks; **speaking** emphasis nods and brow raises from the mouth openness, more head motion. Blinks
come every 2-6 s (160 ms, or his own 33 ms down, 75 shut, 180 up with `?blink=his`; sometimes doubled) and on attention shifts and large saccades. Breathing is ~14/min.

### Thinking sub-phases

`thinking` starts provisionally (owyn-cfg.10) as soon as the VAD sees `VAD_PAUSE_MS` (160 ms, `?pause=`) of
non-speech inside an utterance (`voice.ts onSpeechPause`): ~150-200 ms after the visitor stops, not after the 500 ms
hangover or the server's `input.endpoint`. If they go on (`onSpeechResume`) the face goes back to `hearing`: the
thinking layer fades out over ~120 ms and eye contact returns at once, and a re-entry within 2 s gets a half-size
nod (it reads as a listener's backchannel). The utterance being sent then keeps `thinking` without restarting it.

`thinking` is split by time since it started (`life.ts thinkPhase`, shown as `think` in `?debug=1`), with
a style randomised per turn (acknowledgement, side, how far up, tilt, squint, which corner of the mouth pulls) so
consecutive turns differ:

| Phase | When | Face and head |
| --- | --- | --- |
| heard | 0-0.45 s, from the first frame | eye contact held for 0.3 s; a 5° nod (bottom at ~0.22 s) with, alternating between turns, an eyebrow flash (`browInnerUp`, `browOuterUp*`, `eyeWide*`) or an inhale (`jawOpen`, `mouthShrugUpper`, head rises); sized for a phone screen |
| thinking | from 0.3 s (`LOOK_AWAY`) to 2.5 s | eyes clearly up (5-13°) and to one side (9-18°) with small re-fixations; `eyeSquint*`, pressed and pulled "hmm" lips (`mouthLeft`/`mouthRight`, `mouthRollLower`), a head tilt and 3° turn toward that side, on top of the base thinking furrow (`browDown*` 0.32) and pressed lips; the base expression eases in with a ~110 ms time constant |
| considering | past 2.5 s | slower look-aways that sometimes switch sides, with glances back at the visitor; a "hmm" mouth (`mouthRollLower`, `mouthShrugLower`, `mouthPress*`), one brow down, chin up a touch |
| hand-off | `audio.start` | eye contact returns at once and holds ~1-2 s (the reply is scheduled ~80 ms, `PLAYER_LEAD_MS`, after `audio.start`, so the eyes land just before the first sound) |

The listening lean eases out instead of snapping back. Everything is additive over idle life, so blinks, breathing,
saccades and pointer gaze keep running; while a filler plays its visemes win over pressed lips and the smile.

## Fillers

Short clips in Owyn's voice cover a slow reply: "hmm", "mm-hm", "so...", "right", "good question", "oh,
interesting", "let me think...", an inhale, and longer ones for slow turns ("give me a second to think about
that"). They are generated once, at dev time, by `tools/fillers/generate.ts` from the editable list in
`tools/fillers/fillers.json` (ElevenLabs `with-timestamps`, MP3 22.05 kHz 32 kbps, decodable everywhere including iOS
Safari; visemes from the server's phoneme mapper, with each clip's word timings kept in the manifest so
`npm run fillers -- --revisemes` re-derives them offline after a mapper change), and committed to `public/fillers/` with `manifest.json`
(14 clips, ~67 KB). Regenerate after editing the list (unchanged clips are skipped by hash):

```bash
ELEVENLABS_API_KEY="$(sops -d --extract '["stringData"]["ELEVENLABS_API_KEY"]' deploy/k8s/overlays/prod/secret.enc.yaml)" npm run fillers
```

The client decodes them all after the first tap. **The client decides** (`FillerScheduler`): the threshold has to
fire with zero network delay (on a phone, a server-sent "play a filler" would arrive late or together with the
audio it is meant to cover). The server only adds a hint, `turn.slow` (session-protocol.md; additive, still protocol
3). Policy, measured from the **true end of speech** (the VAD's last speech frame, `voice.lastSpeechEndAt`; before
owyn-cfg.10 it was `audio.end`, 0.3-0.7 s later):

- only voice turns while the service is `normal`: no fillers for typed input (the visitor is reading the screen and
  the thinking face is enough), `text_only` or `closed`;
- before `transcript.final`, only noncommittal `early` clips ("hmm", "so...", an inhale) and only after at least
  0.6 s of actual speech; an empty transcript ends the turn's fillers, a non-empty one opens the whole list;
- the first, short, clip from 750 ms once `turn.slow` arrived (`FILLER_SHORT_HINT_MS`; the server sends it when no
  reply text reached TTS within `TURN_SLOW_HINT_MS` = 450 ms of the turn's start, or the LLM falls back), otherwise
  from 1.8 s (`FILLER_SHORT_AFTER_MS`; `?fillers=<ms>` to try other values, `?fillers=0` off); a long one (or the
  inhale) from 2.5 s (`FILLER_LONG_AFTER_MS`, the fallback turns land at ~3-3.6 s), at least 600 ms after the
  previous clip ends; at most two per turn; none of the last three clips again;
- `ui.command`, `audio.start`, `turn.end`, an error, a barge-in or a disconnect stop the scheduler. A clip already
  playing never holds the reply back more than 150 ms (`player.ts MAX_DELAY`): one ending within that finishes (plus
  20 ms), a longer one stops at its next word gap (envelope under a tenth of its peak) with a 20 ms fade, or fades
  out over 60 ms at once when there is no gap in time.
- The clip bytes are fetched at page load and decoded right after the first tap, which also plays a one-sample
  silent buffer to warm the iOS output path.
- While a clip plays the VAD runs in its strict (owner-speaking) mode, so the speaker's echo can't count as a barge-in.

Measured locally (owyn-cfg.10, headless Chrome, `scripts/check-page.ts --voice`, prod engines and knobs, three
questions x 3, times from the true end of speech): before, `thinking` at 370-590 ms (p50 495; only on the VAD's
end or `input.endpoint`), fillers on 2 of 9 turns at ~2.45-2.5 s, one delaying the reply by 455 ms; after, the
provisional reaction at 125-212 ms (p50 155), `turn.slow` at 0.82-1.15 s, the short filler on 9 of 9 turns at
0.83-1.16 s (p50 0.97 s), the reply's first sample 1.45-3.3 s (p50 2.05 s) at most 70 ms after its lead.

Older (4.5 s question, phase 1): the first real
audio arrived 2.3-3.4 s after the end of speech (6.8-7.9 s on slow STT runs); with fillers the first sound came at
755-770 ms and the face reacts on the first frame.

After a barge-in the client ignores everything from the interrupted turn until its `turn.end`, so late audio can't
restart playback.

## Clown horn

A honk after some of his jokes (`src/honk.ts`). On with the clown outfit; the "Clown horn" setting (`?honk=1` / `0`)
overrides that either way, and "Horn volume" (`?honkvolume=`, 0.5) sets it under the overall volume: either volume at 0
is muted. The kiosk follows the same settings. The page asks for joke marks while it would honk, or while
automatic expressions are on ([marking jokes](session-protocol.md#marking-jokes)); it honks only when the horn is on.

It never plays over speech: after `turn.end` with `joke`, it waits for his audio to finish plus 0.3 s, and is dropped if
the visitor starts talking or another turn starts first. At most one honk in three turns, and then 70% of the time.
While it plays, the mic uses the higher barge-in bar, as for his voice.

The sound is [`public/sounds/honk.mp3`](../../public/sounds/NOTICE.txt) (29 KB, versioned like other assets): "Honk!
(Vintage Bicycle Horn)" by Breviceps, [CC0 1.0](https://freesound.org/people/Breviceps/sounds/468441/).

## Drunk mode

Off by default everywhere and not tied to any room: the "Drunk mode" setting (`?drunk=1`), the scene editor's Wardrobe
section, or "have a drink" / "sober up". By voice it wears off after four minutes and needs voice switching, so a kiosk ignores it
unless `kioskscenes` is on. The page sends `scene.drunk` so the server changes [his voice](tts.md#drunk-mode).

On screen (`src/sway.ts`): a sway and a slower loll added to the head pose, which the body and hands follow (no bones of
its own, so it works with any rig), heavier eyelids, and slower, rarer blinks. The mouth follows the slower audio.
Reduced motion drops the sway and keeps the eyelids.

## Lip-sync

The server sends one item per phoneme with its stress (session-protocol.md, `visemes.ts`). `src/lipsync.ts` turns
that track into mouth weights every frame, the same way for replies and fillers.

```mermaid
flowchart LR
  T[timed phonemes] --> R[onset refinement<br/>timing.ts]
  R --> C[three channels: jaw, lips, tongue<br/>phonemeshapes.ts + coarticulation]
  A[audio loudness and brightness] --> C
  C --> G{head's keys}
  G -->|lip and tongue keys| K[lipkeys rig]
  G -->|ARKit mouth keys| M[arkit rig]
  K --> D[MouthDriver<br/>jaw spring, expression layering]
  M --> D
```

- **Way of speaking** (`src/lipprofile.ts`, `LIP_PROFILE`, `?lipProfile=`): `owyn` (default) uses jaw and lip values, stress,
  timing and movement fitted to his own reading (`src/owynflow.ts`, generated;
  [lipsync-spec.md](lipsync-spec.md#57-corners-quiet-sounds-and-pauses-owyn-vwb34-owyn-m1v)). `owyn-3` is the fit before that one (`src/owynflow3.ts`), `owyn-2` the one before the last three lip
  keys (`src/owynflow2.ts`); heads without those keys get it by themselves. For A/B: `owyn-1` is the first fit
  (`src/owynshapes.ts`, no flow) and `generic` the table before that. A
  profile also sets the defaults of a few knobs below; `LIP_*` and URL values still win. Numbers in brackets below are
  the generic ones, with Owyn's after them where they differ.
- **Per-phoneme table** (`src/phonemeshapes.ts`): for each ARPAbet phoneme a jaw value, a lip shape (round, pucker,
  spread, flare, upper, lower, drop, arch, cover, wide, down, closed, tuck) and a tongue position, each with its own dominance (JALI's split of jaw
  and lips). Tongue consonants barely touch the lips, so the vowels around them shape the mouth through them.
- **Coarticulation**: each item is a segment with a dominance curve rising `LIP_ATTACK_MS` (50; Owyn 85) before it and falling
  `LIP_RELEASE_MS` (65; 85) after it; overlapping segments blend (Cohen-Massaro). Rounding starts about twice as early
  (anticipatory rounding). The tongue is independent of the lips.
- **Flow** (`owyn` only, `flowChannels`): the curves are bell-shaped movements instead of plateaus with ramps, so short sounds are
  passed through on an arc; the lips stay parted in short pauses and open for a breath before the next phrase; the jaw stays
  loose behind p/b/m; loudness is averaged over a syllable. The lips press together in a pause of 0.8 to 3 s inside what he says, and purse
  in every third one over 1.2 s (`pausing`); an expression takes over from that. Measured against his video in
  [lipsync-spec.md](lipsync-spec.md#43-flow-how-the-mouth-moves-between-sounds-owyn-vwb27).
- **Stress**: a stressed vowel drops the jaw fully, secondary stress and function words about 3/4, unstressed about half
  (schwa less).
- **Bilabials and F/V**: p/b/m shut the lips (the jaw gives way; rounding is flattened) and, in live replies, the
  closure moves onto the audio's quietest point within ±80 ms. f/v tuck the lower lip
  under the upper teeth for at least 80 ms, with the jaw held where the lip meets them (`TUCK_JAW`), whatever the vowels
  around it do.
- **CH/SH/ZH/JH** flare the lips over closed teeth without rounding, and keep the flare through the silent start of CH and
  JH (the loudness gate barely applies to it).
- **Audio** (JA/LI): loudness scales the jaw (`LIP_ENVELOPE`, 0.85; Owyn 0.7) and gates the mouth shut in silence; the lips keep
  their shape when speech is quiet and shape a little more with loud or bright speech.
- **Clock**: between frames it goes by the picture's clock and is led to the audio's, which moves in steps (`SpeechPlayer.tick`; a
  difference over 80 ms is jumped). The player samples at the audible time, `ctx.currentTime - outputLatency - baseLatency` (plus
  `LIP_LATENCY_MS` for outputs that under-report, e.g. Bluetooth).
- **Anticipation**: the mouth leads the audio by `LIP_ANTICIPATION_MS` (5).
- **Onset refinement** (`src/timing.ts`, live replies only): each vowel, stop and fricative onset moves up to
  `LIP_REFINE_MS` (60) onto the matching rise or fall of the loudness envelope. Pre-baked clips are not touched: their
  tracks come from a forced alignment (below).
- **Rigs**: a head with `lipClosed`, `lipTuck` and `lipRound` (`tools/blender/mouth_keys.py`) is driven with its
  lips-only, jaw and tongue keys, including `lipSeal`, the corrective that holds the lips together over an open jaw.
  With `lipDrop`, `lipArch` and `lipCover` as well (`tools/blender/lip_keys.py`, since b11) the upper lip and corners come down on open
  and rounded vowels, the upper lip arches over the lower one, and the lower lip covers its teeth. On those heads `wide` and `down` move the
  corners alone, with `mouthSmile*` and `mouthFrown*`.
  Other heads use their ARKit mouth keys (plus `viseme_PP` for closure); they have no real F/V tuck or tongue.
- **Asymmetry and variation**: one corner leads a little (`LIP_ASYMMETRY`, 0.15; Owyn 0.05) and each sound differs by up to
  `LIP_VARIATION` (10 %), deterministically.
- **MouthDriver** (`src/mouth.ts`): the jaw is a critically damped spring with a top speed; lips and tongue are
  low-passed (`LIP_SMOOTH_MS`, 18), or a quick spring with the same delay in a flowing profile. Speech layers on the face's expression: a smile's corners stay (less while the
  lips round or shut); shapes that fight articulation (pressed or rolled lips, pouts, life's jawOpen) give way.

Knobs come from `/api/config` (`voice.lip*`, env `LIP_*`) and, with `?debug=1` or Advanced, the Lip-sync settings:
`?lipProfile=`, `?lipAhead=`, `?lipAttack=`, `?lipRelease=`, `?lipJaw=`, `?lipLips=`, `?lipEnv=`, `?lipGain=`, `?lipSmooth=`,
`?lipAsym=`, `?lipVary=`, `?lipRefine=`, `?lipProsody=`, `?lipLatency=`. `?debug=1` also draws a live plot (bottom
left) of the applied weights by channel and the loudness envelope.

**Emphasis** (`src/prosody.ts`): stressed vowels of content words (`stress` 1) get a brow pulse, at most one per
0.7 s, and every 1.8 s or more one of them also gets a small (2.5°) nod. Separately, his brows go up all the way (about 5 mm, with the
forehead's lines) for half a second on the first word after a short pause (0.08-0.95 s) inside a line, or once in a stretch of 1.9 s
without a pause, and only if that word is said with weight (its first 0.3 s at 0.32-0.42 of full loudness or more): seldom, as he does it ([lipsync-spec.md](lipsync-spec.md#54-his-notes-on-the-overlay-brows-lips-and-lines-owyn-vwb35)). It all follows the same clock as the mouth
(`LIP_PROSODY`, `?lipProsody=`). This replaced brows and nods driven by how far the mouth opened.

**Measuring and timing.** `npx tsx tools/lipsync/eval.ts` measures the lips on the head's geometry against the audio
and its forced alignment (results: [lipsync-spec.md](lipsync-spec.md#42-results)); `tools/lipsync/strips.ts` renders
clay frame strips. `tools/lipsync/align.ts` runs Montreal Forced Aligner offline over the test and pre-baked clips;
`npm run fillers -- --revisemes` then times the filler and greeting tracks from those phones (run both after
generating new clip audio). `eval.ts --profile owyn-1` or `generic` measures the older ones; `tools/lipsync/fit.ts` refits Owyn's
from his reference video and `tools/lipsync/flow.ts` compares the movement with it. `tools/lipsync/timing.ts` reports live onset error against the alignment.

## Expressions

[Spec section 8](lipsync-spec.md#8-expression-library-for-later-phases); what should change in conversation:
[expressions-in-conversation.md](expressions-in-conversation.md). `expressions.json` is data: per expression,
ARKit weights, onset / hold / release, head pose, nods and a default level (measured from Owyn, or marked
`provisional`). `ExpressionPlayer` runs one at a time (plus any held in the [Expressions panel](#expressions-panel)), adds it on top of idle life, gaze and prosody, and fades the
previous one out (300 ms). Automatic library expressions are on by default (Owyn approved them for visitors,
2026-12-25); `?expressions=0` or the live Settings switch turns them off, which does not disable `life.ts`'s separate
baseline state faces, thinking motion, attract gestures, blinks or speech prosody. When on,
`ExpressionDirector` decides when:

| trigger | expression |
| --- | --- |
| thinking passes 2.5 s (`considering` phase) | half the time: considering or thinking at 0.7 |
| the visitor has talked for 3.5 s | sometimes (35 %): encouraging listener (brows) |
| a sentence of the reply matches a cue (`CUES` in `expressions.ts`: thanks and hellos, jokes, "hmm, it depends", "yeah", "not quite", "back in the day", "digital twin", "proud", "amazing", "wow", sad news) | that expression, 75 % of the time, placed at about when the sentence is said (15 characters a second from `audio.start`) |
| the visitor's words, the server's `mood` message ([session protocol](session-protocol.md#visitor-mood-and-tone)) and his own reply | set the turn's [register](#register); upbeat: a warm smile as the reply starts |
| idle for 25-55 s | a small polite smile or interest (not with reduced motion, nor after a serious or grave turn) |

### Register

`src/register.ts` gives every turn one of four levels, and it limits every layer (state face, library, prosody, mirror,
fillers). Within a turn it only gets more restrained, and the turn after a grave one is never light. It applies even
with automatic expressions off. Changes take 0.4 s.

| level | from | face |
| --- | --- | --- |
| light | upbeat mood, a joke or laughter in the words | everything |
| neutral | default | everything |
| serious | frustrated or hostile, serious topics | no smile or smirk anywhere, brow raises and emphasis nods at half, library limited to concerned, considering, thinking, disagree; no pleased-sounding filler |
| grave | sad or distressed, sad words (partial transcripts too), a support line or refusal in the reply | still, soft face (inner brows) from that moment, no furrow, brow raises or emphasis nods, steady eye contact |

Once idle, serious lasts 8 s and grave 30 s. A new attract greeting clears it.

### Listening and turn end

`src/reactions.ts` is a second, small layer beside the player: gestures run together and replace nothing. With automatic
expressions on:

| moment | what |
| --- | --- |
| the visitor's words (partial ones with streaming STT, else the final transcript), once an utterance | "guess what": brow flash; a joke or laughter: a smile starting (not when serious); a wh-question: brows drawn a little (half when serious). Nothing when grave: the soft face is the reaction |
| listening to something light | a 0.05 smile on top of the state face |
| pauses inside their sentence | the "heard you" nod again at half size, at most every 4 s; otherwise barely |
| his turn ends (not after a barge-in) | light or neutral: a small smile or a nod (1.5 s); serious: a small nod; grave: stillness. After a question back, the brows go up a little |

While he looks away to think, each turn also takes one of: a pull to one side, a one-sided smirk, rolled lips, a bitten
lip, nothing, or a quick "good question" brow raise, never the same twice running.

### While he talks

| trigger | what |
| --- | --- |
| a long reply starts (over 120 characters by then) | a look aside for under a second |
| a wh-question of his | brows drawn a little through it |
| any other question of his | a small raise on the last words (none when grave, half when serious) |
| the reply was a joke (`turn.end.joke`; the page asks for marks with `scene.jokes` while automatic expressions are on, the honk still only with its own setting) | after the line, light or neutral only: the wry face (`wry`, right-sided `mouthSmirk`); a head without the key smiles instead |

Smiles from the library take at least 400 ms to come and go and are held 2 s at most. While he talks, what the automatic
layer asks for is capped (smile 0.5 and smirk 0.6 before the lip-sync takes a third off, eye squint 0.25, head 6
degrees, no jaw). The setting `liveliness` (a visit only) is calm (0.6 x strength, half as often, no grin), normal or
lively (1.2 x, a bit more often). On a kiosk, library brows and head moves are 1.2 x.

Of the 16th head's newer keys, `mouthSmirk*` (wry, thinking), `lipBite` and `lipRoll*` (thinking), `noseFlare*`
(surprised) and `corrSmileJaw*` (open smiles) are used; `cheekSuck*` and `lipCurl*` only by hand (Face pulls).

So he never reacts to every sentence: at most two cues a reply, 9 s between expressions, never the same one twice in a
row, intensity ±15 %, and half the onsets come with a blink. Barge-in and Stop let the face go. **Under speech**
(`mouth.ts`): brows, eyes and cheeks stay; the mouth gives way completely to p/b/m, f/v and ch/sh, smile, smirk, frown and
dimple keep two thirds otherwise (less when rounding), and lip lifts, press, roll and jaw wait until he stops.
**Reduced motion**: no head pose or nods, onsets at least 500 ms, no idle expressions.

**The whole face** (`facerig.ts`, each frame on the summed weights): `cheekSquint` is at least 0.6 x the smile, taken before
speech narrows the corners so cheeks don't pump on p/b/m. Heads with the upper-face rig (`corrWorry` present: b7, a12;
[spec 1.4](lipsync-spec.md#14-upper-face-keys-since-head-owyn-b7--a12-owyn-vwb25)) also get the correctives, a blink that
stops at the raised lower lid, wrinkles, and morph normals for the face keys. The GLB has none, so moved skin used to keep its
resting light; `addFaceNormals` computes them at load. Mouth keys get zeros and shade as before, except b16's new lip and
smirk keys. `corrSmileJaw*` (b16) keeps an open smile's corners up; heads without the key ignore it.
`corrSmileShut*` (b17) lifts the whole mouth in a smile with shut lips, not in one fainter than 0.15, an open one or on a sound's lip shape.

Debug (with `?debug=1` or Advanced): `?expr=<id>` loops one (`warm`, `grin`, `considering`, ...; `warm:1.4` plays
stronger than in conversation), `?expr=all` cycles them, `?expr=off` turns expressions off; the Settings menu's Debug
group has a button per expression. These manual controls work even when automatic expressions are off.

The same group has **Owyn: ...** buttons: the 27 expressions held in [his mirror-capture take](../art/mirror-capture.md#debug-presets-from-the-take),
**Owyn: play the take** (all holds in order at the take's pace, quick repeats included, about 90 s) and **Owyn: stop**
(`src/owynpresets.ts`, `owynpresets.json`). They play on any head; keys it lacks are ignored. They are not in the
library, so no trigger or voice command can use them.
### Expressions panel

The scene editor (`?scenedebug=1`) has an **Expressions** section (`src/scenedebug/expressions-panel.ts`) that works on
every head (keys a head lacks are skipped).

| control | does |
| --- | --- |
| mix (0-1.5, per expression) | holds it at that weight (1 = as in use); held ones add up, on top of whatever plays, and the mouth still gives way to speech |
| play | once, with its own onset, hold and release |
| hold at peak, loop | apply to the one played by hand; the next expression takes over |
| level (0-1.5) | the recipe's `level` |
| keys (advanced) | the recipe's weights (0-1) |
| overall | scales the whole expression layer, automatic ones included |
| stop all | clears the mix, hold, loop and overall strength |
| reset tuned values | back to `expressions.json` |
| automatic expressions | the same setting as in the Settings menu |

Mix, overall, hold and loop last for the page view. Levels and weights change the library (`src/expressiontune.ts`), so
automatic expressions use them too, and are saved on the device in localStorage `owyn:expressions`. **Copy tuned
values** gives only what differs from `expressions.json`, and **Import** takes the same JSON (replacing the tuning;
a paste with an unknown name or a value out of range changes nothing):

```json
{"v":1,"expressions":{"warm":{"level":0.9,"weights":{"mouthSmileLeft":0.6}}}}
```

To make tuned values the default, write them into `expressions.json` (a changed measured weight keeps the measurement
under `measured`). Reduced motion keeps the head still and slows onsets; the manual controls still work.

`tools/lipsync/poses.ts` makes clay sheets of single keys or mixes across heads; `tools/lipsync/exprs.ts` makes clay strips and videos and reads them with MediaPipe.

### Face pulls

The head has no face bones: every movement is a shape key. The scene editor's **Face pulls** section
(`src/scenedebug/pulls-panel.ts`) draws 24 of those keys the way bones would look, for the head that is shown: a ball
where the key pulls (the centre of its movement), an arrow for direction and distance at full weight, and a thicker part of the
arrow for what is on right now. Orange = smile and cheeks, blue = brows, purple = eyes and nose, red = lips and jaw.

1. Open `?scenedebug=1&debug=1&head=<name>` (add `&clay=skin` for clay) and unfold **Face pulls**. The light handles hide meanwhile.
2. Drag a ball to move where it pulls, an arrow tip for direction and strength, or use the sliders: up/down, out/in,
   direction, strength, width. "Both sides" mirrors the change. "Hold it at" shows the selected key alone.
3. Play an expression or let it speak: everything uses the changed keys. "Heat" colours the skin by mm moved (red = 10),
   for the selected key or live.
4. **Copy face pulls** gives JSON, **Import pulls** reads it (a bad paste changes nothing). Changes are saved on the device
   per head (localStorage `owyn:facepulls`, version 1) and apply without the editor too, so "reset all pulls" before comparing heads.

```json
{"v":1,"head":"head-owyn-b7","pulls":{"mouthSmileLeft":{"out":5,"turn":-18,"reach":1.2,"strength":1.25}}}
```

`up`/`out` are mm at 60 mm between the eyes, `turn` degrees in the face's surface (+ = more upward), `strength` and
`reach` factors. To make a change permanent, bake it into a new head with `tools/blender/face_pulls.py`
([pipeline](../art/pipeline.md#head-owyn-b9-the-smile-pulls-outward-2026-12-24)). A bake starts from the changes' own head: the baked
head needs none, and the same JSON on top of it would apply twice.

How `src/facepulls.ts` changes a key: it re-weights the key's own per-vertex movement towards the new point and width,
turns it about the smoothed surface normal and scales it, so nothing moves that the key didn't move. The rest follows:

- Keys that don't part the lips (all but `jawOpen`, `mouthUpperUp*`, `mouthLowerDown*`) keep the gap between the lips as it was.
- When `jawOpen` changes, `lipSeal`, `lipTuck` and `lipFlare` take the difference back at the lips, so P/B/M, F/V and
  CH/SH still work. Those three have no handles.
- Skin stays out of the eyeballs; beard, brows and hair cards follow; normals are rebuilt for the keys that have them.

**Presets** (top of the section, `src/pullpresets.ts`) switch between whole sets at once, per head. Built-in
(`src/pullpresets.json`), for head-owyn-b10 and b9 (b11 and b12 have b10's smile keys and take its presets):

| preset | b10 (his values baked in) | b9 |
|---|---|---|
| Owyn | no extra pulls | his pulls of 2026-12-24 |
| b9 default | fitted back to b9's keys (mouthSmile 0.34, mouthUpperUp 0.29, mouthPress 0.02 mm rms) | no extra pulls |
| Video match | fitted to the mouth corners in his video | the same, from b9 |
| Midpoint | halfway between Owyn and Video match, value by value | the same |

**Video match** and **b9 default** are fitted by `npx tsx tools/lipsync/pullfit.ts <b10.glb> <b9.glb> --write` (geometry
only). "save current as", rename, delete and export/import (JSON) keep your own sets in localStorage `owyn:pullpresets`
(version 1); built-in names are taken. Choosing a preset while the face has unsaved changes keeps them as "unsaved
changes". A preset replaces this device's pulls for the head (the same `owyn:facepulls` store), so "Copy face pulls"
copies what is on.

A change takes about 40 ms (Mac, headless Chrome), at most once per frame while dragging. Without changes the head's data is untouched.

## Voice input

- `getUserMedia` with `echoCancellation`, `noiseSuppression`, `autoGainControl`; the worklet averages input samples
  down to 16 kHz and posts 320-sample frames. It is a real file (`vite.config.ts` keeps it out of data: URLs).
- VAD (`src/vad.ts`, `EnergyVad`), one state machine over 20 ms frames with two ways to call a frame speech:
  - **Silero (default)**: [Silero VAD v5](https://github.com/snakers4/silero-vad) (MIT, `public/vad/`, unmodified
    v5.1.2 `silero_vad.onnx`, 2.3 MB, sha256 in `public/vad/NOTICE.txt`) on onnxruntime-web's WASM SIMD build
    (MIT; 14.8 MB, 3.9 MB gzipped, a content-hashed Vite asset), single-threaded (the site isn't cross-origin
    isolated, so no SharedArrayBuffer threads) in a dedicated worker (`src/silero.worker.ts`). All self-hosted: no
    CDN, nothing leaves the device. It loads when hands-free starts; the energy VAD covers the ~0.6 s until it's
    ready. The worker scores 512-sample (32 ms) windows with 64 samples of context and the LSTM state carried over;
    `VoiceInput` holds each frame until its window's probability arrives (~24 ms average lag in Chrome: window fill
    + ~0.7 ms inference + the message hop) so decisions stay in order, and decides on the last probability if more
    than 8 frames wait (a stalled worker). Speech = probability >= `prob` 0.5 to start (>= `negProb` 0.35 to keep
    going), behind a loose energy gate (RMS > 1.5 x the noise floor); 80 ms of it starts an utterance.
  - **Energy (fallback)**: adaptive noise floor; speech when RMS > max(0.012, 3 x noise) for 120 ms. Used with
    `?vad=energy`, `VAD_NEURAL=0`, on the low shading tier (weak device), until Silero is ready, and for good if it
    fails to load, crashes or times out (15 s).
  - **End of speech** (both): 500 ms of non-speech (`VAD_HANGOVER_MS`), or 700 ms (`+ VAD_EXTEND_MS`) when the
    utterance looks unfinished: under 600 ms of speech, or its last 200 ms still at >= 0.8 of its mean loudness.
  - **Barge-in** (while Owyn or a filler is talking, `strict`): his voice leaking past echo cancellation *is* speech
    to Silero, so it needs a confident probability (>= `bargeProb` 0.85) **and** RMS above the strict energy bar
    (2.2x; the noise floor tracks the echo) for `bargeMs` 200 ms, counted leakily (a dip below the bar takes 40 ms
    off rather than restarting). Energy mode: 2.2x threshold for 240 ms.
  - Knobs come from `/api/config` `voice` ([latency](latency.md#tuning-knobs)); on one device, `?vad=energy|silero`,
    `?hangover=`, `?extend=`, `?vadprob=`, `?bargeprob=`, `?bargems=` and `?lead=` override them. `?debug=1` shows
    the VAD in use, the live probability, Silero's load time, inference ms (mean/worst), lag and stale frames.
  - The server's streaming STT endpointing (Flux end of turn, if enabled) may end turns sooner; the client VAD
    still owns barge-in and is the endpoint fallback.
  - Evaluation: `npx tsx tools/vad/eval.ts [--sweep]` (below, Testing).
- `VoiceInput`: 300 ms pre-roll so first syllables survive; at most 12 s per utterance (server cap 15 s); utterances
  under 250 ms of speech are cancelled. `sentSeconds` and `onUtterance(seconds)` count audio sent to STT; the server
  meters it into the spend cap (`stt` usage) and caps it per session.
- Modes: hands-free (default), push-to-talk (hold the panel button or Space), off. No mic (refused or absent) turns
  voice off and opens the panel with the text box. Each utterance starts with `audio.mode` (`ptt` or `handsfree`), so
  with push-to-talk only the release ends the turn, however long the visitor pauses while holding.
- Voice turns pause with the session: if the server closed it for idleness, starting to talk reconnects
  (`SessionClient.wake()`), and the visitor repeats themselves.

## Hidden UI

By default only the head and the guard module's AI-disclosure label (bottom right, always visible, above everything)
are on screen. First run: a breathing ring, "Tap to talk to Owyn", fades out after the tap; Turnstile's
interaction-only widget, when Cloudflare needs one, appears in `#turnstile-host` inside it.

Reveal the panel with any of:
- triple-tap or long-press (700 ms) on the face,
- the invisible 56 px top-right corner hotspot (also keyboard-focusable, labelled "Show controls"),
- the <kbd>`</kbd> key,
- saying "show controls" / "show the controls" / "open the menu" (server-matched; `UI_REVEAL_PHRASES`, and
  `UI_HIDE_PHRASES` for "hide controls"). Up to two leading words are tolerated, because Whisper hears "Owyn, ..." as
  "How in, ...".

Hide with the close button, <kbd>Esc</kbd>, the corner, <kbd>`</kbd>, or "hide controls". The panel holds the text
input, push-to-talk button, stop, mic mode, captions toggle (off by default; captions show the visitor's transcript
and the reply), volume, the Settings menu, [Report a problem](problem-reports.md) (when the server takes reports; not on the kiosk) and About. About ends
with a link to [credits and sources](../CREDITS.md).

## Voice commands

The commands he responds to beyond conversation are one file, [`config/commands.json`](../../config/commands.json):
id, phrases, what it does, `requires` (`camera` = the device has a camera API, `vision` = "what do you see?" works,
`mirror` = it can copy the visitor's face, `reports` = problems can be told to him, `remember` = the browser can keep a name, `kiosk` / `notKiosk`) and the fixed lines he says. `shared/command-registry.ts` reads it for the server's matching
([session-protocol.md](session-protocol.md#voice-commands)) and for About's "Voice commands" list, which shows only what
works on this device. "Help" answers with a spoken summary and the list on screen, and the changes to his looks, room
and tricks are catalogued in [voice-commands.md](voice-commands.md).

- **Eye contact** ("look at me", "make eye contact", "look me in the eyes"): the camera comes on as below if needed,
  then he calibrates ([Calibration by voice](#camera-look-at-srccamera)). On a kiosk without `?kioskcal=1`, "look at me" only turns the camera on.
- **Camera on** ("turn on your camera", "can you see me"): if the browser has already granted the camera
  it starts at once; otherwise an "Allow camera" button appears (`#camera-offer`, dismissable) and he says to tap it,
  because a spoken command is no user gesture and iOS Safari and some Chrome setups refuse or drop the permission
  prompt without one. The tap opens the browser's own prompt; the "camera on" light and refusal help are as for the
  toggle.
- **Mirror me** ("copy me", "mirror me", "stop copying"): [mirror mode](#mirror-mode), with the camera coming on as above.
- **Camera off** ("turn off the camera", "stop looking"): at once. Not on the kiosk.
- **Remember me** ("remember me, I'm Sam", "forget me"): [below](#remember-me). Not on the kiosk.
- **Report a problem** ("report a bug"): the steps are the server's ([by voice](problem-reports.md#by-voice)). The page sends its technical details
  when one starts, and opens the form with the text in it when asked (`reportStatus` in `src/App.ts`).
- **Help** ("help", "what can I say?"): [voice-commands.md](voice-commands.md#help).
- **Looks and tricks** (hair, beard, horn, clown paint, wind, framing, faces, "back to normal"):
  [the catalogue](voice-commands.md#catalogue); `src/voice-looks.ts` holds them for the page view.
- **Rooms** ("take me to the hangar", "let's go to the study", "next room", "under the bridge", "back to plain")
  and **what he wears** ("put on the suit", "dress as a clown", "take off the tie", "put your sunglasses on"), see
  below.

### Remember me

A visitor can have their name kept, with no biometrics ([vision-spec.md, section 7](vision-spec.md#on-the-web-remember-me-and-on-device-recognition), K9).

- **Ways in:** "remember me, I'm Sam" (said or typed; also "my name is Sam, remember me") or the panel's "Remember me" box.
  "Remember me" alone gets "say: remember me, I'm, and then your first name". A name is up to three words of letters, 40
  characters (`shared/remember.ts`). The server matches the request, puts the name through moderation and sends
  `ui.command remember_me` ([session protocol](session-protocol.md#voice-commands)); the box stores it directly.
- **What is kept:** `localStorage['owyn:me'] = {v: 1, name, since}` in that browser only (`src/remember.ts`), for 12 months
  from the day it was given. It is not in the settings store, "copy URL" or a problem report's details.
- **Next visit:** when they tap "Tap to talk to Owyn", the page sends `text.input` "Hi, I'm Sam.", an ordinary turn (limits
  and moderation as usual), so he greets them. If they start by typing or "Show Owyn", nothing is added. A reconnect
  within the visit doesn't repeat it.
- **Ways out:** "forget me", the panel's "Forget me", clearing site data, or 12 months. Forgetting doesn't take the name
  out of the conversation already under way, or out of what ElevenLabs keeps of what he has said aloud.
- **Kiosk:** nothing is read, kept or offered; "remember me" there is ordinary talk, and the guardrails say he has no
  memory of earlier visits. Where storage is blocked it isn't offered either.
- **A name is only a claim.** It unlocks nothing and the guardrails stop him recalling anything else. It has no entry in
  the settings registry on purpose: a URL parameter or "copy URL" must never carry a name.

### Rooms and outfits by voice

`shared/scene-commands.ts` builds the names from the catalogues, so a new room in `config/rooms.json` or a new item in
`config/wardrobe.json` is heard without code: its id, and the start of its label. Verbs, synonyms, bare names that are
a command on their own ("Rembrandt") and the lines he says are `scenes` and `lines` in `config/commands.json`. The
whole utterance must be a verb and a name, so "have you been to a circus?" or "do you wear sunglasses?" are talk. A new
room also needs a built-in preset that shows it (`presetForRoom` in `preset.ts`; a test checks each room has one).

The server sends `ui.command scene` with the change and says the line at once, which covers the room's files loading
(they are fetched when first asked for). The page applies the room's preset (keeping the camera-lit environment as
it is), [faded over](#changes-of-clothes-and-room-srccurtaints), and reports the new scene and outfit, so his manner follows
([outfit and scene](session-protocol.md#outfit-and-scene)). A new room brings its own clothes; clothes asked for by
voice last until the next room change and are never saved. A choice made in the settings or the URL still wins. If a
room doesn't load, the old scene and clothes come back and he says so (`scene.failed`). Every quality tier gets every
room. "Back to normal" restores the room he was in before the first one asked for, and drops every change asked for by
voice. On the kiosk this is off by default; `?kioskscenes=1` opts in (or enable it in settings). When off, help and
About omit these commands. A kiosk change lasts until the page reloads. Ordinary web visitors can still use them.

## Settings (`src/settings/`)

Every URL parameter the client understands is one typed entry in `src/settings/registry.ts` (key, URL name(s), type:
bool / number with range and step / enum / string, default, group, label, help, `apply: live | reload`, `public`,
`debugOnly`, `devOnly`). The full generated table is [settings.md](settings.md) (`npx tsx scripts/settings-doc.ts`;
a unit test fails if it is stale). Code reads settings only through `settings()` (`store.ts`), never `location.search`.

- **Precedence**: URL parameter > saved on this device > default (`null` = "auto": the module default, or the
  server's `/api/config` value). Existing links and kiosk URLs keep working. Invalid values are ignored; numbers are
  clamped. `store.params()` gives the effective non-default values in URL form for the module parsers
  (`cameraConfigFrom`, `attractConfigFrom`, `presetSource`, `kioskAgentFrom`, `lipSyncOptions`).
- **Persistence**: `localStorage['owyn:settings'] = { v: 1, values, advanced }`, setting values only (no personal
  data); another version is ignored; the old `owyn.settings` (captions, mode, volume) is migrated once. Values equal
  to the default are not stored.
- **Menu** (`menu.ts`, panel > Settings; with `?debug=1` also the overlay's "settings" button): one collapsible
  section per group, toggles / sliders with their value ("auto (850 ms)" shows the live value) / selects, help text,
  "on reload" and "from URL" badges, a Reload bar after reload-only changes, per-group reset, Reset all, and "Copy
  URL with these settings" (for the kiosk). 44 px touch targets, labelled controls, `role=switch`, keyboard order.
- **Visibility**: visitors see only `public` settings (mic, captions, volume, the View group, motion, quality); the
  rest appear with `?debug=1` or the "Advanced settings" switch at the bottom of the menu (no secret: it only reveals
  tuning). `debugOnly` settings (lip-sync, tone, shading features) take effect only with debug or Advanced on, as
  before. The AI disclosure is outside the panel and always visible.
- **View group** (public, live): Orbit (`avatar.setOrbit`: attaches or detaches the drag / wheel / keyboard handlers;
  off eases yaw, pitch and zoom back to the front), Spin in °/s (`avatar.setSpin`, 0 = off), a "Reset view" button
  (`avatar.resetView`, menu `actions`) and Head model (see [Head models](#head-models-apimodels)). While orbit is on,
  pointer gaze pauses during a drag, a long-press doesn't open the panel (a press starts a drag; triple-tap, the
  corner and the ` key still do), a drag never counts as a tap, and the orbit keys (+ - 0 arrows) are ignored while
  typing or while focus is in the Settings menu. The neck pivot is measured from the actual posed head geometry,
  not conservative morph-target bounds; normal portrait framing is unchanged. `window.__owynView()` returns the
  orbit state and loaded head (for checks). Whole-head review screenshots use a separate fitted camera
  ([likeness tests](../art/likeness-tests.md#orbit-review-shots)).
- **Live vs reload**: live = voice/VAD timings and VAD kind, lead, lip-sync, filler thresholds (0 = off), camera
  FOV/position/mirror/face width (`CameraGaze.setConfig`), attract on/off and tuning, camera debug, scene editor,
  captions, volume, mic, motion, orbit, spin, head model. Everything else (quality, shading, clay, debug overlay,
  camera fps, scale, screen size, camera light, scene presets, kiosk) applies on reload.

## Scene and performance

- Renderer: WebGPU where the browser has it, else WebGL ([WebGPU port](#webgpu-port-srctsl)), alpha (the background is a CSS radial gradient + vignette, warm near-black for an installation),
  sRGB output, pixel ratio capped at 2 (1.5 on touch devices, 1.25 at the low tier). While long hair is on screen it is at most 1.5
  (1.25 on touch devices), reached in steps of 1/8 every 0.12 s as the hair grows and left the same way when it is trimmed
  (`ratioStepper`, [`src/tier-guard.ts`](../../src/tier-guard.ts); owyn-9ah.188). Lighting and tone mapping
  depend on the shading model (`src/lighting.ts`, see [Skin shading and lighting](#skin-shading-and-lighting)).
- Framing (`avatar.ts onResize`) is in units of the distance between the eyes (the mesh includes neck and crown, so
  its bounding box is no guide): landscape fits from just under the chin to the upper forehead; portrait fits cheek
  to cheek, edge to edge. A 28° lens keeps the face undistorted. The camera sits at eye height.
- The head hangs from a neck pivot; eye nodes (`eye-L`, `eye-R`) rotate for gaze alongside the eyeLook* keys.
- Live head (a9): 3.4 MB GLB, 67 morph targets, ~45k scalp-hair triangles plus facial hair and beard shells; frame
  rates on the dev Mac are in [DECISIONS](../DECISIONS.md) (2026-12-23, hair). Not yet measured on phones. Rendering
  stops while the tab is hidden (`setAnimationLoop`).
- Not every call of the browser's draws: where the device can't keep up he is drawn at every second refresh, evenly, and all movement goes by
  `frameTime()` ([Frame pacing](performance.md#frame-pacing)). Use that, not `performance.now()`, for anything that moves.

### Styles (`src/style-control.ts`)

A [style](style-shaders.md) is a look over the finished picture, head and room, behind the `styles` setting (off by default;
`?styles=1`): switched off, none is ever on. With none on, nothing extra is drawn or
loaded. With one on, after the scene is rendered the canvas is copied back (`copyFramebufferToTexture`) and redrawn by
the style's passes, so MSAA, see-through blending and the untoned room background stay as they are. Where the canvas is
see-through the pass puts the CSS backdrop's gradient under him first.

- **Face mask:** soft ellipses over the face, eyes and mouth, projected from the eyes each frame; styles go lightly there.
- **Fade:** out 0.3 s, in 0.4 s (0.12 s with reduced motion), mixed in the shader; one style to another goes through the
  plain picture.
- **Frame-time guard:** a 120-frame average under 45 fps and 15 % under the rate before steps the style down (full, a
  reduced version, colours only, off with a note); a step that makes nothing faster means a capped frame rate, and the
  full style comes back. The quality tier's own watcher waits meanwhile. Asking for a style again retries.
- Captions and the rest of the page are above the canvas and untouched.

### Wardrobe (`src/wardrobe.ts`, `src/wear.ts`)

Each room dresses him, and `?outfit=`, `?hat=`, `?glasses=`, `?wig=` or the scene editor choose otherwise; changes apply
live, including a room change in the editor. Garments need the body (below); with it switched off only hats, glasses and wigs show.
What there is, how the pieces are built and how hair is hidden under hats: [wardrobe](../art/wardrobe.md).

**Cloth** (`src/cloth.ts`, `config/cloth.json`; `?cloth=0` turns it off; on by default on the high and middle tiers): after
everything has moved the bones, the loose parts of a garment (hems, coat skirts, scarf ends, the tie) are simulated on a coarse
cage whose points are bones of the garment's own. Standing or seated (the seat's top holds it), wider than `bust`, not on the
low tier; a frame-time guard drops it where it costs too much. The suit's two collars are stiff cloth of their own
(`src/collar.ts`, `config/collar.json`), in any framing. How it works and what it costs: [cloth](../art/cloth.md).

### Changes of clothes and room (`src/curtain.ts`)

A change of clothes, hats, glasses or wig, and a room asked for by voice (with "back to normal"), is faded over: the
canvas's CSS opacity goes out in 0.3 s and back in 0.4 s (0.12 s each way with reduced motion). The compositor runs it,
so the render loop, lip-sync and audio go on. Everything is loaded first (`preloadWear`, `SceneRuntime.preload`), and the
swap, its shader compile and the fabric weaves happen while nothing shows, so a long frame there isn't seen.
He is shown again only once the new picture is on the canvas (`onScreen` in `src/avatar.ts`, owyn-59p): every shader
built (`compileAsync`, at most 5 s), the weaves there, a frame of it drawn and the graphics chip done with that frame
(`onSubmittedWorkDone`, or a fence on WebGL; at most 3 s). Nothing is drawn in between. What goes
with the clothes (the clown's paint) is put on with them. The first clothes, a change of framing, a room picked in the
scene editor and a `?scene=` at startup are not faded. A swap that hangs shows him again after 10 s (`LIMIT_MS`).

Measured 2026-12-31 (owyn-dp4; Chrome, Intel UHD 630, high tier at 900 px and mid tier in a phone-sized viewport): no
frame over 34 ms while anything was visibly fading; the swap itself took 0.2-0.7 s, unseen.

Until owyn-59p the wait for shaders gave up after 2 s and two frames counted as drawn whether or not anything had been, so on
Owyn's iPhone the old room faded back in and then jumped. `npx tsx scripts/check-webgpu.ts <url> <dir> fade` films a
phone-sized page through changes of room (`SLOW`: times slower the processor, `PIPELINE`: ms added to each WebGPU
pipeline) and says how long the old picture showed after the fade-in began. Dev Mac, 2026-12-31, WebGPU, 4x slower, 1.5 s
a pipeline, before / after: circus 447 / 0 ms, study to default 449 / 0 ms; he is hidden for 4.4 / 6.3 s and 2.5 / 3.0 s.
At full speed with 0.1 s a pipeline: 0 / 0 ms, hidden 1.1-1.6 / 1.2-1.7 s. Building the next room's shaders before the
fade-out would shorten that (owyn-36z).

### Body (`src/body.ts`)

Neck, arms with hands, and a T-shirt to the hips (legs: [framing](#framing)) under the head ([body spec](../art/body-spec.md#16-arms-and-hands-as-built)). On by default in
every scene; the "Upper body" setting or `?body=0` turns it off (the URL wins over the saved choice), which the checks
that measure the head alone use. The choice applies on reload. With it on:

- The `head` mesh becomes a `SkinnedMesh` before hair and eyes attach to it. Its head bone sits in the pivot, so all points fixed to it move exactly as
  without a body. The face keys fade out at the neck's cut edge (`stillRing`).
- After the head, `/models/body.glb` is fetched once and joined (`joinBody`): moved onto the head's 54-point edge, each neck point given its share of the
  head's movement (0 under the collar, 1 at the beard), the same place, weights and normal on both sides of the edge. The neck bone takes 40 % of the turn.
- `poseBody` runs after the pivot is set. Orbit and spin turn the whole body; gaze, nods and expressions only the head.
- Shading: the head is baked alone as before; `bakeBody` (`src/skin.ts`) has its own grid. The neck uses the skin shader with the colours along the
  head's edge, read from its skin image on the device. With a body, the key's shadow camera covers what the framing
  shows of him: an upright cylinder about the neck's axis, down to 480 (bust), 720 (waist) or 1,250 face mm below the eyes, or
  the floor (`SHADOWED` in `src/avatar.ts`, `fitShadowCamera` in `src/lighting.ts`). It changes with the head, the outfit's
  floor and the framing, never per frame, so shadows don't swim, and it leaves the light where the scene put it. Without a
  body it is fitted to the head as before.
- Mid and low draw fewer triangles of the body and garments (`src/lod.ts`, [body spec](../art/body-spec.md#levels-of-detail)).
- The hands (from half way down the forearm) are a mesh per quality tier (`hands`, `hands-mid`, `hands-low`); the tier's one
  is shown, in his skin colour with nails and knuckle creases from the build (`_tint`).
- A missing file, or a head with another neck edge, leaves the page as it is without a body; `body` in the debug overlay says `on`, `none` or `off`.
- `window.__owynPose(keys, {yaw, zoom, turn, nod})` (`?debug=1`) holds a pose: `turn` and `nod` move only the head, breathing stops.

### Framing

**View > Framing** (`?framing=bust|waist|knees|full|life`, default `bust`, on the kiosk `life`; changes apply live):

| Value | Shows (face mm from the eyes) | At least as wide as |
| --- | --- | --- |
| `bust` | the face, as ever | |
| `waist` | 170 above to 655 below | 660 |
| `knees` | 185 above to 1,190 below | 700 |
| `full` | 200 above to 75 below the floor | 700 |
| `life` | life size on a screen `screenheight` cm high (auto 144, a 65-inch screen on its side): the floor at the lower edge where all of him fits, else 180 above at the upper one | the screen's |

The bottom stays put, so a tall screen gets headroom. Wider than `bust`, the arms move and the outfit's
[trousers and shoes](../art/wardrobe.md#below-the-waist) are fetched and shown (`?body=0` leaves all of it out).
They hang on a second small skeleton (`src/legs.ts`: `LegRig`), which shifts his weight, with small steps and heel lifts and the planted feet held still
(`Stance`) and draws the contact shadow ([body spec](../art/body-spec.md#17-legs-and-feet-as-built)). Trousers are drafted
twice (`_hi`, `_lo`), chosen by the quality tier.

In a [room](#rooms) with his feet in the picture, the whole set is moved so its floor (`floor` in `config/rooms.json`) is under
his soles: he stands, where in closer framings the set is placed as for a seated man. Every set is built for both: its
floor (from just in front of where he stands, `FRONT` in `rooms.py`), side walls and the furniture's legs are modelled and
baked, so the page draws nothing of its own.

### Scene poses (`src/pose.ts`, `config/poses.json`)

How he stands in each scene ([options and choices](../art/scene-poses.md)). The entry named after the room is used, else
`default`; `?pose=<name>|off` overrides it (View > Pose). **His eyes never move**: the camera, gaze and lip-sync are the
same in every pose.

| Field | Does |
| --- | --- |
| `clip` | the clips under it and how much of them ([motion from clips](#motion-from-clips-srcmotionts-srcclipsts-srcrigts)) |
| `turn`, `pitch`, `roll` | the whole body, leaning, about the neck, under a head that keeps facing the visitor |
| `spine`, `hips` | the chest turned, pitched and rolled against the hips; the hips moved, tipped and turned over the feet |
| `shift`, `life` | how much his weight shifts with planted feet (0 seated, else 0.6), and how much the trunk moves by itself (1) |
| `nod`, `tip` | added to the head |
| `feet` | planted where given; without, they stand as the clip has them and step now and then (`src/legs.ts`). With `toe` a foot hangs in the air (a crossed leg), its `knee` pointing where told, and bobs a little |
| `seated` | he sits: no weight shifts, and his hems lie over his lap |
| `eye` | metres from the floor to the eyes where he isn't standing: the floor, set and shadows come up to him. With `seated`, the hems of shirts, jackets and the state coat's skirts go with the trousers where they lie on them, else with his thighs ([hems](../art/wardrobe.md#below-the-waist); `bust` leaves them) |
| `listen` | degrees he leans forward while the visitor talks |
| `lift` | metres he stands above the set's floor, on a dais among the props (royal): the set is that much lower and `full` shows more below his feet |
| `rests` | pairs of hand places (the file's `hands`, or `clip`: as the clip has that hand), changed every 18-43 s; a place with a `contact` is counted from that point of a prop, and its elbow rests on the one `lean` names (`placed`); a place's `on` says what the hand stays with: the `set`, his `hips`, `loose`, else his chest; with `follow` (0..1) the hand keeps its place but its elbow goes with his chest, takes some of the clip's elbow and drifts a little (the hand on the thigh in the music studio) |
| `held` | hands no gesture takes |
| `gesture` | size of the gestures |
| `props`, `rub` | contact props (`src/props.ts`, mostly built from code: the bridge's drum with its fire, the royal throne, its dais and regalia (`src/regalia.ts`) and dog (`src/dog.ts`), the study's armchair, the music studio's stool and desk, the painter's easel, and his plane; the plane, the dog and the desk's mixing console are loaded from `public/scenes/props/`); a prop with `hand` follows that hand's joints (the brush runs through the closed hand, the palette is fitted under the thumb and over the fingers) and its `grip` holds those fingers curled through any gesture; props name [contact points](../art/scene-poses.md#props-and-contact-points-as-built-owyn-wkk68) for the pose, sharp on the pose's floor, shown wider than `bust` (the plane, which was part of the set, in `bust` too); `rub` warms his hands, only while they are together (`rubbed`) |
| `sway`, `bounce`, `bow` | slow settling of the trunk, rising on the heels, a bow when the [horn](#clown-horn) honks |

The trunk moves over every pose ([below](#the-trunk-srctorsots)). In `bust` only the trunk and head part applies. Reduced motion and posed tests hold the pose still. No protocol or server change.
`npx tsx tools/body/poses.ts <dev server> <out dir> <scene ...>` makes clay stills and a video of each.

### The trunk (`src/torso.ts`)

Per frame, in this order: the body is placed (`placeBody`), hips and legs stand (`src/legs.ts`), `TrunkLife` works out how the
chest is held (breath, settling, against the hips, with the head and hands), `TorsoRig` shares that along the three spine
bones, and `poseNeck` puts the head on top. Then the arms, whose hands on the set or in a pocket are taken into the moving
chest's space (`anchored`). What moves and by how much: [body spec](../art/body-spec.md#19-the-trunk-in-motion-as-built).

### Arms, hands and gestures (`src/arms.ts`, `src/gesture.ts`)

The arms move when the [framing](#framing) is wider than `bust`; in `bust` they hang as modelled.

- **`ArmRig`** (`src/arms.ts`): the body's clavicle, upper arm (and its half-turn helper), forearm, wrist twist, hand and 15 finger bones per side.
  The clavicle rises and reaches with the arm ([body spec](../art/body-spec.md#18-rig-and-shoulders-in-motion-as-built)).
  Two-bone IK places the wrist, the elbow hanging down, out and back, as far out as the pose's `flare` says (wide for open
  gestures, so the arms don't look stuck to his sides); the hand's direction and palm are set with the forearm
  taking part of the twist, and the wrist takes only part of the bend asked for (never more than about 35 degrees, or 70 pressed on a prop). Fingers curl from named hand shapes. Hands and elbows are kept in front
  of the trunk (a depth map of the shirt, with room for clothes) and the two wrists apart.
  So that an arm never trembles, nothing in it switches: the trunk's depth is read between the map's cells, the elbow's way out and
  the push off the trunk are eased over time (`solve(pose, dt)`; without a time, as in tests, at once), and an arm reaching for
  something at its full length straightens ever more slowly (`stretched`), because a nearly straight elbow swings on a millimetre.
- **`Gestures`** (`src/gesture.ts`): pure, with randomness injected. It reads the same viseme track the mouth plays
  (`SpeechPlayer.speech()`; it runs ahead of the sound) and cuts it into phrases at pauses, with their stressed syllables.
  Most phrases get a gesture, its stroke on the first stress, small beats on later ones; the hands go down in longer pauses.
  The reply's text (`reply.text.delta`, matched to the track by counting syllables) suggests the kind: counting on fingers for
  lists, a shrug for not knowing, a hand to the chest for "I", out to the visitor for "you", weighing for "but", a wave for a
  greeting; otherwise offers, open palms, beats, chops and pinches. Never the same twice in a row.
- Poses are followed with critically damped springs. While the visitor talks the hands stay where they rest;
  between turns they rest, now and then differently. A stressed syllable also dips the chest and shoulders (`accent`). Fillers get no gestures. **Reduced motion:** the hands stay clasped.
  `setPose` (tests) keeps them still. Fingers are never quite still, but laid on something they move a fifth as much.
- No protocol change: everything comes from messages the client already gets.

`?debug=1` shows the gesture (`hands …`) and exposes it (`__owynGestures.force = { gesture: 'count', count: 2 }`).
Clay pictures and videos: `npx tsx tools/body/gestures.ts <dev server> <folder> [name | video]`.

### Motion from clips (`src/motion.ts`, `src/clips.ts`, `src/rig.ts`)

Quaternius's CC0 clips are the base of how he stands, sits and talks (owyn-wkk.67); weight, breath, gestures, gaze and
lip-sync are laid over them.

```mermaid
flowchart LR
  Z[UAL1, UAL2 GLBs on the share] -->|tools/body/motion.ts: retarget| J[public/anims/motion.json]
  J --> L[MotionLayer: idle clip, over to the talking clip while he speaks]
  P[config/poses.json: clip, spine, hips, feet, hands] --> L
  L -->|pelvis, spine attitudes| T[TorsoRig + TrunkLife]
  L -->|collarbones| A[ArmRig]
  L -->|wrists, elbows, fingers| G[Gestures] --> A
  C[contact points of the props] --> G
  T --> A
```

- **The file** holds eight clips (`stand`, `talk`, `sit`, `sit-talk`, `torch`, `rail`, `fold`, `phone`) already on this
  skeleton: 12 bones and the hips' path at 20 frames a second in 16-bit numbers, one set of finger curls and the feet's
  places per clip. 44 KB, 17 KB gzipped, fetched once, with the body. If it doesn't load, he moves by the rules alone.
- **A pose's `clip`** names the silent and the talking clip and how much to take: `posture` (how the clip holds the trunk,
  0 to 1: the library's hero stoops), `size` (how far it moves off its average), `arms` (its resting arms against hanging
  loose), `stride` (how far apart it puts the feet).
- **No visible loop:** clips last 1.3 to 2.9 s, so pace (0.6 to 1 times) and strength (0.7 to 1.35 times) wander, and the
  trunk's own settling, weight shifts and breath run on other clocks.
- **Eyes stay put:** the hips are placed so that the neck is where it is without a pose (`TorsoRig.under`), and the floor
  under a standing man follows.
- **Arms:** the clip's arm is read as a wrist, a hand direction and an elbow direction (`ArmRig.read`), the form gestures
  and contacts have, so all three blend. Talking, each free hand comes and goes between its rest and the talking clip;
  a gesture takes it over altogether.
- **Skeleton:** Mixamo's names and hierarchy (`mixamorig:Hips`, `Spine`, ...); the code calls bones by short names
  (`upperarmL`), and `src/rig.ts` holds the table.
- **Retargeting** (`retarget`): each bone takes the source's turn away from its own rest, after being laid the way the
  source's bone lies at rest (a T-pose's arm against ours hanging). Mixamo names and Unreal-style names are known.

`npx tsx tools/body/motion.ts <UAL1_Standard.glb> <UAL2_Standard.glb>` writes the file again and prints each clip's
posture in degrees; the packs are `source/anims/ual1.zip` and `ual2.zip` on the share.

`?clip=<name>` (Advanced setting, off by default) plays `public/anims/<name>.glb` or `<name>.fbx` in place of the scene's
clips. **Trying a Mixamo clip:** download it from mixamo.com as FBX, "Without Skin", "In Place" where offered; put it in
`public/anims/` and open `?framing=waist&clip=<name>.fbx`. Adobe lets you use Mixamo clips royalty free, also
commercially, but not hand out the files themselves: keep them out of this repository (`.gitignore` covers
`public/anims/*.fbx`). Everything shipped there is CC0 ([notice](../../public/anims/NOTICE)).

## Gaze API

`avatar.lookAt(target: {x, y, z} | null)` takes a world point in the head's space (metres, +z toward the viewer;
`null` = the viewer, i.e. the camera). `gaze.ts` splits the angle: the head takes 40% (max 25° yaw, 15° pitch,
eased), the eyes the rest (max 30° / 22°) in saccades: they hold until the error passes 1.5°, then jump. Today the
pointer drives it through `avatar.screenToWorld(ndcX, ndcY)` (a point on the viewer's plane), returning to eye contact
after 2.5 s. When the camera is on and sees someone, the camera look-at drives it instead (pointer moves are ignored
while it has a target).

## Mirror mode

He copies the visitor's face (`src/camera/mirror.ts`, owyn-5v7.34). Off by default; turned on by the "Mirror me"
setting, `?mirror=1`, the scene editor's Expressions section, or [by voice](#voice-commands) ("copy me", "stop
copying"). It lasts for the page view only (a `session` setting, never saved), starts the camera if needed (the usual
notice and red dot), and turning the camera off ends it. On a kiosk, voice works only with `?kioskmirror=1`;
`?mirror=1` in the kiosk's address also turns it on.

- **Source**: the Face Landmarker that already runs in the camera worker, asked for blendshapes and the face's
  transform while mirroring, on the person he is looking at (else the closest). One face: it searches for one only.
- **As in a mirror**: left and right are swapped (the visitor's left smile is on his right), as are head turn and
  tilt; `?camflip=0` (an image that is already mirrored) does neither.
- **Kept in his likeness** (`LIMITS`, `HEAD_LIMITS`): per key, what a resting face reads is taken off, then a gain and
  a ceiling; the head copies at most 15° of turn, 10° of nod and 11° of tilt, with the eyes staying on the visitor.
  The nod is measured from where the chin sits at ease (a camera above or below the face), which follows slowly. Gaze
  keys (`eyeLook*`) are not copied; lids only for a clear blink or wink, over his own blinks.
- **Smoothing and speech**: eased (~90 ms, blinks ~35 ms), released 0.8 s after the face is lost. While he talks only
  the mouth corners are copied (brows and eyes still are); it layers like a library expression, so lip-sync wins over
  the mouth. **Reduced motion**: the face is copied, the head is not.
- **Cost**: the landmarker runs at up to the detection rate, and at most half the time on a slow device, so finding
  faces keeps going. Headless Chrome on a busy dev Mac: 70-130 ms a pass in the worker, detection 11 fps or more. Not
  measured on phones.
- **Privacy**: blendshapes and head angles go from the worker to the page and no further; nothing is sent, stored or
  logged. The server only learns that the command was said.
- **Check**: `npx tsx scripts/check-mirror.ts [url] [outDir]` plays clay renders of his own head to the page as its
  camera. MediaPipe reads little of one-sided mouth shapes on clay; the wink and the head turns show the mirroring.
- **How well it copies**: `tools/mirror/run.ts` plays a recorded take to the page and scores tracker, mapping and face for each expression.
  Brows and puckers copy well, smirks and smiles weakly; sneers, cheek puffs and jaw moves aren't read at all:
  [mirror-capture.md](../art/mirror-capture.md).

## Camera look-at (`src/camera/`)

The face looks at the people in front of the screen. **Off by default**; it starts only after an explicit choice:
the "Camera (look at me)" toggle in the hidden panel (not remembered between visits), [by voice](#voice-commands), or
`?camera=1` in the URL (the installation's kiosk URL). With `?camera=1`, `CameraGaze.autoStart()` asks the Permissions API first: `granted` starts
at once (the kiosk, after the permission was given once); `prompt` waits for the first user gesture (the first-run
tap), because iOS Safari and some Chrome setups refuse or drop `getUserMedia` without one; `denied` goes straight to
the help text; browsers that don't know the `camera` permission name try once and fall back to the gesture. While it is on, a red
"camera on" dot sits inside the AI-disclosure label (`showCameraOn` in `src/guard/disclosure.ts`), which stays
visible. A refused camera shows browser-specific help (`cameraHelp` in `debug-math.ts`: Chrome's site-settings icon,
Safari's Settings for owyn.ai, iOS's "aA" > Website Settings) as a toast and a note under the panel toggle, and
leaves pointer gaze as it was; a missing camera shows a short toast.

```mermaid
flowchart LR
  cam[getUserMedia video 640x480] --> vid[hidden video]
  vid -->|createImageBitmap 320 px, <= 12 fps| w[detector.worker.ts: BlazeFace short range, WASM CPU]
  w -->|face boxes only| tr[FaceTracker: ids + One Euro]
  vid -->|2+ faces: 480 px, <= 8/s| lm[same worker: Face Landmarker, up to 3 faces]
  lm -->|centre + mouth openness per face| spk[SpeakerEstimator]
  vad[VAD: hearing] --> spk
  tr --> spk
  spk --> pol
  tr --> pol[AttentionPolicy]
  tr -->|people facing the screen| hint[presence hint to the server]
  st[conversation state] --> pol
  pol --> map[faceToScreenSpace / screenToHead]
  map --> look[avatar.lookAt]
```

- **Detector**: MediaPipe Tasks Vision `FaceDetector` (`@mediapipe/tasks-vision` 0.10.21, Apache-2.0) with the
  BlazeFace short-range model (`public/camera/blaze_face_short_range.tflite`, 230 KB, Apache-2.0 per its model card;
  good to ~2 m). Pinned to 0.10.21 on purpose: 1.x adds a usage logger that posts to `odml.pa.googleapis.com`. The
  WASM (`vision_wasm_internal.{js,wasm}`, SIMD build only: 9.6 MB, 3.0 MB gzip) is copied from `node_modules` to
  `/camera/wasm/` by a plugin in `vite.config.ts`; the worker (136 KB) and these files load only when the camera is
  turned on. Browsers without WASM SIMD (Safari < 16.4) fail to start it and keep pointer gaze. Boxes are enough for
  gaze; landmarks are only used for mouth movement with several people (below).
- **Active speaker** (`speaker.ts`, owyn-5v7.2): with 2+ faces in view, at most `?cammouth=` (8) frames a second are
  sent at 480 px with `mouths: true`, and the worker also runs the MediaPipe **Face Landmarker**
  (`public/camera/face_landmarker.task`, 3.7 MB, Apache-2.0, loaded on first use only, up to 3 faces). Only a face
  centre and one number per face come back: mouth openness, the inner-lip gap (landmarks 13-14) over face height
  (10-152); no landmarks, no blendshapes (those come back only in [mirror mode](#mirror-mode)). The estimator correlates that with the VAD (one mic, so over time):
  activity = the openness spread over 0.6 s; evidence rises when a mouth moves while the VAD hears speech, falls when
  it is still during speech or moves in silence (chewing, a silent laugh); score = evidence / 2 + activity during
  speech; a new speaker must lead for `?spkswitch=` (250 ms). Without mouth data (one face, `cammouth=0`, model
  loading or failed) it falls back to the closest face. Synthetic accuracy (`src/test/multi-person.test.ts`):
  2 people taking turns 93.5% of settled speech frames, median switch 0.62 s from the turn's start (VAD onset
  included); 3 people with silent laughs/chewing 96.5%, 0.57 s; 2 people at 4 samples/s 94.6%. Cost: nothing with
  one face; with 2+, a 480 px bitmap and one landmarker pass at <= 8/s (shown as "mouths N ms" in the debug window).
- **Worker**: a module worker; MediaPipe's loader needs `importScripts`, which module workers lack, so the worker
  polyfills it with a same-origin synchronous fetch. It also blocks any off-origin `fetch`/XHR.
- **Rate**: at most `maxFps` (12) detections a second, one frame in flight; if a round trip takes more than 70% of the
  interval the interval grows by 25% (to at most 250 ms) and shrinks back slowly. Paused while the tab is hidden
  (rendering stops too); turning the camera off stops the tracks.
- **Mapping** (`mapping.ts`): a pinhole model. Distance = face width (16 cm) / (box width x 2 tan(hfov/2)); the box
  centre (eyes at 40% of its height) gives the direction; the camera offset from the screen centre is added. That
  point (metres, relative to the screen centre, +z toward the viewer) is taken relative to where the avatar's **eyes
  are drawn on the physical screen** and placed around the avatar's "straight at you" point
  (`avatar.screenToWorld(0, 0)`), so someone straight out from the drawn eyes gets eye contact.
- **Eyes on screen** (`eyesOnScreen`, `cssPxPerMetre` in `mapping.ts`): the eye midpoint is projected to page pixels
  (`avatar.eyesInPage()`), then `window.screenX/screenY` and the browser chrome (`outerHeight - innerHeight` above the
  page, half of `outerWidth - innerWidth` at each side) give screen pixels, and the offset from `screen.width/height`
  centre is turned into metres with `?camscreencm=` (visible screen width) or `?camdpi=` (physical pixels per inch;
  divided by `devicePixelRatio`), else 96 CSS px per inch. Updated 4 times a second, so moving the window is followed.
  **Limits**: browsers expose neither the physical screen size nor where the webcam is, multi-monitor `screenX` is
  relative to the primary display, and the chrome split is a guess; calibration absorbs what's left.
- **Calibration** (`calibration.ts`, `calibrate-flow.ts`): "Calibrate: look at Owyn's eyes and click" (panel and
  debug window) averages the target face over 1 s (camera-relative) and solves the camera offset x/y so that face is
  straight out from the drawn eyes (z is kept; no yaw/pitch, which a centred laptop/monitor webcam rarely needs). An
  optional 2-point step (face in line with the window's left edge, then right edge) fits the metric scale: lateral
  positions from a box don't depend on the FOV (x = n * faceWidth / 2w), so what it fits is the assumed face width
  (`?camface=`), which also scales distance; the residual (degrees each edge sample lands off its edge) is shown.
  Stored per device in `localStorage` (`owyn.camera.calibration`); `?camx=`/`?camy=` in the URL win over it.
- **Calibration by voice** (`calibrateByVoice` in `App.ts`,
  `Calibrator.eyeContactChecked`): the server has him say "look right into my eyes"; once he has finished (and any
  permission tap is done) and after a 0.7 s beat, 1 s of detections is taken while he looks straight out. It is saved
  only if there are at least 4, from one face, within 4 cm sideways and 10% in depth of their average, with mean head
  yaw at most 0.25; the solved camera position is within 15 cm of the screen's sides, 10 cm below and 25 cm above it
  (screen size as estimated above); and the scatter (saved as the residual, degrees) is no more than 3° worse than the
  saved calibration's. Otherwise the old one stays and he says why. Stop, "turn off the camera", or "not now" on the
  Allow button drops it. Off on a kiosk, which has a fixed calibration, unless `?kioskcal=1` (URL `camx`/`camy` still
  win on the next load). The look-at then uses the new position from the next detection.
- **Smoothing**: each tracked face's position goes through a One Euro filter (min cutoff 0.5 Hz, beta 0.6): still
  faces don't jitter, walking ones lag ~0.1 s. Switching people is not smoothed: the gaze module turns it into a
  saccade with a head turn, as people do.
- **Attention** (`attention.ts`): faces get ids by nearest-centre matching and are dropped after 0.8 s unseen. With
  one person, look at them. With several: start with the largest (closest); hold 3-6 s, then sometimes glance at
  someone else for 0.6-1.2 s (35%), sometimes move attention to them (25%), else hold again; look at a newcomer once
  for 0.7-1.2 s after they've been in view 0.3 s (also while Owyn talks). While the visitor talks (`hearing`), look
  at the active speaker and follow the estimate at once (it carries the hysteresis; the eyes jump first and the head
  follows over ~0.4 s in `gaze.ts`); without mouth data, the largest face after at least 1 s on the current person;
  no glances. The last speaker is the **asker**: thinking stays on them; speaking starts on them, then shares the
  answer: one person for about a phrase (`?attnphrase=`, 2.8 s +-30%), then the next, weighted towards the asker
  (2.5x), with a `?attnquiet=` (25%) chance of a 0.5-1 s glance at someone quiet instead. Anyone turned away
  (|yaw| > `?attnyaw=`, 0.5) is never looked at; if everyone is, no target. Nobody there: no target, back to idle
  saccades and the pointer.
- **Presence hint**: `camera.people()` (faces facing the screen) goes to the server as an additive `presence
  {people}` message once it has been stable for 1.5 s (0 at once when the camera turns off), so the persona can
  address "you two" or welcome someone who joined ([session protocol](session-protocol.md)). A count only. `life.ts` keeps adding its offsets on top, so the thinking look-away still wins and `speaking`/`hearing`
  hold eye contact with the chosen person.
- **Outfit and room**: the page reports the scene preset's room id in an additive `scene` message
  ([session protocol](session-protocol.md#outfit-and-scene)).
- **Config** (`config.ts`, URL params): `?camfov=` horizontal FOV in degrees (60), `?camx=`/`?camy=`/`?camz=` camera
  position relative to the screen centre in metres (0, 0.12, 0: a laptop's top-centre camera; set for the kiosk),
  `?camflip=0` if the camera image is already mirrored, `?camfps=` (12), `?camscale=` metres to head units (1).
- **Debug**: `?debug=1` adds a `camera` line and a "camera: off, enable" button (bottom right). The **camera debug
  window** (`debug-window.ts`) appears while the camera is on with `?debug=1`, `?camdebug=1` or the panel's "Show
  camera debug" toggle, and never otherwise: draggable by its title bar, S/M/L widths, collapsible, bottom left by
  default (the face is centred). It shows the feed mirrored when `camflip` is on, every face box with track id and
  confidence (thin green), the target thick and coloured by reason (focus yellow, speaker/asker magenta, sharing
  lilac, glance cyan, newcomer orange) with "looking at #2: active speaker", a mouth-activity meter under each face
  with 2+ people (magenta + "speaking" on the estimated speaker), a "speaker #2 (mouth 80%) speech  asker #2  mouths
  6 ms" line, and a red crosshair where the eyes aim (`projectToImage`, the
  inverse of the mapping: on the target's eyes when the maths is right). Stats: detections/s, ms per detection,
  faces, target and state, its distance from the camera, the config, the eyes' on-screen position and the target's
  off-axis angle. With the `vision` setting on (the default), the [covered picture preview](#covered-picture-preview). Sliders for fov/x/y/z and a flip toggle change the config live; "copy URL params" copies the
  `?camera=1&camfov=...` query for the kiosk (`cameraQuery`). With it, the 3D view shows a ring 0.3 m in front of the
  eyes on the gaze line plus a ray from each eye (`viewport-marker.ts`). All drawn in the page only.
- **Cost**: in headless Chrome on the dev Mac, ~12 ms per detection on the CPU at 320x240, 11-12 detections/s: about
  15% of one core in the worker; the main thread only grabs the downscaled bitmap. No effect on the 60 fps render.

- **Camera-lit environment** (`env-light.ts`, `env-control.ts`, maths in `env-math.ts`): while the camera is on, the
  webcam image also lights the face (v2 shading; over any scene preset's environment, unturned). On the GPU, every 0.5 s (high tier; 1 s on mid; off on low unless
  `?camenv=1`): the `<video>` is box-filtered into a 32x24 target (sRGB decoded in the shader), averaged into a 1x1
  mean, and drawn into a 128x64 half-float equirect. The front hemisphere maps directions through the same pinhole
  model as the look-at (`camfov`, `camflip`; outside the frame the edge pixels extend, fading out toward the side
  horizon), blurred again; behind him is the room's mean at 35%. The camera part is normalised: exposure to a mean
  luminance of 0.3 (gain clamped 0.5-4x, so a dark room isn't blown up nor a bright one crushed) and a 70% white
  balance against the mean (each channel within 1.6x), so a colour cast mostly goes but local colour stays (a red
  shirt below the camera warms the chin and jaw). It is blended over the procedural studio (rendered once into a cube)
  with strength 0.75 in front (40% of that behind), and the studio's HDR panels are added back so the key softbox
  stays the catchlight; the v2 rig's key (shadow) and rims are unchanged. Temporal smoothing (time constant 1.2 s)
  ping-pongs two equirects, then `PMREMGenerator.fromEquirectangular` reuses one target. The 1x1 mean is read back
  asynchronously (`readRenderTargetPixelsAsync`, no stall) to tint the key 12% and the fill 35% (x strength) toward
  the room's hue at constant luminance. Camera off or toggled off: the studio env and rig colours come back.
  Flags: `?camenv=0` off, `?camenv=1` force on (also low tier), `?camenvk=0..1` strength. In the camera debug window:
  a "camera lights the face" toggle, a strength slider, the env map thumbnail (64x32 equirect, read back only while
  the window is open; the front of Owyn is at 3/4 width) and a `camenv` stats line (also in the `?debug=1` overlay).
  **Cost** (dev Mac, headless Chrome on Metal, uncapped): ~0.4-1 ms of main-thread time per update; the GPU work is
  below the noise even when forced to run every frame (1280x800 still > 1000 fps), so at 2 Hz it doesn't show; the
  first update compiles the shaders (a one-off ~50-70 ms hitch when the camera starts). Not measured on phones yet.

### Covered pictures (`src/vision/`)

Phase 1a of [vision-spec.md](vision-spec.md#4-what-is-sent) (owyn-5v7.29): takes one frame and covers every face in it, on the device. It sends nothing
itself; [What do you see?](#what-do-you-see-srcvisionlookts) does. `?debug=1` puts an unloaded `FaceCover` of its own on `window.__owynCover` for checks.
The camera debug window has a [preview](#covered-picture-preview) with a `FaceCover` of its own.

```mermaid
flowchart LR
  v[camera video, full size] -->|one frozen frame| w[cover.worker.ts]
  w --> b[BlazeFace: whole picture, then 15 or so overlapping parts]
  w --> y[YuNet: 320 and 1280 px]
  w --> e[both again with the light evened out, parts too; YuNet also sideways]
  w --> n[both with far lower scores, brightness stretched: everywhere in parts, and closer under each clear face]
  w --> s[dark shapes without detail in front of something burnt out]
  w --> p[person outline: the whole head of anyone without a clearly found face]
  b & y & e & n & s & p --> l{someone clearly seen, in good light?}
  l -->|yes: weak finds and dark shapes need more, most of all on their body| f
  l -->|no: everything found| f[flat fill, 40% bigger than the face and a fifth higher or more, overlapping finds joined]
  f --> j[512 px JPEG, metadata stripped]
  j --> c[CoveredPicture: preview URL and approve]
```

What decides is `areasOf` in `find.ts`, apart from the searching (`lookFor`), so other rules can be tried on kept finds in minutes (`scripts/tune-cover.ts`). Why covering depends on the light: [vision-spec.md](vision-spec.md#covering-less-in-good-light).

A picture in which nothing has clear contrast, or no more than its grain explains, is [too dark to check](vision-spec.md#too-dark-to-check): the worker refuses it before looking for faces.

```ts
const cover = new FaceCover({ enabled: settings.bool('vision') });
await cover.load();                      // models and self-test; rejects if anything is missing
const cam = camera.forPicture() ?? { ...(await openPictureCamera()), recent: [] };
const pic = await cover.take(cam.video, cam.recent);  // CoverError: there is no picture; 'too-dark': show TOO_DARK, no new load()
img.src = pic.url;                       // the exact bytes approve() returns
await pic.cover(x, y);                   // a missed spot, 0..1 in the picture; gives a new pic.url
const jpeg = pic.approve(img.src);       // refuses any version but the one on screen; ends the picture
```

- **Fails closed.** `load()` succeeds only if all three detectors load and each, the low-score pass included, finds the person in `public/vision/selftest.jpg` (a generated face). An error, a
  broken result (NaN), a missing model or more than 2 s for a picture ends the worker and any picture on screen; `load()` starts over. No API
  returns uncovered pixels, and one picture exists at a time.
- **What is on screen is what goes.** The preview is an object URL of the same byte array `approve()` returns. A tap makes a new version and the old URL stops being
  accepted. `bareJpeg` drops Exif, colour profiles, comments and trailing data, which some browsers write into a canvas JPEG.
- **Several workers** (`helpers.ts`, `find.worker.ts`): on a device with three cores or more, other than an iPhone or iPad or one with 2 GB, `cover.worker.ts` starts one or two helpers with detectors of their own and hands out the 30 or so searches, so a
  picture takes less than half the time. The answers are put together in a fixed order: who did what can't change what is covered. Helpers follow the same rules: self-test, no network after loading, the picture is
  dropped after the last search. One that doesn't load isn't used; one that fails during a search means no picture.
- **Memory** (owyn-5v7.55): even with one thread, onnxruntime's loader asks for shared memory that may grow to 4 GB, and Safari sets all of it aside at once, so on an iPhone the workers failed with "RangeError: Out of
  memory". `src/wasm-memory.ts` lowers that to 256 MB in the cover workers and the voice detector's; the largest picture needs 96 MB. Past the limit a run fails, so there is no picture. If loading fails with helpers,
  `FaceCover` tries once more without; after a failed picture, the next `load()` does without too. The debug preview says how many workers there are.
- **Order**: covered at full size, then shrunk to 512 px. The worker overwrites the frame in place and keeps only the covered one, for taps.
- **Fill**: the area's average colour, solid over the face plus 40% (and a fifth more on top, a third where the face isn't clearly seen); the soft rim starts outside that. The average does give away a rough skin or clothing colour.
- **Files** (`public/vision/`, loaded only by `load()`): YuNet 230 KB (MIT) on the onnxruntime WASM the voice detector uses, MediaPipe's selfie segmenter 250 KB
  (Apache-2.0), self-test picture 23 KB. BlazeFace and MediaPipe's WASM are the look-at's.
- **Miss rate and speed**: [vision-spec.md](vision-spec.md#miss-rate). Rerun `scripts/check-cover.ts` after changing anything in `find.ts`, `light.ts`, `detectors.ts` or a model, `scripts/time-cover.ts` for the time, and `scripts/check-cover-workers.ts` (same areas with one, two and three workers) after changing how they share work.

### What do you see? (`src/vision/look.ts`)

Phase 2 of [vision-spec.md](vision-spec.md#2-describing-people-visitor-flows) (owyn-5v7.20). It needs the `vision` setting (on by default; `?vision=0`) and a server with
`VISION=on`, and never runs on the kiosk, which needs spoken consent first. Only then does `session.start` say `vision: true`, and do the button, the "Your data" part and
its link show; otherwise nothing loads and "what do you see?" is an ordinary question.

```mermaid
stateDiagram-v2
  [*] --> Notice: vision.request (spoken phrase, typed, or Show Owyn)
  Notice --> Taking: Take a picture
  [*] --> Taking: later requests, same page
  Taking --> Preview: camera, 3-2-1, one frame, covered
  Taking --> Problem: too dark, or not checked
  Problem --> Taking: Try again
  Preview --> Preview: tap or Enter covers a spot
  Preview --> Taking: Retake
  Preview --> Sent: Send this picture (vision.frame)
  Sent --> [*]: his answer, an ordinary turn
  Notice --> [*]: No thanks
  Preview --> [*]: Cancel, 20 s, connection lost
  Problem --> [*]: Cancel, 20 s, second failed check
```

- **What goes is what is shown.** Send works only once the current version has been decoded on screen, and hands over that version's bytes. Every other way out
  (cancel, Escape, time, retake, a failed tap, a lost connection) discards the picture. It is never sent again after a reconnect.
- **With it goes where it was covered** (`covers.ts`): rounded boxes and one of three words for each, faces first, at most 64, so that he never takes a covered person for an empty room
  ([why](vision-spec.md#telling-him-what-was-covered)).
- **Camera**: the look-at's if that is on, else its own, open from "Take a picture" until the frame is covered, with the "camera on" light. The countdown also lets it adjust to the light.
- **Time**: 20 s to decide, shown, and any key or touch starts it again. The whole request ends 3 s before the server's `expiresMs` (`VISION_REQUEST_MS`, 2 minutes). The models start loading when the request arrives.
- **While it is open** the mic isn't listened to, push to talk and the panel key do nothing, attract mode doesn't greet, and the rest of the page is `inert`. The AI label stays in view.
- **After sending**, next to the AI label and for screen readers: "Picture sent", "looking", "still looking" after 4 s, "Picture deleted" once the server says so. The face thinks and a `lookup` filler
  covers the wait (`turn.slow` `vision`); times count from the send button. After 15 s without a word from the server it stops waiting.
- **No picture**: too dark shows `TOO_DARK` and offers another go. A failed or slow check gets one more try, then `vision.cancel` `no_detector`; no camera is `no_camera`. For both he
  says so himself, and it is on screen too. Limits are his to explain: they arrive as an ordinary spoken turn.
- **Keyboard and screen reader** (`look-dialog.ts`): a modal dialog. Focus goes to its heading, never to a button, so a held key can't send. The picture takes the arrow keys (Shift: smaller steps) and Enter to cover
  a spot; what was covered, or that no face was found, is announced. Phones get a bottom sheet with 48 px buttons; phones on their side get the picture next to the text.
- **"Your data"** (`#your-data`, linked from the first screen) is a section of About. With it, the sentences in About and in the AI label's panel that say no image leaves the browser change to say which one
  does (`data-pictures`, `allowPictures`). It says what leaves the device (the covered picture and where the covers are), who runs which model, what is kept by us and by others, and how to turn the camera off. Whoever
  changes what is sent, or to whom, changes these texts and the notice too.

Nothing is stored or logged. It is on in prod ([turning it off](deploy.md#turning-vision-on)).

#### Covered picture preview

With the `vision` setting on, the camera debug window has a "what would be sent" panel (`src/camera/cover-panel.ts`, owyn-5v7.39): the JPEG `FaceCover`
made from the current frame, shown as it would be sent (not mirrored like the feed above it), with what was covered outlined by kind: face found, face
the camera tracked in the last second, whole head (from the person outline, for anyone without a clearly found face), possible face, dark shape against the light, and tapped spot. The person
outline itself isn't drawn: the public API only gives the areas covered. Below: detector state, number of workers, size, find-and-cover and total time, or why there is no
picture ("too dark" included). If the detectors fail there is no picture and only "take" loads them again.

- **Refresh**: "auto" takes a new one 1.5 s after the last (5 s on phones and the low tier), and never less than twice the last run's time; "take" takes
  one now. Runs never overlap. The preview's `FaceCover` waits longer than the visitor's (15 s a picture, 90 s to load) and says when a
  picture took over the visitor flow's 2 s, so a slow device shows what it would cover and that it would be refused. Tapping the picture covers that spot and turns "auto" off so it stays.
- **Local only**: nothing is sent or stored. A picture lives only while on screen and is discarded on the next one, and when the window is closed or
  collapsed, the panel unticked or the tab hidden; then nothing runs. It also takes none while the visitor's "What do you see?"
  dialog is open.

Privacy: apart from that one approved picture, frames, images, detections and the camera environment map never leave the browser (see
[security.md](security.md#camera-srccamera-client-only)). The disclosure panel and the About text say so.

## Attract mode (`src/attract/`)

For the installation (and, opted in, the web with the camera on): when someone walks up, Owyn greets them and invites
them to talk; when nobody is there he idles naturally.

- **On**: `?attract=1`. With `?camera=1&attract=1` it is the **kiosk**: if the browser allows autoplay the first-run
  tap is skipped, and after a greeting the mic opens hands-free. On the public web it runs only while the visitor has
  the camera on and opted in (`?attract=1` or the panel's "Greet me when I walk up", which also turns the camera on),
  and it never opens the mic by itself.
- **Presence** (`presence.ts`, pure, from `CameraGaze.tracks()`): per track, time inside a distance band (face box
  width 0.07-0.7 of the image) while facing the screen (`|yaw| <= 0.4`, a rough yaw from BlazeFace's eye and nose
  keypoints, computed in the detector worker). **Approach** = 1.2 s of dwell, or 0.6 s while the face grows by 1.3x
  (walking up). A face moving sideways faster than 0.35 image widths/s (a passer-by) restarts its dwell. **Group**:
  others dwelling >= 0.5 s join the greeting ("hey, you two" for two, a group line for 3+); the closest is looked at.
  **Cooldowns**: a greeted track never again within 180 s, no greeting within 90 s of the last, and anyone in view
  during a greeting, a conversation or a cooldown counts as greeted. **Leave** = no faces for 4 s -> idle. States:
  idle / approach / greeting / engaged / cooldown.
- **Greeting** (`greetings.ts`): pre-baked clips in Owyn's voice (`greetings` in `tools/fillers/fillers.json`,
  generated with `npm run fillers` into `public/fillers/` and the same `manifest.json`; ~85 KB for 11 clips, fetched
  only when attract mode is on). Audience `single` / `pair` / `group` / `any` / `nudge`, optional time of day;
  never one of the last three again. Played through the filler path (`player.playFiller`, with visemes, so it counts
  as Owyn speaking for barge-in), with `avatar.greet()`: a smile, a brow flash, a small nod and tilt, eye contact on
  the greeted track (`CameraGaze.preferTrack`).
- **Hand-off**: after the clip, wait 10 s for speech (kiosk: mic opened hands-free); nothing -> one gentle nudge clip
  (if someone is still there), another 10 s, then back to idle (cooldown). Speech or a typed question ends it
  (engaged).
- **Waiting idle** (`life.ts`, `avatar.setWaiting`): nobody in view -> slower, deeper breathing (~10/min), looks
  around the room (10-24 degree glances, the head following a little) rather than staring straight out, and every
  20-40 s a settling shift (a breath in, a small rise and roll). No idle muttering.
- **Settings** (URL): `?attractdwell=` (s), `?attractcool=` (global cooldown, s), `?attracttrackcool=`,
  `?attractleave=`, `?attractwait=` (hand-off wait, s), `?attractnudge=0`, `?attractminw=` / `?attractmaxw=` (band).
- **Debug**: the `?debug=1` overlay has an `attract` line: state, hand-off phase and time left, `(waiting idle)`, the
  per-track dwell timers, which track was greeted with which clip and when, the global cooldown left.
  `scripts/check-attract.ts` runs a kiosk approach, a passer-by and the flag-off case headlessly with injected face
  boxes.
- **Kiosk browser flags** (the shell, bead owyn-jbm.9, implemented in `kiosk/`: [kiosk.md](kiosk.md)): Chromium needs
  `--autoplay-policy=no-user-gesture-required` (greetings play and the page starts without a tap) and camera and mic
  allowed for the origin without a prompt: `--use-fake-ui-for-media-stream` (auto-accepts the permission prompt;
  fine on a dedicated kiosk) or, better, an enterprise policy `VideoCaptureAllowedUrls` / `AudioCaptureAllowedUrls`
  = `["https://owyn.ai"]`; plus `--kiosk`, `--noerrdialogs`, `--disable-session-crashed-bubble`,
  `--disable-features=Translate`, `--check-for-update-interval=31536000`. Without autoplay the first-run tap is
  still shown and the first visitor's tap starts everything.

- `?kiosk=1` (`src/kiosk.ts`, the kiosk shell only): hides the cursor, blocks zoom and the context menu, and posts a
  heartbeat (fps, state) to the kiosk agent on `127.0.0.1:9333` (`?kioskport=`), which may answer reload / offline /
  closed ([kiosk.md](kiosk.md#watchdog-and-recovery)). It starts before the app, so a failed start reports 0 fps.

Privacy: face presence only (box size, position, a rough yaw), no identification, nothing stored or sent
([security.md](security.md#camera-srccamera-client-only)).

## Icons and link previews

What a bookmark, a home-screen icon and a shared link show. All of it is in `index.html` and `public/`:
`favicon.ico`, `favicon.svg`, `icons/favicon-16.png` and `-32.png`, `apple-touch-icon.png` (180),
`manifest.webmanifest` with 192, 512 and maskable 512 icons, `og.jpg` (1200x630, Open Graph and Twitter card), the
title, description and canonical address. The tags name `https://owyn.ai/` in full, because link fetchers need it.

- **Home screen:** `display: standalone`, not `fullscreen`: the phone's clock and battery stay, and iOS offers nothing
  else. The status bar style is `black`, so nothing sits under it. No service worker is needed to install (the asset
  cache's, below, is unchanged). The installed app has its own storage, so saved settings start afresh and the browser
  asks for the microphone again.
- **Artwork** (Owyn's pick, 2026-12-30): the icons are the committed head, turned a little, faded behind the monogram
  (a ring); the tab icons (16, 32, `favicon.svg`) are the monogram alone, because a faded head is mud at that size.
  The link picture is him straight ahead, with the words beside him. The ones showing him are reserved likeness
  ([NOTICE](../../NOTICE)).
- **Words on the link picture:** "Owyn", then the shared card's description, read from `og:description` in
  `index.html` (the one source), all in one colour, then "owyn.ai". Emphasis goes by place, not by a copy of the words
  (Owyn, 2027-01-01): what follows the comma in the first sentence is bold, the rest of that sentence is light, the middle
  sentence is small enough for one line with space above and below it, and the last ("Not the real person.") is bold.
  They stay
  70 px from the sides and 60 px from top and bottom, which covers a 2:1 crop (X) and 1.91:1 (Open Graph, LinkedIn). A
  square thumbnail cut from the middle loses most of the words.
- **Rendering** (`tools/icons/make.ts`): `npm run icons` builds the site, serves it with the code's default settings,
  and draws the chosen set into `public/` in Chrome on a Mac. The page is held still (resting face, no blinks or idle
  motion, seeded random numbers) and read only once it has stopped changing, so the same head and words give the same
  files on the same Mac and Chrome.
  `npm run icons -- --out <dir>` draws every option instead (`turned-monogram`, in use, with `og-monogram.jpg`, the
  link picture with the ring; `turned`; `monogram`, no likeness); put `<dir>` on the share. `--clay` with `--out`
  renders untextured, to check framing and layout.
- **Kept with the head:** [`npm run head:publish`](../art/realism-loop.md#publish-checklist) runs `npm run icons`, so
  one commit holds both. `data/art/icons.json` records the head, the words and each file's hash, and
  `server/test/web-meta.test.ts` fails CI when they differ from `data/art/live-head.json`, `index.html` or `public/`.
  After changing the words, run `npm run icons`. A visible change to how he is drawn (skin, hair, scene) isn't caught:
  run it then too.
- **Link text** (Owyn, 2026-12-30): the shared card teases him ("because one wasn't enough... still-debated hairline") but
  still ends "Not the real person"; the page description and the manifest stay plain, for search and the AI disclosure.
- **Caching:** unversioned, so `max-age=300` like any old URL; services that unfurl links keep their own copy longer.
- **Checked** (2026-12-30): Chrome reports no manifest or installability errors and no CSP messages
  (`default-src 'self'` covers the manifest); WebKit at iPhone size loads without errors. Not tried on a real phone.

## Asset caching

Everything under `public/` (heads, body, HDRIs, rooms, fillers, textures, VAD and vision models) and the MediaPipe WASM
is versioned by content, so a returning visitor downloads none of it again and a changed file is fetched at once.

- **Build** (`server/src/asset-build.ts`, run by `vite.config.ts`): a hash of every file goes into the client
  (`__ASSET_MANIFEST__`) and into `dist/asset-manifest.json`; files that shrink get a `.br` copy.
- **Client**: every load goes through `asset(url)` (`src/assets.ts`), which adds `?v=<hash>`. A new file under `public/`
  needs nothing else; a new loader must call it (`src/assets.test.ts` looks for ones that don't). Dev has no versions.
- **Server** (`server/src/static.ts`):

  | Request | `Cache-Control` |
  | --- | --- |
  | `?v=` matching the file, and `/assets/` (Vite's hashed names) | `public, max-age=31536000, immutable` |
  | `?v=` not matching (a page from before or after a deploy) | `no-cache` |
  | HTML, `/sw.js`, `/asset-manifest.json` | `no-cache` |
  | anything else without `?v=` (old URLs keep working) | `public, max-age=300` |

  Every file has an `ETag` and `Last-Modified`, answers 304 and `HEAD`; `.br` copies are sent to browsers that accept brotli.
- **Service worker** (`src/sw.ts`, built to `/sw.js`): keeps versioned files and `/assets/*.wasm` in Cache Storage, so they
  survive the HTTP cache's eviction. It stores only answers marked immutable, never pages, `/api/`, `/ws` or
  `/metrics`; a new version replaces the old one, versions the build no longer lists are pruned, and past 200 MB the
  oldest go. `src/asset-cache.ts` registers it.
- **Kill switch**: `?nosw=1` unregisters the worker and empties its cache. To remove it from everyone, ship an `sw.js`
  that unregisters itself (it is never cached).

Measured in headless Chrome over a 20 Mbit/s proxy, `?camera=1` (2026-12-27):

| | Before | After |
| --- | --- | --- |
| First visit, downloaded | 15.7 MB | 6.1 MB |
| First visit, head loaded | 3.9 s | 2.6 s |
| Second visit, downloaded | 4.5 MB | 0 MB (page revalidated, 304) |
| Second visit, head loaded | 2.3 s | 0.4-0.7 s |

After a deploy with a changed `head.glb`, the next visit fetched only the new head and the new script (3.1 MB).

## Debug and privacy

Cost per tier, budgets, `npm run perf` and the `?perf=1` readout (`src/perf-overlay.ts`): [performance](performance.md).

All parameters below are settings ([settings.md](settings.md)): also saved per device from the menu.

- `?debug=1`: overlay with state, thinking phase, FPS, draw calls, camera, mic level/threshold/noise, last voice-turn
  latency (transcript, first audio, filler and when it started), perceived TTFA (`endpoint` = the VAD's silence wait
  + `first sample` = audio.end to the first reply sample playing), the server's stage times from `turn.end.timings`,
  STT seconds sent. `window.__owyn` exposes the same metrics for tests.
- `?clay=1`: replaces every material with untextured clay (dark eyes). Use it for any screenshot an AI will see: the
  head's texture is derived from Owyn's photos.
- `?clay=skin`: clay only on the `head` mesh; eyes and hair keep their procedural (not photo-derived) materials.
- `?skin=v1|v2` (any build): shading model, default v2; v1 is the pre-2026-12 look for A/B. `?tier=auto|high|mid|low`
  forces a quality tier. With `?debug=1` only: `?tone=agx|aces|neutral` and per-feature switches `?sss=0 ?detail=0
  ?ao=0 ?dual=0 ?trans=0 ?shadow=0 ?eyeocc=0 ?eyeedge=0 ?tear=0 ?hairsoft=0` (or `=1` to force on); the overlay's `shading` line shows the tier and what is off.
- `?scenedebug=1` (or the "Scene editor" toggle in the `?debug=1` panel): the scene debug editor; `?scene=<name>` /
  `?preset=<json|path>` apply a lighting preset without it. See [Scene debug editor](#scene-debug-editor-srcscenedebug).

### Head models (`/api/models`)

`GET /api/models` (`server/src/models.ts`) returns `{models: [{name, bytes}]}`: the `*.glb` files directly in
`STATIC_DIR/models` and, when running from a checkout, the repo's `public/models` (so `npm run dev`, whose `/api`
proxy goes to the local server, lists every local candidate head). Only plain names (`MODEL_NAME` in
`shared/models.ts`, no dots, slashes or traversal) and regular files (no symlinks, no subdirectories); `head` first,
then natural order. Files named `body*` are left out: they aren't heads. Production only serves `head.glb`; the other heads are uncommitted local files.

The View > Head model select is filled from it (just `head` if the call fails). `?head=<name>` (any build) loads
`/models/<name>.glb` only if `<name>` is in that list (`headUrl()` in `src/head.ts`, unit-tested); without the list,
dev builds accept any plain name and production falls back to `head.glb`. Switching is live: `avatar.loadHead()`
fetches the new GLB, re-bakes the skin and AO, swaps it in, disposes the old one's geometry, materials and
textures, re-binds the eyes, morphs and hair, and re-frames; a failed load keeps the current head and shows a toast.

## Materials

`parseHeadGlb()` (`src/head.ts`) turns on `alphaToCoverage` for alpha-tested materials (glTF `alphaMode: MASK`,
i.e. the hair cards): with the renderer's MSAA this gives soft strand edges without sorted blending, so
overlapping cards have no order artefacts; in v2 a soft edge pass is added on top (see Hair). Eyes use `KHR_materials_clearcoat` (MeshPhysicalMaterial) as the
cornea for catchlights. The skin is replaced at load by the v2 skin material (below).

### WebGPU port (`src/tsl/`)

The page draws with three's `WebGPURenderer` where the browser has WebGPU, and with `WebGLRenderer` elsewhere or under
`?renderer=webgl` (built in owyn-9ah.132; the default since 2026-12-31, when Owyn saw it at 54-60 fps on an iPhone 17 Pro Max.
No Android phone tried yet). The WebGPU code is a chunk of its own (187 KB gzipped), fetched while the browser is asked for
its graphics chip, and not at all without `navigator.gpu`. The kiosk asks for WebGL until its own box has been tried
([kiosk](kiosk.md#choices)). Tools that compare pictures or timings with older ones ask for `renderer=webgl` themselves.

| Part | Where |
| --- | --- |
| Which renderer, and the way back to WebGL | `src/gpu.ts` |
| The renderer: twins, tone mapping, points, canvas copies | `src/tsl/renderer.ts` (`TwinRenderer`, `createGpu`) |
| The twin of a patched material | `nodeMaterial` in `src/tsl/index.ts`, one file per patch beside it |
| Style passes | `src/tsl/styles.ts` ([style shaders](style-shaders.md#webgpu)) |

**Twins.** `WebGPURenderer` ignores `onBeforeCompile` and refuses `ShaderMaterial`. The page still builds its WebGL
materials; `TwinRenderer` swaps each for its node twin as it is drawn, copies what the page sets on it every frame
(`LIVE`), and makes a new twin when the program changes. `nodeMaterial(m)` reads the tags the patches leave in `userData`
(`aoDirect`, `eye`, `oral`/`oralParts`, `fabric`, `skin`, `hair`, `beardShells`, `wigCap`, `strands`, `undercoat`,
`longHair`, `grime`, `blob`, `pullHeat`, `roomPatch`, `roomBlur`, `fire`, `points`, `stylePass`), so both renderers choose
materials the same way. **A change to a GLSL patch needs the same change in its twin.** Custom lighting is `OwynLighting`
(`tsl/lighting.ts`): a replacement for the direct light, and hooks run after the indirect light.

**Same picture as WebGL.** three's WebGPU renderer draws into a half-float picture and tone-maps and encodes it in a last
pass, which blends hair and shadows in linear light (paler), tones the room backgrounds (darker) and holds a second
multisampled picture in memory. `TwinRenderer` has no such pass: each material writes its own tone mapping and sRGB, as
WebGL's do. A `ShaderMaterial`'s twin writes its colours as they are.

**Falling back.** WebGL is used when there is no `navigator.gpu` (in-app browsers, older phones), no core adapter, only a
software one, no answer about it in 3 s, or no renderer in 8 s (nothing shows until then). When the device is lost, memory runs out, or 30 GPU errors have come, the page notes it
for problem reports and starts again with `renderer=webgl` in its address (a canvas can't change kind). three's own WebGL2
backend is never used: it is slower than `WebGLRenderer`.

**Warm-up.** WebGPU builds a pipeline per material. `warm()` in `src/avatar.ts` has them built in the background after the
head and the body, and keeps the last picture up meanwhile (at most 8 s); [changes of clothes and
room](#changes-of-clothes-and-room-srccurtaints) have their own wait. Long hair is built while hidden, with the page drawing
on (`buildHidden`), before it starts to grow. `compileAsync` must not be called in the middle of a frame (`onBeforeRender`):
it takes over the list being drawn. Shadow pipelines are still built on their first frame.
three (r187) keeps the part of a program's key that stands for the lights and surroundings until the next render call, so after a
change of them (shadows off on the low tier) `compileAsync` built what the last frame would have needed and the next frame
built everything again at once: 0.4 s of frozen page. `TwinRenderer.compileAsync` counts as a call, so it looks again (owyn-9ah.191).
And never dispose of something visible from `onBeforeRender`: the frame's list still holds it, and it is built anew.

Things to know when writing a twin:
- The GLSL skin reads the position before skinning but the normal after it (`setupPosition` is replaced to do the same),
  and the red-shifted penumbra needs the light's shadow factor apart from its colour (`lightNode.shadowNode`).
- The renderer re-reads a still mesh's uniforms only when the material holds a node in one of its properties; hooks don't
  count, so `nodeMaterial` adds one to every twin. Without it the eyes, the hair's wind and `followLips` freeze.
- A twin must not keep its source's `_listeners` or `uuid`: disposal would go round in circles, and a new twin would get
  the old one's program.
- WebGPU draws points one pixel wide, so each sized set of points is drawn as one instanced quad per point.
- The camera environment samples the studio cube upside down to come out as in WebGL, and its video goes through a plain
  texture, a `VideoTexture` reading black in those passes (three r187).
- Don't mark an attribute `DynamicDrawUsage` unless it changes every frame: WebGPU uploads those each frame whether they
  changed or not (the strands' were 2.5 MB a frame).
- `info.render.frame` is kept by `TwinRenderer`: `eyes.ts` and `hair.ts` run once a frame by it.

**The page, WebGL against WebGPU** (`npx tsx scripts/check-webgpu.ts`, clay skin, Chrome on the dev Mac, 2026-12-31): mean
difference over the whole picture in levels (0-255). "WebGL twice" is what changes from one run to the next.

| | Difference | | Difference |
| --- | --- | --- | --- |
| plain, high / mid / low | 0.5 / 0.6 / 0.4 | rooms: study / Rembrandt | 0.6 / 0.8 |
| long hair | 0.3 | room: bridge, full length (WebGL twice: 3.1) | 4.1 |
| full length | 0.2 | clown: wig, paint, nose, ruff | 2.5 |
| royal room, cloth moving | 1.2 | 14 changes of clothes, hair, dirt, framing and size | 0.8 |
| | | styles | [0.2-0.7](style-shaders.md#webgpu) |

What is left:
- **Fire** takes other shapes at each run, on either renderer.
- **Thin collars** (the clown's ruff, the royal breeches): WebGL streaks their lit side with their own shadow, because it
  offsets shadows along a normal that points inward there; WebGPU uses the side seen and has no streaks. WebGPU is right.
- **Antialiased edges** of the hair cards differ in single pixels.

**Frame time**, WebGL / WebGPU: mean ms per frame with the frame rate uncapped, on the dev Mac (on Owyn's iPhone 17 Pro Max the page runs at 54-60 fps).
Capped to the display the two run at the same rate, and the page's own work per frame is about the same (plain, high: 2.4 ms on both).

| Picture, tier | Plain | Brushwork | Silent film |
| --- | --- | --- | --- |
| 390x844 at 1.5x, high | 7.2 / 6.9 | 9.4 / 9.7 | 6.9 / 6.3 |
| mid | 6.2 / 5.9 | 7.3 / 5.8 | 5.8 / 5.3 |
| low | 4.5 / 4.5 | 5.1 / 4.7 | 4.9 / 4.5 |
| 1440x900 at 2x, high | 18.5 / 17.7 | 24.6 / 25.8 | 18.7 / 17.0 |
| mid | 16.6 / 16.9 | 20.5 / 16.0 | 17.4 / 15.3 |
| low | 13.1 / 12.9 | 15.0 / 13.6 | 15.0 / 13.9 |

**Start and memory** (390x844): the page is blocked 7.2 s in all on WebGPU against 8.6 s on WebGL (a dev server; most of it
is building the head, the same on both). The graphics process holds 196 / 296 / 270 MB on WebGPU against 523 / 436 / 459 MB
(mid, high, high with brushwork, at 3x screen density); the page's own memory is within 32 MB.

**Parity per material** (`npx tsx tools/webgpu/parity.ts`, `--only <part of a name>` for some): each ported material on
`WebGLRenderer` against the page's WebGPU renderer, and against the same on three's WebGL2 backend; the head has no photo
textures and clay skin. Mean difference on the material's pixels (2026-12-31, b17 head). "Floor" is the same scene with
the patch removed on both sides (for strands: the same pixels with them hidden).

| Material, tier | WebGPU | WebGL2 backend | Floor |
| --- | --- | --- | --- |
| skin, clay, high / mid / low | 1.1 / 1.2 / 0.7 | 0.3 / 0.5 / 0.0 | 1.0 / 1.2 / 0.8 |
| skin with a made-up image and normal map, high (eye lines from the image / in the map) | 1.3 / 1.3 | 0.3 / 0.3 | 1.2 / 1.2 |
| skin on a turned bone, high | 0.3 | 0.0 | 0.2 |
| eyes, high / low | 2.6 / 1.0 | 2.0 / 0.0 | 3.1 / 1.1 |
| teeth and tongue, high / low | 1.4 / 0.5 | 0.0 / 0.0 | 0.7 / 0.6 |
| hopsack / flannel / velvet / leather and fur | 1.7 / 4.6 / 1.1 / 3.8 | 1.2 / 4.0 / 0.6 / 3.3 | 1.7 / 4.9 / 1.1 / 3.8 |
| hair cards, high / low | 10 / 12 | 0.9 / 0.2 | 10 / 18 |
| beard shells, high / low | 11 / 21 | 0.0 / 0.0 | 1.3 / 1.3 |
| wig cap | 1.5 | 0.0 | 1.7 |
| beard strands, high / mid | 1.9 / 2.3 | 0.4 / 0.5 | 1.4 / 1.7 |
| undercoat, high | 1.4 | 0.3 | 1.6 |
| brow and lash strands, high | 0.8 | 0.1 | 0.4 |
| long hair, high / mid / low | 13 / 18 / 47 | 0.0 / 0.1 / 0.0 | 0.8 / 0.9 / 1.0 |
| rainbow wig, high / clown wig, low | 90 / 43 | 0.3 / 12 | 0.4 / 1.3 |
| face paint, high / low | 3.4 / 3.4 | 0.3 / 0.0 | 1.0 / 0.8 |
| soot and sweat, face / body | 12 / 11 | 0.2 / 0.2 | 1.0 / 1.0 |
| grimy hopsack / leather and fur | 11 / 8.5 | 1.2 / 3.2 | 1.7 / 3.8 |
| greasy hair cards / painted beard strands | 14 / 2.0 | 0.7 / 0.3 | 9.8 / 1.4 |
| floor shadows / pull heat | 0.1 / 0.8 | 0.0 / 0.0 | 0.0 / 0.7 |
| rooms: bridge / circus | 0.8 / 0.8 | 0.3 / 0.4 | |
| circus show / fire in the room / fire on screen | 0.9 / 8.5 / 12 | 0.3 / 0.9 / 0.0 | |
| camera-lit environment: its map / two spheres lit by it | 0.01 / 0.7 | 0.0 / 0.0 | |

**Random strands land elsewhere on WebGPU** where they are drawn from `fract(sin(n) * 43758)` in the shader (shells, wigs,
long hair, soot, dirt, flames), which that backend evaluates differently: large pixel differences, the same statistics.
Coverage and shimmer (over 24 frames of a 0.5°-a-frame orbit, and a fan wind; `tools/webgpu/shimmer.ts`; flicker is the
frame-to-frame change of fine detail in L*, lower is calmer), WebGL / WebGPU:

| | Flicker, orbit | Flicker, wind | Coverage (% of picture) |
| --- | --- | --- | --- |
| hair cards, high | 2.48 / 2.50 | 0.79 / 0.81 | 1.93 / 1.92 |
| hair cards, low | 2.76 / 2.76 | 0.85 / 0.89 | 1.83 / 1.83 |
| beard shells, high / low | 2.07 / 2.12, 5.49 / 5.04 | | 1.71 / 1.58, 1.30 / 1.21 |
| beard strands, high | 2.74 / 2.75 | 0.04 / 0.04 | 0.62 / 0.62 |
| beard strands, mid | 3.33 / 3.33 | 0.04 / 0.04 | 0.52 / 0.52 |
| brow and lash strands, high | 5.59 / 5.59 | 0.01 / 0.01 | 3.02 / 3.02 |
| long hair, high | 0.99 / 0.99 | 0.66 / 0.66 | 2.95 / 2.94 |
| long hair, mid | 1.08 / 1.06 | 0.74 / 0.75 | 2.85 / 2.84 |
| long hair, low (cards) | 3.01 / 2.93 | 1.91 / 1.88 | 1.74 / 1.70 |
| rainbow wig, high | 4.14 / 3.98 | 3.80 / 3.65 | 7.48 / 7.48 |
| clown wig, low (cards) | 4.85 / 4.86 | 3.74 / 3.75 | 1.47 / 1.47 |
| greasy hair cards | 3.83 / 3.79 | 1.45 / 1.48 | 1.87 / 1.86 |
| greasy hair, painted beard strands | 2.86 / 2.88 | 0.04 / 0.05 | 0.74 / 0.74 |

The skin image and normal map are his, so the tool never loads them: those rows use seeded blotches in their place. Its
own timings are of one material's scene, not of the page.

### Skin shading and lighting

`?skin=v2` (default) is the skin model in `src/skin.ts` and the portrait rig in `src/lighting.ts`; `?skin=v1` keeps
the plain glTF materials, `RoomEnvironment` reflections, AgX and the old four-light rig. Everything is client-side
and procedural (nothing is derived from photos); the only download is the 120 KB detail tile.

```mermaid
flowchart LR
  G[head GLB] --> B[bakeHead: voxel grid, CPU]
  B -->|skinBake: AO, curvature, thickness| S[skin material]
  B -->|aoBake| O[eyes, teeth, tongue]
  L[skinLut: pre-integrated SSS] --> S
  D[skin-detail.webp] --> S
  R[portrait rig + studio PMREM + key shadow] --> S
  C[camera env, when the camera is on] -.-> R
```

- **Bake at load** (`bakeHead`, ~150-170 ms on the dev Mac for the 6.2k vertices of a9, one-off): every mesh is
  voxelised into a 96³ grid (hair cards at 0.2 opacity), then per head vertex 24 cosine-weighted rays give ambient
  occlusion (6 cm reach), the normal difference along edges gives curvature, and a ray along −n through a head-only
  grid gives thickness. Eyes, teeth and tongue get AO too (`aoBake`), which darkens the mouth interior and eye
  corners. Rest pose only; morphs move the geometry but not the bake. The exceptions are the teeth and tongue: they are
  baked with the mouth open, on a finer grid of their own (closed lips would bake them black), get darker towards the
  throat, and the teeth take no shadow map (the lips' shadow blacked them out); 80 % of their AO applies to the direct
  light instead. A nostril is smaller than the grid: heads from b14 on carry `_hollow` per vertex (0 on the skin, 1 inside), which
  becomes the bake's fourth channel and darkens direct, reflected and ambient light there.
- **Subsurface scattering** (`sss`): Penner's pre-integrated skin diffuse. A 64×32 LUT (N·L × curvature) is
  integrated at startup from d'Eon's six-Gaussian skin profile; the curvature row is per vertex. Shadowed key light
  keeps a little more red in the penumbra. The low tier falls back to per-channel wrap lighting.
  Options compared: screen-space diffuse blur (Jimenez) looks best but needs a split diffuse target and a blur pass
  (two extra full-screen passes, too much for phones with MSAA); texture-space blur needs a UV-unwrapped irradiance
  pass per frame; plain wrap lighting is cheapest but reddens every terminator equally. The LUT costs one texture
  read per light and keeps the redness where the surface curves (nose, lids, lips).
- **Transmission** (`trans`): light from behind glows red through thin parts, masked to ears and nostril wings
  (the −n thickness probe also finds the mouth bag behind the lips).
- **Micro detail** (`detail`): `public/textures/skin-detail.webp` (512² tile, `node tools/skin/gen-detail.mjs`,
  seeded): RG detail normal (pores, crossing fine wrinkles), B roughness offset, A cavity. Sampled triplanar in
  head-local space (one tile ≈ 3.5 cm) and scaled by face region. Face regions are measured from the eye midpoint
  in interocular units, no texture needed: T-zone and forehead centre 0.85× roughness (oilier), lips 0.8×, chin
  0.85×; less detail on lids and lips, more on the nose.
- **Expression wrinkles** (`wrinkle`, high and mid tiers): forehead lines, frown, crow's feet and under-eye creases, the
  nasolabial fold and nose lines. `wrinkles.ts` draws them from curves into one 512² half-float height map at load (four
  channels; synthetic, not from photos), and the shader blends the channels per side with the weights of the keys that cause
  them. It tilts the normal and slightly darkens the groove. At rest a third of the crow's feet and the fold stays, because his face has them
  before any muscle moves; heads without the rig have none. A head whose frown bunches the skin between the brows (b17) gets frown lines 2.6 times as deep, and shorter.
  Around the eyes the skin image's own lines get relief too (`EYE_LINES`): a crease is darker than the skin beside it, so its darkness is read
  as depth and tilts the normal, more so towards the crow's feet and when he squeezes his eyes. The lines are where his are, and nothing
  photo-derived is in the code. More of the drawn lines made his eyes less like him by the numbers ([pipeline](../art/pipeline.md)).
  Heads with `eyeLines` in the head mesh's glTF extras (b14 on) have those lines in their normal map; there this step is off, since it also
  took pores for grooves, and a squeeze only deepens the map's lines (`BAKED_EYE_LINES`).
  Cost within noise (390×844 @2x, three passes, uncapped: b6 125-144 fps, b7 124-134, b7 without wrinkles 122-130; low tier 156-200 and 168-199).
- **The head's own relief** (owyn-9ah.112): a head may bring a glTF normal map on its skin (head-owyn-b13: pores and lines read from his photos,
  [pipeline](../art/pipeline.md)). It shows wherever the `detail` feature is on (high and mid tiers), under the micro-detail tile. Clay never shows it,
  and the CI smoke strips it with the skin image. It leaves out the lids, where the client makes its own from the skin image.
- **Lip line** (`lipline.ts`, with `ao`): contact shade where the lips meet, which the bake's 3 mm grid can't hold. The seam is found
  once per head from its lip keys; per frame the shade follows how nearly the lips touch, stays under an arched upper lip, and never
  leaves the corners.
- **Specular**: IOR 1.4 (F0 ≈ 0.028). `dual`: two GGX lobes (80 % at 0.8× roughness, 20 % at 1.7×) plus a faint
  sheen for vellus hair. Specular occlusion from the bake (and three's `computeSpecularOcclusion` for the
  environment) and the cavity channel.
- **AO** (`ao`): the bake multiplies indirect diffuse (slightly red-tinted) and specular, and 25 % of direct diffuse
  (creases finer than the shadow map).
- **Lighting**: warm key camera-left about 25° up (2.7), cool fill camera-right (0.5), two rims behind. The
  reflection environment is a tiny procedural studio (PMREM of a dark room with a round softbox exactly along the
  key, a fill card and rim strips), so the eyes' catchlight and the skin's sheen come from the key. The key casts
  a PCF shadow (`radius` 3, 12 samples, frustum fitted to the head, or with a body to what is framed, see [Body](#body-srcbodyts); 1024² high, 512² mid) so the nose and brows
  shadow the face; eyes receive but don't cast (a cornea sphere self-shadows into acne). Tone mapping: Khronos PBR
  Neutral at exposure 1.0. AgX (the v1 choice) washed the skin grey; ACES pushed it orange and crushed the beard.
- **Quality tiers** (`TIER_FEATURES`): high = everything; mid = no dual lobe/sheen, 512² shadow; low = wrap
  lighting + AO + eye occlusion only (no tearline, no hair edge pass), no shadow, pixel ratio ≤ 1.25. `auto` (default) starts high (mid on touch devices) and steps
  down a tier when the settled picture stays under 45 fps, not counting the [pacer's](performance.md#frame-pacing) waiting ([`src/tier-guard.ts`](../../src/tier-guard.ts)): nothing is
  judged while the head, body or clothes load, shaders build or the curtain is closed, nor in the 4 s after; then two 3 s
  windows in a row must average over 22 ms a frame, the longest 5 % left out. So the start and single hitches don't count
  (they once put an iPhone 17 Pro Max on the low tier for the whole visit, issue #11). If the low tier is no more than 15 % faster than the
  first tier was, the frame rate is capped (a 30 fps power saver), not GPU-bound: it goes back to the first tier and
  stops watching. Otherwise it never steps back up, except after long hair. With long hair on screen the step to the low tier,
  which draws ribbons in place of its strands, waits until the picture stays under 27 fps, and a step made then is undone once
  the hair is short again. The new tier's long hair is made a few ms a frame while the old is on screen (`otherTier` in
  `src/hair.ts`). The first choice and each change, with when, why and the frame times, are in the
  [`?perf=1` readout](performance.md#on-a-phone).

Cost (headless Chrome on the dev Mac's GPU, `node tools/skin/bench.mjs --gpu`, uncapped, 2026-12-22; noisy, so
only the large differences mean anything): at 390×844 @2x, v1 ≈ 4.4 ms/frame, v2 high ≈ 6.2 ms, mid ≈ 6.4 ms,
low ≈ 5.0 ms; the key shadow is the one clear cost (≈ 0.9 ms of it); SSS, detail, AO, dual lobe and transmission
are each within noise (< 0.3 ms). At 1280×800, v1 ≈ 1–1.8 ms and v2 high ≈ 1.7–3 ms. v2 adds 7 draw calls
(the shadow pass). SwiftShader is CPU-bound around 40 fps for every variant, so it can't separate them.

Eyes and hair (same bench, `?clay=skin`, 390×844 @2x, two passes each): high 4.6 ms → 5.4 ms with everything on;
the hair edge pass is nearly all of it (≈ 0.7 ms; eye occlusion, sclera edge and tearline are within noise). Mid
≈ 4.4 → 5.4 ms. Low (eye occlusion only) is within noise. +2 draw calls for the hair edges, +4 for the eye strips.

### Skin overlays (`src/layers.ts`)

One system for face paint (the clown) and dirt. Overlays only blend over the shading; no texture of his is changed.

- **Masks:** two small textures drawn at load from shapes in face mm (512² paint: white base, red, black, blue;
  256² dirt: smudges, where sweat stands), the mouth placed from the head's own lip keys. They are a flat front
  projection sampled at each vertex's **rest** position (`position`, before face keys and skinning), so the paint
  stays on the skin through expressions and lip-sync: the smile stretches with the lips. This serves as the UV space
  for them ([why](../DECISIONS.md)).
- **Shader:** `SKIN_LAYERS` adds to the v2 skin material: albedo, roughness (greasepaint matte, sweat and beads
  glossy), less pore detail under paint, a little noise bump. Dirt also gathers where the baked AO and wrinkles are
  dark. The body's neck and arms (`SKIN_LAYERS_BODY`) get dirt and sweat from noise only. No extra pass; the define is
  compiled in only while paint, soot or sweat is above 0, so the plain head (and the CI realism check) is unchanged.
  `?skin=v1` has no skin overlays.
- **Hair and cloth:** `greasyhair` darkens cards and strands in clumps; `facepaint` removes the stubble's shade on the
  skin and, from 0.5 up, shaves him: beard and moustache strands, cards, shells and their shade on the skin are left
  out (`hairShaved`; the scalp, brows and lashes stay). Below that `paintbeard` can take the paint onto the tips of the
  beard's and moustache's strands, from the same mask at each root; `clothesgrime` is one shared uniform in every garment's material.
- **Nose:** a glossy sphere on the head bone at the tip of his nose; `rednose` is also its size.
- **Defaults and settings:** [wardrobe](../art/wardrobe.md#overlays-face-paint-and-dirt).

### Teeth, gums and tongue (`src/oral.ts`, v2)

Heads built with `tools/blender/mouth_parts.py` (a11, b4 and later) carry a `_mouth` vertex attribute and vertex colours
on `teeth-upper`, `teeth-lower` and `tongue`; `makeOralMaterial` shades those. Older heads have no such attribute and keep
their plain materials. Nothing is photo-derived.

- **Enamel**: ivory from the vertex colours (yellower at the necks and canines, a little different per tooth), per-channel
  wrap scattering, and a thickness-based edge: where the crown is thinner than about 3 mm near the biting edge it turns
  greyer and bluer, as the dark mouth shows through. Slow normal waves keep the highlight from looking like glass.
- **Gums and tongue**: red-weighted wrap scattering under a sharp saliva highlight. The gum's colour bleeds into the tooth
  necks. The tongue has papillae and gums a faint stipple from a 128² tile (normal, height, sparse redder papillae)
  generated at startup. It is sampled at the rest position, so it doesn't slide when the tongue moves.
- **Light in the mouth**: the baked AO (above) and `oralLight`, a per-frame dimmer from the head's own morph weights
  (`mouthLight`): 0.45 with the lips all but shut, 1 when open. F/V and CH/SH stay above 0.85, so their teeth read.
- **Tiers**: mid is the same as high; low drops the tile, the waves and the second highlight. `ao`, `sss` and `detail`
  (`skinoff`) apply here too. `?clay=1` shows them in clay, `?clay=skin` with their real materials.

Close-ups: `npx tsx tools/mouth/shots.ts --head public/models/<id>.glb --out <file.png>` renders the client's avatar with
clay skin, framed on the mouth, for a set of poses and angles (`--tier`, `--clay`, `--hair`, `--poses`, `--yaw`). It
paints the mouth's walls dark, as the real skin texture does. Safe to view.

Cost (headless Chrome on the dev Mac's GPU, uncapped, 390×844 @2x, mouth open, median of 3; ms per frame, a10 → a11 and
b3 → b4): at portrait distance about +0.1-0.2 ms (high b3 8.2 → 8.4; mid 6.0 → 6.2 and 6.9 → 7.1; low 4.2 → 4.3 and
4.5 → 4.5; a10's high passes were too noisy to compare). With the mouth filling the screen: high 4.8 → 5.4 and
5.2 → 6.2, mid 4.2 → 4.9 and 4.5 → 5.5, low 2.7 → 3.2 and 3.0 → 3.6. No extra draw calls.

### Eyes (`src/eyes.ts`, v2)

The standard real-time eye-occlusion treatment, built on the client from the GLB's `eye-L`/`eye-R` spheres and the
`head` mesh's lids, so every head gets it without art changes (owyn-9ah.24). It removes the hard line where the lids
cut the eyeball.

- **Lid margins**: at load, for each eye, 13 azimuth bins across the eye; per bin the head vertex just above the
  opening (upper lid) and just below it (lower lid), among vertices 0.92–1.4 eyeball radii from the centre. Bins
  where the rest opening is under 0.04 rad are beyond the corners (closed). Every frame the margin vertices are
  re-evaluated on the CPU with the head's morph influences (26 vertices x active keys), median-filtered, and turned
  into elevations, so blinks, squints and lid-follow keys move the occlusion with the lids. The frame is head-fixed:
  it doesn't turn with the eyeballs' gaze rotation.
- **Eyeball shading** (`eyeocc`, `eyeedge`; patched into the eye material, cloned per eye for its own uniforms; no
  extra draw): from the fragment's place in the opening, a soft shadow under the upper lid and lashes (−50 % at the
  seam, gone ~0.26 rad down), faint streaks a little further down where light comes between the lashes (−18 %), and a lighter one above the lower lid; the catchlight and clearcoat are occluded too, so
  there is no highlight in the lid's shadow. `eyeedge` darkens and warms the sclera toward the corners.
- **Occlusion band** (`eyeocc`): a 4-row transparent strip per eye straddling the upper-lid seam (from 0.18 rad onto
  the eyeball, peak just inside the seam, fading over the lid), black with vertex alpha ≤ 0.4 (0.55 x 0.4 on the
  eyeball side, 0.5 x 0.4 on the seam itself: the lash roots already shade the lid line, and both at full strength
  read as a hard dark line; owyn-9ah.36), no depth write, polygon offset.
- **Tearline** (`tear`): the same strip along the lower-lid margin, a glossy (roughness 0.15) pinkish-white with
  alpha ≤ 0.35 and smooth eyeball normals (a folded strip glinted in spikes), so the lower seam reads as a wet
  meniscus instead of a cut.
- Options considered: a Blender-built occlusion shell mesh with its own shape keys (needs per-head art and the keys
  kept in sync), screen-space AO (a depth pass plus blur, too much for phones). The procedural margins cost ~0.1 ms of
  CPU and 4 small draws.

### Hair (`src/hair.ts`, head-owyn-a4+)

`setupHair()` runs on every parsed head and patches the hair materials (name ending `hair`) with `onBeforeCompile`,
so morph targets, vertex colours and three's lights still apply. The atlas contract (`tools/blender/head_a4_hairtex.py`):
16 columns x 4 rows of 128 x 512 px tiles, along-the-card = `1 - fract(4 uv.y)`, region from the column (scalp base /
mid / flyaways, beard, brows+lashes). It only applies to heads with a `facial-hair` mesh (a4+); a3's single `hair`
mesh has another atlas layout and keeps the plain alpha-tested look.

- **Shading** (owyn-9ah.28): Marschner-style strand scattering after Karis's 2016 fit: R (untinted, shifted toward
  the root), TT (forward scattering when backlit, tinted by the fibre's absorption) and TRT (tinted secondary,
  shifted toward the tip), longitudinal Gaussians of roughness 0.32 ± per-strand jitter, Fresnel at n = 1.55, plus a
  multiple-scattering diffuse (wrapped Lambert on the card normal bent 25 % toward the view, with Kajiya's tangent
  falloff, slightly more saturated than the fibre). Strand tangent (owyn-9ah.40): 75 % a smooth flow field, 25 % the
  card's own direction from screen-space derivatives of position and UV (`hairFlowMix`). The flow field is a
  `hairFlow` vertex attribute built at load (`addFlow()`): each card's root-to-tip direction (the gradient of the
  along-card UV over its triangles) averaged over neighbours within ~8 mm (5 % of the mesh bounds); brows and lashes
  keep their own. It is half a second's work on a phone, so it is done in a worker
  ([`src/hair-flow.worker.ts`](../../src/hair-flow.worker.ts)) while the head loads; `addFlow()` does it itself where
  that fails. Neighbouring cards' own directions differ by ~17° (median, a7), several times the R lobe's width,
  so a per-card tangent gave every card its own highlight: the glittery flakes seen in orbit view. The longitudinal
  lobe widths add `hairSpecWidth` (0.22 rad) and the in-pixel tangent spread (`fwidth(T)`) in quadrature (specular
  anti-aliasing for cards). The card normal is the scalp normal on both faces (three's double-sided flip is undone),
  so cards seen from behind don't shade as separate chips. Per-strand shift/roughness jitter from the texel
  luminance; root occlusion (darker toward the root, direct and indirect; squared for the highlights). Directional
  lights only (the hemisphere light stays three's). Gains: `hairSpec` (0.35: Owyn wants matte-ish hair, not glossy;
  1.0 before a9), `hairScatter` uniforms.
- **Melanin colour** (heads with neutral hair vertex colours, head-owyn-a8a+; detected from the `color` attribute):
  each region's fibre colour comes from `HAIR_MELANIN` in `src/hair.ts`, [eumelanin, pheomelanin] on Chiang et al.
  2016's absorption basis (σa = e (0.419, 0.697, 1.37) + p (0.187, 0.4, 1.05); colour = exp(−5.888 √σa), their
  inversion at roughness 0.3); the same absorption tints TT/TRT. Region from the atlas column: scalp (< 10), beard
  (10–11, 13), moustache (12), brows (14), lashes (15, rows 0–1 = uv.y ≥ 0.5), grey only through the patches
  below (columns 13 and 15, rows 2–3, are beard). Vertex colour and texel carry only per-strand brightness and root darkening.
  Knobs: scalp [0.17, 0.03], beard [0.15, 0.06], moustache [0.02, 0.018] (denser than the beard, so lighter fibres
  read the same colour; Owyn 2026-12-23), brows [0.125, 0.014], lashes [0.28, 0.02], grey [0.005, 0.0025];
  `setMelanin(region, e, p)` on the hair handle for tuning. Older heads keep their painted vertex colours. The scalp under the hair is
  underpainted with the root colour in the skin texture (`head_a3_skin.py SCALP_HAIR_MIX`), so gaps read as hair.
  Three's `anisotropy` (one GGX lobe) and `sheen` were considered; neither gives the two shifted strand highlights.
- **Length, density and colour** (`src/hairlook.ts`, settings group "Hair and beard", owyn-9ah.87/.80): `HAIR_LOOK`
  holds the defaults, measured on Owyn's photos and videos
  ([likeness-tests.md](../art/likeness-tests.md#hair-colour)). Ranges and URL parameters: [settings.md](settings.md).
  `setHairLook()` takes changes live; with a time (hair and beard by voice, and their reset: 1.2 s, none with reduced
  motion) the head eases there ([growing and trimming](../art/hair-and-beard-spec.md#growing-trimming-and-a-fuller-beard));
  the head on screen picks them up on its next frame, once however many changed; an eased change is worked out over
  the next frames, 4 ms of each, and then starts (`Job` in `src/morph.ts`)
  (dragging a slider costs at most one dropped frame on the dev Mac), and nothing is regrown or reloaded.
  - *Places*: every hair knows where its root sits on the unrolled head (u = mm around it, + = his left; v = mm above
    the eyes), so one description covers strands, cards and shells on every head.
  - *Beard*: each strand has a length factor, a width factor (0 = hidden) and a grey share in a small dynamic attribute
    (`sMod`). A strand's index is its density rank, so thinning removes the same hairs each time; above 1 the hairs get
    thicker instead. Regions (moustache, chin, cheeks, neck) multiply the length. "Cheek line" lowers the painted upper
    edge between the moustache's corners and the sideburns, thinning out across it. The moustache stops at 1.15x its
    cleared length, less where the lip is close.
  - *Head hair*: cards slide their rows along the card (`hairAxis`, `hairMod`), so they get shorter without getting
    narrower, and are lifted back onto the skull's curve. Hair shadows and baked AO keep the modelled length.
  - *Colour*: darkness scales the melanin, warmth the saturation (fibres scatter light between them, so real hair is
    ashier than one fibre: the scalp keeps 58 % and the beard 55 % of the melanin colour's saturation at the default),
    plus tip and strand-to-strand variation. Brows and lashes have their own length, thickness and darkness.
  - *Grey* is a smooth mask of round patches in mirrored pairs (chin corners, moustache, jaw, sideburns, temples), so
    neighbouring hairs share it; "Grey speckle" mixes in per-hair scatter. The GLB's `_beardgrey` map and the atlas's
    own grey strands are ignored.
- **Alpha**: alpha-to-coverage with MSAA, no sorting (depth is written). Alpha is scaled by the mip level and
  sharpened (thin strands survive minification), and the atlas tiles are close to a card's on-screen aspect with 8x
  anisotropic filtering so the GPU doesn't drop to a blurry mip along the card. A2C also writes the fragment alpha
  into the covered samples, which made hair over skin see-through to the page behind the alpha canvas (a3 too):
  every alpha-tested material now uses custom blending (rgb replaced, alpha added; `coverageAlpha()`), so hair
  stays opaque over skin and soft only at the silhouette.
- **Beard strands** (`src/strands.ts`, high and mid tiers, heads with `_beard` attributes; owyn-9ah.62): the beard,
  moustache, sideburns and a fringe along the hairline are real short hairs, grown in the client from the maps the GLB
  already carries, so every head from a8b on gets them with no rebuild and no GLB bytes.
  - *Growing* (`growStrands()`, once per head, about 0.2–0.4 s on the dev Mac; seeded, so always the same beard): evenly
    spaced roots over the head's triangles by `_beard` density; length from `_beardlen` (8.5 mm × a density ramp without
    it), ±25 %; direction from `_beardflow` combed down (the painted flow parts on the chin); 2.8 mm tufts that share a
    lean, length and tone. The moustache takes its density, direction and trim line from the GLB's moustache cards,
    which were cleared against the lips when the head was built.
    Under the nose tip (6 mm either side of the midline) no moustache hair is drawn where the skin faces down, or that
    starts or ends above the highest card root (owyn-9ah.122): the cards' density reaches a few mm past them, and "down"
    along a downward-facing surface points forward, which made long hairs stick out under the tip.
    Heads without a sideburn band (before b1) get one bridged from the temple hair to the beard. Left bare: the inside
    of the mouth (the maps cover it), the ears, and lip skin that `jawOpen` drags into the opening.
    Sparse short hairs run 9 mm past the painted edge on the cheeks and neck (`BEARD_FEATHER`), clear of the mouth.
  - *Following the face*: a strand is a quadratic curve stored in its root triangle's own basis (edge 1, edge 2,
    normal). `RootMorph` applies the morph targets on the CPU to the ~1,200 root vertices only (sparse deltas, ~0.3 ms,
    skipped while no key changes) into a 128-wide RGBA32F texture; the vertex shader rebuilds the root frame from it.
    One texture upload, no per-strand morph data; every key of every head works, including keys added later.
  - *Drawing*: one instanced draw of camera-facing ribbons, `STRANDS_BY_TIER` high 42,000 × 5 segments, mid 20,000 × 3
    (thicker). Low keeps the hairs already on screen (at least 20,000) in 3 segments, so stepping down drops no hair.
  - *No shimmer* (owyn-9ah.124): beard hairs are thinner than a pixel. Each ribbon is a pixel wider on both sides than
    its hair, and the fragment's alpha is the share of the pixel the true width covers, blended (no depth write, after
    the undercoat), so a moving hair dims and brightens smoothly. Before, opaque ribbons at least half a pixel wide
    jumped between MSAA samples. The strands aren't sorted (sorting changes the picture by under 2/255).
    `forceSinglePass` matters: three.js otherwise draws a transparent double-sided material twice, which tinted the
    beard gold. Alpha-to-coverage was tried and dropped: GPUs dither it in a fixed screen pattern, so overlapping hairs
    never add up to full cover and the jaw showed through as a checkerboard.

    Measured on clay, slow turn (flicker: mean second difference of each hair pixel's luma; 4x supersampled render:
    2.8 high/desktop, 2.4 high/phone). Beard coverage is how much the hair changes the bare skin, against the old high
    tier. Frame time: uncapped, 1440×900 @2x, Apple GPU.

    | Tier | Beard flicker (desktop / phone) | Hairline flicker | Beard coverage | Frame ms |
    | --- | --- | --- | --- | --- |
    | High, before | 10.1 / 8.7 | 4.7 / 3.9 | 101 % / 110 % | 16.2 |
    | High | 2.5 / 1.5 | 3.3 / 2.2 | 104 % / 104 % | 16.1 |
    | Mid, before | 7.3 / 7.0 | 4.0 / 3.1 | 89 % / 91 % | 14.8 |
    | Mid | 2.3 / 1.4 | 3.2 / 2.2 | 92 % / 93 % | 15.0 |
    | Low, fur shells | 35.3 / 33.8 | 16.0 / 14.8 | 90 % / 91 % | 12.0 |
    | Low, 9,000 wide strands | 2.7 / 2.7 | 3.4 / 2.6 | 78 % / 79 % | 11.4 |
    | Low, keeping 20,000 | 1.4 / 0.9 | 3.1 / 2.1 | 92 % / 93 % | 11.7 |
    | Low, keeping 42,000 | 1.7 / 1.1 | 3.2 / 2.2 | 104 % / 104 % | 12.3 |
  - *Shading*: per-strand tangent Marschner-lite (wrapped multiple scattering, weak R and TRT lobes), roots darker the
    deeper the coat, the skin's baked AO, melanin colours as below with per-strand brightness. Against shimmer
    (owyn-9ah.85), a beard hair thinner than a pixel (`vStrandFine`, its true width in pixels) carries less of its own
    brightness, gets wider, weaker highlight lobes and a flat round-fibre normal; the across coordinate is clamped,
    since a pixel's centre can fall outside the hair.
  - *Shape* (owyn-9ah.104, from Owyn's description; `beardAt`, all live settings):
    - **Neckline** (`beardneckline`, mm, default 14): hair on the underside of the jaw is kept that far back from the
      jawline (per 10 mm of jaw: the front-most underside vertex) and fades out over 8 mm with a ragged edge; 60 is the
      untrimmed neck. The low tier's cards aren't trimmed (its shells are).
    - **Moustache reach** (`moustachereach`, mm, default 3): the moustache's lower 8 mm of hairs hang that much further
      down, toward the lip line, and there are more of them. At 3 mm none enters the mouth in any face key
      (`beard-clearance.ts`, at most 0.4 mm on head-owyn-b10; 3.5 gets to 0.8).
    - **Two bare spots** under the lower lip either side of the soul patch: `beardpatchsize` (radius, 4.5; 0 = none),
      `beardpatchspread` (from the middle, 10) and `beardpatchheight` (mm below the eyes, -85).
  - *Undercoat*: the skin under the hair gets one smooth blended tint that follows the density (`beard-undercoat`); it
    also replaces the scalp's shell undercoat at these tiers. On the cheeks, jaw and neck (`softBorder`) it fades out at
    the beard's border and breaks into ~1.5 mm blotches (value noise in head space, faded out where a pixel can't show
    it), so the edge isn't the mesh's contour, and it darkens the skin up to 8 mm past the hair by up to 7 % (contact
    shadow, `contactNeighbours`). The scalp, hairline and mouth are left out. Its geometry is only the vertices of those
    triangles, with the face keys' positions and not their normals (three.js makes a morph texture per geometry, and
    sharing the head's cost a second 32 MB on the graphics chip); face pulls copy them again.
  - The facial-hair mesh then leaves the beard out (`beardLast()` + draw range; brows and lashes too, see below). `setBeard(tier)` on the hair
    handle switches between strands, shells and cards. Mouth clearance: `tools/likeness/beard-clearance.ts`.
  Which hairs grow is one random draw over the head's triangles, so any change of its shape redraws them all. A head can keep the draw it was reviewed
  with: `strandSeed` in the head mesh's glTF extras (default 62; written by `tools/realism/texture.py`).
- **Size of the face** (`src/eyespan.ts`): body, clothes, camera framing and the regions of the face are sized in face mm, 60 of them between the eyes. A head whose eyes
  were moved (from head-owyn-b19 on, 2.4 mm closer) says so in `eyesMm` in the head mesh's glTF extras (`texture.py ... eyesMm=57.601`); without it the whole body
  would shrink with the distance between the eyes.
- **Long, curling hair** (`src/longhair.ts`, owyn-9ah.100; heads with `_shellscalp`): the **Hair length** control runs
  from 0.5 to 16 (1 = about 2.5 cm on top). Up to 3.5 (`CARD_MAX`) the scalp cards stretch,
  and past the built 1.5 they also stand off the scalp (most on top), so longer card hair reads as longer; past 3.5 real
  strands grow over them (the cards stop at 3.5 and the hairline fringe at 1.5; both stay as the base layer).
  - **Top, sides, back**: `hairtop`, `hairsides` and `hairback` multiply the hair length by place (1 = no change), for
    the cards and the strands. `scalpRegion` measures the top as the angle from straight up, around a point 3 cm above
    and 8.5 cm behind the eyes: all top within 20°, none past 70°, so a longer top tapers into shorter sides over about
    4 cm of scalp (10-90 %; at top 1.4, sides 0.7 at most 0.24 length factors per cm). Lengthening one place keeps card
    hair up to 3.5 in all; strands grow only where that place is past 3.5 (`grownAt`,
    all of them from 4).
  - *Guides* (CPU, rebuilt only when a length, curl or volume setting changes): a few hundred curves combed back and
    down, bent by gravity, pushed out of the head (a distance estimate from its vertices and normals, ears and neck
    included), steered off the face and the front of the neck and behind the ears, and resting on an ellipsoid where
    the shoulders would be. A curly guide is drawn shorter than its hair (the helix's arc length is the strand length),
    so curls lift the length.
  - *Strands* (vertex shader): each follows the nearest guide from its own root, with a helix (curl), gathering into
    locks, spread and frizz. No offset goes further toward the head than its guide's distance to it.
  - *Curl by length*: none below **Curls start at** (6 cm, above today's length), full from **Fully curled at**
    (15 cm); waves first, then coils. **Curl width** (15 mm), **Curl spacing** (32 mm per turn), **Curl clumping**,
    **Volume**, **Frizz**, **Curl at sides and nape** are the rest of the `hair` settings (URL `?hairlength=8&curlsize=20`;
    scene editor, *Hair and beard*). The defaults are by eye: nothing is measured from Owyn yet (owyn-9ah.43).
  - *Motion*: the springs and wind above, larger with length; the part into the head is dropped, so it stays stable.
  - *Tiers*: high 18,000 strands x 32 segments, 0.22 mm thick; mid 7,800 x 24, 0.34 mm (owyn-9ah.109; 14,000 and
    6,500 strands at 0.32 and 0.5 mm read as too thick). High and mid strands are blended by pixel coverage like the
    beard's (above), after the cards' soft edge pass. At hair length 7 the hair covers the same area, frame time is
    unchanged within noise, and flicker in a slow turn went from 5.3 to 1.6 on high and 4.5 to 1.5 on mid (at length
    16: 8.5 to 3.3, mid 7.6 to 3.2). Low a card fallback of 750 wide ribbons x 16 cut into
    strands by the fragment shader. One draw; made when first needed, and hidden, not thrown away, at short lengths. Curls that need more segments than a
    tier has are drawn looser. The face keys don't move long hair (the scalp barely moves).
  - *Hidden strands* (`src/hair-hidden.ts`, owyn-9ah.199; high and mid, his own hair only, not wigs): each strand's path is
    worked out on the CPU as the shader draws it (keep in step) and tested against a coarse depth picture of the head from
    the camera, and with the head turned up to 8 degrees of yaw and 6 of pitch. Strands none of those can see (or that are
    off the screen) move to the end of the instance list, the others keeping their order, and are left out: in the
    close-up about 17 %, same picture. While the view is outside the range tested (turned further, orbited, moved over
    15 mm, another framing or window size), the chest has moved besides, or there is strong wind, all are drawn; after
    half a second like that they are tested again, at most every 5 s. A test is worked out about 2 ms a frame
    (about 0.2 s of work). A new look restores the order and tests again.
  - *Chest and hats*: what hangs below the chin (fully from 23 cm under the eyes) stays with the chest when the head
    turns (`hairChest`, set each frame from the neck bone's parent). Under a hat, strands rooted at the front of the crown
    aren't drawn: they stuck out over the brim.
  - *Clown wig*: the cap's forehead edge is cut along a curve fitted to the scalp's hairline, and the low tier's cards are
    cut into crossing fibres.
  - *Just past 3.5* the strands only add stray ends over the cards, so fewer are drawn
    (`longBudget`): 15 % of the tier's strands, four times as wide (width by count^-0.75), with 6 segments; all of them,
    with all segments, from 4.5. High just past 3.5: 2,700 strands, 32,000 triangles instead of 1.15 million. Far fewer
    left single strays standing off the head, which the realism smoke read as holes and sparkle.
  - *Cost*: frame rate on a dev Mac, headless Chrome, uncapped, 390x844@2, today's length against hair length 8: high
    147 to 30 fps, mid 173 to 52, low 269 to 148. Re-laying the guides takes about 90 ms there. No phone measured, and
    the automatic tier stepping down is the only protection for a slow device.
- **Brows and lashes** (`src/brows.ts`, every tier; owyn-9ah.81): strands too, in one extra instanced draw
  (`brow-strands`) through the beard's `RootMorph` and shader. The GLB's brow and lash cards only say where they belong,
  so every head with them works with no rebuild; the cards themselves are drawn only in clay (`?clay=1`) or if growing
  fails.
  - *Brows*: 1,200 hairs, rooted by the density, edges, direction and length measured on Owyn's photos
    ([likeness-tests.md](../art/likeness-tests.md#eyebrows-and-eyelashes)), in a frame along the brow's own middle line:
    inner hairs up and out, the body sideways, the tail down; the lower edge rises and the upper edge lies down so they
    meet. Neighbours share a lean and tone; tips taper to a point and float up to 0.6 mm. The curve is laid on the skin
    at its middle and tip and stored in the root triangle's basis, so it follows every key; where a raised brow stretches
    the skin the hairs keep their length.
  - *Lashes*: clumps of about 3 hairs (upper 5.8 mm at full length, longest over the outer third; lower 3.2 mm, about
    40 % as many clumps), rooted on the lid's front edge: the line where the skin turns to face the other lid, which
    stays on the edge through a blink (the cards' roots don't). Each clump has a frame (along the lid, away from the
    eyeball's centre, up) recomputed from the morphed lid, so lashes swing down with a blink and can't enter the eye.
  - *Tiers*: share of brow hairs drawn high 1, mid 0.75, low 0.4, thicker to make up for it; all ~180 lashes on each; 5 segments on high, else 3. No wind.
  - Checks: `tools/likeness/brow-check.ts` (geometry, every key and combined blinks) and `brow-shots.ts` (clay close-ups).
- **Beard shells** (`src/beard.ts`, only for a head no strands can be grown on since owyn-9ah.124; heads with `_beard` attributes, head-owyn-a8b+; owyn-9ah.29): the head GLB
  carries per-vertex `_beard` (density 0..1, also scales the length so the edges are stubble), `_beardgrey`
  (grey-patch share) and `_beardflow` (unit growth direction) on `head`. The client draws the head's beard triangles
  again as one instanced draw of N shells (`SHELLS_BY_TIER`: high 12, mid 8, low 3; 0 in clay; a8b had 14/6/2), each instance pushed
  out along the morphed normal (up to 3.4 mm) and combed along the flow (k² · 3.8 mm), sharing the head's morph
  influences, so the beard follows every key and costs no GLB bytes. Fragments: a hashed grid of ~0.25 mm cells on
  the skin (UV rescaled to metres): a cell holds a strand or not (97 % x density, full from density 0.6), with a
  length (50–100 %) and a round section (radius 0.56 cell, thinning 60 % toward the tip); the same cell in every shell
  is the same strand, so the stacked shells draw slanted columns. Colour: beard, scalp or grey melanin (the patches above; scalp where the optional `_shellscalp` = 1), 25 % desaturated and x0.8 so the coat matches the
  cards, mildly darker toward the root (0.72 → 1; the a8b 0.5 → 1 read as speckle). head-owyn-a9+ also writes the
  scalp into these attributes (`_shellscalp` = 1, scalp growth direction): a short undercoat under the scalp cards so
  thinning hair reads continuous, not as bald patches between clumps.
  Lengths are metres converted to the head's local units (the quantised GLB's node scale, ~0.156; before owyn-9ah.56
  local units were used as metres, so the shells were ~0.7 mm thick; the scalp undercoat keeps that reviewed scale).
  head-owyn-b2+: optional `_beardlen` (m per vertex) replaces the 4.5 mm x density ramp; the shell count scales with
  the longest strand (up to x2) and long coats get ~2 mm clumps (strands pulled toward a jittered clump centre with
  height, per-clump length and tone) and deeper root shading (0.42 → 1).
  Standard lighting, no depth sorting (discard, opaque). The shell mesh is flagged `hairEdge` (not baked, no
  shadows, hidden in clay). Beard cards remain only on the jaw-line silhouette; the moustache stays cards.
- **Shadow of the cards**: with long hair drawn in all its strands (`longShare` 1, from length 4.5) the scalp cards cast
  no shadow (owyn-9ah.198): it couldn't be told apart and drew all 45,000 triangles again.
- **Soft edge pass** (`hairsoft`, high and mid tiers; owyn-9ah.25; brows and lashes only where their cards are drawn): each hair mesh is drawn twice. The core pass is
  the alpha-to-coverage pass above with its cutoff raised from 0.4 to 0.55 (brows 0.7; beard and moustache, atlas
  columns 10–13, keep the GLB's 0.4: the raised cutoff made them faint, owyn-9ah.36) and depth write; the edge pass
  (a child mesh sharing geometry and morph influences, `renderOrder` 3, no shadow) is alpha-blended with depth test
  and no depth write, one draw for both faces (`forceSinglePass`, owyn-9ah.198), and draws only the fringe below the core's cutoff, so the strand tips fade into skin and
  background instead of stepping through 4 MSAA coverage levels. Cards in the edge pass aren't sorted; since it only
  holds faint fringes over an opaque core, order errors don't show. Lashes (atlas column 15, rows 0–1, on cards
  within 3 cm of an eye and under 2 cm above it) are drawn only in the edge pass: ≤ 85 % opacity (50 % for the
  lower lashes), fading in over the first 12 % of the card (the roots don't form a line along the lid), tapering to
  45 % at the tip, a little lighter toward the tip, with a much weaker strand sheen than the brows (head-owyn-a7). Brows fade in over the first 30 % of the card from
  the root. Options compared: alpha-to-coverage alone (4 levels on phones, visible stepping); alpha hash + TAA (needs
  motion vectors through morphs and a history buffer; ghosting on lips and blinks); dithered alpha + blur (a
  full-screen pass, softens the face too); FXAA/SMAA (MSAA already handles geometric edges, and they don't fix
  alpha stepping). The two-pass split is the usual real-time hair approach and costs one extra draw per hair mesh.
  The low tier keeps the single alpha-to-coverage pass.
- **Motion**: six damped springs (3.2 Hz, damping ratio 0.38) at points around the hair (crown, front, sides,
  back, chin). Each spring's tip lags its point on the moving head in world space; the lag (x0.3, clamped to 5 mm)
  bends the cards in the vertex shader (`hairSpringOffset` in `HAIR_SPRING_GLSL`), weighted by distance to each point
  (6 cm Gaussian, so hair sways together), by region (base layer 0.6, mid 1, flyaways 1.4, beard 0.12, brows/lashes 0)
  and by (along the card)^2; the part pointing into the scalp is dropped. Points, distances and lag are world metres
  taken from `modelMatrix`, like the wind, so quantised meshes (node scale ~0.11-0.13) and a turned head behave the same
  (owyn-9ah.77; before, they were in each mesh's own units, so the 5 mm limit was ~0.65 mm and only hair within ~2 cm
  of a point moved). Idle life sways about 0.1 mm, a nod or a quick turn 1-2 mm. Fixed 1/120 s semi-implicit steps,
  reset after a stall (hidden tab). Driven from the scalp mesh's `onBeforeRender` once per frame, so idle motion,
  thinking gestures and gaze/look-at all move it without any coupling to `avatar.ts`. `prefers-reduced-motion`
  turns it off. Unit-tested in `src/hair.test.ts` (bounded, settles, reduced motion, units and rotation).
- **Wind** (owyn-9ah.46, `src/wind.ts`): a stateless gust field in the same vertex shaders, added to the springs.
  Settings `wind` (off / breeze / fan), `windstrength` (1 = 8 mm at the longest scalp tips), `winddir` (degrees the
  wind comes from, 0 = the front), `windgust`; applied live through `setWind()` (App.ts). **The wind is fixed in the
  room** (owyn-9ah.68): direction, gust field and lengths are world space, in metres. Each vertex shader takes its
  world position and normal from `modelMatrix` (`hairWindFrame` in `WIND_GLSL`), computes the offset in the world and
  brings it back to the mesh's own (turned, quantised) space, so the hair of a head that turns (gaze, idle motion,
  orbit, camera look-at) moves as if in a steady breeze. A new hair shader (e.g. strand geometry) includes
  `WIND_GLSL`, shares the `hairWind` / `hairTime` uniforms and calls `hairCardWind` or `hairSkinWind`. Field: three travelling sines along the wind
  (wavelengths ~45, 21 and 10 cm, 0.2-1 Hz) with a cross-wind term, plus a 0.15 Hz swell: neighbouring cards move
  together; a per-card phase (`hairWindW.y`, a hash per connected card from `addWindWeights`) adds a small sideways
  flutter. Weight per card (`hairWindW.x`): scalp 1 (base 0.7, flyaways 1.3), cards rooted low (sideburns, nape) down
  to 0.4, beard 0.1, moustache, brows, lashes 0; times (along the card)². Safety: the part pointing into the scalp
  (the card normal is the scalp's) is dropped and the offset is clamped to 12 mm × along, so roots never move and
  nothing passes into the head. Beard strands and shells sway along the skin only (normal part removed), 0.1 of the scalp (scalp
  undercoat 0.4) × shell height², clamped to 0.3 of the shell's height, so the coat never lifts off. Off with reduced
  motion (`hairGain` 0). Cost: ~12 ALU ops and 4 `sin` per hair vertex (no textures, no state, no CPU work beyond a
  vec4 uniform), the same on every tier. The likeness suite drives it with a fixed clock (`setTime`).
- **Wind controls and visual cue** (owyn-9ah.58): Wind, Wind strength, Wind from (slider plus a top-view compass
  dial: the viewer at the bottom, click to aim) and Gustiness are public in View, sliders showing `auto (0.7)` from
  the preset in effect. Moving a wind slider while Wind is Off switches it to **Custom** (base 0.5 / 0° / 0.4, the
  sliders override it), so the slider visibly does something; resetting a slider to auto never turns the wind on.
  **Show wind** (`windviz`, public, auto = on with `?debug=1`) lazily loads `src/windviz.ts`: a ring fan with five
  spinning blades 45 cm upwind of the head (with wind from the viewer's side it sits halfway to the lens and shrinks to
  frame the face, but stays at least 15 cm upwind so near-side winds don't put it inside the head), 48 short streamlines flowing from it past the head, and a corner readout (compass, strength,
  direction, gustiness, and a bar for the live gust factor). The CPU copy of `hairWindField` (`windField`, unit-tested
  against the GLSL text) drives the blade speed and each streamline's speed, length and brightness, on the same clock
  (`windTime`) as the shader; the HUD gust is the field where the fan aims, just below the eyes of the head at rest.
  Everything is world-fixed like the wind, so it stays put while the head turns or orbits. One `LineSegments` draw (additive, no depth write, ~260 vertices rebuilt per
  frame); hidden = not drawn and not updated, and the module is never fetched unless shown.

### Scene debug editor (`src/scenedebug/`)

The preset format, the default scene every visitor gets, and a debug-only editor for lights, environment, background
and tone mapping. Presets are one small chunk (`index.ts`, `runtime.ts`, `preset.ts`, the HDR loader), dynamically
imported after the page starts; the editor (TransformControls, the rect-light LUTs) is another, loaded only for
`?scenedebug=1` or the "Scene editor" toggle in the `?debug=1` panel. A preset with a rect light fetches the LUTs too.

**The default scene** (`default`, Owyn's export of 2026-12-25): the v2 rig's lights, the `music_hall_01` HDRI (turned
-130°, intensity 0.4, 107 KB) reflecting on the face and blurred (0.3) behind it, Neutral tone mapping. It is applied
once the head has loaded, so the head appears first, over the page's CSS gradient, and the hall follows; if the file
can't be fetched, that first look stays. At startup only the environment and background are set: the rig's lights keep
the quality tier's shadow map, and `?tone=` holds. One file for every tier. Cost against
`plain` (headless Chrome with the GPU on a dev Mac, uncapped): 86 to 83 fps desktop high (1280x800@2), 218 to 216 phone
mid and 289 to 286 phone low (390x844@3); no real phone measured. The camera-lit environment still takes over
the lighting while the camera is on (unturned; the hall stays as the background). `?preset=plain` is the look from
before (procedural studio, CSS gradient), which the realism smoke also uses; `?skin=v1` has no default scene.

Use the editor with `?clay=1` or `?clay=skin` for screenshots (privacy), and with `?orbit=1` to turn the head under the lights.

- **Lights**: the rig's lights (`key`, `fill`, `rim`, `rim2`; v1 adds `hemi`) plus extra directional, point, spot
  and rect-area lights. Each has a gizmo on a small sphere around the head (the real positions, about 2 m away, are
  out of frame): click one or pick it in the list, drag it (TransformControls) to move the light around the head;
  <kbd>R</kbd> switches to rotate (re-aims it), <kbd>T</kbd> back. Sliders: colour or temperature (K), intensity,
  distance, shadow on/off, softness (PCF radius), bias, normal bias, map size, and spot cone, range, rect size.
  "solo" shows one light alone (environment off), or only the environment. Rect-area lights go through three's
  standard GGX + Lambert path (the skin shader only replaces `RE_Direct`), so they light the skin without the
  pre-integrated SSS and cast no shadow. Shadows follow the quality tier: the low tier turns the shadow map off, and
  a tier change resets the key's shadow and map size.
- **Environment**: the procedural studio (default), the camera-lit env (if the camera is on; the editor sets
  `CameraEnvControl.wanted` and hands its base env via `CameraEnvLight.setBase`, and `rebaseColours()` after the key
  or fill colour changes so the camera tint starts from the edited colour), or one of the HDRIs below (picking one sets its default rotation and intensity); rotation and
  intensity. Tone mapping operator and exposure.
- **HDRIs** (`public/scenes/hdri/`, Poly Haven, CC0; credited in `NOTICE` there and in the page's About panel).
  The curated list is `config/hdris.json` (Poly Haven asset, label, web width, default `intensity` / `rotation`); it
  fills the editor's list and the `env` setting. `npm run hdri:fetch` (`tools/hdri/fetch.ts`, `-- <id>` for one)
  downloads the 1k `.hdr` originals to the NAS share (`owyn.ai-assets/hdri/`, checked by MD5) and writes the web
  versions: box-filtered RLE RGBE, which three's `HDRLoader` reads and `PMREMGenerator` prefilters in the browser. It
  sends a User-Agent naming the app, as the [API terms](https://github.com/Poly-Haven/Public-API/blob/master/ToS.md)
  ask. Budget: 2 MB a file, 12.5 MB in all (the tool and a test enforce it).

  | `env` | What | Size |
  | --- | --- | --- |
  | `studio_small_09`, `soft` | neutral photo studios (soft is low contrast) | 512×256, ~0.4 MB |
  | `study` | warm wooden lounge | 250 KB mesh + 320 KB atlas |
  | `music` | wooden studio with gear (Poly Haven has no recording studio); dark | 1024×512, 1.6 MB |
  | `hangar` | hangar with a small plane | 1024×512, 1.7 MB |
  | `airfield` | disused airfield, clear day | 1024×512, 1.4 MB |
  | `golden` | golden hour | 1024×512, 1.5 MB |
  | `kloofendal_overcast` | overcast outdoor | 512×256, ~0.4 MB |
  | `lebombo`, `hotel_room`, `museum_of_ethnography` | living room, warm interior, gallery | 512×256, ~0.4 MB |

  The painting looks (owyn-wkk.10; used by the `rembrandt`, `royal` and `vandyck` presets). Each has a default
  rotation that puts its main light to screen left. Measured from the 1k originals: elevation of the brightest
  lobe, its share of all energy (25° cone), how much more light a surface facing it gets than one facing away, and
  the lobe's colour temperature (whole sphere in brackets).

  | `env` | What | Light | Size |
  | --- | --- | --- | --- |
  | `christmas_photo_studio_01` | warm dark lounge | 41°, 66%, 14:1, 6500 K (5000) | 256×128 |
  | `church_museum_table` | dark hall with a high rose window | 38°, 85%, 21:1, 8100 K (7400) | 256×128 |
  | `church_stairway` | tall arched window, dark wood ceiling | 27°, 62%, 12:1, 6400 K (6000) | 512×256 |
  | `ballroom` | palace gallery, gold drapes, chandelier | 4°, 31%, 2.4:1, 7200 K (5200) | 512×256 |
  | `music_hall_01` | gilded crimson hall | 41°, 22%, 1.4:1, 4600 K (4500) | 256×128 |
  | `lythwood_terrace` | garden terrace, overcast | 41°, 21%, 2:1, 7500 K (7100) | 256×128 |

  The 256×128 ones only light and reflect (a preset puts its own backdrop behind), which keeps the set in budget.

  They are committed rather than fetched at build, so builds and CI need no third-party service and the files are the
  ones reviewed; the browser fetches one only when it is picked. KTX2/UASTC HDR was left out: it needs an encoder and
  a transcoder this build doesn't have, and RGBE is small enough.
- **Scene**: the room (below), the background (the page's CSS gradient, a colour, a
  vertical gradient, or the environment with blur and intensity) and backdrop planes (colour, distance behind,
  size; they receive shadows).
- **Rooms** (`rooms.ts`, `config/rooms.json`, owyn-wkk.2): see [Rooms](#rooms).
- **Hair and beard**: the settings group of that name as sliders. They are settings, saved with the others and not part
  of a preset.
- **Presets**: built-in `default` (above), `plain`, `window` (soft window light, living-room HDRI), `dramatic` (hard side key, no
  fill, dark), `gallery` (overhead spot, gallery HDRI, grey wall), `rembrandt` (one warm high side key, almost no
  fill, dark brown ground), `royal` (warm key about 3:1, gilded hall, crimson ground), `vandyck` (soft terrace
  daylight), and the rooms `musicstudio`, `study`, `hangar` (`bridge` and `circus` are rooms too; `rembrandt` and `royal` have their own rooms; pick **room** none for the old gradient). Copy JSON / Download / Copy URL; paste and
  Import or upload a file. "Reset to default" loads the default scene (with `?skin=v1`, the rig as captured).

**URL parameters** (work without `?debug`; the kiosk uses them): `?scenedebug=1` opens the editor;
`?scene=<built-in name>` applies a built-in preset; `?preset=<URL-encoded JSON>` applies an inline preset;
`?env=<name>` (`studio` or an HDRI), `?envrot=`, `?envint=` and `?envbg=<blur 0-1>` (the environment as
background) are applied on top of whatever preset is in effect (settings in the Debug group);
`?preset=<built-in name>` is the same as `?scene=`; any other `?preset=<name>`, or `?preset=/scenes/<path>.json`, fetches a same-origin file under `/scenes/` (anything else is
refused). Presets apply once the head has loaded; an invalid one logs a warning and leaves the plain rig.

#### Rooms

Surroundings behind him instead of a blurred environment: `?preset=musicstudio | study | rembrandt | royal | hangar | bridge | circus` (or the editor's
**room** select, or `"room": "<id>"` in a preset's `scene`). Each lights and reflects on the face from an HDRI. The live
default is unchanged. The body under him is the same in every scene (see [Body](#body-srcbodyts)).

| Room | HDRI (reflections, fill) | Behind him | Download |
| --- | --- | --- | --- |
| `musicstudio` | `music` (`wooden_studio_01`) | wooden slats; acoustic panels, two guitars, mic, keyboard, amp, shelf | 290 KB mesh + 410 KB atlas |
| `study` | `study` (`wooden_lounge`) | bookcase, desk lamp, a window with afternoon light, a side table with a lamp, curtain | 250 KB mesh + 320 KB atlas |
| `rembrandt` (the preset of that name) | `christmas_photo_studio_01` | dark plaster, a leaded window high on the left, a table with candle, books and goblets, russet drapery | 130 KB mesh + 120 KB atlas |
| `royal` (the preset of that name) | `music_hall_01` | gilt-panelled crimson wall, a fluted column on its pedestal, swags, curtains | 160 KB mesh + 200 KB atlas |
| `hangar` | `hangar` (`small_hangar_02`) | a roof on trusses, the big door open to the apron, the bench end; N563VW ([the plane](../art/plane.md)) is the pose's prop | 160 KB mesh + 220 KB atlas |
| `bridge` | `night_bridge` (`night_bridge`) | night under a bridge: his shelter of taped cardboard boxes and a tarp, a bedroll, firelight, wet ground, the city's lights | 70 KB mesh + 140 KB atlas + 360 KB HDRI |
| `circus` | `circus` (`circus_arena`) | a big top: striped canvas sloping up to the king pole, a marquee arch, the ring curb and sawdust, seats and an audience in the dark, a trapeze and aerial rings, a podium; a running light show | 130 KB mesh + 280 KB atlas + 100 KB HDRI |

Each is a set modelled and light-baked in Blender (`tools/blender/rooms.py`, on the art PC):

```mermaid
flowchart LR
  S[rooms.py: geometry, CC0 Poly Haven props, lamps, HDRI fill] --> B[Cycles: lighting baked into one 2048 atlas, tone mapped]
  B --> P[art-glb.mjs room: meshopt .glb + .webp]
  P --> R[roomview.ts: draw at half size, disk blur, scene background]
```

- **Fire** (the bridge): a room with `fire` in `config/rooms.json` (the drum's mouth) gets `src/scenedebug/fire.ts`, drawn
  by the [pose's drum](#scene-poses-srcposets-configposesjson) when `fireDrawn` is false (its glow and flicker on the set stay):
  three sheets of flame made of rising noise, a soft glow, 48 embers and 14 puffs of smoke lit from below, drawn into the
  room's picture before the blur, and, for a fire drawn in the room's picture, a heat shimmer above the drum (an offset in the blur pass; the bridge's
  has none now that its drum is beside him). Its baked surfaces
  brighten and dim with it, more the nearer they are, and the preset's `key` and `rim` lights on his face follow (within
  ±18%). The flicker is mostly slow, with only small quick ripples, so it never makes three swings of a tenth within a
  second (`fire.test.ts`). With reduced motion the flames move at a quarter speed, the light is steady and the air still.
- **Light show** (the circus): a room with `show` in `config/rooms.json` gets `src/scenedebug/show.ts`, drawn into the
  room's picture before the blur: running bulbs on the arch, the ring curb and two strings (one `Points` draw), four
  sweeping coloured spots and a follow-spot (cones), the spots' pools of colour on the set (a few lines added to the
  room's material), and on him the preset's `fill`, `rim` and `rim2` lights drifting through colours every few
  seconds; the `key` is the follow-spot and stays steady. No three.js lights are added. A bulb comes to full 1.2 times
  a second at most and never goes dark (WCAG 2.3.1 allows 3 flashes a second; `show.test.ts` checks it). With reduced
  motion (the `motion` setting, else the device's) the bulbs, spots and colours hold still. The bulbs' places repeat
  `ARCH` and `RING` of `rooms.py`.
- The origin is between his eyes. About 30,000 triangles, one draw, no lights or shadows at run time (22 MB of GPU
  memory for the atlas). Only what the lens can see, head to foot included, takes atlas space (a material can ask for more or less of it, `texel`); the ceiling just bounces light in the bake.
- `roomview.ts` draws the room with the page's camera into a half-size target, blurs it (40-tap disk, `blur` degrees in
  `config/rooms.json`) and uses that as `scene.background`, so the depth of field and the parallax are live.
- Rebuild: copy `rooms.py` to the share's `scripts/`, run it with `STEP` `preview` or `bake` (see its header), then
  `node tools/art-glb.mjs room <share>/rooms/<set> <out>` with `<out>` = the path of `public/scenes/rooms/<set>.glb` without its extension (`GLTF_TRANSFORM_DIR`, `cwebp`).

- A shiny set (the hangar: `glossy`) bakes its reflections as the camera sees them.
- The script saves its scene alone to `source/room-<room>.blend` on the share and switches back to the scene that was
  open; the open file is not saved or renamed. Set `SCENE` when another agent is building in `owyn-rooms`.
  The Mac's NAS mount can serve the previous bake for a minute after Blender writes it: check `atlas.png`'s time before
  packing.

Loaded after the head, only when chosen. In a room the camera drifts a little, idle and toward the pointer
(setting `parallax`; off with reduced motion); `roomlight` dims the room without touching the light on his face. A phone
in portrait sees only a narrow strip around the head. Credits: `public/scenes/rooms/NOTICE`.

**Cost** (headless Chrome, `tier=mid`, uncapped on a busy dev Mac, 2026-12-27): `rembrandt`, `royal` and `hangar`
drew at 310-390 fps at 1280x720 against 340-390 for `plain`, and 240-250 against 260-270 at 390x844@3. No real phone
measured.

**Preset format** (`src/scenedebug/preset.ts`, validated by `parsePreset`, which clamps numbers and rejects unknown
types, bad colours, duplicate ids and unknown HDRIs):

```json
{
  "format": "owyn-scene", "version": 1, "name": "window",
  "lights": [
    { "id": "key", "type": "directional", "enabled": true, "color": "#fff6ed", "kelvin": 6000, "intensity": 1.2,
      "position": [-1.59, 0.4, 1.14], "target": [0, 0, 0], "castShadow": true,
      "shadow": { "radius": 10, "bias": -0.0004, "normalBias": 0.0015, "mapSize": 1024 } },
    { "id": "window", "type": "rect", "color": "#fffefa", "intensity": 6, "position": [-0.7, 0.15, 0.5],
      "target": [0, 0, 0], "width": 0.8, "height": 1.1 }
  ],
  "env": { "source": "hdri", "hdri": "lebombo", "rotation": 90, "intensity": 0.45 },
  "scene": { "background": { "type": "css" }, "backdrops": [] },
  "tone": { "operator": "neutral", "exposure": 1 }
}
```

- Positions and targets are metres relative to the head's centre (+x screen right, +y up, +z toward the viewer),
  so presets survive a new head. Directional lights only use the direction (position − target).
- `type`: `directional | point | spot | rect | hemisphere`; per type: `distance`/`decay` (point, spot), `angle`
  (degrees)/`penumbra` (spot), `width`/`height` (rect), `groundColor` (hemisphere). `kelvin` is informational;
  `color` is applied.
- A rig light (`key`, `fill`, `rim`, `rim2`, `hemi`) missing from `lights` is turned off; its type can't change.
  Other ids are created. At most 16 lights, 8 backdrops.
- `env.source`: `studio | camera | hdri`; `scene.background.type`: `css | color | gradient | env`; `tone.operator`:
  `neutral | agx | aces | none`. Omitted `env`, `scene`, `tone` take the defaults (studio at 0.32, CSS, Neutral 1.0).
- `version` is bumped on incompatible changes; new optional fields don't bump it.

## Testing

- `src/test/expressions.test.ts`: the library keeps the measured weights, envelopes, replacement, reduced motion, the
  mouth under closures and f/v, and the director's rate limits and sad-news rule.
- `npm test`: `src/test/voice.test.ts` (energy VAD, voice controller, state machine, command matcher, gaze),
  `src/test/vad.test.ts` (neural VAD state machine on synthetic probability/energy sequences: start, hysteresis,
  hangover, extension, barge-in; `VoiceInput` with an asynchronous scorer: ordering, stalls, fallback) and
  `src/test/player.test.ts` (player timing on a fake Web Audio clock: gapless scheduling, lead, underrun
  re-anchoring, the audible clock lip-sync uses, filler hand-off).
- `npx tsx tools/vad/eval.ts [--sweep] [--write]`: offline VAD evaluation. Scenes from real speech (Owyn's filler
  clips decoded by headless Chrome, macOS `say` sentences and slow phrases; cached in `tools/vad/.cache/`, never in
  git) mixed with synthetic room noise, music, clatter and Owyn's voice echoed at -20/-12 dB while he talks, run
  through the real `VoiceInput` with both VADs (Silero runs in Node on the same WASM). Reports false starts, false
  barge-ins, missed starts, premature ends, clipped starts (later than the 300 ms pre-roll), start and
  end-of-speech latency, and Silero's CPU per window; `--sweep` tries hangover, probability and barge-in settings.
- `npx tsx scripts/check-vad.ts http://127.0.0.1:<port>`: headless Chrome with a fake mic playing speech; checks
  the Silero worker loads its WASM and model from the same origin, the probability rises and the VAD starts, prints
  load/inference/lag, and that `?vad=energy` loads nothing.
- `npx tsx scripts/check-page.ts http://127.0.0.1:<port> [--voice q.wav] [--shot out.png]` (needs a running server
  and Google Chrome, or `CHROME_PATH`): loads `?debug=1&clay=1`, checks the panel, captions and text input are
  hidden and the AI label visible, taps start, checks the intro is gone and the mic is hands-free, toggles the panel
  with <kbd>`</kbd>/<kbd>Esc</kbd>. getUserMedia is stubbed with a stream playing a WAV (silence by default; Chrome's
  fake capture device hangs on macOS without a mic grant). With `--voice` it runs a real voice turn and prints
  latency; screenshots are clay at 1280x800, 390x844 and 844x390.
- `src/settings/settings.test.ts`: registry consistency, URL parsing and validation, precedence, persistence and
  migration, debug-only gating, effective params and share-URL round trip, and that settings.md is current.
- `npx tsx scripts/check-wind.ts http://127.0.0.1:<port> [--shot prefix]` (running server, built client): no wind
  visual by default; with `?debug=1&wind=fan&clay=1` the fan and streamlines are in the scene, the HUD reads the fan
  preset, blades and lines move between frames; a slider moved while Off switches Wind to Custom; `WIND_GLSL` run on
  the GPU (with `HAIR_SPRING_GLSL`) with the model turned 90° and 180° moves the same world points the same way, and the fan stays put while
  `?clay=skin&wind=fan&orbit=1` is turned 90°. Clay only.
- `npx tsx scripts/check-settings.ts http://127.0.0.1:<port> [--shot out.png]` (Chrome; no server needed): the menu
  shows only public settings to visitors, Advanced reveals the rest, changes persist across a reload, a URL param
  overrides a saved value (badge), Reset all clears storage, `?debug=1` shows everything. Always `?clay=1`.
- `src/test/camera.test.ts`: coordinate mapping, URL config, One Euro smoothing, the tracker, and the attention
  policy (holds, glances, newcomers, speaker, nobody) on synthetic detections with a seeded random.
- `src/test/vision-*.test.ts`, `e2e/vision.e2e.ts`: [covered pictures](#covered-pictures-srcvision), the second with the real models in Chrome.
- `src/test/vision-look.test.ts`, `e2e/look.e2e.ts`: [What do you see?](#what-do-you-see-srcvisionlookts), the second from question to answer with the real server and fake picture models.
- `npx tsx scripts/check-camera.ts http://127.0.0.1:<port>`: the camera is off by default (no video request, no
  indicator, no `/camera/` files loaded); with `?camera=1` a stubbed camera (it films the page's own clay head, which
  BlazeFace detects) starts, the indicator shows, the detector runs and finds a face, the panel toggle turns it off,
  and nothing is requested from another origin.
- `src/scenedebug/preset.test.ts`: scene presets: every built-in round-trips, defaults, clamping and normalisation,
  rejection of malformed input (bad JSON, format, version, types, colours, ids, duplicates, unknown HDRIs, too many
  lights), `?scene=`/`?preset=` parsing (same-origin `/scenes/` only) and colour temperature.
- `src/test/facepulls.test.ts`: face pulls on a synthetic face: nothing changes at the defaults, turn, move, strength and
  width, hair follows, lip contact, the lips' seal over a changed jaw, saving per head, rejection of bad JSON.
- `src/test/pullpresets.test.ts`: the built-in presets, midpoint, saving, renaming, deleting, export and import per head.
- `npx tsx scripts/check-pulls.ts http://127.0.0.1:<port> [head] [--shot <prefix>]`: opens the section on clay, drags a ball and a
  tip, holds, copies, reloads, resets and imports. Needs a head in `public/models`.
- `npx tsx scripts/check-scenedebug.ts http://127.0.0.1:<port> [--shot <prefix>]`: a plain visit gets
  the default scene without the editor chunk, `?preset=plain` fetches no HDRI; `?scenedebug=1&clay=1` shows the panel with the rig's lights, loading `gallery` adds the spot,
  backdrop and HDRI, reset restores the rig, a bad import is reported; `?scene=dramatic`, an inline `?preset=` (light
  count and world positions checked) and a `/scenes/` file apply without the panel. Screenshots are clay.
