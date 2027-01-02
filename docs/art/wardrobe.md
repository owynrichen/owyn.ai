# Wardrobe: outfits, hats, glasses and wigs

Last reviewed: 2027-01-02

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
| `circus` | the clown outfit and its wig, paint and nose |

Every outfit also has trousers and shoes ([below the waist](#below-the-waist)); they are loaded and shown when the
[framing](../architecture/client.md#framing) is wider than head and shoulders.

An outfit can bring things with it (`wear` in the catalogue: the clown's wig). An explicit choice (`?outfit=`, `?hat=`, `?glasses=`, `?wig=`, or the scene editor's **Wardrobe** section,
[settings](../architecture/settings.md)) wins over the outfit's, that over the room's, else he wears the T-shirt and nothing else
(`src/wardrobe.ts`). Choosing a wig drops the room's hat, and the reverse. Garments hang on the body, which is on by
default; with `?body=0` (or Upper body off) they are not shown, while hats, glasses and wigs still are. The
outfit and room are told to the server as ids ([session protocol](../architecture/session-protocol.md#outfit-and-scene)).

## Overlays: face paint and dirt

Settings `facepaint`, `rednose`, `soot`, `sweat`, `greasyhair`, `clothesgrime`, `paintbeard` (0 to 1, in the Settings menu, the URL
and the scene editor's Wardrobe section). Each is: the explicit value (0 too), else the outfit's (`layers` in
`config/wardrobe.json`), else the room's (`roomLayers`), else nothing. The clown outfit brings paint and nose; the worn
layers and the bridge room bring soot, sweat, greasy hair and grime. `paintbeard` (the paint taken onto the beard's tips)
is off unless asked for: nothing brings it.
From `facepaint` 0.5 up the beard and moustache are off (and back below it), so `paintbeard` only shows under half paint.
How they are drawn:
[client, skin overlays](../architecture/client.md#skin-overlays-srclayersts).

## The clown

Suit and ruff are garments (`tools/wardrobe/clown.ts`), the baggy trousers and huge shoes are in `legs.ts`, the wig is a long-hair instance with its own style (a ball of
tight, coarse curls, dyed; wind moves it), the nose a glossy ball placed at run time on the tip of his. Big shoes are
**not built**: the body ends at the chest, so no framing can show feet.

## While he moves

Sleeves follow the arm bones alone below the shoulder, and the rest of a garment with the T-shirt under it, so an armpit folds instead of
tearing (the test also bounds how far any edge stretches); a jacket's body moves with the chest. Sleeves grown from the body (overshirt, flight and field
jackets, doublet, coats, clown suit) get up to 6 face mm of extra room along the forearm. A shirt's collar may move only with the
chest, neck and head, and only round the neck: further down it stays with the chest, so a gesture can't pull it through the
jacket. The build's test poses the suit in every gesture (`tools/wardrobe/pose.ts`, `through.ts`) and fails if the shirt
shows through.

## Below the waist

`tools/wardrobe/legs.ts` drafts these on the [lower-body form](body-spec.md#17-legs-and-feet-as-built). Trousers are the form's
surface pushed off and each leg reshaped to the pattern's widths by height; shoes are lasted round the form's feet.

| Outfit | Legs | Feet |
| --- | --- | --- |
| `tshirt` | straight-leg jeans with stitched seams, leather belt | white-soled sneakers |
| `casual` | chinos, belt | brown boots |
| `suit`, `suit-open` | trousers in the jacket's cloth with pressed creases, a break over the shoe, black belt and buckle | black oxfords |
| `flight` | roomy flight trousers with cargo pockets, bloused into the boots | black boots |
| `bridge` | worn jeans with a patched knee (the outfit's dirt layers apply) | worn boots |
| `doublet` | full black breeches, garters, black hose | period shoes with a buckle |
| `royal` | ivory breeches with knee buttons, white stockings, the state coat's braided skirts to the knee | buckled heeled shoes |
| `clown` | baggy dotted trousers with a frill | huge red shoes |

**Tucks and hems.** The suit jacket is long enough to cover the seat, ending about level with the thumb's knuckle when
his arms hang. The T-shirt, overshirt and jackets hang over the waistband, which lies closer to the body than they do.
What hangs over the belt has to go with it: from just under the waist down a garment's weights move from the spine to the hips, as
the trousers have them, or a lean pulls shirt and belt apart. The page does it (`hangHems`, `src/seat.ts`); sitting, a hem follows the
trousers it lies on. Jeans, chinos and flight trousers are also 9 mm closer at the waistband (`tuck`, `legs.ts`).
[Every scene is checked](scene-poses.md#checks). The suit jacket's fronts part below its lower button, showing the belt and the tie's point, which ends just above the waist line
(`WAIST`). The trousers' hems stop at the shoe: higher in front, lower at the heel.

## Build

```bash
npx tsx tools/wardrobe/build.ts   # public/models/head.glb + body.glb + legs-form.glb -> public/models/wardrobe/*.glb
```

No Blender or GPU. `tools/wardrobe/`:

| File | Does |
| --- | --- |
| `fit.ts` | joins the head and body exactly as the page does (`joinBody`) and returns their surfaces, weights and face keys in face mm |
| `suit.ts` | the suit, drafted on its own ([the suit](#the-suit)) |
| `through.ts`, `fights.ts` | checks: one layer coming through another, or lying in the same plane |
| `garments.ts` | each other garment is the body's shirt surface (and arm skin) cut to shape and pushed out by its layer, with its own collar, lapels and trim; weights from the nearest point of the body |
| `headitems.ts` | a hat is the head's own surface above its rim plane, moved out and shaped; the aviators rest on the nose, clear the face in every key and go over the ears |
| `legs.ts`, `legs-form.glb` | trousers, breeches, stockings, belts and shoes on the lower-body form |
| `glb.ts` | writes the GLB; then `gltf-transform` with meshopt |
| `shots.ts` | clay pictures for review: `npx tsx tools/wardrobe/shots.ts <dev server> <out dir> [name prefix ...]` |

Layers don't overlap where they can't be seen: a shirt under a jacket is built only for the jacket's opening and round the
neck, and the T-shirt is hidden under it (`hideShirt`), so nothing fights it for depth.

The GLBs are committed: they hold geometry derived from the committed head and body, and no texture.

### A new head or body

1. Put the new `head.glb` / `body.glb` in place, and remake `legs-form.glb` ([body spec](body-spec.md#17-legs-and-feet-as-built)) (the body must keep the bone names in `fit.ts` and the shirt's `_band`
   attribute, [body spec](body-spec.md)).
2. Run the build. That is the refit: every piece is rebuilt on the new surfaces.
3. `npm test` (`tools/wardrobe/build.test.ts`: budgets, lens clearance in every face key), then look at `shots.ts`.

The committed garments were built on `head-owyn-b20` (the suit again in owyn-wkk.100), except the hats and glasses, refitted
to `head-owyn-g2`. A suit rebuilt alone on g2 let the waist through in the music studio (`src/test/scene-poses.test.ts`), so
build it with `--head <b20 head.glb>` until the whole wardrobe is rebuilt together.

Collars are measured off the neck's skin ray by ray; some other shapes are placed by numbers in face mm (collar line,
neck hole, lapels, hat rim planes); a very different build may need those
adjusted.

Between builds, the page moves a garment by the difference between this head's neck edge and the one it was built on,
and moves and scales hats and glasses to the head's eyes (`src/wear.ts`), so another head model on the server still
gets roughly fitting clothes.

## The suit

The suit isn't grown from the T-shirt like the other garments. It is drafted like a pattern (`tools/wardrobe/suit.ts`):

- **Jacket:** its own torso, one column for every angle round him, from the neckline over a straight shoulder line to the
  hem, so the front is flat and the shoulder has a corner. Sleeves are separate, with a sleeve head; seams run along each
  shoulder and armhole, and go down the arm to the wrist, round the skin's own reach with room at the forearm, with a shirt cuff below. The jacket
  ends at the hips. Lapels lie on the front; the collar is a solid piece that stands up the neck with its top tucked under the
  shirt's collar (owyn-wkk.100).
- **Shirt front:** 9 mm under the jacket. **Tie:** 3.5 mm over the shirt, its knot between the collar band and the leaves.
- **Shirt collar:** a band and two leaves with thickness, fitted to the neck ray by ray. It stands up round the neck: the
  sides rise early, so they wrap the neck instead of lying on the shoulder muscle, and behind the point the leaf follows the
  neck down to just above the band's foot. The leaves are forced to lie at least 5 mm over the knot; the shirt's front is kept
  inside the band, and with the collar open it parts in a V. The top of the collar's sides and back moves with the neck's skin;
  its lower part half with the chest, as the jacket under it does; its front with the chest.
- **Both collars** are stiff [cloth](cloth.md#collars) at their free edges.

`tools/wardrobe/through.ts` draws two layers into a depth picture and counts where the lower one comes through. The
build's test does this for tie, shirt, collar, lapels and jacket from 39 angles (90 degrees each way, from 10 below to 20
above), at rest: a turned head is only checked by eye (`fix-suit-turned` in `shots.ts`).

### Suit measurements

Held by `tools/wardrobe/build.test.ts`. The head is in face mm, about 1.11 real mm each
([body spec](body-spec.md#2-what-we-have-measured)).

| | Reference (real) | Built | Source |
| --- | --- | --- | --- |
| Room in the collar | one finger | 22 mm longer than the neck (4 mm all round) | [1] |
| Band height, front / back | about 19 mm / 25 to 38 mm | 19 / 33 mm | [2] [3] |
| Point length | 70 to 89 mm | 72 mm | [2] [3] |
| Spread between the points | 50 to 70 degrees (point collar) | 58 degrees | [2] |
| Shirt collar above the jacket's | 13 to 19 mm; Owyn wants the collar standing clear (we take 25 to 35 mm) | 30 mm | [5] [6], owyn-wkk.100 |
| Lapel | 76 to 89 mm, about half the way from collar to shoulder edge | 82 mm | [7] |
| Shoulder line's fall from the neck | a natural, lightly padded shoulder (we take 18 to 28 degrees) | 18 degrees | [6] [7] |
| Width across the sleeve heads | a man's shoulders and the cloth (we take 48 to 56 cm) | 54 cm | [6] |
| Tie | double Windsor seated in the collar | 42 mm wide, 44 mm tall (our choice) | |

The silhouette check: the upper half of the collar is 1.05 times as wide as the neck from the front, 1.07 at three quarters and
1.06 from the side (kept between 1 and 1.25). The neck measured along the collar line is about 44 cm (most men's: 38 to
46 cm); until owyn-wkk.100 the line ran lower, over the flare at the neck's base, and measured 54 cm. A shirt cuff shows below each jacket sleeve at the wrist; its width isn't measured by the test.

Sources (read 2026-12-27):

1. <https://gabbianoroyal.com/blogs/dress-shirts/how-a-dress-shirt-should-fit>
2. <https://www.youtube.com/watch?v=Q2a5KIAY0Uo>
3. <https://textiletuts.com/types-of-collars>
4. <https://www.bondsuits.com/guide-shirt-design>
5. <https://bespokemaestro.com/blog/the-definitive-mens-dress-shirt-fit-guide-bespoke-maestro>
6. <https://www.menswearhouse.com/blog/custom-suits/the-complete-guide-to-mens-suit-sizing-and-fit>
7. <https://www.bondsuits.com/the-suits-ideal-proportions>

## In the page

- Pieces are fetched only when worn, with [`asset()`](../architecture/deploy.md) content versioning; one that fails to
  load is left out.
- Garments are skinned to the body's skeleton, so they follow breathing and turns. The loose parts of the state coat, suit jacket and T-shirt can hang
  as [cloth](cloth.md) (on by default; `?cloth=0` turns it off).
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
| Largest garment (suit jacket) | about 24,000 | 132 |
| Heaviest outfit (suit: jacket, shirt, tie) | about 36,000 | 220 |
| Hats, glasses | 2,900 to 7,500 | 18 to 39 |
| All of `public/models/wardrobe/` | | about 1,300 |

Scene totals at `tier=mid`, 390x844 on a Mac, measured before the sleeves and arms (add about 20,000 for them; frame rates
there say nothing about a phone, which is untested):
T-shirt and no room 337k triangles; music studio 362k, study 366k, hangar 389k, bridge 420k, royal with wig 499k.

## Limits

- Garments are shapes over a generic torso: stiff folds. Sleeves reach the wrists, except the plain T-shirt's.
- Under a hat the long hair of the front of the crown is not drawn; a few short ends can still show at the sides of a rim.
- A tie ends above any belt line. Below the chest, outfits are plain (no belt, pockets or buttons).
- Long hair below the chin moves with the chest, not the head; it doesn't collide with the clothes as it does.
- Clown: the wig cap's edge at the
  hairline still waves a little; the low tier's curls are coarser than the other tiers'.
- The hands have no dirt under the nails of their own; the soot overlay covers them as it does the neck.
- Watches and earrings are not built; a new accessory is a new slot in `config/wardrobe.json` and `headitems.ts`.
- The CI realism check measures the head with the plain room, so with no wardrobe. It takes heads from `public/models/`
  itself only, not from this folder.
