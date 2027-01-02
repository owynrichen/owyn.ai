# Likeness art pipeline

Last reviewed: 2027-01-02

How Owyn's photos become the `.glb` head the client lip-syncs (Phase 3 in `docs/PLAN.md`).

<!-- live-head -->Live head: `head-owyn-g3` (sha256 `a1dc48feeb58`, since 2027-01-02), as `public/models/head.glb`.<!-- /live-head -->
Only `npm run head:publish` changes it ([publish checklist](realism-loop.md#publish-checklist)), which also renders the
icons and link picture from it ([Icons and link previews](../architecture/client.md#icons-and-link-previews)).

**Candidates** (details in [STATUS](../STATUS.md)): b1, a11
(= a10 + new teeth and tongue), b4 (= b3 + the same), b5 (= b4 with a rebuilt skin), b6 (= b5 + skin repair around eyes and mouth) and b7 / a12
(= b6 / a11 + the upper-face rig), b8 (= b7 + his own skin detail around eyes and mouth) b9 (= b7 + a smile that pulls outward) b10 (= b9 + Owyn's own face pulls, on b8's skin) b11 (= b10 + three lip keys and the scan's relief at brow and fold) and b12 (= b10 + b11's lip keys and a skin with his lip and eye lines) have been candidates; b13 (= b12 + a slimmer nose, a skin and normal map from all his photos and both scans) and b14 (= b13 + a narrower nose top, real nostrils and shallower pores round the eyes), b15 (= b14 + smaller nostril openings, no false pits round the eyes), b16 (= b15 + expression keys from his own depth) and b17 (= b16 + grin, smirks, frown, shut smile and lower lids repaired) followed; b18 (= b17 + lids and shut lips), b19 (= b18 with all four options + mouth and bridge of the nose) and b20 (= b19 + keys that reach further) followed; g1 and g1-full (= b20 in the shape of the GNM fit) were candidates, g2 (= g1-full tidied) followed, and g3 (= g2 with jaw, squint and mouth corner keys repaired) is the live head. The per-head sections below are a history, written when each was a
candidate. a9, the head before b12, is the hair flakes, coverage and ears fix on a8b ([DECISIONS](../DECISIONS.md), 2026-12-23).

```
Head/*.HEIC (NAS, read-only) → sips → Head/jpg/ → Blender on the art PC (free landmark-fit head now, Scaniverse scan + MPFB2 wrap next, FaceBuilder as paid fallback; ARKit/viseme shape keys)
  → export/models/<id>.raw.glb → gltf-transform optimize (meshopt + webp) → export/models/<id>.glb
  → npm run art:sync → public/models/<id>.glb → review → Owyn approves → commit
```

- **Machines**: Blender 5.x (blendermcp) and ComfyUI run on the Windows art PC (RTX 2070 8 GB, shared with wiz-war: one GPU job at a time). Files move through the NAS share `owyn.ai-assets/`. Addresses are private: `tools/artpc.mjs` reads them from `~/.config/owyn-ai/artpc.json` (all checkouts), `tools/artpc.local.json` or `OWYN_*` variables; folders in `data/art/share.json`.
- **Commands**: `npm run art:check-pc` (art PC, ComfyUI queue, Blender port, share), `npm run art:paths` (both sides' paths), `npm run art:sync [-- models] [--dry-run]` (optimised `.glb` → `public/models/`).
- **Owyn's reviews**: each step that needs him adds a bead labelled `review` and `review/<folder>/review.json` on the share, then runs `npm run review:index`, which writes `review/index.html` (all pending items on one page, opened from disk; done reviews and folders with no review go to `review/done.html`; format in the `owyn-art-review` skill). It reads file names, manifests and beads, never the media; the page stays on the share.
- **Privacy**: photos and derived files stay on the share; the web `.glb` is committed only after Owyn approves it.
- **Contract with the client**: one GLB, separate `head`/`eye-L`/`eye-R`/`teeth-upper`/`teeth-lower`/`tongue` meshes, ARKit 52 + `viseme_*` 15 shape keys with exact names (listed in the likeness skill).

Skills (`.opencode/skills/`), in order:

1. `owyn-blender-conventions`: machines, paths, units, naming, privacy, safe blendermcp use, beads.
2. `owyn-likeness`: photo prep, options and tradeoffs, recommended spike path, shape-key names, budgets.
3. `owyn-export`: Blender export, `gltf-transform optimize` flags that keep morph targets, sync, verify.
4. `owyn-art-review`: likeness/uncanny checks, shape-key sweep, budgets, recording Owyn's approval.

Outside options looked at: [Google GNM](research-google-gnm.md) (tried 2026-12-31: the shape at rest since g1, not lips or expressions). Recordings to make next: [capture for the GNM head](head-v2-capture.md).

## Against his video

`npm run overlay -- --heads <id>` puts a head over Owyn's reading and expressions videos, at his pose and in his timing, and measures how
their movement differs in mm. Run it for a head whose mouth, smile or brow keys changed, with `--record` so
`tools/lipsync/eval.ts` can show the averages. Agents read the numbers only; the page (`review/video-overlay/index.html` on the share) shows
his face and is for him. Method, limits and results: [lipsync-spec 5.3](../architecture/lipsync-spec.md#53-the-head-over-his-video-owyn-vwb30).

## Track A (head-owyn-a, built 2026-12-21)

Stand-in head for lip-sync, rebuilt by scripts in `tools/blender/` (copied to the share's `scripts/`):

1. Mac, offline: `fit_landmarks.py` runs MediaPipe Face Landmarker on the front JPEG and on a clay render of
   the MPFB template, aligns them (3D similarity) and writes `source/head-owyn-a/fit.json` + an upright face
   crop; colours (skin/hair/iris) are sampled numerically into `colors.json`.
2. Blender (art PC): `build_head_a.py` (MPFB2 male base mesh, cut at the neck, eyes/teeth/tongue split from the
   helpers, MPFB expression units loaded) → `head_a_fit.py` (smooth RBF warp ≤ 6 mm toward the landmarks) →
   `head_a_parts.py` (eye texture, teeth/tongue, head UVs, front-photo projection baked to 2048 skin, origin at
   the neck base) → `head_a_keys.py` (52 ARKit + 15 visemes on `head`, `teeth-lower`, `tongue`) →
   `head_a_sweep.py` (clay key renders and textured renders into `review/head-owyn-a/`).
3. Export (selection), then `node tools/art-glb.mjs fix` (keep the asset's scene, strip `.NNN` names),
   `gltf-transform optimize` (owyn-export flags), `node tools/art-glb.mjs check` (67 names), `npm run art:sync`;
   an approved head goes live with `npm run head:publish` (`*.glb` is gitignored, so it is force-added).
4. Result: 12.6k tris, 615 KB, 2048 skin + 512 eye WebP.

Rejected: `face-to-blendshape-3d` (a 478-vertex face mask, not a head; heuristic morphs; loads its model from a
CDN), `photo2head-studio` (no licence, so not usable; built-in cloud upload paths).

## Likeness tests

Every new head is scored against the photos with `npm run art:likeness-test -- --glb <head.glb> --label <id>`
and compared with the current head (`-- --compare <runA> <runB>`): the shipped GLB rendered by the client's
three.js loader in headless Chrome at each photo's pose, then landmark, outline, colour, hard-edge and open-mouth
metrics. Details, metric meanings and limits: `docs/art/likeness-tests.md`. Images stay on the share
(`review/likeness-tests/<run id>/`); only aggregate numbers go to `data/art/likeness-history.jsonl`.
For realism (skin, beard, edges) add `--realism` and read the pass/fail table: [realism-loop.md](realism-loop.md);
what each row means: [realism-checks.md](realism-checks.md).

## head-owyn-a2 (fix candidate, 2026-12-22)

Owyn's feedback on head-owyn-a: eyelids look wrong; a hard "mustache" line at the upper lip that shows when the
mouth opens. Rebuilt from `source/head-owyn-a.blend` by scripts in `tools/blender/` (order in
`head_a2_init.py`): `head_a2_init` (copy into scene `owyn-head-a2`, a2-prefixed datablocks) → `head_a2_eyes`
(eyeballs 15.5 → 12.8 mm radius: the helper-bbox spheres poked through the lids; iris re-sized) → `head_a2_lids`
(lids pushed out of the eyeballs with a smooth falloff, every shape key) → clay ortho front render →
`fit_projection.py` (Mac: per-landmark residual warp, `fit2.json`) → `head_a2_eyefit` (lid/eye-corner region
moved ≤ 4 mm toward the photo's lids) → `head_a2_lids` → render → `fit_projection.py` → `head_a2_texture`
(one conformal face UV island instead of ~300 smart-project seams through the lips; landmark-aligned projection;
blurred photo instead of flat skin fill where the face is grazing/hidden; inner lip roll lip-coloured and the
mouth interior dark, so opening the mouth no longer shows a skin-coloured band) → export (selection) →
`art-glb.mjs fix` (now also strips the asset-id prefix from mesh names) → optimise.

Gotcha: re-baking into an image appended from another .blend kept its old packed PNG and the glTF exporter
shipped that; the a2 scripts always bake into a new image.

## head-owyn-a3 (candidate, 2026-12-22)

a2 + hazel eyes + hair cards, rebuilt by `tools/blender/head_a3_*.py` (order in `head_a3_init.py`; each takes
`g = {"SHARE": ...}`): `head_a3_init` (copy a2 into scene `owyn-head-a3`) → `head_a3_hairtex` → `head_a3_eyes` →
`head_a3_hair` → `head_a3_skin` → `head_a3_export` (also saves `source/head-owyn-a3.blend`); `head_a3_clay` renders
clay review shots. Then `art-glb.mjs fix` (now also sets hair materials to alpha MASK, double-sided) → optimise.
- Photo numbers (Mac, no images viewed): `tools/likeness/hair.py measure` → `source/head-owyn-a3/hair.json` (hairline
  vs head top, crown coverage, beard patch coverage, Lab medians). Where they disagree with Owyn's description
  (hairline, colours), his description wins (owyn-9ah.16).
- Eyes: pivots moved to the eyeball centres (a/a2 rotated the eyes about the neck base), planar UVs, procedural
  1024x512 hazel atlas, clearcoat cornea (`KHR_materials_clearcoat`).
- Hair: one `hair` mesh (~19k tris, one draw call), procedural cards grown on the head surface, no third-party
  assets. Each card vertex is bound to a head triangle (`head_a3_common.bind`, barycentric + offset in the
  triangle frame) and every head shape key that moves it is transferred, so jawOpen/visemes, blinks and brow keys
  carry the beard, lashes and brows. Moustache roots stay above the upper lip and tips ≥ 2.5 mm above the vermilion;
  the lip margin is checked in every key (`result["lip_margin_mm_worst"]`). Length/curl/crown density are script
  parameters (`LENGTH`, `CURL`, `CROWN_DENSITY`, `HL_RATIO`) for a longer, curlier variant.
- Skin: stubble shadow under the beard and skin (not painted hair) on the scalp, written into a new image.
- `head_a3_export` also writes a no-photo preview (`review/head-owyn-a3/preview.raw.glb`: flat skin + the same
  layers) so agents can look at hair/eyes in the client (`?head=head-owyn-a3-preview`) without seeing the photos.

## head-owyn-a4 (candidate, 2026-12-22)

a3 with realistic hair (owyn-9ah.19: "the clumps of hair are not lifelike... react to movement"). Rebuilt from
`source/head-owyn-a2.blend` by `head_a4_build.py` (runs `head_a4_init` → `head_a3_eyes` → `head_a4_hairtex` →
`head_a4_hair` → `head_a3_skin` (`SCALP_HAIR_MIX` 0.95, `STUBBLE` 0.35) → `head_a3_export`, saves
`source/head-owyn-a4.blend`), then the usual `art-glb.mjs fix` → optimise → check.
- **Atlas** (`head_a4_hairtex`): 2048², 16 x 4 tiles of 128 x 512 px (close to a card's on-screen aspect, so the
  GPU doesn't fall to a blurry mip along the card), strands rasterised analytically as anti-aliased polylines
  (wave, kink, curve, drift, tapered tips, ragged roots/ends, darker roots, per-strand brightness and hue jitter).
  Columns are regions (scalp base/mid/flyaways, beard, salt-and-pepper beard, brows, lashes + single grey strands);
  the client reads them (`src/hair.ts`). All procedural, no third-party assets.
- **Cards** (`head_a4_hair`): scalp in layers (base coverage, narrower lifted mid layer with twist, flyaways) plus
  baby hairs along an irregular hairline at the photo-measured height (`HL_RATIO` 0.66; Owyn accepted it); beard as
  one-segment short cards following a growth field (cheeks toward the chin, under the jaw back to the neck) with
  soft density ramps at the cheek line and neck; grey chin patches are salt-and-pepper and single grey strand tiles
  (colour in the texture); brows as narrow strips. Two meshes, one material: `hair` (scalp, 19.2k tris, sways) and
  `facial-hair` (beard, moustache, brows, lashes; 13.9k tris; carries the face keys). Cards that would show inside
  the mouth opening in jawOpen/aa/O are dropped. Bound to head triangles as in a3 (template topology, Track B ready).
- **Skin**: `head_a3_skin` gained `SCALP_HAIR_MIX`/`SCALP_HAIR`: the scalp under dense hair is underpainted with the
  root colour (any height, sides too), so gaps between cards read as hair, not skin.
- **Client**: Kajiya-Kay shading, mip-aware alpha-to-coverage and spring-driven sway (`docs/architecture/client.md`
  § Hair). Only heads with a `facial-hair` mesh get it.
- Result: 33.1k hair tris (45.7k total), 2048 hair atlas, GLB 4.73 MB (morph deltas of the 25k facial-hair vertices
  are most of the growth). Gotcha: the head mesh's mouth interior is open at the back, so at 3/4 views far-cheek
  beard cards show through an open mouth (a3 too; a head-mesh fix, not hair).

## head-owyn-a5 (candidate, 2026-12-22)

a4 with the beard and moustache moved toward the photos (owyn-9ah.23, Owyn: "a little farther"). `head_a5_build.py`
runs the a4 steps (`head_a4_init` now takes `ASSET`) with new `head_a4_hair` parameters: lighter `BEARD`/`MOUSTACHE`
vertex colours, `CHIN_KEEP` 0.12 (brown chin cards kept; grey patches untouched), `MOUSTACHE_LAYERS` 2 with `MU_SOFT`
density ramps toward the corners and nose, `EDGE_SOFT` 1.5 (wider cheek/neck ramps), `STUBBLE` 0.1.
`KEY_REGIONS`: facial-hair keys per card region (beard/moustache skip eye/brow keys, brows/lashes take only
eye/brow/cheekSquint/noseSneer keys) and per-vertex deltas under 0.02 mm are exactly zero, so the sparse morph accessors
shrink: GLB 4.73 → 3.68 MB. Likeness suite vs a4 (8 photos): chin 21.4 → 11.8, upperLip 15.5 → 7.7,
beardCoverageErr .250 → .151 (a3 .149), nme .067 → .068; hair.py render beard L* 39 / moustache 38 (photos 38 / 53:
the moustache median is of the darkest pixels, so it stays low), chin coverage .49 (photos ~.45).

## head-owyn-a6 (candidate, 2026-12-23)

a5 + an enclosed mouth bag (owyn-9ah.22). `head_a6_build.py` runs the a5 build with `ASSET` head-owyn-a6 and inserts
`head_a6_mouth` after the skin step. The head's own mouth interior was closed (no through-hole in the GLB; checked by
ray casting at ±45° yaw/±25° pitch), but its short tube carries light skin texels, which read at 3/4 views as the far
cheek. The bag is a star-shaped shell around a point behind the incisors (ellipsoid clamped 1 mm inside the first head
surface; directions that hit the closed lip seam stay open, so the rim sits just inside the inner lips), added to the
`head` mesh (no extra mesh or material; 748 verts). Every head key moves it: rim vertices bound to the nearest head
triangle (they follow the lips), deeper ones follow the lower jaw's rigid motion (Kabsch fit of `teeth-lower`'s key)
in the lower half. UVs point into a 64 px procedural gradient painted into a free corner of the skin texture and the
preview texture: dark lip-red at the rim, gums/palate a little pinker behind the upper teeth, near black at the back.
GLB 3.73 MB. The suite's `mouth.<state>.holePx` (docs/art/likeness-tests.md) checks for background through the mouth.
The moustache's worst lip clearance is 1.15 mm (jawOpen); mouthFunnel 1.36 mm (a4 crossed by 0.55 mm).

## head-owyn-a7 (candidate, 2026-12-23)

Quick fixes from Owyn's review of a6 (owyn-9ah.36/.35). His eye overrides the suite's photo medians here: hair, beard
and moustache were too light and the moustache too faint. `head_a7_build.py` runs the a6 steps with:

- **Colours** (linear vertex colours; grey chin patches unchanged): scalp `[0.32, 0.185, 0.095]` → `[0.224, 0.13,
  0.067]` (x0.7), beard `[0.72, 0.52, 0.33]` → `[0.374, 0.27, 0.172]` (x0.52), moustache `[0.95, 0.75, 0.52]` →
  `[0.446, 0.322, 0.205]` (a6 beard x0.62: denser, so a touch lighter reads the same), scalp underpaint and the
  brown strands in the grey-patch tiles darker to match. hair.py render L* (8 photos): beard 39.4 → 32.0, moustache
  39.0 → 27.4 (photos 36.7 / 52.4).
- **Moustache**: `MOUSTACHE_LAYERS` 2 → 4.5, `MU_SOFT` 6 → 3 mm; `MU_CLEAR` drops moustache cards that come within
  1.3 mm of the upper lip in any head key (7 cards), worst lip clearance 1.7 mm (mouthUpperUpLeft). The client no
  longer raises the alpha cutoff on beard and moustache in soft mode (`src/hair.ts`).
- **Lashes** (`LASH_MARGIN`, `LASH`, hairtex `LASH_TEX`): roots on the lid margin along the fitted MediaPipe lid
  contours (a front ray at each sample finds the lid's front edge), tucked 0.1–0.4 mm under the skin with staggered
  depth and height; 0.6 mm apart (upper), 7.2 mm, three segments curling up; lower lashes sparse (every 1.8 mm, 25 %
  skipped, none in the outer 20 %), 2.8 mm and pointing down the lid. Atlas tiles: 2 strands, 10 → 2.5 px (a3's
  were 24 → 7 px, a dark comb). Lashes now take every head key that moves them: the lower lashes floated ~2 mm below
  the lid in smiles because they skipped the mouth/cheek keys that raise the lower lid (owyn-9ah.35).
- Result: facial-hair 10.2k tris (139 lash cards), GLB 3.83 MB. Suite vs a6 (v2, rendering as live): `edge.lids`
  0.19 → 0.02, `eyeApertureErr` 0.146 → 0.083; colour regions worse by design (darker than the photo medians:
  upperLip 7.1 → 14.2 ΔE, globalDE 11.4 → 12.7), `hair.hairlineErr` 0.10 → 0.15 (darker scalp edge).

## head-owyn-a8a (candidate, 2026-12-23)

a7 for the client's melanin-based Marschner hair shading (owyn-9ah.28). `head_a8a_build.py` runs the a7 build with
`HAIR NEUTRAL`: card vertex colours are grey (per-strand brightness jitter and root darkening only) and the moustache
uses atlas column 12 alone (beard 10–11, grey patches 13), so `src/hair.ts` colours each region from `HAIR_MELANIN`
(docs/architecture/client.md § Hair). Geometry as a7. GLB 3.85 MB. Suite vs a7 (v2, `202612231538`): hair.py render
L* beard 32.0 → 34.0, moustache 27.4 → 32.2 (matched to the beard, as Owyn asked), `color.regions.upperLip` 14.2 →
10.4, `edge.upperLip` 0.60 → 0.43; realism: scalp texture/highlight errors down (tex 0.31 → 0.15, hi 1.31 → 0.95,
ori 0.47 → 0.41), beard and brows highlight/texture errors up 18–46 % (cards' sheen now reads as speckle on the short
beard: the shells in a8b replace those cards), `hair.real.realism` 0.91 → 0.89; `eyeApertureErr` 0.083 → 0.128 is
landmark noise (eyes unchanged).

## head-owyn-a8b (candidate, 2026-12-23)

a8a with the beard as client-side fur shells (owyn-9ah.29). `head_a8b_build.py` adds `HAIR SHELLS` and exports with
`export_attributes`: `head_a4_hair` writes `_beard` (beard density averaged from the card candidates within 2.5 mm,
including the soft cheek/neck ramps), `_beardgrey` (grey-patch share) and `_beardflow` (the cards' growth field,
tangent) on the head's vertices (457 beard vertices, 45 grey); beard cards are kept only where the root normal is
within ~60° of side-on to the front view (`|n_y| ≤ 0.5`, 60 % of those: 1401 of 3019) for the jaw-line silhouette,
and the single grey chin strands are dropped (the shells colour grey per strand). The moustache stays cards.
`src/beard.ts` draws the shells (docs/architecture/client.md § Hair). facial-hair 6.8k tris (a8a 10.2k), GLB 3.85 →
3.02 MB (fewer facial-hair morph deltas). Suite vs a8a (v2, `202612231601`): `hair.real.beardEdge` 1.06 → 0.37,
beard coherence 0.21 → 0.08, beard texture 0.11 → 0.06, beard highlights 1.44 → 1.21, `hair.real.realism` 0.89 →
0.83, `nme` 0.070 → 0.062; render L* beard 32.7 / moustache 34.5 (matched); worse: `beardCoverageErr` 0.154 →
0.176, beard/scalp orientation errors +14 %, `color.globalDE` 12.4 → 13.3 (darker, wider coat), `edge.lids` 0.016 →
0.081 (eyes unchanged; still under a6's 0.19).


## head-owyn-b1 (Track B candidate, 2026-12-23)

The rigged template (a2 topology: 67 keys, eyes, teeth, tongue, lids, mouth) wrapped onto Owyn's Scaniverse scan,
with the scan's de-lit colour on the template UVs and the a9 hair rebuilt on the new surface (owyn-9ah.5, .30, .54).
Scripts in `tools/blender/head_b1_*.py`; re-runnable on a new scan (`SCAN=<path under the share>`). The scan and
everything derived from it stay on the share (`Scaniverse/`, `source/head-owyn-b1*/`); never view the scan
texture or textured renders: clay (workbench single colour, `?clay=skin`) only.

1. `head_b1_scan` (Blender): import into scene `owyn-scan-b1` (`b1scan-*`), weld the UV-seam splits, drop loose
   parts, fill holes except the body cut, clay ortho views (front, ±30°) → `scan_landmarks.py` (Mac, MediaPipe; rays
   per landmark) → `head_b1_align`: front-view hits on the scan (yawed views only cross-check points both see),
   Umeyama similarity to the template's landmarks on the rigid set, outliers dropped. Re-render with
   `RENDER_ONLY=True` (views now frontal through the alignment), landmarks, align again.
2. `head_b1_base` = `head_b1_wrap` → `head_b1_texture` (Cycles, GPU) → clay front view, saved as
   `source/head-owyn-b1-base.blend` (copy). Wrap: trimmed ICP (similarity, bare face skin only) from the landmark
   start; per-vertex closest scan point (normals within 60°, ≤ 20 mm), moved inward by `HAIR_T` 4 mm under the a9
   scalp roots and `BEARD_T` 3 mm under the beard (the scan's hair surface is not the skin); landmark pins where the
   views agree; weights 0 on lids/eye sockets, lips + mouth interior (wide blend), nostrils and the neck (a hoodie in
   the scan), 0.35 on ears; a smooth displacement field (Jacobi, data + edge smoothness). Eyes, teeth and tongue
   translate with the field; lids re-cleared (`head_a2_lids`). Shape keys: each delta rotated by the local rotation
   (Kabsch over a 25 mm neighbourhood; lips/mouth and each lid zone as one piece so the open mouth doesn't tear).
3. Texture: bake the scan's base colour (selected-to-active, 2048, cage 12 mm) → **de-light**: log-luminance of bare
   skin fit as albedo × S(n), S a 2nd-order spherical harmonic of the wrapped normal (9 coefficients, trimmed least
   squares); every texel divided by S/mean (clamped 0.6–1.6), chroma untouched; fine shadows (nostrils, creases)
   stay. Merge: confidence 0 in eye sockets, mouth interior and neck, 0.4 nostrils, 0.7 ears, fading where the wrap is
   > 5 mm off the scan; the a2 photo skin, colour-matched per channel to the de-lit scan, fills the rest.
4. `scan_landmarks.py ... fit2` on the base's clay front view → `source/head-owyn-b1/fit2.json` (the hair, skin and
   mouth steps take `FIT`; the a4 init takes `SRC`). `head_b1_hairvol`: per-vertex hair map from the scan colour (as
   numbers), thickness, boundary curves → `source/head-owyn-b1/{scan_hair.json, hair_volume.obj, hairline.obj}` for the
   groom (owyn-9ah.44).
5. `head_b1_build` (empty Blender file: the base's object names would collide) = the a9 build on the base with
   `SIDEBURN` (band from 14 mm above the eye line to the jaw beard, 16 mm of arc in front of the ear's front edge,
   4.5 mm gap to the ear, soft wavy front edge, scalp → beard flow over 15 mm; the old ear box no longer cuts it, ears
   stay excluded by `EAR_CLEAR`), `CHIN_FILL` 0.9 (shell density floor on the chin and under the jaw + hole filling) and
   `GREY_MAX` 0.35 (grey chin patches as a share of single strands). Then the usual fix → optimise → check.
   `tools/likeness/orbit.mjs` takes clay orbit shots in the client (yaw/pitch by drag, UI hidden).

Result: 10.0k head tris, hair 45.1k, facial-hair 7.7k, GLB 3.55 MB, all 67 targets. Scan: metric, ~10 % larger than
the template (kept at template scale). Errors: landmark similarity rigid RMS 6.5–8.7 mm (MediaPipe on the smooth
clay scan moves ±6 mm between views), ICP face skin 3.7 → 2.2 mm; wrap skin RMS 2.9 mm (p95 2.4), scalp 1.4, ears 1.3,
beard 4.9 (under the jaw: hood); displacement median 3.7 mm, p95 9.3, max 20.5; key-frame rotation p95 11°; lip–teeth
clearance ≥ 3.8 mm in every checked key; lids pushed ≤ 0.36 mm. De-lighting: skin log-luminance spread 0.66 → 0.45.
Chin shell density p10 0.13 → 0.9 (holes < 0.3: 20 → 0); 53 sideburn vertices at density 1.
Suite vs a9 (v2, 6 common photos, `202612240338` vs `202612240332`): shape better (`nme` 0.049 → 0.042, `ovalIou` 0.85
→ 0.89, outline −30 %, jaw −27 %, nose −28 %), `beardCoverageErr` 0.162 → 0.142, `hairlineErr` 0.167 → 0.146,
`hair.real.realism` 1.32 → 0.79, `upperLip` colour 9.9 → 5.2, holePx 0; worse: `color.globalDE` 13.1 → 20.4
(forehead/cheek/chin +8–24 %: the scan's de-lit colour differs from the photos' light), `eyeApertureErr` 0.062 → 0.095
and `region.eyes` +37 % (the scan has no usable eyes; lids are template), `beardEdge` 0.57 → 0.84 (the sideburn
band), moustache highlight/texture.

## head-owyn-b2 (Track B candidate, 2026-12-24)

b1 with the under-eye colour fixed and the beard as volume instead of paint (owyn-9ah.56: Owyn, "the beard looks
painted on ... a weird color under the eyes"). Diagnosed numerically only (`tools/blender/head_b2_diag.py`: CIELAB
stats of the skin textures per face region and in rings around each eye, as differences from the cheek; no textured
image viewed).

- **Under the eyes**: b1 showed the a2 photo fill there (wrap > 5 mm off the scan's dented closed eyes: confidence 0),
  matched to the scan by one global per-channel ratio. Against the scan's much redder cheeks (a* 20 vs forehead 12)
  it read as a darker grey-green crescent: under-eye vs cheek ΔE 10.5 (L* −6, a* −8, hue +10°; photo skin 3.9,
  a* −1). Around the eye the scan itself adds a shadow the SH(n) de-light can't remove (overhead light occluded by
  brow and nose; S(n) 2.3x the cheek's there, the 0.6 clamp hit on 36–39 % of beard/under-jaw texels): medially
  12–18 mm from the eye L* −24..−28 vs the cheek (a9 −6..−11).
- **Beard**: two causes. The scan's beard was baked into the skin (beard zone ΔE 19.6 vs the cheek, L* −17, with a
  darker halo 2–10 mm outside, ΔE 7.5); and a client bug since a8b: `src/beard.ts` used the quantised GLB's local
  units as metres (node scale ~0.156), so the 4.5 mm shells were ~0.7 mm thick and the 0.25 mm strands ~0.04 mm: a
  painted film of felt, with only the jaw-line cards giving relief.

`head_b2_texture.py` (run in `source/head-owyn-b1-base.blend`, saved as `source/head-owyn-b2-base.blend` with the
datablocks renamed): bake as b1; confidence feathered inward (no dent leakage); de-light `log Y = SH(n) + k log AO`
(hemisphere visibility of head + eyes, k 1.5, clamp 0.6–1.6); the photo fill matched per band (photo detail, the
de-lit scan's local low band in log RGB, pull-push into the holes); a periocular fallback (21 → 30 mm from each eye,
below the eye line) to the photo's own structure shifted to the cheek-level scan colour; de-beard: under the
beard/moustache roots and b1's shell density the low band is replaced by well-lit front-facing bare skin (pull-push)
with 35 % of the detail kept. `head_b2_build.py` = the b1 build on that base with `HAIR SHELL_LEN` (`_beardlen` per
vertex: 8 mm, 35 % at the cheek-line/neck edge by density, 25 % at the lips, 75 % on sideburns; scalp undercoat
unchanged) and `SKIN STUBBLE` 0.12. Client (`src/beard.ts`, docs/architecture/client.md § Hair): metres → local
units, `_beardlen`, shell count scaled with the longest strand (x1.78 for b2), ~2 mm clumps and deeper root shading
for long coats. The unit fix also gives a9/b1 their intended 4.5 mm beards; the scalp undercoat keeps its old scale.

Texture, region ΔE vs the cheek (b1 → b2, a9): under-eye 10.5 → 4.9 (3.8), hue +9.7° → +3.9°; beard zone 19.6 → 7.9
(15.5); halo 7.5 → 5.0 (4.8); beard-edge L* gradient 0.91 → 0.42; eye-socket seam gradient 2.9x → 2.1x its
surroundings (a9 1.9x); medial ring L* −24..−28 → −6..−10. GLB 3.54 MB, all 67 targets. Suite (v2, same client,
`202612240458` b1 → `202612240453` b2, 5 photos): `color.regions.underEye` (new patch) 4.23 → 3.13, cheeks 5.52 →
5.20, `hair.real.beardEdge` 0.82 → 0.62, beard cv 0.13 → 0.10, eyes/nose regions −8/−15 %; worse: chin 12.3 → 13.5,
forehead 6.6 → 7.2, `beardCoverageErr` 0.18 → 0.24 (fuller beard than the photos' light one), holePx 8 → 32 (O); the
scalp realism deltas are within the suite's run-to-run noise (a9 vs itself flags ~19 metrics). Clay-skin orbits:
`review/head-owyn-b2/orbit-clayskin/{b2,b1,a9}` (current client) and `*-as-reviewed` (before the unit fix).

## head-owyn-a10 and head-owyn-b3: mouth keys for lip-sync (2026-12-23)

a10 = a9, b3 = b2 plus `tools/blender/mouth_keys.py` (owyn-vwb.11); the face at rest is unchanged. What the keys are and
how to drive them: [lipsync-spec.md §1.3](../architecture/lipsync-spec.md).

1. `head_mouthkeys_build` (empty Blender file; `ASSET`, `BUILD`, `BASE_SRC`): copies the base, runs `mouth_keys`, saves
   `source/<ASSET>-base.blend`, then runs the normal build (`head_a9_build` or `head_b2_build`) on that base. Cards, beard
   shells and the mouth bag are bound to the head after the keys exist, so they follow them. ~30 s per head.
2. `mouth_keys` reads everything from the head itself (lip seam, corner width, incisor edge, how much each vertex follows
   the jaw), so a new scan wrap needs no tuning. It also lowers the upper teeth to the lip line (7 mm) and narrows the
   tongue to fit between the arches. `compute()` is plain numpy and runs without Blender; `measure()` returns gap,
   protrusion, teeth shown and clearances per key and is part of the build's result.
3. fix → optimise → check, then `tools/lipsync/shapes.ts` and `tools/lipsync/eval.ts --head`.

Result: 78 head targets, a10 3.52 MB, b3 3.51 MB (+0.07 / -0.03 MB). Moustache to lip margin >= 1.3 mm in every key; b3 loses
12 moustache cards against b2 that would touch the lip in the new shapes. Tongue to teeth >= -0.1 mm in every viseme.
Teeth here are still one smooth band per jaw; a11 / b4 replace them.

**2026-12-24 (owyn-vwb.20), both heads rebuilt under the same names** after Owyn's review: `lipTuck` now rolls the lower lip
in until the upper incisors rest on it and lifts the upper lip 4.8 mm; `lipFlare` is a square flare instead of a narrow
O. The `TUCK_*` and `FLARE_*` parameters are in `mouth_keys.py`; the other keys, the face at rest and the sizes are
unchanged (moustache to lip margin still >= 1.3 mm). Judge mouth shapes from the client's camera and with its shading
(`?clay=skin`), not only in level clay strips. Before/after: share `review/lipsync-fv-ch/`.

Likeness suite (same client, `202612240546` a9 → `202612240529` a10, `202612240541` b2 → `202612240535` b3): `holePx` 0 in
every open-mouth state. The closed face can't have regressed: positions, normals, UVs, skin texture, scalp hair and
shell attributes of the raw GLBs are identical to a9 / b2 (only teeth, tongue and facial-hair cards differ). The suite still
flags 21 and 19 metrics, but a9 against itself flags 19 too (nme 9 %, hairline 49 %): the solved camera poses vary between runs.
`mouth.aa/O.innerLift` rises (b3 7 → 13 and 9 → 14, a10 O 0 → 3), most likely because upper teeth now show in the band it samples.

## head-owyn-a11 and head-owyn-b4: teeth, gums and tongue (2026-12-24)

a11 = a10, b4 = b3 with new `teeth-upper`, `teeth-lower` and `tongue` (owyn-9ah.57). Skin, hair, eyes and all head keys are
unchanged. Shading: [client.md](../architecture/client.md) "Teeth, gums and tongue".

- `tools/blender/mouth_parts.py` builds them from the old parts' outline, so any wrap of the template works: 14 separate
  crowns per jaw (sections lofted along the tooth, rounded incisal edges, cusps, a small fixed irregularity), scalloped
  gums with papillae, and a tongue with a tip and central groove. `compute()` is plain numpy and runs without Blender.
- The lower arch sits 1.9 mm behind the upper and overlaps it. `UPPER_LIFT` sets the upper edge against the lip in F/V:
  0.35 mm for a11, 0.3 for b4. Higher and CH/SH shows too little tooth, lower and the edge sinks into the lip.
- Keys: `teeth-lower`'s are rigid and transfer exactly; the tongue's are read off the old tongue's surface.
- `head_mouthparts_build.py` (`SRC`, `ASSET`) swaps the parts on a finished head, in an empty Blender file.
  `head_mouthkeys_build.py` now also runs `mouth_parts`, so new heads get them.

Per head: upper 3,012 and lower 2,832 triangles with gums, tongue 1,200 (was 384 + 384 + 1,792); GLB 3.61 / 3.60 MB
(+0.09).

| | a10 | a11 | b3 | b4 |
|---|---|---|---|---|
| F/V incisors to lip, eval with the `owyn` profile (mm) | 0.60 | 0.70 | 0.56 | 0.65 |
| F/V tucked and seen (%) | 90.9 | 90.9 | 90.9 | 90.9 |
| CH/SH flared (%) | 95.2 | 95.2 | 95.2 | 95.2 |
| tongue to teeth, worst viseme (mm) | 0.0 | 0.6 | -0.1 | 0.6 |

The lower lip no longer cuts into the lower teeth in F/V (about 1 mm before). `tongueOut` still passes 1.7 mm into the
lower teeth; speech doesn't use it. Likeness suite (same client,
`--gpu`, `teeth-before-a10` → `teeth-a11`, `teeth-before-b3` → `teeth-b4`): `holePx` is unchanged in every open-mouth
state (0-2 px on a11, 7-8 on b4; the runs above were 0 without `--gpu`), `mouth.*.innerLift` 0 to 0.1, face landmarks
within noise. The other flagged metrics are on hair and lids, which are identical in both heads.

Before/after close-ups on clay skin: share `review/teeth-tongue/`.

## head-owyn-g3: what the debug presets showed (2027-01-02)

Live since 2027-01-02 (owyn-9ah.190, approved on owyn-9ah.203). The face at rest, the skin, and so glasses and hats, are g2's; only keys change (`tools/gnm/ease.py`). Owyn's notes on his
[debug presets](mirror-capture.md#debug-presets-from-the-take), each measured on his depth take first:

| He said | What it was | g2 | g3 |
|---|---|---|---|
| jaw left and right move the neck | `jawLeft`, `jawRight`, `jawForward` slid the whole throat along. Beside the windpipe, chin moving 10.7 mm | with it | about a sixth (his: 1.2 of 9) |
| | cheeks and the angle of the jaw, share of the chin (his: about 0.6) | 1 | about 0.55 |
| squint looks wrong | at 1 the lids met in the middle and stayed open at the corners. Opening in the middle / at the worst corner, his left, mm | 0.0 / 3.0 | 2.0 / 1.4 |
| wink looks wrong | the preset: a blink of 0.26 and 0.41, where he shuts the eye. The blink keys are fine | half shut | shut |
| wide smile tears | the preset folded the corners with `mouthStretch` at 0.8-1 on a lifted lip. Skin at the corners, longest stretch / triangles bent over 60° | 4.0 / 18 | 2.8 / 7 |
| | and the keys: `mouthSmile` alone turns triangles over at the corners | 9 | 0 |

- **His jaw takes the mouth along,** so the jaw presets have `mouthLeft` or `mouthRight` as well.
- **Left over:** a smile with the jaw open, and the widest grin, still turn 5 and 7 small triangles at the corners (g2: 6 and 12). The jaw key does that, and it is the lip-sync's, so it stays.
- **Squint, the price:** at his hardest squint his lids come 5.9 mm together, g2's 5.4 and g3's 4.1. `SQUINT_MID` in `ease.py` (0.76) sets it: higher is closer to him and nearer to shutting in the middle. Owyn is asked.
- **States view** (clay, beside g2 and him): about even. The widest grin (`mouthSmile`, not the preset) widens the mouth by 7.2-7.7 mm, g2's by 8.0-9.8, his by 12-16; partly because the match picked a shut jaw for g3.
- **Checks:** 52 of 54. `skin.periocular.outlier` reads 0.084 (limit 0.05, g2 0.034) and blocks: mesh at rest, skin and normal map are bit for bit g2's, so the measure jumped (owyn-9ah.202), and Owyn
  accepted it. `hair.scalpGap` fails as on g2. Lip-sync as g2 (closures 100 %, f/v 95.5 %, ch/sh 100 %, asymmetry 2.7 %). 99 keys, 4.53 MB, sha256 `a1dc48feeb58`. Review: owyn-9ah.203, `review/head-owyn-g3/`.
- **Build** (`S` = the share): `tidyskin.py`'s images copied from `source/head-owyn-g2/`, `ease.py $S`, then as g2 with `ASSET` head-owyn-g3 and `WRAP` its wrap.npz, and the same texture step.

## head-owyn-g2: g1-full tidied (2027-01-01)

Live on 2027-01-02, until g3 (owyn-9ah.187, approved on owyn-9ah.189). Owyn took g1-full as the base and listed what was still off; each point was measured on his photos, videos and the phone capture first, then changed in
`tools/gnm/tidy.py` (shape, keys, beard map) and `tools/gnm/tidyskin.py` (skin).

| He said | What it was | g1-full | g2 |
|---|---|---|---|
| eyelid line wobbly, more so in a blink | paint: the dark line of the lashes ran beside the lids' edge. Distance to the edge, median, his left / right, mm: open | 5.1 / 0.3 | 0.0 / 0.1 |
| | half shut | 1.7 / 0.4 | 0.0 / 0.0 |
| | and shape: the rims of a shut upper lid had kinks, and from below a sliver of the eye stayed open (b20 too) | as b20 | even; closes 0.7 mm further |
| eyes differ from each other | both lids too high, the left more. Opening against his, left / right, mm | +0.7 / +0.4 | -0.2 / -0.2 |
| | left minus right, against his difference, mm | +0.28 | +0.06 |
| | iris covered by the upper lid, against his, left / right, mm | -0.5 / -0.4 | -0.3 / -0.2 |
| sideburns | his beard starts 10-13 mm further forward beside the ear and about 8 mm lower beside the mouth than ours | hard edge | fades in over 12 mm along his edge |
| chin and jaw wide | real, not the tilt of his head: 6-10 mm too wide at the same pose in all three videos. The fit took the beard's surface for skin, as both scans do. Jaw, mm | +5.3 | +1.1 |
| | chin, width / height, mm | +3.7 / -5.2 | +0.4 / -1.7 |
| mouth low | line between the lips / corners, mm | -2.8 / -3.9 | -0.4 / -0.6 |
| | width, mm | +2.0 | +0.3 |
| lips rough | grain stronger and folds weaker than in his photos | | grain runs along the folds and is a quarter weaker, folds stronger, a sharper border |

Against his at rest: medians of the phone capture, both videos and the photos a face is found in (`overlay:states --measure`, then `eyes.py sides` and the same landmarks for the mouth). What is left is about their spread, 0.3-0.7 mm for
lids, 1 mm for the mouth. His left brow sits higher than his right, and now ours does too (+1.9 and -0.5 mm).

- **Jaw:** up to 11.5 % narrower between mouth and chin. A little is left on purpose: his own beard is in every picture we measure.
- **Eyes:** the eyeballs stay (`eyesMm` 57.601), lids move over them, 0.25 mm (left) and 0.35 mm (right) nearer the nose. The landmarks asked for 0.5 and 1.1, but then his marks beside the inner corners
  no longer sat where his photos have them (`skin.canthus.match` 0.57, at 0.72 now; limit 0.6). Each upper lid comes down its own blink path (6 and 4 %) and the blink key is that much shorter, so a shut eye is as it was.
- **Light painted into the skin** (`skin.bakedShade`): fitted to the bare face as the front view shows it, three quarters taken out. The texture step's `delight` also fits the scalp and barely moves this check.
- **Jaw key:** the chin goes up to 18 % further for the same opening of the lips ([why](../architecture/lipsync-spec.md#59-why-it-still-looks-a-little-stiff-owyn-9ah187)).
- **Iris colour:** nothing to carry over. `b18-iris`'s colours are in every head since b19, this one too.
- **Glasses:** the lenses clear the face by 3.2 mm in every key. Built for b20, the pads pressed 0.5-1.5 mm into the sides of the longer nose; glasses, hats and headset were built again on g2 when it went live (lenses now 4.5 mm clear of the face).

**All 37 moments of the States view that can be measured,** mm off his: g2 1.77, g1-full 1.80, raw GNM 1.91; about even, as most of it is movement. Wardrobe, neck join and both renderers pass.

**Checks:** 53 of 54 pass, none that fails blocks: `skin.bakedShade` 1.13 (g1-full 1.30, limit 1.25). `hair.scalpGap` fails as on b20. Close to their limits: `skin.lids.detail` -0.60 (limit -0.6), from the redrawn lids.
Lip-sync: closures 100 %, f/v 95.5 %, ch/sh 100 % (g1-full 95.2), lips more even (2.7 %, g1-full 3.1). 99 keys, 4.53 MB, sha256 `92e3bf1c658a`. Two checks round the eyes jump with where MediaPipe puts a lid point on the clay
(3 mm aside on one of five builds that differed by tenths of a millimetre), so judge them over more than one build.
The CI smoke, which neither the full suite nor `--dry-run` covers, found `lipsync.lip asymmetry %` at 2.7 (b20 1.0, may rise by 1): accepted by Owyn on owyn-9ah.189. Its `beard.edgeJagMm` rose from 0.72 to 1.09 and
`beard.profile.thickMm` fell from 2.6 to 1.5 mm; the photo checks of the beard pass, so they are noted, not gated.

**Build** (`S` = the share): `tidy.py $S` → `head_g1_build.py` with `ASSET` head-owyn-g2 and `WRAP` its wrap.npz → `tidyskin.py $S` (needs that first build's geometry) → the Blender build again → `art-glb.mjs fix`, optimise, and the
texture step with `strandSeed=11 eyeLines=1 lidShade=0.4 lips=1.6 eyes=1.25 eyesMm=57.601`. If Blender says wrap.npz "is not a zip file" though the Mac reads it, the PC holds a stale handle: save it under another name.

## head-owyn-g1 and g1-full: the shape of the GNM fit (2027-01-01)

Candidates, not live (owyn-9ah.179). b20's mesh, rig, hair, beard, eyes, teeth and 99 keys, laid on [Google GNM's fit to his photos](research-google-gnm.md).

| Part | g1 | g1-full |
|---|---|---|
| forehead, brows, lids, sockets, nose, cheeks, sides of the jaw | GNM | GNM |
| lips, chin, front of the jaw | b20's shape, 3 mm (mouth) and 4 mm (chin) lower | GNM |
| ears, skull, back of the neck, throat and neck edge | b20, unmoved | b20, unmoved |
| distance to GNM where it is used, median | 0.05 mm or less | 0.02-0.04 mm (90 %: 0.07; tip of the nose 0.13, wings 0.24) |

- **Why mouth and chin go down:** the same landmarks traced through all his photos put the mouth's line about 2.3 mm and the chin 4.5 mm further from his eyes than b20 has them.
- **Size:** 57.601 mm between the eyeballs as in b20 (`eyesMm`), which matches both scans within 0.5 mm. So body, clothes, hats and glasses stay as they are.
- **Mouth width:** b20's is his; GNM's is about 4.4 mm too wide, so g1-full's is too.
- **Keys** are b20's movements, turned with the surface; blinks (and in g1-full the keys that close the lips) are bent so that they still end in contact.
- **Skin** (`tools/gnm/skin.py`): b20's image shifted by up to 2.7 mm to where his photos have each mark, drawn through the fit's cameras; brows came down about 1 mm. The painted
  shadow in the folds of the lids is lightened, because these lids show more of it.

**Against him** (lower is closer):

| | b20 | g1 | g1-full |
|---|---|---|---|
| landmarks at rest, his eight photos with a findable face through the fit's cameras, mean error over the eyes' distance (raw GNM 0.042, seven photos) | 0.045 | 0.040 | 0.043 |
| smiles and grins, nine moments, mm | 3.2 | 2.4 | 3.0 |
| pucker, curled lips, fish face, six moments, mm | 1.6 | 1.6 | 2.2 |
| ch, ah, oo in the reading, one moment each, mm | 0.8 | 1.3 | 1.3 |
| all 37 moments of the States view, mm | 1.81 | 1.61 | 1.82 |

The differences are small: the photos' error bar is about as large as what g1 gains at rest.

**Checks:** g1 52 of 54 pass, g1-full 51, none that fails blocks. Both: `skin.bakedShade` (1.31 and 1.30, limit 1.25; b20 1.13) and `hair.scalpGap` (as b20); g1-full also `beard.outline` (0.29, limit 0.3).
Lip-sync as b20 (closures 100 %, f/v 95.5 %, ch/sh 95.2 %); g1-full shows 1 mm more upper teeth on f/v and its lips are less even (asymmetry 3.1 %, b20 1.0). Less hair gets into the open mouth
than on b20 (2.7 mm, g1-full 1.2; b20 3.4). Neck join, wardrobe and poses pass. 99 keys, 4.52 and 4.56 MB, sha256 `49760cb39869` and `89a470259245`.

Publishing is held up by `skin.bakedShade`, which b20 passes: it needs Owyn's waiver.

**His nose changes most:** 1.5-2.9 mm further out than b20's along the whole ridge, and the ridge is mostly 1-2 mm wider.

**Build** (`S` = the share): `tools/gnm/marks.py` (landmarks on both clays and on him) → `tools/gnm/wrap.py fit $S` → `head_g1_build.py` in an empty Blender file, once per head → `tools/gnm/skin.py $S <head>` and the
Blender build again → `art-glb.mjs fix`, optimise and the texture step as b20, with `strandSeed=11 eyeLines=1 lidShade=0.4 delight=0.4 eyesMm=57.601` and `lips=2` (g1) or `1.6` (g1-full).

## head-owyn-b20: keys that reach as far as his again (2026-12-31)

b19 with `tools/blender/reach_keys.py` (owyn-9ah.155); the live head, no waivers. The face at rest, skin and every key not named here are b19's. b19's thinner lips had cost some faces their
reach, and ch/sh its glimpse of teeth.

| mm off his, at his own moments (States view) | b19 | b20 |
|---|---|---|
| upper lip curled | 5.8 | 0.4 |
| pucker, three moments | 4.8 / 1.5 / 1.3 | 3.0 / 0.7 / 1.3 |
| eyes wide, three moments | 1.7 / 0.4 / 0.7 | 1.6 / 0.2 / 0.5 |
| sucked-in cheeks (fish face), untouched but for the pucker in it | 3.2 | 3.6 |

**Sucked-in cheeks** stay: on the mesh b19's mouth narrows as far as b18's there (0.41 and 0.42 of its width) and the cheeks go in his 5 mm. What grew is how the face detector
reads a small mouth with thinner lips; a wider range of `mouthFunnel` and `cheekSuck*` made no steady difference.

**Lip-sync eval:** ch/sh flared 95.2 % (b19 90.5), rounded sounds narrower, 78 % of the resting width (82); closures and f/v as b19.

**Checks** (`full-202701010202-head-owyn-b20`): 53 of 54 pass, only `hair.scalpGap` fails, as on b19. 4.49 MB, 99 keys, sha256 `fe6bcc0eafb1`. Approved by Owyn on owyn-9ah.173.

**Build:** `expr_keys.py`, `eye_keys.py`, `reach_keys.py` and `head_b20_build.py` to the share's `scripts/`, exec the build in an empty Blender file, then as b19 with
`strandSeed=11 eyeLines=1 lips=1.6 lidShade=0.4 eyesMm=57.601` in the texture step.

## head-owyn-b19: mouth higher and softer, his bridge (2026-12-31)

`head-owyn-b18-all` with `tools/blender/rest_face.py` (owyn-9ah.152, .153). Owyn on b18: the mouth is better, but "set a little too low and too pronounced".

**Mouth.** Lips, the inside of the mouth, teeth and tongue go 1.5 mm up and 2.2 mm back as one piece, so every key keeps its movement. The upper border hardly rises and the
lower one rises more, so both lips get thinner. Same detector on him and on our clay at his pose, mm (minus: ours is lower), median of six sources that differ by 2-4:

| | b18-all minus his | b19 minus his |
|---|---|---|
| line between the lips | -1.4 | +0.1 |
| corners | -2.0 | -1.3 |
| lower border / upper border | -2.3 / +0.3 | -0.9 / +1.1 |
| red of the upper / lower lip | +2.0 / +1.1 | +1.2 / +0.9 |
| his lips in front of ours, upper / lower: depth take | -1.2 / -2.4 | +0.3 / +0.5 |
| the same, scan 1 / scan 2 (moustache in the way) | -3.3, -2.9 / -7.9, -7.3 | -1.5, +0.1 / -6.3, -4.5 |

**Nose.** The bridge comes forward, most (2.2 mm) at 14 mm below the eye line, where his bone ends; the width stays. Reasons and what was left alone:
[his nose, measured](face-capture-plan.md#his-nose-measured). `head-owyn-b19-tip` is b19 with the tip 1.2 mm lower and fuller below: built, not approved, not published (and without the teeth fix below).

**Skin image.** Two new knobs of `tools/realism/texture.py`: `lidShade=0.4` lightens skin round the eyes that is far darker than the rest of it (moving the eyes inwards had
brought more of it into view, which is what blocked b18-all), `lips=1.6` strengthens the fine lines on the red of the lips.

**Lip-sync eval:** as b18-all: closures 100 %, f/v tucked 95.5 %, ch/sh flared 90.5 % (b18 95.2), within 25 ms 78 % (80); ch/sh squareness 0.91.

**Expressions at his own moments** (States view, b18 to b19, mm off): smiles widen a little closer to his (6.6-8.4 of his 10-14, b18 4.9-7.3), wide grins are mixed, open mouths 0.1-0.5
better. **Worse:** pucker 3.5 to 4.8 and 1.2 to 1.5 (one moment better, 2.0 to 1.3), sucked-in cheeks 1.7 to 3.3, curled upper lip 3.7 to 5.8 (it hardly parts the lips now), wide eyes by up to 0.6
(owyn-9ah.155).

**Teeth** (after Owyn's review): teeth and tongue stand another 0.5 mm further back (`TEETH_BACK`). Behind the thinner lips they made the inside of the open mouth
lighter than the lips, `mouth.innerLift` 3.2 (limit 3); now 0.8. Lip-sync scores are the same. The published GLB, its raw file and the `.blend` got this move directly, not by a
rebuild; the files as reviewed are `head-owyn-b19-asreviewed.*` (sha256 `e7d98890c15b`).

**Size:** the eyes are closer together, and the client took its millimetre from that distance, so the body came out 4 % too small. `eyesMm=57.601` in the GLB
([client.md](../architecture/client.md), "Size of the face") puts that right; every head built on b19 needs it.

**Checks** (`full-202701010114-head-owyn-b19`): 53 of 54 pass; only `hair.scalpGap` fails, as on every head since b14. One waiver, of a CI smoke number, accepted by Owyn on
owyn-9ah.154: ch/sh flared 95.2 to 90.5 %, one "ch" of 21 that shows 1.2 mm of teeth where the rule wants 1.5. Also moved there, without blocking: gaps in the beard 9.9 to
18.3 mm² and its thickness from the side 2.1 to 2.6 mm. 4.49 MB, 99 keys, sha256 `0abd3b59a711`.

**Build:** `expr_keys.py`, `rest_face.py` and `head_b19_build.py` to the share's `scripts/`, exec the build in an empty Blender file (`WANT: {"tip": 1}` for the option), then
step 4 of [b15](#head-owyn-b15-smaller-nostril-openings-no-false-pits-round-the-eyes-2026-12-26) with `lips=1.6 lidShade=0.4 eyesMm=57.601` added to its texture step.

## head-owyn-b18: lids that travel as far as his, shut lips that shut (2026-12-31)

b17 with `tools/blender/eye_keys.py` (owyn-9ah.145, .146, .147). Skin, eyes and every key not named here are b17's.

| | b17 | b18 |
|---|---|---|
| hard squint (`eyeSquint*`), lids on the mesh, upper down / lower up | 0.9 / 2.7 mm | 2.3 / 3.8 |
| surprise (`eyeWide*`), upper lid up | 2.0 mm | 3.3 |
| smile (`mouthSmile*`, `cheekSquint*`), lower lid up | 1.0, 1.3 mm | 0.4, 1.0 |
| lips shut at rest: upper teeth seen from the front | 2.9 mm² | 0 (also from 5° above and 3° below) |

At his own moments (States view; landmarks, distance from his pose, mm): squint 3.7 to 1.6, eyes wide 1.4-2.2 to 0.1-1.1. The mouth in a smile is the same mesh, but the
detector reads its corners 1 mm narrower against the new rest, so smiles score 0.1-0.9 worse; the widest grin 0.8 better to 0.4 worse.

The lower lip rises 0.5 mm at the middle for that. `lipClosed`, `lipSeal`, `lipTuck`, `lipFlare`, `lipBite` and `viseme_PP`, `_FF`, `_CH` take it back out, so they
end where b17's do; without that f/v fell from 95 % to 45 % tucked. **Lip-sync eval:** closures 100 %, f/v tucked 95.5 % and ch/sh flared 95.2 %, as b17; ch/sh squareness
0.86 (0.91).

**Options for his face at rest**, each b18 plus one change (sizes in `eye_keys.py`, reasons in [his eyes, measured](face-capture-plan.md#his-eyes-measured)), for Owyn to pick:

| Head | Change |
|---|---|
| `head-owyn-b18-eyes` | eyes 2.4 mm closer together, corners with them, outer corners 1.1 lower. About half the measured gap, and where both scans put him |
| `head-owyn-b18-brows` | brows up to 2 mm higher |
| `head-owyn-b18-lips` | upper lip 1.4 mm and lower lip 1.0 thinner, mouth 1.5 narrower. ch/sh flared 90.5 % (95.2), closures within 25 ms 78 % (80) |
| `head-owyn-b18-iris` | brighter, less orange iris, brighter white (texture only) |
| `head-owyn-b18-all` | all four |

**Publishing:** Owyn picked all four. The gate refused `head-owyn-b18-all`: `skin.periocular.outlier` 0.053 (at most 0.05, blocking), and both lip detail checks, which pass on the live
head. So plain b18 went live and the four options carry over into b19. b18 needed one waiver, of an advisory check: `skin.lips.detail` -0.63 (limit 0.6). Its skin
image is b17's byte for byte; only the lip under it moved.

**Build:** `expr_keys.py`, `eye_keys.py` and `head_b18_build.py` to the share's `scripts/`, exec the build in an empty Blender file (`REST` for an option), then step 4 of
[b15](#head-owyn-b15-smaller-nostril-openings-no-false-pits-round-the-eyes-2026-12-26). 4.48 MB, sha256 `088e11adb196`.

## head-owyn-b17: the grin, smirks, frown, shut smile and lower lids (2026-12-30)

Approved and published 2026-12-31 (owyn-9ah.144). b16 with the faults he marked in the overlay repaired (owyn-9ah.142) and one correction to the face at rest
(owyn-9ah.143). Skin, eyes, teeth and every key not named here are b16's.

| Owyn saw | Cause in b16 | b17 (`tools/blender/grin_keys.py`) |
|---|---|---|
| widest grin: the upper lip looks wrong | `mouthUpperUp*` pushed the lip's red 9-11 mm back while the rows behind it moved 1-2, so the lip turned inside out (112 flipped triangles) | the whole lip rises as one, 4.6 mm at the middle and 5.3 beside it (10 flipped, all hidden) |
| left smirk tears the upper lip | `mouthSmirk*` jumped to full height near the corner and ended in a knob; `corrSmileJaw*` moved neighbouring points by 0.5 and 5 mm | one even ramp from the other side of the middle, the same for both lips; the corner's movement evened out |
| his brow furrows more | `browDown*` slid the skin down without bunching it | the skin between the brows comes 2 mm forward, the forehead above stays, frown lines 2.6 times as deep (`src/wrinkles.ts`) |
| his tight-lipped smile lifts the mouth more | `mouthSmile*` moved only the corners | new `corrSmileShut*`: both lips 2.7 mm up, corners 3.4 up and 1.6 out, set by `src/facerig.ts` only while the lips are shut and silent |
| (measured) | the roll under the lower lid stood 3-5 mm in front of his depth and both scans | up to 3.9 mm back, never closer than 0.9 mm to the eyeball; lashes follow |

At his four moments (`npm run overlay -- --at`, the head's own key held; mm of movement):

| | | his | b16 | b17 |
|---|---|---|---|---|
| grin, expressions 0:17.87 | upper lip up | 3.8 | 0.9 | 3.9 |
| | corners up / lips apart | 7.0 / 11.2 | 2.6 / 6.9 | 5.2 / 9.0 |
| shut smile, capture 0:12.03 | corners up / out | 5.1 / 4.8 | 1.4 / 1.1 | 4.4 / 2.8 |
| | lower lip up | 2.5 | -0.1 | 3.1 |
| left smirk, capture 0:20.1 | one corner higher | 2.8 | 4.0 | 3.6 |
| | lower lip up | 1.5 | 0.4 | 1.8 |
| frown, capture 0:39.1 | lids | -1.5 | -0.9 | -1.5 |

- **The second moment he marked (expressions 0:20.30) holds no smirk:** he is speaking there. The capture's quick left smirk (0:20.1) is measured instead; the player has both.
- **The upper lip in the shut smile** rises 2.6 mm on the mesh; the landmarks see 0.9, because the moustache covers its edge.
- **Still less than his:** corners outward (the smile's size is Owyn's own choice, owyn-5v7.58). In a frown his mouth also rises 3 mm; ours doesn't.
- **Speech is unchanged:** in the lip-sync eval no number moves by more than 0.02 mm.
- **b16 is unchanged too:** the deeper frown lines and the new corrective need b17's `corrSmileShutLeft`.

**Build:** `expr_keys.py`, `grin_keys.py` and `head_b17_build.py` to the share's `scripts/`, exec the build in an empty Blender file, load an empty file, then
step 4 of [b15](#head-owyn-b15-smaller-nostril-openings-no-false-pits-round-the-eyes-2026-12-26).

**Over his videos and the capture**, mean error in mm, b16 / b17 (every row's method: [b16](#head-owyn-b16-expression-keys-from-his-own-depth-2026-12-30)):

| | reading, our lip-sync | expressions, ours | capture, key for each | capture, his curves |
|---|---|---|---|---|
| corners out | 1.30 / 1.25 | 2.17 / 1.71 | 1.86 / 1.67 | 1.55 / 1.43 |
| corners up | 1.38 / 1.39 | 2.82 / 2.27 | 2.00 / 1.78 | 2.29 / 2.11 |
| mouth width | 2.61 / 2.50 | 4.36 / 3.42 | 3.70 / 3.32 | 3.09 / 2.86 |
| lips apart | 2.37 / 2.40 | 2.04 / 2.00 | 1.98 / 1.63 | 1.56 / 1.32 |
| upper lip | 1.40 / 1.35 | 1.92 / 1.68 | 1.97 / 1.86 | 2.03 / 1.89 |

**Checks:** 4.45 MB, sha256 `1f762a6fab6e`, 99 keys. No hair enters the mouth in any key. Likeness suite (`full-202612310624-head-owyn-b17`): 53 of 54 pass, none
blocking fails; as on b16, only `hair.scalpGap` does. Published without a waiver.

## head-owyn-b16: expression keys from his own depth (2026-12-30)

b15 with 13 more keys and six bigger ones (owyn-9ah.138), approved and published 2026-12-30 (owyn-9ah.139). Rest shape, skin and every other key are b15's to the last digit.
Shapes and sizes come from his [depth take](face-capture-plan.md#using-the-depth-take).

**What b15 lacked**, against ARKit's 52 and that take. All 52 are there and every left/right key stays on its side.

| | b15 | his | b16, mm at weight 1 |
|---|---|---|---|
| chin sideways (`jawLeft/Right`) | 6.9 | 12-15 | 10.7 |
| `jawForward` | 5.9 | 11-12 | 10.1 |
| `mouthLeft/Right` | 5.9 | 7-12 | 9.8 |
| `cheekPuff`, cheeks / lips | 6.6 / 3.6 | 10-13 / 8-9 | 8.9 at most, his shape |
| one corner up (`mouthSmirkLeft/Right`) | only the smile's pull | up and back, lips shut | 8.8 |
| `cheekSuckLeft/Right` | none | 4-6 in | 4.9 |
| `lipBite` | none | lower lip 7 back | 10.1, with 2.8 of jaw |
| `noseFlareLeft/Right` | none | about 1 a side | 2.2 |
| `lipRollUpper/Lower` | ARKit's `mouthRoll*` slide the lips up, they don't roll | hidden | 5.3 / 5.6 |
| `lipCurlUpper/Lower` | none | about 2 on average | 7.0 / 7.1 |
| `corrSmileJawLeft/Right` | an open smile's corners sagged | corners stay up | 6.5 |

- **`mouthRoll*` stay as they were:** expressions use them, and Owyn approved those. So do the smiles, whose size is his own choice.
- **No pucker-with-open-jaw corrective:** the take has none, and guessing would change approved lip-sync.
- **Who uses them:** only `corrSmileJaw*` so far (`src/facerig.ts`). Mirror mode is next, once his ARKit take is in (owyn-5v7.56, .57).
  The larger `mouthLeft` also reaches one library expression (weight 0.2) and the thinking look (0.08, plus 0.15 to
  either side while he looks away). On clay at those weights b15 and b16 look the same: at most 0.9 mm further, no fold, gap or stray hair.

**Build:** `depth_fit.py run`, its `own.npz` to `source/head-owyn-b16/` (likeness: share only), `expr_keys.py` and `head_b16_build.py` to the share's `scripts/`, exec the
build in an empty Blender file, then step 4 of [b15](#head-owyn-b15-smaller-nostril-openings-no-false-pits-round-the-eyes-2026-12-26).

**Checks:** 4.42 MB (b15 4.16), sha256 `8d41697fcc45`. Lip-sync eval: the same as b15 but for rounded width, 81.2 against 81.1 %. No hair enters the mouth in any key.

**Over his videos and the capture** ([overlay](../architecture/lipsync-spec.md#53-the-head-over-his-video-owyn-vwb30), owyn-9ah.141), mean error in mm, b15 / b16:

| | reading, our lip-sync | expressions, ours | capture, key for each | capture, his curves |
|---|---|---|---|---|
| corners out | 1.30 / 1.30 | 2.45 / 2.17 | 1.86 / 1.86 | 1.72 / 1.55 |
| corners up | 1.42 / 1.38 | 2.85 / 2.82 | 2.20 / 2.00 | 2.37 / 2.29 |
| mouth width | 2.60 / 2.61 | 4.92 / 4.36 | 3.71 / 3.70 | 3.44 / 3.09 |
| one corner higher | 0.65 / 0.67 | 1.07 / 1.12 | 1.14 / 1.03 | 1.13 / 1.12 |
| lower lip | 2.67 / 2.64 | 3.68 / 3.83 | 2.83 / 2.81 | 2.48 / 2.44 |

- **Smirks are his now:** one corner is 3.8 / 4.1 mm higher (left / right), his 3.8 / 4.9, b15's 1.5 / 1.9. Speech is unchanged; open smiles are a little wider.
- **The cheek puff overshoots from the front:** width +4.4 mm, his +2.2 (b15 0.6). The depth wanted that size; Owyn decides.
- **Smiles are still small**, 1 mm outward against his 5: his own choice (owyn-5v7.58).
- **Lip curls still fall short:** upper lip 2.1 up, his 4.8; the lower one opens the mouth 3.5, his 4.2 (b15's nearest key 8.4).
- **Not measured here:** depth, and mouth or jaw going sideways. For those only the depth fit counts.

**In the likeness suite** (`full-202612310258-head-owyn-b16` against the live b15's `full-202612310202-head`, same code): 53 of 54 checks pass on both, none
blocking fails. The one that fails, `hair.scalpGap`, is 21.4 mm² on both. Nothing was waived.

## head-owyn-b15: smaller nostril openings, no false pits round the eyes (2026-12-26)

Owyn on b14: adjust the nostril opening, and some really deep pocks under the eyes look like texture, not him. b15 is b14 with those two changes
(owyn-9ah.119). It is built from b13 again, since b14's cavities can't be undone.

1. `$PY tools/likeness/nostrils.py $S head-owyn-b14` and `$PY tools/likeness/pocks.py $S head-owyn-b14`: what is wrong
   ([likeness-tests](likeness-tests.md#nostrils-and-pits)).
2. `$PY tools/blender/head_b15_texture.py $S` (5-10 minutes): skin and normal map.
3. Copy `head_b14_nose.py`, `head_b14_build.py`, `head_b15_nose.py` and `head_b15_build.py` to the share's `scripts/`, exec the b15 build in an
   **empty** Blender file, load an empty file.
4. Fix → optimise → `texture.py <b15.glb> <b15.raw.glb> <out> eyeLines=1 strandSeed=11` → `art-glb.mjs check`.

**Nostrils.** From the side b14's were too large and too round. What the page draws dark, mm² left / right:

| seen from | b14 | b15 |
|---|---|---|
| profile, 90° | 35 / 30 | 25 / 25 |
| 45° | 23 / 18 | 14 / 15 |
| straight ahead | 0 / 0 | 0 / 0 |
| 20° below | 6 / 4 | 5 / 6 |

The target is his photos' colour: about 24 mm² of very dark skin in profile, the median of three photos and two scans that spread from 11 to 45. The scans' shape can't help: their
nostrils are smoothed shut (0 mm²). In near profile his is a slanted slit. The inner edge moved off the partition, the opening is narrower, its walls fall more gently, and it gets dark with depth instead of at the
edge. Still 7 mm deep. The arch, measured on the finished rims, is 2.5 / 2.6 mm (b14 2.8 / 2.9 in the same measure, b13 1.3 / 0.4).

**Pits.** Two causes, over 34.6 cm² of skin round the eyes:

- *Relief, b14's own mistake.* Short dark marks got the depth of a crease. A groove now has to be dark over 3 mm too, a round pit is at most 0.06 mm
  deep (0.22 on a crease), and brow hairs carve nothing.
- *Skin image, since b12.* Of 316 round dark spots, 148 are in only one photo (110 of those in 5707, or in 5707 and 8CC2, which are one session) and 45 in none: brought
  down to an ordinary pore. 57 are his but were darker than in the photos: now as dark as there. 37 are his and right, 29 lie on his lines.

| | b14 | b15 |
|---|---|---|
| pits in the relief / over 0.15 mm / deepest | 99 / 25 / 0.69 mm | 48 / 2 / 0.20 mm |
| round dark spots in the skin image / over 0.3 (log light) | 373 / 25 | 240 / 9 |
| the same under the eyes and on the lower lids, over 0.15 | 122 | 36 |
| his lines, darkness over 3 mm: lids / under the eyes / crow's feet | 0.102 / 0.089 / 0.112 | 0.101 / 0.078 / 0.111 |
| his lines, depth in mm: the same places | 0.17 / 0.14 / 0.37 | 0.20 / 0.12 / 0.28 |

What is left and dark is mostly in the photos too; a photo shows a spot by chance 5 % of the time. The crow's feet lost depth partly because pits had counted as lines.

**In the likeness suite** (`full-202612270634-head-owyn-b15` against b14's `full-202612270647-head-owyn-b14`, same code): 53 of 54 checks pass on both, none
blocking; both fail `hair.scalpGap`, b15 by more (104 against 41 mm², limit 15; b13 104). GLB 4.16 MB, sha256 `0587622f48e8`.

| log2 against the photos unless noted | b14 | b15 |
|---|---|---|
| lids / crow's feet | -0.23 / -0.20 | -0.24 / -0.29 |
| evenness round the eyes (at least -0.6) | -0.52 | -0.42 |
| DISTS face (less is closer) | 0.202 | 0.199 |
| **worse, inside the limits:** detail under the eyes (at least -0.6) | 0.00 | -0.24 |
| left-right difference (2.5) | 1.56 | 1.86 |
| odd spots round the eyes (0.05) | 0.031 | 0.036 |

Part of b14's detail under the eyes was the false spots. The strand seed is 11: with b14's (3) the beard had gaps.

## head-owyn-b14: nose top, nostrils, pores round the eyes (2026-12-26)

Owyn on b13: the top of the nose a bit narrower (could the measurements be off?), the nostril arch a little higher, the nostrils deeper, the
pores under and around the eyes too deep; "the rest looks great". So b14 is b13 with those four changes (owyn-9ah.116).

1. `$PY tools/likeness/nose_audit.py $S $S/source/head-owyn-b13/scans-placed.npz head-owyn-b12 head-owyn-b13`: the audit below.
2. `$PY tools/blender/head_b14_texture.py $S`: skin and normal map, and a table of pore depth per area.
3. Copy `head_b14_nose.py` and `head_b14_build.py` to the share's `scripts/`, exec the build in an **empty** Blender file, load an empty file.
4. Fix → optimise → `texture.py <b14.glb> <b14.raw.glb> <out> eyeLines=1 strandSeed=3` → `art-glb.mjs check`.
5. `$PY tools/blender/head_b14_nose.py $S`: the tables below from the finished head.

**Were the measurements off? Yes, b13's table missed the place he means.** It cut the nose at 2 mm below the eye line and then at 18 mm; the upper
bridge between them was never listed, and there b13 was up to 3.6 mm wider than scan 1. `nose_audit.py` cuts across the nose's own axis instead, from the
deepest point of the root (0) to the tip (1). Width 4 mm under the crest, mm, eyes 60 mm apart:

| along the nose | b12 | b13 | b14 | scan 1 | scan 2 |
|---|---|---|---|---|---|
| 0, the root | 16.7 | 13.4 | 11.6 | 15.0 | 16.2 |
| 0.15 | 16.8 | 13.8 | 11.9 | 14.0 | 16.6 |
| 0.30 | 16.5 | 13.8 | 12.0 | 10.2 | 15.6 |
| 0.45 | 15.8 | 13.4 | 11.9 | 12.1 | 13.8 |
| 0.60 | 16.6 | 14.2 | 13.5 | 14.9 | 13.5 |
| angle between the side walls at 0.15 | 133° | 113° | 98° | 107° | 129° |

What each doubt is worth:

| doubt | finding |
|---|---|
| height relative to the eye line | ±2 mm changes the width by 0.8 mm at most, 1.6 on scan 1 at 0.15 |
| scan 2's scale | fitted again without the nose: 0.3 % different. Not off |
| scan smoothing | triangles of 2.2-2.9 mm there make both scans read 0.3-1.0 mm too **wide** |
| brow hair | above the root the scans include it (side walls at 136-140°), so they can't speak for the width there |
| the scans themselves | they differ by 5 mm at 0.30, so neither is the truth |
| face landmarks | useless for this: from b12 to b13 the root got 20 % narrower and they moved 0.2-1.5 % |
| photos | in the two evenly lit ones the shading of the side walls is about 1 mm closer together than b13's at the top, the same lower down |

So about 2 mm narrower (0.15 of the width), most of it on the upper bridge, where scan 1 and the photos agree with him. At the root itself b14 is
narrower than both scans; there his word counts, as with b13.

**Nostrils.** b13 had dimples about 2 mm deep and no opening. b14 has cavities 7 mm deep, on a mesh refined only there; the
rims rise in the middle and keep their ends: arch left / right 1.3 / 0.4 mm in b13, 2.3 / 1.6 in b14. The client's light bake is too coarse
for a nostril, so the head says how deep each point is (`_hollow`, [client.md](../architecture/client.md#skin-shading-and-lighting)).

**Pores round the eyes: yes, the relief was off, but not by a wrong normal map.** Green channel and tangents are right, and compression only flattens. The
client also read every dark speck in the skin image there as a groove, on top of the normal map (both act from 5 to 17 mm off the lids).
b14's normal map has his lines, found by their length (not only them: short dark marks at the crow's feet got a crease's depth too, corrected in b15), and the head tells the client to skip its own relief (`eyeLines`). Mean slope at 0.2-1 mm, and depth of the clearest
5 % of the lines:

| | slope: b13 / b14 | lines, mm: b13 / b14 |
|---|---|---|
| lids, to 5 mm | 0.274 / 0.129 | 0.31 / 0.34 |
| under the eyes, 5-9 mm | 0.179 / 0.050 | 0.06 / 0.10 |
| under the eyes, 9-15 mm | 0.113 / 0.042 | - |
| crow's feet | 0.769 / 0.240 | 0.49 / 0.59 |
| cheek, for comparison | 0.044 / 0.044 | - |

**Two traps.** Triangulating the whole head for the refinement changed its shading everywhere and frayed the beard's edge (0.71 to 0.86 mm, on every strand
seed), so only the cut faces are triangulated. And a new vertex count moved the sideburn check onto the cheek; the anchors now keep their
places ([realism-loop](realism-loop.md)).

**The lip checks measured beard.** The first suite run failed b14 on `skin.lips.bare` (0.107, limit 0.1) and `skin.lips.outlier` (0.064, limit 0.05), though its lips
are b13's, vertex for vertex and texel for texel. The face detector draws the lower lip up to 3 mm too low on his left, and the new nose moved that line by another
0.35 mm. 83 % of the "pale lip" was beard and skin below it; on the real lips it is 0.3 % for both heads. So the lips are now measured inside the head's own lip border
(`data/art/lip-border.json`, traced from the skin map), closer to the edge than before (1 mm instead of 1.8) and with the same limits.

**In the likeness suite** (`full-202612261922-head-owyn-b14` against b13's `full-202612261932-head-owyn-b13`, same code): 53 of 54 checks pass on both, none
blocking; both fail `hair.scalpGap`, b14 by less (41 against 104 mm², limit 15). GLB 4.18 MB, 77,486 triangles, sha256 `0b17ca00efcb`.

| log2 against the photos unless noted | b13 | b14 |
|---|---|---|
| lids / under the eyes / crow's feet | -0.29 / 0.03 / -0.22 | -0.23 / 0.00 / -0.20 |
| odd spots round the eyes (limit 0.05) / evenness (at least -0.6) | 0.043 / -0.53 | 0.031 / -0.52 |
| DISTS face (less is closer) | 0.210 | 0.202 |
| **worse, inside the limits:** left-right difference (2.5) | 1.45 | 1.56 |
| eyes, LPIPS (no limit) | 0.319 | 0.328 |
| lips' detail | -0.39 | -0.44 |

These come from unlit colour and whole-picture scores; the pores' depth is in the slope table above.

## head-owyn-b13: his nose, and a skin from everything known about it (2026-12-26)

b12 with three changes (owyn-9ah.112). Lips and jaw: [lipsync-spec 5.6](../architecture/lipsync-spec.md#56-rounder-lips-a-calmer-jaw-owyn-9ah112)
(in the client, for b12 too). Nose and skin: below. Every shape key moves as in b12.

`PY=~/.cache/owyn-ai/realism-py/bin/python`, `S` = the share:

1. `$PY tools/likeness/scans.py $S --surface $S/source/head-owyn-b13/scans-placed.npz head-owyn-b12`: both scans in the head's place.
2. `$PY tools/blender/head_b13_nose.py $S`: writes `nose.npz`, prints the nose table below.
3. `$PY tools/blender/head_b13_sources.py $S` (15 minutes): eight photos and both scans on the head's surface, `sources.npz`. It needs the renders
   (`work/`) of b12's suite run, which the job deletes after three newer runs of the same head.
4. `$PY tools/blender/head_b13_texture.py $S` (1 minute): `skin-lines.png` (2048²) and `normal.png` (1024²), and a table per area.
5. Copy `head_b13_build.py` to the share's `scripts/`, exec it in an **empty** Blender file, load an empty file.
6. Fix → optimise → `texture.py <b13.glb> <b13.raw.glb> <out> strandSeed=5` (owyn-export §3) → `art-glb.mjs check`.

GLB 4.01 MB, 71 210 triangles, sha256 `3eb51a2ed39b`.

**Nose.** Owyn on b12: still a bit big; his is big too, but narrower where it meets the brow, with a sharper bridge, a less bulbous tip and nostrils a little
more arched. mm, eyes 60 mm apart; heights from the eye line:

| | b12 | b13 | scan 1 | scan 2 |
|---|---|---|---|---|
| width 6 mm above, 3 mm behind the ridge | 23.0 | 21.1 | 24.3 | 29.6 |
| 2 mm above | 17.4 | 14.4 | 15.8 | 19.8 |
| 2 mm below | 14.9 | 11.4 | 13.6 | 14.9 |
| bridge, 18 mm below | 13.7 | 11.1 | 9.0 | 10.8 |
| radius of the bridge's crest | 7.1 | 3.9 | 4.0 | 4.6 |
| tip width, 3 / 6 mm behind its front | 14.4 / 19.8 | 13.0 / 18.0 | 12.6 / 17.9 | 12.5 / 19.3 |
| tip volume, cm3 | 1.82 | 1.67 | 1.64 | 2.22 |
| tip in front of the bridge's root | 14.7 | 13.9 | 15.3 | 13.9 |
| width at the wings | 30.1 | 29.1 | 29.3 | 29.7 |
| arch of the nostril rims, left / right (corrected with b14: first measured on the skin between the nostrils) | 0.6 / -0.1 | 1.3 / 0.4 | - | - |

- The scans agree with him on the bridge and the tip. At the root of the nose they don't ask for it to be narrower; there his word counts.
- A first version also pulled the tip and wings in. It left both scans by up to 1 mm, and he had not asked for a shorter nose, so it was dropped.

**Skin.** Outside b12's eye and mouth areas, on bare skin (38 % of the front):

| band | from |
|---|---|
| < 1.4 mm: pores, fine lines | one photo per place, the one that looks straightest at it: 5707 34 %, F66C 21 %, 4632 17 %, 8CC2 13 %, BCB6 12 %, E5AF 2 % |
| 1.4-5 mm | mean of the photos |
| 5-14 mm and hue | photos 75 %, scan 1 13 %, scan 2 12 %, shading taken off each |
| lids, lips, corners | b12's (photos 5707 and 8CC2), lips and corners 1.25 times as strong, eyes 1.2; most of it on the lines he has there; dark or light patches wider than 2.5 mm are evened out |

- **What the scans are good for:** with the photos' mean they correlate 0.25 / 0.21 (scan 1 / 2) in lightness and 0.37 / 0.22 in redness from 5 to 14 mm; one photo
  with the others 0.22-0.55 and 0.46-0.78. So they count for a quarter there and not at all in detail.
- 5C52 and A89B are not used: the suite scores against them too, so they show whether the gain is real.
- **The encoder was the largest single loss.** `gltf-transform optimize` left 155 KB of b12's skin; at quality 90 (296 KB) lids, corners and lips gain 0.25 to 0.4 log2.
- **Around the eyes, evening out costs likeness.** Real skin has strong lines with plain skin between. A first fix for off-colour spots lightened his
  creases too and `skin.eyes.even` fell below its limit (-0.67); it now leaves everything finer than 2.5 mm alone (`EYE_ODD`, `EYE_LINES`).
- **The forehead stays below the photos in the suite** on purpose. Raising the image until the number fitted gave it two to four times the
  photos' own detail, which would read as grit. What is missing is shine on pores and lines, so its relief is twice as deep instead.

**In the likeness suite** (`full-202612260728-head-owyn-b13` against the live b12's `full-202612260831-head`, same code): 53 of 54 checks pass on both, none blocking.
Both fail `hair.scalpGap` (Owyn's shorter hair). log2 against the photos unless noted, 0 = the same:

| | b12 | b13 |
|---|---|---|
| pores | -0.31 | -0.11 |
| red blotches | -0.49 | -0.18 |
| saturation | -0.12 | -0.02 |
| tone of the areas, dE | 2.8 | 2.3 |
| shading left in the skin | 1.18 | 1.14 |
| lids / under the eyes | -0.44 / -0.02 | -0.29 / 0.03 |
| crow's feet / inner corners | -0.25 / -0.12 | -0.22 / -0.02 |
| lips / lip border / mouth corners | -0.38 / -0.41 / -0.38 | -0.39 / -0.35 / -0.34 |
| evenness round the eyes (limit -0.6) | -0.51 | -0.53 |
| DISTS cheek / face (less is closer) | 0.191 / 0.215 | 0.178 / 0.210 |
| **worse, inside the limits:** left-right difference (2.5) | 1.03 | 1.45 |
| lip colour (5.5) / bare lip specks (0.1) | 4.0 / 0.01 | 5.0 / 0.07 |
| inner corners' match (at least 0.6) | 0.74 | 0.69 |
| lid edge (0.3; jumps between runs) | 0.17 | 0.27 |

**Against the scans' surface** (`scans.py --surface`; median mm). Lips, chin and jaw are his beard and another expression on the scans:

| | b12 / b13 to scan 1 | to scan 2 |
|---|---|---|
| forehead | 0.46 / 0.46 | 0.63 / 0.63 |
| brow | 0.86 / 0.85 | 0.66 / 0.67 |
| radix and bridge | 0.86 / 0.91 | 0.83 / 0.92 |
| nose tip | 0.81 / 1.13 | 1.11 / 1.03 |
| alae | 0.42 / 0.95 | 0.71 / 0.93 |
| under the eyes | 0.40 / 0.40 | 0.74 / 0.73 |
| cheeks | 0.41 / 0.41 | 0.60 / 0.59 |
| nasolabial fold | 1.31 / 1.31 | 0.43 / 0.41 |
| lips | 1.85 / 1.73 | 4.55 / 4.48 |
| chin | 1.98 / 1.98 | 2.37 / 2.23 |
| jaw | 3.43 / 3.44 | 1.86 / 1.84 |

**Colour and detail per area**: dE to the source (light taken off both, face means equal), then log2 of the detail against it (photos < 1.4 mm, scans 1.4-5 mm):

| | photos: b12 / b13 | scan 1 | scan 2 |
|---|---|---|---|
| forehead | 1.6 / 0.7, 0.44 / 0.72 | 2.0 / 0.6, 0.13 / 0.08 | 2.5 / 1.1, 0.54 / 0.49 |
| brow (bare part) | 0.8 / 1.8, 1.43 / 0.48 | 3.3 / 4.5, 0.75 / -0.70 | 5.0 / 6.3, 0.85 / -0.60 |
| radix and bridge | 5.8 / 3.9, 0.11 / 0.07 | 3.9 / 2.1, -0.20 / -0.12 | 1.5 / 1.7, -0.16 / -0.08 |
| nose tip | 5.7 / 3.0, -0.18 / 0.07 | 4.1 / 4.0, -0.94 / -0.57 | 5.1 / 6.3, -0.85 / -0.49 |
| alae | 9.9 / 4.2, -0.98 / -0.11 | 5.8 / 2.4, -1.22 / -0.67 | 2.1 / 4.4, -1.04 / -0.49 |
| under the eyes | 2.8 / 2.1, 0.27 / 0.62 | 9.1 / 8.5, -1.60 / -1.23 | 6.8 / 6.2, -0.96 / -0.62 |
| cheeks | 1.6 / 0.9, 0.40 / 0.76 | 4.8 / 3.4, -0.03 / 0.10 | 7.6 / 6.2, -0.02 / 0.10 |
| nasolabial fold | 1.9 / 1.2, 0.53 / 0.57 | 10.5 / 8.4, -1.85 / -1.17 | 16.3 / 13.9, -1.60 / -0.92 |

The photo column is a mean of six photos, which is softer than any one of them, so its detail reads high by about 0.4.

## head-owyn-b12: b10's shape, b11's lips, more of his lines (2026-12-25)

Owyn on b11: a better mouth, but the nose too wide at the top and the skin under the eyes puffy; and he has more lines around his eyes
(owyn-vwb.37). So b12 is exactly b10 at rest, with b11's three lip keys and a new skin image.

1. Skin, on the Mac: `PY=~/.cache/owyn-ai/realism-py/bin/python`, then
   `$PY tools/blender/head_b8_texture.py <share root> OUT8=head-owyn-b12 LIP_GAIN=1.5 LIP_UP=0.2 LIP_DOWN=0.5` (b8's skin with more of the
   lip lines in his photos) writes `source/head-owyn-b12/skin.png`. Put that image into a copy of b10's raw GLB (the `head` material's
   base-colour image) and run `$PY tools/realism/texture.py <b10.glb> <that raw.glb> source/head-owyn-b12/skin-lines.png eyes=1.8 detail=1.05`:
   his lines around the eyes 1.8 times as strong, the smooth skin between them a little smoother.
2. Copy `lip_keys.py` and `head_b12_build.py` to the share's `scripts/`; exec the latter in an **empty** Blender file, then load an empty file.
3. Fix → optimise → `art-glb.mjs check` → `npx tsx tools/lipsync/eval.ts --head <glb>`.

The client adds relief to those lines ([client.md](../architecture/client.md#skin-shading-and-lighting)). GLB 3.82 MB, sha256 `cf21247c6797`.

**Suite** (`realism:full`, 54 checks, same code; a9 was the live head then):

| | a9 | b10 | b12 |
|---|---|---|---|
| passed, blocking failures | 35, 10 | 46, 2 | 49, 0 |
| `skin.lips.detail` (±0.6) | -0.41 | ✗ -0.81 | -0.38 |
| `skin.eyes.even` (≥ -0.6) | -0.26 | ✗ -0.65 | -0.51 |
| `skin.canthus.detail` (±0.6) | 0.09 | ✗ -0.60 | -0.12 |
| `skin.crowsFeet.detail` / `skin.underEye.detail` | 0.16 / 0.18 | -0.35 / -0.20 | -0.25 / -0.02 |
| `skin.pores` (≥ -0.4) | -0.36 | -0.34 | -0.30 |

b12 fails no check that a9 passes. What it fails, all advisory: beard height, edge jag, contact shadow, coverage, and the sideburn dip.
Those checks read the unlit skin. On lit renders the detail against his photos (log2) went from -0.54 to -0.09 on the lids, -0.43 to 0.10 under the eyes,
-0.94 to -0.43 at the crow's feet and -0.81 to -0.26 at the inner corners. Seven more drawn lines per eye instead had made the detail more uniform (-0.40 to -0.87 under the
eyes) and the match with his photos lower (0.44 to 0.39), so they were dropped.

**What b11's relief had done** (mm, b11 minus b10; b12 is 0 everywhere): +0.5 to +0.8 across the top of the nose and between the brows, which makes
the bridge read wide although its measured width is the same; +0.9 to +1.2 on the inner cheek beside the fold with -0.6 to -0.8 on the outer
cheek, which leaves a bulge below the eye.

**Two scans** (`tools/likeness/scans.py`; mm at 60 mm between the eyes). Owyn's scan of 2026-12-25 fits the first to 0.43 mm (without the worst 15 %
of points), from many starting positions. It came out a third too small (factor 1.50), so its size isn't used. Its skin image has 0.37 mm per texel on
the face, the first scan's 0.40, his photos about 0.12: no use for skin detail.

| | scan 1 | scan 2 | b10 = b12 | b11 |
|---|---|---|---|---|
| nose width 9 mm above the eye line, 3 mm behind the ridge | 37.1 | 38.6 | 32.3 | 33.0 |
| 4 mm above | 18.8 | 24.8 | 19.7 | 19.7 |
| 2 mm below | 13.6 | 14.7 | 14.9 | 14.9 |
| skin under the eyes, over the cheek | 1.2 | 0.7 | 1.7 | 1.5 |
| brow over the forehead | 6.0 | 4.0 | 3.7 | 5.3 |
| cheek over the fold | -12.3 | -14.4 | -13.7 | -12.7 |

- The second scan minus the first (mean, spread): bridge -1.0, 1.5; between the brows -0.6, 0.3; brow -0.6, 0.9; under the eyes -0.6, 1.6; cheek
  0, 1.4; forehead 0.6, 1.3; beside the fold -2.1, 3.0; lips -4.9, 1.5 (his mouth was held differently). So relief below about 1 mm is scan noise, and most of what b11 added is
  below that.
- At the brow and the fold, the two places b11 took from the first scan, the second one sides with b10. Between the brows the two scans' mean is nearer b11
  (0.0 against b10's -0.6 mm), but they differ by as much there.
- b10 stands 0.8 mm proud of both scans under the eyes. Left as it is: it is within their noise and Owyn prefers b10's; the place to go if he still finds it puffy.

## head-owyn-b11: lips that arch and drop, and the scan's relief (2026-12-25)

b10 with what Owyn's notes on the video overlay asked for (owyn-vwb.35). Why, and the numbers:
[lipsync-spec 5.4](../architecture/lipsync-spec.md#54-his-notes-on-the-overlay-brows-lips-and-lines-owyn-vwb35).

1. On the Mac: `~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b11_relief.py <share root>`. It compares b10 with the Scaniverse
   scan (aligned by b1's `wrap.json`) on bare skin only: brow, the hollow above it, the cheek beside the nasolabial fold. Lids (shut in
   the scan), nose, mouth and beard stay. Writes `source/head-owyn-b11/relief.npz`; it comes from his scan, so it stays on the share.
2. Copy `tools/blender/lip_keys.py` and `head_b11_build.py` to the share's `scripts/` (and wait for the copy before the next step).
3. In an **empty** Blender file: `g = {"SHARE": ...}`, then exec `head_b11_build.py` (`SRC`, `ASSET` default to b10, b11). It moves the
   resting face and every key by the relief, takes the hair cards along, adds `lipDrop`, `lipArch` and `lipCover`, exports and saves.
   Load an empty file afterwards.
4. Fix → optimise → `art-glb.mjs check`, then `npx tsx tools/lipsync/eval.ts --head <glb>`.

- The relief moves 275 vertices, 1.7 mm at most. The brow stands 5.1 / 5.8 mm (left / right) over the forehead: scan 5.6 / 6.5, b10
  3.6 / 4.0. The cheek beside the fold is 1.2 mm nearer to the scan's, of 1.9 mm missing.
- Sizes of the lip keys are `P0` in `lip_keys.py`, in mm at 60 mm between the eyes; pass `LIP_KEYS` to override. A change of size needs a new
  `response.ts sample` and `fit.ts --write --prior 5`.
- Likeness and realism suite (repeatable version, b10 and b11): both pass 45 checks and fail 9, 4 and 2 of them blocking. The remaining
  blocking ones, beard height and evenness around the eyes, are b10's too. New non-blocking fails: base-colour seams 4.1 to 5.9 dE/mm although
  the texture is the same, the largest scalp gap (inside its noise), and eye opening, where one photo of six is misread.
- Textures, eyes, teeth, tongue and all other keys are b10's. GLB 3.82 MB, sha256 `e8700f243288`.

## head-owyn-b10: Owyn's face pulls on b8's skin (2026-12-24)

b9 with the changes Owyn made in Face pulls (`mouthSmile*`, `mouthPress*`, `mouthUpperUp*`; owyn-vwb.32,
`tools/blender/pulls/head-owyn-b10.json`) and b8's skin image. Built with the b9 steps below, plus `"SKIN": "head-owyn-b8"`:
`SRC` head-owyn-b9 (the head he tuned), `ASSET` head-owyn-b10.

- The bake is within 0.057 mm of what the editor showed. Every other stream of the raw GLB is identical to b9's, the skin to b8's.
- Lip-sync evaluation: P/B/M 100 %, F/V 95.5 %, CH/SH 95.2 %, as b9. Mouth holes: 0 px.
- The smile is flatter and smaller than b9's: [lipsync-spec 1.5](../architecture/lipsync-spec.md#15-the-smiles-direction-since-head-owyn-b9-owyn-vwb31).
- GLB 3.80 MB, sha256 `0f58d5469d9a`.

## head-owyn-b9: the smile pulls outward (2026-12-24)

b7 with six changed keys (`mouthSmile*`, `cheekSquint*`, `mouthPress*`; owyn-vwb.31). Why, and the numbers:
[lipsync-spec 1.5](../architecture/lipsync-spec.md#15-the-smiles-direction-since-head-owyn-b9-owyn-vwb31). Everything else is b7's. The
same steps bake any change Owyn makes in [Face pulls](../architecture/client.md#face-pulls):

1. Save the copied JSON as `tools/blender/pulls/<new head>.json`; copy it and `tools/blender/face_pulls.py` to the share's `scripts/`.
2. In an **empty** Blender file: `g = {"SHARE": ..., "SRC": "head-owyn-b7", "ASSET": "head-owyn-b9", "PULLS": "<path or JSON>"}`, then exec
   `face_pulls.py`. `SRC` must be the head the JSON was made on. Load an empty file afterwards.
3. Fix → optimise → `art-glb.mjs check`.
4. `npx tsx tools/lipsync/pulls.ts compare <SRC.glb> <json> <ASSET.glb>`: the bake must match what the client showed (b9: within
   0.05 mm, unchanged keys 0.000), then `npx tsx tools/lipsync/eval.ts --head <ASSET.glb>`.

The maths exists twice (`src/facepulls.ts`, `face_pulls.py`): change both together. b9 has b7's skin. To take a newer skin
from another head, add `"SKIN": "<head>"` in step 2.

## head-owyn-b7 and a12: upper-face rig (2026-12-24)

b6 and a11 with rebuilt brow, lid, cheek and nose keys plus three correctives (owyn-vwb.25). What each key does, in mm:
[lipsync-spec 1.4](../architecture/lipsync-spec.md#14-upper-face-keys-since-head-owyn-b7--a12-owyn-vwb25).

1. Copy `tools/blender/face_keys.py` and `head_b7_build.py` to the share's `scripts/`.
2. In an **empty** Blender file (reset it in a separate call, or the exporter has no window context):
   `g = {"SHARE": ..., "SRC": "head-owyn-b6", "ASSET": "head-owyn-b7"}`, then exec `head_b7_build.py`. It loads `SRC`, writes the
   keys, copies the motion to the hair cards, exports and saves. Load an empty file afterwards.
3. Fix → optimise → `art-glb.mjs check` (it reports the rig keys).

Geometry at rest, textures and mouth keys are `SRC`'s, so a newer skin only needs steps 2-3 again. Strengths are `P0` at the top
of `face_keys.py`; pass `FACE_KEYS` to override. Lids clear the eyeball in every tested mix (at least 0.25 mm on b7, 0.07 on a12).

b7 was rebuilt this way on the final b6 (owyn-9ah.93); the first build had an early b6 skin. Its skin image is now byte-identical to
b6's, every other stream to the first b7's, and the lip-sync evaluation and mouth holes (0 px) are unchanged. GLB 3.79 MB, sha256
`c11219ce043e`.

## head-owyn-b5: skin (2026-12-24)

b4 with a new skin image (owyn-9ah.64). Owyn preferred b4's shape, but its face texture didn't blend. Every other stream of
the raw GLB (geometry, keys, beard maps, hair, eyes, mouth parts) is byte-identical to b4's. Why the old skin failed:
[realism-loop.md](realism-loop.md#why-the-b2b3-skin-looks-wrong).

1. `tools/blender/head_b5_texture.py <share root>` on the Mac (about 1.5 minutes; the `realism-py` env of the likeness suite;
   no Blender). It reads b4's raw GLB (shape, scan skin) and a2's (the photo skin a9 to a11 are made from; same UVs) and
   writes `source/head-owyn-b5/skin.png` and `texture.json`.
2. `head_b5_build.py` in an empty Blender file: swaps the image on b4, exports, saves. Then fix → optimise → check.

| Band | Source |
| --- | --- |
| Tone, above 12 mm | Photo, bare front skin only. Shading fitted on the normals is removed, left and right are averaged (80 %), and the result is diffused into everything the photo didn't see squarely: sides, beard, scalp, neck, ears |
| Relief, 2.5-12 mm | Lightness 45 % scan (it follows this head's shape) and 55 % photo; redness from the photo |
| Detail, under 2.5 mm | Photo. Where it is weaker than on clean cheek and forehead skin, noise with that skin's spectrum and colour correlation fills it up |

- **Seams:** the front of the face is one UV island at 0.11 mm per texel; the cheek sides are others at 0.3. The bands above
  2.5 mm are therefore computed on the mesh (welded across UV borders, split to about 1 mm) and not in the image, so no
  island border or source mask shows as a step.
- Lips, lids, brows and nostrils keep the photo's colour relative to the skin around them; the lids at 80 % contrast,
  since part of it is shadow that the client adds itself.
- Scalp underpaint and stubble are `head_a3_skin`'s, from b4's own hair roots.
- **No other skin maps:** the GLB has only a base colour. Normal detail, roughness, ambient occlusion and scattering come
  from the mesh and a tile in the client (`src/skin.ts`), so they follow the unchanged geometry.

GLB 3.60 MB (b4 3.60). The mouth holes and the lip-sync evaluation are identical to b4's.

## head-owyn-b6: skin around the eyes and mouth (2026-12-24)

b5 with only the skin image changed, and only around the eyes and mouth (owyn-9ah.90). Owyn on b5: "blocky patches and weird
colours" there. Found by numbers alone; no textured image was viewed:

- **Shared texels.** On the lips and lids, hidden faces use the same UV space as visible ones. b5 took those texels for
  mouth interior and copied a2's image there, which is one flat skin colour. About two thirds of the visible lips were no redder
  than the cheek.
- **A patchwork source.** b5 kept a2's own colour on lips, lids and brows. a2 switches per triangle between sharp photo and
  flat fill: 22 % of the upper lid rim, 26 % of the lower lip.
- **Chroma blocks.** The front photo crop has 16 px (2.3 mm) JPEG colour blocks: colour steps at the block borders are about
  3 times those elsewhere.
- **Hair and shine baked in:** lashes, brow and moustache hairs, and glare on the lower lip.

`tools/blender/head_b6_texture.py <share root>` (Mac, 1.5 minutes) re-runs b5's script, checks that it reproduces b5, then
rebuilds up to 11-15 mm around the eyes and 9-14 mm around the lips with feathered edges:

- Visible faces get their texels back.
- Colour: b5's bare-skin tone and softened relief, plus smooth lid and lip tints. The tints start from medians over nine
  photos, relative to each photo's own cheek; lid tints are weakened because the client adds its own shadow. The lash-line
  shade and the redder inner lip are set by hand.
- Detail: noise with his cheek's spectrum. The photo's lightness detail stays where it looks like skin.

Then `head_b5_build.py` with `SRC` head-owyn-b5 and `ASSET` head-owyn-b6, fix, optimise and check. GLB 3.60 MB; every other
stream, the mouth holes and the lip-sync evaluation are identical to b5's. Scores:
[realism-loop.md](realism-loop.md#b6-result).

## head-owyn-b8: his own detail around the eyes and mouth (2026-12-24)

b7 with only the skin image changed, inside b6's masks (extended to 2-4 mm from the nostrils, where b5's moustache hairs were left on the skin; owyn-9ah.94). All 364 geometry, key and attribute streams of the raw GLB are
identical to b7's, and so are the mouth holes (0 px) and the lip-sync evaluation. b6 kept the photo's detail only where it was as weak as
on the cheek, which removed lid folds, crow's feet and creases and put even noise in their place.

`tools/blender/head_b8_texture.py <share root>` (Mac, 2.5 minutes) re-runs b6's script, checks that it reproduces b6, then:

- **Source:** the front photo's HEIC, decoded losslessly to `Head/png/` on the share, instead of the JPEG crop, so there are no 16 px
  colour blocks to hide. It is placed by the a2 projection, so it lines up with the rest of the face. A second photo of the same
  session is averaged in (up to 35 %) where the two agree, which lowers noise. Nothing is mirrored or averaged left to right.
- **Bands:** b6's colour stays above 6 mm. Below that the photo's lightness replaces b6's, plus part of its colour. Brightening is
  limited more than darkening, because shine is light and folds are dark.
- **Hair:** lashes, brow and beard hairs are found as thin dark lines, only where hair grows, and filled from the skin between them.
  Generated grain is used only there. Around the lips, under the beard, b6's skin keeps half its share.
- **Lips:** his lines come back as light and dark; the colour above 2.5 mm stays b6's.
- The other two front photos are held out for the checks.

Then `head_b5_build.py` with `SRC` head-owyn-b7 and `ASSET` head-owyn-b8, fix, optimise and check. GLB 3.79 MB, sha256 `01bebfba3817`.
There is no separate b6 with this skin, since b7 is b6 plus the rig. The hidden faces that share texels with the lips and lids
(owyn-9ah.92) still do: visible faces are painted last, as in b6. Scores: [realism-loop.md](realism-loop.md#b8-result).
