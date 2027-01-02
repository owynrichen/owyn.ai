# Capture for the GNM head

Last reviewed: 2027-01-02

Three short recordings that feed the head we have now: [Google GNM](research-google-gnm.md)'s fit to his photos with our mesh laid on it
([g1](pipeline.md#head-owyn-g1-and-g1-full-the-shape-of-the-gnm-fit-2027-01-01), g2 and g3). It replaces the four-session plan of 2026-12-31, which rebuilt the head from a photogrammetry scan
(its [dry run](head-v2-dryrun.md) is kept as history). Recorded on 2027-01-02: [what came in](#intake-2027-01-02); a short repeat of session 2 is open.

**In short:** about 40 minutes of Owyn's time, no helper, a second phone and one printed ruler card.

| Session | What | About | Gives | Bead |
|---|---|---|---|---|
| [1. Reading take](#1-reading-take) | iPhone in front, second phone from his left, three dots | 20 min | jaw and lip movement, lip-sync | owyn-9ah.205 |
| [2. Expressions](#2-arkit-expression-script) | the expression script in ARKit mode | 7 min | real blendshape values | owyn-5v7.52 |
| [3. Texture photos](#3-texture-photos) | 20-30 photos in soft light | 10 min | skin, lips, lids, sideburns, shape and size | owyn-9ah.206 |

They are independent: any order, any day. Keep beard and hair as they should look on the site for session 3.

**On paper,** in `owyn.ai-assets/review/head-v2-capture/`: `checklist.pdf` (one page, all three), `script.pdf` (the reading in large type; its top line still mentions a lens board, which is
no longer needed) and `targets.pdf`, of which only one **ruler card** from page 2 is needed: print at 100 % ("actual size"), check that the 100 mm line measures 100 mm, glue it on stiff card.

## Every session

- **Privacy:** switch **iCloud Photos off first** on both phones. Move files by AirDrop or cable to the share, then delete them from the phones, Recently Deleted too. Nothing goes to an
  online service or into git. Agents read numbers and clay renders, never the pictures.
- **The relaxed face:** swallow, say "mmm", let go. Lips touch without pressing, teeth slightly apart.
- No glasses, no cream. Lens wiped, filters and Live Photo off.

## 1. Reading take

**About 20 minutes, 11 of them speaking.** For [why it still looks a little stiff](../architecture/lipsync-spec.md#59-why-it-still-looks-a-little-stiff-owyn-9ah187) (owyn-vwb.40, .41) and the jaw the beard hides.

Three small dots of face paint: on the bare skin under the lower lip, on the beard at the tip of the chin, on the nose.

| Camera | Where | Setting | Folder |
|---|---|---|---|
| iPhone, front camera | eye level, 40 cm | Live Link Face, **Live Link (ARKit)** mode, 60 fps, calibrated | `front` |
| second phone, rear camera | straight from his left, mouth height, 70 cm, whole profile | 4K (or 1080p) **60 fps**, exposure and focus locked | `side` |
| third camera (optional) | 45° to his right, 50 cm, mouth and jaw fill the picture | the same | `side45` |

Even light, plain background, text on a stand just under the front camera.

1. Both cameras recording, then don't move them. Hold the ruler card flat beside your chin, facing the side phone, for 3 s.
2. **Three claps** beside the mouth, seen by both. Again at the end of each block: this is what lines the cameras up.
3. A relaxed face for 5 s before and after each block.
4. Pause for a breath between lines, lips closed; look at the lens as each line ends.

| Block | What | How | About |
|---|---|---|---|
| 1 | [The reading](face-capture-plan.md#the-reading), 38 lines | normal | 3 min |
| 2 | The 12 lines below | normal | 1 min |
| 3 | The reading, lines 1-19 | fast, as when excited | 1 min |
| 4 | The 12 lines again | smiling all the way | 1 min |
| 5 | The reading, lines 20-29 | quietly, then loud | 1½ min |
| 6 | The fable below | as if to a child | 1 min |
| 7 | Free talk: his first computer, his first flight, something that makes him laugh | not read | 2 min |
| 8 | Held 2 s each: ah, ee, oo, oh, a (cat), er, m, f, th, sh, l, w, r | relaxed between | 1 min |

Short of time? Blocks 1 and 2 matter most (every sound of American English at least 9 times, counted with CMUdict), then 3 and 8.

**The 12 lines** (written for this, to fill what the 38 are thin on):

1. Bob may bump my map, but Pam won't mop up.
1. Five of Vera's very brave wolves ran far off.
1. We were wary of the wet weather around the river.
1. She showed George a huge orange gem in the chapel.
1. It is usually a pleasure to measure the beige treasure.
1. Roy's noisy boy enjoys his toy.
1. Who knew you would choose two new blue shoes?
1. Oh no, Joan won't go home alone on the old road.
1. He sees these three green trees each evening.
1. Father got a large box of hot, dark coffee.
1. Look, the good cook took a full book.
1. Thirty-three thirsty birds were first to return.

**The fable** (Aesop, translated by George Fyler Townsend, 1867; public domain):

> The North Wind and the Sun disputed as to which was the most powerful, and agreed that he should be declared the victor who could first strip a wayfaring man of his clothes. The North
> Wind first tried his power and blew with all his might, but the keener his blasts, the closer the Traveler wrapped his cloak around him, until at last, resigning all hope of victory, the
> Wind called upon the Sun to see what he could do. The Sun suddenly shone out with all his warmth. The Traveler no sooner felt his genial rays than he took off one garment after
> another, and at last, fairly overcome with heat, undressed and bathed in a stream that lay in his path.

**Kept back for testing, never fitted:** every fifth line of the reading (5, 10 ... 35) and the fable. The reading is from the CMU ARCTIC prompts, the 12 lines were written for this,
the fable's translation is public domain ([credits](../CREDITS.md)).

## 2. ARKit expression script

**About 7 minutes** (owyn-5v7.52). The [script and settings of the mirror-mode capture](mirror-capture.md#capture-owyn-owyn-5v752): Live Link Face on the iPhone, **Live Link (ARKit)** mode
(not MetaHuman Animator, which writes no blendshape values), eye level, 40 cm.

- **Calibrate first:** Settings > Calibration > Enable, then the Calibrate (+) button with the relaxed face.
- **Hold each item for a full 2 s,** relaxed for 3 s between, then once quickly. The first take held about 1 s.
- Do the winks and the squint with the whole face, as you really do them (cheeks up, nose, brows).
- Clap once in view at the start. Copy the take's whole folder (video and CSV) to `Capture/v2/2-expressions/`.

## 3. Texture photos

**About 10 minutes.** 20-30 photos with the iPhone's **rear camera at 1x, never changed,** not even for close-ups (turn Camera > Macro Control on and keep macro off, or the phone swaps lenses).
Soft, even light with **no flash:** open shade or an overcast sky outdoors is best, since you can turn without the light changing; otherwise face a big window on a cloudy day.

Without a helper: stand the phone at eye level about 50 cm away, use the timer, and turn yourself (on a stool or on your feet), keeping the relaxed face. Close-ups at about 25 cm, still 1x.

| Photos | What | Folder |
|---|---|---|
| 11 | front; head turned about 15, 30, 45, 60 and 90° to each side (both ears seen) | `around` |
| 6 | chin up and chin down: front and 45° to each side | `around` |
| 3 of those | **again with the ruler card** flat against the forehead or just under the chin: front, one 45°, one side | `around` |
| 5-10 | close-ups: each eye (open, inner corner sharp), lips front and 45°, beard edge and sideburn on each side | `closeups` |

Keep the original files (HEIC with their data: the lens is read from them). Don't crop, edit or send them through an app that strips it. Zoom in once before leaving: sharp?

## Where it goes

```
owyn.ai-assets/Capture/v2/
  1-reading/      front  side  side45
  2-expressions/
  3-photos/       around  closeups
```

Keep the files' own names: the folder says what they are. A repeat goes in a folder ending in `-2`. Anything unusual goes in a `notes.txt` in the session's folder.

## How it feeds the GNM head

```mermaid
flowchart LR
  P[3 texture photos] --> G[GNM same-person refit, lens known]
  S[Ruler card] --> G
  G --> M[Our mesh laid on it]
  P --> T[Skin projected through the fit's cameras]
  M --> T
  E[2 ARKit CSV] --> K[Presets and key reach]
  M --> K
  R[1 reading: front, side, ARKit, sound] --> L[Lip-sync tuning]
  K --> L
  T --> V[Checks, clay review, Owyn]
  L --> V
```

| Step | What happens | Bead |
|---|---|---|
| Take in | quality, lens data, clap sync, CSV complete; the same day, so a bad pass can be repeated | owyn-9ah.165 |
| Shape | [`tools/gnm`](research-google-gnm.md): one identity fitted to the new photos with the lens **known** from their data (guessed, it was 28-33 % out and moved the nose 1-2 mm), size from the ruler card (GNM's was 3-4 % small), our mesh laid on it; clay review. `jobs.py` reads the old photos today and has to take these | owyn-9ah.167 |
| Skin | photos projected through the fit's cameras: skin, lips, lids, sideburn line, beard edge | owyn-9ah.75 |
| Keys | the CSV's medians replace the fitted weights in [`owynpresets.json`](mirror-capture.md#debug-presets-from-the-take); what his face reaches and our keys don't (wink, squint, wide smile: owyn-17t, owyn-9ah.204) gets the key changed | owyn-9ah.168 |
| Lip-sync | jaw and lips from the side view and the dots, jaw's share per sound and the small movements between syllables ([lipsync-spec 5.9](../architecture/lipsync-spec.md#59-why-it-still-looks-a-little-stiff-owyn-9ah187)); how far lips come forward on w and r (owyn-vwb.38) | owyn-9ah.169, owyn-vwb.40, .41 |
| Check, publish | likeness and realism suites, then the [publish checklist](realism-loop.md#publish-checklist) and Owyn | owyn-9ah.170 |

GNM doesn't give lips, expressions or visemes ([measured](research-google-gnm.md#verdict)): those come from sessions 1 and 2. Its mouth is also some 3-7 mm too wide, so the mouth's width stays measured from his videos and photos.

## Intake, 2027-01-02

owyn-9ah.165. Numbers only: nobody looked at a picture. Takes are unzipped beside their zips; time stamps, curves, transcript and photo data are in `Capture/v2/intake/` on the share.

| Session | Verdict | Open point |
|---|---|---|
| 1. Reading | **good**, used as it is | no paint dots found; side phone not square to his profile |
| 2. Expressions | **partly**: about half the script, not calibrated | repeat the missing items (below) |
| 3. Photos | **good** for shape, usable for skin | print size of the marker sheet; close-ups in other light, with the front camera |

### The takes

All from Live Link Face 1.7.3, 60 fps, H.264, no frames lost (side: one gap of 50 ms). Every take says `calibrated: false`, and head angles are 0 throughout (not streamed).

| | Picture | Length | ARKit rows | Other |
|---|---|---|---|---|
| Front (take 6) | 1080x1440 | 18:56 | 65,714 of 68,124 frames (96 %), from 12.9 s; longest gap 6.8 s, between blocks | sound 48 kHz |
| Side (take 1) | 1080x1440 | 18:52 | 2,936 (4 %): a profile, don't use them | sound 48 kHz, no depth |
| Expressions, ARKit (take 7) | 1080x1440 | 2:25 | 8,465 of 8,708 (97 %), one gap of 4.1 s at 1.3 s | sound 16 kHz |
| Expressions, MetaHuman (take 8) | 720x1280 | 2:26 | none, as expected | depth 360x640, 4,385 frames at 30 fps, no gaps; lens data |

### Reading

- **Everything is there** (transcript): the 38 lines and the 12 at normal speed, fable, free talk; then fast (all 38, not just 1-19), the 12 smiling, lines from the second half quiet/loud, the
  fable as to a child, more free talk, the held sounds. The order differs from the plan. He repeats himself in a few places; align against what he said, not the script.
- **Clap sync:** side time = front time - **6.722 s**. The clocks drift by 15 ms over 16 minutes (+8 ms at 80 s, 0 at 640 s, -7 ms at 1,040 s): correct it linearly. Three claps at the start and after six
  blocks; the sound of both agrees at r 0.75-0.84 throughout. No clipping, noise floor -61 dB.
- **Dots: not found.** The averaged front picture shows no dot-shaped spot on nose, lower lip or chin, compared with its surroundings or with the later takes. Either they weren't painted or they hardly differ from
  skin and beard.
- **The jaw can be followed without them:** natural texture tracks at 60 fps (93 % or more of the points return to within 1 px in 99 % of frames). In the first reading block a point at the jaw follows ARKit's `jawOpen` at r 0.70
  with 8 px of travel. In two later stretches only r 0.2-0.3, where the head moves more: take the head's movement out first.
- **Side angle:** about 50-80° from the front camera, not 90°. Head pose in both views gives 50° and a fit of tracked points 50-80°, so the lens calibration has to solve it. The side phone never moved.
- **The front phone was nudged once**, between 545 and 600 s (34 px down, 7 px across): treat before and after as two cameras. His face is about 250 px wide, some 60 cm away rather than 40.

### Expressions

- **All 52 channels are in the CSV** and all but the tiny ones move. **Rest is not 0:** `mouthFrown` 0.35-0.54, `mouthShrugLower` 0.45-0.58, `mouthShrugUpper` 0.33-0.47, `mouthRollLower` and `mouthPucker` about 0.2, and it drifts by 0.1-0.2 during the
  take. Subtract the rest beside each item, as `tools/mirror` does, not one value for the take.
- **Held, steady for 1-4 s** (seconds into the take): mouth wide open 22, smile 28 and 52, smirk left 35 (0.34) and right 37 (0.56), pucker 41 and 62, surprise 44, both brows up 70 and 86, sneer with both sides 74 and 91,
  eyes shut 78, frown 83, pout 99, lips rolled in 107, mouth right 111 and left 114, jaw right 118 and left 120-122 (weak, 0.2), cheek puff 127, tongue out 132.
- **Missing:** both winks, each brow alone, squint on its own, each sneer alone, lower lip bitten, lower lip curled out, jaw forward on its own, nostril flare, the two sentences. Checked against the video's lids as well:
  no stretch of 0.4 s or more with one eye shut, in either take. The two brows never differ by more than 0.02.
- No items are announced and there is no clear clap; labels come from the values.

**To repeat, about 5 minutes:** ARKit mode, **calibrate first**, then only the missing items, each held 2 s. Folder `2-expressions-2/`.

### Photos

56 photos (11 close-ups added later), originals with their data, no flash.

- **Around, 32 with the rear camera:** three full turns at three heights, about 11 steps each, so both profiles and the back are in. 30 are 4284x5712 with the 1x lens (6.765 mm, 24 mm equivalent, about 3,960 px focal length).
  **Leave out IMG_7252 and IMG_7268:** the phone switched to the ultra-wide. The softest are 7249, 7250 and 7256.
- **Near:** his face is about 2,360 px wide, so some 25-35 cm away, not 50. Strong perspective, but the lens is known.
- **Exposure** is automatic: 1/60 to 1/202 s at ISO 160-250 on the 1x lens, within 1 stop for the views facing him. Almost nothing burnt out.
- **Ruler card: not used.** IMG_7269-7273 show page 1 of `targets.pdf` (the old cap markers) instead. It is found well: all 17 markers in four photos, 3 in the fifth. Good for scale **if it was printed at 100 %: a
  black square must measure 26.0 mm.** The sheet is slightly bent (3 px misfit), so expect 1-2 % rather than 0.2 %. It is on the front camera (2.715 mm, 30 mm equivalent), not the lens of the other photos.
- **Close-ups, 19, all with the front camera** (2316x3088): no finer than the rear photos, about 0.06 mm per pixel in both. Their light is much warmer (red to blue about 1.8, against 1.3 around the head), so they
  need colour matching or only serve for shape and detail. Most face the camera; sideburns and lips at 45° can't be confirmed from numbers.

## What was dropped, and why

The head is now a model's fit to photos with our mesh on it, not a measured surface, so the parts that only served a surface scan are gone.

| Dropped | Why |
|---|---|
| Rest scan: two cap passes of 72 photos, sweep, hair pass | nothing reconstructs a surface from them now; 20-30 photos are enough for GNM (6 did as well as 19 on the made-up face) |
| Polarised passes, light panels, colour chart | gear and a dark room for true colour and shine; soft daylight is good enough to start with. Colour can be revisited if he reads wrong |
| Per-expression sweeps and MetaHuman depth rounds (31 items) | ARKit gives the values directly, in minutes instead of an hour and no night of computing |
| COLMAP and OpenMVS | no scan to reconstruct. The tools and the [dry run](head-v2-dryrun.md) stay if one is ever wanted |
| Scan studio and dentist | leave the local-only privacy rule, for precision the GNM head can't use |
| Eyeball placement from iris rims, optician's pupil distance | needed the scan's solved cameras; the eyes stay as fitted (their sizes already agree within about 1 mm) |
| Helper, cap markers, borrowed tripods, lens board | the photos carry the lens data and the card gives scale |

The price: no independent check of the shape. Where Owyn disagrees with it, it is his eye against the model again; the depth and scans already on the share are the second opinion.

## Related pages

- [research-google-gnm.md](research-google-gnm.md): what GNM can and can't do, measured.
- [face-capture-plan.md](face-capture-plan.md): what the 2026-12-29 take gave.
- [mirror-capture.md](mirror-capture.md): the expression script and how takes are compared.
- [pipeline.md](pipeline.md): how the heads are built.
