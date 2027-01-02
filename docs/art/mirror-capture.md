# Mirror mode: capture and automated comparison

Last reviewed: 2027-01-02

How well [mirror mode](../architecture/client.md#mirror-mode) copies a face: the recording, the comparison tool, the results so far and
the fixes. Tasks: owyn-5v7.51 (the tool, then fixes) and owyn-5v7.52 (Owyn's recording). Other recordings worth making:
[face-capture-plan.md](face-capture-plan.md). The script below is also session 2 of the [capture for the GNM head](head-v2-capture.md#2-arkit-expression-script).

## What works and what doesn't

Owyn's review (owyn-gmc, 2026-12-29): head movement, blinks, winks and raising both brows are good. Weak or missing:
one-sided smirk, one eyebrow raised, nostril flare, lip bite, lip curl, cheek puff, fish face (cheeks sucked in) and
other mouth shapes.

## Three places it can go wrong

The test has to tell these apart, because each needs a different fix:

1. **The tracker.** Mirror mode reads the visitor with MediaPipe's Face Landmarker. Its blendshapes are weak on
   one-sided mouth shapes and single brows, and it has none for nostril flare, lip bite or sucked-in cheeks.
2. **Our mapping.** `LIMITS` in `src/camera/mirror.ts` subtracts what a resting face reads, applies a gain and caps
   each key, on purpose, to keep it his face. Several caps are low (for example `mouthRollLower` and `mouthRollUpper`
   at 0.35), which may clip the very expressions that are missing. While he talks, speech also owns the mouth.
3. **His head.** A shape needs a shape key to drive. There is none for nostril flare, lip bite or cheek suck, and the
   one-sided and lip-curl keys may exist but read weakly.

## Capture (Owyn, owyn-5v7.52)

- **App:** [Live Link Face](https://apps.apple.com/app/live-link-face/id1495370836) (Epic Games, free) on the iPhone's
  TrueDepth front camera. It records the video plus Apple's 52 ARKit face values per frame (CSV, timecoded) at 60 fps.
  ARKit reads one-sided shapes far better than MediaPipe, so it is the reference for what his face did. Same key names
  as our shape keys. **Mode: Live Link (ARKit).** MetaHuman Animator mode writes no such values. Calibrate the resting face first
  (Settings > Calibration > Enable, then +).
- **Setup:** phone on a stand at eye level, about 40 cm away, steady even light, plain background. A short second take
  from a laptop webcam at a normal sitting distance (what most visitors look like).
- **Script** (about 4 minutes): neutral for 3 s at the start and between items; hold each for a full 2 s, then do it
  once quickly:
  - smirk left, smirk right; smile, wide smile;
  - left brow up, right brow up, both up, frown;
  - wink each eye; squint;
  - nostril flare; sneer left, sneer right;
  - lip bite (lower lip under the teeth); upper lip curl up; lower lip curl out; lips rolled in;
  - cheek puff; fish face; pucker; kiss; mouth to the left, to the right; jaw left, right, forward;
  - say: "Peter Piper picked a peck of pickled peppers" and "the weather in Renton is fine", with an open smile.
- **Where it goes:** `owyn.ai-assets/Capture/mirror/<date>/` on the share: the `.mov`, the CSV and a note of the
  setup. His video is likeness: it never goes into git or to an online service; processing is on the Mac only.

## Comparison (owyn-5v7.51)

```bash
npm run build && PORT=3310 npm run server     # any free port
npx tsx tools/mirror/run.ts <take.json> --base http://127.0.0.1:3310 [--before <results.json>]
```

1. **Label.** `<name>.take.json` beside the take says when each item is held and when his face is neutral (`tools/mirror/script.ts`, `Take`).
   With an ARKit take it also names the `csv`, and `csvOffset` if its clock starts elsewhere.
2. **Play it in as the camera.** `scripts/check-mirror-take.ts` feeds the take to the page with mirror mode on and records his answer:
   in clay for measuring (at half speed, so a busy Mac reads about 10 times per second of the take, as a visitor's laptop does) and
   textured for the clip.
3. **Score** each item against the neutral stretches beside it, left and right swapped back:
   - **tracker**: what the page's MediaPipe read, against ARKit;
   - **sent**: the weights that reached his face, and the most `LIMITS` allows;
   - **copied**: how much of his movement the head made, from the same landmarks on both (`measure.py`, mm for a face with 34 mm between the inner eye
     corners); **alike**: whether it is the same movement, whatever its size;
   - **lost at**: the first of the three where most of it disappears.
4. **Report**: `<name>.md`, `<name>.results.json` and `<name>.mp4` (him and the head side by side) in `owyn.ai-assets/review/mirror-fidelity/`.
   `--before` lists the rows that got worse. A fix counts only if its target improves and none do.

Without an ARKit CSV the reference is MediaPipe on the full-size video, a **stand-in**: it can't show what MediaPipe itself misses, except
where the landmarks move and the blendshape stays at 0. `tools/mirror/sync.py` measures how far a take's sound is behind its picture, and
`depth.py` reads a MetaHuman Animator take's [depth](face-capture-plan.md#the-depth-file). `depth_fit.py` puts it on our head
([how, and what it found](face-capture-plan.md#the-spike-lip-bite-smirk-cheek-puff)).

## Results, 2026-12-29 (stand-in reference, head-owyn-b15)

Held items on the phone and laptop takes, "copied" as phone / laptop:

| | tracker reads | copied | lost at |
|---|---|---|---|
| left brow, both brows | .84-.92 | 136 / 140 %, 159 / 127 % | nothing; overshoots |
| right brow | .44 / .12 | 45 / 5 % | face / tracker |
| frown | .56 / .44 | 47 / 55 % | face |
| winks | .22-.42 | 21-76 / 124-147 % | varies: his are short and half closed |
| fish face, pucker | .42-.94 | 48-97 / 63-89 % | mostly nothing |
| smile, wide smile | .59-.76 | 28 / 36 %, 10 / 21 % | face: the smile's pull is Owyn's own choice |
| smirk right, smirk left | .38 / .29, .21 / .08 | 22 / 33 %, 12 / 11 % | face; left on the laptop: tracker |
| mouth to the side | .57-.74 | 19 / 4-16 % | face, at the 0.5 ceiling |
| lips rolled in | .57 / .55 | 2 / 6 % | mapping, at the 0.35 ceiling |
| sneer, upper lip curled, cheek puff, jaw sideways and forward | 0-.06 | under 35 % | tracker |
| lower lip bitten or curled out | under .13 | nothing consistent | tracker |
| nostril flare | no such value | moves 0.2-0.7 mm | too small to measure |

- **Three different faults:** the tracker is blind to a third of the script (owyn-5v7.56); smirks, sideways mouths and rolled lips are read but come
  out weak (owyn-5v7.57); smiles are small because the head's smile is.
- **His own habits:** raising "the left brow" raises both; the right one goes up more on its own. Neither is our fault.
- **How far to trust it:** kiss, winks and the quick repeats last a few readings only, and differ between takes and runs. A one-off change of
  10 points there means nothing. Squint's 135-202 % is mostly the lids.

## Debug presets from the take

owyn-1z8. The take was recorded in MetaHuman Animator mode, so there are **no recorded ARKit weights**. `tools/mirror/presets.py` derives them
per held item and writes `src/owynpresets.json`, which the [debug buttons](../architecture/client.md#expressions) play:

- **Mouth, cheeks, jaw, nose:** the weights of a few named keys that come closest to his measured movement on head-owyn-b20
  ([depth fit](face-capture-plan.md#the-spike-lip-bite-smirk-cheek-puff)).
- **Eyes and brows:** MediaPipe's values in the video, median over the hold minus the neutral frames beside it.
- **Winks and the squint** (owyn-9ah.190): MediaPipe's blink value reads 0.25-0.4 for an eye he has shut, so the lids come from how far its landmarks close. The other eye of a wink stays open.
- **Wide smile, jaw:** fitted again on head-owyn-g3, the smile with the smirks' corners instead of `mouthStretch` (78 % of his movement, was 66 %), the jaw with the mouth going along.
- Weights under 0.08 are dropped. Only weights and hold times are in git.

```bash
python tools/mirror/depth_fit.py run <take.json> <landmarks.json> <head.raw.glb> <private folder>   # landmarks: tools/overlay/face.py track
python tools/mirror/presets.py <take.json> <private folder> <landmarks.json> <head.raw.glb> src/owynpresets.json [wink-left,squint]   # only these
```

They are a fit, not his values: sneers, bitten or rolled lips and one-sided shapes are the least certain. After an ARKit re-record (owyn-5v7.52), the CSV's medians should replace them.

## Fixes

- Signals from landmarks where MediaPipe's values stay at 0: chin sideways (jaw), nostril and upper lip height (sneer, curl), lower lip
  hidden (bite). A cheek puff moves only 2-4 mm seen from the front, so it may stay out of reach (owyn-5v7.56).
- Gains and ceilings for smirks, sideways mouth and rolled lips, tuned on the ARKit take rather than by eye (owyn-5v7.57).
- Whether mirror mode should smile wider than he does in conversation is Owyn's choice (owyn-5v7.58).
- New shape keys (lip bite, cheek suck, smirk, nostril flare and more) are in the live head: [head-owyn-b16](pipeline.md#head-owyn-b16-expression-keys-from-his-own-depth-2026-12-30).
  Mirror mode doesn't use them yet; that comes with the first two.
