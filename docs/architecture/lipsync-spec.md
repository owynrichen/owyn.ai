# Lip-sync quality: diagnosis, options and spec

Last reviewed: 2027-01-01

Status: research and spec (bead owyn-vwb.9, 2026-12-23); tier A is built (results in 4.2; section 1 describes the
pipeline before it) and fitted to Owyn's own mouth (5.1) and to how it moves (4.3, 5.2). Tiers B and C are beads under owyn-vwb. Current pipeline: [session-protocol.md](session-protocol.md)
(`visemes.ts`, `phonemes.ts`) and [client.md](client.md#lip-sync) (`src/lipsync.ts`, `src/avatar.ts`).

Owyn (2026-12-23): "more realistic mouth movements and phoneme mapping, it doesn't look good right now and needs to
be better."

## 1. Diagnosis

Sources: a shape-key audit of the shipped heads (`npx tsx tools/lipsync/shapes.ts public/models/<head>.glb`, new in
this change: geometry only, no photos, no rendering), the timing measurement on the 15 filler clips
(`tools/lipsync/measure.ts`, since replaced by `eval.ts`), and a code read of the mapper and blender. A rendered frame-strip review on the
clay/preview heads is the first follow-up bead (owyn-vwb.10), because the same tool is needed for every later
evaluation.

### 1.1 Shape keys before owyn-vwb.11 (head.glb; head-owyn-b2 gives the same numbers: the viseme keys come from the same template)

Lip-region motion per key, mm (`width` = corner span change, `protr` = forward motion of the lips, `upper`/`lower` =
vertical motion of each lip, `teeth`/`tongue` = how far the lower teeth / tongue move with the key):

| key | max | width | protr | upper | lower | teeth | tongue | should be |
|---|---|---|---|---|---|---|---|---|
| viseme_aa | 28.4 | +0.3 | -5.3 | -2.0 | -11.8 | 21.2 | 19.3 | OK (jaw-dominated) |
| viseme_O | 22.8 | -1.0 | **-0.6** | -0.9 | -9.2 | 13.7 | 12.4 | rounded: width -6..-10, protr +3..+5 |
| viseme_U | 14.0 | -5.7 | +3.6 | +0.1 | -3.6 | 4.6 | 4.1 | close to right; could be smaller aperture |
| viseme_CH | 14.7 | -1.2 | +1.3 | -0.2 | -5.1 | 6.1 | 5.5 | flared/protruded lips (protr +3..+4), teeth near-closed |
| viseme_RR | 10.7 | -2.2 | +1.5 | -0.1 | -3.6 | 4.6 | 4.1 | OK-ish (rounded) |
| viseme_FF | 4.2 | +0.4 | -1.1 | -0.1 | **-0.6** | 3.0 | 2.8 | lower lip **up and in** to the upper teeth (rollLower) |
| viseme_PP | 5.8 | +3.0 | -0.5 | +0.1 | +1.7 | 0 | 0 | OK (closes, presses) |
| viseme_TH | 11.8 | +0.7 | -2.4 | -0.9 | -4.8 | 9.1 | 11.4 | tongue tip **forward between the teeth**; tongue only follows the jaw |
| viseme_DD / nn | 10.1 / 8.1 | | | | | 7.6 / 6.1 | 6.9 / 5.5 | tongue tip up to the ridge; the jaw nearly closed (~3 mm teeth gap, not 8) |
| viseme_E / I | 14.3 / 7.8 | +3.4 / +4.0 | | | | | | OK (spread) |
| mouthFunnel / Pucker | 17.4 / 16.3 | +1.0 / -8.6 | +3.6 / +5.2 | | | | | good keys, **unused during speech** |
| tongueOut | 9.7 | | | | | 7.6 | 28.8 | the only independent tongue key |

### 1.2 Defects, in order of visible impact

1. **No rounding on O** (and weak on CH/SH/R): viseme_O is a jaw drop with no protrusion and almost no narrowing, so
   "so", "go", "know", "oh" look like "ah". Rounding is the single most legible cue after bilabial closure.
2. **Jaw and lips locked together.** Every viseme key carries its own jaw (`teeth` column) and `JAW[]` adds more;
   there is no independent jaw channel (JALI's "JA" axis) and no lip channel (the "LI" axis). Loud/soft speech can
   only scale the whole shape, so quiet speech is a smaller copy of loud speech instead of the same lips with less jaw.
3. **Too few distinct shapes and wrong phoneme classes.** 15 Oculus visemes; AH (schwa, the most frequent vowel), AE
   and AA all map to the widest `aa`, so unstressed syllables open as wide as stressed ones (a "flapping" look).
   L maps to `nn`, ER to `RR`, HH has no shape; stress digits from CMUdict are thrown away.
4. **FF is wrong**: the lower lip drops instead of tucking under the upper teeth; F/V (frequent: "of", "have",
   "very") read as a slack mouth.
5. **Tongue never articulates**: it moves only with the jaw. TH/DH ("the", "that", "think": very frequent) should show
   the tip at the teeth; L/T/D/N show the tip on the ridge when the mouth is open. Teeth/tongue materials are bead
   owyn-9ah.57.
6. **Upper lip never lifts** (`upper` <= 0 on every viseme), so the upper teeth barely show on E/I/aa; real speech
   shows the upper incisors on most open vowels. With no teeth show the mouth looks like a dark hole.
7. **Perfectly symmetric, identical repetitions**: the same phoneme yields the same weights every time; no left/right
   bias, no per-syllable variation, no corner (`mouthSmile`/`Dimple`/`Stretch`) or cheek motion. Speech suppresses the
   expression keys (`MOUTH_EXPRESSION` x `keep`) instead of layering on them, so a smiling Owyn stops smiling to talk.
8. **No prosody**: brows and nods follow mouth opening (`speech` in avatar.ts), not stressed syllables or pitch, so
   emphasis lands on every open vowel rather than on the stressed word.
9. **Timing** (measure.ts, current defaults, 15 fillers): mouth-vs-loudness lag -11 ms mean but per-clip spread -55 to
   +200 ms ("give me a second": +200 ms, r 0.54); bilabial closure centre error mean -14 ms, **abs 50 ms**; r 0.75.
   Inside a word the phonemes are spread by fixed duration ratios across the ElevenLabs character span, so a long
   vowel and a short stop get the wrong share; the alignment itself is often 30-60 ms off (owyn-vwb.8). Closures are
   snapped to the envelope dip, everything else is not.
10. **Smoothness**: dominance curves are fine, but the final per-key exponential smoothing (18 ms) acts on viseme
    weights, so two neighbouring visemes with different jaw both ramp at once and the jaw "double-steps" through
    vowels; the jaw needs its own critically-damped (spring) channel with a velocity limit (~0.3 m/s at the chin).

What already works: bilabials close fully (PP max 0.94, openness 0 at the closure), the mouth is shut in silence,
output latency is compensated.

### 1.3 Mouth keys since head-owyn-a10 / b3 (owyn-vwb.11)

`tools/blender/mouth_keys.py` (run by `head_mouthkeys_build.py`) gives any head built from the template three separate
channels. All 67 old names still exist; 11 are new (78 on `head`, `teeth-lower` and `tongue`). A head has them if
`morphTargetDictionary` contains `lipRound`.

| channel | keys | moves |
|---|---|---|
| jaw | `jawOpen` (redefined) | lower lip, chin, lower teeth, tongue; upper lip and nose stay still. 1 = 23 mm between the incisors, speech needs 0-0.55 |
| lips | `lipRound` (O), `lipSpread` (E/I/S), `lipClosed` (P/B/M), `lipTuck` (F/V), `lipFlare` (CH/SH), `lipUpperUp`, `lipLowerDown`, `lipSeal`; `mouthPucker` (U/W) and `mouthFunnel` (redefined) | lips only: teeth and tongue exactly 0 |
| tongue | `tongueTipUp` (T/D/N/L), `tongueTipForward` (TH), `tongueBack` (K/G) | tongue only: head exactly 0 |

Rules for a blender that uses them:

- **`lipSeal` = `jawOpen` / 0.4** (clamped) whenever `lipClosed` is on, scaled by the same weight: it cancels the jaw at
  the lips, so p/b/m stay sealed with the jaw open up to 0.4. Alone it pushes the lips through each other.
- `tongueTipForward` needs `jawOpen` >= 0.15 (the tip passes between the incisors); `tongueTipUp` touches the ridge at
  `jawOpen` 0.05-0.15 and needs no more than about 0.3.
- **`lipTuck` belongs with `jawOpen` 0.1** (`TUCK_JAW`): the key already contains the lift that jaw takes, so the upper
  incisors rest on the lip there and nowhere else. Wider and the lip can't reach; shut and it runs into the lower teeth.
- `lipFlare` goes with `jawOpen` 0.05 or less and no `lipRound`: it is a flat, nearly square opening with the closed
  teeth in it. Rounding turns it into a small "oh".
- `mouthPucker` + `mouthFunnel` add up to a round O at 0.5/0.5. Don't stack `lipRound`, `lipFlare` and
  `mouthPucker` beyond a total of about 1.2.
- `viseme_*` are these mixes, **jaw included** (`VIS` in `mouth_keys.py`), so a client that only knows visemes gets
  the better shapes. Use either the visemes or the channels for a sound, never both. `mouthClose` is unchanged (a light
  press, not ARKit's jaw corrective: that is `lipSeal`).

| viseme | mix |
|---|---|
| PP | lipClosed 1 |
| FF | lipTuck 1, jawOpen .1 |
| TH | tongueTipForward 1, jawOpen .17, lipUpperUp .3, lipLowerDown .2 |
| DD | tongueTipUp 1, jawOpen .12, lipSpread .15, lipUpperUp .3, lipLowerDown .3 |
| kk | tongueBack 1, jawOpen .2, lipSpread .15, lipUpperUp .3, lipLowerDown .2 |
| CH | lipFlare 1, jawOpen .03, tongueTipUp .4 |
| SS | lipSpread .5, jawOpen .03, lipUpperUp .45, lipLowerDown .55 |
| nn | tongueTipUp 1, jawOpen .14, lipSpread .1, lipUpperUp .3, lipLowerDown .2 |
| RR | lipRound .45, lipFlare .3, jawOpen .1, tongueBack .3 |
| aa | jawOpen .55, lipUpperUp .5, lipLowerDown .35 |
| E | jawOpen .28, lipSpread .5, lipUpperUp .5, lipLowerDown .3 |
| I | jawOpen .12, lipSpread .9, lipUpperUp .45, lipLowerDown .45 |
| O | jawOpen .25, lipRound 1 |
| U | jawOpen .08, mouthPucker 1, lipSeal .08 |

The upper teeth also moved: the template's incisor edge sat 7 mm above the lip line, so they never showed and F/V had
nothing to touch. It now sits at the lip line, hidden at rest.

Audit (`tools/lipsync/shapes.ts`, mm; `width` is now measured at the ends of the lip seam, so it differs from the table in
1.1; `show` = upper / lower front teeth visible; `lip-U` = lower lip to upper incisors; `tongue-T` = tongue to teeth,
negative = inside a tooth):

| key | head | width | protr | gap | show | lip-U | tongue-T |
|---|---|---|---|---|---|---|---|
| viseme_O | a9 | -8.4 | -0.6 | 21.9 | 0 / 8.7 | 22.9 | 1.5 |
| | a10 | -19.4 | +3.6 | 12.4 | 3.7 / 3.0 | 10.3 | 2.1 |
| | b3 | -22.2 | +3.9 | 12.3 | 3.2 / 3.4 | 8.7 | 2.1 |
| viseme_U | a9 | -11.3 | +3.6 | 10.9 | 0 / 5.5 | 15.8 | 1.5 |
| | a10 | -15.9 | +5.7 | 2.3 | 0.5 / 0 | 8.2 | 2.5 |
| viseme_CH | a9 | -7.6 | +1.3 | 14.6 | 0 / 7.4 | 16.5 | 1.5 |
| | a10 (first) | -15.7 | +4.1 | 7.0 | 3.2 / 3.0 | 7.4 | 4.9 |
| | a10 (owyn-vwb.20) | -12.3 | +5.2 | 7.4 | 6.6 / 0.4 | 7.8 | 4.6 |
| viseme_FF | a9 | +0.7 | -1.1 | 3.0 | 0 / 0.8 | 10.5 | 1.5 |
| | a10 (first) | -0.4 | -1.1 | 1.6 | 1.5 / 0 | **1.5** | 2.7 |
| | a10 (owyn-vwb.20) | -0.8 | -1.7 | 4.5 | 4.3 / 0 | **0.7** | 2.5 |
| viseme_TH | a9 | -0.4 | -2.4 | 8.9 | 0 / 2.0 | 15.2 | **-0.9** |
| | a10 | -1.7 | -0.8 | 7.3 | 1.7 / 1.9 | 6.9 | 0.0 |
| viseme_aa | a9 | -2.2 | -5.3 | 23.2 | 0 / 5.9 | 28.2 | 1.5 |
| | a10 | -5.4 | -2.6 | 20.0 | 2.6 / 4.5 | 15.1 | 1.2 |

Eval with the viseme-only client (before tier A, all 31 clips): f/v lip to teeth 10.8 -> 2.4 mm (a10) / 2.1 (b3), rounded
vowels' protrusion 1.6 -> 3.7 / 3.5 mm, jaw velocity violations 0.95 -> 0.41 per s, p/b/m closed 100 % as before.

`tongueOut` still passes 2 mm into the lower teeth (it did before); it isn't used in speech.

a11 / b4 have the same keys with new teeth and tongue; their numbers are in [pipeline.md](../art/pipeline.md).

### 1.4 Upper-face keys since head-owyn-b7 / a12 (owyn-vwb.25)

`tools/blender/face_keys.py` (run by `head_b7_build.py`) rebuilds the keys above the mouth on any head from the template,
placed by that head's own eyeballs, lid margins, brow cards and lip seam. Three keys are new (81 on `head`); a head has the
rig if `morphTargetDictionary` contains `corrWorry`. Every other key is bit-identical, and `mouthSmile*` changed only off the lips.

mm at weight 1, measured on the front skin of the brow, lid and cheek (b7; a12 is within 1 mm):

| key | before (b5) | now | ARKit-like range |
|---|---|---|---|
| `browInnerUp`, inner brow | 0.5-0.8 (the forehead moved, not the brow) | 9.8, fading to 0 at the outer end | 8-12 |
| `browDown*`, inner brow | 1.8-2.5 down | 6.7 down, 2.5 inward | 4-6 (more here: Owyn's own brows drop 5-6 at 0.6) |
| `browOuterUp*`, outer brow | 0.3-2.5 | 8.8 | |
| `eyeSquint*`, lower lid | 0.2-0.4 (it lowered the upper lid 2.7 instead) | 2.0-2.7 up | 2-3 |
| `cheekSquint*` | 0.6 | 4.4 up and out, pushes the lower lid | 3-5 |
| `cheekPuff` | 3.9 | 6.7 | |
| `mouthSmile*` | nothing above the nostrils | cheek bulge and fold | |
| `noseSneer*`, `mouthShrugLower`, `eyeWide*` | mostly nose or lip | nostril and fold, chin (4.6), upper lid (3.3) | |

`corrWorry` (= `browInnerUp` x mean `browDown`) and `corrSmileSquint*` (= `cheekSquint` x `eyeSquint`) repair the two
pairs that don't add up: brows raised and drawn together, and the lower lid pushed twice. `src/facerig.ts` sets them.

Since b16, `corrSmileJaw*` (= `mouthSmile*` x `jawOpen` / 0.17, at most 1) keeps the corners of an open smile up. It gives way to `lipClosed`, `lipRound` and
`mouthPucker`, so speech keeps its shapes. b16's other new keys, and `cheekPuff`'s new size: [pipeline](../art/pipeline.md#head-owyn-b16-expression-keys-from-his-own-depth-2026-12-30).

Since b17, `corrSmileShut*` lifts both lips and the corners when he smiles with his lips shut, as his whole mouth rises then. It is `mouthSmile*` above 0.15
(a talking face's faint smile stays as it was), less as the jaw or lips part, and gone on any lip-sync lip key, so speech keeps its shapes:
[b17](../art/pipeline.md#head-owyn-b17-the-grin-smirks-frown-shut-smile-and-lower-lids-2026-12-30).

### 1.5 The smile's direction, since head-owyn-b9 (owyn-vwb.31)

Owyn on b7: the smile pulls too high, "like a clown". Height was not the problem, the missing outward pull was. `mouthSmile*`
pulled from a narrow spot 6 mm inside the corner, and mostly up. b9 is b7 with that turned, moved out, widened and strengthened,
and `cheekSquint*` and `mouthPress*` (which lifted the same area) turned 15 degrees outward.

`npx tsx tools/lipsync/pulls.ts <head.glb>`, left side, weight 1, mm at 60 mm between the eyes:

| `mouthSmileLeft` | b7 | b9 |
|---|---|---|
| Corner: out / up / back | 3.0 / 6.5 / 3.4 | 6.0 / 6.9 / 5.7 |
| Corner's angle, from the front | 65° | 49° |
| Corner's angle, along the face | 55° | 40° |
| Centre of the pull, from the midline | 21.8 | 25.1 |
| Width (sigma) | 5.5 | 7.7 |
| Furthest-moved point | 12.7 | 15.9 |

Against his own video (`tools/lipsync/smile.py`, MediaPipe on both, clay renders of the head), mouth corner, out / up mm and angle:

| | Owyn | b7 | b9 |
|---|---|---|---|
| warm | 5.7 / 10.2, 61° | 2.3 / 8.1, 74° | 5.6 / 7.1, 52° |
| polite | 3.4 / 6.9, 64° | 1.1 / 5.2, 78° | 2.5 / 4.2, 59° |
| amused | 8.5 / 11.3, 53° | 3.5 / 10.2, 71° | 6.2 / 8.5, 54° |
| grin | 8.1 / 8.8, 48° | 4.3 / 10.8, 68° | 5.7 / 8.2, 55° |
| proud | 8.7 / 10.8, 51° | 4.0 / 10.5, 69° | 6.6 / 8.0, 50° |
| agree | 4.0 / 9.1, 67° | 1.0 / 5.9, 80° | 4.2 / 5.2, 51° |

Still different: b9's corners rise less than his (by 0.6 to 3.9 mm), "agree" goes 16° too far outward, and the lower lid rises up to 1.8 mm where his
rises up to 1.1. Lip-sync is unchanged: P/B/M closed 100 %, F/V 95.5 %, CH/SH 95.2 % on both heads, and
also with extreme pulls on the jaw and smile (`eval.ts --pulls <json>`). Rounded width 78.5 to 78.8 %; the rest is within noise.

**head-owyn-b10** has Owyn's own changes on top of b9 (owyn-vwb.32). At weight 1 the left corner moves 5.2 out / 2.3 up / 5.1 back:
23° from the front, 17° along the face. In the expressions, against the same video:

| | Owyn | b9 | b10 |
|---|---|---|---|
| warm | 5.7 / 10.2, 61° | 5.6 / 7.1, 52° | 4.7 / 3.7, 38° |
| polite | 3.4 / 6.9, 64° | 2.5 / 4.2, 59° | 2.7 / 2.8, 46° |
| amused | 8.5 / 11.3, 53° | 6.2 / 8.5, 54° | 3.5 / 2.4, 35° |
| grin | 8.1 / 8.8, 48° | 5.7 / 8.2, 55° | 1.5 / 1.4, 43° |
| proud | 8.7 / 10.8, 51° | 6.6 / 8.0, 50° | 3.8 / 2.6, 35° |
| agree | 4.0 / 9.1, 67° | 4.2 / 5.2, 51° | 2.7 / 2.7, 45° |

So b10 is further from the video than b9 in every one of these, most of all where `mouthUpperUp*` joins in (amused, grin, proud).
It is what he tuned by eye; whether it holds in the expressions is a question in his review. Lip-sync is as b9's.

**Video match** (a [Face pulls preset](client.md#face-pulls), fitted by `tools/lipsync/pullfit.ts`, not baked) on b10,
and the midpoint between it and his own values, read the same way:

| mouth corner out / up, mm | Owyn | b10 | Midpoint | Video match |
|---|---|---|---|---|
| warm | 5.7 / 10.2 | 4.7 / 3.7 | 7.4 / 5.9 | 7.6 / 9.9 |
| polite | 3.4 / 6.9 | 2.7 / 2.8 | 2.2 / 2.7 | 3.3 / 5.3 |
| amused | 8.5 / 11.3 | 3.5 / 2.4 | 6.1 / 5.1 | 7.9 / 9.9 |
| grin | 8.1 / 8.8 | 1.5 / 1.4 | 5.2 / 5.1 | 8.5 / 9.1 |
| proud | 8.7 / 10.8 | 3.8 / 2.6 | 7.4 / 5.6 | 9.0 / 9.4 |
| agree | 4.0 / 9.1 | 2.7 / 2.7 | 5.2 / 4.4 | 6.7 / 9.0 |

Video match goes too far outward on warm and agree (1.9 and 2.7 mm). The open smiles still don't part the lips.

To change pulls by hand: [Face pulls](client.md#face-pulls).

## 2. State of the art (checked 2026-12-23)

### 2.1 Audio-driven, ARKit-52 output

| model | output | runs where | latency | licence | fit for owyn.ai |
|---|---|---|---|---|---|
| **NVIDIA Audio2Face-3D** v3.0 (diffusion) / v2.3 (regression, 18M) ([repo][a2f], [paper 2508.16401][a2f-paper], Aug 2025) | 52 ARKit + 16 tongue weights (via its blendshape solver), no head motion | CUDA/TensorRT GPU (SDK C++, MIT); ONNX weights on HF | v2.3 ~0.26 s look-ahead, v3.0 ~0.75 s (per callable's table) | SDK MIT; training framework Apache; **weights: NVIDIA Open Model License** (commercial use allowed, attribution and NVIDIA's terms); Audio2Emotion weights only usable with A2F; NIM container under NVIDIA's enterprise terms | Best quality bar, tongue included. Needs an NVIDIA GPU: the art PC's 2070 (shared with wiz-war) or the proposed 24 GB box ([local-engines.md](local-engines.md)); not on the k3s CPU nodes |
| **callable-lipsync** tiny 17M / nano 2.4M ([README][callable]) | 51 ARKit (no tongueOut) + head rotation | CPU, Python or **browser WASM** (onnxruntime-web) | 0.16 s audio look-ahead (tiny: 0-0.64 s); ~6 ms per 40 ms frame in WASM | **Apache-2.0** | Strongest browser/server-CPU candidate; vendor benchmarks only, must be verified on Owyn's voice |
| **LAM Audio2Expression** (Alibaba 3DAIGC, Apr 2025, [repo][lam]) and its CPU ONNX ports (wav2arkit_cpu, omote lam-a2e) | 52 ARKit @ 30 fps | server CPU/GPU; ports run on CPU (22x real time claimed), a 192 MB fp16 browser build exists | streaming, ~1-2 s windows in the ports | code and weights **Apache-2.0** (wav2vec2-base, Apache) | Good server-CPU option on k3s; heavier than callable |
| EmoTalk (ICCV 2023) | 52 ARKit | GPU, whole clip | offline | **CC BY-NC 4.0**: not usable on a public site | no |
| FaceFormer / CodeTalker / UniTalker / DiffPoseTalk | FLAME/mesh vertices (UniTalker has an ARKit head) | GPU, offline-grade | whole clip | MIT / MIT / Apache, but FLAME model files have their own non-commercial licence | research only; would need retargeting |
| met4citizen HeadAudio ([repo][headaudio], Dec 2025) | Oculus visemes from MFCC in an AudioWorklet | browser | real time | MIT | weaker than our text-driven track (its own README says so) |
| NeuroSync (AnimaVR) | 61 ARKit/LiveLink | server | | check before use (custom licence) | not evaluated |

Commercial bar: MetaHuman Animator's audio-to-animation (UE 5.5+) and NVIDIA ACE produce full-face curves from audio
with tongue and jaw separated; ElevenLabs/HeyGen/Synthesia talking heads are video-diffusion models (pixels, not rigs),
which set the realism bar but are not usable for a real-time 3D head. All of the audio-driven rigs share the traits
this head lacks: rounding, jaw-lip independence, corner and cheek motion, asymmetry and per-syllable variation.

### 2.2 Procedural

- **JALI** (Edwards, Landreth, Fiume, Singh, SIGGRAPH 2016): every phoneme gets a lip shape and a jaw value, and two
  global axes scale them separately (JA = jaw activation, LI = lip activation) from the audio's loudness and pitch;
  plus lip-heavy phonemes keep their lips at low JA. This is the fix for defect 2.
- **Cohen-Massaro dominance coarticulation** (1993): already in `lipsync.ts`; extend it per channel (lips, jaw, tongue
  have different dominance: e.g. lip rounding of /u/ spreads 2-3 phonemes ahead, "anticipatory rounding"; the tongue
  is free during bilabials).
- **Per-phoneme ARKit tables** (39 ARPAbet phonemes x ~20 mouth keys) instead of 15 visemes: what
  Audio2Face/LiveLink output, and what MediaPipe measures from video, so it can be fitted to Owyn's face (section 5).
- **Micro-variation**: per-syllable random gain (+-10 %), a persistent per-speaker asymmetry (one corner 5-15 % stronger,
  `jawLeft/Right` +-0.03), corners following the underlying expression.
- **Prosody**: stressed syllables (CMUdict stress 1) and pitch peaks drive `browInnerUp`/`browOuterUp` pulses and small
  head nods (5-10 % of beats; never on every syllable).

### 2.3 Timing

- ElevenLabs character timestamps: measured 30-60 ms off the audio (owyn-vwb.8); per-phoneme timing inside a word is
  our guess.
- **Forced alignment on the server**: CTC alignment with a wav2vec2 English model (torchaudio's
  `WAV2VEC2_ASR_BASE_960H`, Apache/MIT-compatible) or **Montreal Forced Aligner** (MIT; Kaldi; batch, good for the
  pre-baked fillers and greetings). **Avoid `MMS_FA`**: its weights are CC BY-NC 4.0 ([torchaudio docs][mmsfa]).
  Live alignment adds ~20-50 ms of CPU per sentence on the k3s nodes; cheaper still, refine only stops, fricative
  onsets and vowel onsets against the audio envelope and spectral flux (extends the existing closure snap).

### 2.4 Ground truth

**MediaPipe Face Landmarker** (Face Mesh V2 + Blendshape V2, Apache-2.0 per the model cards) outputs the same 52 ARKit
names from front-on video at 30-60 fps. Its mouth curves are noisy and under-predict `mouthFunnel`/`Pucker`/tongue, so
use it per phoneme (averaged over many tokens) and for timing, not frame-exact.

## 3. Recommendation

### Tier A: procedural upgrade in the browser (do first; no new latency, no cost)

1. **Head keys** (art; blocks the table): fix `viseme_O` (rounded, protruded), `viseme_FF` (lower lip tucked under the
   upper teeth), `viseme_CH` (flared protrusion); add separate tongue keys (`tongueTipUp`, `tongueTipForward` for TH,
   `tongueBack`) and an upper-lip lift that shows the incisors; make the viseme keys **jaw-free** (lips only) so the jaw
   is its own channel. Tie in owyn-9ah.57 for the teeth/tongue look. Budget: +3-5 keys.
2. **Mapper** (`phonemes.ts`): keep phonemes and stress in the track. Protocol stays compatible: add optional
   `phoneme` and `stress` fields to each `visemes` item (old clients ignore them).
3. **Blender** (`lipsync.ts`): per-phoneme ARKit table with three channels (lips, jaw, tongue), each with its own
   dominance and spring; JALI JA/LI from the envelope (JA) and spectral tilt/pitch (LI); schwa and unstressed vowels
   at ~50 % jaw; anticipatory rounding; asymmetry and micro-variation; layer speech on the current expression instead
   of suppressing it (keep corners from a smile, add only deltas).
4. **Prosody**: brow/nod pulses on stressed syllables of content words.
5. **Timing**: refine vowel and stop onsets against the envelope as closures already are; pre-baked clips (fillers,
   greetings) re-aligned offline with MFA.

Expected: fixes defects 1-8 for the cost of art time and ~2-4 days of client work. Latency unchanged.

### Tier B: audio-driven model streaming ARKit curves

Run **callable-lipsync tiny** (Apache, CPU) on the session server, or Audio2Face-3D v2.3 on a GPU box for the
installation, on the TTS audio as it streams; send a new optional message `blendshapes {t0, fps, names[], frames:
number[][]}` (quantised to 8 bits, ~1.5 KB/s at 30 fps for ~25 mouth/jaw/cheek keys) alongside the PCM. The client
plays it on the audio clock like visemes; a head without ARKit keys or a turn without frames falls back to visemes.

- Latency: the model needs 0.16 s of audio ahead (callable) or 0.26 s (A2F v2.3) before it can emit the first frame;
  the server already has each sentence's audio before the client plays it, so delay the first audio by at most that
  look-ahead on the first sentence only (~+0.1-0.2 s to first sound) or start on visemes and cross-fade to the model
  after 0.2 s (zero added latency).
- Cost: callable tiny ~1 ms per 40 ms frame on one CPU thread: ~3 % of a core per active conversation on the k3s
  nodes; A2F needs a GPU (the 24 GB box option, ~$700-1,600, shared with local engines).
- Running it in the browser (onnxruntime-web, 17.7 MB) is possible but costs download and phone CPU; server-side is
  preferred for the public site, client-side for the kiosk only if the box has spare CPU.

### Tier C: hybrid (the target)

The model's curves for the face (jaw, cheeks, corners, natural variation, timing from the audio itself), with the
text-driven phoneme track enforcing the things models get wrong: full bilabial closure on p/b/m, labiodental tuck on
f/v, rounding on o/u/w, tongue on TH/L. Blend per channel: `max(model, rule)` for closure, rule-weighted for rounding,
model for everything else. Then fit both to Owyn's own curves (section 5).

**Order**: tier A now (it also produces the better shape keys tier B/C need), a tier-B spike with callable-lipsync
measured against tier A on the same clips, then C if B wins on the metrics.

## 4. Evaluation

`tools/lipsync/eval.ts` (first written as an extension of `measure.ts`) and a rendered frame-strip tool (headless Chromium, clay head, fixed camera,
60 fps PNG strips of known sentences and fillers, plus the per-frame weights as CSV). Metrics, per clip and overall:

| metric | how | target |
|---|---|---|
| bilabial closure | for each p/b/m (forced-aligned): min lip gap (rendered lip-landmark distance) within +-40 ms of the audio's closure | gap 0 on >= 95 %, centre error abs < 25 ms |
| labiodental | f/v: the upper incisors' edge within 1 mm of the lower lip's surface (mean of five places) and >= 1.5 mm of upper teeth seen from the client's camera, for >= 60 ms on end | >= 90 % |
| palatal | ch/sh/zh/jh, mid-phone: protrusion >= 3 mm, width 62-90 % of neutral, lip gap near the corners >= 75 % of the middle's (square), lower teeth dropped <= 2 mm, >= 1.5 mm of upper teeth seen | >= 90 % |
| rounding | mouth width at o/u/w/oh vs at neutral; protrusion | width <= 85 % of neutral, protr >= 3 mm |
| opening vs audio | correlation of jaw opening with the loudness envelope at the best lag; the lag | r >= 0.8, lag within +-20 ms on every clip |
| stress | mean jaw on stressed vs unstressed vowels | ratio >= 1.4 |
| smoothness | jaw jerk / velocity limit violations per second | 0 velocity violations, jerk below tier-A baseline |
| variation | std of the same phoneme's peak weights across tokens; L/R asymmetry | 5-15 %, not 0 |
| vs Owyn (with his video) | per-blendshape RMSE and correlation, per-phoneme mean pose distance, against MediaPipe curves of his real face on the same script (audio of his recording fed through our pipeline) | lower RMSE than tier A on the 10 mouth keys that matter most (jawOpen, mouthClose, Funnel, Pucker, Lower/UpperDown/Up, Stretch, RollLower) |
| subjective | Owyn A/B blind on 10 clips | prefers the new version |

### 4.1 Tools (owyn-vwb.10)

- `npx tsx tools/lipsync/eval.ts [--head <glb>] [--out <dir>]`: drives a head as the client does (`src/lipsync.ts` ->
  `src/mouth.ts`, 60 fps) and measures the lips on its geometry (no rendering). With `--out`: `metrics.json` and a
  per-frame CSV (measurements and weights) per clip.
- `npx tsx tools/lipsync/strips.ts <dir> [--clips peter-piper] [--yaw 0,40]`: clay-only 60 fps PNG frames and contact
  sheets from those CSVs. `--phones F,V` instead makes one labelled sheet with the middle frame of every such phone;
  `--hair` keeps the beard. The camera looks down on the mouth by 11 degrees, as the client's does (`tools/lipsync/view.ts`).
- `npx tsx tools/lipsync/flow.ts [--render <head>]`: how the mouth moves, against Owyn's video (4.3; needs the private data).
  `blend.ts` checks in-between shapes; `flowvideo.ts` makes before/after clay videos with sound and curves (needs the overlay's `--sample`, 5.7).
- `npx tsx tools/lipsync/pulls.ts`: keys as pull point, direction, distance and width; `compare` checks a bake (1.5).
  `eval.ts`, `exprs.ts` and `poses.ts` take `--pulls <json>` to try changes without baking.
- `npm run overlay`: the head over Owyn's own videos, a player for him and the gaps in mm (5.3). `eval.ts` prints its last
  recorded averages when they were measured on the same head file and profile.
- Clips: 5 phonetically rich sentences (`tools/lipsync/corpus`, **live**: the track is mapped from ElevenLabs word
  timings, as for a reply) and the 27 filler and greeting clips (**prebaked**).
- Ground truth: Montreal Forced Aligner phone timings (`tools/lipsync/align.ts`, `alignments.json`). Closed = lip gap
  within 1 mm of neutral.

### 4.2 Results

"live" is the honest measure of a reply; prebaked clips are timed from the same alignment the eval uses, so their
closure and lag numbers are optimistic. The baseline was re-run with the final landmark code (mouth corners).

**Timing (owyn-vwb.15).** Three causes of early or late mouths, found against the forced alignment: ElevenLabs gives
the space before a word its own time although the word is already being spoken (onsets were 44 ms late; a word now
starts two thirds of the way back into that space); decoded MP3 clips have their priming already removed, so the
player's extra 25 ms skip made fillers late (removed); and the 40 ms anticipation was compensating for both. Onsets are
then refined on the loudness envelope (live) or taken from MFA (pre-baked).

| live phoneme onset error vs alignment | before | word boundaries | + refinement |
|---|---|---|---|
| mean abs, ms (bias) | 47.8 (+44) | 21.5 (-1) | 19.5 (-4) |

**Tier A (owyn-vwb.10, .12-.15).** `head.glb` was then a9 (ARKit mouth keys); a10 has the separate lip and tongue keys of
owyn-vwb.11. Each cell is all / live.

| metric | target | baseline, a9 | after timing, a9 | tier A, a9 | tier A, a10 |
|---|---|---|---|---|---|
| p/b/m closed, % | >= 95 | 88.9 / 83.3 | 100 / 100 | 100 / 100 | 100 / 100 |
| closure centre abs error, ms | < 25 | 34.2 / 35.5 | 16.1 / 26.0 | 16.9 / 27.6 | 15.0 / 24.4 |
| f/v lip within 2 mm of the teeth, % | >= 90 | 0 / 0 | 0 / 0 | 0 / 0 | 88.9 / 100 |
| rounded vowels: width, % of neutral | <= 85 | 77.5 / 74.6 | | 77.9 / 76.9 | 67.1 / 64.8 |
| rounded vowels: protrusion, mm | >= 3 | 1.7 / 2.6 | | 4.2 / 4.6 | 4.3 / 4.8 |
| opening vs loudness r | >= 0.8 | 0.70 / 0.58 | 0.72 / 0.58 | 0.78 / 0.65 | 0.76 / 0.65 |
| jaw vs loudness r | | 0.71 / 0.58 | | 0.79 / 0.69 | 0.84 / 0.74 |
| lag abs, ms | <= 20 | 29.5 / 18.8 | 16.6 / 7.5 | 13.9 / 6.3 | 13.9 / 6.3 |
| clips within 20 ms, % | 100 | 54 / 75 | 86 / 100 | 93 / 100 | 93 / 100 |
| stressed/unstressed jaw | >= 1.4 | 1.40 / 1.19 | 1.58 / 1.25 | 2.07 / 1.62 | 2.10 / 1.66 |
| jaw velocity violations /s | 0 | 0.80 / 0.42 | | 0 / 0 | 0 / 0 |
| jaw jerk rms, m/s^3 | below baseline | 341 / 277 | | 160 / 136 | 162 / 145 |
| same-phoneme peak spread, % (includes context) | > 0 | 50 / 50 | | 36 / 43 | 41 / 37 |
| lip asymmetry, % | 5-15 | 0.6 / 0.8 | | 2.4 / 3.7 | 2.1 / 2.6 |

Not met: opening r on live sentences (0.65; loud closed sounds such as sibilants and nasals are loud with a shut
mouth, so 0.8 may not be reachable there), asymmetry (kept below the target: more reads as a smirk; `lipAsym`), live
closure centre on a9 (27 ms, from ElevenLabs word timings).

**F/V and CH/SH (owyn-vwb.20).** Owyn, watching a10 and b3: "five" and "very" don't tuck, "she" and "choose" look off,
while the table above says 88.9 % / 100 %. The weights were right (`lipTuck` reached 0.94-1.0 mid-phone; no viseme or
expression fought it). Four other things were wrong:

1. The metric took the closest pair of any lip vertex and any tooth vertex, at the best frame. The incisors were 2.5 mm
   from the lip at mid-phone and still passed.
2. The key moved the lip back but barely up, and lifted the upper lip 1.8 mm. The camera sits at eye height, so the
   upper lip hides about 2-3 mm more than a level view shows: 0.1 mm of teeth was visible, i.e. a closed mouth. After an
   open vowel the jaw was still at 0.12 and the lip hung clear of the teeth.
3. In the client the teeth were nearly black: their AO was baked with the lips shut over them, and the lips' shadow fell on
   them. The clay strips use their own lights, so they didn't show it
   ([client.md](client.md#skin-shading-and-lighting)).
4. CH/SH narrowed the mouth like a small O (`lipFlare` built from the pucker, plus `lipRound` 0.3), and the lips went flat
   in the silent start of CH and JH.

Old and new keys and client on the same 32 clips (`she-judge` is new), all / live:

| metric | target | a10 before | a10 after | b3 before | b3 after |
|---|---|---|---|---|---|
| f/v tucked and seen >= 60 ms, % | >= 90 | 0 / 0 | 90.9 / 93.8 | 0 / 0 | 90.9 / 93.8 |
| f/v incisors to lip at mid-phone, mm | <= 1 | 2.47 / 2.10 | 0.61 / 0.44 | 2.23 / 1.85 | 0.57 / 0.40 |
| f/v upper teeth seen, mm | >= 1.5 | 0.11 / 0.07 | 2.21 / 2.23 | 0.04 / 0.03 | 2.32 / 2.35 |
| ch/sh/zh/jh flared, % | >= 90 | 0 / 0 | 95.2 / 100 | 0 / 0 | 95.2 / 100 |
| ch/sh squareness | >= 0.75 | 0.60 / 0.58 | 0.91 / 0.89 | 0.55 / 0.53 | 0.91 / 0.89 |
| old f/v metric (any vertex within 2 mm), % | | 90.9 / 100 | 100 / 100 | 90.9 / 100 | 100 / 100 |
| p/b/m closed, % | >= 95 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| jaw vs loudness r | | 0.84 / 0.75 | 0.83 / 0.71 | 0.84 / 0.75 | 0.83 / 0.71 |
| clips within 20 ms, % | 100 | 93 / 100 | 90 / 100 | 93 / 100 | 90 / 100 |

The misses are next to a bilabial, which wins: "of pickled" and "give me" (V before P and M) and "I'm just" (JH after M).
Slightly worse: the jaw follows loudness a little less (it holds still for f/v and ch/sh), and fewer pre-baked clips are
within 20 ms. a9 (`head.glb` until b12) has no tuck key, so its f/v doesn't change. The live head b12 has one; against a9 the CI smoke
waives two numbers: jaw jerk rms 82 → 91.2 m/s^3 and rounded protrusion 2.2 → 1.86 mm (`data/art/live-head.json`).

**Fitted to Owyn (owyn-vwb.18).** The per-sound table now comes from his reading (5.1); the old one stays as
`lipProfile=generic`, and this first fit as `owyn-1` (4.3). Geometry on the same 32 clips, all / live:

| metric | target | a10 generic | a10 owyn | b3 generic | b3 owyn | a9 generic | a9 owyn |
|---|---|---|---|---|---|---|---|
| p/b/m closed, % | >= 95 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 |
| closure centre abs error, ms | < 25 | 15.0 / 23.9 | 13.6 / 24.7 | 14.8 / 23.4 | 13.6 / 24.7 | 16.9 / 27.6 | 15.6 / 25.7 |
| f/v tucked and seen, % | >= 90 | 90.9 / 93.8 | 90.9 / 93.8 | 90.9 / 93.8 | 90.9 / 93.8 | 0 / 0 | 0 / 0 |
| ch/sh/zh/jh flared, % | >= 90 | 95.2 / 100 | 95.2 / 100 | 95.2 / 100 | 95.2 / 100 | 0 / 0 | 0 / 0 |
| rounded vowels: width, % of neutral | <= 85 | 67.3 / 65.7 | 80.0 / 80.3 | 64.5 / 62.8 | 78.2 / 78.5 | 77.9 / 76.9 | 85.2 / 86.0 |
| rounded vowels: protrusion, mm | >= 3 | 4.4 / 4.9 | **2.6 / 2.9** | 4.2 / 4.7 | **2.5 / 2.8** | 4.2 / 4.6 | **2.3 / 2.4** |
| opening vs loudness r | >= 0.8 | 0.75 / 0.65 | 0.74 / 0.62 | 0.75 / 0.65 | 0.74 / 0.62 | 0.77 / 0.66 | 0.74 / 0.63 |
| clips within 20 ms, % | 100 | 90 / 100 | 86 / 80 | 90 / 100 | 86 / 80 | 90 / 100 | 79 / 80 |
| stressed/unstressed jaw | >= 1.4 | 2.05 / 1.57 | 1.92 / 1.53 | 2.05 / 1.57 | 1.92 / 1.53 | 2.02 / 1.54 | 1.89 / 1.51 |
| jaw jerk rms, m/s^3 | below baseline | 153 / 124 | 148 / 115 | 153 / 124 | 148 / 115 | 152 / 124 | 148 / 116 |
| lip asymmetry, % | 5-15 | 2.1 / 2.5 | 1.0 / 1.1 | 1.9 / 2.5 | 0.9 / 1.1 | 2.5 / 3.8 | 0.8 / 1.3 |

Worse on purpose or by consequence: protrusion misses its 3 mm target because he rounds less than the target assumed
(a front view shows his width, not how far his lips push out, so this one needs his eye); asymmetry is lower because his
corners move equally; one more live clip is over 20 ms.

### 4.3 Flow: how the mouth moves between sounds (owyn-vwb.27)

Owyn, on b5's mouth: "it doesn't flow as well as the video". Section 4's metrics check where the mouth is on each sound,
not how it gets there. `tools/lipsync/flow.ts` compares movement: his reading's audio through our client, MediaPipe on clay
renders of b5 speaking it (`--render`), and the same measurements on both curves and his, over his seven runs of speech.
`owyn-1` is the first fit (5.1), `owyn` the flowing one (5.2).

| lip opening unless said | Owyn | owyn-1 | owyn |
|---|---|---|---|
| held still for 80 ms or more, % of the time | 37.2 | 48.2 | **37.9** |
| the same, chin / mouth width | 26.8 / 29.6 | 60.3 / 51.9 | 50.3 / 48.1 |
| movements per second | 4.4 | 3.6 | 4.1 |
| top speed over mean speed in a movement (a smooth arc is 1.9) | 1.91 | 2.21 | **1.99** |
| 10 to 90 % of a movement, ms | 100 | 83 | **100** |
| movement power at 6-10 Hz, % | 6.3 | 8.9 | 7.6 |
| jerk over speed, 1/s² | 671 | 693 | 679 |
| r with his curve | | 0.60 | 0.65 |
| r with his speed: opening / width / chin | | 0.52 / 0.46 / 0.49 | 0.59 / 0.52 / 0.49 |
| shape distance after warping time by up to 100 ms (DTW): opening / width / chin | | 0.41 / 0.40 / 0.50 | 0.36 / 0.36 / 0.44 |
| lag, ms (steps of 17; the phone's own offset is unknown) | | 17 | 17 |
| jaw jerk on the head's geometry, 32 clips, m/s³ | | 145 | 80 |

**What made it look mechanical**

1. **Dead pauses.** In the short breaks inside and around his phrases his lips stay parted (3.2 mm on average) and keep moving, and he
   opens about 0.3 s before the next phrase to breathe in. Ours shut to 0.1 mm and froze whenever the audio went quiet.
2. **Plateaus.** Each sound had a flat-topped weight with quick ramps: move, park, move. Longer ramps or more smoothing
   didn't help (they kept the parking and lost range and correlation).
3. **p/b/m held too long** with the jaw shut behind the lips. His lips touch and go, and his jaw stays partly open.
4. **Loudness, frame by frame, on the jaw**: ripple, and a slam at every dip. His own opening follows loudness with r only
   0.31 (ours 0.59), so the r >= 0.8 target in section 4 asks for more than a real mouth does.

**Not a cause:** in-between shapes. `tools/lipsync/blend.ts` moves between all 756 pairs of sounds: the lips never cross by more than
1 mm, and transitions that leave the range of their two ends by over 1.5 mm fell from 50 to 2. No corrective keys needed.

Section 4's checks on b5, all / live:

| metric | target | owyn-1 | owyn |
|---|---|---|---|
| p/b/m closed, % | >= 95 | 100 / 100 | 100 / 100 |
| closure centre abs error, ms | < 25 | 13.6 / 24.7 | 12.9 / 23.0 |
| f/v tucked and seen, % | >= 90 | 90.9 / 93.8 | 95.5 / 100 |
| ch/sh/zh/jh flared, % | >= 90 | 95.2 / 100 | 95.2 / 100 |
| rounded vowels: width % / protrusion mm | <= 85 / >= 3 | 78.2 / 2.5 | 78.5 / 2.5 |
| stressed/unstressed jaw | >= 1.4 | 1.92 / 1.53 | 1.85 / 1.51 |
| clips within 20 ms, % | 100 | 86 / 80 | **79** / 100 |
| opening vs loudness r | >= 0.8 | 0.74 / 0.62 | 0.69 / 0.63 |

Worse: pre-baked clips within 20 ms (88 to 75 %). Three are 25 ms off, one 55, and two are 200 ms off, where the
correlation has no clear peak ("Give me a second" was already).

**Still short of him:** the chin moves about 60 % as far (his jaw drops behind narrowed lips, which our keys don't do), and
chin and width are held more. Part of that is MediaPipe's jitter on a real face, which clay renders don't have.

## 5. Owyn's reference recording (ground truth)

A 30-60 s front-on video of Owyn speaking: phone on a tripod at eye level, ~60 cm, face filling a third of the frame,
even light (no backlight), 60 fps if the phone allows, audio from the phone or a lav, neutral expression, natural pace.
Stays on the NAS share (`owyn.ai-assets/`), never in git; analysed locally (MediaPipe on the art PC or Mac), only the
derived per-phoneme curve table goes into the repo, and only if Owyn approves.

Suggested script (phonetically rich: all English phonemes, bilabials, labiodentals, rounding, TH, L, stressed vs
unstressed; read twice, once calmly and once with energy):

> Hi, I'm Owyn. Thanks for coming by. (pause)
> The quick brown fox jumps over the lazy dog. (pause)
> Peter Piper picked a peck of pickled peppers; Bob made maple muffins. (pause)
> Five vivid fish flew over the very first wave. (pause)
> Who knew you could choose blue shoes, or go home slowly through the snow? (pause)
> Think about this: three things, then the other thing. (pause)
> She sells sea shells; Judge Charles chose cheese. (pause)
> Really, I'd rather read a little longer, honestly. (pause)
> Yeah... hmm... let me think... good question. Oh, wow, that's great!

Plus 10 s of a free answer to a question he'd get on the site ("What do you do for work?") for natural prosody.

### 5.1 What he does, and the fit (owyn-vwb.18)

He recorded one reading (52.7 s, 30 fps, eyes on the script, no free answer) and an expressions take (87.5 s, section 8.1).
All ten lines were read once, in order: each scores better against its own text than against another line's
(forced-alignment likelihood).

**Method**

1. Audio put on the video's clock, then Montreal Forced Aligner. The audio track starts 47 ms into the video and
   `afconvert` drops that gap, so its output can't be used for timing.
2. `tools/lipsync/reference.py`: MediaPipe Face Landmarker per frame, in IMAGE mode, because VIDEO mode delays the curves by
   15-25 ms and lowers the peaks by about 8 %. Besides the blendshapes it measures lip gap, mouth width and chin in units
   of the distance between his inner eye corners (34 mm on the head).
3. `tools/lipsync/response.ts`: the same measurement on 1,500 clay renders of a10 with random mouths gives a model of how
   MediaPipe reads our head (held-out R² 0.96-0.99 for the distances, 0.91-0.97 for the mouth blendshapes the fit uses).
4. `tools/lipsync/fit.ts` (as it was; now 5.2): his audio through our client, that model, and a least-squares fit of the table, stress, attack,
   release and envelope to his curves, held towards the generic values. The result is `src/owynshapes.ts`.
5. `tools/lipsync/style.ts` writes the aggregates to `tools/lipsync/owyn-speech.json`. Per-frame data stays in
   `~/.cache/owyn-ai/fit`, never in the repo.

**Our mouth against his**, same script and audio, a10 (RMSE; distances in eye-corner units, 0.03 is about 1 mm). "Held
out" predicts each line with a table fitted without it:

| curve | generic | fitted | held out | r, generic to fitted |
|---|---|---|---|---|
| mouth width | 0.123 | 0.086 | 0.093 | 0.58 to 0.62 |
| lip gap | 0.096 | 0.085 | 0.090 | 0.58 to 0.62 |
| chin drop | 0.081 | 0.078 | 0.080 | 0.46 to 0.48 |
| jawOpen | 0.079 | 0.063 | 0.070 | 0.57 to 0.60 |
| mouthPucker | 0.189 | 0.161 | 0.166 | 0.48 to 0.55 |
| mouthRollUpper | 0.185 | 0.150 | 0.155 | 0.46 to 0.44 |
| mouthPressLeft | 0.150 | 0.133 | 0.136 | 0.45 to 0.42 |
| mouthSmileLeft | 0.078 | 0.079 | 0.082 | 0.48 to 0.52 |
| mouthRollLower | 0.060 | 0.059 | 0.059 | 0.36 to 0.47 |

Per sound, the mean error of the narrowest width fell from 3.2 to 1.7 mm and of the widest gap from 1.7 to 1.2 mm. The
real gain is width and rounding. The correlations barely move: the rest is how one take differs from another, landmark
noise and timing, which no per-sound table can follow (that is what tier B is for).

| mm over rest: widest gap / narrowest width | Owyn | generic | fitted |
|---|---|---|---|
| AA (5) | 9.5 / -3.5 | 13.4 / -4.1 | 10.3 / -3.5 |
| AE (4) | 9.6 / +0.5 | 12.7 / -3.1 | 9.9 / -2.3 |
| AY (6) | 11.3 / -1.0 | 11.5 / -3.5 | 10.8 / -3.0 |
| IY, stressed (7) | 6.5 / -1.9 | 4.6 / -4.6 | 5.6 / -3.8 |
| OW (9) | 7.6 / -7.8 | 9.7 / -14.4 | 8.0 / -9.1 |
| UW (8) | 4.1 / -3.9 | 5.2 / -12.7 | 3.0 / -6.5 |
| CH (5) | 6.0 / -5.7 | 6.5 / -8.4 | 5.6 / -7.6 |
| S (12) | 3.6 / -0.9 | 5.0 / -4.0 | 4.4 / -2.9 |

**His style**

- **Opening: small to medium.** 3 mm typically, 7 mm at the 90th percentile, 14 mm at most. "ah" and "a" open about a
  quarter less than the generic mouth; stressed vowels open 1.7 times as far as unstressed ones.
- **Rounding: light.** About half the generic narrowing on "oh" and a third on "oo"; his mouth stays wide. "w" is the one
  strongly rounded sound. The rounding starts early, about 70 ms before the jaw opens.
- **Sides: even.** Both corners move the same amount. At rest his right side is pressed a little more.
- **Brows: slow and phrase-sized.** They are clearly raised 10 % of the time, but barely more on stressed syllables
  than at any other moment (1.5 against 1.2 mm).
- **Head: moves gently, no beat.** Turns ±5°, nods ±2°, and hardly more on stressed syllables (1.9° against 1.5°).
- **Pace: 3.6 syllables per second of speech**, a third of the reading being pauses. It is a reading, so don't take
  this as his conversational pace.

**Not taken from the data**

- **p/b/m, f/v and ch/sh** keep their rules, and TH its jaw of 0.15: a front view can't see protrusion or the tongue.
- **The overall lead** (`LIP_ANTICIPATION_MS`): the fit wanted about 17 ms more, his closures come 20 ms before ours, but the
  phone's own sound-to-picture offset is unknown and could be all of it. The rounding lead is relative to his jaw, so it
  is safe.
- **Brow and nod emphasis** are unchanged: one reading with the eyes down is thin evidence for turning them off.

**Limits:** one take, 2-16 tokens per sound, no "oy" or "zh" (the first follows "aw", the second is a rule).
MediaPipe reads `cheekSquint`, `noseSneer` and `cheekPuff` as 0 and hardly sees stretch, upper-lip lift, lower-lip drop or
funnel at speech strength, on him or on our head. His beard may shift the lip edges; the clay head has none. How much
of the upper teeth he shows was not measured.

### 5.2 The fit of his movement (owyn-vwb.27)

`fit.ts` now fits the `owyn` profile (`src/owynflow.ts`, generated), starting from 5.1's table, which stays as `owyn-1`
(`src/owynshapes.ts`). What changed:

- **Movement** (`flowChannels` in `src/lipsync.ts`): each boundary between sounds is one movement with a bell-shaped speed. A long
  sound is reached and held; a short one is passed through on an arc. The jaw's movements are 15 % longer than the lips';
  rounding starts about twice as early.
- **Pauses**: the lips stay parted where the voice breaks off, come together over 0.4 s and part again 0.4 s before the next
  phrase. They stay shut after p/b/m, before "m" or a hum, and when the turn is over.
- **Always reached**: p/b/m, f/v and ch/sh start early enough to arrive by the middle of the sound, however short it is.
- **Loudness** is averaged over ±50 ms (whether there is a voice, over ±100 ms).
- **The objective** also counts speed and the overall amount of movement. Without that, least squares shrinks the mouth.
- **Limits** keep section 4 passing: movements up to 85 ms either side, unstressed vowels at most 0.6, loudness at least 0.7,
  rounding no less than 95 % of the first fit's.

Lines held out of the fit are predicted with r 0.65 for the opening and 0.61 for the width (0.69 and 0.64 when fitted).
The model of how MediaPipe reads our head was redone on b5 (held-out R² 0.93-0.99 for the distances).

### 5.3 The head over his video (owyn-vwb.30)

`npm run overlay -- [--clips reading,expressions] [--heads b10,b9] [--record]` (`tools/overlay/run.ts`) makes the head do what he
does in a video, at his pose and in his timing, and puts it over his picture. It writes a page for him and numbers for agents.

**Privacy.** The page, its videos and the per-frame data show his face: they stay in `review/video-overlay/` on the share, and working
files in `~/.cache/owyn-ai/overlay`. Agents read the printed numbers, never the pictures. MediaPipe runs locally, on his frames and on clay
renders, not on textured ones. To look at the player itself, use a clip that isn't of him: `--config <clips.json> --clay`.

```mermaid
flowchart LR
  V[His video] --> M[MediaPipe: landmarks, blendshapes]
  C[Clay head] --> L[The same landmarks, found on our head]
  M --> S[Solve: lens, pose per frame]
  L --> S
  A[His audio, MFA phones] --> D[Drive: our lip-sync, or his curves]
  M --> D
  S --> R[Render at his pose]
  D --> R
  R -->|clay| G[Gaps in mm, worst moments]
  R -->|skin, see-through| P[Player on the share]
  G --> P
  P -->|notes JSON| B[Bead]
  G -->|averages only| E[eval.ts]
```

**Pose.** Our head's landmarks are found on clay renders and cast onto its surface, then corrected at the angle and size he is seen at.
Forehead, nose, eye corners and temples (the parts expressions hardly move) give the pose in each frame (PnP), smoothed lightly. His face
is not shaped exactly like our head, so each point first moves to where it sits on *his* face; otherwise that difference would tilt the
pose. One lens per clip: of those his own movement allows, the one our head fits best. If the result looks shifted, `--nudge x,y,scale` moves it.

**Two ways of driving it** (head pose, gaze and blinks are his in both):

- `lips`: the live path. MFA phones and his audio through `src/lipsync.ts` with the `owyn` profile, and in the expressions video
  our recipe for each expression (`src/expressions.json`) at full strength where he performs it.
- `curves`: his MediaPipe blendshapes over his rest, on our keys. What this gets wrong is the keys' fault, or MediaPipe's.

**A face capture** instead of the videos: `npm run overlay -- --take <take.json> --heads b15,b16` ([mirror capture](../art/mirror-capture.md)). `lips` then holds the head's
own key for each expression, full on (`tools/overlay/capture.ts`), and a head without it gets the nearest ARKit keys. `curves` can't show keys MediaPipe has no
value for. Rest is where the take says he is neutral. Its sentences need `capture.wav` (16 kHz mono, minus the take's sound delay) and `capture.json`
(`run.ts align`) in `~/.cache/owyn-ai/overlay`.

**One moment** instead of a whole clip: `--at 17.87,20.3` prints his movement beside ours and the weights we play, in about two minutes, and writes nothing to the
share. `--stills <private folder>` adds close-ups of mouth and eyes from the front and at 35°, clay and skin (`--clay`: clay only, which is all agents open).

**Face by face: the States view** (`npm run overlay:states -- --heads b16,b17 --clips <player folder>`, `tools/overlay/states-run.ts`). 44 states (rest, both eyes and each eye close up, each eye halfway and fully shut, the nose close up in photos turned over 30 degrees, smiles,
smirks, brows, lids, lips, cheeks, jaw), each with his own picture beside our heads, side by side or under a wipe or fade, skin or clay. In the capture his label says when; elsewhere
the frame with the most of that movement counts, if it is enough (`score`, `min` in `tools/overlay/states.ts`); his nine photos with a detectable face are sorted by lips and corners. Head pose and
lens are the overlay's, for a photo from its EXIF. Our keys are tried at seven strengths (and six jaw openings in open smiles) and the one whose landmarks come closest is shown, so
"as far as it goes" means the key is too small. Where the front view can't tell (puffed cheeks, jaw forward) the key is full on. Pages: `review/<head>-states/`, with the clips of
the player in the same page. `--like b17` lends a new candidate b17's lens and poses. Five sounds of the reading (p/b/m, f/v, ch/sh, ah, oo) are shown as well, each at
its longest. `--poses <file>` gives every head the same lens and pose in the photos (`tools/gnm/rawhead.py poses`), profiles included. `--measure` draws nothing and keeps both faces at rest for
`tools/likeness/eyes.py` ([his eyes, measured](../art/face-capture-plan.md#his-eyes-measured)). Agents open the `*-clay.webp` files only.

**Resting shape:** `tools/overlay/shape.py` measures eyes, brows, nose and lips at rest on his videos and on the head, and times his blinks. Results:
[face-capture-plan](../art/face-capture-plan.md#can-this-capture-improve-the-model).

**Gaps.** Both faces' landmarks are laid on the head at the same pose and compared as movement from each one's own rest, in mm:
mouth corners, width, lip gap, both lips, chin, cheeks, smile lines, brows, lids. Rest is the same quiet moments for both. The depth
of each point is our head's, so movement toward the camera is not seen, and turned frames are less exact.

**Player** (`index.html`, opened from disk): side by side, overlay with opacity, wipe, difference, edges; landmarks of both; zoom on mouth
or eyes; frame steps, slow motion, looping; words, sounds and a gap curve on the timeline; the worst moments as links. Notes keep the time,
word, sound and gaps. He downloads them, and `npm run overlay:import [-- <file>]` files the new ones in a bead (without a file: every
`overlay-notes*.json` in Downloads). Beads are published with the repository, which the page says next to the box.

**Accuracy.** The head follows him to 0.8 mm (median) in the reading and 1.0 in the expressions. Because the heads' shapes differ, its
landmarks sit 2.4 and 2.2 mm from his (5 px of 1080). In the finished video the whole head is 1 to 1.5 px to one side.

As a check, 28 s of b10's own clay reading went back in as if it were his video. It should match itself; what is left is the method's error:

| | rmse, mm | range found | r |
|---|---|---|---|
| corner out / up | 0.7 / 0.6 | 91 % / 93 % | 0.91 / 0.78 |
| lip gap | 1.7 | 100 % | 0.88 |
| upper / lower lip | 0.8 / 1.7 | 105 % / 110 % | 0.87 / 0.85 |
| chin | 1.5 | 81 % | 0.76 |
| brows | 0.6 / 0.5 | - (they hardly move there) | - |

- One word can be off by 2 to 3 mm at the chin and lower lip; trust the averages and the large gaps.
- The lens is poorly determined (1526 px found, 988 used), which hardly changes the movement. It does tilt the *resting* comparison: up to
  5 mm up or down, under 0.5 mm sideways. So only its widths mean something: our resting mouth is 3 to 5 mm wider than his.
- Rest is each face's own quiet moments. Measured from our neutral face instead, the lips seemed 3 mm too open everywhere.
- One misread frame in the expressions (26.8 s) is left out of the numbers; in the page the head jumps there.

**Results** for b9 and b10 (2026-12-25, `tools/lipsync/owyn-video.json`; mm from rest; b11: 5.4). At the strongest moment of each smile, corner out / up, and lip gap:

| | Owyn | b9 | b10 |
|---|---|---|---|
| warm | 5.1 / 7.8, -0.5 | 2.8 / 5.4, -0.5 | 2.4 / 2.0, -0.9 |
| polite | 2.4 / 4.5, -0.7 | 1.0 / 2.9, -0.8 | 1.4 / 1.4, -1.1 |
| amused | 7.2 / 9.1, 6.1 | 5.6 / 8.7, -0.8 | 2.3 / 2.4, -1.2 |
| grin | 6.9 / 7.3, 10.8 | 4.5 / 6.9, 1.5 | 0.3 / 1.3, 3.8 |
| proud | 7.5 / 7.8, 7.8 | 4.6 / 7.0, -0.4 | 2.4 / 2.2, -0.8 |

- **Smile:** over the whole video b10's corners rise 37 % as far as his, b9's 83 %. His own curves on b10 give the same (36 %), so it is the
  keys and not the recipes. This agrees with 1.5, which measured it another way.
- **Open smiles stay shut** on both heads: his lips part 6 to 11 mm in amused, grin and proud, ours at most 4.
- **Speech**, alike on b9 and b10: the corners move up and down half as much as his (52 %). On rounded vowels ("oh", "home", "who") his corners
  drop 3 to 4.5 mm and ours 0 to 1. The upper lip moves too much (139 %), most of all on "judge" (4.7 mm, his -0.1).
- **Brows** barely move in our speech (22 to 28 % of his), and overshoot in the encouraging listener (inner 7.6 mm, his 4.9).
- **Timing:** no lag beyond one frame in the reading's lip measures.

### 5.4 His notes on the overlay: brows, lips and lines (owyn-vwb.35)

He left ten notes on b10's reading: brows that stay still, an "o" without an arched upper lip over the lower one, a mouth too high, too little
jaw, corners not deep enough, and face lines flatter than his. `head-owyn-b11` and the client answer them. All numbers are mm from rest on
the overlay (5.3).

**Brows** (`src/prosody.ts`). His brows ignore single stresses. Seven times in the 52 s they go right up (5-9 mm, forehead creased) in
0.15-0.2 s, stay 0.3-0.8 s and come down slower: on the first word after a pause of 0.15-0.8 s inside a line, once late in a long stretch,
never at the start of a line. The rule does that from the track's pauses, so it works live. It found all seven raises and added nine he
didn't make ("jumps", "picked", "or" ...); since b12 most of those are gone (5.5). From one take, so treat it as his manner, not his script.

**Lips** (`tools/blender/lip_keys.py`), three keys for what the others couldn't do:

| key | at 1 | used for |
|---|---|---|
| `lipDrop` | corners 6.4 mm down and 1.8 back, middle of the upper lip 4.2 down | open and rounded vowels, a little on f/v |
| `lipArch` | upper lip 2.2 mm forward with two humps and the tubercle between, lower lip 2 back | with rounding, set by hand |
| `lipCover` | lower lip 4.5 mm up, chin left down | open vowels: fewer lower teeth |

At "oh" the upper lip now stands 11 mm in front of the lower one (7 before). p/b/m switch all three off. Heads without the keys keep the fit
of 5.2 (`owyn-2`).

**Refit.** `fit.ts --write --prior 5` with a new model of b11's clay (`response-b11`: 1800 renders, r2 0.93 to 0.98 for the lip distances).
New in the fit: corner, upper-lip and lower-lip height; a sound's furthest point counts more; rounding may go down to 0.7 of the first
fit's. The fitted `lipDrop` is then taken x 0.65, because the overlay showed it going 1.5 times too far.
On lines the fit hadn't seen (`--cv`), before that scaling and against the old table on b11: r of the corners 0.47 to 0.51, upper lip 0.26 to 0.36,
lip gap 0.67 to 0.60. The heights carry over to new sentences; the size of the opening is partly learnt by heart.

Means at the middle of each sound (Owyn, b10, b11):

| | corners up | upper lip | lower lip | chin | lip gap | width |
|---|---|---|---|---|---|---|
| rounded (23) | -2.4, -0.6, **-3.3** | -1.1, 0.5, **-1.5** | -4.4, -2.1, **-4.1** | -2.6, -1.0, **-2.2** | 2.7, 2.7, 1.1 | -3.6, -7.4, -6.6 |
| open (18) | -1.6, -1.0, -2.9 | -0.3, 0.1, -0.8 | -6.2, -6.1, -7.4 | -4.4, -2.7, **-3.6** | 6.5, 6.0, 5.7 | 1.5, -1.0, -1.2 |
| p/b/m | -0.1, -0.8, -0.8 | -1.5, -2.0, -1.4 | 0.4, 1.8, 1.7 | -1.2, -0.5, 0.1 | -1.2, -2.7, -2.7 | 0.7, 0.3, 0.5 |
| ch/jh/sh | -0.8, 2.0, 1.7 | 0.7, 5.4, 5.0 | -3.1, 0.3, 1.2 | -0.3, 2.5, 2.6 | 2.2, 2.8, 2.1 | -1.6, -3.8, -3.2 |

Over the whole reading (b10, b11):

| | rmse, mm | range, % of his | r |
|---|---|---|---|
| corners up | 1.66, 1.61 | 52, 89 | 0.28, 0.46 |
| upper lip | 1.72, 1.58 | 139, 138 | 0.22, 0.33 |
| lower lip | 3.22, 3.15 | 85, 96 | 0.52, 0.55 |
| lip gap | 2.93, 2.89 | 108, 106 | 0.52, 0.53 |
| chin | 2.30, 2.49 | 89, 113 | 0.38, 0.36 |
| inner brows | 1.61, 1.82 | 28, 122 | 0.08, 0.43 |
| outer brows | 2.07, 2.08 | 22, 93 | 0.15, 0.46 |

So the shapes and the amount of movement are his now; the frame-by-frame error hardly changed, because timing within a word differs and the
extra brow raises cost what the right ones gain.

**Still off.** Quiet sounds stay too small: on "oh, wow" our lips nearly shut where his open 5 mm. "ch", "sh" and "judge" keep the upper lip
4 mm above his, because the rule shows the teeth (4). (Later work: 5.7.) Open vowels don't widen (his mouth widens 4 mm on "yeah" and "five"). At 0:33 he
purses his lips and lifts the whole mouth in a pause; nothing drives that.

**Section 4** on the 32 clips, b10 and b11: p/b/m 100 and 100 %, f/v 95.5 and 95.5 %, ch/sh 95.2 and 95.2 %, clips within 20 ms 83 and 86 %,
jaw jerk 80 and 91 m/s3, rounded protrusion 2.5 and 1.9 mm (he rounds less than the 3 mm target; the arch isn't in that average of both lips).

**Lines and shade.** The brow ridge and the cheek beside the fold come from his scan ([pipeline](../art/pipeline.md)). A third of the
crow's feet and the fold now shows at rest, they deepen with a wide or lifted lip, and a contact shade follows the lip line
([client.md](client.md#skin-shading-and-lighting)).

### 5.5 head-owyn-b12, the head for publishing (owyn-vwb.37)

b10's shape, b11's lip keys, new skin ([pipeline](../art/pipeline.md)). Everything measured again on 2026-12-25 with the same code, except that
b10 and b11 ran before the two changes here. mm from rest, over the whole reading (b10, b11, b12):

| | rmse | bias | r | range, % of his |
|---|---|---|---|---|
| inner brows | 1.88, 1.82, **1.26** | 0.5, 0.5, 0.1 | 0.42, 0.43, **0.59** | 122, 121, 87 |
| outer brows | 2.08, 2.07, **1.53** | 0.5, 0.5, 0.0 | 0.46, 0.47, **0.64** | 93, 91, 69 |
| lip gap | 2.47, 3.28, 2.70 | -0.4, -2.1, -1.2 | 0.53, 0.50, 0.53 | 103, 111, 96 |
| corners up | 1.54, 1.50, 1.56 | 0.2, -0.1, -0.3 | 0.31, 0.47, 0.48 | 54, 87, 85 |
| upper lip | 1.57, 1.44, 1.48 | 0.5, 0.1, -0.1 | 0.22, 0.31, 0.30 | 120, 132, 126 |
| lower lip | 3.16, 3.01, 2.94 | 1.5, 1.0, 0.9 | 0.51, 0.53, 0.57 | 78, 97, 89 |
| chin | 2.48, 2.18, 2.05 | 1.4, 0.9, 0.9 | 0.34, 0.40, 0.44 | 88, 101, 82 |
| width | 2.43, 2.66, 2.77 | 0, -1.0, -1.0 | 0.53, 0.52, 0.54 | 94, 96, 104 |

- **Fewer brow raises.** A raise now needs its word said with weight: loudness over the first 0.3 s from 0.32 (none) to 0.42 (all) of full. Of the nine he didn't
  make, "bob", "or", "let" and "oh" stay; of his seven, "chose" (0:37) is lost. The thresholds come from this one reading.
- **"h"** takes 0.75 of the next vowel's shape, not 0.5: lip gap on "h" -5.6 to -3.5 mm off his. At 1 the mouth opened too early (clips within 20 ms 86 to 83 %).
- **Not moved, and why:** changing the table for "oh", the open vowels or ch/sh by hand (jaw, drop, lower, spread, cover) made the reading's total error larger in
  every case tried on the response model: the fit already sits at the best compromise, so what is left needs something the table can't say.
- **Section 4** is unchanged from b11: p/b/m 100 %, f/v 95.5 %, ch/sh 95.2 %, clips within 20 ms 86 %.

**Largest gaps left** (his, ours): "judge" upper lip (-0.5, 2.9); "for" lower lip (-0.7, 6.5); "five" lip gap (6.7, 2.7) and width (3.3, -1.2); "oh" lip gap (5.1, -0.4);
"chose" lower lip (-5.2, -0.5). In the expressions: open smiles (below), and raised inner brows go too high (encouraging listener 6.3, 8.1; confused 5.2, 7.3;
sheepish 4.3, 6.2).

**Smile presets on b12** ([Face pulls](client.md#face-pulls)), corner out / up at the strongest moment, and the lip gap:

| | Owyn, in his video | Owyn's pulls (in b12) | b9 default | Video match | Midpoint |
|---|---|---|---|---|---|
| warm | 5.2 / 7.7, -0.5 | 2.0 / 2.8, 0.2 | 4.3 / 5.4, -0.2 | 5.2 / 10.3, 1.6 | 4.3 / 5.5, -0.3 |
| polite | 2.5 / 4.6, -0.7 | 1.4 / 1.9, -0.4 | 2.2 / 3.3, -0.2 | 2.4 / 4.6, 0 | 1.9 / 2.8, -0.3 |
| amused | 7.2 / 9.3, 6.0 | 2.6 / 3.0, -0.8 | 6.1 / 8.3, -0.5 | 6.3 / 11.0, 1.1 | 4.6 / 5.1, -0.7 |
| grin | 7.0 / 7.4, 10.5 | 1.1 / 2.0, 3.9 | 5.8 / 6.8, 1.6 | 6.7 / 8.9, 2.3 | 3.3 / 3.7, 1.8 |
| interested | 2.3 / 4.4, -0.7 | 1.1 / 1.3, -0.2 | 1.4 / 2.0, -0.1 | 1.3 / 2.0, 0.9 | 1.5 / 1.6, 0 |
| sheepish | 1.9 / 3.4, -0.5 | 1.8 / 2.0, -0.7 | 2.5 / 3.0, -0.6 | 1.6 / 1.9, -0.7 | 2.2 / 2.0, -0.7 |
| proud | 7.6 / 7.8, 7.7 | 2.7 / 2.5, -0.6 | 6.1 / 6.7, -0.3 | 6.0 / 9.7, 0.6 | 5.3 / 4.8, -0.7 |
| agreement | 3.7 / 6.8, -0.6 | 1.4 / 2.4, 0 | 3.4 / 4.3, -0.1 | 4.2 / 8.5, 0.3 | 2.9 / 4.2, 0.2 |
| listening | 0.9 / 0.8, -0.4 | 0.3 / 0.7, -0.4 | 0.8 / 0.8, -0.4 | 0.1 / 0.5, -0.4 | 0.6 / 0.8, -0.5 |
| **mean miss of the corners, mm** | | 4.7 | 1.7 | 1.7 | 3.0 |
| range out / up, % of his | | 50 / 45 | 85 / 85 | 102 / 120 | 74 / 65 |

By the numbers **b9 default** is the nearest without overdoing it: Video match is as close on average but lifts warm, amused and agreement 2 to 3 mm too far and parts the lips.
Owyn chose his own pulls after seeing them (2026-12-25), so b12 has those. No preset opens the smiles.

One preset is measured with `npm run overlay -- --clips expressions --heads b12 --preset b9 --numbers` (clay only, nothing written to the share).

### 5.6 Rounder lips, a calmer jaw (owyn-9ah.112)

The publish gate found two scores that the fit of 5.4 had made worse than a9's: the jaw shook (rms jerk 91 m/s3 against 82) and rounded
sounds came less far forward (1.9 mm against 2.2). Owyn waived both for b12. Two changes to the `owyn` table fix them, made in `fit.ts --write`
too so a refit keeps them:

- `flow.loudMs` 39 to 50: the jaw follows loudness averaged over a little longer. Nothing else in section 4 moves.
- `pucker` +0.1 on every rounded sound. MediaPipe sees a front view, so the fit can't tell how far lips come forward.

| 32 clips, b12's rig | a9 | before | now |
|---|---|---|---|
| jaw jerk, rms m/s3 | 82 | 91.2 | 81.3 |
| rounded protrusion, mm | 2.2 | 1.86 | 2.11 |
| rounded width, % of neutral | 85.7 | 81.7 | 80.2 |
| jaw r / aperture r | 0.72 / 0.69 | 0.75 / 0.71 | 0.75 / 0.71 |

Against his reading (`flow.ts`) the lips' roundness follows him a little better (r 0.57 to 0.58, range 86 to 92 % of his), the lip gap as before (0.66).
It applies to every head with the three lip keys, b11 and b12 included; `owyn-2` and older heads don't change.

**b13 against his two videos** (`npm run overlay -- --heads b12,b13`, method of 5.3; both heads with this lip-sync; mean error in mm, b12 / b13):

| | reading, our lip-sync | expressions, our lip-sync | expressions, his own curves |
|---|---|---|---|
| lip gap | 2.92 / 2.46 | 3.06 / 3.12 | 2.60 / 2.60 |
| lower lip | 3.03 / 2.94 | 3.19 / 2.99 | 3.32 / 3.49 |
| upper lip | 1.49 / 1.46 | 2.25 / 2.28 | 2.49 / 2.44 |
| mouth width | 2.99 / 2.73 | 4.35 / 4.51 | 4.82 / 4.54 |
| corners, height | 1.54 / 1.60 | 2.73 / 2.81 | 2.82 / 2.83 |
| chin | 2.09 / 1.97 | 2.56 / 2.48 | 2.68 / 2.56 |
| cheeks, height | 0.77 / 0.76 | 1.26 / 1.16 | 1.17 / 1.11 |
| fold | 0.83 / 0.84 | 1.15 / 1.14 | 1.13 / 1.04 |
| brows, inner | 1.27 / 1.25 | 1.91 / 1.89 | 1.20 / 1.18 |
| lids | 0.67 / 0.70 | 1.02 / 1.02 | 0.81 / 0.84 |

Error score per note (0 = same as him): big grin 0.58 / 0.57, amused 0.45 / 0.44, proud 0.40 / 0.39, interested 0.34 / 0.35, gentle disagreement 0.32 / 0.29,
agreement 0.29 / 0.29, warm smile 0.29 / 0.29, sheepish 0.21 / 0.20, polite smile 0.20 / 0.20, skeptical 0.19 / 0.18, considering 0.18 / 0.19,
encouraging listener 0.18 / 0.17. The two heads move alike, so most of these differences are how MediaPipe reads the new nose. Slightly worse:
mouth width, lip gap and corner height in the expressions clip (0.06 to 0.16 mm). The large gap is still b12's: big smiles open and widen a third to a half as far as his.

### 5.7 Corners, quiet sounds and pauses (owyn-vwb.34, owyn-m1v)

What the overlay still showed on b15 (5.3's method): corners too stiff, the upper lip too high on "judge", "oh" nearly shut, a pause where he
purses his lips and ours do nothing, and smiles that stay closed where his open. Fixed in the client only; the head's keys are the same.

- **The fit works in the overlay's millimetres.** Before, it used the older MediaPipe units and scaled `lipDrop` by hand afterwards.
  `npm run overlay -- --clips reading --heads b15 --numbers --sample 3400` renders 3400 clay mouths at his poses and writes what they measure next to his own
  movement (`overlay-head-owyn-b15.json`, private); `fit.ts --prior 5 --write` fits against that, from `owyn-3` (the fit before, kept in
  `src/owynflow3.ts`). Corners that move too little cost extra. ch/sh, f/v and rounding keep limits, so section 4 still holds.
- **Corners on their own.** The lip keys can't lift or lower the corners without the rest of the lip, so a sound has two new values, `wide`
  (`mouthSmile*`) and `down` (`mouthFrown*`).
- **Quiet voice.** `quiet` sets how much the jaw opens for the softest voice; with `ready`, shapes that don't open the mouth form a little before the voice.
- **Pauses.** In a pause of 0.8 to 3 s his lips press; in every third one over 1.2 s he purses them. That happens at 0:33 of the reading. The rule comes
  from that one take. Any expression takes over from it.
- **"hm"**: an h before m goes through the nose, so it no longer opens the mouth.
- **Expressions.** Amused, big grin and proud part the lips; the brows of encouraging listener, confused, sheepish and skeptical are lower (`measured` keeps his weights).
  The smile's corners stay as Owyn chose them.

b15 against his videos, mean error in mm, before / after, and range as % of his:

| | reading | range | r | expressions | range |
|---|---|---|---|---|---|
| lip gap | 2.49 / 2.36 | 99 / 103 | 0.56 / 0.60 | 3.01 / **2.02** | 57 / 80 |
| upper lip | 1.50 / 1.37 | 116 / 102 | 0.24 / 0.27 | 2.01 / 1.89 | 53 / 59 |
| lower lip | 2.85 / 2.67 | 88 / 82 | 0.58 / 0.61 | 3.33 / **3.68** | 52 / 62 |
| corners, height | 1.56 / 1.42 | 82 / **73** | 0.46 / 0.53 | 2.67 / **2.85** | 45 / 41 |
| mouth width | 2.64 / 2.60 | 98 / 99 | 0.55 / 0.58 | 4.75 / **4.92** | 47 / 44 |
| chin | 2.11 / 1.99 | 74 / 72 | 0.45 / 0.48 | 2.44 / 2.49 | 52 / 52 |
| brows, inner | 1.23 / 1.22 | 86 / 86 | 0.60 / 0.61 | 1.99 / 1.85 | 139 / 116 |

At the worst moments, mm from rest at the frame with the largest error:

| | Owyn | before | after |
|---|---|---|---|
| "judge": upper lip / corners' height / lower lip | -0.3 / -2.3 / -3.1 | 3.0 / 1.1 / 0.6 | 2.9 / 0.6 / -0.5 |
| "for": lower lip | -0.8 | 5.7 | 4.6 |
| "five": lip gap / width | 6.8 / 3.4 | 2.8 / -1.8 | 3.9 / -1.8 |
| "chose": lower lip | -4.9 | -0.8 | -1.8 |
| "oh": chin | -5.5 | -1.5 | -2.3 |

Medians over the whole word or held expression, now: "oh" opens 6.9 mm (his 9.9), "yeah" 7.6 (7.6), big grin 8.0 (11.0), proud 7.2 (6.9), amused 2.4 (5.1).
Before, the smiles parted by 4.1, -0.5 and -0.7 where his were at 10.5, 7.6 and 6.1.

Section 4 on the 32 clips, `owyn-3` / `owyn`: p/b/m 100 / 100 %, f/v 95.5 / 95.5 %, ch/sh 95.2 / 95.2 %, clips within 20 ms 86 / 86 % (the five live ones 100 / 80 %: one is
25 ms early), mean absolute lag 25.5 / 16.9 ms, jaw jerk 81 / 69 m/s3, open in silence 9.1 / 7.5 %, rounded protrusion 2.11 / 2.00 mm, teeth shown on f/v 2.04 / 1.91 mm.
The same-phoneme spread (23.1 / 24.0 %) now leaves out p/b/m: a shut sound's opening is its neighbours', and /b/ crossing the metric's 1 mm
threshold alone moved it by 5 points. The CI baseline (`data/art/realism-baseline.json`) has the new numbers.

**New sentences.** The reading is also what the fit learnt from. On lines left out of the fit (`--cv`, the model's estimate, eye-corner distances) its errors against `owyn-3`'s,
which had seen every line: lip gap 0.062 / 0.063, corners 0.040 / 0.042, upper lip 0.039 / 0.041, lower lip 0.071 / 0.071, width 0.079 / 0.083, chin 0.049 / 0.049. The
correlations are equal or lower (corners 0.52 / 0.56, upper lip 0.37 / 0.42). So on sentences he didn't read, expect little of the gain above; a second recording would settle it.

**Still off.** The corners' errors are smaller but they move no further than before. "Judge" and the other ch/j/sh keep the upper lip 3 mm above his: the
rule shows the teeth (4). Open vowels still don't widen ("five"). Big smiles reach a quarter of his width and lift, which is Owyn's
choice of pull, and opening them costs the corners a little more. In the pause at 0:33 the mouth widens 4 mm (his 10) and the upper lip doesn't lift.

### 5.8 Two sentences he hadn't read before (owyn-5v7.54)

"Peter Piper picked a peck of pickled peppers" and "the weather in Renton is fine", said twice on 2026-12-29: phone (60 fps) and laptop (30 fps).
Same method as 5.3, b15. The Renton line is new to the fit; the reading has a longer Peter Piper line. The phone's sound runs 89 ms behind its picture
(`tools/mirror/sync.py`, from the bursts of eight p's; laptop 5 ms), so its audio was moved first. Any take needs that check before timing is read from it.

| phone / laptop | rmse, mm | range, % of his | r |
|---|---|---|---|
| lip gap | 2.02 / 2.42 | 108 / 113 | 0.75 / 0.74 |
| mouth width | 1.87 / 2.10 | 96 / 102 | 0.60 / 0.58 |
| corners, height | 1.06 / 1.31 | 75 / 66 | 0.70 / 0.42 |
| upper lip | 1.29 / 1.37 | 101 / 114 | 0.17 / 0.20 |
| lower lip | 2.85 / 2.73 | 71 / 86 | 0.78 / 0.80 |
| chin | 2.03 / 1.45 | 82 / 123 | 0.65 / 0.68 |

- **It holds on new speech:** the lip gap, lower lip and chin follow him better than in the reading (r 0.60, 0.61, 0.48 in 5.7). Two short lines, so a hint and not proof.
- **Timing:** within one frame (0-33 ms) for lip gap, width, lower lip and chin.
- **p:** every closure is made. His lips stay shut about 170 ms; on the laptop take ours do for about 130.
- **Jaw or lips:** his chin drops 0.4-0.5 mm per mm of opening, ours 0.45. **Sides:** even in both.
- **Beside w and r** ("the weather", "in Renton") his lips stay almost shut, 0-1 mm on "the weather", where ours open 4-7: the largest error in both takes.
  The phone's depth has his lips about 7 mm forward on w and 5 on r, ours 3.8 and 0.4 (scale uncertain; owyn-vwb.38).
- **f and v:** his upper lip stays within about 1 mm of rest, ours rises 2.6-4 mm to show the teeth (4.2). Owyn decides by eye (owyn-vwb.39).
- **Upper lip and brows** don't follow him (r under 0.35), as in the reading.

What to record next, and why: [face-capture-plan.md](../art/face-capture-plan.md).

### 5.9 Why it still looks a little stiff (owyn-9ah.187)

Owyn on head-owyn-g1-full (2027-01-01): "more motion, but a bit stiff". His reading against the `owyn` profile, `tools/lipsync/flow.ts`:

| | his | ours | jaw 1.3 | no smoothing | quicker jaw (`jawSlow` 0.85) |
|---|---|---|---|---|---|
| chin, range (sd), mm | 2.84 | 2.15 | 2.86 | 2.19 | 2.21 |
| lip gap, range (sd), mm | 3.08 | 3.27 | 4.20 | 3.33 | 3.34 |
| lip gap, error (rmse), mm | | 2.78 | 3.37 | 2.79 | 2.83 |
| chin held still, % of the time | 27 | 40 | 36 | 40 | 39 |
| chin movements per second | 4.7 | 4.0 | 4.0 | 4.0 | 4.1 |
| one chin movement, ms | 167 | 217 | 217 | 217 | 217 |
| mouth width, range (sd), mm | 2.92 | 2.29 | 2.28 | 2.31 | 2.29 |

- **The jaw does too little of the work.** The lips open as far as his, but his chin travels a third further. More jaw alone opens the lips too wide, so the share has to change, sound by sound (owyn-vwb.40).
- **Small movements between syllables are missing:** one in seven, and the mouth is held still more. Neighbouring sounds melt into one opening (owyn-vwb.41).
- **Not the cause:** smoothing, the jaw's timing, lag (0-17 ms) or how quickly a movement starts (10-90 % in 100 ms for the lips, as his).
- **Corners and width** move about 75-80 % as far as his (5.7, owyn-7s1), and lips don't come forward on w and r (owyn-vwb.38).
- **Keys:** head-owyn-g2's `jawOpen` lets the chin go up to 18 % further for the same opening of the lips. The rest is the client's.

**Careful with the overlay's lip gap on heads with other lips:** it has the gap's range at 106 % of his on b17, 78 % on g1-full and 58 % on g2, yet on the geometry all three open alike (within 0.3 mm for jaw and lip keys,
0.5 for both lips at once). MediaPipe reads thinner clay lips as less open. Compare openings between heads with `tools/lipsync/landmarks.ts`.

**What to record would help most,** in this order ([reading take](../art/head-v2-capture.md#c-reading-take-session-3)):

1. **Blocks 1 and 2 (50 lines, 4 minutes) with the front and 90° cameras, 60 fps, claps.** From the side, chin and lips are seen apart and forward movement is seen at all: that settles the jaw's share and w, r, sh.
   At 30 fps a 167 ms movement is five pictures, too few for its shape.
2. **Something the tracker can hold on to on the chin:** the beard hides it. A dot of face paint on the bare skin under the lower lip, one on the beard at the chin's tip, one on the nose as a fixed point.
3. **Block 3 (fast, 1 minute):** whether movements between syllables shrink or disappear when he hurries.
4. **Block 8 (held sounds, 1 minute):** the lips' shape for each sound without its neighbours, for the keys.
5. Live Link Face running alongside: a second jaw curve at 60 per second.

## 6. Steps (beads under owyn-vwb)

See the beads filed with this spec (`bd list --parent owyn-vwb`): frame-strip and metrics tooling; head keys (rounded
O, FF tuck, CH, tongue tip, jaw-free visemes; with owyn-9ah.57); phoneme+stress in the protocol; tier-A blender
(per-phoneme ARKit table, JALI, asymmetry, layering); prosody; timing refinement and MFA for pre-baked clips; tier-B
spike (callable-lipsync, then A2F on the GPU box); Owyn's reference recording and the fit to his curves.

## 7. Questions for Owyn

**Answered by the recordings** (correct them if they look wrong; the rest still need you):

| question | from the data |
|---|---|
| 1 opening | small to medium: 7 mm on wide sounds, 14 mm at most |
| 3 smile, eyebrows | smile nearly even, the right a touch higher (0.84 against 0.80, upper lip 0.36 against 0.29). Eyebrows usually rise together; the left went higher in "sheepish" and "sad", the right in "skeptical". Left and right assume the phone didn't save a mirrored video: please confirm |
| 4 leading side | none while talking |
| 5 eyebrows | some, over whole phrases rather than on words (while reading) |
| 6 head, talking | small slow movements, no nod on stressed words (while reading). Listening: not recorded |
| 7 pace | partly: 3.6 syllables per second, clear pauses, but reading aloud |
| 9 five / very | the lips come together (gap back to rest); whether the teeth show can't be measured |
| 10 she / choose | the mouth narrows 4-6 mm; how far the lips push forward can't be seen from the front |
| 11 oh / go / know | a little: 8 mm narrower, about half of what we had |
| 15 amused, eyes | performed as a wide smile with the upper lip lifted, after a laugh; the eyes narrow slightly (0.2). Cheeks can't be measured |
| 16 thinking, unsure | partly: "considering" is brows down, lower lip up and lips pressed; "confused" is brows high, lips rolled in; "thinking" looks away to his left |
| 20 recording | done |

Still open: 2, 8, 12, 13, 14, 17, 18, 19, 21, listening nods (6), and conversational pace (7).

Answers tune the per-phoneme table, the prosody layer and the expression library (section 8). Short answers are fine;
"I don't know, compare A/B" is a good answer too, and we'll build comparison strips for those.

**How you speak**

1. When you talk, does your mouth open wide or stay fairly small? Do people ever say you mumble, or that you're very
   expressive?
2. Do you show your top teeth, bottom teeth, both or neither when you talk normally? When you smile?
3. Is your smile symmetric, or does one side go up more (which side)? Same question for raising an eyebrow.
4. Do you lead with one side of your mouth when you talk (a slight lopsided habit)? Many people do.
5. How much do your eyebrows move when you talk: a lot (punctuating words), some, or barely?
6. Do you nod or tilt your head while making a point? While listening?
7. How fast do you talk compared with most people? Do you pause a lot, or run sentences together?
8. Any habits we should mirror in the face ("so...", "right?", a laugh at the end of sentences, pressing your lips
   before you answer, looking up when you think)?

**Specific sounds**

9. On "five / very", does your lower lip visibly touch your top teeth, or is it subtle?
10. On "she / choose", do your lips push forward noticeably?
11. On "oh / go / know", do your lips round a lot or a little?
12. Does your tongue show on "th" ("think", "that")?
13. Anything in the current animation that looks "not you" even if it's technically correct (too precise, too
    rubbery, too stiff)?

**Expression and mood**

14. Which emotions should Owyn show at all, and which never (e.g. no anger, no disgust, no sarcasm)? How strongly:
    subtle, natural, or a bit theatrical for the installation?
15. When you're amused, is it a closed-mouth smile, a grin, or a laugh? Do your eyes crinkle?
16. When you're thinking hard or unsure, what does your face do (squint, purse lips, look away, scratch your beard)?
17. When someone says something sad or serious, how do you react (soften, nod slowly, go still)?
18. How playful should he be: deadpan, dry humour, or openly goofy? Does it change for kids vs adults?
19. Should he react visibly to the visitor's mood (smile when they smile), and how much?

**Recording and reference**

20. Are you OK recording the section 5 script plus a few emotional takes (a laugh, a "hmm", surprise, a warm smile,
    a sympathetic nod)? Same privacy rules: NAS only, analysed locally.
21. Are there existing videos of you talking (talks, interviews) you'd want used as references, and are any
    off-limits?

## 8. Expression library (for later phases)

Candidate facial actions to layer over speech (section 3's "speak through the expression"), driven by the
conversation state, the sentiment work (owyn-5v7.9) and prosody. Each is a short recipe in ARKit-52 keys (weights are
starting points at full intensity; scale to 0.3-0.6 for "subtle"; L/R means both sides), with the FACS action units it
approximates, head and gaze behaviour, timing, and cautions. Mouth keys (smile, press, pucker, funnel, frown) are
reduced while speech visemes are active, as now; brow, eye, cheek and head channels stay fully active during speech.

| Expression | FACS | ARKit keys (weight) | Head / gaze | Timing | Use / caution |
| --- | --- | --- | --- | --- | --- |
| Warm smile | AU6+12 | mouthSmileL/R 0.5, cheekSquintL/R 0.4, eyeSquintL/R 0.2 | slight tilt, soft eye contact | onset 300 ms, hold, slow release | greetings, thanks; the cheek and eye crinkle makes it genuine (Duchenne) |
| Polite smile | AU12 | mouthSmileL/R 0.3 | neutral | onset 200 ms | transitions; no eye crinkle |
| Amused / chuckle | AU6+12+25 | mouthSmileL/R 0.7, cheekSquintL/R 0.6, eyeSquintL/R 0.4, jawOpen 0.15 in pulses | small head bob back | 2-3 jaw pulses at ~5 Hz | jokes; pair with a laugh clip; don't loop |
| Grin (big) | AU6+12+25+26 | mouthSmileL/R 0.9, cheekSquintL/R 0.7, jawOpen 0.25, mouthUpperUpL/R 0.3 | head back slightly | fast onset | rare, high energy only |
| Interested / curious | AU1+2+5 | browInnerUp 0.4, browOuterUpL/R 0.3, eyeWideL/R 0.2 | lean in, tilt 5-8° | onset 250 ms | listening to a new topic |
| Thinking | AU4+14 plus gaze | browDownL/R 0.25, eyeSquintL/R 0.2, mouthPressL/R 0.3, mouthLeft or mouthRight 0.2 | gaze up to one side, slight head turn | hold 0.5-2 s | the existing thinking state; vary the side |
| Considering / "hmm" | AU17+24 | mouthShrugLower 0.3, mouthPressL/R 0.4, browInnerUp 0.15 | slow nod or slight tilt | 0.5-1.5 s | before a nuanced answer |
| Skeptical (playful) | AU2 one side + AU14 | browOuterUp (one side) 0.5, mouthDimple (same side) 0.3, eyeSquint (other side) 0.2 | head back slightly | 400 ms | teasing; keep it light, never at the visitor's expense |
| Surprised (positive) | AU1+2+5+26 | browInnerUp 0.6, browOuterUpL/R 0.6, eyeWideL/R 0.5, jawOpen 0.2 | head back 3-5° | onset 120 ms, release 600 ms | "Oh wow!"; pair with intonation |
| Confused | AU1+4, one-sided mouth | browDownL 0.3, browInnerUp 0.3, mouthRight 0.2, eyeSquintR 0.2 | tilt 8-10° | 300 ms | didn't hear, or an unclear question |
| Concerned / empathetic | AU1+4+15, soft | browInnerUp 0.5, browDownL/R 0.15, mouthFrownL/R 0.15, mouthPressL/R 0.2 | slow nod, softer gaze | onset 500 ms | sad or serious topics; avoid overacting |
| Sad (mild) | AU1+15+17 | browInnerUp 0.5, mouthFrownL/R 0.3, mouthShrugLower 0.2 | head down 3°, gaze down briefly | slow | rare; only in context (sentiment work) |
| Sheepish / embarrassed | AU12+14 plus gaze | mouthSmileL/R 0.3, mouthPressL/R 0.2, mouthDimple (one side) 0.2 | gaze down to one side then back, small head shrug | 600 ms | self-deprecating humour ("I'm mostly pixels") |
| Proud / pleased | AU12+24 | mouthSmileL/R 0.4, mouthPressL/R 0.2 | chin up (head pitch about 3°), steady eye contact | slow | talking about work or music |
| Determined / emphatic | AU4+23 | browDownL/R 0.3, mouthPressL/R 0.3, jawForward 0.1 | firm nod on stress | on stressed syllables | making a point (leadership topics) |
| Encouraging listener | AU1+12 | browInnerUp 0.2, mouthSmileL/R 0.25 | slow nods at phrase ends | continuous, low | while the visitor talks (backchannel) |
| Nostalgic | AU12 plus gaze aversion | mouthSmileL/R 0.3, eyeSquintL/R 0.15 | gaze up and away, slow | 1-2 s | music history, MySpace days |
| Agreement | head nod | mouthSmileL/R 0.2 | 2 nods, 8-10° | 0.6 s | "yeah", "right" |
| Disagreement (gentle) | AU4 light plus head shake | browDownL/R 0.15, mouthPressL/R 0.2 | small shake, 5° | 0.6 s | "not quite"; never dismissive |
| Excluded for now | AU9/10 (disgust), strong AU4+23 (anger), AU20 (fear) | - | - | - | off-brand for a public, friendly likeness; revisit only if Owyn asks |

### 8.1 Owyn's own expressions, measured

He named and performed 17 of these; this is each take's most active part, from `tools/lipsync/expressions.ts` (all keys, gaze
and nods in `tools/lipsync/owyn-expressions.json`). One posed take each, so treat them as direction, not as exact
targets. Weights are MediaPipe's, over his resting face; left and right are his own. `cheekSquint` can't be measured: keep
the candidate values above. "Surprised" and "concerned" weren't recorded.

| Expression | keys | head | onset / hold / release, ms |
| --- | --- | --- | --- |
| Warm smile | mouthSmileL/R 0.79, mouthShrugLower 0.27, browInnerUp 0.22, eyeSquint L 0.19 R 0.06, mouthPress L 0.16 R 0.11 | - | 230 / 1930 / 130 |
| Polite smile | mouthSmileL/R 0.35, mouthShrugLower 0.36, mouthPressL/R 0.25, browInnerUp 0.19, mouthRollLower 0.12 | - | 1570 / 370 / 170 |
| Amused | mouthSmile L 0.87 R 0.93, mouthUpperUp L 0.42 R 0.59, mouthPress L 0.05 R 0.21, eyeSquintL/R 0.20, browInnerUp 0.13 | - | 400 / 1930 / 170 |
| Big grin | mouthSmile L 0.87 R 0.92, mouthUpperUp L 0.65 R 0.72, mouthLowerDown L 0.13 R 0.26, eyeSquintL/R 0.16, browInnerUp 0.17, mouthPress L 0.04 R 0.12 | - | 1270 / 2070 / 130 |
| Interested | mouthPressL/R 0.42, mouthShrugLower 0.34, mouthRollLower 0.21, mouthSmileL/R 0.15, mouthDimple L 0.04 R 0.14 | chin up 5°, tilt 9° left | 700 / 600 / 470 |
| Thinking | browOuterUp L 0.38 R 0.08, browInnerUp 0.26, mouthRollUpper 0.14, eyeSquint L 0.13 R 0.08 | turn 16° left, tilt 5° left | interrupted |
| Considering | mouthShrugLower 0.47, mouthRollLower 0.32, browDownL/R 0.30, mouthPressL/R 0.27 | turn 7° right, chin up 6°, tilt 6° left | 300 / 670 / 2430 |
| Skeptical | browInnerUp 0.66, mouthPress L 0.50 R 0.38, browOuterUp L 0.14 R 0.32, mouthShrugLower 0.17, mouthDimple L 0.14 R 0.09 | turn 10° left | 670 / 1330 / 400 |
| Confused | browInnerUp 0.79, browOuterUpL/R 0.69, mouthRollLower 0.32, mouthRollUpper 0.21 | - | 100 / 1230 / 1300 |
| Sad | browInnerUp 0.52, browOuterUp L 0.42 R 0.22, mouthRollLower 0.35, mouthRollUpper 0.25, mouthShrugLower 0.15 | chin up 9° | 3200 / 270 / 3570 |
| Sheepish | browInnerUp 0.64, browOuterUp L 0.63 R 0.24, mouthPressL/R 0.45, mouthDimple L 0.13 R 0.19 | turn 7° left | 370 / 1530 / 1700 |
| Proud | mouthSmileL/R 0.92, mouthUpperUp L 0.40 R 0.47, eyeSquint L 0.25 R 0.16, mouthPress L 0.03 R 0.14, mouthLowerDown L 0.08 R 0.14 | - | 230 / 3970 / 130 |
| Determined | mouthPress L 0.28 R 0.16, browDownL/R 0.14, eyeSquint L 0.12 R 0.03 | - | 330 / 200 / 400 |
| Encouraging listener | browOuterUpL/R 0.90, browInnerUp 0.84, mouthRollLower 0.18, mouthPressL/R 0.17 | tilt 5° left | 1230 / 2170 / 2500 |
| Nostalgic | mouthRollLower 0.43, browInnerUp 0.39, browOuterUp L 0.31 R 0.14, mouthRollUpper 0.27, mouthPress L 0.12 R 0.21, mouthShrugLower 0.19 | chin up 5° | 1130 / 1400 / 3530 |
| Agreement | mouthSmileL/R 0.59, mouthShrugLower 0.36, browInnerUp 0.17, eyeSquint L 0.14 R 0.02, mouthPressL/R 0.10 | nods 3.9° at 1.7 Hz | 430 / 1830 / 200 |
| Gentle disagreement | browDownL/R 0.61, mouthPress L 0.25 R 0.37, eyeSquintL/R 0.22, mouthSmile L 0.13 R 0.23, mouthDimple L 0.01 R 0.18 | turn 8° left, tilt 5° right | 470 / 1470 / 2830 |

Where he differs from the candidates:

- **Smiles are bigger**: warm 0.8 (candidate 0.5), amused, grin and proud about 0.9. Polite is 0.35, close to the
  candidate. The upper lip lift (0.4-0.7) is what separates a grin from a warm smile. Eyes narrow only about 0.2.
- **His lips press or roll in for almost everything that isn't a smile**, including "interested", which has no raised
  brows at all: a tilted head and a pressed mouth.
- **"Encouraging listener" is raised brows** (0.85-0.9), not a smile. "Agreement" is a smile with quick nods.
- **"Skeptical" lifts the inner brows** with pressed lips; the one-sided outer brow is mild (right 0.32).
- **"Sad" and "nostalgic" are slow and lift the chin**; no mouth frown in either.
- **"Gentle disagreement" is his strongest frown** (brows down 0.6): play it well below full strength.

### 8.2 What is built (owyn-vwb.23)

`src/expressions.json` holds the library: the 16 measured takes of 8.1 with their weights, timing and head pose, plus
`surprised`, `concerned` and `thinking` (his take was interrupted) as **provisional** candidate recipes. Each has a
default `level` (how strongly it plays in conversation: 0.45 for gentle disagreement, mostly 0.6-0.8); `cheekSquint`
is added to the smiles (1.4). `src/expressions.ts` plays and triggers them, and
[client.md](client.md#expressions) describes the triggers, layering and debug controls. Automatic library triggers are
on by default ([client.md](client.md#expressions)); `?expressions=0` turns them off, while debug playback works
independently. No protocol change: reply cues are read from `reply.text.delta` on the client.

Decisions: onsets and releases are floored (150 / 350 ms) because his 130 ms releases are a posed face being dropped;
one-sided actions keep his sides (likeness) instead of alternating; variation is ±15 % of intensity.

**Lip-sync eval** (`eval.ts --expr all`: each expression held at full measured strength through all 32 clips, a11 and
b4): p/b/m closed, closure timing, f/v tuck, incisor contact and teeth shown, and ch/sh/zh/jh flare and squareness are
identical to the run without one. What moves: rounded vowels up to 2.6 points wider (all still within 85 %) and, for
the expressions that part the lips or drop the jaw (grin, surprised), the loudness correlation, because they show in the
silence around each clip.

**Against Owyn's takes** (`exprs.ts read`, MediaPipe on clay renders): the reading can only be trusted for the mouth
corners and the lip press. Our clay head reads 0.3-0.8 for his 0.8-0.9 smiles (grin and proud closest, warm smile
lowest, b4 lower than a11), and about 0 for brows, eye widening, upper-lip lift, shrug and roll, although those keys
move the mesh 3.5-10 mm (hair kept for brows changes nothing). So the weights are his as measured, not re-fitted to
the reading; his review decides the strength.

**With the upper-face rig (owyn-vwb.25, b6 against b7):** `eval.ts` plain and `shapes.ts` for every lip key are identical;
`--expr all` differs by 0.01 mm in one value. MediaPipe still under-reads brow *weights* on clay, but its brow *landmarks* can be
compared in mm with Owyn's takes (rise from his neutral, inner / left / right, brow strands on):

| expression | Owyn | b6 | b7 |
|---|---|---|---|
| encouraging listener | 6.5 / 7.6 / 7.7 | 0.8 / 1.2 / 1.6 | 7.1 / 7.9 / 6.7 |
| confused | 5.3 / 5.7 / 5.2 | 0.8 / 0.8 / 1.4 | 6.1 / 5.9 / 5.0 |
| skeptical | 4.8 / 0.8 / 6.5 | 1.3 / 1.2 / 1.4 | 4.5 / 2.2 / 3.4 |
| sheepish | 3.7 / 3.8 / 3.5 | 0.5 / 0.3 / 0 | 4.8 / 4.9 / 2.8 |
| gentle disagreement | -5.3 / -6.4 / -5.6 | -1.2 / -1.0 / -0.5 | -0.7 / 0.5 / -0.4 |
| considering | -5.5 / -4.7 / -4.3 | -0.2 / 0 / 0 | -0.4 / 0.1 / -0.2 |

(At full recipe weight.) Raised brows match. Lowered ones don't register: the mesh drops about 4 mm at the inner brow in
gentle disagreement (3 mm in considering) and the reading stays near 0, so frowns are **not validated** by this and need
Owyn's eye. Two measured weights were raised for that reason
(`measured` in the JSON keeps his: brows of considering, right brow of skeptical), and levels went up by 0.05-0.1.

[a2f]: https://github.com/NVIDIA/Audio2Face-3D
[a2f-paper]: https://arxiv.org/abs/2508.16401
[callable]: https://github.com/callabledev/callable-lipsync
[lam]: https://github.com/aigc3d/LAM_Audio2Expression
[headaudio]: https://github.com/met4citizen/HeadAudio
[mmsfa]: https://docs.pytorch.org/audio/stable/generated/torchaudio.pipelines.MMS_FA.html
