# What the realism checks do

Last reviewed: 2026-12-28

A plain reference for the automatic checks on the 3D head: what each one measures, what you would see if it failed, and
where it is weak. The tables are generated from the code (`npx tsx scripts/realism-checks-doc.ts`; a test fails when
they are stale). History and findings are in [realism-loop.md](realism-loop.md), metric details in
[likeness-tests.md](likeness-tests.md).

## In short

There are two sets of tests:

| | Full suite ("the 54 checks") | CI smoke |
| --- | --- | --- |
| Question | Does this head look like real skin and hair, and like you? | Did a change make the head, hair or lip sync worse? |
| Compared with | your photos | the numbers stored for the same head last time |
| Runs | on the Mac with the share: on demand, nightly, and before a publish | on every push to `main` and every pull request |
| Uses photos | yes, on your machines only | no |

A passing result does not mean the head looks right. The checks catch faults that someone has already thought to
measure, several of them after you saw a problem the numbers had missed. Your eye has the last word, and nothing is
published without your approval.

## What the full suite does

1. **Finds the camera of each photo.** It works out where the camera was for each of your photos from landmarks on the
   face, then renders the head from that same spot with the same lens, at twice the photo crop's usual size.
2. **Renders each view in several ways:**
   - *skin pass*: the head as shipped, and the same without hair;
   - *clay pass*: plain grey skin with the synthetic hair, and without it (shape and hair structure, no colour);
   - *base colour and surface direction*: the painted skin with no lighting, for seams, patches and baked-in shadow;
   - *fixed views*: front, three-quarter, profiles, below the chin, close-ups of both beard edges, eyes and mouth, a
     6 degree head turn, and the open mouth.
3. **Measures.** Photo against render region by region, at set sizes in millimetres, so a crop or resolution does not
   matter. Some checks use only the render (bald spots, holes in the mouth).
4. **Writes numbers.** Each check gives one number, compared with its limit.

**Why numbers and not eyes.** Your photos, the skin textures and every textured render show your face. Showing one to a
cloud AI would send your face to that provider. So the measuring happens on your own machines, the images stay on the
share, and agents see only numbers and clay renders ([privacy](realism-loop.md#privacy-who-may-look)).

## How to read a result

- **Pass or fail** is simply the number against its limit. A check that could not be measured shows `-` and does not
  count as a pass.
- **Blocks** (bold in the tables) means a head that fails it cannot be published. The others are **advisory**: reported,
  for judgement.
- **log2** appears in many rows: 0 = like your photos, -1 = half as much, +1 = twice as much. Below 0 usually means
  smoother or flatter than the photos.
- **Noise** (the ± number) is how much a check moves between two heads that differ in nothing that matters. It is
  measured, not guessed (`data/art/realism-noise.json`, `npm run realism:noise`). It does not soften a limit: it says
  when to distrust a verdict. A `~` in the printed table means the limit is within the noise, so it could flip.
- **Against the live head.** A number is also compared with the head that is on the site now. A move within twice the
  noise counts as no change; a pass that turns into a fail counts from once the noise.

## The 54 checks

The count is one row per check in `tools/likeness/checklist.ts`: the fixed list, plus nine overall-impression scores
whose limits come from the photos in each run (six perceptual, three colour). Several rows share a family: for example
the same three patch measures are taken around the eyes, around the mouth and on the lips.

<!-- checks:start -->
| Family | Checks | Blocking |
| --- | --- | --- |
| Skin: texture and colour against the photos | 5 | 3 |
| Skin: the base colour on its own | 3 | 0 |
| Skin: patches around the eyes and mouth | 10 | 10 |
| Skin: is it his skin? | 11 | 8 |
| Beard | 9 | 3 |
| Hair | 2 | 0 |
| Eyes, mouth and shape | 5 | 1 |
| Overall impression (perceptual) | 6 | 0 |
| Overall colour (histograms) | 3 | 0 |
| **Total** | **54** | **25** |

### Skin: texture and colour against the photos

The head is rendered at the pose of each photo and compared inside small discs placed on face landmarks (forehead, cheeks, nose, under the eyes); a side turned away from the camera is left out. Each number is the median over the photos. `L*` is lightness (0-100), `a*` is red against green. **log2 ratio:** 0 = the same as the photos, -1 = half as strong, +1 = twice as strong, so **below 0 = smoother or flatter than the photos**. Size bands are in millimetres on the face; a band a photo is too soft to show is left out of that photo.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `skin.pores`<br>**blocks** | -0.4 to 0.5 (±0.024) | Fine grain of lightness, 0.35-1.4 mm, on cheeks, nose and under the eyes. | Too low: smooth, waxy, doll-like skin. Too high: gritty, sandpaper skin. | The photos are phone photos; the finest bands drop out where they cannot resolve them. |
| `skin.modelling` | -0.6 to 0.6 (±0.086) | Light and shade at 1.4-5.6 mm (small bumps and hollows) on the same areas. | Too low: a flat, airbrushed face. Too high: lumpy. |  |
| `skin.redBlotch`<br>**blocks** | -0.6 to 0.4 (±0.017) | Red mottling (`a*`) at 1.4-5.6 mm on forehead, cheeks, nose and under the eyes. | Too high: blotchy, rash-like red patches. Too low: one flat skin colour. |  |
| `skin.saturation`<br>**blocks** | -0.3 to 0.3 (±0.029) | How strong the cheek colour is relative to its lightness (`C*/L*`), log2 against the photos. Above 0 = too saturated. | Orange or sunburnt-looking skin. | The photos have uncalibrated light, so this is "like his photos", not a measured skin colour (owyn-9ah.75). |
| `skin.regionTone` | at most 4 (±0.39) | How far forehead, nose and under-eye differ in colour from the cheek, compared with the same difference in the photos; the worst of the three, in colour units (`a*`/`b*`). Exposure and white balance drop out. | Patchwork: a pale forehead next to red cheeks, a grey under-eye. |  |

### Skin: the base colour on its own

These look at the unlit base colour (the painted skin image, with no lights) in the front view. They are not compared with a photo.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `skin.bakedShade` | at most 1.25 (±0.0048) | Shading that is painted into the base colour: a smooth light model is fitted to the skin image, and this is the ratio between its brightest and darkest parts (1 = none). | Double shadows: the face is lit once by the painted shade and again by the site's lights. |  |
| `skin.asymmetry` | at most 2.5 (±0.045) | Left-right difference of the base colour after a 4 mm blur, in colour-difference units (dE). | One side darker than the other, usually light left over from a photo. | A real difference between his two sides would count as a fault. |
| `skin.seams` | at most 4 (±0.02) | The steepest colour steps on bare skin (99th percentile, dE per mm), away from eyes, brows and nostrils. | Visible lines where two pieces of the texture meet. | Keeps 5 mm off the brows, or brow hair counts as a seam (owyn-vwb.37). |

### Skin: patches around the eyes and mouth

Close-ups of the unlit base colour. `periocular` = 1-11 mm around the eye openings without the brows; `perioral` = 3.5-10 mm around the lips below the nose; `lips` = inside the lip outline, 1.8 mm in from the border and 1.5 mm off the seam. The bare cheek in the same render is the reference. Because landmarks on a render can be 2-3 mm off at the mouth, a fault within about 2-3 mm of the lip border can be missed.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `skin.periocular.block`<br>**blocks** | at most 0.05 (±0.0054) | Share of the skin around the eyes where the finest detail (under 0.6 mm) is missing (less than 0.4x the cheek's: flat fill, blur) or far too strong (over 2.5x: hair painted in, hard patch edges). 0 = none, 0.1 = a tenth of the area. Strong detail only counts beyond the strongest of his own photos, because real lid folds and lip lines are much stronger than cheek skin. | Blocky or blurred patches, as if pasted on. | Head b5 passed every other skin check and looked bad here (owyn-9ah.90). |
| `skin.periocular.chroma`<br>**blocks** | at most 4 (±0.025) | How abruptly the colour changes: the strongest 5 % of colour steps, per mm. | Coloured blocks and bleeding, like a badly compressed picture. |  |
| `skin.periocular.outlier`<br>**blocks** | at most 0.05 (±0.0023) | Share of the area whose colour is far from the region's typical colour (more than 10 in lightness or 5 in colour). | Spots of the wrong colour. |  |
| `skin.perioral.block`<br>**blocks** | at most 0.05 (±0.0013) | Share of the skin around the mouth where the finest detail (under 0.6 mm) is missing (less than 0.4x the cheek's: flat fill, blur) or far too strong (over 2.5x: hair painted in, hard patch edges). 0 = none, 0.1 = a tenth of the area. | Blocky or blurred patches, as if pasted on. | Head b5 passed every other skin check and looked bad here (owyn-9ah.90). |
| `skin.perioral.chroma`<br>**blocks** | at most 4 (±0.012) | How abruptly the colour changes: the strongest 5 % of colour steps, per mm. | Coloured blocks and bleeding, like a badly compressed picture. |  |
| `skin.perioral.outlier`<br>**blocks** | at most 0.05 (±0.0005) | Share of the area whose colour is far from the region's typical colour (more than 10 in lightness or 5 in colour). | Spots of the wrong colour. |  |
| `skin.lips.block`<br>**blocks** | at most 0.15 (±0.0048) | Share of the lips where the finest detail (under 0.6 mm) is missing (less than 0.4x the cheek's: flat fill, blur) or far too strong (over 2.5x: hair painted in, hard patch edges). 0 = none, 0.1 = a tenth of the area. Strong detail only counts beyond the strongest of his own photos, because real lid folds and lip lines are much stronger than cheek skin. | Blocky or blurred patches, as if pasted on. | Head b5 passed every other skin check and looked bad here (owyn-9ah.90). |
| `skin.lips.chroma`<br>**blocks** | at most 5.5 (±0.08) | How abruptly the colour changes: the strongest 5 % of colour steps, per mm. | Coloured blocks and bleeding, like a badly compressed picture. | Lips are allowed more (real lip lines). |
| `skin.lips.outlier`<br>**blocks** | at most 0.05 (±0.0036) | Share of the lips that is lighter or less red than the rest of the lips by a clear margin (darker toward the seam is normal). | Spots of the wrong colour. |  |
| `skin.lips.bare`<br>**blocks** | at most 0.1 (±0.0057) | Share of the lips that is not redder than the cheek (skin or beard colour smeared onto the lip). | Lips that look partly skin-coloured or have no clear shape. |  |

### Skin: is it his skin?

The unlit base colour of the eye and mouth close-ups against the front photos (within 15 degrees), moved onto each other by landmarks and local matching, at 0.15 mm per pixel. Each image's detail is divided by its own cheek's, so blur, noise and exposure largely cancel. For `detail`, **0 = as strong as in his photos, below 0 = too smooth, above 0 = too rough**. Where hair covers the skin in the photos (lids, lip border, mouth corners) the target is the photos' least hairy quarter.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `skin.lids.detail`<br>**blocks** | -0.6 to 0.6 (±0.037) | Strength of 0.35-2.8 mm detail on the upper lids, relative to the cheek, log2 against the photos. | Too smooth: plastic lids. Too rough: crusty lids. | His photos differ a lot among themselves here, so only large faults show. |
| `skin.underEye.detail`<br>**blocks** | -0.6 to 0.6 (±0.029) | Strength of 0.35-2.8 mm detail under the eyes, relative to the cheek, log2 against the photos. | Too smooth: an airbrushed, generated look. |  |
| `skin.crowsFeet.detail`<br>**blocks** | -0.6 to 0.6 (±0.038) | Strength of 0.35-2.8 mm detail at the outer eye corners (crow's feet), relative to the cheek, log2 against the photos. | Missing lines make him look younger and not like himself. | His photos differ a lot among themselves here, so only large faults show. |
| `skin.canthus.detail`<br>**blocks** | -0.6 to 0.6 (±0.025) | Strength of 0.35-2.8 mm detail at the inner eye corners, relative to the cheek, log2 against the photos. | Smeared inner corners; the eyes look pasted in. |  |
| `skin.corners.detail`<br>**blocks** | -0.6 to 0.6 (±0.027) | Strength of 0.35-2.8 mm detail at the mouth corners, relative to the cheek, log2 against the photos. | Mushy or harsh mouth corners. |  |
| `skin.lips.detail` | -0.6 to 0.6 (±0.044) | Strength of 0.35-2.8 mm detail on the lips, relative to the cheek, log2 against the photos. | Smooth, glossy-looking or cracked lips. | Advisory: the photos disagree too much on the lips to block. |
| `skin.lipBorder.detail` | -0.6 to 0.6 (±0.034) | Strength of 0.35-2.8 mm detail along the lip border, relative to the cheek, log2 against the photos. | A soft or drawn-on lip edge. | Advisory: the photos disagree too much on the lips to block. |
| `skin.underBeard.detail` | -0.6 to 0.6 (±0.063) | Philtrum and chin: detail relative to his cheek (log2; the lower of the two). The beard hides this skin in every photo, so it only has to be as detailed as the cheek. | A smooth patch showing through a thin beard. | Advisory, and there is no photo of this skin to compare with. |
| `skin.eyes.even`<br>**blocks** | at least -0.6 (±0.043) | Under the eyes, crow's feet and inner corners: how unevenly the detail is laid out, against the photos (log2). Below 0 = spread more evenly than real skin. | Computer-generated noise: the right amount of grain, but the same everywhere. | Some candidate heads sit right at the limit (b13 fails some runs). |
| `skin.eyes.match`<br>**blocks** | at least 0.4 (±0.022) | Around the eyes: whether folds and marks are where his are (correlation of 1.2-3 mm structure with the photos, 1 = identical). The photo the head matches best is left out, so copying one photo does not count. | Skin that is plausible but not his. | Real photos of him score about 0.52 with each other and a mirrored face 0.39, so the margin is small. |
| `skin.canthus.match`<br>**blocks** | at least 0.6 (±0.029) | The same, for the inner eye corners. | The one spot where the detail alone says "that is Owyn". | His photos score 0.78 among themselves and 0.40 mirrored: the clearest of the match checks. |

### Beard

Mostly measured on clay renders (plain grey skin, synthetic hair), so they describe the shape and structure of the beard, not its colour.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `beard.strands`<br>**blocks** | at least 0.45 (±0.033) | Whether hairs on the chin share a direction, seen from the front (1 = parallel strands, about 0.2-0.3 = speckle or felt). | The beard looks painted on or like felt. |  |
| `beard.contrast`<br>**blocks** | -0.4 to 0.6 (±0.065) | Light-dark contrast of the beard on chin and jaw at 0.35-1.4 mm, against the photos (log2; below 0 = flatter than the photos). | A flat beard with no separate hairs. |  |
| `beard.height` | at least 0.7 (±0.099) | How far the beard stands off the skin, in mm, found from how much it shifts against the skin when the head turns 6 degrees. | A skin-tight beard reads about 0: paint, not hair. | Advisory while you wear it short (owyn-9ah.106): your own beard only reads about 1 mm, far under the old 3 mm limit. |
| `beard.outline` | at least 0.3 (±0.097) | Roughness of the chin outline seen from the side, in mm. | A perfectly smooth outline looks like a painted shape. |  |
| `beard.edgeWidth` | 4 to 15 (±0.16) | How wide the fade from bare cheek to beard is, in mm (10 % to 90 % hair). | Too narrow: a hard stencil edge. Too wide: a smudge. |  |
| `beard.edgeSpecks`<br>**blocks** | at most 30 (±0.69) | Tiny isolated dots (under 0.15 mm²) in that fade, per cm². | A dithered, speckled, pixel-noise edge. |  |
| `beard.edgeJag` | at most 1.5 (±0.07) | How jagged the cheek edge is, as the typical distance from its own 10 mm average, in mm; read from 5 mm past the mouth corner. | Saw teeth along the edge, following the mesh triangles. | It follows beard density: a sparser beard reads as more jagged without any geometry fault (DECISIONS, 2026-12-25). |
| `beard.contactShadow` | at least 0.5 (±0.013) | How much the beard darkens the skin within 3 mm of it under the site's lights (lightness units). | A beard that seems to float above the face. | Shade stronger than about 3 counts as hair, so high values are out of reach (owyn-9ah.96). |
| `beard.coverage` | at most 0.2 (±0.011) | Where there is beard: difference in the share of hair in moustache, chin, jaw and cheek patches, render against photos (0 = same). | Too full or too patchy compared with you. | Grey and light hairs are not counted as beard, so your grey setting moves it. Not the same number as the CI smoke's `beard.coverage`. |

### Hair

Clay renders of the front and both three-quarter views, with and without hair; the pixels that differ are hair.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `hair.scalpGap` | at most 15 (±32) | The largest patch of scalp with almost no hair within 1 mm, front view, in mm². | A visible bald spot. | **Unreliable:** it counts forehead skin between the fringe hairs (owyn-9ah.86) and moves by about 32 mm² between equal heads (more than its limit). On the current live head (58 mm², a fail) the gap is where the hair cards end at the shorter hair length (likeness-tests.md, Noise). |
| `hair.sideburn` | at most 0.25 (±0) | Along a line from the temple down past the ear: how deep the thinnest point is compared with the typical hair cover (0 = even, 1 = bare skin across). The worse of the two sides. | A bare band between the hair and the beard. | The measure was changed on 2026-12-25 (owyn-9ah.96); older values do not compare. |

### Eyes, mouth and shape

Landmarks on the renders against landmarks on the photos, and the open mouth rendered against a magenta background.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `eyes.aperture` | at most 0.15 (±0.011) | How open the eyes are (lid gap over eye width), difference from the photos. Photos where you blink are skipped. | Staring or sleepy eyes. |  |
| `eyes.lidEdge` | at most 0.3 (±0.23) | How much harder the line across the upper lid is than in the photos (log2; 0 = no harder). | A drawn-on eyeliner line. | Noisy: it moves by 0.23 between equal heads, close to its limit of 0.3. |
| `mouth.hole`<br>**blocks** | at most 10 (±0) | Open the mouth (half jaw, "aa", "O"), look from 8 angles against magenta, and count magenta pixels seen *through* the head (the worst state). | You can see the background through the back of the mouth. |  |
| `mouth.innerLift` | at most 3 (±0) | How much lighter the inside of the open mouth is than the lips (lightness units). | Skin-coloured inner lips or a glowing mouth. |  |
| `shape.nme` | at most 0.08 (±0.002) | Average distance between face landmarks on the render and on the photos, after lining them up, as a share of the distance between the eyes. | Wrong proportions. | Coarse: it barely separates good heads (about 0.05-0.07), and landmarks are partly guessed on side views. |

### Overall impression (perceptual)

Each render is warped onto its photo so shape and expression drop out, exposure and white balance are matched, and a small neural network trained to judge picture similarity gives a distance (**lower is better**, 0 = identical). The limit is not a fixed number: it is the score that 80 % of pairs of his own photos stay under, so a render must look no more different from a photo than another photo of him would. Networks: LPIPS and DISTS with general image backbones; no face recognition.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `perc.lpips.skin` | at most the photo-against-photo score (±0.015) | LPIPS distance over forehead, cheeks, nose and under the eyes. | The skin does not look like a photo of you. |  |
| `perc.lpips.beard` | at most the photo-against-photo score (±0.011) | LPIPS distance over the lower face below the nose (lips excluded). | The beard does not look like yours. |  |
| `perc.lpips.eyes` | at most the photo-against-photo score (±0.0015) | LPIPS distance around both eyes. | The eye area does not look like yours. |  |
| `perc.dists.face` | at most the photo-against-photo score (±0.0034) | DISTS distance of the whole face. | The overall look is off. |  |
| `perc.dists.beard` | at most the photo-against-photo score (±0.0083) | DISTS distance of a crop around mouth and chin. | The texture of the beard area is off. |  |
| `perc.dists.cheek` | at most the photo-against-photo score (±0.0036) | DISTS distance of a small crop on each visible cheek. | The cheek texture is off. |  |

### Overall colour (histograms)

The spread of colours in a region of the render against the same region of the photo, after matching exposure and white balance on the cheeks. Lower is better; the limit is again the photo-against-photo score.

| Check | Limit (noise) | What it measures | If it fails, you see | Weak spots and history |
| --- | --- | --- | --- | --- |
| `hist.cheek` | at most the photo-against-photo score (±0.019) | Colour spread of the cheeks. | Wrong or too uniform cheek colour. | Advisory, like all of these; a guard, not a goal. |
| `hist.jaw` | at most the photo-against-photo score (±0.52) | Colour spread of the jaw (mostly beard). | Wrong beard colour or grey mix. | The widest photo-against-photo spread of the three, so only large faults show. |
| `hist.moustache` | at most the photo-against-photo score (±0.34) | Colour spread of the moustache. | Wrong moustache colour. |  |
<!-- checks:end -->

## Publishing and the nightly job

**Publish gate** (`npm run head:publish`, [checklist](realism-loop.md#publish-checklist)): the only way
`public/models/head.glb` changes. It requires all of this:

- the full suite has measured that exact file with the current measuring code;
- every blocking check passes, and nothing that passes on the live head now fails beyond noise (or you waive it by name,
  with a reason, or override);
- file size, triangle count and all face shapes are within budget;
- your review bead is closed with "approved";
- lip sync, mouth holes and render cost in the CI smoke are no worse.

**Regression rule** for code changes that touch the head: compare the live head before and after; a drop of more than
twice the noise on a blocking check is a failure, on others a warning.

**Nightly job** ([details](realism-loop.md#the-nightly-job)): at 03:30 on the Mac, the full suite on the live head and
the candidates in `data/art/realism-heads.json`, only where a head or the measuring code changed. It writes a page in the
review page (`review/realism/index.html` on the share) showing what fails, what moved since the last run and how each
candidate compares with the live head. It never publishes, changes a head or pushes to git.

## The CI smoke

Runs on GitHub for every push and pull request (`tools/realism/smoke.ts`, job `realism`); the container image is not
published if it fails. It renders every head committed under `public/models` with **the skin texture removed**, in
headless Chrome with software graphics, using no photos and no secrets. The beard and hair measures are lighter versions
of the suite's, so they are **not the same numbers**: compare them only with their own baseline
(`data/art/realism-baseline.json`). Lip sync drives the head with recorded clips and measures the lips on the geometry
([targets](../architecture/lipsync-spec.md#4-evaluation)).

It is a change detector: a stored number need not meet the full suite's limit. Only a move in the bad direction beyond
the band fails; a good one is printed. It also fails on a page or shader error, a number that disappears, a head with no
baseline, or a head file that changed without its baseline being refreshed. If a change is meant to move a number,
refresh the baseline in the same commit and say why.

<!-- smoke:start -->
| Numbers | What they measure | The build fails when a number |
| --- | --- | --- |
| `beard.strandCoh`, `beard.front.strandCoh` | Do the beard hairs share a direction (cheek edges; chin from the front). Higher is better. | falls by more than 0.03 |
| `beard.relief.*`, `beard.front.relief.*` | Light-dark contrast inside the beard at fine (0.35-0.7 mm), pore (0.7-1.4) and mid (1.4-2.8) sizes. Falling = flatter beard. | falls by more than 0.1 or 15 % (the larger) |
| `beard.coverage` | Share of the beard area that is hair (not an error against photos, unlike the checklist's number of the same name). | moves either way by more than 0.04 |
| `beard.lumVsClay` | How much darker the beard is than the bare clay behind it. | recorded only |
| `beard.edgeWidthMm`, `beard.edgeSpecks`, `beard.edgeJagMm` | The cheek edge: width of the fade (mm), dots per cm², saw teeth (mm). | `edgeWidthMm`: moves either way by more than 0.4 or 10 % (the larger); `edgeSpecks`: rises by more than 4 or 10 % (the larger); `edgeJagMm`: rises by more than 0.05 or 10 % (the larger) |
| `beard.contactShadowDL` | Shadow the beard casts on the skin beside it, site lights. | falls by more than 0.05 |
| `beard.parallax.heightMm`, `.lock` | Apparent height of the beard in a 6 degree turn (mm); `lock` = share of patches that could be matched. | `parallax.heightMm`: falls by more than 0.5; `parallax.lock`: recorded only |
| `beard.profile.*`, `beard.below.*` | Chin outline from the side and from below: how far the beard stands out (mm) and how rough the outline is. | `profile.thickMm`: moves either way by more than 0.4; `profile.roughMm`: falls by more than 0.03 or 15 % (the larger) |
| `hairqa.*.coverage` | Share of the scalp and beard area covered by hair, front view. | moves either way by more than 0.04 |
| `hairqa.*.gapMm2` | Largest bald patch (mm²). The scalp one includes forehead skin in the fringe (owyn-9ah.86). | rises by more than 8 |
| `hairqa.*.cv2`, `.cv5`, `.cv15` | How uneven the cover is at 2, 5 and 15 mm (0 = perfectly even). | recorded only |
| `hairqa.*.hiRatio`, `.hiFrac2x`, `.peakMean`, `.sparkle` | Highlights in the hair: how bright the brightest parts are, and isolated glittering specks per cm² (`sparkle`). | `scalp.hiRatio`, `scalp.hiFrac2x`, `scalp.peakMean`, `beard.hiRatio`, `beard.hiFrac2x`, `beard.peakMean`: recorded only; `scalp.sparkle`, `beard.sparkle`: rises by more than 0.5 or 25 % (the larger) |
| `hairqa.sideburn*` | Cover along each sideburn line: average, deepest dip and number of gaps. | `sideburnR.mean`, `sideburnL.mean`: falls by more than 0.05; `sideburnR.dip`, `sideburnL.dip`: rises by more than 0.25; `sideburnR.gaps`, `sideburnL.gaps`: recorded only |
| `mouth.*.holePx` | Background seen through the open mouth, in pixels, for half-open jaw, "aa" and "O". | rises by more than 6 |
| `lipsync.closure p/b/m closed %`, `closure centre *` | Do the lips shut on P, B and M, and on time (error in ms from the middle of the sound). | `closure p/b/m closed %`, `closure centre within 25 ms %`: falls by more than 3; `closure centre \|err\| ms`: rises by more than 3 |
| `lipsync.f/v *` | F and V: lower lip tucked to the upper teeth long enough to see; distance to the teeth and teeth shown (mm). | `f/v tucked, seen >= 60 ms %`: falls by more than 3; `f/v incisors to lip mm (mid-phone)`: rises by more than 0.3; `f/v upper teeth shown mm`: falls by more than 0.3; `f/v any lip vertex within 2 mm % (old)`: recorded only |
| `lipsync.ch/sh*` | CH, SH, ZH, JH: lips flared into a square shape; how far the jaw drops. | `ch/sh/zh/jh flared %`: falls by more than 3; `ch/sh squareness`: falls by more than 0.05; `ch/sh jaw mm`: recorded only |
| `lipsync.rounded *` | O and OO sounds: mouth narrows (% of resting width) and pushes forward (mm). | `rounded width % of neutral`: rises by more than 2; `rounded protrusion mm`: falls by more than 0.3 |
| `lipsync.aperture *`, `jaw r`, `clips with \|lag\| <= 20 ms %` | Does the mouth open in step with the loudness of the sound (`r`: 1 = perfectly in step) and without delay (lag, ms). | `aperture r`, `jaw r`: falls by more than 0.03; `aperture lag ms (mean)`: recorded only; `aperture \|lag\| ms`: rises by more than 3; `clips with \|lag\| <= 20 ms %`: falls by more than 3 |
| `lipsync.stressed/unstressed *` | Stressed vowels open the mouth more than unstressed ones (ratio). | falls by more than 0.05 |
| `lipsync.jaw velocity violations /s`, `jaw jerk rms m/s3` | Smoothness: impossibly fast jaw moves per second, and how abrupt the movement is. | `jaw velocity violations /s`: rises by more than 0.1; `jaw jerk rms m/s3`: rises by more than 1 or 10 % (the larger) |
| `lipsync.silent aperture`, `same-phoneme peak spread`, `lip asymmetry` | Mouth open during silence, variation between repeats of one sound (not p/b/m), left-right difference (all %). | rises by more than 1 or 10 % (the larger) |
| `lipsync.tokens *` | How many sounds of each kind were tested. Recorded only. | recorded only |
| `render.calls`, `render.triangles` | Draw cost of one frame on the clay head with hair. | rises by more than 2 % |
| `render.shaderErrors` | Page or graphics shader errors while rendering and while loading the real client. None allowed. | rises at all |
| `render.fps` | Frame rate of the real client with software graphics on the CI runner. Only a floor (0.2): it says "not frozen", not "fast on a phone". | below 0.2 |
<!-- smoke:end -->

## Running them

```sh
npm run art:check-pc                        # is the share mounted?
npm run realism:full                        # full suite: the live head and the candidates
npm run realism:full -- --head b13          # one head
npx tsx tools/likeness/checklist.ts <run id> [<run id> ...]   # print the pass/fail table; exit 1 if a blocking check fails
npm run realism:smoke                       # the CI check, locally
npm run realism:baseline                    # accept the current CI numbers as the new baseline
```

One full run takes 8-12 minutes on the Mac. In the printed table, bold ids block, `✗` marks a fail and `~` a verdict
within the noise; heads are columns, so you can read a candidate beside the live head. On the nightly page, look first
at "Blocking", then "Against the live head". `npm run head:publish -- <head> --bead <id> --dry-run` lists everything that
stands between a head and the site.
