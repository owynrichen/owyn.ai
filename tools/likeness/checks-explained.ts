// Plain-language explanations of every realism check and CI smoke number, for docs/art/realism-checks.md
// (written by scripts/realism-checks-doc.ts). Limits, blocking and noise come from checklist.ts and compare.ts, not from
// here. A check or smoke number without an entry fails scripts/realism-checks-doc.test.ts.

export interface Explanation {
  /** what it measures, and how */
  what: string;
  /** what you would see if it failed */
  why: string;
  /** known weaknesses, beads, decisions */
  weak?: string;
}

export interface Family {
  title: string;
  /** check ids starting with one of these belong here */
  prefixes: string[];
  /** what the checks of the family share: region, view, units, sign */
  intro: string;
}

export const FAMILIES: Family[] = [
  {
    title: 'Skin: texture and colour against the photos', prefixes: ['skin.pores', 'skin.modelling', 'skin.redBlotch', 'skin.saturation', 'skin.regionTone'],
    intro: 'The head is rendered at the pose of each photo and compared inside small discs placed on face landmarks (forehead, cheeks, nose, under the eyes); a side turned away from the camera is left out. Each number is the median over the photos. `L*` is lightness (0-100), `a*` is red against green. **log2 ratio:** 0 = the same as the photos, -1 = half as strong, +1 = twice as strong, so **below 0 = smoother or flatter than the photos**. Size bands are in millimetres on the face; a band a photo is too soft to show is left out of that photo.',
  },
  {
    title: 'Skin: the base colour on its own', prefixes: ['skin.bakedShade', 'skin.asymmetry', 'skin.seams'],
    intro: 'These look at the unlit base colour (the painted skin image, with no lights) in the front view. They are not compared with a photo.',
  },
  {
    title: 'Skin: patches around the eyes and mouth', prefixes: ['skin.periocular.', 'skin.perioral.', 'skin.lips.block', 'skin.lips.chroma', 'skin.lips.outlier', 'skin.lips.bare'],
    intro: 'Close-ups of the unlit base colour. `periocular` = 1-11 mm around the eye openings without the brows; `perioral` = 3.5-10 mm around the lips below the nose; `lips` = inside the lip outline, 1.8 mm in from the border and 1.5 mm off the seam. The bare cheek in the same render is the reference. Because landmarks on a render can be 2-3 mm off at the mouth, a fault within about 2-3 mm of the lip border can be missed.',
  },
  {
    title: 'Skin: is it his skin?', prefixes: ['skin.lids.detail', 'skin.underEye.detail', 'skin.crowsFeet.detail', 'skin.canthus.', 'skin.corners.detail', 'skin.lips.detail', 'skin.lipBorder.detail', 'skin.underBeard.detail', 'skin.eyes.'],
    intro: 'The unlit base colour of the eye and mouth close-ups against the front photos (within 15 degrees), moved onto each other by landmarks and local matching, at 0.15 mm per pixel. Each image\'s detail is divided by its own cheek\'s, so blur, noise and exposure largely cancel. For `detail`, **0 = as strong as in his photos, below 0 = too smooth, above 0 = too rough**. Where hair covers the skin in the photos (lids, lip border, mouth corners) the target is the photos\' least hairy quarter.',
  },
  {
    title: 'Beard', prefixes: ['beard.'],
    intro: 'Mostly measured on clay renders (plain grey skin, synthetic hair), so they describe the shape and structure of the beard, not its colour.',
  },
  { title: 'Hair', prefixes: ['hair.'], intro: 'Clay renders of the front and both three-quarter views, with and without hair; the pixels that differ are hair.' },
  { title: 'Eyes, mouth and shape', prefixes: ['eyes.', 'mouth.', 'shape.'], intro: 'Landmarks on the renders against landmarks on the photos, and the open mouth rendered against a magenta background.' },
  {
    title: 'Overall impression (perceptual)', prefixes: ['perc.'],
    intro: 'Each render is warped onto its photo so shape and expression drop out, exposure and white balance are matched, and a small neural network trained to judge picture similarity gives a distance (**lower is better**, 0 = identical). The limit is not a fixed number: it is the score that 80 % of pairs of his own photos stay under, so a render must look no more different from a photo than another photo of him would. Networks: LPIPS and DISTS with general image backbones; no face recognition.',
  },
  {
    title: 'Overall colour (histograms)', prefixes: ['hist.'],
    intro: 'The spread of colours in a region of the render against the same region of the photo, after matching exposure and white balance on the cheeks. Lower is better; the limit is again the photo-against-photo score.',
  },
];

const patch = (region: string): Record<string, Explanation> => ({
  [`skin.${region}.block`]: {
    what: `Share of the ${region === 'lips' ? 'lips' : region === 'perioral' ? 'skin around the mouth' : 'skin around the eyes'} where the finest detail (under 0.6 mm) is missing (less than 0.4x the cheek's: flat fill, blur) or far too strong (over 2.5x: hair painted in, hard patch edges). 0 = none, 0.1 = a tenth of the area.${region === 'perioral' ? '' : ' Strong detail only counts beyond the strongest of his own photos, because real lid folds and lip lines are much stronger than cheek skin.'}`,
    why: 'Blocky or blurred patches, as if pasted on.',
    weak: 'Head b5 passed every other skin check and looked bad here (owyn-9ah.90).',
  },
  [`skin.${region}.chroma`]: {
    what: 'How abruptly the colour changes: the strongest 5 % of colour steps, per mm.',
    why: 'Coloured blocks and bleeding, like a badly compressed picture.',
    ...(region === 'lips' ? { weak: 'Lips are allowed more (real lip lines).' } : {}),
  },
  [`skin.${region}.outlier`]: {
    what: region === 'lips' ? 'Share of the lips that is lighter or less red than the rest of the lips by a clear margin (darker toward the seam is normal).' : 'Share of the area whose colour is far from the region\'s typical colour (more than 10 in lightness or 5 in colour).',
    why: 'Spots of the wrong colour.',
  },
});

const detail = (where: string, why: string, weak?: string): Explanation => ({
  what: `Strength of 0.35-2.8 mm detail ${where}, relative to the cheek, log2 against the photos.`, why, ...(weak ? { weak } : {}),
});
const WIDE = 'His photos differ a lot among themselves here, so only large faults show.';
const LIP_ADVISORY = 'Advisory: the photos disagree too much on the lips to block.';

export const EXPLAIN: Record<string, Explanation> = {
  'skin.pores': { what: 'Fine grain of lightness, 0.35-1.4 mm, on cheeks, nose and under the eyes.', why: 'Too low: smooth, waxy, doll-like skin. Too high: gritty, sandpaper skin.', weak: 'The photos are phone photos; the finest bands drop out where they cannot resolve them.' },
  'skin.modelling': { what: 'Light and shade at 1.4-5.6 mm (small bumps and hollows) on the same areas.', why: 'Too low: a flat, airbrushed face. Too high: lumpy.' },
  'skin.redBlotch': { what: 'Red mottling (`a*`) at 1.4-5.6 mm on forehead, cheeks, nose and under the eyes.', why: 'Too high: blotchy, rash-like red patches. Too low: one flat skin colour.' },
  'skin.saturation': { what: 'How strong the cheek colour is relative to its lightness (`C*/L*`), log2 against the photos. Above 0 = too saturated.', why: 'Orange or sunburnt-looking skin.', weak: 'The photos have uncalibrated light, so this is "like his photos", not a measured skin colour (owyn-9ah.75).' },
  'skin.regionTone': { what: 'How far forehead, nose and under-eye differ in colour from the cheek, compared with the same difference in the photos; the worst of the three, in colour units (`a*`/`b*`). Exposure and white balance drop out.', why: 'Patchwork: a pale forehead next to red cheeks, a grey under-eye.' },
  'skin.bakedShade': { what: 'Shading that is painted into the base colour: a smooth light model is fitted to the skin image, and this is the ratio between its brightest and darkest parts (1 = none).', why: 'Double shadows: the face is lit once by the painted shade and again by the site\'s lights.' },
  'skin.asymmetry': { what: 'Left-right difference of the base colour after a 4 mm blur, in colour-difference units (dE).', why: 'One side darker than the other, usually light left over from a photo.', weak: 'A real difference between his two sides would count as a fault.' },
  'skin.seams': { what: 'The steepest colour steps on bare skin (99th percentile, dE per mm), away from eyes, brows and nostrils.', why: 'Visible lines where two pieces of the texture meet.', weak: 'Keeps 5 mm off the brows, or brow hair counts as a seam (owyn-vwb.37).' },

  ...patch('periocular'),
  ...patch('perioral'),
  ...patch('lips'),
  'skin.lips.bare': { what: 'Share of the lips that is not redder than the cheek (skin or beard colour smeared onto the lip).', why: 'Lips that look partly skin-coloured or have no clear shape.' },

  'skin.lids.detail': detail('on the upper lids', 'Too smooth: plastic lids. Too rough: crusty lids.', WIDE),
  'skin.underEye.detail': detail('under the eyes', 'Too smooth: an airbrushed, generated look.'),
  'skin.crowsFeet.detail': detail("at the outer eye corners (crow's feet)", 'Missing lines make him look younger and not like himself.', WIDE),
  'skin.canthus.detail': detail('at the inner eye corners', 'Smeared inner corners; the eyes look pasted in.'),
  'skin.corners.detail': detail('at the mouth corners', 'Mushy or harsh mouth corners.'),
  'skin.lips.detail': detail('on the lips', 'Smooth, glossy-looking or cracked lips.', LIP_ADVISORY),
  'skin.lipBorder.detail': detail('along the lip border', 'A soft or drawn-on lip edge.', LIP_ADVISORY),
  'skin.underBeard.detail': { what: 'Philtrum and chin: detail relative to his cheek (log2; the lower of the two). The beard hides this skin in every photo, so it only has to be as detailed as the cheek.', why: 'A smooth patch showing through a thin beard.', weak: 'Advisory, and there is no photo of this skin to compare with.' },
  'skin.eyes.even': { what: 'Under the eyes, crow\'s feet and inner corners: how unevenly the detail is laid out, against the photos (log2). Below 0 = spread more evenly than real skin.', why: 'Computer-generated noise: the right amount of grain, but the same everywhere.', weak: 'Some candidate heads sit right at the limit (b13 fails some runs).' },
  'skin.eyes.match': { what: 'Around the eyes: whether folds and marks are where his are (correlation of 1.2-3 mm structure with the photos, 1 = identical). The photo the head matches best is left out, so copying one photo does not count.', why: 'Skin that is plausible but not his.', weak: 'Real photos of him score about 0.52 with each other and a mirrored face 0.39, so the margin is small.' },
  'skin.canthus.match': { what: 'The same, for the inner eye corners.', why: 'The one spot where the detail alone says "that is Owyn".', weak: 'His photos score 0.78 among themselves and 0.40 mirrored: the clearest of the match checks.' },

  'beard.strands': { what: 'Whether hairs on the chin share a direction, seen from the front (1 = parallel strands, about 0.2-0.3 = speckle or felt).', why: 'The beard looks painted on or like felt.' },
  'beard.contrast': { what: 'Light-dark contrast of the beard on chin and jaw at 0.35-1.4 mm, against the photos (log2; below 0 = flatter than the photos).', why: 'A flat beard with no separate hairs.' },
  'beard.height': { what: 'How far the beard stands off the skin, in mm, found from how much it shifts against the skin when the head turns 6 degrees.', why: 'A skin-tight beard reads about 0: paint, not hair.', weak: 'Advisory while you wear it short (owyn-9ah.106): your own beard only reads about 1 mm, far under the old 3 mm limit.' },
  'beard.outline': { what: 'Roughness of the chin outline seen from the side, in mm.', why: 'A perfectly smooth outline looks like a painted shape.' },
  'beard.edgeWidth': { what: 'How wide the fade from bare cheek to beard is, in mm (10 % to 90 % hair).', why: 'Too narrow: a hard stencil edge. Too wide: a smudge.' },
  'beard.edgeSpecks': { what: 'Tiny isolated dots (under 0.15 mm²) in that fade, per cm².', why: 'A dithered, speckled, pixel-noise edge.' },
  'beard.edgeJag': { what: 'How jagged the cheek edge is, as the typical distance from its own 10 mm average, in mm; read from 5 mm past the mouth corner.', why: 'Saw teeth along the edge, following the mesh triangles.', weak: 'It follows beard density: a sparser beard reads as more jagged without any geometry fault (DECISIONS, 2026-12-25).' },
  'beard.contactShadow': { what: 'How much the beard darkens the skin within 3 mm of it under the site\'s lights (lightness units).', why: 'A beard that seems to float above the face.', weak: 'Shade stronger than about 3 counts as hair, so high values are out of reach (owyn-9ah.96).' },
  'beard.coverage': { what: 'Where there is beard: difference in the share of hair in moustache, chin, jaw and cheek patches, render against photos (0 = same).', why: 'Too full or too patchy compared with you.', weak: 'Grey and light hairs are not counted as beard, so your grey setting moves it. Not the same number as the CI smoke\'s `beard.coverage`.' },

  'hair.scalpGap': { what: 'The largest patch of scalp with almost no hair within 1 mm, front view, in mm².', why: 'A visible bald spot.', weak: '**Unreliable:** it counts forehead skin between the fringe hairs (owyn-9ah.86) and moves by about 32 mm² between equal heads (more than its limit). On the current live head (58 mm², a fail) the gap is where the hair cards end at the shorter hair length (likeness-tests.md, Noise).' },
  'hair.sideburn': { what: 'Along a line from the temple down past the ear: how deep the thinnest point is compared with the typical hair cover (0 = even, 1 = bare skin across). The worse of the two sides.', why: 'A bare band between the hair and the beard.', weak: 'The measure was changed on 2026-12-25 (owyn-9ah.96); older values do not compare.' },

  'eyes.aperture': { what: 'How open the eyes are (lid gap over eye width), difference from the photos. Photos where you blink are skipped.', why: 'Staring or sleepy eyes.' },
  'eyes.lidEdge': { what: 'How much harder the line across the upper lid is than in the photos (log2; 0 = no harder).', why: 'A drawn-on eyeliner line.', weak: 'Noisy: it moves by 0.23 between equal heads, close to its limit of 0.3.' },
  'mouth.hole': { what: 'Open the mouth (half jaw, "aa", "O"), look from 8 angles against magenta, and count magenta pixels seen *through* the head (the worst state).', why: 'You can see the background through the back of the mouth.' },
  'mouth.innerLift': { what: 'How much lighter the inside of the open mouth is than the lips (lightness units).', why: 'Skin-coloured inner lips or a glowing mouth.' },
  'shape.nme': { what: 'Average distance between face landmarks on the render and on the photos, after lining them up, as a share of the distance between the eyes.', why: 'Wrong proportions.', weak: 'Coarse: it barely separates good heads (about 0.05-0.07), and landmarks are partly guessed on side views.' },

  'perc.lpips.skin': { what: 'LPIPS distance over forehead, cheeks, nose and under the eyes.', why: 'The skin does not look like a photo of you.' },
  'perc.lpips.beard': { what: 'LPIPS distance over the lower face below the nose (lips excluded).', why: 'The beard does not look like yours.' },
  'perc.lpips.eyes': { what: 'LPIPS distance around both eyes.', why: 'The eye area does not look like yours.' },
  'perc.dists.face': { what: 'DISTS distance of the whole face.', why: 'The overall look is off.' },
  'perc.dists.beard': { what: 'DISTS distance of a crop around mouth and chin.', why: 'The texture of the beard area is off.' },
  'perc.dists.cheek': { what: 'DISTS distance of a small crop on each visible cheek.', why: 'The cheek texture is off.' },
  'hist.cheek': { what: 'Colour spread of the cheeks.', why: 'Wrong or too uniform cheek colour.', weak: 'Advisory, like all of these; a guard, not a goal.' },
  'hist.jaw': { what: 'Colour spread of the jaw (mostly beard).', why: 'Wrong beard colour or grey mix.', weak: 'The widest photo-against-photo spread of the three, so only large faults show.' },
  'hist.moustache': { what: 'Colour spread of the moustache.', why: 'Wrong moustache colour.' },
};

/** CI smoke numbers (tools/realism/smoke.ts); every key in data/art/realism-baseline.json matches exactly one. */
export const SMOKE: Array<{ name: string; match: RegExp; what: string }> = [
  { name: '`beard.strandCoh`, `beard.front.strandCoh`', match: /^beard\.(front\.)?strandCoh$/, what: 'Do the beard hairs share a direction (cheek edges; chin from the front). Higher is better.' },
  { name: '`beard.relief.*`, `beard.front.relief.*`', match: /^beard\.(front\.)?relief\./, what: 'Light-dark contrast inside the beard at fine (0.35-0.7 mm), pore (0.7-1.4) and mid (1.4-2.8) sizes. Falling = flatter beard.' },
  { name: '`beard.coverage`', match: /^beard\.coverage$/, what: 'Share of the beard area that is hair (not an error against photos, unlike the checklist\'s number of the same name).' },
  { name: '`beard.lumVsClay`', match: /^beard\.lumVsClay$/, what: 'How much darker the beard is than the bare clay behind it.' },
  { name: '`beard.edgeWidthMm`, `beard.edgeSpecks`, `beard.edgeJagMm`', match: /^beard\.edge/, what: 'The cheek edge: width of the fade (mm), dots per cm², saw teeth (mm).' },
  { name: '`beard.contactShadowDL`', match: /^beard\.contactShadowDL$/, what: 'Shadow the beard casts on the skin beside it, site lights.' },
  { name: '`beard.parallax.heightMm`, `.lock`', match: /^beard\.parallax\./, what: 'Apparent height of the beard in a 6 degree turn (mm); `lock` = share of patches that could be matched.' },
  { name: '`beard.profile.*`, `beard.below.*`', match: /^beard\.(profile|below)\./, what: 'Chin outline from the side and from below: how far the beard stands out (mm) and how rough the outline is.' },
  { name: '`hairqa.*.coverage`', match: /^hairqa\.(scalp|beard)\.coverage$/, what: 'Share of the scalp and beard area covered by hair, front view.' },
  { name: '`hairqa.*.gapMm2`', match: /^hairqa\.(scalp|beard)\.gapMm2$/, what: 'Largest bald patch (mm²). The scalp one includes forehead skin in the fringe (owyn-9ah.86).' },
  { name: '`hairqa.*.cv2`, `.cv5`, `.cv15`', match: /^hairqa\.(scalp|beard)\.cv\d+$/, what: 'How uneven the cover is at 2, 5 and 15 mm (0 = perfectly even).' },
  { name: '`hairqa.*.hiRatio`, `.hiFrac2x`, `.peakMean`, `.sparkle`', match: /^hairqa\.(scalp|beard)\.(hiRatio|hiFrac2x|peakMean|sparkle)$/, what: 'Highlights in the hair: how bright the brightest parts are, and isolated glittering specks per cm² (`sparkle`).' },
  { name: '`hairqa.sideburn*`', match: /^hairqa\.sideburn/, what: 'Cover along each sideburn line: average, deepest dip and number of gaps.' },
  { name: '`mouth.*.holePx`', match: /^mouth\..*\.holePx$/, what: 'Background seen through the open mouth, in pixels, for half-open jaw, "aa" and "O".' },
  { name: '`lipsync.closure p/b/m closed %`, `closure centre *`', match: /^lipsync\.closure /, what: 'Do the lips shut on P, B and M, and on time (error in ms from the middle of the sound).' },
  { name: '`lipsync.f/v *`', match: /^lipsync\.f\/v /, what: 'F and V: lower lip tucked to the upper teeth long enough to see; distance to the teeth and teeth shown (mm).' },
  { name: '`lipsync.ch/sh*`', match: /^lipsync\.ch\/sh/, what: 'CH, SH, ZH, JH: lips flared into a square shape; how far the jaw drops.' },
  { name: '`lipsync.rounded *`', match: /^lipsync\.rounded /, what: 'O and OO sounds: mouth narrows (% of resting width) and pushes forward (mm).' },
  { name: '`lipsync.aperture *`, `jaw r`, `clips with |lag| <= 20 ms %`', match: /^lipsync\.(aperture|jaw r|clips with)/, what: 'Does the mouth open in step with the loudness of the sound (`r`: 1 = perfectly in step) and without delay (lag, ms).' },
  { name: '`lipsync.stressed/unstressed *`', match: /^lipsync\.stressed\//, what: 'Stressed vowels open the mouth more than unstressed ones (ratio).' },
  { name: '`lipsync.jaw velocity violations /s`, `jaw jerk rms m/s3`', match: /^lipsync\.jaw (velocity|jerk)/, what: 'Smoothness: impossibly fast jaw moves per second, and how abrupt the movement is.' },
  { name: '`lipsync.silent aperture`, `same-phoneme peak spread`, `lip asymmetry`', match: /^lipsync\.(silent|same-phoneme|lip asymmetry)/, what: 'Mouth open during silence, variation between repeats of one sound (not p/b/m), left-right difference (all %).' },
  { name: '`lipsync.tokens *`', match: /^lipsync\.tokens /, what: 'How many sounds of each kind were tested. Recorded only.' },
  { name: '`render.calls`, `render.triangles`', match: /^render\.(calls|triangles)$/, what: 'Draw cost of one frame on the clay head with hair.' },
  { name: '`render.shaderErrors`', match: /^render\.shaderErrors$/, what: 'Page or graphics shader errors while rendering and while loading the real client. None allowed.' },
  { name: '`render.fps`', match: /^render\.fps$/, what: 'Frame rate of the real client with software graphics on the CI runner. Only a floor (0.2): it says "not frozen", not "fast on a phone".' },
];
