---
name: owyn-blender-conventions
description: Base rules for any owyn.ai likeness/art work done through the blendermcp server - art PC and NAS share, paths, units and orientation, naming, privacy of Owyn's photos, safe scene handling, the shared GPU, and beads tracking. Load before any other owyn-* skill.
---

# owyn.ai Blender conventions

Pipeline overview: `docs/art/pipeline.md`. Flow: this skill → `owyn-likeness` → `owyn-export` → `owyn-art-review`.

## Machines and the shared folder

Blender 5.x (with the MCP add-on) and ComfyUI run on a separate Windows art PC (RTX 2070, 8 GB), reached through the `blendermcp` MCP server. It cannot see this repo, and this repo cannot see its disk. Files move through the NAS share configured in `data/art/share.json` (folder `owyn.ai-assets`).

- Before any art or GPU job (Blender, ComfyUI, share sync), run `npm run art:check-pc` (`tools/check-artpc.mjs`). It checks ComfyUI and its queue, the Blender MCP port and the share (mounting it if needed), and prints hints when WARP is down. Stop and tell the user if it fails.
- Addresses come from `tools/artpc.mjs`, which reads them from private files, never from the repo (`~/.config/owyn-ai/artpc.json` on Owyn's machine, with a copy on the share). Never hard-code an IP, hostname or SMB URL; override with `OWYN_COMFY_URL`, `OWYN_BLENDER_HOST`, `OWYN_SHARE_URL`, `OWYN_ART_SHARE_DEV` (or `OWYN_ART_SHARE_BLENDER`), or a per-checkout `tools/artpc.local.json` (`comfyUrl`, `blenderHost`, `shareUrl`, `shareMount`).
- Run `npm run art:paths` for both sides' paths. Use the `blender` paths inside `execute_blender_code` and the `dev` paths in shell commands. Never hard-code `Y:/` or `/Volumes/Shared_Drive`.
- Layout under `owyn.ai-assets/`:
  - `Head/`: Owyn's original HEIC photos. **Read-only**: never move, rename, edit or delete. Derived JPEGs go in `Head/jpg/` (see `owyn-likeness`).
  - `source/`: `.blend` files and intermediate meshes/textures (`source/<id>.blend`).
  - `export/models/`: `<id>.raw.glb` (Blender export) and `<id>.glb` (optimised).
  - `review/`: screenshots and renders; `review/index.html` is generated (`owyn-art-review` § Ask Owyn).
  - `scripts/`: copies of `tools/blender/*.py` to run on the art PC.
- `npm run art:sync [-- models] [--dry-run]` copies optimised `.glb` files (never `.raw.glb`) into `public/models/` (Vite serves it at `/models/`).

## Privacy

These are photos of a real person. Photos, crops, scans, textures, `.blend` files and intermediate meshes stay on the share, never in git, issues, PRs or public logs. The exported web `.glb` lands in `public/models/` but is committed only once Owyn approves that asset. Never upload the photos to a third-party web service without Owyn's explicit OK for that service.

## Units, orientation, naming

- Meters, real human scale (an adult head is ~0.23–0.25 m tall chin-to-crown, ~0.15 m wide). Check `scene.unit_settings` is metric, scale 1.0.
- Origin at the neck base (centre of the neck cut, where it would meet the shoulders), on Z=0. Blender is Z-up, the glTF exporter converts to +Y up. The face looks toward Blender -Y, which exports as glTF +Z (toward a default three.js camera).
- One collection per asset, named with the asset id (`head-owyn-v1`, bump the version per iteration). Object names inside: `head`, `eye-L`, `eye-R`, `teeth-upper`, `teeth-lower`, `tongue`, optional `hair`, `brows`, `lashes`. The client may look these up by name.
- Shape keys: names exactly as listed in `owyn-likeness` (ARKit 52 + `viseme_*`). Case matters. The first key is `Basis`.
- Prefer a script in `tools/blender/` over one-off edits so a head can be rebuilt. Copy it to the share's `scripts/` and run it with `exec(open(f"{SHARE}/scripts/<name>.py").read(), g)`, passing `SHARE` (the blender root from `art:paths`) in `g`.

## Blender 5 gotchas

- Material slots: set them before `bm.to_mesh()`. `me.materials.clear()` afterwards resets every face to slot 0.
- Shape keys don't survive `Apply` on most modifiers: apply modifiers (except Armature) before adding shape keys, or use a "apply modifier with shape keys" approach. Mirror/Subdivision after shape keys will block export with keys.
- Shape keys on joined objects: joining two meshes only keeps keys for the active object's key names; add keys to eyes/teeth/tongue separately (e.g. `jawOpen` on `teeth-lower` and `tongue`, `eyeLook*` handled by rotating eye bones or by keys on `eye-L/R`).
- glTF morph targets must have identical key sets per mesh primitive; the exporter writes names into `mesh.extras.targetNames`, which three.js reads into `morphTargetDictionary`.
- The glTF exporter only writes shape keys with `export_morph=True` and drops normals of keys unless `export_morph_normal=True` (keep it off for size unless shading looks wrong).
- Check option names with `get_python_api_docs` (`bpy.ops.export_scene.gltf`); they change between versions.

## Working with blendermcp safely

- Inspect first: `get_objects_summary`, `get_blendfile_summary_datablocks`, then `get_object_detail_summary`. Don't modify or delete existing objects without asking. The art PC is shared with wiz-war: don't touch an open wiz-war file; save it as-is or ask before opening another file.
- Prefer dedicated tools; use `execute_blender_code` for building geometry. It must assign a dict to `result`.
- Work in small steps and check visually with `get_screenshot_of_area_as_image` (`VIEW_3D`) after each step.
- Use `search_api_docs` / `get_python_api_docs` instead of guessing `bpy` signatures (Blender is 5.x).

## One GPU job at a time

The art PC's GPU (Blender renders/bakes, ComfyUI) is shared with wiz-war. Before starting a job, `npm run art:check-pc` must show the ComfyUI queue `idle` and you should know Blender isn't mid-job. 8 GB VRAM: never run ComfyUI and a heavy Cycles bake together; unload ComfyUI models (`POST /free` with `{"unload_models": true, "free_memory": true}`) before a Blender bake.

## Tracking

Track work in beads (`bd`) under the likeness epic `owyn-9ah` (Phase 3). One child issue per step (photo prep, base mesh, texture, blendshapes, export, review). Claim with `bd update <id> --claim`; close only after Owyn's review.
