# Wardrobe: outfits, hats, glasses and wigs

Last reviewed: 2026-12-27

What he wears over the [body](body-spec.md#15-phase-1-as-built). Built on the current **generic** body and head; his real
build comes later from a scan and the garments are refitted to it by running the build again. Everything here is
computed from geometry or modelled by code: no photo of him, and no third-party garment models.

## What there is

| Slot | Choices (`config/wardrobe.json`) |
| --- | --- |
| `outfit` | `tshirt` (the body's own), `casual` (denim overshirt), `suit` (point-collar shirt, tie in a double Windsor knot, notched-lapel sport coat), `suit-open` (the same, open collar), `flight` (leather jacket, fleece collar), `bridge` (flannel shirt, field jacket, scarf), `doublet` (black, white falling band), `royal` (state coat, ermine mantle), `clown` (baggy polka-dot suit and ruff) |
| `hat` | `none`, `cap`, `headset`, `cap-headset`, `beanie`, `beret` |
| `glasses` | `none`, `aviator` |
| `wig` | `none`, `white`, `grey`, `chestnut`, `black` (full-bottomed, 17th/18th century); `clown` (curls in every colour), `clown-red`, `clown-blue`, `clown-green` |

Room defaults (`rooms` in the same file):

| Room | He wears |
| --- | --- |
| `musicstudio` | casual |
| `study` | suit with tie |
| `hangar` | flight jacket, cap and headset, aviators |
| `bridge` | worn layers, beanie |
| `rembrandt` | doublet, beret |
| `royal` | state coat and mantle, white wig |
| `circus` (room not built yet) | the clown outfit and its wig, paint and nose |

An outfit can bring things with it (`wear` in the catalogue: the clown's wig). An explicit choice (`?outfit=`, `?hat=`, `?glasses=`, `?wig=`, or the scene editor's **Wardrobe** section,
[settings](../architecture/settings.md)) wins over the outfit's, that over the room's, else he wears the T-shirt and nothing else
(`src/wardrobe.ts`). Choosing a wig drops the room's hat, and the reverse. Any outfit but `tshirt` turns the body on,
unless `?body=0` (or Upper body set to Off), in which case garments are not shown; hats, glasses and wigs still are. The
outfit and room are told to the server as ids ([session protocol](../architecture/session-protocol.md#outfit-and-scene)).

## Overlays: face paint and dirt

Settings `facepaint`, `rednose`, `soot`, `sweat`, `greasyhair`, `clothesgrime` (0 to 1, in the Settings menu, the URL
and the scene editor's Wardrobe section). Each is: the explicit value (0 too), else the outfit's (`layers` in
`config/wardrobe.json`), else the room's (`roomLayers`), else nothing. The clown outfit brings paint and nose; the worn
layers and the bridge room bring soot, sweat, greasy hair and grime. How they are drawn:
[client, skin overlays](../architecture/client.md#skin-overlays-srclayersts).

## The clown

Suit and ruff are garments (`tools/wardrobe/clown.ts`), the wig is a long-hair instance with its own style (a ball of
tight, coarse curls, dyed; wind moves it), the nose a glossy ball placed at run time on the tip of his. Big shoes are
**not built**: the body ends at the chest, so no framing can show feet.

## Build

```bash
npx tsx tools/wardrobe/build.ts   # public/models/head.glb + body.glb -> public/models/wardrobe/*.glb
```

No Blender or GPU. `tools/wardrobe/`:

| File | Does |
| --- | --- |
| `fit.ts` | joins the head and body exactly as the page does (`joinBody`) and returns their surfaces, weights and face keys in face mm |
| `garments.ts` | each garment is the body's shirt surface (and arm skin) cut to shape and pushed out by its layer, with its own collar, lapels and trim; weights from the nearest point of the body |
| `headitems.ts` | a hat is the head's own surface above its rim plane, moved out and shaped; the aviators rest on the nose, clear the face in every key and go over the ears |
| `glb.ts` | writes the GLB; then `gltf-transform` with meshopt |
| `shots.ts` | clay pictures for review: `npx tsx tools/wardrobe/shots.ts <dev server> <out dir> [name prefix ...]` |

Layers don't overlap where they can't be seen: a shirt under a jacket is built only for the jacket's opening and round the
neck, and the T-shirt is hidden under it (`hideShirt`), so nothing fights it for depth.

The GLBs are committed: they hold geometry derived from the committed head and body, and no texture.

### A new head or body

1. Put the new `head.glb` / `body.glb` in place (the body must keep the bone names in `fit.ts` and the shirt's `_band`
   attribute, [body spec](body-spec.md)).
2. Run the build. That is the refit: every piece is rebuilt on the new surfaces.
3. `npm test` (`tools/wardrobe/build.test.ts`: budgets, lens clearance in every face key), then look at `shots.ts`.

Some shapes are placed by numbers in face mm (neck hole, lapels, hat rim planes); a very different build may need those
adjusted.

Between builds, the page moves a garment by the difference between this head's neck edge and the one it was built on,
and moves and scales hats and glasses to the head's eyes (`src/wear.ts`), so another head model on the server still
gets roughly fitting clothes.

## In the page

- Pieces are fetched only when worn, with [`asset()`](../architecture/deploy.md) content versioning; one that fails to
  load is left out.
- Garments are skinned to the body's skeleton, so they follow breathing and turns. There is no cloth simulation.
- Weave: the material's name is `<fabric>:<part>`; `src/wear.ts` tiles that fabric's normal map
  (`public/textures/fabric/`, CC0 from Poly Haven, see its `NOTICE`) along the three axes in the shader.
- Glasses: a dark see-through tint, and the room's reflection added on top. The eyes and look-at work as before.

### Hats and hair

A hat's GLB carries what it covers (`extras.clip`: a plane, two balls for headset cups, a slab for the band). The hair
shaders discard fragments there (`src/hairclip.ts`), for cards, strands, beard and long hair, so nothing pokes through
and wind still moves what shows. Long hair is also laid flat against the skull under a hat.

### Wigs

His scalp hair is not drawn; brows and beard stay (shaving for the portrait is Owyn's call). The wig is its own
long-hair instance (strands on `high` and `mid`, cards on `low`) over a thin cap made from the head's scalp map, so it
moves with wind and springs.

## Budgets

| Piece | Triangles | KB |
| --- | --- | --- |
| Largest garment (scarf) | about 15,000 | 85 |
| Heaviest outfit (royal: coat + mantle) | 26,029 | 171 |
| Hats, glasses | 2,900 to 7,500 | 18 to 39 |
| All of `public/models/wardrobe/` | | about 860 |

Scene totals at `tier=mid`, 390x844 on a Mac (frame rates there say nothing about a phone, which is untested):
T-shirt and no room 337k triangles; music studio 362k, study 366k, hangar 389k, bridge 420k, royal with wig 499k.

## Limits

- Garments are shapes over a generic torso: stiff folds, no lower arms past what the framing shows.
- Long hair leaves a few strays at a hat's brim, and the scarf is still simple.
- A tie ends where the body model does, above any belt line.
- A wig's lower curls don't follow the chest when the head turns far.
- Clown: the beard stays (the paint covers the stubble's shade on the skin, not the hairs); the wig's cap shows as a
  jagged edge at the hairline; the low tier's wig is coarse ribbons.
- There are no hands, so no dirty nails.
- Watches and earrings are not built; a new accessory is a new slot in `config/wardrobe.json` and `headitems.ts`.
- The CI realism check measures the head with the plain room, so with no wardrobe. It takes heads from `public/models/`
  itself only, not from this folder.
