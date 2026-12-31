# Face capture: what we have and what to record next

Last reviewed: 2026-12-31

Which recordings of Owyn's face would make mirror mode, lip-sync and expressions more lifelike, in order of value
(owyn-5v7.54). How a take is used: [mirror-capture.md](mirror-capture.md) for mirror mode, [lipsync-spec.md](../architecture/lipsync-spec.md#5-owyns-reference-recording-ground-truth)
for speech. Recordings are likeness: share only (`owyn.ai-assets/Capture/`), never git or an online service.

## Next, for Owyn

**For a new head, follow [head-v2-capture.md](head-v2-capture.md) instead** (owyn-9ah.156): its sessions 2 and 3 include items 1 and 2 below. This list is for
mirror mode and lip-sync alone, if the head stays as it is.

1. The [expression script](mirror-capture.md#capture-owyn-owyn-5v752) again, in Live Link Face's **ARKit** mode, each item held for a full 2 s (4 min).
2. The [reading](#the-reading), once at a normal pace and once fast, same mode (8 min).
3. Two minutes of talking freely, with real smiles and a laugh, then two minutes of listening to someone without speaking (5 min).

**Settings:** Live Link Face, mode *Live Link (ARKit)*, not *MetaHuman Animator*. Settings > Calibration > Enable, then the
Calibrate (+) button with a relaxed face. Everything else as in the first take: eye level, 40 cm, that same light. Clap once in view
at the start: it shows how far the sound is behind the picture.

## What the first capture is good for

Recorded 2026-12-29: the expression script on the phone (102 s, 60 fps, MetaHuman Animator mode, with depth) and again on the laptop
(81 s, 30 fps). They are two performances, not one filmed twice, so they can only be compared item by item.

| | phone | laptop |
|---|---|---|
| face found | every frame | every frame |
| face width, share of the picture | 47 % | 22 % |
| light | even, nothing burnt or black, one side 15 % darker | darker, one side 22 % darker |
| mouth sharpness (Laplacian variance) | 219 | 26: soft |
| head turn | within 3° | small |
| sound | clean, no clipping | clean, no clipping |
| sound behind the picture (`tools/mirror/sync.py`) | **89 ms** | 5 ms |
| script | all items, in order; held about 1 s, not 2 | the same |

**Verdict: usable, not ideal.** Framing, light, focus and sound are good; keep that setup.

- **Good for:** a first mirror-mode score, a check of the lip-sync on two new sentences, and how far cheeks, jaw and lips come forward.
- **Not good for:** ARKit reference values (this mode writes none), fitting the lip-sync (two sentences), or smiling speech (the lines were
  said without the open smile).
- **Labels** come from the script's order, checked against the landmarks and depth. Least certain: lower lip bitten, lower lip curled out,
  and on the laptop sneer left and jaw forward.

### The depth file

MetaHuman Animator mode saves `depth_data.bin`, which Epic doesn't document. `tools/mirror/depth.py` reads it: 640x360 at 30 fps, 99 % of
the picture filled, almost no holes in the face.

- **Noise:** about 2 mm per point per frame. Fine for held expressions and averages, not for one moment of speech.
- **Scale: 0.133 mm per unit, ±4 %** (0.1 as first read). Three measurements that don't depend on each other: his irises against the 11.7 mm
  every adult's are close to (x 1.28), the first Scaniverse scan, which is in true metres (x 1.37), and the 34 mm between the inner eye corners
  that the other tools assume (x 1.33). The spike below doesn't need it: it fits our head to his face with the head's own scale.
- **It sees what a front view can't** (mm forward): cheek puff 10-13 at the cheeks and 8-9 at the lips, jaw forward 11-12 at the chin, in the
  head's own mm with the head's movement taken out.
- **What to do with it:** [below](#using-the-depth-take).

## Using the depth take

Owyn asked whether the MetaHuman Animator take can teach the head more than ARKit's 52 values, above all in cheeks and lips. Yes, by the local
route. Epic's route is allowed by its licence, but it uploads a mesh of his face.

| | (i) Local: `tools/mirror/depth_fit.py` | (ii) MetaHuman Animator in Unreal |
|---|---|---|
| gives | his movement in mm on our head's own vertices, and which of it our keys can make | curves for the controls of a MetaHuman's face rig |
| onto our head | directly | a second mapping, from those controls to our keys, fitted by hand or on paired poses |
| new shapes for our head | yes | no, only weights for shapes that belong to a MetaHuman |
| his face | stays on the Mac and the share | [the face mesh goes to Epic's cloud](https://dev.epicgames.com/documentation/metahuman/metahuman-data-use) for the depth route |
| needs | built | Unreal, the Depth Processing plugin, an Epic account, Owyn accepting Epic's licence; the art PC's RTX 2070 is Epic's [minimum card](https://dev.epicgames.com/documentation/en-us/metahuman/hardware-requirements-for-animator?application_version=5.6) |
| weak at | the inside of the lips, single moments of speech (2 mm of noise per frame) | not tried |

**Recommendation: (i).** (ii) only if Owyn wants smooth curves for a long performance and accepts the upload. Its route from plain video needs no
face mesh and stays on the computer, but it doesn't use the depth.

### The licence for route (ii)

Read 2026-12-30; not legal advice. The [Unreal Engine EULA](https://www.unrealengine.com/eula/unrealengine) of 2026-12-10 covers MetaHuman; there is no separate one.

- **Outside Unreal, on a public site: allowed.** Epic's [MetaHuman licence page](https://www.metahuman.com/license): the EULA "provides for MetaHuman characters and
  animation to be used across all engines and creative software, subject to applicable terms". The likeness skill's "Unreal-only" was true before Unreal 5.6.
- **His likeness stays his.** EULA section 2: "Only the Licensed Technology in your Product is licensed under this Agreement; the rest of your Product remains yours to
  license as you choose". Section 9: Epic "does not claim ownership of your Modified Code or Products". Curves fitted onto our own head contain nothing of
  Epic's. A MetaHuman's mesh, rig or textures would, so **none of those may go into our GLB**.
- **Cost: none** for a free site: non-commercial use is free, and so is commercial use under $10 million of yearly revenue.
- **AI:** the licence page still says MetaHuman animation may not be used to train AI. Epic's [change log](https://www.unrealengine.com/eula-change-log/unreal) says that ban left the EULA on
  2026-10-30. **Each Unreal version keeps the EULA it came with** (section 8a), so 5.6 and others from before that date still have it: check the installed version's own
  text, and until then train nothing on its output.
- **Privacy is the real obstacle.** Depth needs a "MetaHuman Identity" of the performer. Epic's data page: recordings stay on the computer, but the "Face Mesh" "will be uploaded
  to the MetaHuman cloud service"; Epic says it isn't kept. Our rule is that nothing made from his face goes to an online service without his yes.

### The spike: lip bite, smirk, cheek puff

How `tools/mirror/depth_fit.py` works (no Epic code; `--self-test` checks it on made-up shapes):

1. Places the head in every depth frame by what doesn't move (forehead, nose bridge, temples). Left over: 1.2 depth units and 1.3 px.
2. Bends our head at rest onto his neutral face: 1.0 mm rms.
3. Measures how far each point of it moves in each held item, and finds the key weights that come closest.

How much of his movement the keys can make, in % (100 = all of it). The new keys were built from the held items, so only the quick repeats, which the build
never saw, are a fair test:

| | b15 | b16 | | b15 | b16 |
|---|---|---|---|---|---|
| **smirk left, quick** | 65 | 75 | cheek puff | 37 | 86 |
| **smirk right, quick** | 66 | 77 | lower lip bitten | 47 | 63 |
| **smile, quick** | 70 | 83 | nostrils flared | 58 | 70 |
| **wide smile, quick** | 71 | 84 | sneer left / right | 37 / 41 | 51 / 53 |
| smirk left / right | 67 / 64 | 76 / 77 | jaw forward | 35 | 45 |
| smile / wide smile | 60 / 72 | 74 / 85 | lips rolled in | 35 | 38 |
| mean of all 25 | 57 | 67 | squint | 13 | 17 |

- **It works for cheeks, jaw and corners.** Those keys now have his shape and size ([head-owyn-b16](pipeline.md#head-owyn-b16-expression-keys-from-his-own-depth-2026-12-30)).
- **It can't see lips that are rolled in or bitten**: they are hidden. `lipBite` and `lipRoll*` take their depth from him and the rest from anatomy.
- **Squint** is small and sits by the lids, where the depth is noisiest. Not worth chasing.
- **Frame by frame, the fit isn't ready to drive a face.** It doesn't know that lips touch: in the bite and the smirks the closest mix of keys parts them and shows
  teeth, though his were shut (owyn-9ah.140). Over whole clips, starts and ends included, b16 makes 54 % of the bite, 73 / 75 % of the smirks and 84 % of the puff (b15: 41, 64 / 62, 39).
- **The weights don't name the expression.** With this many keys, several mixes give the same shape (a wide smile uses the lip curls). Fine for building
  keys; to drive a face, fit fewer keys at once.
- **Not measured:** speech. At 2 mm of noise per frame it needs averaging over repeats.

### Can this capture improve the model?

Owyn asked, for eyes and mouth above all (owyn-9ah.143). **Yes: for relief, movement and timing; no for the outline of eyes and lips, and never for texture.**
The phone take and the MetaHuman take are one recording; it holds no ARKit values.

| From the capture | Verdict | Used |
|---|---|---|
| Resting shape of the skin, averaged over his neutral frames | **Works** where there is no hair, to about 1 mm, once both scans agree with it | b17: the roll under the lower lids |
| Shape of each held expression | **Works** for cheeks, jaw, corners, brows | b16's keys; b17: the skin that bunches between his brows |
| Blinks (the 60 fps video) | **Works** | setting `blink=his`; b18's lids |
| Lips and philtrum at rest | **Doubtful:** the moustache's surface is all it sees, and the two scans differ from each other by 5 mm | asks Owyn: owyn-9ah.146 |
| Landmarks lifted onto the depth (lid edge, lip border) | **No:** 2-8 mm off | |
| The seam of the lips, lids over the eye, single frames | **No:** lips part in the fit (owyn-9ah.140), 2 mm of noise | |
| Colour, pores, wetness | **No:** it has no usable texture; photos stay the source | |

**Scale first.** The absolute scale is only known to 4-5 % (0.133 mm per unit by irises, eye corners and scan; 0.140 against the first scan alone). It doesn't matter here:
each surface is laid on our head by forehead, nose bridge and cheeks with its own scale, and what is left over is the shape. Absolute sizes (eye spacing) can't be settled
this way.

**At rest, how far he stands in front of the head**, mm (`tools/mirror/depth_rest.py`; minus = the head is too far forward):

| | depth | scan 1 | scan 2 | b17: depth / scan 1 / scan 2 |
|---|---|---|---|---|
| forehead, brow, cheek | 0.3 at most | 0.3 | 0.5 | the same |
| **under the lower lid** | -5.2 | -4.0 | -3.2 | **-2.7 / -1.2 / -0.7** |
| under the eye | -1.8 | -0.5 | -0.6 | -1.7 / -0.4 / -0.5 |
| upper lid | -2.5 | -1.9 | +0.4 | not changed: they disagree |
| nose tip | +4.0 | +1.0 | -1.0 | not changed: they disagree |
| red of the upper / lower lip | -2.5 / -2.2 | -3.7 / -2.0 | -8.2 / -6.3 | not changed: see below |

**Eyes and mouth from the front, at rest**, mm, on the reading video (`tools/overlay/shape.py`; the expressions video agrees):

| | his | b16 | | his | b16 |
|---|---|---|---|---|---|
| eye width | 23.1 | 23.1 | mouth width | 39.7 | 42.0 |
| eye opening | 5.7 | 5.2 | red of the upper lip | 3.2 | 4.8 |
| lower lid's middle below the corners | 3.1 | 2.3 | red of the lower lip | 7.6 | 8.7 |
| brow above the eye | 17.0 | 15.4 | nose to upper lip | 12.9 | 12.3 |
| inner end of the brow | 12.6 | 11.2 | nose width | 35.6 | 37.3 |
| between the inner eye corners | 28.2 (30.9 by depth) | 33.1 | | | |

b17's lower lids bring the eye opening to 5.7, his own, and the lower lid to 2.7.

So his eyes are a little more open and rounder below, his brows 1.5 mm higher, his mouth slightly narrower with thinner lips. All of that is under 2.5 mm, a change to his
face at rest that he has already approved, and the lips would touch every lip-sync shape. It is a question for him, not a fix (owyn-9ah.146).

**Movement:**

- **Shut smile:** the whole mouth rises (upper lip 2.8, lower 2.5, corners 5.1); ours only pulled the corners. Fixed in b17.
- **Grin:** the upper lip rises 3.8 mm; ours rose 0.9 and turned inside out. Fixed in b17.
- **Frown:** his brows come 3.5-4.7 mm down, ours already 5-6. What was missing is the relief: the skin between them bunches 1.5-1.9 mm forward. Fixed in b17.
- **Lids:** in a wide smile his lower lids close 1.2 mm, ours 4.3; a hard squint closes his eyes 5.8 mm, ours 2.7; surprise opens them up to 4.1, ours 1.9. Changed in b18.
- **Blinks:** his lids close in about 33 ms, stay shut 75 and open in 180: some 290 ms. Ours take 160 ms with no hold; `?blink=his` uses his times
  (`src/life.ts`), the default stays until Owyn picks (owyn-9ah.145).

### His eyes, measured

owyn-9ah.147. `npm run overlay:states -- --heads b17 --measure`, then `tools/likeness/eyes.py`: the same detector reads him and our clay at his pose and lens, in 33 quiet
video moments and 3 frontal photos. Lengths in mm with 60 between the head's eyeballs; +- is half the spread between the six sources.

| | his | b17 minus his | |
|---|---|---|---|
| between the pupils | 54.1 (scans 56-57) | **+4.4 +- 2.1** | 1.5-3 by the scans; he looks at a near camera, which takes up to 2 off |
| between the inner corners | 29.0 (scans 31) | **+4.0 +- 1.1** | option *eyes* |
| between the outer corners | 75.8 (scans 78-81) | **+4.9 +- 1.1** | option *eyes* |
| tilt, outer corner higher | 3.9 deg | +1.4 +- 1.0 | option *eyes* |
| brow over the lid | 14.1 | -1.7 +- 2.5 | option *brows* (videos and capture alone: -1.3 to -2.5) |
| iris hidden by the upper lid | 3.0 | -0.7 +- 0.3 | left: half a millimetre of lid is also how awake he looks |
| eye width / opening | 23.5 / 5.6 | +0.4 +- 0.6 / +0.5 +- 0.2 | fits |
| upper lid's arc, lower lid's arc | 2.9 / 3.0 | +0.4 +- 0.6 / 0.0 +- 0.3 | fits |
| iris across | 10.2 | +0.2 +- 0.1 | fits (44 % of the eye's width in both) |
| white under the iris, pupil height | none / 0.8 | -0.4 +- 0.4 / -0.4 +- 0.4 | fits |
| corner angles, inner / outer | 52 / 49 deg | 0 +- 4 / +8 +- 5 | too uncertain |

- **Depth** (`tools/mirror/depth_rest.py`): his upper lid lies 0.4-3.1 mm further back than ours, the front of the eye between 1.2 behind and 0.9 in front. The three
  sources disagree by more than the gap, so nothing changes; a sharp close scan of one eye would settle it.
- **Colour,** against the cheek in six frontal pictures: his iris 0.14 (red, green and blue alike), ours 0.06 / 0.05 / 0.01; his white 0.28, ours 0.09. The option *iris*
  gets to 0.08 / 0.07 / 0.02 and 0.13. Blur and reflections in his pictures brighten both by an unknown amount, so it is an option, not a fix. Limbal ring, lid crease and the pink inner corner (missing on ours) can't be measured at this sharpness.

### His nose, measured

owyn-9ah.153. `tools/likeness/nose.py`: turned 32-51 degrees, the bridge hides part of the far cheek, so that outline is its true profile. The pose is refined on
everything but the nose (far forehead, brow, cheek), then the photo's edge is compared with the head's. Two of six photos show enough of the far side to pin the pose (32 degrees
one way, 45 the other); in the other four the lower nose drifts by up to 5 mm either way, so there only the bridge counts.

His outline outside ours, mm, mean of the two well-placed photos (median of all six):

| below the eyes | b18-all | b19 |
|---|---|---|
| 6 mm | 1.7 (1.6) | 0.9 (0.9) |
| 9 mm | 1.7 (1.6) | 0.7 (0.7) |
| 12 mm | 1.8 (1.8) | 0.5 (0.4) |
| 24 mm | 1.1 (2.6) | 0.4 (1.7) |
| 36 mm, tip | 0.1 (1.8) | 0.0 (1.8) |

How far he stands in front of ours in the middle, mm (`depth_rest.py`), b18-all to b19:

| | depth take | scan 1 | scan 2 |
|---|---|---|---|
| root (0-8 below the eyes) | 2.9 to 1.9 | 1.0 to 0.7 | 0.2 to -0.2 |
| bridge (11-18) | 3.8 to 1.4 | 1.0 to -0.1 | 0.4 to -1.1 |
| lower bridge (21-27) | 3.3 to 1.9 | 0.0 to -0.5 | -0.9 to -1.4 |
| tip | 4.2 to 3.5 | 0.3 to 1.0 | -1.6 to -1.4 |

- **Bridge: fixed in b19.** Photos, depth take and scan 1 agree that it stands further out; scan 2 disagrees: it now has the bridge 1.1 further back.
- **Root depth, tip projection:** the sources disagree by more than the gap. Left.
- **Tip height:** his is 0.7-0.9 mm lower and both scans have a fuller underside, partly moustache. A change of looks: option `head-owyn-b19-tip`.
- **Width over the wings:** his 36.0, ours 36.2-36.5: fits. Width of the bridge: left as narrow as he asked for (b13, b14).
- **Nostrils and the skin between them** (`nostrils.py`): the scans smooth them over and in the photos nostril, shadow and moustache are equally dark. Not measurable; left.

## What to record

All on the phone in ARKit mode unless it says otherwise. Times include setting up and a retry.

| | capture | why | time |
|---|---|---|---|
| 1 | Expression script, ARKit, 2 s holds | the reference for tuning mirror mode; shows whether the tracker or our mapping is wrong | 4 min |
| 2 | [Reading](#the-reading), normal and fast | the lip-sync fit rests on one reading of ten lines; this checks it on new sentences, adds "oy" and "zh", and shows what shrinks at speed | 8 min |
| 3 | Talking freely, with smiles and a laugh | his real pace, brows and nods (the reading had eyes on the script); talking while smiling, which nothing covers; an open laugh | 3 min |
| 4 | Listening, two minutes, not speaking | idle movement: blinks, glances, small nods, how often and how far. Ours is by rule | 2 min |
| 5 | Held sounds, 2 s each: ah, ee, oo, oh, a (cat), er, m, f, th, sh, l, w, r | clean mouth shapes, without the neighbouring sounds | 3 min |
| 6 | The held sounds and a smile again, turned 45° and 90° | how far lips, corners and jaw come forward, which the front view can't show | 5 min |
| 7 | MetaHuman Animator take: neutral, then each item held 2 s with a neutral second between: cheek puff (both, left, right), cheeks sucked in, lip bite, lips rolled in, each lip curled, smirks, nostril flare, open smile, pucker with the jaw open, w, r, sh | more [real movement](#using-the-depth-take) for the head's keys. No bank card needed any more | 4 min |
| 8 | Laptop: ten expressions near and far, by day and by evening light | what a visitor's camera sees; how mirror mode fails in poor light | 5 min |

1 to 3 come first: they feed work that is already open (owyn-5v7.57, owyn-vwb.38). 5 to 8 are worth it once those are used.

### The reading

38 sentences, about 325 words, so a little over two minutes at a reading pace. Each English sound comes several times, chosen for how many
pairs of visible mouth shapes they cover. From the [CMU ARCTIC](http://festvox.org/cmu_arctic/) prompts (out-of-copyright books, free for any
use). Pause for a breath between lines, lips closed; look at the lens, not the page, as each line ends.

1. To my surprise he began to show actual enthusiasm in my favor.
1. They were following the shore of a lake.
1. He would destroy all things that are fixed.
1. So cheer up, and give us your paw.
1. He was sure, now, of but few things.
1. Such men believe, when they come together.
1. How does your wager look now.
1. He was just bursting with joy, joy over what.
1. He says he bought him of Jacques Le Beau.
1. Swiftly his eyes measured the situation.
1. The very thought of the effort to swim over was nauseating.
1. We'll have to watch our chances.
1. I may manage to freight a cargo back as well.
1. Thought I, and a worthy fool he proved.
1. A flying arrow passed between us.
1. Nowhere did the raw earth appear.
1. The Gabriel voice of the Samurai rang out.
1. He changed his seat for a steamer reclining chair.
1. If I meet her again I shall apologize, said Eileen.
1. I saw it when she rolled.
1. Stand off butcher and baker and all the rest.
1. I was about to do this when cooler judgment prevailed.
1. I'd say there was going to be a glorious scrap.
1. Both Johnny and his mother shuffled their feet as they walked.
1. For a full half minute Jeanne looked at him without speaking.
1. His mouth opened; words shaped vainly on his lips.
1. He loved to play Chinese lottery.
1. You were making them talk shop, Ruth charged him.
1. Shooting pains passed like flashes of electricity through his body.
1. He saw only the effect in a general, sketchy way.
1. And now put yourself in my place for a moment.
1. He moved his position, and the illusion was gone.
1. I, I beg pardon, he drawled.
1. I never allow what can't be changed to annoy me.
1. By virtue of that power we shall remain in power.
1. I sailed third mate in the little Vampire before you were born.
1. He knew what taboos he was violating.
1. It is merely the simple superlative.
