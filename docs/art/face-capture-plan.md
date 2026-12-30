# Face capture: what we have and what to record next

Last reviewed: 2026-12-29

Which recordings of Owyn's face would make mirror mode, lip-sync and expressions more lifelike, in order of value
(owyn-5v7.54). How a take is used: [mirror-capture.md](mirror-capture.md) for mirror mode, [lipsync-spec.md](../architecture/lipsync-spec.md#5-owyns-reference-recording-ground-truth)
for speech. Recordings are likeness: share only (`owyn.ai-assets/Capture/`), never git or an online service.

## Next, for Owyn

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
- **Scale is uncertain:** as decoded, his inner eye corners are 25.5 mm apart, so everything is scaled to the 34 mm used elsewhere. A bank card
  held beside the face in one take would settle it.
- **It sees what a front view can't** (mm forward): cheek puff 8 at the cheeks and 10 at the lips, jaw forward 14 to 20 at the chin, pucker 5 at the
  upper lip.
- **Epic's own route** turns this take into animation curves, but needs Unreal Engine and its MetaHuman Animator Depth Processing plugin.
  Not installed: large, and the ARKit take gives curves directly.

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
| 7 | MetaHuman Animator take: a neutral face with a bank card beside it, then cheek puff, jaw forward, pucker, w, r, sh | true scale for the depth | 3 min |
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
