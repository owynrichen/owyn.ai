# Cloth for the whole wardrobe

Last reviewed: 2027-01-02

owyn-wkk.70. Owyn, on the royal pose: the leg clips through the long coat; "is there any way to set up a low-cost cloth
physics so things look a bit better?" Then: for **all** clothing, not just that coat. This page compares the ways, recommends
one, and describes [what is built](#as-built). Owyn approved it on the first three garments (owyn-3zp: "looks much better
when it's on"), so it is **on by default** on the high and middle tiers (`?cloth=0`, **View > Cloth** turns it off), with a
[guard](#the-frame-time-guard) that drops it where frames take too long. A real phone has still to be timed (owyn-55k).

## Recommendation

**One general system for what hangs loose, and none for what fits.** Each garment may have an entry in `config/cloth.json`.
Below a chosen height a coarse cage of 80 to 220 points hangs round him, simulated on the processor, and the garment's own
vertices follow the cage. Everything above stays plainly skinned. No downloads, no library, no Blender step, no shader.

- **Phones:** three quarters of the points each way and half the steps on the middle tier; the lowest tier keeps skinned garments.
- **Not cloth:** trousers, sleeves and jacket bodies. They fit him; what is wrong there is their skin weights, or folds
  they lack. Weights now, pose correctives later if needed.
- **On the same cage:** scarf ends and tie as flat strips, and sitting with the seat to lie on. Later, the mantle.

## Why garments clip

Garments are skinned: each vertex goes with bones. The coat's skirts hang from the hips alone, because half a skirt on each
thigh would tear at the back. So a leg put forward walks through them. Short hems have a mild form of the same fault: the
trunk bends and the pelvis tips, and the hem, held partly by the spine, sank into the waistband (fixed in the weights since, owyn-wkk.69).

## The ways

Costs marked *measured* are ours ([below](#what-it-costs)); the rest are estimates from how much work each does.

| Way | Look | Frame cost | Work per garment | Download | Wind | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **A. Coarse particle cage on the processor**, vertices follow it (chosen) | Hangs, swings, parts round a leg; broad folds, no small wrinkles | *measured*: about half a millisecond on the Mac for the coat | A line of numbers | None | Yes, the hair's own field | **Build** |
| B. Particles for every vertex on the GPU, WebGL2 (positions in textures, drawn to) | Finer folds | Small on the GPU, but several passes per step, and phones pay for each pass | Neighbour textures per garment; shader patches for colour and shadow | Little | Yes | No: more code for less control, and thrown away with the WebGPU move |
| C. The same in WebGPU compute, as in three.js's [cloth example](https://threejs.org/examples/webgpu_compute_cloth.html) | Finest | Smallest | As B | Little | Yes | Later, for the kiosk, if A looks too coarse there. The page draws with WebGPU where it can, but older phones will never have it |
| D. Spring bones: chains of extra bones down the skirt, each a pendulum | Sways, but a chain doesn't know its neighbour: panels gap or cross, and legs come through between chains | Least | Chains and colliders placed by hand | None | Roughly | No: A costs little more and holds together |
| E. Corrective shapes per pose, sculpted or simulated in Blender | As good as the sculpt, in that pose | Nearly none | A sculpt per garment **and** pose, again with every new pose, garment or body | About 10 to 50 KB each | No | Only for tight clothes at bent joints |
| F. Blender cloth simulation baked to shapes or a cache per scene | Best stills | Little | A simulation per garment and scene | Large for a moving cache | Baked in | No: he never moves the same way twice (gestures, weight shifts, clips), so a baked cloth is wrong as soon as he moves |
| G. A physics library | As A | As A, plus the library's own overhead | As A, plus tying its cloth to our skeleton | 0.7 to 1.2 MB | By hand | No: big for a phone, and the hard part, tying it to skinned garments, is still ours |

### Libraries looked at

| Library | Licence | Cloth | Size of the WebAssembly, gzipped |
| --- | --- | --- | --- |
| [Rapier](https://rapier.rs) (`@dimforge/rapier3d` 0.21.0) | Apache-2.0 | Yes, new in 2026 | 1.17 MB |
| [Jolt](https://github.com/jrouwe/JoltPhysics.js) (`jolt-physics` 1.1.2) | MIT | Yes, soft bodies | 0.75 MB |
| [ammo.js](https://github.com/kripken/ammo.js) (Bullet) | zlib | Yes, old | not measured |

None is used. All are free to use, so the reason is size and fit, not licence.

## General system, special cases or a mix

| | One system every garment opts into | A special case per garment | Mix: cloth for loose parts, skinning and correctives elsewhere |
| --- | --- | --- | --- |
| Quality | Even; wasted on tight clothes, which come out looser and rubbery | Best where time is spent, patchy elsewhere | Best for the money |
| Frame cost | High if everything is simulated: a whole outfit is thousands of points, plus cloth against cloth | Varies, hard to budget | One or two cages at a time |
| New garment | A line of settings | New code or sculpting | A line of settings, or nothing |
| New body or scan | Nothing: cages and leg shapes are worked out when he is dressed | Redo each | Nothing for cloth; redo any correctives |
| New pose or clip | Nothing | Redo each | Nothing for cloth |
| Risk | One bug shows everywhere | Many small ones | One mechanism to test |

**The mix, with the general system as its loose half.** That is what the spike is.

### Garment by garment

"Points" are on the high tier. Built means in the spike.

| Garment | What is loose | Way | Points | Notes |
| --- | --- | --- | --- | --- |
| State coat's skirts | All of it, 43 cm | **Cloth** | 224 | The worst clip, fixed |
| Suit jacket | Below the lower button; there are no tails yet | **Cloth** | 224 | Fronts part and swing. Tails would be a longer cage, like the coat |
| T-shirt | The hem over the belt | **Cloth** | 140 | Holds it off belt and buckle |
| Overshirt, field jacket | The hem, about 13 cm | **Cloth**, closed ring | 140 | Closed in front as drawn |
| Flight jacket, doublet | The hem | **Cloth**, stiff and hardly any give | 140 | Leather and padded velvet |
| Clown suit | The hem over the balloon trousers | **Cloth** | 216 | More points: the trousers are wide and lumpy |
| Scarf ends | Two short strips | **Cloth**, two flat strips | 30 | Wind lifts them; they lie on the jacket |
| Tie | Between knot and jacket button | **Cloth**, a strip held at both ends | 15 | Under a buttoned jacket it can only bulge a little |
| Ermine mantle | Everything behind and at the sides | Cloth hung from the shoulders (not built) | about 200 | Needs a cage that starts at the shoulders and keeps off back and arms. Its ragged lower edge is now cut level (owyn-1hi) |
| Shirts under a jacket | Nothing seen | Skinning | 0 | |
| Trousers, jeans, breeches | Nothing: they fit, except below the knee | Skinning; correctives at hip and knee if the creases look wrong | 0 | Crossed legs clip leg against leg: a pose fix (owyn-wkk.69). Cloth can't part two thighs |
| Clown trousers | The whole leg, slightly | Skinning; a cage per leg if wanted | 0 or 2 x 80 | Bounce would be funny. After the rest |
| Suit: shirt and jacket collars | The free edges, a few mm | **[Stiff cloth](#collars)** | 16 each | |
| Clown ruff, falling band, other collars | Stiff by design | Skinning; one spring for a ruff's bounce at most | 0 | |
| Sleeves | Slightly | Skinning and today's shoulder weights | 0 | Arms move most and are nearest the camera: high risk, low gain |
| Hats, brims, glasses | Nothing | Fixed to the head | 0 | |
| Wigs, long hair | All of it | Already moves: springs and wind in [the hair's own system](../architecture/client.md#hair-srchairts-head-owyn-a4) | | Same wind. It doesn't collide with clothes, and cloth doesn't change that |

## How it fits with the rest

| With | How |
| --- | --- |
| **Skinning** | Runs after it. The cage starts each frame from where the skinning puts it. With nothing pushing, the result is the skinned garment, except where it was drawn into or almost touching the trousers: there it stands off them (the T-shirt over the belt, up to 14 mm) |
| **Clips, idle, gestures** | Nothing to tune: it only sees the bones once every layer has moved them. Arms don't push cloth: a hand resting on a jacket goes by the pose, as before |
| **Wind** | The hair's settings and gusts (`windField`, `src/wind.ts`), so coat and hair blow together. Still with reduced motion |
| **His body** | Legs are tapered round shapes measured from the trousers he has on. Round the hips each point also stays outside the piece of trousers under it. Further up, the garment may only go 3 to 4 mm further in than drawn |
| **Other layers** | Only the outermost loose layer is cloth, so cloth never meets cloth. Two loose layers (mantle over coat) would go in order, inner first, the outer one kept off the inner's points |
| **Props** | Only the seat he sits on (a flat top, square or round, from the prop: `seat` in `src/props.ts`). The king's coat may touch his throne |
| **Sitting** | Hems go with the thighs first (`src/seat.ts`), and the cloth starts from that and falls: the legs keep it off the lap, the stool or chair seat holds it up |
| **Levels of detail** | The cage doesn't care how many triangles follow it |
| **WebGPU / TSL port** | Nothing to port. Points are bones, which both renderers already draw, shadows included. If C is ever wanted, only the simulation moves; settings, cages and attachment stay |

## As built

`src/cloth.ts`, settings per garment in `config/cloth.json`, hooks in `src/avatar.ts`.

```mermaid
flowchart LR
  B[bones posed: clip, idle, IK] --> T[where skinning puts the cage]
  T --> S[small steps: swing, wind, threads, limits, legs]
  L[legs measured from the trousers] --> S
  S --> N[cage points as extra bones]
  N --> G[garment's own vertices, 4 nearest points each]
```

1. **Dressed:** a cage of `rows` x `cols` is laid through the garment below `top`: a closed ring, or open in front by
   `open`. Each vertex below `top` is weighted to the four nearest points; at the top row it keeps its own bones, so there is
   no seam. Sleeves are left out. With `strips` the cage is instead one flat grid per strip on his front, not joined to
   each other; with `to` it ends there and its last row is held too (the tie under a buttoned jacket).
2. **Each step** (240 a second, 120 on the middle tier): speed, wind, and a pull back to the drawn shape (`stiff`), then the threads between
   neighbours (across, down, diagonal and every second one against bending), then the limits: no further than `loose`, no deeper
   than `in`, and out of the legs by `gap`.
3. **Gravity counts only as he tips it.** The garment was drawn hanging, so at rest gravity is already in its shape. This is
   what keeps a T-shirt from sagging when cloth is switched on.
4. **Part of his own movement carries the cloth along** (60 %), the rest makes it swing. A jump (a new pose, the view
   turned at once) is not a movement: the legs then go from rest to the new pose with the cloth following, so it can't end
   up on the wrong side of a leg.
5. **Still for 40 frames, it sleeps** and costs next to nothing.
6. **Seated**, it starts where the skinning (thigh weights) has it, not from standing, and points under the seat's top are
   laid on it.

| Setting | Means |
| --- | --- |
| `top` | face mm below the eyes where it starts |
| `rows`, `cols` | points down and round (across, for each strip) |
| `open` | half the opening in front, radians; without it a closed ring |
| `strips` | flat strips instead of a ring: each from x to x, face mm |
| `to` | face mm where the cage ends and is held again |
| `loose`, `in` | furthest from the drawn shape, and inwards, mm |
| `stiff` | pull back to it, 1/s² |
| `damp` | air drag, 1/s |
| `wind` | share of the wind |
| `gap` | kept off the legs, mm |

The values per garment are in `config/cloth.json`.

The method is position-based dynamics ([Müller 2006](https://matthias-research.github.io/pages/publications/posBasedDyn.pdf))
with many small steps rather than many rounds ([Macklin 2019](https://matthias-research.github.io/pages/publications/smallsteps.pdf)).
The limit on how far a point may go from the skinned garment, and in towards him, is what Unreal calls
[max distance and backstop](https://dev.epicgames.com/documentation/unreal-engine/clothing-tool-in-unreal-engine). It also does
the job of [long range attachments](https://matthias-research.github.io/pages/publications/sca2012cloth.pdf): cloth can't
stretch away. Ideas only; no code was taken.

### What comes through

`npx tsx tools/wardrobe/cloth.ts`: he shifts his weight and moves his trunk for 40 s, then stands in the scenes' poses. The
number is how many small patches (3° round him by 12 mm) of trousers or belt show outside the garment, on average.

| High tier | Standing | Clown's stance | Bridge | Royal | Rembrandt |
| --- | --- | --- | --- | --- | --- |
| State coat, off → on | 292 → 0.1 | 86 → 0 | 236 → 0 | 351 → 0 | 298 → 0 |
| Suit jacket | 491 → 0.1 | 6 → 0 | 1 → 0 | 0 → 0 | 16 → 0 |
| T-shirt | 3 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Overshirt, flight, field, doublet | up to 10 → 0 | up to 1 → 0 | 0 → 0 | up to 1 → 0 | up to 2 → 0 |
| Clown suit | 66 → 0.9 | 18 → 1 | 30 → 1 | 24 → 0 | 20 → 0 |

The middle tier is much the same (jacket standing 0.6, clown suit up to 1.1). The leg rig and spine are the page's own, the
trunk's movement is made up and larger than usual, and the scene clips are not in it, so look at the page too.
`src/test/scene-poses.test.ts` checks the waist with cloth on in the real page's scenes, seated ones included.

The T-shirt used to show belt and buckle even at rest (107 standing). Since owyn-wkk.69 the jeans sit closer at the waist, and the
page weights hems to the hips ([wardrobe](wardrobe.md#below-the-waist)), which this tool leaves out: with cloth off nothing comes through it there.

### What it costs

`npx tsx scripts/check-cloth.ts <dev server>`: one frame of all the cloth he has on in Chrome on the dev Mac, with the wind on
so it never sleeps, and with the processor slowed 4 and 6 times as stand-ins for a mid-range and a slow phone. **No phone
has been measured** (owyn-55k). At 60 frames a second a frame is 16.7 ms.

| Milliseconds a frame (median) | Points | As it is | Slowed 4 times | Slowed 6 times |
| --- | --- | --- | --- | --- |
| State coat, high | 224 | 0.6 | 2.8 | 4.4 |
| Suit jacket and tie, high | 239 | 0.8 | 3.5 | 5.2 |
| T-shirt, high | 140 | 0.4 | 1.8 | 2.4 |
| Field jacket and scarf, high | 170 | 0.4 | 1.8 | 2.7 |
| State coat, mid | 126 | 0.2 | 0.9 | 1.3 |
| Suit jacket and tie, mid | 134 | 0.3 | 1.2 | 1.9 |
| T-shirt, mid | 84 | 0.2 | 0.8 | 1.3 |

On top: sending the points to the GPU (under 20 KB a frame), and laying the cage once when he is dressed.

### Tiers

| Tier | Cloth |
| --- | --- |
| high | full cage |
| mid (phones start here) | three quarters of the points each way (about half in all), 120 steps a second |
| low | none: garments are skinned as before, so the king's leg still shows there |

### The frame-time guard

`guardCloth` in `src/avatar.ts` averages the cloth's time over 120 frames (the first 30 after dressing, when it is laid, don't
count). It takes the cloth off for the rest of the visit when that is over **4 ms**, or over **1.5 ms while the whole picture
is under 45 frames a second**. Turning **View > Cloth** off and on tries again. With `?debug=1` the stats line shows
`cloth <points> <ms>` or `cloth off: too slow here`. A phone that saves power at 30 frames a second keeps its cloth if the
cloth itself takes under 1.5 ms.

## Collars

owyn-wkk.100: the suit's shirt and jacket collars are stiff but give a little. A cage can't do that (it starts at one height
and hangs), so `src/collar.ts` has its own, smaller mechanism, set in `config/collar.json`:

- The build marks each collar point with how free it is (`_FLAP` in the GLB): 0 where it is sewn down (the fold, and the
  jacket's collar under the shirt's), 1 at the free edge.
- A ring of 16 points round the neck follows the skinning, each on a stiff damped spring (240 steps a second, 120 on the
  middle tier). Gravity counts only as he tips, and the wind is the cloth's.
- Each collar point is moved by its two nearest ring points' offsets, times how free it is: on the processor, in the positions
  before skinning. Shadows and both renderers need nothing of their own, and a still collar is exactly the skinned one.
- `loose` bounds the movement (6 mm for the shirt, 4 for the jacket) and `in` keeps it off the neck.

It goes with [cloth](#tiers): `?cloth=0` and the frame-time guard switch it off too, and the low tier has none. Unlike the
hems it also works in the head-and-shoulders framing. It is counted in the `cloth` figure of the stats line.

## Limits

- Broad folds only. Cloth thinner than the cage (about 4 cm) moves as one piece.
- A garment that is wrong at rest, or above its `top`, stays wrong: the mantle's torn-looking lower edge on the king is one.
- Cloth doesn't feel hands, itself, or any prop but the seat (not a chair's back or arms).

## Next steps

1. Time it on a real phone (owyn-55k).
2. The mantle: a cage from the shoulders (owyn-1hi).
3. Hands against hems.
