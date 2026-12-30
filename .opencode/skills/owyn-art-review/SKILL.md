---
name: owyn-art-review
description: Review Owyn's head model - likeness and uncanny-valley checks, lighting, eye contact, a full shape-key/viseme sweep with screenshots, budget checks - and record the result in beads. Approval is Owyn's.
---

# Art review

Load `owyn-blender-conventions` first. Screenshots go to the share's `review/<id>/` (never into git). Agents review clay (untextured) renders only: textured screenshots show photo-derived skin and must not be read into a model; Owyn reviews those.

## In Blender

- `get_screenshot_of_area_as_image` (`VIEW_3D`, material/rendered shading) front, 3/4 both sides, profile; `render_thumbnail_to_path` into `review/<id>/`. Put the matching reference photo (`Head/jpg/`) next to each angle for comparison.
- Likeness checklist:
  - Proportions vs photos: eye spacing, nose length/width, jaw, ear position, hairline. Compare in profile, where image-based fits usually fail.
  - Uncanny valley: eyes not dead (catchlights, wet cornea, slight lid occlusion of the iris top), skin not plastic (roughness variation, no baked shadows/speculars from the photos), teeth not too white/even, no visible seams at the neck or eye corners, mouth interior dark not grey.
  - Lighting: test under soft key + rim and under flat light; baked-in photo lighting shows as wrong shadows when the light moves.
  - Eye contact: at the default camera the gaze meets the viewer; both eyes converge (no wall-eye), lids follow gaze.
- Shape-key sweep (all 67 keys, every deforming mesh): script it with `execute_blender_code` — for each key name in `owyn-likeness` §4, zero all keys, set that key to 1.0 on `head`, `teeth-lower`, `tongue` (where present), render/screenshot the face close-up to `review/<id>/keys/<name>.png`, then reset. Then a contact-sheet of the 15 `viseme_*` keys. Check: correct side for `Left`/`Right` (the character's left), no intersections (teeth through lips, tongue through teeth), symmetry, lids close fully on `eyeBlink*`, mouth seals on `viseme_PP`. Run when the GPU is free (one job at a time).

## In the repo

- Likeness suite (required for every head): `npm run art:likeness-test -- --glb public/models/<id>.glb --label <id>`,
  then `-- --compare <previous run> <new run>`. Read the numbers, not the sheets (they show Owyn's face); point
  Owyn to `review/likeness-tests/<run id>/sheets/` on the share. See `docs/art/likeness-tests.md`.

- `npx @gltf-transform/cli inspect public/models/<id>.glb`: within the budget in `owyn-likeness` §5; all target names present (see `owyn-export` §5).
- `npm run dev` and load the head: lip-sync a few sentences, idle blink, check on a phone (frame rate, load time over a throttled connection).

## Record

- Problems: note them on the asset's bead (no photos attached; link the share path instead) and send it back to `owyn-likeness` or `owyn-export`.
- Pass: ask Owyn (next section). Approval is his decision only; record it on the bead (who, date, checklist), close the bead, and only then may `public/models/<id>.glb` be committed.

## Blind A/B between heads

`npm run rating:sheet -- --runs <a>,<b>[,<c>]` then, once Owyn has downloaded his answers, `npm run rating:import`
(numbers only; see `docs/art/realism-loop.md`, "Owyn's ratings"). Don't open the session's images.

## Ask Owyn (every review step)

Any step that needs Owyn's eyes or ears (art or not) does all of this, then tells him to open `review/index.html` on the share:

1. A bead titled `Owyn: review …` with the `review` label (`bd label add <id> review`).
2. `review/<folder>/review.json` next to the files (names relative to the folder; all fields but `bead` optional):

   ```json
   {
     "title": "New teeth (a11, b4)",
     "bead": "owyn-xxx",
     "questions": ["Too white?", "Any gaps of yours missing?"],
     "files": ["shown-first.png", "then-this.mp4"],
     "pairs": [["a10-before.png", "a11-after.png"]],
     "urls": ["http://localhost:5173/?head=head-owyn-a11"]
   }
   ```

   `*-before.*` / `*-after.*` names pair without `pairs`. Only `localhost` URLs are shown. No photos needed: a step with only URLs still gets a folder.
3. `npm run review:index` (again after closing the bead, which moves the item to `review/done.html` with the close reason).

The generator reads file names, manifests and beads only. Never open the images or videos to write a manifest.
