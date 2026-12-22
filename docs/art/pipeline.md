# Likeness art pipeline

How Owyn's photos become the `.glb` head the client lip-syncs (Phase 3 in `docs/PLAN.md`).

```
Head/*.HEIC (NAS, read-only) → sips → Head/jpg/ → Blender on the art PC (free landmark-fit head now, Scaniverse scan + MPFB2 wrap next, FaceBuilder as paid fallback; ARKit/viseme shape keys)
  → export/models/<id>.raw.glb → gltf-transform optimize (meshopt + webp) → export/models/<id>.glb
  → npm run art:sync → public/models/<id>.glb → review → Owyn approves → commit
```

- **Machines**: Blender 5.x (blendermcp) and ComfyUI run on the Windows art PC (RTX 2070 8 GB, shared with wiz-war: one GPU job at a time). Files move through the NAS share `owyn.ai-assets/`. Addresses in `tools/artpc.mjs`, folders in `data/art/share.json`.
- **Commands**: `npm run art:check-pc` (art PC, ComfyUI queue, Blender port, share), `npm run art:paths` (both sides' paths), `npm run art:sync [-- models] [--dry-run]` (optimised `.glb` → `public/models/`).
- **Privacy**: photos and derived files stay on the share; the web `.glb` is committed only after Owyn approves it.
- **Contract with the client**: one GLB, separate `head`/`eye-L`/`eye-R`/`teeth-upper`/`teeth-lower`/`tongue` meshes, ARKit 52 + `viseme_*` 15 shape keys with exact names (listed in the likeness skill).

Skills (`.opencode/skills/`), in order:

1. `owyn-blender-conventions`: machines, paths, units, naming, privacy, safe blendermcp use, beads.
2. `owyn-likeness`: photo prep, options and tradeoffs, recommended spike path, shape-key names, budgets.
3. `owyn-export`: Blender export, `gltf-transform optimize` flags that keep morph targets, sync, verify.
4. `owyn-art-review`: likeness/uncanny checks, shape-key sweep, budgets, recording Owyn's approval.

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
   `gltf-transform optimize` (owyn-export flags), `node tools/art-glb.mjs check` (67 names), `npm run art:sync`,
   copy to `public/models/head.glb` (gitignored until Owyn approves).
4. Result: 12.6k tris, 615 KB, 2048 skin + 512 eye WebP.

Rejected: `face-to-blendshape-3d` (a 478-vertex face mask, not a head; heuristic morphs; loads its model from a
CDN), `photo2head-studio` (no licence, so not usable; built-in cloud upload paths).
