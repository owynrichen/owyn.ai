# Cloth for the whole wardrobe

Last reviewed: 2026-12-29

owyn-wkk.70. Owyn, on the royal pose: the leg clips through the long coat; "is there any way to set up a low-cost cloth
physics so things look a bit better?" Then: for **all** clothing, not just that coat. This page compares the ways, recommends
one, and describes the [spike](#the-spike-as-built) that proves it on three garments. It is **off by default** (`?cloth=1`,
**View > Cloth**) until Owyn has seen it.

## Recommendation

**One general system for what hangs loose, and none for what fits.** Each garment may have an entry in `config/cloth.json`.
Below a chosen height a coarse cage of 80 to 220 points hangs round him, simulated on the processor, and the garment's own
vertices follow the cage. Everything above stays plainly skinned. No downloads, no library, no Blender step, no shader.

- **Phones:** three quarters of the points each way and half the steps on the middle tier; the lowest tier keeps skinned garments.
- **Not cloth:** trousers, sleeves and jacket bodies. They fit him; what is wrong there is their skin weights, or folds
  they lack. Weights now, pose correctives later if needed.
- **Later, on the same cage:** the mantle, scarf ends and tie, then a seated mode.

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
| C. The same in WebGPU compute, as in three.js's [cloth example](https://threejs.org/examples/webgpu_compute_cloth.html) | Finest | Smallest | As B | Little | Yes | Later, for the kiosk, if A looks too coarse there. The page doesn't draw with WebGPU yet, and older phones never will |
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

| Garment | What is loose | Best way | Points | Notes |
| --- | --- | --- | --- | --- |
| State coat's skirts | All of it, 43 cm | **Cloth (built)** | 224 | The worst clip, fixed |
| Suit jacket | Below the lower button; there are no tails yet | **Cloth (built)** | 224 | Fronts part and swing. Tails would be a longer cage, like the coat |
| T-shirt | The hem over the belt | **Cloth (built)** | 140 | Holds it off belt and buckle |
| Overshirt, flight and field jackets, doublet, clown suit | The hem, about 13 cm | Cloth, same settings as the T-shirt or stiffer | about 140 | An entry each. The leather one stiffest |
| Ermine mantle | Everything behind and at the sides | Cloth hung from the shoulders | about 200 | Needs a cage that starts at the shoulders and keeps off back and arms. Its hem cuts into the coat today |
| Scarf ends, tie | Two short strips; one strip | Cloth: a strip instead of a ring | 20 to 40 each | Needs a strip cage. Small gain: they lie on the chest |
| Shirts under a jacket | Nothing seen | Skinning | 0 | |
| Trousers, jeans, breeches | Nothing: they fit, except below the knee | Skinning; correctives at hip and knee if the creases look wrong | 0 | Crossed legs clip leg against leg: a pose fix (owyn-wkk.69). Cloth can't part two thighs |
| Clown trousers | The whole leg, slightly | Skinning; a cage per leg if wanted | 0 or 2 x 80 | Bounce would be funny. After the rest |
| Clown ruff, falling band, collars | Stiff by design | Skinning; one spring for a ruff's bounce at most | 0 | |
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
| **Props** | Not felt. The king's coat may touch his throne. A prop could add shapes of its own later |
| **Sitting** | Off. Seated, hems go with the thighs as before (`src/seat.ts`). Cloth there needs the seat and the lap as things to lie on |
| **Levels of detail** | The cage doesn't care how many triangles follow it |
| **WebGPU / TSL port** | Nothing to port. Points are bones, which both renderers already draw, shadows included. If C is ever wanted, only the simulation moves; settings, cages and attachment stay |

## The spike as built

`src/cloth.ts`, settings per garment in `config/cloth.json`, a dozen lines of hooks in `src/avatar.ts`.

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
   no seam. Sleeves are left out.
2. **Each step** (240 a second, 120 on the middle tier): speed, wind, and a pull back to the drawn shape (`stiff`), then the threads between
   neighbours (across, down, diagonal and every second one against bending), then the limits: no further than `loose`, no deeper
   than `in`, and out of the legs by `gap`.
3. **Gravity counts only as he tips it.** The garment was drawn hanging, so at rest gravity is already in its shape. This is
   what keeps a T-shirt from sagging when cloth is switched on.
4. **Part of his own movement carries the cloth along** (60 %), the rest makes it swing. A jump (a new pose, the view
   turned at once) is not a movement: the legs then go from rest to the new pose with the cloth following, so it can't end
   up on the wrong side of a leg.
5. **Still for 40 frames, it sleeps** and costs next to nothing.

| Setting | Means | Coat | Jacket | T-shirt |
| --- | --- | --- | --- | --- |
| `top` | face mm below the eyes where it starts | 640 | 480 | 490 |
| `rows`, `cols` | points down and round | 9, 28 | 9, 28 | 6, 28 |
| `open` | half the opening in front, radians | 0.24 | 0.24 | closed |
| `loose`, `in` | furthest from the drawn shape, and inwards, mm | 320, 400 | 70, 4 | 35, 3 |
| `stiff` | pull back to it, 1/s² | 45 | 160 | 220 |
| `damp` | air drag, 1/s | 2.5 | 4 | 4 |
| `wind` | share of the wind | 1 | 0.7 | 0.8 |
| `gap` | kept off the legs, mm | 12 | 9 | 7 |

The method is position-based dynamics ([Müller 2006](https://matthias-research.github.io/pages/publications/posBasedDyn.pdf))
with many small steps rather than many rounds ([Macklin 2019](https://matthias-research.github.io/pages/publications/smallsteps.pdf)).
The limit on how far a point may go from the skinned garment, and in towards him, is what Unreal calls
[max distance and backstop](https://dev.epicgames.com/documentation/unreal-engine/clothing-tool-in-unreal-engine). It also does
the job of [long range attachments](https://matthias-research.github.io/pages/publications/sca2012cloth.pdf): cloth can't
stretch away. Ideas only; no code was taken.

### What comes through

`npx tsx tools/wardrobe/cloth.ts`: he shifts his weight and moves his trunk for 40 s, then stands in the scenes' poses. The
number is how many small patches (3° round him by 12 mm) of trousers or belt show outside the garment, on average.

| | Standing | Clown's stance | Bridge | Royal | Rembrandt |
| --- | --- | --- | --- | --- | --- |
| State coat, off → on | 292 → 0.1 | 86 → 0 | 236 → 0 | 351 → 0 | 298 → 0 |
| Suit jacket | 491 → 0.1 | 6 → 0 | 1 → 0 | 0 → 0 | 16 → 0 |
| T-shirt | 3 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |

The middle tier is the same but for the jacket standing (0.6). The leg rig and spine are the page's own, the trunk's movement
is made up and larger than usual, and the scene clips are not in it, so look at the page too.

The T-shirt used to show belt and buckle even at rest (107 standing). Since owyn-wkk.69 the jeans sit closer at the waist, and the
page weights hems to the hips ([wardrobe](wardrobe.md#below-the-waist)), which this tool leaves out: with cloth off nothing comes through it there.

### What it costs

`npx tsx scripts/check-cloth.ts <dev server>`: one frame of cloth in Chrome on the dev Mac, with the wind on so it never
sleeps, and with the processor slowed 4 and 6 times as stand-ins for a mid-range and a slow phone. **No phone has been
measured.** At 60 frames a second a frame is 16.7 ms.

| Milliseconds a frame (median) | Points | As it is | Slowed 4 times | Slowed 6 times |
| --- | --- | --- | --- | --- |
| State coat, high | 224 | 0.6 | 2.5 | 3.8 |
| Suit jacket, high | 224 | 0.6 | 2.7 | 4.2 |
| T-shirt, high | 140 | 0.4 | 1.6 | 2.5 |
| State coat, mid | 126 | 0.2 | 0.9 | 1.4 |
| Suit jacket, mid | 126 | 0.2 | 1.1 | 2.6 |
| T-shirt, mid | 84 | 0.2 | 0.7 | 1.1 |

On top: sending the points to the GPU (under 20 KB a frame), and laying the cage once when he is dressed.

### Tiers

| Tier | Cloth |
| --- | --- |
| high | full cage |
| mid (phones start here) | three quarters of the points each way (about half in all), 120 steps a second |
| low | none: garments are skinned as before, so the king's leg still shows there |

## Limits

- Broad folds only. Cloth thinner than the cage (about 4 cm) moves as one piece.
- A garment that is wrong at rest, or above its `top`, stays wrong: the mantle's torn-looking lower edge on the king is one.
- Cloth doesn't feel hands, props or itself.
- Standing only.

## Next steps

1. Owyn looks at the clips; if he likes it, on by default for the three garments, after a check on a real phone.
2. Entries for the other hems (overshirt, flight and field jackets, doublet, clown suit).
3. The mantle: a cage from the shoulders.
4. Seated: seat and lap to lie on.
5. Strips for scarf ends and tie.
