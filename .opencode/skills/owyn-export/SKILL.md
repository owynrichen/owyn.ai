---
name: owyn-export
description: Export Owyn's finished head from Blender to an optimised .glb on the share (morph targets intact), sync it into public/models, and verify shape keys, budgets and orientation.
---

# Exporting the head

Load `owyn-blender-conventions` first. Get paths with `npm run art:paths`.

## 1. Prepare in Blender

All modifiers applied except Armature (shape keys block most applies, see conventions), scale applied, origin at the neck base on Z=0, face toward -Y. Only the asset's collection visible. Images packed. Every shape key at value 0. Save `source/<id>.blend`.

## 2. Export (in Blender, via `execute_blender_code`)

```python
import bpy
bpy.ops.export_scene.gltf(
    filepath="<blender models path>/<id>.raw.glb",
    export_format='GLB', use_active_collection=True, export_yup=True,
    export_apply=False,            # True would try to apply modifiers and can drop shape keys
    export_morph=True, export_morph_normal=False, export_morph_tangent=False,
    export_animations=False,       # unless the asset ships idle clips (blink/breath); then True + NLA tracks
    export_draco_mesh_compression_enable=False,
)
result = {"ok": True}
```

Set the asset's collection active first. Check `get_python_api_docs` for `bpy.ops.export_scene.gltf` if an option name fails; they change between Blender versions. Turn `export_morph_normal` on only if shading on `jawOpen`/smiles looks faceted in review (it roughly doubles morph size).

## 3. Optimise (on the Mac, on the share)

```sh
npx @gltf-transform/cli optimize "<dev models>/<id>.raw.glb" "<dev models>/<id>.glb" \
  --compress meshopt --texture-compress webp --texture-size 2048 \
  --simplify false --join false --flatten false --palette false --instance false
```

Why each flag (checked against `@gltf-transform/cli` 4.5):

- `--simplify false`: simplification is on by default and changes topology; it is the flag most likely to damage morph targets and fine facial detail. Budget the mesh in Blender instead.
- `--join false`: keeps `head`, eyes, teeth and tongue as separate meshes with their own names and morph sets (joining is skipped for meshes with different targets anyway, but don't rely on it).
- `--flatten false`: keeps node names/hierarchy (bones, eye pivots) the client may look up.
- `--palette false`: don't merge materials into a palette.
- `--instance false`: no instancing surprises for the paired eyes.
- `--compress meshopt` quantizes positions, normals and morph deltas (`KHR_mesh_quantization`). three.js handles it, and morph deltas at the default precision look fine; if review shows stepping on subtle keys (lids, brows), add `--compress quantize` comparisons or re-export with `--compress false` to confirm the cause.
- Leave `--sparse` at its default (true): morph deltas are mostly zero, so sparse accessors shrink them a lot.
- Target names live in `mesh.extras.targetNames`; `optimize` keeps extras, but always verify (step 5).

`optimize` squeezes the skin to about 160 KB, which costs pores and lip lines, and a normal map to almost nothing. From head-owyn-b13 on, put
both back from the raw file afterwards (webp quality 90 and 95, about 0.2 MB more; `strandSeed` only if the head's shape changed, see client.md,
"Beard strands"):

```sh
~/.cache/owyn-ai/realism-py/bin/python tools/realism/texture.py <id>.glb <id>.raw.glb <out>.glb [strandSeed=<n>] [eyeLines=1]
```

`eyeLines=1` from head-owyn-b14 on: the normal map has the lines round his eyes, so the client doesn't make its own from the skin image. Check
afterwards that the head still has `_HOLLOW` (nostril depth).

No Draco or KTX2: both need extra decoder files (WASM/JS) loaded at runtime, usually from a CDN or extra hosted files. owyn.ai has no CSP yet, but meshopt's decoder ships inside three.js (`MeshoptDecoder` from `three/examples/jsm/libs/meshopt_decoder.module.js`) and WebP decodes natively in every browser, so nothing extra to host or allow-list when a CSP lands. Only `<id>.glb` is synced; the `.raw.glb` stays on the share.

## 4. Bring into the repo

```sh
npm run art:sync -- models --dry-run
npm run art:sync -- models     # -> public/models/<id>.glb, served at /models/<id>.glb
```

Don't commit `public/models/<id>.glb` until Owyn approves it (privacy). `public/models/head.glb` only changes through
`npm run head:publish -- <id> --bead <his review>` (`docs/art/realism-loop.md`, "Publish checklist"). It also renders the icons and link picture from the new head (`npm run icons`; builds and uses local Chrome); commit them with the head.

## 5. Verify

```sh
npx @gltf-transform/cli inspect public/models/<id>.glb
GLTF_TRANSFORM_DIR=<dir with gltf-transform + meshoptimizer installed> node tools/art-glb.mjs check public/models/<id>.glb
```

(`node tools/art-glb.mjs fix <raw> <fixed> <scene>` before optimising drops extra scenes and Blender `.NNN` name suffixes.)

- Size within budget (`owyn-likeness` §5), triangle counts, texture sizes, ≤ 8 meshes.
- Morph targets: every deforming mesh lists its targets; `head` has all 52 ARKit + 15 `viseme_*` names. Since b16 it also has the 13 expression keys (`EXPR` in `tools/art-glb.mjs`, 97 in all) and since b17 `corrSmileShut*` (99); `art-glb.mjs check` names any that are missing. Quick name check:

```sh
node -e 'import("@gltf-transform/core").then(async({NodeIO})=>{const{EXTMeshoptCompression,KHRMeshQuantization,KHRTextureTransform}=await import("@gltf-transform/extensions");const{MeshoptDecoder}=await import("meshoptimizer");await MeshoptDecoder.ready;const d=await new NodeIO().registerExtensions([EXTMeshoptCompression,KHRMeshQuantization,KHRTextureTransform]).registerDependencies({"meshopt.decoder":MeshoptDecoder}).read(process.argv[1]);for(const m of d.getRoot().listMeshes())console.log(m.getName(),(m.getExtras().targetNames||[]).length,(m.getExtras().targetNames||[]).join(" "))})' public/models/<id>.glb
```

(needs `@gltf-transform/core`, `@gltf-transform/extensions` and `meshoptimizer` available, e.g. via `npx -p`.) Compare with the list in `owyn-likeness` §4.
- Orientation and scale in the client: load `/models/<id>.glb` in `npm run dev`; the face should look at the default camera (+Z) and be ~0.24 m tall.

Then hand over to `owyn-art-review`.
