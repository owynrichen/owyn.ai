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
| Avoid: FLAME-based fits (DECA/EMOCA/MICA), MetaHuman for web, Gaussian-splat heads | - | - | FLAME licence is non-commercial; MetaHuman EULA is Unreal-only; splats have no GLB/blendshape path for three.js. |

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
5. `owyn-export` → `owyn-art-review`; compare A vs B side by side with Owyn.

**Track D** only if B's likeness disappoints: then use the FaceBuilder trial on prepared photos (or the scan) in one focused sitting.

Main risks: likeness from casual photos (A) is generic: treat A as a stand-in; baked lighting in projected or scanned textures (de-light); hair, the hardest part for realism on the web; morph-target size on mobile (see budgets); licences (vet every free repo; avoid FLAME/MetaHuman).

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

## 5. Web budget (mobile-first)

- Triangles: `head` 12–20k, eyes 2 × ≤1k, teeth+tongue ≤4k, hair ≤10k (cards) — total ≤ 35k. Keep `head` ≤ ~12k vertices: morph data scales with vertices × 67 keys.
- Textures (webp after optimise): head base colour 2048², normal 2048², roughness (or ORM) 1024²; eyes 512²; teeth/tongue share one 512²; hair 1024² with alpha. Total decoded VRAM ≤ ~40 MB.
- GLB after `owyn-export`: target ≤ 6 MB, hard cap 10 MB. Morph targets are the big risk; sparse accessors + meshopt keep them small because most keys move only part of the face.
- Separate meshes/materials: `head` (skin), `eye-L`/`eye-R` (cornea can be one mesh with the eye), `teeth-upper`/`teeth-lower`, `tongue`, `hair`. ≤ 8 draw calls.
- Eyes: rotate the eye meshes (or an `eyes` bone) for gaze if the client does look-at; the `eyeLook*` keys then only move lids.
