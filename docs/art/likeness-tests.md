# Likeness tests

Last reviewed: 2026-12-31

`npm run art:likeness-test` scores a head GLB against Owyn's photos so each new head can be compared with the
last one by numbers. The point is **relative improvement** between heads; absolute scores stay poor while the head
is a generic template with a projected texture.

```sh
npm run art:check-pc                                   # share mounted (photos, results and sheets live there)
npm run art:likeness-test                              # public/models/head.glb, default photo set
npm run art:likeness-test -- --glb public/models/head-owyn-a2.glb --label head-owyn-a2
npm run art:likeness-test -- --compare <runA> <runB>   # per-metric deltas; exits 1 on a regression
npm run art:likeness-test -- --setup                   # Python env + models only
```

Options: `--shading v1|v2|site` (default v1: the GLB's own materials; v2: the client's skin shader from
`src/skin.ts` under the same neutral lights; site: v2 plus the site's lights and tone mapping, which model the face
from one side and so are not comparable with the photos' light), `--skin-off ao,sss,...` (v2 feature switches),
`--photos <json>` and `--set <name>` (photo sets, default `data/art/likeness-photos.json`), `--run-id`,
`--label`, `--size` (crop px, default 768), `--no-history` (trial runs), `--realism` ([below](#realism-real)), `--gpu`
(real GPU instead of SwiftShader; don't compare across the two), `--look` (hair, beard and skin numbers other than the
defaults), `--jitter <seed>` (moves the model landmarks by about 0.3 mm, to measure [noise](#noise)), `--no-temporal` (skip the flicker sequences),
`--rescore <run>` (realism metrics again on a run's existing renders). Env: `OWYN_LIKENESS_PYTHON`,
`OWYN_FACE_LANDMARKER`, `OWYN_LIKENESS_GPU` (`low`, `high` or `any`), `OWYN_CHROME` (Chrome/Chromium binary), `OWYN_LIKENESS_PORT` (Vite, default 5297).

## How it works

```mermaid
flowchart LR
  P[Photos on the share] -->|mp.py photos: MediaPipe, crop, EXIF focal| PL[photo landmarks + intrinsics]
  G[head GLB] -->|render.ts: src/head.ts loader, headless Chrome| MR[front + 3/4 renders]
  MR -->|MediaPipe on bald clay + raycast| M3[3D landmarks on the model]
  M3 --> PNP[mp.py pnp: camera per photo]
  PL --> PNP
  PNP -->|render at photo camera, crop, focal| R[renders + clay renders]
  R -->|MediaPipe| RL[render landmarks]
  PL --> MET[metrics.ts]
  RL --> MET
  MET --> J[results.json + sheets on the share]
  MET --> H[data/art/likeness-history.jsonl: aggregates only]
```

1. **Photos** (`tools/likeness/mp.py photos`, offline MediaPipe Face Landmarker, Apache-2.0): EXIF-upright, face
   detected (photos without a face are skipped), square crop around the face scaled to 768 px, intrinsics from
   EXIF `FocalLengthIn35mmFilm` (fallback 26 mm). Landmarks and ARKit-style blendshapes are recorded.
2. **Renderer** (`tools/likeness/render.ts` in headless Chrome via Playwright, SwiftShader WebGL, served by Vite):
   the GLB is parsed by `src/head.ts`, the same loader the client uses (meshopt, WebP, morph targets), so the
   test sees what visitors see. Lighting is fixed and neutral (hemisphere + soft headlight, no shadows) rather
   than the site's, so lighting changes on the site don't move the scores. `--shading v2` applies the client's skin
   material (it changes the head's response to the same lights); runs with different `shading` (recorded in
   `results.json`) are not comparable.
3. **Pose**: the model is rendered front and at ±30° in bald clay with coloured eyes and lips; MediaPipe landmarks on those
   renders are raycast onto the skin to get 3D model landmarks, from the front view where
   the skin faces it, else from a 3/4 view. Hair, beard and
   skin texture can't move them. For each photo, OpenCV `solvePnP` with outliers weighted down (Cauchy) on rigid landmarks (forehead, nose, eye
   corners, upper face outline; not lids, mouth or jaw) gives the camera; the head is rendered at that camera,
   crop and focal length. A photo with an open mouth (MediaPipe `jawOpen` > 0.25) is rendered with its own
   blendshapes applied.
4. **Open mouth**: the photos are closed-mouth, so the mouth is also rendered at the most frontal photo's camera
   with `jawOpen` 0.5, `viseme_aa` and `viseme_O` (plus closed) to test what talking shows.
5. **Metrics** (`tools/likeness/metrics.ts`, unit-tested with synthetic inputs in `metrics.test.ts`).

**Framing** uses the head mesh at rest: three.js's quick box adds the reach of every shape key, so one extra key used to move the
camera (owyn-3ue). **Colour:** the photos are Display P3 and are converted to sRGB before anything is measured
(`tools/likeness/photo.py`, owyn-9ah.99). **Graphics card:** on a Mac with two, `--gpu` is pinned to the integrated one; the card is
recorded in `results.json`, and `--compare` warns when card, suite version or shading differ (owyn-9ah.97).

## Noise

How far each number moves between runs that should be equal, measured 2026-12-25 on heads with the same face at rest and the same skin
(b6/b7, a9/a10), and with landmarks moved by about 0.3 mm (`--jitter`). The band per check is the largest of these and is stored
in `data/art/realism-noise.json` (`npm run realism:noise`); the checklist and the regression rules read it from there. "Hair changed" is
one head with a longer, denser beard: a skin number should not notice.

| Check | Same face, before | after | Band now | Hair changed, before | after |
| --- | --- | --- | --- | --- | --- |
| `skin.perioral.chroma` | 1.33 | 0.003 | 0.012 | 0.03 | 0 |
| `skin.lips.chroma` | 2.87 | 0.08 | 0.08 | 0.03 | 0 |
| `skin.lips.bare` | 0.27 | 0.004 | 0.006 | 0.02 | 0 |
| `skin.lids.detail` | 0.19 | 0.03 | 0.04 | 0.08 | 0 |
| `skin.corners.detail` | 0.48 | 0.03 | 0.03 | 0.04 | 0 |
| `skin.lips.detail` | 0.63 | 0.02 | 0.04 | 0.05 | 0 |
| `skin.underBeard.detail` | 0.95 | 0.03 | 0.06 | 0.02 | 0 |
| `skin.canthus.match` | 0.09 | 0.005 | 0.03 | 0.09 | 0 |
| `skin.seams` (as measured until 2026-12-25) | 0.62 | 0.05 | 0.40 | 0.10 | 0 |
| `skin.regionTone` | 0.51 | 0.39 | 0.39 | 0.27 | 0.50 |
| `skin.saturation` | 0.07 | 0.03 | 0.03 | 0.002 | 0.01 |
| `eyes.lidEdge` | 0.06 | 0.23 | 0.23 | 0.06 | 0.07 |
| `hist.moustache` | 0.37 | 0.34 | 0.34 | 0.07 | 0.39 |
| `hair.scalpGap` | 39 | 32 | 32 | 0 | 0 |

- 38 checks got steadier between equal faces and 13 less steady. Those 13 stay small against their limits, except `eyes.lidEdge`.
- A side-on photo and its render now always show the same cheek: the photo decides which side is turned away. Before, `skin.saturation`
  jumped by 0.16 when the pose moved by 0.1°.
- `hair.scalpGap` can't be compared between heads: it counts forehead skin between the fringe hairs (owyn-9ah.86).
- A busy graphics card costs time, not accuracy: a run beside another suite gave the same 507 numbers as one alone. The two cards
  of the Mac do differ (`beard.edgeJag` by 1.1 mm).
- **Landmarks were the main source.** They are now found on bald clay, taken from the front view where the skin faces it. Before the detail
  comparison the head is moved onto the photo by its larger structure, because landmarks on clay and on photos differ by a few mm.
- Since owyn-9ah.150 that border is stored by its place in the skin image (`uv`), so it follows a head whose lips moved; before, such a head was measured partly beside its lips. Runs from before (no `suite` in `results.json`) can't be compared with new ones. b8's skin detail reads lower than in its first review
  (`skin.eyes.even` -0.50 then, -0.65 now; limit -0.6), although its skin is the same.

- **`skin.seams` now keeps 5 mm from the brows, not 2** (owyn-vwb.37). b11's score jumped from 4.1 to 5.9 with b10's very texture: its brow ridge moved
  the clay's brow landmarks 1 mm down, so the upper edge of the brow hair counted as a seam. With the wider margin a9, b10 and b11 read 3.6,
  2.8 and 2.9, and equal faces differ by 0.02 at most. The limit went from 4.6 to 4.0 with it; the number is `seamSkinP99` in `realism.json`.

## Scans

`~/.cache/owyn-ai/realism-py/bin/python tools/likeness/scans.py <share root> [head id ...]` compares Owyn's Scaniverse scans with each other
and with finished heads, from geometry only: depth per face region, nose width at four heights, how far the brow and the skin under the eyes
stand out. The first scan sits where b1's wrap put it; later ones are registered to it on bare skin (ICP, size included). Where the scans agree,
they are a target; where they don't, the difference is the scan's noise. Results: [pipeline](pipeline.md), head-owyn-b12.

`~/.cache/owyn-ai/realism-py/bin/python tools/likeness/nose_audit.py <share root> <placed.npz> [head id ...]` measures the nose across its own axis
(widths, side-wall angle) on heads and scans, and what each source of error is worth in mm; `--self-test` checks it on synthetic noses. Findings:
[pipeline.md, b14](pipeline.md#head-owyn-b14-nose-top-nostrils-pores-round-the-eyes-2026-12-26).

`scans.py <share root> --surface <placed.npz> <head id ...>` gives the distance from each head's skin to each scan's surface in eleven areas: median,
90th percentile, and which side the skin is on. Chin, jaw and the skin round the lips are his beard's surface on the scans. Results: head-owyn-b13.

### Nostrils and pits

`tools/likeness/nostrils.py <share root> <head id ...>` (same Python): how much of each nostril one sees, in mm², from the front to profile and from each photo's
direction, on heads and scans; next to it how much very dark skin that photo has there. `tools/likeness/pocks.py <share root> <head id ...>`: round dark spots and
pits of 0.5-3 mm round the eyes, in the skin image and in the relief as the page shows it, and which of the eight photos show each one at the same
place. Both print numbers only and have a `--self-test`. Findings: [pipeline.md, b15](pipeline.md#head-owyn-b15-smaller-nostril-openings-no-false-pits-round-the-eyes-2026-12-26).

**`hair.scalpGap` depends on the strands' random draw** (owyn-9ah.112): b12 with four other seeds gives 13 to 30 mm2 (11 as published). A head whose
shape changed gets a new draw; pick a seed for it (`strandSeed`, [client.md](../architecture/client.md)) before reading anything into this number.
That was with the hair at its first default length. With Owyn's shorter hair of 2026-12-25 the seed no longer matters: the gap is where the cards end (b12 58 mm2,
b13 104 on the same hair mesh, coverage 90 and 89 %; both fail the limit of 15).

## Metrics

Per photo, then averaged over photos (`aggregate`). Lower is better except `ovalIou` and `ssim`.

| Key | Meaning |
| --- | --- |
| `nme` | Landmark error: render landmarks similarity-aligned (2D Umeyama) to the photo's, mean distance over the 468 mesh points / interocular distance (outer eye corners). |
| `region.<r>` | Same per region: `eyes`, `upperLids` (upper-lid contours), `brows`, `nose`, `mouth`, `jaw`, `outline` (face oval). |
| `eyeApertureErr` | Mean \|aperture(render) − aperture(photo)\| over the eyes in view (lid gap / eye width; since 2026-12-25 an eye narrower than 0.6 of the other, turned away, is left out: one photo's far eye read 3.2 and moved b11's score from 0.05 to 0.24). `eyeApertureRatio` (per photo only) shows the direction: > 1 = eyes more open than Owyn's. Eye metrics are skipped for photos where Owyn blinks (`eyeBlink` > 0.4). |
| `ovalIou` | IoU of the face-oval polygons (MediaPipe oval landmarks) in the shared camera frame: outline/placement. |
| `color.globalDE` | CIELAB ΔE (76) of the face-oval mean colour, before white balance: baked light + tone together. |
| `color.regions.<r>` | ΔE per patch (`forehead`, `cheeks`, `upperLip`, `chin`, `underEye`: MediaPipe 118/119/347/348, owyn-9ah.56) after scaling the render's linear RGB so its oval mean matches the photo's (von Kries). Separates relative tone (a dark upper-lip patch) from global light. |
| `edge.upperLip`, `edge.lids` | Hard-edge score in the mustache band (nose base to upper-lip outline) and the upper-lid bands: mean L* per 1-px row across the band (rows parallel to the eye line), steepest step, render vs photo: `max(0, log2(render / photo))`. 0 = no sharper than the photo, 1 = twice as sharp. Averaging along the band cancels pores and stubble, so it picks up coherent lines (texture seams, painted lines). |
| `ssim` | SSIM of greyscale L* in 8×8 windows inside the photo's face oval (no warping: the render is at the photo's camera). Structural, weak while the texture is a projection. |
| `mouth.<state>.innerLift` | Open-mouth states (`closed`, `jawOpen50`, `aa`, `O`), render only: how much lighter (L*) the band just inside the mouth opening is than the lips. Inner lips and the mouth interior should not be lighter than the vermilion; skin-coloured inner lips (head-owyn-a) are. |
| `mouth.<state>.holePx` | Mouth-hole check (`jawOpen50`, `aa`, `O`): close-ups of the mouth at ±15/±30° yaw and ±10° pitch, rendered against magenta with the hair hidden and the head skin single-sided (the GLB's skin is double-sided, so the inside of the head shell would otherwise hide a hole); counts magenta pixels in a box around the mouth that are enclosed by the head (not connected to the image border). 0 = the mouth interior is closed. Clay copies (`work/hole-*_clay.png`) are safe to view. |
| `mouth.<state>.upperLipEdge` | `edge.upperLip` for the open-mouth render against the frontal photo. |
| `hair.hairlineErr` | `tools/likeness/hair.py` (MediaPipe Face Landmarker + Selfie Multiclass segmenter, both Apache-2.0) on the photo crop and the render: hairline height as a fraction of the head-top height above the brows, at 5 offsets across the forehead; mean \|photo − render\|. |
| `hair.beardCoverageErr` | Same script: beard coverage of moustache/chin/jaw/cheek patches (pixels ≥ 18 L* darker than the forehead; the segmenter labels facial hair as skin); mean \|photo − render\|. Skipped if the segmenter model is missing. |
| `hair.real.<region>.*` | Hair realism (owyn-9ah.27, `hair.py realism()`), per region `scalp`, `beard`, `moustache`, `brows`, photo vs render, image resampled to 64 px per IOD, angles in the face frame: `coh` \|Δ\| structure-tensor coherence (energy-weighted; 1 = one orientation), `ori` half-L1 of the 8-bin orientation histogram, `tex` χ² of the 4-octave band-pass energy shares + 10-bin uniform LBP histogram (too smooth / too regular), `cv` \|Δ\| luminance coefficient of variation (salt-and-pepper, clumping), `hi` \|log2\| ratio of highlight fragmentation (blobs of the top 8 % L* per highlight area: a broken band vs one stripe). `hair.real.beardEdge`: \|log2\| ratio of the beard-boundary 10–90 % rise width on skin (IOD). `hair.real.realism`: mean per-region sum (coh + ori + tex + cv + hi/4), a trend number; read the parts. Raw statistics per image are in `work/hair.json` (`realism`). Temporal flicker: `hairqa.*.flicker` below. |
| `hair.real.<region>.hiEnergy`, `.hiExcess` | Highlight energy vs the photo (owyn-9ah.42, `hair.py realism()` `hiRatio` / `hiFrac2x`, luminance from L*): \|log2\| ratio of the hair's p99 / median luminance, and how much the share of hair pixels above 2 × median exceeds the photo's (0 if not). Outside the `realism` sum. |
| `hair.colorDE.<region>` | CIELAB ΔE of the median hair colour (`scalp`, `beard`, `moustache`), photo vs render. |
| `hairqa.*` | Hair quality on clay-skin renders (below); render-only, absolute. |

### Hair quality (`hairqa.*`, owyn-9ah.42)

`tools/likeness/hairqa.ts` (pure functions, unit-tested with synthetic images in `hairqa.test.ts`), driven by
`hairqa-run.ts`. Inputs are clay-skin renders with the shipped hair (`work/clayhair_{0,30,-30}.png`) and the same
views with every hair pass hidden (`clayhair-bald_*.png`): hair = pixels that differ (Σ|ΔRGB| > 24), so the clay
colour doesn't matter. All of these are safe to view; no photo pixels are used. Scale: 0.39 mm/px at the head
(768 px, the suite's 0.6 m camera). `--hair-qa-only` stops after this pass (results in `hairqa.json`, no history).

| Key | Meaning |
| --- | --- |
| `hairqa.<scalp\|beard>.cv2`, `.cv5`, `.cv15` | Coverage uniformity: coefficient of variation of the hair coverage in 2, 5 and 15 mm windows inside the region's hair envelope (front view; the hair closed over 6 mm, holes filled, eroded by 2 mm; for the scalp, only its mass starts the envelope (hair where a 2 mm radius is at least 40 % hair), so the skin between the fine hairs in front of the hairline isn't a gap, since 2026-12-28, owyn-9ah.86: older scalp values don't compare). Spec target: CV15 ≤ 0.15 (beard interior ≤ 0.1). Regions in the face frame as `hair.py`: scalp above brows + 0.3 IOD, beard 0.25-1.0 IOD below the mouth corners, \|x\| < 0.9 IOD. |
| `hairqa.<r>.coverage` | Mean hair coverage over that interior (higher is better). |
| `hairqa.<r>.gapMm2` | Largest connected bald patch inside the interior (skin with < 10 % hair within 1 mm), mm². Spec: ≤ 4 (beard), ≤ 15 (scalp). |
| `hairqa.<r>.hiRatio`, `.hiFrac2x`, `.peakMean` | Highlight energy of the hair pixels (linear luminance): p99 / median, the share above 2 × median, max / mean. Absolute here; the photo comparison is `hair.real.<r>.hiEnergy`. |
| `hairqa.<r>.sparkle` | Isolated highlight specks per cm² of hair: connected hair pixels ≥ 12 L* above their 1.5 mm neighbourhood and above the hair's 80th percentile, ≤ 1 mm² each (a highlight band is not sparkle). |
| `hairqa.sideburn<L\|R>.mean`, `.dip`, `.gaps` | Coverage along the near side of each 3/4 view (±30°), on the face oval from the temple to ear level (landmarks 162-127-234 / 389-356-454), then straight down to halfway to the jaw point (172 / 397), moved 4 mm toward the ear. The points are fixed vertices of the head template (`data/art/realism-anchors.json`; on a head with another vertex count, the vertices nearest to their places), not landmarks (since owyn-9ah.96; the oval below the ear landed on the ear or across the face from a 3/4 view), in 3 mm discs every 0.5 mm, each step taking its best disc within 6 mm to either side (since 2026-12-25, owyn-9ah.96: the line runs partly over the ear; older values don't compare): mean (higher is better), dip = 1 − min / median of the 2 mm-smoothed profile (spec: ≤ 0.25), gaps = runs below half the median longer than 2 mm. |
| `hairqa.<orbit\|wind>.flicker`, `.motion`, `.ratio` | Temporal stability over 12 frames: `orbit` turns the camera 26 → 31.5° in 0.5° steps; `wind` holds 30° with the fan (strength 1, gust 0.7) at 30 fps on a fixed wind clock. L* split into a 1.5 mm box low-pass and the high-pass rest; `flicker` is the mean frame-to-frame \|Δ high-pass\| over pixels that are hair in both frames (L*), `motion` the same for the low-pass (coherent movement), `ratio` = flicker / (flicker + motion) (1 = all shimmer). Absolute, for comparing heads under the same sequences; in the orbit, genuine parallax also adds to flicker. |

### Realism (`real.*`)

Added by `--realism` (owyn-9ah.61): `realism-run.ts` renders, `realism.py` measures, `checklist.ts` gives pass or fail.
What each check means is in [realism-checks.md](realism-checks.md); findings and the plan are in
[realism-loop.md](realism-loop.md).

```sh
npm run art:likeness-test -- --glb <head.glb> --label <id> --shading v2 --realism --gpu --no-temporal
npx tsx tools/likeness/checklist.ts <run> [<run> ...]     # --json for machine-readable rows
~/.cache/owyn-ai/realism-py/bin/python tools/likeness/realism_test.py   # self-test on synthetic images
```

| Key | Meaning |
| --- | --- |
| `real.tex.<region>.<L\|a>.<band>` | Texture strength of lightness or redness per size band (`fine` 0.35-0.7, `pore` 0.7-1.4, `mid` 1.4-2.8, `blotch` 2.8-5.6 mm), log2 of render over photo. Bands a photo can't resolve are left out. |
| `real.tone.<region>`, `real.hist.<region>` | Region colour minus cheek colour, render minus photo; distance between the colour histograms after matching exposure and white balance on the cheeks. |
| `real.perc.<lpips\|dists>.<area>` | Perceptual distance after warping onto the photo's landmarks. Judged against photo-against-photo scores. |
| `real.albedo.*` | The base colour alone: leftover shading, left-right difference, steepest gradients. |
| `real.patch.<region>.*` | Base colour in unlit close-ups of the skin around the eyes (`periocular`), around the mouth (`perioral`), the `lips`, and the `cheek` as control: `block` (share of the area with detail missing, `flat`, or far too strong, `harsh`), `chroma` (colour steps), `outlier` (share with odd colours), `lips.bare` (lips no redder than the cheek). Since owyn-9ah.116 the lips are the area inside the head's own border (`data/art/lip-border.json`), not the landmarks'. Runs from before owyn-9ah.90 lack the renders. |
| `real.detail.<region>.*` | Lips and corners by the head's own lip border since owyn-9ah.152 (the detector is 2-4 mm off on clay). Is it his skin (owyn-9ah.94): the unlit base colour of the close-ups against the front photos, moved onto each other by landmarks and local matching (`facemap.py`). `level` = detail strength 0.35-2.8 mm relative to the same image's cheek, log2 against the photos' median; `even` = how unevenly it is spread, log2 against the photos; `match` = correlation of the 1.2-3 mm structure, best photo left out; `strong` = share far stronger than the cheek; `bare` = philtrum and chin against the cheek. `real.detail.photo.*` = the photos among themselves (`mirror` = against mirror images). |
| `real.beard.*` | Strand coherence, contrast, apparent height from parallax in a 6° turn, outline roughness, edge width, specks and teeth (from 5 mm past the mouth corner; since 2026-12-25), contact shadow. |
| `real.eyes.*` | Lid edge hardness against the photos. |

It has its own Python env, `~/.cache/owyn-ai/realism-py` (`tools/likeness/requirements-realism.txt`: PyTorch, LPIPS BSD-2,
DISTS MIT), created on first use or with `--setup --realism`. Textured renders stay in the run's `work/` on the share.

`--compare` uses only photos that have scores in both runs, marks a metric `better`/`worse` when it moves ≥ 3 %
(and ≥ 0.001), and `REGRESSION` when it gets ≥ 6 % worse.

### Beard clearance

`npx tsx tools/likeness/beard-clearance.ts public/models/<id>.glb` (geometry only, no photos, no rendering): grows the
client's strands and, for every face key at full weight, reports how deep any hair reaches into the mouth opening and
how far the moustache stays above the upper lip. Fails above 1 mm. Heads whose `jawOpen` also moves the upper lip
(before a10 / b3) need `--lips <the matching a10 / b3 GLB>` to locate the lip seam. Run it on every new head.

`--look beardLength:1.2,beardChin:1.5` checks other hair and beard settings (names in `src/hairlook.ts`); `run.ts`
takes the same option.

### Hair colour

`tools/likeness/haircolor.py` (owyn-9ah.80; usage in its header) measures the colour of hair and beard per region, and
where they are grey, in photos, videos and our renders. Local only; it writes numbers, never an image (on the share:
`review/hair-colour/`). Each image is unrolled onto the head by its landmarks and divided by the bare skin in the same
image, so light and exposure largely drop out. `sat` = 1 - blue/red (falls with grey), `L*` relative to a common skin.

Result for Owyn, 9 photos and 68 video frames (2026-12-24). Before and after are a9 renders:

| Region | Owyn sat | Owyn L* | before | after |
| --- | --- | --- | --- | --- |
| scalp | 0.40-0.58 | 16-24 photos, 27-34 videos | 0.72-0.79, 20-27 | 0.60-0.65, 21-27 |
| beard, cheeks and jaw | 0.53-0.61 | 25-44 | 0.64-0.65, 34-36 | 0.60-0.64, 30-34 |
| beard, chin corners | 0.57-0.61 | 32-36 videos, 50-55 photos | 0.63-0.64, 36-37 | 0.60, 36 |
| moustache | 0.59-0.65 | 33-37 videos, 46-49 photos | 0.62-0.63, 42 | 0.61, 41 |

- Grey: the only place that is greyer than its surroundings in the photos and both videos is a pair of patches at the
  lower corners of the chin, about 25 mm either side of the middle and 25 mm across, roughly 10-17 % grey. None was
  found in the moustache, jaw, sideburns or temples.
- His beard's upper edge on the cheek is about 8 mm lower than the one painted on the heads.
- Limits: photos and videos disagree by up to 20 L* (light and beard length on the day), so lightness is a range, not a
  target. Beard length can't be measured from these; the default is an estimate.
- The shipped defaults (`HAIR_LOOK` in `src/hairlook.ts`) are Owyn's own slider values (latest 2026-12-25, evening): card
  hair at length 2.5, longer on top (x1.3) and shorter at the sides (x0.65) and back (x0.6), all inside the cards' range of
  3.5; a short, thin beard with two 9 mm bare spots under the lip; darker hair; little grey (0.15). The measurements above
  were the starting point. The "after" column is the measured default of 2026-12-24.

## Long hair

`npx tsx tools/realism/longhair.ts [--glb <head.glb>] [--out <dir>] [--fps]` (owyn-9ah.100). Clay only: the skin's
texture is removed from the GLB first, so the images are safe to view. It renders one head at ten length and curl
settings (`CASES`) from four sides and writes `longhair.json`:

| Number | Meaning |
| --- | --- |
| `silhouetteCm2`, `volumeMm` | hair outside the bare head's outline: area, and area per length of outline |
| `dropMm`, `widthRatio` | lowest hair below the top of the head; widest hair over widest head |
| `curl` | 1 - coherence of strand direction over 16 mm windows: higher = curlier. Compare runs at one length only |
| `fps.<tier>.today` / `.long` | with `--fps`: the client at 390x844@2, uncapped, today's length and hair length 8 |

`hairShape` and `curlReadability` are in `tools/likeness/hairqa.ts`. These are records for comparing changes, not
pass/fail limits, and are not part of the CI smoke (long hair is off at the defaults).

## Eyebrows and eyelashes

- `brows.py` (in `tools/likeness`, in the likeness Python environment) measures brows as numbers only: cover, upper and
  lower edge, hair direction, lightness and contrast along the brow, for photos and for a run's renders
  (`work/*_render.png`). Usage is in its header. `src/brows.ts` holds the photo medians (12 brows).
- `npx tsx tools/likeness/brow-check.ts public/models/<id>.glb` (geometry only): every key and combined blinks; fails when
  brow hairs sink into or float off the skin, or lashes enter the eyeball or lie under the lid.
- `npx tsx tools/likeness/brow-shots.ts --glb public/models/<id>.glb --out <file.png>`: close-ups on clay skin and eyes,
  safe for an AI to view. `--poses`, `--views`, `--tier` and `--look browDensity:0.8` pick what is shown.

Cards to strands (2026-12-24, runs `brows-before-*` / `brows-after-*`; a9, a11, b5; photos in brackets): brow lightness
L* 31, 30, 31 → 43, 43, 44 (45); contrast 0.76-0.79 → 0.54-0.57 (0.56); `hair.real.brows.hiEnergy` 0.76 → 0.30-0.39.
`edge.lids` rose (0.09, 0.05, 0.29 → 0.43, 0.21, 0.32; limit 0.3): the lashes now show, on top of the lid's painted shadow.

## Outputs and privacy

- Share `review/likeness-tests/<run id>/`: `results.json` (per photo and aggregate, pose, raw edge values, GLB
  sha256), `sheets/<photo>.png` (photo | render | 50/50 overlay | clay render | landmark-error heatmap: render
  landmarks green → red at ≥ 0.1 IOD, photo landmarks white) and `sheets/open-<state>.png`; `work/` holds crops,
  renders and landmarks. All photo-derived: **share only, never git**. Agents must not open photos, crops,
  textured renders or sheets (that sends Owyn's face to a model API); `work/*_clay.png` and `model_0_clay.png`
  are safe to look at, as are `work/clayhair_{0,30}.png` and `work/clayhair-{eyes,eyes30,mouth,mouth30}.png` (clay
  skin with the shipped hair, lashes and eye bands; the hair atlas is synthetic) for hair review.
- `data/art/likeness-history.jsonl` (committed): one line per run with the run id, date, label, GLB name and
  sha256, photo set, counts and aggregate numbers only (no landmarks, no images).
- Everything runs on the Mac. Python env `~/.cache/owyn-ai/likeness-py` (`tools/likeness/requirements.txt`,
  created with `uv`); the Face Landmarker model is downloaded once from Google's MediaPipe bucket and checked by
  sha256, as is the Selfie Multiclass segmenter (Hugging Face `litert-community`, Apache-2.0) for the hair metrics.
  No identity/face-recognition embeddings are used (InsightFace/ArcFace weights are non-commercial).

## Orbit review shots

`tools/likeness/orbit.mjs` takes client-rendered review shots with fixed lights and hides the UI. Start a local Vite
server, then for example:

```sh
node tools/likeness/orbit.mjs --base http://localhost:6300 --out <share-review-dir> --head head --q clay=1 \
  --views front:0:0,left:-45:0,right:45:0,below:20:-35,above:0:25 --zoom 2
```

Views are `name:yaw:pitch` in degrees; negative pitch views the head from below, positive from above. Each view
waits for the client's eased reset, then fits the visible posed head and hair into the viewport. The review camera
is separate from the live portrait framing. `--zoom` defaults to 1: smaller values leave more margin, while 2 is the
closest full-head fit (values above 2 are capped). `--viewport` defaults to `900x900`; `--settle` is the initial
load wait in milliseconds. Use `--q clay=1` or `--q clay=skin` for any image an agent will see; images stay on the
share. The client can add small idle movements to the requested pose.

## Photo sets

`data/art/likeness-photos.json` lists sets (folder relative to the share root + file names). The default set
`head-jpg-2026-12` is the 9 usable frames from owyn-9ah.3 (the 5 without a detectable face are left out; any
photo without a face is skipped anyway). Add a set for the Scaniverse capture or a new controlled photo set
(owyn-9ah.10) and pass `--set`.

## Known limits

- Generic head: absolute scores are poor; compare runs of the same photo set.
- The head is bald with painted hair colour; photos have hair. The outline/jaw metrics and MediaPipe's fit around
  the forehead and ears suffer most; landmarks on 3/4 views (|yaw| > 40°) are partly hallucinated on both sides,
  and a render with no detected face (e.g. at 60° yaw) drops that photo.
- Landmarks on the render follow painted features as well as geometry: a texture projected from the front photo
  can score well on that photo even where the geometry differs. Look at clay renders too.
- Colour is compared after a global white balance only; baked light in the photo projection is still in the
  regional numbers. Lighting is neutral, not the site's.
- Open-mouth metrics are render-only (no open-mouth photos yet); they check colour continuity, not likeness.
- SwiftShader rendering is slow (~1 min per run) and may differ slightly from GPU rendering.

## Baseline

| Run | nme | eyes | upperLids | eyeApertureErr | edge.upperLip | edge.lids | color.upperLip | jawOpen50 innerLift |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `baseline-head-owyn-a` (shipped head.glb) | 0.075 | 0.047 | 0.046 | 0.092 | 1.00 | 0.18 | 8.8 | 8.6 |
| `head-owyn-a2-candidate` | 0.076 | 0.059 | 0.060 | 0.086 | 0.71 | 0.22 | 5.5 | 0 |

| `head-owyn-a3-candidate` | 0.074 | 0.050 | 0.051 | 0.130 | 0.55 | 0.31 | 8.8 | 0 |
| `head-owyn-a4-candidate-3` | 0.067 | 0.046 | 0.045 | 0.145 | 0.58 | 0.26 | 15.5 | 0 |
| `head-owyn-a5-candidate` | 0.068 | 0.050 | 0.050 | 0.145 | 0.32 | 0.29 | 7.7 | 0 |
| `head-owyn-a6-candidate` | 0.066 | 0.047 | 0.044 | 0.170 | 0.53 | 0.27 | 7.1 | 0 |
| `202612231515-head-owyn-a7` (v2) | 0.067 | 0.043 | 0.042 | 0.083 | 0.60 | 0.02 | 14.2 | 0 |

(8 photos common to each pair of runs; full numbers in `data/art/likeness-history.jsonl`.) Hair metrics, a2 → a3:
`hair.hairlineErr` 0.135 → 0.257 (a3 follows Owyn's "near-normal hairline", the photos measure higher; a2's
painted hair fill matched the photos' outline), `hair.beardCoverageErr` 0.184 → 0.177. a3 → a4 (strand hair, photo-measured hairline):
`hair.hairlineErr` 0.257 → 0.112 (run-to-run noise ~±0.03), `hair.beardCoverageErr` 0.149 → 0.250 and colour
regressions on chin/upperLip (21.4 / 15.5 ΔE): the render's beard and moustache are denser and darker than the photos
measure (hair.py render vs photo L*: beard 33 vs 38, moustache 31 vs 53; chin coverage 0.61 vs 0.41). Landmarks
improve (nme 0.074 → 0.067, every region better), `mouth.aa.innerLift` 2.4 → 0. a4 → a5 (lighter, sparser beard and
moustache): chin 21.4 → 11.8, upperLip 15.5 → 7.7, `hair.beardCoverageErr` 0.250 → 0.151, nme unchanged. a5 → a6
(mouth bag only, inside the head): `holePx` 0 → 0; the other deltas (edge.upperLip 0.32 → 0.53, eyeApertureErr
0.145 → 0.170, most landmark regions better) are suite sensitivity: the front model render differs in 31 pixels and
the solved poses by ~0.03°, which MediaPipe amplifies. Runs record the client commit in the label from a6 on.

## Hair realism baseline (2026-12-23, owyn-9ah.27)

head-owyn-a7, `--shading v2` (run `202612231520-head-owyn-a7-846306cf`): `hair.real.realism` 0.91; beard coherence
render 0.50 vs photo 0.70 (cards cross at random, a real beard flows), beard edge width 0.079 vs 0.126 IOD
(`beardEdge` 1.04: the render's beard boundary is harder), scalp highlight fragmentation 30 vs 16 blobs (speckled
sheen vs the photo's band), brows `cv` 0.45 vs 0.15 (chunky dark/light cards). Re-runs of one GLB are identical;
treat < 10 % moves between heads as noise until more runs exist.

## Hair quality baseline (2026-12-24, owyn-9ah.42)

head-owyn-a9 (sha 13fa74d6), `--shading v2`, run `202612240426-head-13fa74d6`: scalp CV 2/5/15 mm 0.22 / 0.21 /
0.23 (target CV15 ≤ 0.15), coverage 0.93, largest scalp gap 24 mm² (target ≤ 15); highlights scalp p99/median 4.8,
above-2× share 0.15, sparkle 3.6 specks/cm² (beard 3.6 / 0.05 / 6.0); sideburns mean coverage 0.48 / 0.53 with a
full dip (1.0) and one gap on each side (the clay renders show the bare band between temple hair and beard in
front of the ear); flicker orbit 4.1 L* (ratio 0.74), wind 0.52 L* (motion 0.11, ratio 0.83). Versus the photos:
`hiEnergy` scalp 0.83, beard 0.55, moustache 0.26, brows 0.72 (`hiExcess` 0 except brows 0.07); hair colour ΔE
scalp 12.1, beard 14.8, moustache 13.4. `hairqa.beard.cv*` is missing on a9: the front view's beard interior is
under the 15 mm × 15 mm minimum after the envelope erosion (a thin, patchy beard), so read `gapMm2`/sideburns there.

Head-owyn-b15, 2026-12-28 (owyn-agv): the sideburns are continuous (dip 0.01 / 0.11, no gaps; spec ≤ 0.25) and the
beard's interior is large enough for its CV (CV15 0.13), so no lower crop is needed. Scalp, with the mass-only envelope
(owyn-9ah.86): CV15 0.22 → 0.13 (target ≤ 0.15), largest gap 104 → 18 mm² (target ≤ 15), coverage 0.90 → 0.97; the
hair itself didn't change.

## Shading runs (2026-12-22, owyn-9ah.20)

Live head (head-owyn-a6), `--shading v1` vs `--shading v2`, 8 common photos: `color.globalDE` 12.15 → 11.51
(better), `edge.upperLip` 0.53 → 0.23 (better), `ssim` 0.348 → 0.347 (holds); region colour patches move by
+0.0 to +0.7 ΔE76 (cheeks 5.77 → 6.09, forehead 6.93 → 7.58, upper lip 7.09 → 7.71, chin 11.64 → 11.67), below
a just-noticeable difference. Landmark metrics (`nme`, `region.*`, `eyeApertureErr`) swing ±5–15 % in either
direction between near-identical v2 variants (`--skin-off ...`, small constant tweaks), so MediaPipe on shaded
renders sets the noise floor there; treat landmark deltas under ~15 % between shading modes as noise. The suite
is deterministic for a fixed GLB and shading. The projected photo texture already contains Owyn's real shading
and subsurface redness, so v2 partly double-counts it; a de-lit albedo would help both. `--shading site` (the
site's one-sided key) is not comparable with the photos' light and regresses colour by design.

## Eye occlusion and hair edge pass (2026-12-22, owyn-9ah.24/.25)

Live head (head-owyn-a6), `--shading v2`, same GLB, only the client rendering changed (runs 202612230545 → 202612230557,
8 common photos): `region.eyes` 0.051 → 0.043, `region.upperLids` 0.049 → 0.042, `edge.lids` 0.318 → 0.192,
`eyeApertureErr` 0.159 → 0.146, `region.brows` 0.074 → 0.069, `hair.hairlineErr` 0.155 → 0.101 (better). Flagged
worse: `edge.upperLip` 0.232 → 0.340, `region.mouth` 0.063 → 0.067, `hair.beardCoverageErr` 0.142 → 0.151, chin colour
+3 %: the moustache and beard tips are now blended and fainter, which moves MediaPipe's lip edge; the mouth geometry is
unchanged.
