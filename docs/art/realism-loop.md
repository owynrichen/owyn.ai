# Realism loop: measure, compare, iterate until it looks real

Last reviewed: 2027-01-02

Spec for owyn-9ah.61. Owyn, 2026-12-24: "the textures of b2 and b3 are terrible and the beard looks painted on still in
all 3 ... establish a quality pass and a comparison pass against the pictures, and draft a spec for how to build an AI
loop to iterate on it until things look real, what data is needed to compare against, and how to automate tests to ensure
realism is maintained."

What each check measures, in plain words: [realism-checks.md](realism-checks.md).

**Built:** the quality pass, the comparison pass and the checklist (`--realism` in the likeness suite), the CI smoke,
[the nightly job](#the-nightly-job), [the loop runner](#running-the-loop), the blind rating sheet and
[the publish gate](#publish-checklist). **Specified only:** the local judge and the captures. Metric definitions live in
[likeness-tests.md](likeness-tests.md#realism-real); the beard rebuild itself is owyn-9ah.62.

```sh
npm run art:likeness-test -- --glb public/models/<id>.glb --label <id> --shading v2 --realism --gpu --no-temporal
npx tsx tools/likeness/checklist.ts <run id> [<run id> ...]     # pass/fail table; repeats of one head are averaged
npm run realism:full                                            # the suite on the live head and the candidates, with history
npm run realism:loop -- --head <name>                           # tune knobs, stop for Owyn
npm run head:publish -- <head> --bead <id>                      # the only way head.glb changes
```

## Findings (current main, after the beard unit fix)

All result tables below were made before the suite's 2026-12-25 fixes ([noise](likeness-tests.md#noise)); current numbers are on the
nightly's page. With the fixed suite b10 and b11 fail two blocking checks each: `skin.eyes.even` (-0.65 and -0.62, limit -0.6), and one at its
limit (b10 `skin.canthus.detail` -0.60, b11 `skin.pores` -0.40). a9 fails ten. **b12 passes them all** ([pipeline](pipeline.md)). `beard.height` is
advisory since 2026-12-25, while Owyn wears it short (owyn-9ah.106).

Runs `real2-{a9,a10,b2,b3}-n1` on the share, 2026-12-24, client at e526711. ✗ = fails; ~ = the limit is within the
check's noise, so the verdict could flip.

| Check | Limit | Noise | a9 | a10 | b2 | b3 |
| --- | --- | --- | --- | --- | --- | --- |
| **`skin.pores`** skin detail 0.35-1.4 mm vs photos (log2; < 0 = too smooth) | ≥ -0.4, ≤ 0.5 | 0.07 | -0.29 | -0.26 | ✗ -0.69 | ✗ -0.62 |
| `skin.modelling` skin L* variation 1.4-5.6 mm vs photos (log2) | ≥ -0.6, ≤ 0.6 | 0.12 | 0.12 | 0.17 | -0.51 ~ | -0.40 |
| **`skin.redBlotch`** redness mottling (a*) 1.4-5.6 mm vs photos (log2) | ≥ -0.6, ≤ 0.4 | 0.054 | -0.23 | -0.18 | 0.26 | 0.23 |
| **`skin.saturation`** cheek C*/L* vs photos (log2; > 0 = too saturated) | ≥ -0.3, ≤ 0.3 | 0.22 | -0.01 | 0.21 ~ | ✗ 0.79 | ✗ 0.73 |
| `skin.regionTone` largest a*/b* offset of forehead, nose, under-eye against the cheek, vs photos | ≤ 4 | 0.52 | 1.77 | 1.42 | 3.34 | 3.86 ~ |
| `skin.bakedShade` shading left in the base colour (5-95 % ratio) | ≤ 1.25 | 0.011 | ✗ 1.51 | ✗ 1.53 | ✗ 1.41 | ✗ 1.41 |
| `skin.asymmetry` left-right difference of the base colour (dE, 4 mm blur) | ≤ 2.5 | 0.043 | ✗ 2.87 | ✗ 2.87 | ✗ 3.14 | ✗ 3.10 |
| `skin.seams` steepest base-colour gradients on bare skin (p99, dE/mm) | ≤ 4.6 | 0.33 | 4.30 ~ | 3.97 | 4.32 ~ | 4.25 |
| **`beard.strands`** strand coherence, chin from the front | ≥ 0.45 | 0.013 | ✗ 0.43 | ✗ 0.44 ~ | ✗ 0.32 | ✗ 0.31 |
| **`beard.contrast`** beard L* contrast 0.35-1.4 mm, chin and jaw, vs photos (log2; < 0 = flat) | ≥ -0.4, ≤ 0.6 | 0.052 | ✗ -0.74 | ✗ -0.72 | ✗ -0.86 | ✗ -0.81 |
| **`beard.height`** apparent height under a 6 deg turn (mm) | ≥ 3 | 0.26 | ✗ 2.16 | ✗ 1.91 | ✗ 1.98 | ✗ 2.01 |
| `beard.outline` chin outline roughness in profile (mm) | ≥ 0.3 | 0.013 | ✗ 0.13 | ✗ 0.14 | ✗ 0.13 | ✗ 0.13 |
| `beard.edgeWidth` cheek-edge transition (mm) | ≥ 4, ≤ 15 | 0.16 | 8.60 | 8.44 | 7.89 | 7.93 |
| **`beard.edgeSpecks`** specks in the edge transition (per cm2) | ≤ 30 | 1.5 | ✗ 515 | ✗ 516 | ✗ 205 | ✗ 206 |
| `beard.edgeJag` cheek-edge teeth (mm RMS) | ≤ 1.5 | 0.01 | 0.48 | 0.49 | ✗ 3.67 | ✗ 3.68 |
| `beard.contactShadow` beard darkens the skin beside it (L*, site light) | ≥ 1 | 0.01 | ✗ 0.02 | ✗ 0.03 | ✗ 0.02 | ✗ 0.03 |
| `beard.coverage` coverage error vs photos | ≤ 0.15 | 0.023 | ✗ 0.16 ~ | ✗ 0.17 ~ | ✗ 0.24 | ✗ 0.26 |
| `hair.scalpGap` largest scalp gap (mm2) | ≤ 15 | 4.1 | ✗ 19 | ✗ 15 ~ | 2.14 | 2.75 |
| `hair.sideburn` sideburn coverage dip (worse side) | ≤ 0.25 | 0.27 | ✗ 1.00 | ✗ 1.00 | ✗ 0.73 | ✗ 1.00 |
| `eyes.aperture` eye opening error | ≤ 0.15 | 0.035 | 0.07 | 0.10 | 0.08 | 0.12 ~ |
| `eyes.lidEdge` lid edge harder than the photos (log2) | ≤ 0.3 | 0.07 | 0.10 | 0.07 | 0.15 | 0.22 |
| **`mouth.hole`** background through the open mouth (px) | ≤ 10 | - | ✗ 13 | 6.00 | ✗ 28 | ✗ 20 |
| `mouth.innerLift` mouth interior lighter than the lips (L*) | ≤ 3 | - | 0.00 | 0.00 | 0.00 | 0.00 |
| `shape.nme` landmark error | ≤ 0.08 | 0.02 | 0.05 | 0.07 ~ | 0.05 | 0.05 |
| `perc.lpips.skin` vs photo-against-photo (median 0.25) | ≤ 0.375 | 0.0047 | 0.27 | 0.27 | ✗ 0.41 | ✗ 0.41 |
| `perc.lpips.beard` vs photo-against-photo (median 0.46) | ≤ 0.563 | 0.0068 | ✗ 0.67 | ✗ 0.67 | ✗ 0.67 | ✗ 0.67 |
| `perc.lpips.eyes` vs photo-against-photo (median 0.38) | ≤ 0.389 | 0.0085 | 0.35 | 0.35 | ✗ 0.40 | ✗ 0.41 |
| `perc.dists.face` vs photo-against-photo (median 0.21) | ≤ 0.23 | 0.003 | ✗ 0.24 | ✗ 0.24 | ✗ 0.25 | ✗ 0.25 |
| `perc.dists.beard` vs photo-against-photo (median 0.25) | ≤ 0.274 | 0.0082 | ✗ 0.28 | ✗ 0.29 | ✗ 0.30 | ✗ 0.30 |
| `perc.dists.cheek` vs photo-against-photo (median 0.22) | ≤ 0.236 | 0.025 | 0.18 | 0.18 | 0.23 ~ | ✗ 0.25 ~ |
| `hist.cheek` vs photo-against-photo (median 1.28) | ≤ 1.692 | 0.55 | 1.22 ~ | 1.12 | ✗ 1.91 ~ | 1.36 ~ |
| `hist.jaw` vs photo-against-photo (median 2.82) | ≤ 6.848 | 1.5 | 5.98 ~ | 5.77 ~ | 5.32 | 6.79 ~ |
| `hist.moustache` vs photo-against-photo (median 3.74) | ≤ 6.704 | 0.56 | 3.88 | 4.44 | 4.72 | 4.27 |

Totals: a9 passes 18 of 33 (5 blocking failures), a10 19 (4), b2 13 (7), b3 13 (7). No head passes.

### Why the b2/b3 skin looks wrong

It is the texture, not the geometry or the client. b2's geometry with a9's skin image (run `real2-b2a9skin-n1`) passes
what b2 fails:

| | a9 | b2 | b2 with a9's skin |
| --- | --- | --- | --- |
| Detail 0.35-1.4 mm vs photos (log2) | -0.29 | **-0.69** | -0.20 |
| Cheek saturation vs photos (log2) | -0.01 | **0.79** | 0.06 |
| LPIPS skin (limit 0.375) | 0.27 | **0.41** | 0.29 |

1. **Too saturated.** Cheek colour relative to lightness is about 1.7x the photos (base-colour C* 25.5; a9 16.3), and the
   rendered cheek is 19 L* darker than in the photos (a9 11).
2. **Patchy.** Red cheeks beside a pale forehead: forehead minus cheek is -6.1 a* / -6.3 b* in b2's base colour, -1.7 /
   -1.8 in a9's. Nose redness mottling at 2.8-5.6 mm is 1.04 a* against 0.33.
3. **Too little detail.** Detail at 0.35-1.4 mm is about 0.6x the photos; the finest nose detail about 0.4x (log2 -1.28;
   a9 -0.28). The scan holds about 2.5 texels/mm, heavily compressed (1.13 bit/px), stretched to 7.9 texels/mm.

**Fixed in b5** (owyn-9ah.64, [pipeline.md](pipeline.md#head-owyn-b5-skin-2026-12-24)): see [the b5 result](#b5-result).

Ruled out: hard seams (gradient p99 4.32 against a9's 4.30) and the client's procedural detail maps (switching them off
moves cheek fine detail from -0.77 to -0.63 but the nose from -1.28 to -1.44, and LPIPS skin from 0.41 to 0.44). Shading
baked into the base colour is a separate fault of every head (1.41-1.53, limit 1.25).

### b5 result

Runs `beardfinal-a9`, `beardfinal-a10`, `b5-base-b4` and `b5-final` (2026-12-24, client with the strand beard, so the
numbers differ from the first table). ✗ = fails.

| Check | a9 | a10 | b4 | b5 |
| --- | --- | --- | --- | --- |
| **`skin.pores`** | ✗ -0.40 | -0.38 | ✗ -0.74 | -0.33 |
| `skin.modelling` | 0.00 | -0.05 | -0.53 | -0.36 |
| **`skin.redBlotch`** | -0.15 | -0.20 | 0.14 | -0.42 |
| **`skin.saturation`** | 0.18 | 0.18 | ✗ 0.88 | 0.10 |
| `skin.regionTone` | 1.65 | 1.93 | 3.08 | 1.39 |
| `skin.bakedShade` | ✗ 1.54 | ✗ 1.50 | ✗ 1.43 | 1.22 |
| `skin.asymmetry` | ✗ 2.54 | ✗ 2.58 | ✗ 3.13 | 1.27 |
| `skin.seams` | 4.09 | 3.70 | 4.34 | 2.88 |
| `perc.lpips.skin` | 0.25 | 0.25 | 0.35 | 0.23 |
| **`beard.contrast`** | -0.32 | -0.35 | ✗ -0.54 | ✗ -0.53 |
| Passed of 33 (blocking failures) | 25 (1) | 26 (0) | 22 (3) | 26 (1) |

b5 is the first head to pass every skin check. What it still fails is what b4 fails too: beard contrast, coverage, edge width
and contact shadow, scalp gaps, sideburns, and eye aperture (0.17, within its noise of the limit). Those depend on hair and
lids, which b5 didn't change. Its weakest skin area is the nose: variation at 1.4-5.6 mm is about half the photos'.

### b6 result

Owyn on b5: "the texture around my eyes and mouth looks terrible, blocky patches and weird colours". b5 had passed every skin
check because none of them looked there. New checks (owyn-9ah.90) measure the unlit base colour in close-ups of the eyes and
mouth; the causes and the repair are in [pipeline.md](pipeline.md#head-owyn-b6-skin-around-the-eyes-and-mouth-2026-12-24).
Runs `b6-a9`, `b6-a10`, `b6-b5`, `b6-final` (2026-12-24, client with strand brows and lashes). All of these checks block:

| Check | Limit | a9 | a10 | b5 | b6 |
| --- | --- | --- | --- | --- | --- |
| `skin.periocular.block` detail missing or too strong, share of area | ≤ 0.05 | ✗ 0.32 | ✗ 0.34 | ✗ 0.29 | 0.04 |
| `skin.periocular.chroma` colour steps, per mm | ≤ 4 | ✗ 6.11 | ✗ 6.10 | ✗ 4.88 | 2.30 |
| `skin.periocular.outlier` odd colours, share of area | ≤ 0.05 | ✗ 0.17 | ✗ 0.17 | ✗ 0.13 | 0.01 |
| `skin.perioral.block` | ≤ 0.05 | ✗ 0.82 | ✗ 0.80 | ✗ 0.29 | 0.04 ~ |
| `skin.perioral.chroma` | ≤ 4 | ✗ 5.30 | ✗ 4.76 | 2.08 | 2.79 |
| `skin.perioral.outlier` | ≤ 0.05 | ✗ 0.39 | ✗ 0.55 | 0.02 | 0.04 |
| `skin.lips.block` | ≤ 0.15 | ✗ 0.65 | ✗ 0.80 | ✗ 0.57 | 0.06 |
| `skin.lips.chroma` | ≤ 5.5 | ✗ 7.00 | ✗ 5.76 | ✗ 7.45 | 4.81 |
| `skin.lips.outlier` | ≤ 0.05 | 0.00 | 0.01 | 0.00 | 0.00 |
| `skin.lips.bare` lips no redder than the cheek (since owyn-9ah.116 inside the head's own lip border) | ≤ 0.1 | ✗ 0.72 | ✗ 0.91 | ✗ 0.31 | 0.00 |
| Passed of 43 (blocking failures) | | 26 (10) | 26 (10) | 27 (8) | 35 (1) |

- **Limits:** a9 and a10 carry the same photo patchwork, so they are no clean baseline. The limits sit between what clean
  cheek skin scores on all heads (block and outlier under 0.02, chroma 2.5) and what the bad regions score.
- **Landmark error:** landmarks on a render are off by up to 2-3 mm at the mouth, so the checks leave out a band along the lip
  border. A fault within about 2-3 mm of that border can be missed.
- b6 passes every skin check. Its one blocking failure is `beard.height` (2.0 mm, limit 3), which every head fails since the
  default beard was shortened. Eye aperture (0.19, limit 0.15) still fails, as on b5.

### b8 result

Owyn on b6 and b7: "less blocky, but now is a little too smooth and doesn't really look like me". The checklist had passed that
skin. Two reasons (owyn-9ah.94): nothing measured whether the skin was *his*, and `block` allowed almost no detail stronger than
plain cheek skin, while 23-54 % of the skin around his eyes in the photos is. The limit itself pushed b6 toward smooth.

New checks compare the unlit base colour with the three front photos, region by region (`detail.*` in
[likeness-tests.md](likeness-tests.md#realism-real)):

| Check | Limit | Photos among themselves | a9 | b5 | b6 | b7 | b8 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`skin.lids.detail`** | ±0.6 | -1.45 to 0.56 | ✗ 1.11 | 0.42 | ✗ -1.03 | ✗ -1.03 | -0.37 |
| **`skin.underEye.detail`** | ±0.6 | -0.13 to 0.08 | 0.33 | -0.05 | ✗ -1.13 | ✗ -1.12 | -0.12 |
| **`skin.crowsFeet.detail`** | ±0.6 | -1.29 to 1.18 | 0.24 | -0.39 | ✗ -1.70 | ✗ -1.73 | -0.36 |
| **`skin.canthus.detail`** | ±0.6 | -0.32 to 0.35 | 0.04 | -0.19 | ✗ -1.50 | ✗ -1.52 | -0.53 ~ |
| **`skin.corners.detail`** | ±0.6 | -0.26 to 0.23 | ✗ 0.75 | ✗ -0.87 | ✗ -1.49 | ✗ -1.42 | -0.45 |
| `skin.lips.detail` | ±0.6 | -1.10 to 0.95 | -0.04 | -0.20 | -0.60 ~ | ✗ -0.66 ~ | -0.46 ~ |
| `skin.lipBorder.detail` | ±0.6 | -1.05 to 1.44 | ✗ 0.90 ~ | 0.24 | ✗ -0.69 ~ | ✗ -0.73 ~ | -0.46 ~ |
| `skin.underBeard.detail` | ±0.6 | hidden by hair | ✗ 1.65 | -0.47 | -0.43 | -0.41 | -0.46 |
| **`skin.eyes.even`** | ≥ -0.6 | worst photo -0.32 | -0.13 | -0.14 | ✗ -1.06 | ✗ -1.16 | -0.50 |
| **`skin.eyes.match`** | ≥ 0.4 | 0.52 (mirrored 0.39) | 0.58 | 0.51 | ✗ 0.10 | ✗ 0.09 | 0.54 |
| **`skin.canthus.match`** | ≥ 0.6 | 0.78 (mirrored 0.40) | 0.82 | 0.82 | ✗ -0.31 | ✗ -0.29 | 0.79 |

Detail: 0 = as strong as in his photos, -1 = half. Runs `b6-*`, `detail-b7`, `detail-b8`.

- **Blur doesn't set the target.** Each photo's detail is divided by its own cheek's, so sharpness, noise and exposure cancel.
- **Match is scored without its best photo.** Every head is textured from one of the three, and must fit the other two as well as they
  fit each other. Against only the two photos b8 was not built from, the eye regions score 0.52 and 0.57 (its own source: 0.82).
- **How much of a likeness the photos can prove.** Two photos of him agree where folds are 1-6 mm wide, and hardly at all on
  pores. A photo's mirror image scores almost as well as the photo itself except at the inner eye corners, so only that
  region says "Owyn" by itself; the average over the eyes says "folds where real ones are". On the lips, lip border and mouth corners
  the photos don't agree better than their mirror images (0.2-0.4 both ways), so `match` is recorded there but isn't a check. b8 matches
  poorly at the mouth corners (about 0): that is Owyn's to judge.
- **Hair in the way.** On the lids, lip border and mouth corners the target is the photos' least hairy quarter. Philtrum and chin
  are covered completely, so they only have to be as detailed as his cheek.
- **`block` around the eyes and on the lips** now counts strong detail only beyond the strongest of his photos. Flat patches, colour
  steps and odd colours keep their limits; a9, a10 and b5 still fail.
- **Noise:** b6 and b7 have the same skin. Their detail scores differ by at most 0.07 and `lips.outlier` by 0.08, because the
  landmarks move.

b8 passes every skin check (45 of 54 checks; b7 34). Its one blocking failure is `beard.height`, as on every head. Against b7 the suite
also flags 11 metrics on lids, lip edge, hair and brows; geometry and hair are identical, so those come from the landmarks and the
stronger skin lines. `eyes.aperture` (0.15) sits on its limit; b5 and b6 scored 0.18-0.19.

### Why the beard still reads as painted

Baseline for the rebuild (owyn-9ah.62). Clay renders of b2 show the same: flat felt-like shells, dithered triangular
edges, a square chin patch and a thin moustache.

| | a9 | a10 | b2 | b3 | Target |
| --- | --- | --- | --- | --- | --- |
| Strands share a direction, chin from the front | 0.43 | 0.44 | 0.32 | 0.31 | ≥ 0.45 (photo median 0.52) |
| Light-dark contrast vs photos (log2) | -0.74 | -0.72 | -0.86 | -0.81 | ≥ -0.4 |
| Apparent height in a 6° turn (built height) | 2.2 mm (4.5) | 1.9 mm (4.5) | 2.0 mm (8) | 2.0 mm (8) | ≥ 3 mm |
| Specks in the edge, per cm² | 515 | 516 | 205 | 206 | ≤ 30 |
| Edge teeth, RMS | 0.48 mm | 0.49 mm | 3.67 mm | 3.68 mm | ≤ 1.5 mm |
| Shadow on the skin beside it | 0.02 L* | 0.03 L* | 0.02 L* | 0.03 L* | ≥ 1 L* |

The added height of b2/b3 doesn't show from the front: depth has to come from separate strands that hide and shade each
other. Their edge teeth follow the mesh triangles.

### Comparison with the photos

- **Skin:** a9 and a10 score like another photo of Owyn (LPIPS 0.27; photo pairs 0.25 median, limit 0.375). b2 and b3
  don't (0.41).
- **Beard:** all four fail equally (LPIPS 0.67, limit 0.563).
- **Whole face:** all just outside the photo range (DISTS 0.24-0.25, limit 0.23).
- **Shape:** landmark error 0.046-0.075 with 0.02 noise, so it doesn't separate the heads.

**Caveats.** The photos have mixed, uncalibrated light, and only 4-7 are comparable per measure, so "too saturated" is
relative to them, not to measured skin. The geometry limits aren't calibrated to Owyn's eye yet.

## Privacy: who may look

Photos, the scan, the skin textures and every textured render show Owyn's face. Showing one to a hosted model sends his
face to that provider. Crops, blurred versions and skin patches of them count too.

| | (a) Local model on owned hardware | (b) Opt in to a named provider |
| --- | --- | --- |
| Who sees the face | nobody outside the house | the provider, under its retention terms |
| What it takes | an open-weight VLM on the art PC (8 GB) now, the 24 GB box later | Owyn's written opt-in in [DECISIONS](../DECISIONS.md): provider, model, account, terms, what may be sent, end date |
| Judge quality | weaker; must be calibrated against Owyn first | stronger, but published tests find no VLM that matches people on every attribute, so it needs the same calibration |
| Catches | none for privacy; shares the GPU with wiz-war | "zero retention" needs approval and has exceptions (below); a face can't be un-sent |

Terms checked 2026-12-24, re-check before any opt-in. OpenAI: zero retention needs prior approval; images its CSAM
classifier flags are kept for manual review regardless. Anthropic: zero retention is arranged per organisation; flagged
content can be kept up to 2 years; Claude Opus 5.6 (the model our coordinating agents run on) is a "covered model" with
30-day retention unless the organisation qualifies for an exemption. Our agents reach models through GitHub Copilot, so
an API agreement with a model vendor would not cover them.

**Recommendation: (a).** The metrics already separate a9 from b2, a local judge only has to rank pairs, and Owyn is the
final judge anyway. Revisit (b) only if the local judge fails calibration and Owyn's rating time becomes the bottleneck.
Decision: owyn-9ah.65. Until then nothing textured leaves owned hardware.

Fine for cloud models: clay renders, clay skin with the synthetic hair, metrics, and non-Owyn reference images whose
licence allows it.

Enforcement in the loop: the agent that proposes changes only receives JSON numbers and files named `*_clayhair`,
`*_claybald` or `*_normal`. Textured files stay in `work/` on the share; the judge process reads them and returns numbers.
The judge binds to localhost and has no cloud fallback: if it is down, the round runs on metrics alone.

## The loop

```mermaid
flowchart LR
  K[Knobs<br/>texture, client shading, Blender build] --> B[Build candidate]
  B --> R[Render<br/>fixed views + photo poses,<br/>neutral and site light]
  R --> M[Metrics<br/>realism.py, hairqa, suite]
  R --> V[Local VLM judge<br/>pairwise, textured, on owned hardware]
  M --> G{Guardrails}
  V --> G
  G -->|better beyond noise,<br/>no regression| A[Accept: new best]
  G -->|otherwise| X[Reject, log]
  A --> P[Agent proposes the next change<br/>numbers + clay images only]
  X --> P
  P --> K
  A -->|checkpoint| O[Owyn: blind A/B sheet]
  O -->|ratings| C[Recalibrate limits and judge]
  C --> G
```

1. **Generate.** Every knob sits in one registry: name, range, default, layer, and which checks it should move. Cheapest
   layer first:

   | Layer | Knobs (first set) | Rebuild |
   | --- | --- | --- |
   | Client shading | skin roughness, detail strength and scale, sheen; beard and lash length, density, colour | none |
   | Texture post-process | detail, relief and mottling gain, chroma gain, evenness of region tone, de-light strength | one image in the GLB |
   | Blender build | beard edge softness, sideburn and crown density, hair length | full build through blendermcp |

2. **Render.** The fixed views (`FIXED_VIEWS` in `tools/likeness/realism-run.ts`: front, 3/4 both sides, both profiles,
   below the chin, close-ups of both beard edges, eyes and mouth), a 6° head turn for parallax, and each photo's pose.
   Two rigs: neutral (compared with photos) and the site's light.
3. **Score.** Checklist first, then the local judge on pairs, then Owyn at checkpoints.
4. **Propose.** One layer at a time:
   - *Coordinate descent* over the knobs of the failing check: about 3 values each, keep the best. Enough for 1-5 knobs.
   - *Bayesian optimisation* (Optuna, MIT) for 5-15 continuous knobs that interact. Objective: the sum of checklist
     shortfalls, each divided by its noise; blocking checks as constraints.
   - *Structural changes* by the agent when a knob hits its range or a check doesn't respond (new geometry, a new texture
     step). These go through a worktree and code review like any change.
5. **Accept** only if all of these hold:
   - the target check improves by more than twice its measured noise;
   - no passing check starts to fail, and no blocking check gets worse by more than twice its noise;
   - geometry budgets hold (triangles, GLB size, all shape keys);
   - the metrics it was *not* tuned on (perceptual scores, histograms) don't get worse. This is the guard against gaming
     one number;
   - a third of the photos are held out of tuning and agree at each checkpoint.
6. **Stop** for Owyn when all blocking checks pass, after 3 accepted changes, or after 10 rejected in a row. Never promote.

Each round writes one line of numbers: knobs, parent, metrics, verdict, reason.

### Running the loop

Built (owyn-9ah.72): `tools/realism/loop.ts` (runner), `loop-lib.ts` (decisions, no I/O), `knobs.ts` (registry),
`texture.py` (skin image), `propose.py` (Optuna).

```sh
npm run realism:loop -- --list                                  # every knob: range, step, the checks it should move
npm run realism:loop -- --head b10 --dry-run
npm run realism:loop -- --head b10 --layers shading,texture     # these layers are the default
npm run realism:loop -- --head b10 --knobs texture.detail,texture.relief --rounds 6 --hours 2
npm run realism:loop -- --head b10 --search bayes --rounds 20 --hours 6
npm run realism:loop -- --stop <session>                        # finish the running round, then stop
npm run realism:loop -- --resume <session> [--back]             # after Owyn's review; --back drops the candidate he saw
```

- **Shading knobs** go to the render page (`--look`, `SKIN_LOOK` in `src/skin.ts`); nothing is rebuilt. A value Owyn accepts
  is made the client's default by hand, like any code change.
- **Texture knobs** (`detail`, `relief`, `mottle`, `chroma`, `even`, `delight`, `eyes`: the lines around the eyes alone, and by hand only `lips`: the lines on the red of the lips, and `lidShade`: lightens far too dark skin round the eyes) change the skin image of the finished GLB and
  need its `.raw.glb` on the share (lossless image). Only the front of the face changes, fading to nothing at its border, so no
  seam appears. The start is encoded the same way, so the encoder isn't mistaken for a knob. Not a knob: the crossover
  between scan and photo, which only the texture build knows.
- **Build knobs** (`--layers build`) are never run by the loop. It prints the parameters and waits; an agent checks the art PC, builds
  through blendermcp and hands the GLB back with `--resume <session> --built <glb>`.
- **Owyn's own values** (length, density and colour of beard and lashes, which he set with the sliders) are only turned when
  named with `--knobs`.
- **Safeguards:** at most 30 rounds and 8 hours per start (default 10 and 3), one realism job at a time on the Mac, the acceptance
  rules above on two thirds of the photos, the other third checked before a candidate is proposed. It has no code path to
  `public/models`, git or the publish gate.
- **At a stop** with an accepted change it files a `review` bead for Owyn with a blind sheet of start against best, and
  refuses to go on until he closes it. The sheet, the candidate and `state.json` stay on the share (`review/realism-loop-<session>/`,
  `source/realism-loop/<session>/`). Renders of rejected rounds are deleted.
- **Numbers** go to `data/art/realism-loop.jsonl` (commit it).

## Quality checklist

Defined and unit-tested in `tools/likeness/checklist.ts`; that file is the source for the limits. **Bold** checks block
publishing. Where the limits come from:

- *Ratios to the photos* (log2; −1 = half) allow about what the photos differ by among themselves.
- *Perceptual and histogram scores* must be no worse than the worst fifth of **photo-against-photo** pairs: two real
  photos of Owyn, warped onto each other, score that badly just from light and camera.
- *Geometry limits* (height, edge specks, teeth, shadow) are engineering targets, checked on synthetic images with known
  answers (`tools/likeness/realism_test.py`). Owyn's ratings should move them.

**Set to Owyn's approved beard** (2026-12-25, owyn-9ah.96). The tables above show the limits of their day. These advisory
checks failed on the beard he chose (b12 with `HAIR_LOOK`), not on a fault:

| Check | Was | Now | b12 | What it still catches |
| --- | --- | --- | --- | --- |
| `beard.height` | ≥ 3 mm | ≥ 0.7 | 1.07 | a painted or skin-tight beard (about 0); his is 0.65 of the built length |
| `beard.contactShadow` | ≥ 1 L* | ≥ 0.5 | 0.68 | a beard that floats (0.02-0.03 on the painted ones); shade much past 3 L* counts as hair, so 1 was out of reach |
| `beard.coverage` | ≤ 0.15 | ≤ 0.2 | 0.17 | b2 and b3 (0.24, 0.26); the rest is his density and grey settings |

Two measures were wrong, and were fixed with their limits unchanged: `beard.edgeJag` read the step from the moustache down
to the cheek's edge at the mouth corner as a 10-18 mm tooth (it now starts 5 mm past the corner), and `hair.sideburn`
followed a line that ran over the ear and, below it, across the face (its lower part now goes straight down, and it takes the best hair within 6 mm to either side of it, so only skin
all the way across is a gap).

How it catches what Owyn saw:

| Complaint | Checks |
| --- | --- |
| Flat, painted beard | `beard.strands` (do hairs share a direction, seen from the front), `beard.contrast`, `beard.height` (parallax in a 6° turn), `beard.outline` |
| Dithered, speckled edge | `beard.edgeSpecks`, `beard.edgeJag` (teeth along mesh triangles), `beard.edgeWidth` |
| Beard floats on the face | `beard.contactShadow` |
| Blocky, oddly coloured eyes and mouth | `skin.periocular.*`, `skin.perioral.*`, `skin.lips.*` |
| Too smooth, not like him | `skin.<region>.detail`, `skin.eyes.even` (generated noise is spread too evenly), `skin.eyes.match`, `skin.canthus.match` |
| "Terrible" skin | `skin.pores`, `skin.saturation`, `skin.redBlotch`, `skin.regionTone`, `skin.bakedShade`, `perc.*`, `hist.*` |

## Data needed

| Have | Good for | Limit |
| --- | --- | --- |
| 14 casual photos, 9 usable | pose-matched comparison, strand and pore statistics | mixed light, no colour reference: absolute colour is unknown; one photo has very harsh light; only 4-7 comparable pairs |
| 1 Scaniverse scan | head shape | mesh edges ~4 mm; colour ~2.5 texels/mm, heavily compressed; eyes closed |
| Synthetic hair and eye textures | safe to show to any model | say nothing about Owyn |

Missing, in order of value:

1. **Controlled photo set with a colour chart** (A): the true skin colour, which nothing we have can give.
2. **Close-ups of skin, beard and hair with a scale** (B): targets for pores and strands.
3. **Higher-detail scan** (C): face shape below 4 mm.
4. **Short video** (D): motion and lip-sync.

### Capture instructions

Everything goes to `owyn.ai-assets/Capture/<date>/` on the share, by AirDrop to the Mac or direct copy. No shared albums,
no cloud apps. Sets A and C are replaced by the [texture photos](head-v2-capture.md#3-texture-photos) of the capture for the GNM head (no colour chart, polarisation or scan); B is still separate.

**A. Controlled photo set** (owyn-9ah.10). Needs: a colour chart (for example a Calibrite ColorChecker Passport), two
large diffuse lights or a north window plus a white board, a tripod, and for A2 polarising film for the light and a
polarising filter for the lens.

- Phone: rear 2x or 3x camera, 1.2-1.5 m away, ProRAW, flash off, exposure and focus locked (long-press), no filters.
- Hair and beard as they should look on the site. No glasses, no product, face dry and wiped. Neutral face, mouth
  closed, eyes open.
- **A1, diffuse light.** First frame: the chart held beside the cheek. Then turn on a stool, camera fixed: 0°, ±20°, ±45°,
  ±70°, ±90° (9 frames), the same 9 with the chin up 20°, 0° and ±45° with the chin down 20°. Two of each; chart again
  at the end. Lights must not move.
- **A2, cross-polarised** (removes shine, leaves true skin colour). Film over the light, filter on the lens, dark room.
  Turn the filter until the shine on the forehead disappears; chart frame, then 0°, ±45°, ±90°. Turn the filter 90° so
  the shine is strongest and repeat. The difference is the shine map.
- **Expressions**, A1 light, front: eyes closed, mouth open, wide smile with teeth.

**B. Close-ups** (with owyn-9ah.43). Rear camera at its closest sharp distance, A1 light, a ruler taped just beside the
area and in focus, square-on: forehead, both cheeks, nose, under-eye, lips; beard at the cheek edge (both sides), jaw,
chin, neck edge, moustache; hairline, temple and sideburn, crown. Two of each, plus the beard set again with one light
from the side, which shows its depth.

**C. Higher-detail scan** (owyn-9ah.74). Two attempts, keep the better:

- *Photogrammetry*: A1 light, sit still, hair under a tight cap for one pass and free for another. Someone walks around
  with the rear camera at 0.6 m: three rings (eye level, from above, from below), a photo every 10°, about 70 sharp
  photos per pass, over 70 % overlap. Reconstruct **on the Mac or art PC only** (Apple Object Capture, or Meshroom, MPL-2.0).
- *TrueDepth front camera*: a face-scan app that exports OBJ or PLY **locally**; slow turn from ear to ear, two passes.
  Published tests put such apps at roughly 0.4-1.6 mm error, so expect better shape, not pores.

**D. Video** (owyn-vwb.17 covers speech). Add 10 s in A1 light: slow turn left and right, nod, blink, smile.

### Non-Owyn references

For "does this look like skin at all": photos of other people, kept on the share, statistics only in git (owyn-9ah.76).

| Source | Licence | Use |
| --- | --- | --- |
| FFHQ, filtered by its per-image licence field to CC0, public domain, US government or CC BY | per image; the dataset packaging and metadata are CC BY-NC-SA 4.0 | non-commercial reference statistics. 1024 px faces are too coarse for pores: use the originals |
| Own photos of consenting friends, set A1 | written consent | best match: same camera and light |
| Paid scan stores (for example 3D Scan Store) | per product; read the terms on measurement and AI use first | real pore-level skin |
| Not usable: FaceScape, Digital Emily 2 | non-commercial research only | - |

Never use them to train face recognition, and never compute identity embeddings.

## Judges

### Local metrics

Fast, repeatable, and they say *what* is wrong. They can't tell when something is odd in a way nobody thought to measure.
LPIPS (BSD-2) and DISTS (MIT) with ImageNet backbones from torchvision; no face-recognition models. The perceptual scores
separate heads less than the direct texture statistics do, so they are guards, not goals.

### Local VLM judge

| Host | Model | Weights | Licence | Fit |
| --- | --- | --- | --- | --- |
| Art PC, 8 GB | **Qwen3-VL-8B-Instruct** Q4_K_M | 5.0 GB + 0.8 GB vision | Apache-2.0 | first choice; short context |
| Art PC, 8 GB | Gemma 4 E4B QAT Q4 | 5.2 GB + 1.0 GB vision | Apache-2.0 | second opinion |
| 24 GB box | **Gemma 4 26B A4B** QAT Q4 | 14.4 GB + 1.2 GB vision | Apache-2.0 | already the planned local LLM, so nothing extra to host |
| 24 GB box | Qwen3.8-27B Q4_K_M | 16.6 GB + 0.9 GB vision | Apache-2.0 | independent second judge |

Weights are file sizes on Hugging Face (2026-12-24); running memory is higher and unmeasured. Gemma 4 12B QAT (7.2 GB) is
too tight for the 2070. Serve with llama.cpp on localhost, never while ComfyUI or Blender is working.

Rubric, one question per call, always a **pair** at the same view and light, never a score out of 10:

1. Which face looks more like a photograph of a real person?
2. Which skin looks more real? Consider pores, colour variation, shine.
3. Which beard looks more like separate hairs with depth, rather than paint or felt?
4. Which edge between beard and skin looks more natural?
5. (With a photo as reference) Which looks more like the person in the reference?

Each pair is asked with the sides swapped; disagreement counts as a tie. Include control pairs with a known answer (a real
photo against a render, a head against its blurred copy, a head against itself). Failing the controls voids the session.

**Calibration.** On held-out pairs the judge must agree with Owyn at least 75 % of the time, and with itself at least 90 %
when sides are swapped. Report it per question: a judge can be good on beards and useless on skin. Below that it stays
off for that question. Recalibrate when the model, the rubric or the kind of head changes.

### Owyn's ratings

Built (owyn-9ah.66, `tools/rating/`): a blind A/B sheet opened from disk, no server and no network.

```sh
npm run rating:sheet -- --runs b4,b5,a11        # writes review/ratings/<session>/ on the share and refreshes the review index
npm run rating:sheet -- --runs b4,a11 --dry-run # which runs and how many pairs, writes nothing
npm run rating:import                           # after "Download answers": history, scores, agreement with the metrics
```

- **Heads:** `--runs` takes likeness run ids, or head names: the newest GPU, `v2`, all-features run of
  `head-owyn-<name>.glb`, preferring one with `--realism` renders (check the printed run ids). Runs that differ in
  shading or renderer are refused without `--allow-mixed`. Renders made with a different client can differ by more than
  the head, so use runs of the same client.
- **Views:** `--views front,q34,photos,open` (default the first three): the front, the two 3/4 views, each photo's pose
  and the open mouth, all under neutral light. Both sides of a pair come from the same file of each run. Photos
  themselves are not shown: Owyn is his own reference. There are no textured profiles or close-ups; click to zoom.
- **Pairs:** `--pairs 40`, spread evenly over the head combinations, sides random; about 15 % come back later with the
  sides swapped.
- **Questions** (`--topics`): looks more like you, more like a real person, skin, beard, beard edge, eyes. Answers: left
  or right, clearly or slightly, or can't tell. Keys 1-5 or arrows; answers are kept in the browser until downloaded.
- **Stored** in `data/art/realism-ratings.jsonl`, one line per session: run ids, head names and GLB sha256, view names,
  question, value -2..2 (> 0 prefers the second head) and the side it was on. No images. The session's mapping
  (`session.json`) and picture copies (neutral file names) stay on the share.
- **Results** (printed by the import over the whole history): a Bradley-Terry score per head and question ("clearly"
  counts as a win, "slightly" as three quarters), how often repeated pairs got the same choice, and for each checklist
  metric how often it prefers the head Owyn picked, where the two runs differ by more than twice its noise.
- When: once for calibration, at each loop checkpoint, and before any publish. Not every round. First session:
  owyn-9ah.67. His word beats every metric; when they disagree, the metric changes.

## Automation

| Where | What | Trigger | Photos |
| --- | --- | --- | --- |
| CI, today | checklist and metric unit tests in `npm test` | every push | no |
| CI ([CI smoke](#ci-smoke)) | every committed head in clay: beard structure, height and edge, coverage, sideburns, mouth holes, lip sync, shader errors, against stored baselines | every push and pull request | no |
| Mac with the share ([nightly job](#the-nightly-job)) | full `--realism` suite on the live head and the candidates | on demand; every night if a head or the measuring code changed | yes, local |
| Art PC (owyn-9ah.69) | VLM judge | loop rounds and checkpoints, only when `npm run art:check-pc` is clear | yes, local |

### The nightly job

Built (owyn-9ah.71): `tools/realism/full.ts`, `nightly.ts`, `report.ts`. It runs on the Mac, on its own graphics card, so it
never competes with wiz-war for the art PC.

```sh
npm run realism:full                        # heads in data/art/realism-heads.json
npm run realism:full -- --head b10,b8       # these heads
npm run realism:full -- --report            # no runs: bring the nightly's numbers into the repo and rewrite the page
npm run realism:nightly -- install          # launchd job at 03:30; also: now, status, uninstall
```

- **History:** one line of numbers per run in `review/realism/history.jsonl` on the share, copied into
  `data/art/realism-history.jsonl` by any run or `--report` in a normal checkout (commit it). The nightly never pushes.
- **Page:** `review/realism/index.html`, shown in the review page: per head what fails, what moved since its last run and
  against the live head. A change counts beyond twice the noise, a flipped verdict beyond once. Exit code 1 when a head got
  worse than its last run.
- **When it skips:** the head's sha256 and the measuring code are the same as in its last run. The code hash covers everything
  the render page imports, the suite's scripts, its photo list and the three.js version.
- **Its own checkout** of `main` in `~/.cache/owyn-ai/nightly`, cloned without credentials: macOS keeps background jobs out of
  `~/Documents`, and nobody's unfinished work gets measured. Candidates come from the share's `export/models`.
- **Share access:** macOS may ask once whether `node` may use files on a network volume, and again after a Node update. If nobody clicks
  Allow, the job stops after 5 minutes with a message in `~/.cache/owyn-ai/nightly.log`. Installed and tested on Owyn's Mac 2026-12-25.
- The last 3 runs per head keep their renders; older ones keep the numbers.

### CI smoke

Built (owyn-9ah.70, `tools/realism/`): the `realism` job in `.github/workflows/ci.yml` runs on every push to `main`
and every pull request, beside `check`; the image is published only when both pass. No photos, no Python, no share, no
secrets: Node, the runner's Chrome with SwiftShader, and what is committed.

```sh
npm run realism:smoke                                    # measure and compare; exit 1 on a regression
npm run realism:baseline                                 # measure and rewrite data/art/realism-baseline.json
npm run realism:baseline -- --from <ci artifact>/results.json   # or adopt the numbers CI measured
```

| Numbers | From | What is checked |
| --- | --- | --- |
| `beard.*` | `tools/realism/beard.ts`, the beard measures of `realism.py` ported | strand coherence, relief, parallax height, silhouette in profile and from below, cheek-edge width, specks and teeth, coverage, contact shadow (site light) |
| `hairqa.*` | `tools/likeness/hairqa.ts` | scalp and beard coverage and gaps, sparkle, sideburns |
| `mouth.*.holePx` | `tools/likeness/mouthholes.ts` | background through the open mouth |
| `lipsync.*` | `tools/lipsync/eval.ts`, default profile | the [section 4](../architecture/lipsync-spec.md) metrics |
| `render.*` | the render page and the client with `?clay=skin&tier=high` | draw calls and triangles, shader or page errors (none allowed), frame rate (only a floor); the client gets `body=0`, so these are the head alone |

- **Heads:** every `public/models/*.glb` in git except `body*.glb` (the [upper body](body-spec.md) is not a head). A head whose sha256 differs from its baseline fails until the baseline
  is refreshed in the same commit.
- **Bands:** `RULES` in `tools/realism/compare.ts`, about twice the twin noise of the checklist. Only a move in the bad
  direction fails; a good one is printed, so the baseline can be tightened. Numbers without a rule are recorded only.
  It is a regression test, not the quality checklist: a stored number need not meet the checklist's limit.
- **Refresh** only when a change is meant to move a number, and say why in the commit. Look at the diff of the baseline.
- **Privacy:** the skin's texture is removed from the GLB before anything loads it (`tools/realism/glb.ts`: only the
  synthetic eye and hair images survive), so the uploaded `realism` artifact (numbers and clay renders, 14 days) can't
  show Owyn's skin, even from a public repo.
- **Anchors:** in place of face landmarks, fixed vertex numbers of the shared head template
  and their places (`data/art/realism-anchors.json`). If the topology changes, the smoke says so: run `npx tsx tools/realism/anchors.ts`,
  which moves each to the vertex nearest to its place, then refresh the baseline. For a new template `--landmarks` finds
  them afresh (needs the likeness suite's Python env, clay renders only).
- **Not the same numbers as the suite:** other renderer paths, camera targets and no OpenCV. Compare the smoke only with
  its own baseline.

**Stored in git:** run id, date, GLB sha256, client commit, renderer, metrics, noise, verdicts, ratings. **Never:** images,
crops, landmarks, embeddings, or the judge's prose (it describes his face).

**Noise.** Compare only runs of the same suite version, graphics card and shading (`--compare` warns otherwise). Repeats of one
GLB are identical, which hides the real noise, so the band of each number is its largest move between runs that differ in
nothing that matters, stored in `data/art/realism-noise.json`. Measure it again when the suite changes
([how, and the current numbers](likeness-tests.md#noise)):

```sh
npm run realism:noise -- n2-b6:n2-b7 n2-a9:n2-a10 n2-b8:n2-b8jit
```

**Regression rule.** A client change that touches the head compares the live head before and after. A drop larger than
twice the noise on a blocking check fails; others warn.

### Publish checklist

`public/models/head.glb` changes only when:

1. all blocking checks pass on the exact file (sha256) with current client code, or carry a written waiver;
2. nothing that passed on the live head now fails;
3. shape keys, budgets and lip-sync evaluation pass ([pipeline.md](pipeline.md));
4. the [CI smoke](#ci-smoke) baseline is updated in the same commit;
5. Owyn has seen it in the client, on a phone and a desktop, and approved it on the bead.

`npm run head:publish -- <head> --bead <id>` enforces it (owyn-9ah.73, `tools/realism/publish.ts`) and is the only way the
file changes; CI fails when head, record, baseline and docs don't belong together (`tools/realism/live-head.test.ts`).

1. Measure both heads with today's code: `npm run realism:full -- --head head,<head>`.
2. Owyn closes his review bead (label `review`, title "Owyn: ...", naming the head) with "approved" in the reason.
3. `npm run head:publish -- <head> --bead <id> --dry-run` lists everything that stands in the way. What the rules allow past:
   `--waive "<check>=<reason>"` for one check, `--override "<Owyn's reason>"` for all of them, and only when he said so. Neither
   replaces his approval or the budgets (6 MB, 80k triangles, every shape key).
4. Without `--dry-run` it copies the head, finds the smoke's anchors again, refreshes the CI baseline (lip sync, mouth holes
   and render cost may not get worse), writes `data/art/live-head.json` (run, checks, waivers, approval) and the "Live head"
   lines in [STATUS](../STATUS.md) and [pipeline.md](pipeline.md), and renders the icons and link picture from the new
   head (`npm run icons`, [Icons and link previews](../architecture/client.md#icons-and-link-previews)). If anything fails,
   everything goes back. `--skip-icons` leaves them out; run `npm run icons` before committing, or CI fails.
5. Read the diff and commit all of it together. The command never commits, pushes or deploys.

a9 was published before the gate. b12, the first head published through it, passes every blocking check; its two waivers
are CI smoke lip-sync numbers (jaw jerk, rounded protrusion), accepted by Owyn.

## Compute and cost

Measured on the Mac (Metal), 2026-12-24:

| Item | Cost |
| --- | --- |
| One full `--realism` run | 8-12 min (renders 5-8, metrics 3-4); the longer times are with two runs at once |
| Metrics again on existing renders (`--rescore`) | 3-4 min |
| Share space | about 170 MB per run; delete `work/` of rejected rounds and keep the JSON |
| Loop of 30 rounds on client or texture knobs | 4-6 h unattended, plus the texture re-bake |
| Cloud | none for judging; the proposing agent reads only numbers and clay images |

Unmeasured until owyn-9ah.69: the judge's speed and memory on either GPU, and Blender rebuild time per round. Fewer views
for the inner loop, with the full suite only for accepted rounds, is the first thing to try if rounds are too slow.

## Plan

| Phase | Work | Bead | Depends on |
| --- | --- | --- | --- |
| 0 | Quality pass, comparison pass, checklist, this spec | owyn-9ah.61 | done |
| 1 | Beard from real strands | owyn-9ah.62 | in progress |
| 1 | b5 skin texture: photo detail over the scan's low band, colour from the photos | owyn-9ah.64 | done, Owyn reviews |
| 1 | **Owyn:** who may judge textured renders | owyn-9ah.65 | - |
| 1 | **Owyn:** controlled photo set; close-ups | owyn-9ah.10, owyn-9ah.43 | - |
| 2 | Rating page (built); **Owyn:** first session | owyn-9ah.66, owyn-9ah.67 | - |
| 2 | Repeatable suite job with stored noise | owyn-9ah.71 | done |
| 2 | CI clay smoke | owyn-9ah.70 | done |
| 2 | **Owyn:** higher-detail scan | owyn-9ah.74 | - |
| 3 | Local VLM judge, calibrated | owyn-9ah.69 | .65, .67 |
| 3 | Loop runner | owyn-9ah.72 | done |
| 3 | Measured skin colour from the photo set | owyn-9ah.75 | .10 |
| 4 | Publish gate | owyn-9ah.73 | done |
| 4 | Generic skin references | owyn-9ah.76 | - |

The loop runner waited for b5: tuning knobs around a texture with the wrong colour and missing detail would only have
polished it. b5's texture knobs are the parameters at the top of `tools/blender/head_b5_texture.py`; one build plus the
unlit checks takes about 2 minutes, without Blender.

## Sources (checked 2026-12-24)

- LPIPS: https://github.com/richzhang/PerceptualSimilarity (BSD-2). DISTS: https://github.com/dingkeyan93/DISTS (MIT).
- VLMs against human judgement: https://arxiv.org/abs/2603.24578 (six models; none matches people on every attribute;
  self-consistency does not imply validity).
- Models: Hugging Face `Qwen/Qwen3-VL-8B-Instruct-GGUF`, `google/gemma-4-E4B-it-qat-q4_0-gguf`,
  `google/gemma-4-26B-A4B-it-qat-q4_0-gguf`, `unsloth/Qwen3.8-27B-GGUF` (licence tags and file sizes).
- Cross-polarised phone capture: https://arxiv.org/abs/2212.01160.
- Phone scan accuracy: https://pmc.ncbi.nlm.nih.gov/articles/PMC10172784, https://pmc.ncbi.nlm.nih.gov/articles/PMC12366668.
- Retention terms: https://developers.openai.com/api/docs/guides/your-data,
  https://platform.claude.com/docs/en/manage-claude/api-and-data-retention.
- FFHQ: https://github.com/NVlabs/ffhq-dataset. FaceScape: https://github.com/zhuhao-nju/facescape.
