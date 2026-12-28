# The plane: N563VW in the hangar

Last reviewed: 2026-12-28

Owyn's 1968 Piper PA-32-260 Cherokee Six (serial 32-1029) stands in the [hangar room](../architecture/client.md#rooms)
(owyn-wkk.24). He chose to model it rather than buy a model.

## Sources

- Dimensions: published figures (owner's handbook and type certificate data sheet A3SO): span 32.8 ft, length 27.7 ft,
  height 7.9 ft, chord 63 in, tread 10.6 ft, wheelbase 7.8 ft, 7° dihedral, stabilator 154.5 in, 82 in two-blade prop,
  wingtip fuel tanks.
- Paint and fit: public photos of N563VW, the newest from May 2026, looked at only. No photo or its pixels are in the
  repo, on the review page or in the model; the links are on the bead. White over navy, fine gold lines and a red
  pinstripe (stepped at the nose and on the fin), navy fin top and wing tips, gold registration edged in red, white
  spinner, three whip antennas, **no wheel fairings**.
- No third-party 3D model or drawing is in it.

## Windows

A two-pane wrap-around windshield with a centre post, from the cowl to the roof. Each side stops at a painted pillar
parallel to the slanted front of the first of three side windows, each with its own frame. The side glass
reaches down to the side windows' sill, its corners at the pillar are rounded and its lower edge runs low along the side
before sweeping up over the cowl (owyn-wkk.42). The front door is on the
right, over the wing; its front seam runs up that pillar (owyn-wkk.38; Owyn approved the model with this fix).

## Registration

14 CFR 45.29(b)(1) asks for marks at least 12 in high on the sides of the fuselage between the wing and the
stabilator, or on the fin (45.25). Painted on his plane aft of the wing, so modelled there, 14 in high (from the
photos), 2/3 as wide, strokes 1/6. (A plane over 30 years old may use 2 in marks, 45.22(b); his doesn't.)

## Model

`tools/blender/plane_pa32.py` builds the whole plane from code, in its own `plane-pa32` scene (the art PC's Blender is
shared: nothing else in the open file is touched), and `tools/blender/plane_views.py` renders the review views.

- About 30,000 triangles, plain materials; the only texture is the floor's contact shadow (256 px).
- Nose toward glTF +Z, +y up, metres, origin on the floor under the main wheels. It sits 5.8° nose up.

Rebuild: copy both scripts to the share's `scripts/`, run them on the art PC with `SHARE` set (`SAVE=True` also writes
`source/plane-pa32-scene.blend`, which the hangar set reads). Then rebuild the hangar (below).

## In the room

He leans on its right wing in the hangar ([scene poses](scene-poses.md#hangar-with-n563vw-bessie)), so the page draws it
itself, sharp, beside him: `public/scenes/props/plane.glb` (230 KB), placed by `plane()` in `src/props.ts`, a little over
his scale and lifted so the wing meets his elbow (its wheels are out of the picture). The hangar
[room](../architecture/client.md#rooms) behind no longer contains it. Its faces are wound either way, so the page draws
both sides.

To rebuild: after the scripts above, export the `plane-*` meshes of the `plane-pa32` scene (not the shadow) as
`rooms/plane/plane.raw.glb` on the share, then
`node tools/art-glb.mjs prop <share>/rooms/plane/plane.raw.glb public/scenes/props/plane.glb`.
