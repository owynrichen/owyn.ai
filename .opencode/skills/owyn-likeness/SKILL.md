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

Web search was unavailable when this was written (2026-12): verify current versions, VRAM needs and licences before committing to one.

| Option | Gives | Good for | Tradeoffs |
| --- | --- | --- | --- |
| **KeenTools FaceBuilder for Blender** (paid add-on, runs locally) | Clean animation-ready head topology fit to your own multi-view photos, projected texture, built-in ARKit-named FACS blendshapes | **First spike.** Fastest route to a rigged, correctly-topologised head with the right key names, all inside Blender over MCP | Paid licence; likeness is good but not scan-grade; texture is projected from photos (baked lighting, needs de-lighting/cleanup); hair is not modelled; GUI-heavy pinning, partly scriptable — expect some hands-on time from Owyn on the art PC |
| **Image-to-3D in ComfyUI** (Hunyuan3D-2.x mini/turbo, TRELLIS-family; low-VRAM variants fit 8 GB) | A static textured mesh from 1–few images | Hair/shoulders/bust blockout, quick look-dev, a reference sculpt to wrap onto | Generic, triangulated topology with no face loops, no blendshapes; likeness from a real person's photo is usually "a similar person"; needs wrapping onto a rigged base (or retopo) before any animation |
| **Parametric fit (FLAME: DECA/EMOCA/MICA/SMIRK-style photo->FLAME)** | FLAME mesh with expression params; ARKit-ish shapes can be fitted | Research-grade automated fit, good shape from few photos | FLAME model licence is non-commercial/research-only: risky for a public site and an art installation; low-detail texture; FLAME expressions ≠ ARKit names (needs a mapping/regression step); Python/CUDA setup on Windows |
| **MetaHuman (Mesh to MetaHuman / MetaHuman Animator in Unreal)** | Best-in-class realism and facial rig | Reference and an Unreal-based installation | EULA limits MetaHuman use to Unreal Engine rendering: exporting to three.js/GLB on the web is not allowed. Huge assets. Don't use for the web build |
| **Gaussian-splat heads** (GaussianAvatars-style, animatable 3DGS) | Photoreal capture | Later installation look | Needs video capture, heavy training, no standard GLB/blendshape path in three.js; animation tied to a parametric model (often FLAME, same licence issue); mobile perf poor |

## 3. Recommended spike path

1. Photo prep (above). Pick 6–10 good frames.
2. **FaceBuilder** in Blender on the art PC: build the head from the chosen JPEGs (`Head/jpg/`, Blender path from `art:paths`), pin, enable the FACS/ARKit blendshapes, bake the texture (2048). Save `source/head-owyn-v1.blend`.
3. Clean up: neck cut and origin at the neck base, facing -Y; separate meshes `eye-L`, `eye-R`, `teeth-upper`, `teeth-lower`, `tongue` (FaceBuilder's or simple procedural ones), simple shaded hair cap or card hair; de-light the texture (paint out shadows/specular) or flatten it in ComfyUI img2img at low denoise.
4. Make sure all 52 ARKit keys exist with the exact names below; add `jawOpen` (and `mouthClose` where useful) to `teeth-lower` and `tongue` so the mouth interior follows.
5. Derive the 15 `viseme_*` keys from ARKit keys (table below) with "New Shape from Mix", one viseme at a time, then tune by eye. Or let the client map visemes→ARKit at runtime and skip baked visemes; baked keys are cheaper at runtime and easier to tune, so prefer baking.
6. Hand over to `owyn-export`, then `owyn-art-review`.

Fallback if FaceBuilder's likeness is too weak: generate a detailed bust with Hunyuan3D/TRELLIS in ComfyUI (one job at a time, queue idle), then shrink-wrap the FaceBuilder head onto it (Shrinkwrap/Surface Deform, keys re-made after) to keep the rigged topology.

Main risks: (a) likeness quality from casual phone photos (lens distortion, uneven light): uncanny valley risk is real, so review early with Owyn; (b) baked lighting in the projected texture; (c) hair, which is the hardest part for realism on the web; (d) morph-target size on mobile (see budgets); (e) licences (FaceBuilder paid; avoid FLAME/MetaHuman for the public build).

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
