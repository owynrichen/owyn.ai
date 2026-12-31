---
name: owyn-likeness
description: Turn Owyn's photos (owyn.ai-assets/Head, HEIC) into a realistic, web-budget head mesh with ARKit 52 blendshapes and Oculus viseme shape keys, ready for owyn-export. Options, tradeoffs, the recommended spike path, required shape-key names, budgets and privacy rules.
---

# Likeness: photos -> rigged head

Load `owyn-blender-conventions` first. Track each step as a bead under the likeness epic.

## 1. Prepare the photos (on the Mac)

The originals in `Head/` are read-only. Convert copies to JPEG with `sips` (keeps EXIF, no extra deps):

```sh
D=$(npm run -s art:paths | node -pe 'JSON.parse(require("fs").readFileSync(0)).dev.photos')
mkdir -p "$D/jpg"
for f in "$D"/*.HEIC; do sips -s format jpeg -s formatOptions 92 "$f" --out "$D/jpg/$(basename "${f%.*}").jpg"; done
```

Then sort them (in a note on the bead, not by renaming originals): front, 3/4 left/right, profiles, up/down, and which are neutral expression, even lighting, no glasses. Good inputs: sharp, 1–2 m away (not phone-at-arm's-length, which bulges the nose), diffuse light, neutral face, hair off the forehead. If the 14 photos lack clean profiles or neutral lighting, ask Owyn for a short set (front, ±45°, ±90°, slight up/down, same light) before investing hours.

Never commit photos or anything derived from them; never upload them to a web service without Owyn's OK.

## 2. Options

Checked 2026-12-21. Re-verify versions, VRAM and licences before committing to one. Prefer free tools; FaceBuilder (paid, 15-day trial per add-on) is the fallback, and its trial is started only once inputs are fully prepared so the 15 days aren't wasted.

| Option | Cost | Gives | Tradeoffs |
| --- | --- | --- | --- |
| **A. Landmark fit from photos** (MediaPipe Face Landmarker, Apache-2.0: e.g. `arturwyroslak/face-to-blendshape-3d` (MIT), `Elginz/photo2head-studio` (Blender 5 headless)) | Free | Head mesh fit to 478 landmarks from 1–3 photos, ARKit-named shape keys, GLB | Very new, low-adoption repos: read the code and licence, run offline only (no photo upload to third-party APIs without Owyn's OK; photo2head's optional AI providers stay **off**). Likeness tends to be generic. **Use now** to unblock lip-sync with a real ARKit head. |
| **B. Phone scan + template wrap** (Scaniverse (free) on Owyn's iPhone → MPFB2 (MakeHuman for Blender, free, CC0 output) template head with expression/viseme shape keys, wrapped onto the scan) | Free | Real geometry and colour of Owyn's head; rigged topology from the template | Needs a 2-minute capture by Owyn and hands-on wrap work (Shrinkwrap / Surface Deform with landmark pins, then re-make or transfer keys). **Best free likeness path.** |
| **C. Image-to-3D in ComfyUI** (Hunyuan3D-2mini fits 8 GB; TRELLIS needs more) | Free (Hunyuan licence excludes EU/UK/South Korea: matters if the installation travels) | Textured bust from the photos | Messy topology, no shape keys, "a similar person". Only as a wrap target for B when no scan exists. |
| **D. KeenTools FaceBuilder** | Paid (15-day trial) | Clean head from multi-view photos with ARKit blendshapes | Fallback if A/B likeness is weak. |
| **FaceNinja** free sample heads | Free | Generic MetaHuman-style heads with 52 ARKit keys | Placeholder only (not Owyn); building your own head is paid. |
| Avoid: FLAME-based fits (DECA/EMOCA/MICA), MetaHuman for web, Gaussian-splat heads | - | - | FLAME licence is non-commercial; a MetaHuman is allowed outside Unreal since 5.6 but would replace our head and send his face mesh to Epic (docs/art/face-capture-plan.md); splats have no GLB/blendshape path for three.js. |

## 3. Spike plan

**Track A (now, unblocks Phase 1 lip-sync):**
1. Photo prep (section 1); pick the best front (+ optional 3/4 and profile).
2. Vet the tool (code read, licence, no network calls with photos), run it locally on the Mac or the art PC. Output into the share's `source/` and `export/models/` as `head-owyn-a.*`.
3. Check the shape keys against section 4 (rename where the tool's names differ; add any missing ARKit keys as zero-delta placeholders so the client never breaks), derive the `viseme_*` keys, then `owyn-export` and `owyn-art-review`.

**Track B (when Owyn's Scaniverse capture lands in `owyn.ai-assets/Scan/`):**
1. Capture: Scaniverse on the iPhone, Face ID (front) camera or a slow orbit, even diffuse light, neutral face, hair off the forehead; export OBJ or GLB with texture to `Scan/`.
2. In Blender: import the scan (`source/head-owyn-b.blend`), clean and decimate it as a wrap target. Generate an MPFB2 head (or reuse A's head) as the rigged template.
3. Wrap the template onto the scan (landmark-pinned Shrinkwrap / Surface Deform), keep topology, re-bake the scan colour onto the template UVs (Cycles Selected-to-Active, 2048).
4. Rebuild or transfer the shape keys (Surface Deform-bound transfer, then tune by eye), same names as section 4. Eyes, teeth and tongue as separate meshes with `jawOpen` on the lower teeth and tongue.
5. Hair and eyes carry over from head-owyn-a3: keep the template topology, re-run `head_a3_eyes.py` (pivots/UVs on
   the new eyeballs) and `head_a3_hair.py` with the B head as `head`. Cards are grown from landmark-placed masks and
   bound to head triangles (`head_a3_common.bind`), then every head key is re-posed onto them, so the B head's own
   keys drive the beard/brows/lashes with no manual skinning. Check `lip_margin_mm_worst` stays ≥ 0.
6. `owyn-export` → `owyn-art-review`; compare A vs B side by side with Owyn.

**Track D** only if B's likeness disappoints: then use the FaceBuilder trial on prepared photos (or the scan) in one focused sitting.

Main risks: likeness from casual photos (A) is generic: treat A as a stand-in; baked lighting in projected or scanned textures (de-light); hair, the hardest part for realism on the web; morph-target size on mobile (see budgets); licences (vet every free repo; avoid FLAME/MetaHuman).

## 3a. Lessons from Track A (2026-12-21)

- **Never look at the photos or photo-textured renders yourself**: reading an image sends it to the model API.
  Sort photos by local MediaPipe head pose/blendshapes/sharpness, sample colours numerically, review in clay
  (single-colour Workbench) only, and leave textured renders on the share for Owyn.
- Vetted tools: `face-to-blendshape-3d` is a face mask, not a head; `photo2head-studio` has no licence. Route
  used instead: MediaPipe (Mac, offline) + MPFB2 template in Blender, scripted in `tools/blender/` (see
  `docs/art/pipeline.md`). Rebuild: `build_head_a` → `head_a_fit` → `head_a_parts` → `head_a_keys` → `head_a_sweep`.
- MPFB2 install: the art PC's Blender gets 403 from extensions.blender.org downloads (User-Agent); download on
  the Mac (`curl -A "Blender/5.3"`, check the sha256 from the API), put it in `scripts/vendor/`, unzip into
  `extensions/user_default/mpfb` and enable `bl_ext.user_default.mpfb` (`package_install_files` silently failed).
- MPFB expression units (`data/targets/expression/units/caucasian/*.target.gz`) map well to ARKit; MakeHuman
  "left" is +X = the character's left. Split symmetric units with a soft midline mask; jaw keys for
  `teeth-lower`/`tongue` are a rigid rotation about a TMJ pivot fitted to the chin motion of `mouth-open`.
- RBF landmark warp: small sigma/regularisation overshoots (26 mm bumps); sigma 0.03 m, reg 0.05 stays ≤ 6 mm.
- The art PC session holds wiz-war data: **prefix every datablock with the asset id**. Reusing `skin`/`eye`
  overwrote wiz-war materials once (restored from their `.001` twins); our `head` became `head.002`, fixed in
  the GLB by `tools/art-glb.mjs fix`. Work in a separate scene; export with selection, not
  `use_active_collection` (it exported every scene), and save the asset with `bpy.data.libraries.write` so the
  session file isn't touched. Don't wrap `export_scene.gltf` in `temp_override(window=...)`: it hung Blender.
- Shape keys on the helper parts block `modifier_apply`: `shape_key_clear()` first. Windows SMB can lag a few
  seconds after copying scripts to `scripts/`; retry the `exec` if the file "doesn't exist".

## 3b. Every new head runs the likeness suite

Before handing a head to `owyn-art-review`, run `npm run art:likeness-test -- --glb public/models/<id>.glb --label <id>`
and `npm run art:likeness-test -- --compare <current head's run> <new run>` (`docs/art/likeness-tests.md`). Report the
per-region deltas (eyes/lids, mouth, edges, open-mouth `innerLift`) on the bead; a `REGRESSION` needs a reason.
Lessons from head-owyn-a2 (2026-12-22):
- Size eyeballs anatomically (~12-13 mm radius), not from the MPFB helper bbox (cornea bulge -> 15.5 mm spheres
  that poke through the lids). Lids must rest on the eye in every shape key (`head_a2_lids.py`).
- Don't smart-project the face: seams through the lips become hard lines. One conformal face island.
- Faces that face away from the projection camera (inner lip roll, mouth interior) must not get flat skin fill:
  they show when the mouth opens. Give them lip colour / dark interior; check `mouth.*.innerLift`.
- Bake into a new image; re-packing an appended image can keep its old pixels in the export.
- Projecting the texture onto the generic geometry moves painted features to the mesh's positions: landmark scores
  on the eyes can drop even when the clay looks better. Fix geometry toward the photo first.

## 3c. Eye occlusion and lash setup (client-side, keep it working)

The client builds the eye occlusion (lid shadow on the eyeball, a soft band over the upper-lid seam, a tearline along the lower lid) from the GLB itself (`src/eyes.ts`, docs/architecture/client.md "Eyes"); no occlusion mesh is needed. For it to work a new head needs:
- `eye-L` / `eye-R` as separate sphere meshes centred on their node origins (iris toward +Z), and the lids in the `head` mesh (a direct child of the scene), with the lid margin sitting 0.92–1.4 eyeball radii from the eye centre all round the opening.
- The lid-moving keys (`eyeBlink*`, `eyeSquint*`, `eyeWide*`, lid follow on `eyeLook*`) on `head`: the margins are re-evaluated from them every frame.
- Lashes in hair-atlas column 15, rows 0–1 (`head_a4_hairtex.py`), on cards rooted at the lid margin (the a6 lower lashes float ~2 mm below the lid: root them on the margin). Brows in column 14.
Check with `?debug=1&clay=skin&eyeocc=0&tear=0&eyeedge=0&hairsoft=0` against the default (eye close-ups on clay skin are fine; the eye and hair textures are synthetic).

## 4. Required shape keys (exact names, case-sensitive)

Every mesh that deforms carries the same key set (missing keys may be omitted on eyes/teeth/tongue, but on `head` all 67 must exist). The client keys off these names via `morphTargetDictionary`.

ARKit 52:

```
browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight
cheekPuff cheekSquintLeft cheekSquintRight
eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight eyeLookInLeft eyeLookInRight
eyeLookOutLeft eyeLookOutRight eyeLookUpLeft eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight
jawForward jawLeft jawOpen jawRight
mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight mouthFunnel mouthLeft
mouthLowerDownLeft mouthLowerDownRight mouthPressLeft mouthPressRight mouthPucker mouthRight
mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight
mouthStretchLeft mouthStretchRight mouthUpperUpLeft mouthUpperUpRight
noseSneerLeft noseSneerRight tongueOut
```

Oculus/OVR 15 visemes (the Ready Player Me naming):

```
viseme_sil viseme_PP viseme_FF viseme_TH viseme_DD viseme_kk viseme_CH viseme_SS
viseme_nn viseme_RR viseme_aa viseme_E viseme_I viseme_O viseme_U
```

Starting mixes for deriving visemes from ARKit (weights 0–1, tune by eye):

| Viseme | Phonemes | Mix |
| --- | --- | --- |
| viseme_sil | silence | Basis (all zero) |
| viseme_PP | p b m | mouthClose 0.6, mouthPressLeft/Right 0.4, mouthRollLower 0.2 |
| viseme_FF | f v | mouthRollLower 0.6, mouthUpperUpLeft/Right 0.2, jawOpen 0.1 |
| viseme_TH | th | jawOpen 0.2, tongueOut 0.4, mouthStretchLeft/Right 0.1 |
| viseme_DD | t d | jawOpen 0.25, mouthStretchLeft/Right 0.2 |
| viseme_kk | k g | jawOpen 0.3, mouthStretchLeft/Right 0.25 |
| viseme_CH | ch j sh | mouthFunnel 0.5, mouthPucker 0.2, jawOpen 0.2 |
| viseme_SS | s z | mouthStretchLeft/Right 0.4, jawOpen 0.1, mouthSmileLeft/Right 0.1 |
| viseme_nn | n l | jawOpen 0.2, mouthStretchLeft/Right 0.15 |
| viseme_RR | r | mouthFunnel 0.3, mouthPucker 0.3, jawOpen 0.15 |
| viseme_aa | a | jawOpen 0.7, mouthLowerDownLeft/Right 0.2 |
| viseme_E | e | jawOpen 0.35, mouthStretchLeft/Right 0.4, mouthSmileLeft/Right 0.15 |
| viseme_I | i | jawOpen 0.2, mouthSmileLeft/Right 0.4, mouthStretchLeft/Right 0.2 |
| viseme_O | o | jawOpen 0.45, mouthFunnel 0.5, mouthPucker 0.2 |
| viseme_U | u | jawOpen 0.15, mouthPucker 0.7, mouthFunnel 0.3 |

In Blender: zero all keys, set the mix with `key_blocks[name].value`, then `obj.shape_key_add(name="viseme_X", from_mix=True)`; do it per mesh (`head`, `teeth-lower`, `tongue`) with the same mix so they stay in sync.

### Lip-sync channel keys (since a10 / b3)

`tools/blender/mouth_keys.py` adds 11 keys and re-derives `viseme_*` (its `VIS` table replaces the starting mixes above):

```
lipRound lipSpread lipClosed lipSeal lipTuck lipFlare lipUpperUp lipLowerDown
tongueTipUp tongueTipForward tongueBack
```

`lip*` move only the lips, `tongue*` only the tongue, `jawOpen` only what the jaw carries. Meaning, limits and mixes:
`docs/architecture/lipsync-spec.md` §1.3. Every new head gets them by building through `head_mouthkeys_build.py`
(`ASSET`, `BUILD`, `BASE_SRC`); it applies the keys to the base before the hair step, so cards, shells and the mouth
bag follow. Check the result with `npx tsx tools/lipsync/shapes.ts <glb>` and `tools/lipsync/eval.ts --head <glb>`.

`tools/blender/lip_keys.py` adds `lipDrop`, `lipArch` and `lipCover` to a finished head (since b11): upper lip and corners down, upper lip
arched over the lower, lower lip over its teeth. Run it last, as `head_b11_build.py` does; without them the client uses the older fit.

### Upper-face rig (since b7 / a12)

`tools/blender/face_keys.py` rebuilds the brow, lid, cheek and nose keys and adds `corrWorry`, `corrSmileSquintLeft` and
`corrSmileSquintRight` (the client sets these; never put them in a recipe). Ranges: `docs/architecture/lipsync-spec.md` §1.4.
Run it last, on a finished head, with `head_b7_build.py` (`SRC`, `ASSET`). Look at the result with `tools/lipsync/poses.ts`.

To move where or how a key pulls (Owyn's own edits from the scene editor's Face pulls), bake his JSON with
`tools/blender/face_pulls.py`: `docs/art/pipeline.md`, "head-owyn-b9" (add `SKIN` to take the skin from another head). Don't resculpt the key by hand.

### Expression keys (since b16)

`tools/blender/expr_keys.py` adds what ARKit has no name for: `noseFlareLeft/Right`, `lipBite`, `lipRollUpper/Lower`, `lipCurlUpper/Lower`,
`cheekSuckLeft/Right`, `mouthSmirkLeft/Right`, and the corrective `corrSmileJawLeft/Right` (`src/facerig.ts` sets it; never put it in a recipe). It
also rebuilds `cheekPuff` and enlarges the sideways and forward jaw and mouth. Run it last, on a finished head, with `head_b16_build.py`.
`grin_keys.py` (since b17, after it, with `head_b17_build.py`) repairs the grin's and smirks' upper lip and the frown, and adds the corrective
`corrSmileShutLeft/Right`. A key that moves the lip's red must move the inner rows behind it alike, or the lip turns inside out.
Measure a head's keys against his own movement with `tools/mirror/depth_fit.py score` (docs/art/face-capture-plan.md).

## 5. Web budget (mobile-first)

- Triangles: `head` 12–20k, eyes 2 × ≤1k, teeth and gums ≤6k, tongue ≤1.5k (`mouth_parts.py`), hair ≤10k (cards) — total ≤ 35k. Keep `head` ≤ ~12k vertices: morph data scales with vertices × 67 keys.
- Textures (webp after optimise): head base colour 2048², normal 2048², roughness (or ORM) 1024²; eyes 512²; teeth/tongue none (vertex colours + `_mouth`); hair 1024² with alpha. Total decoded VRAM ≤ ~40 MB.
- GLB after `owyn-export`: target ≤ 6 MB, hard cap 10 MB. Morph targets are the big risk; sparse accessors + meshopt keep them small because most keys move only part of the face.
- Separate meshes/materials: `head` (skin), `eye-L`/`eye-R` (cornea can be one mesh with the eye), `teeth-upper`/`teeth-lower`, `tongue`, `hair`. ≤ 8 draw calls.
- Eyes: rotate the eye meshes (or an `eyes` bone) for gaze if the client does look-at; the `eyeLook*` keys then only move lids.
