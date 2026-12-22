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
