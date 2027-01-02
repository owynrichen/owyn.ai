# Head v2: capture on purpose, then rebuild

Last reviewed: 2026-12-31

Plan for a new head measured from recordings made for it (owyn-9ah.156). Owyn, 2026-12-31: "I'm still not entirely happy with the model and
it feels like we're iterating. What additional data would you need to recreate a new model that matches my facial structure, expressions, and
lip movements when talking?" Nothing of Owyn is recorded yet. The tools have been tried on a made-up face ([dry run](head-v2-dryrun.md)): they work, well inside the targets. Numbers marked *target* are goals, not results.

**In short:** four recordings, about 4¾ hours of Owyn's time over two days, with a helper for most of it, and $135-515 of gear. Then the existing head's mesh is
fitted to the new measurements, so hair, beard, clothes and lip-sync carry over.

**Privacy:** everything is processed on the Mac and the art PC and kept on the share (`owyn.ai-assets/Capture/v2/`). No online reconstruction, no MetaHuman
upload, no iCloud, nothing in git. Agents read numbers and clay renders, never the pictures.

## 1. Why we keep iterating

b9 to b19 each fixed something real, but against sources that were never made to measure a face. Where they disagree by more than the fault, the next change is a guess,
and Owyn's eye is the only judge. That is the loop.

| Source | Good for | Can't settle |
|---|---|---|
| 14 phone photos | skin, colour, some outlines | size and depth: handheld, unknown distance, one-sided light. Only two of six turned photos pin the nose's profile |
| Scaniverse scan 1 | overall shape, true metres | eyes shut and dented, hood round the neck, triangles of 2-3 mm on the nose, nostrils smoothed shut |
| Scaniverse scan 2 | a second opinion | came out 1.5 times too small; 5 mm from scan 1 across the upper nose and at the lips (mouth held differently) |
| Reading and expressions videos | lip-sync timing, movement seen from the front | how far lips and jaw come forward; one take, 30 fps, one lens guessed |
| Live Link take, 2026-12-29 | size of cheek, jaw and brow movement | 2 mm of noise per frame, scale known to 4 %, no ARKit values, items held 1 s, one front view |

What that leaves open, and which recording settles it:

| Open today | Sources now | Settled by |
|---|---|---|
| Root of the nose, how far the tip stands out | differ by 2-5 mm ([his nose](face-capture-plan.md#his-nose-measured)) | [A](#a-rest-scan-session-1) |
| Eye spacing | b18 was 1.5-4 mm too wide, depending on the source; b19 closed about half ([his eyes](face-capture-plan.md#his-eyes-measured)) | A, plus an optician's number |
| Eye sockets, lids over the eye, inner corners | differ by more than the gap | [D](#d-details-session-4) |
| Lips at rest: depth, border, thickness | moustache in the way; 2-8 mm | D (moustache combed up), A |
| Lips rolled, bitten, pushed forward | hidden from the front | [B](#b-held-expressions-session-2), side views |
| Lips forward on w, r, sh; closures beside them | one sentence, two takes (owyn-vwb.38) | [C](#c-reading-take-session-3) |
| Teeth: size, gaps, how many show | never measured | D, or a dentist's scan |
| True skin colour, shine | guessed by removing light from photos | A, polarised pass |

**What changes this time:** a known scale in every recording; each measurement taken twice, so its error is known; one relaxed face used throughout; cameras whose lens and
position are measured. And a rule for afterwards: a note from Owyn is either *measured* (we check it against the capture) or *taste* (his choice, a
labelled option). No more changes smaller than the measured error.

**What it won't fix:** the lip border under the moustache is only as good as the combed-up photos; the inside of the lips stays partly anatomy; hair and beard are not part of this.

## 2. What to capture

### Gear

Has: iPhone 17 Pro Max, laptop webcam, Mac. **Needs a helper** for sessions 1 and 2: nobody can circle his own head without moving it.

Prices are rough US guesses, not looked up.

| | Item | Rough cost | For |
|---|---|---|---|
| Must | Two phone tripods with clamps | $40-60 | all |
| Must | Two soft, flicker-free LED panels (daylight, high CRI) on stands | $80-150 | all; a north window plus a white board can stand in, except for the polarised pass |
| Must | Swim cap or wig cap in a plain mid colour; stool with a back; something behind the head to touch lightly | $10-20 | A, B |
| Must | [Printed targets](#printed-targets), glued flat on stiff board | $5 | scale, lens, camera positions |
| Must | One or two more phones that film 4K at 60 fps, **borrowed for the day** | $0 (used: $150-250) | C: the laptop's camera is too slow and soft |
| Should | Clip-on ring light, linear polarising film (about 20 x 30 cm), a filter for the phone's lens (a piece of the same film works) | $40-70 | A, true skin colour and shine |
| Should | Small colour chart (24 patches) | $60-130 | A, D |
| Should | Plastic calipers with blunt jaws | $15 | a check on nose, mouth and head width |
| Should | Clip-on microphone | $20-60 | C; the phone's own microphone will do at 40 cm |
| Nice | Washable brown eyeliner | $5 | A, B: 12 small dots |

### Printed targets

`owyn.ai-assets/review/head-v2-capture/targets.pdf`, Letter, printed at 100 %. All markers are from OpenCV's `DICT_4X4_100`:

- **Lens board:** ChArUco, 5 x 7 squares of 35 mm, markers 26 mm, numbers 0-16.
- **Cap markers:** 12 of 20 mm, numbers 40-51. They move with his skull, so they give scale and head position in every picture.
- **Ruler cards:** 20 mm marker beside a 50 mm ruler, numbers 60-63.
- **Scale strip:** cards 60 and 61 glued flat on one stiff, light strip, about 20 cm apart, fixed across the top of the cap so that it moves with his head. Measure from middle to middle with the
  calipers, three times, into `scale.txt`. In the dry run this gave the scale to 0.02 %, a single marker only to 0.7 %.

### Rules for every session

- **Look:** beard and hair as they should be on the site, all sessions within a week without a trim. No glasses, no cream; face washed and dry.
- **The relaxed face:** swallow, say "mmm", let go. Lips touch without pressing, teeth slightly apart, eyes on a mark at eye height. It is the zero for everything, so take it again
  each time instead of remembering it.
- **Light:** both panels at 45°, soft, equal; curtains shut. Don't move them within a session.
- **Phone:** exposure, focus and white balance locked; Macro Control, Live Photo and filters off; lens wiped.
- **Privacy:** switch **iCloud Photos off before the first picture** (otherwise they upload by themselves). Move files by AirDrop or cable, then delete them from the phones,
  Recently Deleted too. Same on borrowed phones. In Blackmagic Camera leave its cloud off.
- **Check before leaving the set:** sharp at 100 %? Then copy to the share while everything still stands.

### Where it goes

`owyn.ai-assets/Capture/v2/`, folders already made. Keep the files' own names: the folder says what they are. A repeat of a pass gets a new folder ending in `-2`. Anything unusual goes in
`notes.txt` in the same folder.

```
Capture/v2/
  1-rest/         board  cap-a  cap-b  hair  sweep  polar-cross  polar-parallel  scale.txt
  2-expressions/  board  arkit  depth  sweep
  3-reading/      board  front  side45  side90  laptop  audio
  4-details/      eyes  lips  teeth  colour
  5-outside/      studio  dentist  optician.txt
```

Expect 40-60 GB in all.

### A. Rest scan (session 1)

**65 minutes, about 20 of them sitting still.** Replaces both Scaniverse scans. Also covers owyn-9ah.10 (photo set) and owyn-9ah.74 (detailed scan).

1. **Set up (15 min).** Stool in the middle with 1 m free all round, head lightly touching the rest. Film the lens board for 20 s: tilt it, near and far, all corners of the
   picture (`board`).
2. **Cap and dots (5 min).** Cap on, hair under it, hairline free. Stick the 12 small markers on the cap, all round. Eyeliner dots of 2 mm: forehead x3, temples, cheekbones, cheeks, sides of the
   nose, chin.
3. **Scale (5 min), `scale.txt`, in mm, each three times:** head width above the ears, width across the nostrils, mouth width, chin to the bridge of the nose. Tape: round the head above the
   brows, round the neck. **Never bring calipers near the eyes:** eye spacing comes from the photos and an optician's PD (each eye separately).
4. **Pass `cap-a`: 72 photos.** The helper walks round, phone upright, rear camera at **2x**, **55-60 cm** from the face, no flash. Three rings with a photo every 10-15°: eye level 24, from 30° above
   20, from 30° below 20. Then 8 closer ones of nose and eyes. Each photo shares two thirds with the last. The relaxed face throughout, eyes on the mark, blink between photos. About
   4 minutes; one break after each ring.
5. **Pass `cap-b`: the same again.** Stand up in between. The difference between the two is our error bar, and it is what we never had.
   Both passes are spaced with room to spare: in the dry run half the photos were still enough, so a few blurred ones don't matter.
6. **Pass `sweep`: video, 40 s.** 4K 60 fps, shutter 1/250 or faster, one smooth walk ear to ear at eye level and back from below. So quick that he can't drift: it shows whether the photos suffered from movement.
7. **Pass `hair`: 40 photos, cap off,** two rings, for the outline of hair and ears.
8. **Dots off, then colour (15 min).** Room dark. Ring light on the phone with film over it, second piece over the lens, turned until the shine on his forehead is gone.
   Colour chart beside the cheek first, then 20 photos ear to ear and from above and below (`polar-cross`). Turn the lens film by 90°, so the shine is strongest, and
   repeat the 20 (`polar-parallel`). Chart again. The light travels with the phone, so it stays flat and the shine stays cancelled at every angle.

**Good enough if** the two cap passes agree on bare skin (*target*: 0.5 mm median, 1 mm for 95 %) and printed scale, optician and calipers agree within 1 %. Otherwise repeat that pass, not the day.

**Optional: a scan studio.** 30-110 cameras fire in the same instant, so nothing moves. It is the better tool for A and B and would replace steps 4-7. Prices the studios list: about
$99 CAD for a [mobile rig in Vancouver](https://cyberscantruck.com/pricing), $199 for [raw head images](https://www.clonstudios.de/pricing) and from 249 EUR for a [head](https://www.scan3dbody.com/cena-3d-skenovani) in
Europe, about 1,500 EUR for a [head with 8 expressions](https://enginious.tech/enginious-digital-doubles-calculator) and some 50 EUR for each further one. **This leaves our privacy rule, so it is Owyn's decision.** Only with a written yes to: raw
photos and camera data handed over; no cloud processing; everything deleted on their side after delivery; no use for portfolio, resale or AI training.
None of these studios has been asked.

### B. Held expressions (session 2)

**75 minutes.** Cap, markers and dots as in A; same light. Three rounds of the same list, because no app on one phone records all three:

| Round | How | Per item | Total |
|---|---|---|---|
| `arkit` | Live Link Face, mode **Live Link (ARKit)**, calibrated, phone at eye level, 40 cm. The [mirror script](mirror-capture.md#capture-owyn-owyn-5v752) as written | 2 s hold, 2 s relaxed | 5 min |
| `depth` | Live Link Face, mode **MetaHuman Animator** (nothing is sent to Epic; we read the file ourselves), same place | relaxed 2 s, **hold 3 s** | 7 min |
| `sweep` | Helper with the rear camera, 4K 60 fps, 2x, 55-60 cm, shutter 1/250: one smooth arc from ear to ear, starting low and ending high | **hold 8 s**, rest 20 s | 20 min |

- The helper calls number and name aloud, "hold" and "off": that labels the takes. Film the lens board first.
- **Hold it at 80 %, not 100 %.** Full strength trembles after 3 s. If it slips, stop and repeat that item.
- 3 s of depth average some 90 frames, which brings random noise from 2 mm to a few tenths. The sweep gives the shape; the depth is the check.
- Why not 60 photos of each: nobody holds a grin for four minutes. An 8 s sweep gives 40-60 sharp frames.
- Tired after group 1? Stop there. Those 18 carry speech and smiles.

| | Expression | How | Keys it measures |
|---|---|---|---|
| **1** | **Group 1, first** | | |
| 0 | Relaxed | also after 9, 18, 24 and 30 | `Basis` |
| 1 | Jaw half open | lips loose | `jawOpen`, `viseme_aa` |
| 2 | Jaw wide open | as far as is comfortable | `jawOpen` |
| 3 | Closed smile | lips together | `mouthSmile*`, `corrSmileShut*` |
| 4 | Grin | teeth together, eyes join in | `mouthSmile*`, `cheekSquint*`, `mouthUpperUp*` |
| 5 | Laugh | grin with the jaw open | `corrSmileJaw*` |
| 6 | Smirk left | | `mouthSmirkLeft`, `mouthDimpleLeft` |
| 7 | Smirk right | | `mouthSmirkRight`, `mouthDimpleRight` |
| 8 | "oo" | tight and forward | `mouthPucker`, `viseme_U` |
| 9 | "oh" | round and open | `mouthFunnel`, `lipRound`, `lipArch`, `viseme_O` |
| 10 | "sh" | teeth together, lips flared | `lipFlare`, `viseme_CH` |
| 11 | "ee" | teeth just apart | `lipSpread`, `mouthStretch*`, `viseme_I` |
| 12 | "f" | upper teeth on the lower lip | `lipTuck`, `viseme_FF` |
| 13 | "mm" | lips pressed | `lipClosed`, `mouthPress*`, `viseme_PP` |
| 14 | "w" | small and forward, as at the start of "we" | `lipRound` with `mouthPucker` |
| 15 | "r" | as at the start of "red" | `viseme_RR` |
| 16 | Brows up | eyes wide | `browInnerUp`, `browOuterUp*`, `eyeWide*` |
| 17 | Frown | brows down and together | `browDown*` |
| 18 | Eyes gently shut | | `eyeBlink*` |
| **2** | **Group 2** | | |
| 19 | Eyes squeezed | not quite shut | `eyeSquint*`, `cheekSquint*` |
| 20 | Worried | inner brows up | `corrWorry` |
| 21 | Snarl | nose wrinkled, upper teeth shown | `noseSneer*`, `lipCurlUpper`, `noseFlare*` |
| 22 | Lower teeth shown | lower lip pulled down | `mouthLowerDown*` |
| 23 | Sad mouth | corners down, chin up | `mouthFrown*`, `mouthShrugLower` |
| 24 | Pout | lower lip out | `lipCurlLower`, `mouthShrugLower` |
| 25 | Lips rolled in | | `lipRoll*`, `mouthRoll*` |
| 26 | Mouth to the left, then right | two items | `mouthLeft`, `mouthRight` |
| 27 | Jaw to the left, then right | two items, teeth just apart | `jawLeft`, `jawRight` |
| 28 | Jaw forward | | `jawForward` |
| 29 | Cheeks puffed, then sucked in | two items | `cheekPuff`, `cheekSuck*` |
| 30 | Tongue out | | `tongueOut` |

### C. Reading take (session 3)

**50 minutes, about 11 of speech.** Can be the same day as B. No cap: this is how he talks. No helper needed once the cameras stand.
Three small dots of face paint, and no more: on the bare skin under the lower lip, on the beard at the tip of the chin, on the nose. The beard hides how far his jaw goes, and that is
what our lip-sync gets most wrong ([why](../architecture/lipsync-spec.md#59-why-it-still-looks-a-little-stiff-owyn-9ah187)).

| Camera | Where | Setting |
|---|---|---|
| `front`: iPhone 17 Pro Max | eye level, 40 cm | Live Link Face, **ARKit** mode, 60 fps, calibrated, timecode from NTP |
| `side45`: second phone, rear camera | 45° to his right, mouth height, 50 cm, **mouth and jaw fill the picture** | 4K 60 fps, 2x if it has it, shutter 1/250, all locked |
| `side90`: third phone, rear camera | straight from his left, 70 cm, whole profile | the same; with only two phones, this one rather than `side45` |
| `laptop`: webcam | on the desk | optional: what a visitor's camera sees |

Use [Blackmagic Camera](https://www.blackmagicdesign.com/products/blackmagiccamera/techspecs) or [Final Cut Camera](https://support.apple.com/guide/final-cut-camera/set-timecode-and-genlock-devdbb68a124/ios) (both free) on the
other phones, timecode on *Time of Day*. Cameras that record at 60 fps without a common clock can be 8 ms apart, up to 1 mm on a fast lip, so sync is measured:

1. All cameras on. **Lens board** held where his face will be, seen by all of them, turned slowly for 20 s. Don't touch a camera after this.
2. **Three claps**, hands next to the mouth, seen by all. Again at the end of each block.
3. A relaxed face for 5 s before and after each block.
4. Text on a stand just under the front camera. Pause for a breath between lines, lips closed; look at the lens as each line ends.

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

Blocks 1 and 2 are 50 lines and 434 words. All 39 sounds of American English occur at least 9 times (counted with CMUdict; the rarest are "y", "zh" and "oy"). The first reading had
no "oy" or "zh" and as few as 2 of others.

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

**Kept back for testing, never fitted:** every fifth line of the reading (5, 10 ... 35) and the fable.

**Texts considered:**

| Text | Licence | Used |
|---|---|---|
| CMU ARCTIC prompts | from out-of-copyright books; free for any use | yes |
| Townsend's Aesop | public domain by age | yes |
| [Rainbow Passage](https://www.dialectsarchive.com/the-rainbow-passage) (Fairbanks) | called public domain by the archives that host it; the book is from 1960 and we found no proof | no need |
| [Comma Gets a Cure](https://www.dialectsarchive.com/comma-gets-a-cure) | free for any purpose if its copyright notice is printed with it | no need |
| Harvard sentences (IEEE, 1969) | [Edinburgh's archive](https://datashare.ed.ac.uk/handle/10283/561?show=full): "the copyright holders are not known" | no |

### D. Details (session 4)

**30 minutes,** best straight after A, same light. Rear camera, 2x, as close as it focuses sharply (about 25 cm), three of each. A ruler or a marker card beside the area, in the same plane, in the first of the three.

- **`eyes`, each eye:** straight on, 45° from each side, from above, from below; then looking left, right, up, down with the head still. Inner corner with the
  lids gently apart. Light from the side, never a flash or lamp into the eye. Covers owyn-9ah.151.
- **`lips`:** relaxed, front, both 45°, both profiles, once with the **moustache combed up and held with a little wax**, once as worn. Then lower lip turned out, upper lip lifted, mouth open.
- **`teeth`:** teeth together and lips pulled back (two clean spoons help), front and both sides; upper edge from below; mouth open wide, tongue resting. Then a normal grin: which teeth show.
- **`colour`:** colour chart beside each eye, beside the mouth and against the cheek, one photo each.
- **Optician (5 min by phone):** pupil distance, each eye separately, from the last prescription.
- **Optional, dentist:** many practices scan teeth in 3D and can hand over the file (STL). True size to a fraction of a millimetre, better than any photo. They keep it under their own rules, so Owyn decides.

### Time for Owyn

| | On set | Sitting still or performing |
|---|---|---|
| Buy, print, borrow, optician | 45 min | |
| Day 1: rest scan, then details | 65 + 30 min | 30 min |
| Day 2: expressions, then reading | 75 + 50 min | 45 min |
| Copying to the share, checks | 20 min | |
| **Total** | **about 4¾ hours, 3¾ of them on set** | **75 min** |

These are planning guesses; the first session will show. Later: three reviews of 10-15 minutes.

**On paper:** `owyn.ai-assets/review/head-v2-capture/` has the one-page `checklist.pdf`, the reading in large type (`script.pdf`) and the `targets.pdf` (print at 100 %, then measure the 100 mm line).

## 3. Rebuild

```mermaid
flowchart LR
  A[A rest photos, two passes] --> R[Reconstruct locally]
  S[Printed scale, PD, calipers] --> R
  R --> W[Fit our mesh to it]
  D[D eyes, lips, teeth] --> W
  P[A polarised photos] --> T[Skin colour and shine]
  W --> T
  B[B expression sweeps and depth] --> K[Shape keys and correctives]
  W --> K
  C[C three cameras, ARKit, sound] --> L[Lips in 3D, per sound]
  K --> L
  L --> F[Refit lip-sync]
  T --> V[Checks on kept-back data]
  K --> V
  F --> V
  V --> O[Owyn reviews head-owyn-v2]
```

### Which tools

Checked 2026-12-31. All run offline on our machines. The art PC has an RTX 2070 with 8 GB; the Mac is an Intel laptop with a 4 GB Radeon.

| Tool | Licence | For us |
|---|---|---|
| **[COLMAP](https://colmap.github.io)** | BSD-3-Clause | **First choice**: camera positions and lens; its dense step [needs an NVIDIA card](https://colmap.github.io/faq.html), so art PC |
| **[OpenMVS](https://github.com/cdcseacave/openMVS)** | AGPL-3.0 (a tool we run; what it makes is ours) | **First choice** for surface and texture from COLMAP's cameras |
| [Meshroom](https://github.com/alicevision/Meshroom) / AliceVision | MPL-2.0 | Second opinion on the same photos, and the fallback if the first two are hard to install on Windows |
| [Apple Object Capture](https://developer.apple.com/documentation/realitykit/photogrammetrysession) | part of macOS | Quick check on the day; needs 4 GB and ray tracing, so it may refuse this Mac. Few controls |
| [RealityScan](https://www.realityscan.com/license) (Epic) | free under $1 million a year, closed | Not planned: Epic account and Epic's terms. Only if the open tools fail and Owyn agrees |
| [Metashape Standard](https://www.agisoft.com/buy/online-store/) | $179, closed, offline | The paid fallback |
| Gaussian splats: [Inria's 3DGS](https://github.com/graphdeco-inria/gaussian-splatting), [2DGS](https://github.com/hbb1/2d-gaussian-splatting) | Inria's research licence, non-commercial | No |
| [gsplat](https://github.com/nerfstudio-project/gsplat) | Apache-2.0 | No: made for looks. Turning splats into a surface smooths exactly the creases and lips we need |
| [OpenCV](https://opencv.org) ArUco and ChArUco | Apache-2.0 | Targets, lens calibration, scale, camera positions in C |
| [trimesh](https://github.com/mikedh/trimesh) `nricp_amberg` | MIT | Starting point for the fit, next to our own `tools/blender/head_b1_wrap.py` |
| Faceform Wrap | commercial (price not checked) | Only if our own fit misses its target |
| [GNM](research-google-gnm.md) (Google) | Apache-2.0 | Guide for the shape at rest: 0.6 mm median on the clay from 19 photos. Not for lips or expressions |
| FLAME and heads built on it | non-commercial | No |

### Stages

1. **Dry run: done 2026-12-31, [results](head-v2-dryrun.md).** A clay person of known shape, photographed by virtual cameras as in A and B: surface within 0.05 mm (median), our mesh within 0.06-0.12,
   held expressions within 0.26-0.35. Still to do: a 5-minute trial with the real light and a helper (owyn-9ah.176).
2. **Take in.** Sharpness, exposure, missing items, list of files; lens calibration; clap sync, checked with `tools/mirror/sync.py` (his phone ran 89 ms late last time).
   Same day, so a bad pass can be repeated.
3. **Reconstruct A.** Both cap passes and the sweep separately, then together. Scale from the strip with two cards; checked against the other markers, PD and calipers. Lens fixed from the board film if the solved one differs.
   `tools/capture/artpc.py` does all of it, about 24 minutes per pass. Skin under beard and moustache isn't visible:
   the surface there is marked as unknown, not as skin. [GNM](research-google-gnm.md#how-it-joins-head-v2), fitted to the same photos, checks the result and suggests a shape where the
   scan has holes. Where the scan is good it is ten times closer than GNM and wins.
4. **Fit our mesh.** The head keeps its vertices, triangle order and UVs from b19; only positions move. So shape-key names, hair and beard roots, lip border, clothes and body joint keep working.
   Landmarks and dots first, then closest points with less and less stiffness. Eyeballs placed from the rim of the iris in several views and the PD (the face detector's iris points were 0.6-2.6 mm off: owyn-9ah.177); sockets and lids from D. The ring at the
   neck stays b19's, so the body still fits.
5. **Skin.** Polarised photos projected through the solved cameras; chart sets the colour; parallel minus cross gives the shine map. This is owyn-9ah.75. b19's lines stay where the new photos are softer.
6. **Expressions to keys.** Each sweep gets the same fit, held still by the cap markers, and some 3,000 spots of skin are followed from the rest photos into it: without them the
   skin slides under the mesh and less than half of a grin is caught. Its difference from rest is his movement. A held face mixes several keys, so
   keys and their amounts are solved together, starting from b19's keys and moving away only where the scan says so
   ([example-based facial rigging](https://doi.org/10.1145/1778765.1778769), Li, Weise and Pauly 2010). What the listed keys can't add up to becomes a corrective (as `corrSmileJaw*`). Keys nobody
   recorded are carried over from b19 by turning each movement with the surface under it, as b1 did. `depth_fit.py score` against round `depth` is the independent check.
7. **Reading to lips.** Lip border, corners and chin found in each view, turned into 3D points with the measured cameras. Per sound: how far forward, how wide, how open, teeth or not, for the first
   time with depth. That resets the `viseme_*` keys and `VIS` table, then `tools/lipsync/fit.ts` refits the `owyn` profile
   ([lipsync-spec 5](../architecture/lipsync-spec.md#5-owyns-reference-recording-ground-truth)), with ARKit's values as a second witness.
8. **Check and publish.** Below. Candidate `head-owyn-v2` beside the live head, then the usual [publish checklist](realism-loop.md#publish-checklist).

### When it is good enough

| Check | Today | *Target* for v2 |
|---|---|---|
| Two passes of the same face, bare skin | scans differ by up to 5 mm | 0.5 mm median, 1 mm for 95 % |
| Scale, from three sources | 4 % | 1 % |
| Our mesh to the scan, bare skin | 0.4-1.3 mm, by area | 0.3 mm median |
| His outline in photos not used for the fit | up to 1.8 mm at the nose | 0.7 mm |
| Share of his movement the keys can make, mean (`depth_fit.py score`) | 67 % (b16) | 85 %, none under 60 % |
| Kept-back lines: lip gap, r / error (`npm run overlay`) | 0.60 / 2.4 mm, on lines the fit had seen (b15) | 0.70 / 1.8 mm |
| Lips forward on w, r, sh | about half of his (w), almost none (r) | within 1 mm |
| p/b/m shut, f/v tucked, ch/sh flared (`eval.ts`) | 100 / 95.5 / 90.5 % | no worse |
| Realism suite, States view | b19's results | no blocking failure, no state worse by over 0.5 mm |
| Blind comparison with b19 (`npm run rating:sheet`) | | Owyn prefers v2 |

**Stop rule:** two candidates at most. If the second misses a target, we report which data is missing instead of building a third.

### What stays from b19

| Kept | Has to move along | New |
|---|---|---|
| Mesh layout, UVs, key names, client code | Hair, beard and lash roots (bound to triangles), eye rig pivots, mouth bag | Shape at rest, eye positions |
| Hair and beard groom, `_beard*` maps | Teeth and tongue, resized to his | Skin colour and shine |
| Body, clothes, cloth, neck ring | Face pulls (his chosen smile), offered as an option on the measured one | Keys, correctives, lip-sync profile |

His smile is a real conflict: he chose one smaller than his own (owyn-5v7.58). v2 stores the measured smile and keeps his choice as a setting on top.

### Effort

An agent does the pipeline; times are its own working time plus the computer's, without waiting for sessions and reviews. Fits, renders and checks are known from b16-b19 (minutes each), reconstruction from the
[dry run](head-v2-dryrun.md#how-long): 24 minutes per pass of 72 photos, about 14 per held expression.

| Stage | Bead | Agent and computer | Needs |
|---|---|---|---|
| 1 Dry run | owyn-9ah.164 | done; a 5-minute trial is left (owyn-9ah.176) | **Owyn**, a helper, the lights |
| 2 Take in | owyn-9ah.165 | 0.5-1 h per session | each session |
| 3 Reconstruct | owyn-9ah.166 | 1-3 h, mostly computer | session 1 |
| 4 Fit the mesh | owyn-9ah.167 | 1-2 h | 3, session 4; **Owyn looks at the clay** |
| 5 Skin | owyn-9ah.75 | 1-2 h | 4 |
| 6 Keys | owyn-9ah.168 | 2-4 h, after about 9 h of computing overnight (38 items) | 4, session 2; **Owyn looks at the expressions** |
| 7 Lip-sync | owyn-9ah.169 | 2-3 h | 6, session 3 |
| 8 Check, publish | owyn-9ah.170 | 1-2 h | 5, 6, 7; **Owyn decides** |
| **Total** | | **about 9-17 h**, and one night of computing | |

So the calendar is set by the sessions and three reviews, not by the building.

### Risks

| Risk | What we do |
|---|---|
| He moves during 72 photos | head rest, two passes, the 40 s sweep; a studio if they still disagree |
| Skin too smooth to match, more so when polarised | in the dry run a third of the speckle still gave 0.05 mm, with 19 % of the bare skin missing; dots, daylight-bright panels, no polariser on the shape passes |
| Beard and moustache hide jaw and lips | combed-up photos; there the surface is estimated from the skin around it, and labelled so |
| Eyes are wet and clear: no scan gets them right | modelled as spheres from the iris rim, not taken from the scan |
| Expression performed differently in each round | each round is compared with its own relaxed face; the sweep decides |
| Cameras drift apart in time | claps at both ends of each block |
| Measured face is right, and he likes it less | b19 stays live and one line away; differences are shown one by one |
| The graphics card is busy | the tools run there (dry run); sweeps overnight. Meshroom, then Metashape, if real photos fail |

## 4. Questions for Owyn

1. **Helper:** who can walk round you with the phone for about an hour on day 1 and half an hour on day 2? Without one, a studio is the way.
2. **Phones:** can you borrow one or two that film 4K at 60 fps for an afternoon?
3. **Studio:** home first and a studio only if the two passes disagree (recommended), a studio straight away, or never?
4. **Budget:** must-haves about $135-235, everything about $275-515. All of it, or without polarising film and colour chart (skin then stays roughly as it is)?
5. **Moustache:** combed up with wax for a few photos (recommended), or also trimmed off the lip once? A trim would show the true border.
6. **Teeth:** may we ask your dentist for a 3D scan, if there is one?
7. **Smile:** should v2 smile as wide as you do, or as small as you chose for b10?
8. **When:** which two days, with hair and beard as you want them on the site?

## Related pages

- [head-v2-dryrun.md](head-v2-dryrun.md): the pipeline tried on a made-up face: errors, times, what failed, how to run it.
- [face-capture-plan.md](face-capture-plan.md): what the 2026-12-29 take gave, and the smaller recordings; its items 1, 2 and 5 to 7 are part of sessions 2 and 3 here.
- [realism-loop.md](realism-loop.md#capture-instructions): the earlier photo instructions. Sets A and C are replaced by session 1; close-ups of beard and hair (B, owyn-9ah.43) are still wanted.
- [pipeline.md](pipeline.md): how the current heads were built.
