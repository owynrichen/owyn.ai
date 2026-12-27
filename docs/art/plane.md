# The plane: N563VW in the hangar

Last reviewed: 2026-12-27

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

## Registration

14 CFR 45.29(b)(1) asks for marks at least 12 in high on the sides of the fuselage between the wing and the
stabilator, or on the fin (45.25). Painted on his plane aft of the wing, so modelled there, 14 in high (from the
photos), 2/3 as wide, strokes 1/6. (A plane over 30 years old may use 2 in marks, 45.22(b); his doesn't.)

## Model

`tools/blender/plane_pa32.py` builds the whole plane from code, in its own `plane-pa32` scene (the art PC's Blender is
shared: nothing else in the open file is touched), and `tools/blender/plane_views.py` renders the review views.

- About 30,000 triangles, plain materials; the only texture is the floor's contact shadow (256 px).
- Nose toward glTF +Z, +y up, metres, origin on the floor under the main wheels. It sits 5.8° nose up.
- Web file: `public/scenes/rooms/pa32.glb`, 160 KB.

Rebuild: copy both scripts to the share's `scripts/`, run them on the art PC with `SHARE` set (`SAVE=True` also writes
`source/plane-pa32-scene.blend`), then

```bash
npx @gltf-transform/cli@4 optimize <share>/export/models/pa32.raw.glb public/scenes/rooms/pa32.glb \
  --compress meshopt --texture-compress webp --palette false --simplify false
```

## In the room

The hangar is the HDRI's photograph, which had another plane in it. That one is painted out:
`tools/rooms/patches/hangar.webp` is the part behind it, filled in once with the image-editing model on the art PC
(FLUX klein, from the CC0 picture only), and `npm run rooms:bake` lays it over the picture. The room's `prop` in
`config/rooms.json` places the model (`yaw`, `distance`, `heading`). It is lit by the page's lights and the hangar
HDRI, and casts no real shadow. It is sharper than the blurred picture behind it.
