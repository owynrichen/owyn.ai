# Mirror mode: capture and automated comparison

Last reviewed: 2026-12-29

Plan for measuring and improving how well [mirror mode](../architecture/client.md#mirror-mode) copies a face. Tasks:
owyn-5v7.51 (the comparison tool, then fixes) and owyn-5v7.52 (Owyn's recording).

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
  as our shape keys.
- **Setup:** phone on a stand at eye level, about 40 cm away, steady even light, plain background. A short second take
  from a laptop webcam at a normal sitting distance (what most visitors look like).
- **Script** (about 2 minutes): neutral for 3 s at the start and between items; hold each for about 2 s, then do it
  once quickly:
  - smirk left, smirk right; smile, wide smile;
  - left brow up, right brow up, both up, frown;
  - wink each eye; squint;
  - nostril flare; sneer left, sneer right;
  - lip bite (lower lip under the teeth); upper lip curl up; lower lip curl out; lips rolled in;
  - cheek puff; fish face; pucker; kiss; mouth to the left, to the right; jaw left, right, forward;
  - say: "Peter Piper picked a peck of pickled peppers" and "the weather in Renton is fine", with an open smile.
- **Where it goes:** `owyn.ai-assets/capture/mirror/<date>/` on the share: the `.mov`, the CSV and a note of the
  setup. His video is likeness: it never goes into git or to an online service; processing is on the Mac only.

## Comparison (owyn-5v7.51)

1. **Segment** the take by the neutral gaps, and label each segment from the script order, checked against the CSV.
2. **Play it in as the camera.** `scripts/check-mirror.ts` already feeds a video to the page as a fake camera (clay
   renders today). Feed the take instead, mirror mode on, and record his face (clay and textured).
3. **Score each expression, per side:**
   - **Tracker:** MediaPipe's blendshapes on the take against the ARKit CSV, after mirroring left and right. Measures
     problem 1.
   - **Mapping:** the weights `mirror.ts` sends to his face against the ARKit CSV. Measures problem 2.
   - **His face:** landmark movement from neutral, normalised by face size, per region (mouth corners, upper and lower
     lip, brows, nostril width, cheeks), on the take against the same on his render, mirrored. This catches problem 3
     and doesn't depend on looking alike.
4. **Report:** a table per expression and side (what moved, how much, how one-sided) and side-by-side clips (take, him,
   difference) in `owyn.ai-assets/review/mirror-fidelity/`. A fix counts only if its target improves and no other row
   gets worse; the table becomes a regression check.

Until the recording exists, the tool can be built and tested on clay renders and the existing expression library.

## Likely fixes, once measured

- Per-key gains and caps, tuned against the reference rather than by eye.
- Signals from landmarks where MediaPipe has no blendshape: nostril width (flare), lower lip hidden under the upper
  teeth line (bite), cheek contour (puff and suck).
- New shape keys on the head where none exist (nostril flare, lip bite, cheek suck), made in Blender through the
  [likeness pipeline](pipeline.md), and stronger one-sided keys.
- Check that nothing averages the two sides together, and reconsider what speech owns while he talks.
