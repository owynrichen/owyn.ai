# Upper body and how it moves (spec)

Last reviewed: 2026-12-29

Spec for owyn-wkk.12. **Phases 0 and 1 are built** ([section 15](#15-phase-1-as-built)), and generic **arms and hands with rule-driven gestures**
([section 16](#16-arms-and-hands-as-built)); the rest is not. It covers the body from the neck to mid-chest (later the arms and hands),
how it joins the head, and what moves it. Owyn's decisions are in [section 13](#13-decisions-for-owyn), what he needs to
record in [section 11](#11-capture-instructions).

## 1. In short

- **Build it the way the head was built:** the free MakeHuman (MPFB2) body, whose upper edge is the same mesh the head was cut
  from, wrapped onto a scan of Owyn. No licence limits, a known skeleton, and a neck that fits.
- **A separate file** next to the head, so a new head doesn't need a new body and the other way round.
- **Clothes first:** a plain crew-neck T-shirt, modelled as the visible surface. No cloth simulation in the browser.
- **Movement by rules first:** breathing that follows the speech, small weight shifts, and shoulders that follow the head. Gestures
  come later, from clips of Owyn himself. The open speech-to-gesture models are trained on non-commercial data.
- **The close-up stays the default on phones.** Wider framing belongs to scenes and paintings.
- **Work can start before the new scan.** The two scans we have already reach the lower chest, but in a hoodie, so they give the
  proportions and not the neck or the shirt.

## 2. What we have, measured

Numbers only, from 2026-12-26; no picture, texture or textured render was looked at. "Face mm" are millimetres with the eyes
60 mm apart and the origin between them, as in the head pages. The first scan is metric, which makes 1 face mm 1.11 real mm: the
head is built about 10 % smaller than he is, and the body has to use the head's scale.

**The scans go further down than the head pages say.**

| | scan 1 (2026-12-23) | scan 2 (2026-12-25) |
|---|---|---|
| Lowest point, face mm below the eyes | 634 | 790 |
| Closed all the way round down to about | 440 | 520 |
| Width at 200 / 240 / 280 below the eyes | 471 / 498 / 513 | 473 / 504 / 528 |
| Faces below the chin, median edge | 65,700, 3.6 | 83,000, 3.8 |
| Size | metric | 1.5 times too small, corrected by fitting the face |

- The two agree on the shoulder width within 1-3 %. About 500 face mm is 56 cm, arms and hoodie included.
- From the chin down both show the hoodie. The neck, collarbones and the shape under the fabric are missing.

**The head's neck.**

| | head-owyn-b14 |
|---|---|
| Lower edge | one open ring, 54 points, 141 below the eyes in front and 125 at the back |
| Girth 120 below the eyes (level cut) | 425, or 47 cm real. Not measured on him: the head build left the generic neck alone |
| Beard map, lowest point | 130 below the eyes, nearly at the ring. The client trims the hair to 14 mm behind the jawline |

**A defect that a body would expose:** `jawLeft`, `jawRight` and `jawForward` move the neck's edge by up to 7, 7 and 6 mm. Every
other key leaves it within 0.12 mm. Next to a still body it would slide (owyn-wkk.14).

**The frame already ends below the neck.** With today's framing ([client.md](../architecture/client.md#scene-and-performance)):

| Screen | Lowest visible point at the depth of the neck's front edge | Below the head's edge |
|---|---|---|
| Phone, 390x844 | 205 | 64 |
| Kiosk, 9:16 | 181 | 40 |
| Desktop and tablet | 157 | 16 |

So phones show the cut neck today, darkened by the page's vignette. A neck and collar alone would fix that.

**His two videos** (1080x720, 53 and 87 s) show both shoulder joints in every frame, down to about 3 eye distances below the eyes, and
the neck isn't covered by a hood. Pose tracking at 10 samples a second, converted with a real eye distance of 67 mm:

| | reading | expressions |
|---|---|---|
| Head sideways, 5-95 % range | 39 mm | 37 mm |
| Shoulders sideways, 5-95 % range | 19 mm | 18 mm |
| Shoulders sideways per head sideways (slope, correlation) | 0.28, 0.76 | 0.20, 0.49 |
| Up and down in the breathing band (0.12-0.6 Hz), standard deviation | 1.8 mm | 2.5 mm |
| Strongest breathing frequency | 0.31 Hz | 0.19 Hz |

- The tracker's own jitter is about 2 mm, so the breathing figures are upper limits. Today's 0.23 Hz in `src/life.ts` fits.
- No hands or torso are visible, and he reads or poses in both. They can tune shoulders and breathing, not gestures.
- Shoulder width from the photos varies between 4.0 and 5.8 eye distances with lens and pose. Only the scans and a tape
  measure can set it.

## 3. Framing: how much body each scene needs

Three framings, in face mm from the eyes:

| Framing | Shows | Top to bottom | Width on a phone / 9:16 / 4:5 |
|---|---|---|---|
| `close` (today) | face, neck, a collar | as today | as today |
| `bust` | head to mid-chest | +140 to -330 | 217 / 264 / 376 |
| `half` | head to waist, forearms and hands | +150 to -600 | 347 / 422 / 600 |

His shoulders are about 500 wide, so only `half` in a 4:5 frame shows both in full. That is usual in portraits; elsewhere the
frame cuts the arms.

| Scene | Framing | Body needed |
|---|---|---|
| Default, phone | `close` | neck, collar, tops of the shoulders |
| Default, desktop | `close`; `bust` as an option | shoulders, upper chest |
| Rooms (owyn-wkk.2) | `bust` | to mid-chest, upper arms |
| `rembrandt` | `bust`, body turned 20-30°, face to the viewer | as above; the dark ground hides the rest |
| `royal`, `vandyck` (owyn-wkk.9) | `half` | arms and hands, at rest first (phase 4) |
| Window or framed display (owyn-wkk.4) | `bust` or `half` by frame shape | the parallax shows the sides, so no open edges there |

- Framing becomes an optional `camera` field in the [scene preset](../architecture/client.md#scene-debug-editor-srcscenedebug):
  `framing`, `bodyYaw` and a small offset. Old presets keep `close`.
- A wider frame makes the face smaller: in `bust` the visible height is about twice today's on a desktop. Lip-sync and
  expressions read less, so `bust` isn't the default until Owyn has seen both.
- Looking at people keeps working: `avatar.eyesInPage()` projects the eyes, wherever the frame puts them.

## 4. Where the body comes from

The body ends up in a public GLB that anybody can download, on a public site and later in an art installation. So a licence has to
allow **giving the mesh away**, not only showing it. Licences read on 2026-12-26 from the publishers' pages or search extracts of them.
This isn't legal advice; read the terms again before adopting anything marked "maybe".

| Option | Licence, for a public GLB | Likeness | Work | Verdict |
|---|---|---|---|---|
| **MPFB2 / MakeHuman body wrapped to the scan** | Assets are [CC0](https://static.makehumancommunity.org/about/license.html): no limits, no credit needed | From the scan | Head scripts and lessons carry over | **Use this** |
| The scan itself, cleaned up | His own | Best, folds included | No clean topology; needs new polygons and hand-painted weights | As the target and for the folds |
| Hand sculpt over the scan | His own | Good | Not repeatable by script | Small fixes only |
| Anny (NAVER) | Code Apache-2.0, on MakeHuman's CC0 assets. Skip its separate non-commercial SMPL-X topology | Fits a scan by parameters | Python tool | Useful helper to find the start shape |
| MHR (Meta) | [Apache-2.0](https://github.com/facebookresearch/MHR/blob/main/LICENSE), keep the notice | Good body and correctives | Other topology, so a new neck seam | Fallback |
| SMPL-X, STAR, SMPL | [Model licence](https://smpl-x.is.tue.mpg.de/modellicense.html): non-commercial research, education or art, no distribution. Finished bodies are CC BY 4.0. Commercial use from €1,500 a year | Good | Other topology | No: the use here is unclear, and there is a free way |
| Character Creator | [Content EULA](https://www.reallusion.com/Content/EULA/EULA.htm): only packed so that users can't extract it | Generic | Paid | No: a GLB on a website can be extracted |
| MetaHuman | Since Unreal 5.6 allowed in any engine, under the Unreal EULA; the terms for passing on files need a careful reading | Good, but it replaces our head | Unreal, conversion | No: loses our head and its keys |

The older notes in [humanoit-evaluation.md](humanoit-evaluation.md) and the likeness skill call MetaHuman "Unreal-only". That was true before
Unreal 5.6. The conclusion is the same, for the reasons above.

**Why MPFB2.** `tools/blender/build_head_a.py` made the head from this body and cut it at a fixed height. The same settings give the same
body again, with matching points along the cut and MakeHuman's own skeleton weights.

**Method**, as scripts in `tools/blender/` like the head's:

1. Make the same body with the same settings; keep neck to waist, and the arms.
2. Place the new scan with the head's fit (`tools/likeness/scans.py`, bare face only), at the head's scale.
3. Move the arms to the scan's pose, then wrap: closest points, smooth displacement, as in b1. The upper edge is held at the head's ring.
4. Shirt: a copy of the torso surface, wrapped to the scan's shirt with its large folds. Finer folds go into a normal map.
   Skin under the shirt is deleted, so nothing can poke through.
5. Skeleton, weights, breathing keys, export.

## 5. Joining the head

```mermaid
flowchart TB
  R[root: weight shift] --> S1[spine] --> C[chest: breathing]
  C --> N[neck] --> H[head: today's pivot]
  C --> CL[clavicle L / R] --> UA[upper arm L / R] --> FA[forearm and hand, phase 4]
  H --> HG[head GLB: face keys, eyes, teeth, hair, beard]
  C --> BG[body GLB: neck skin, shirt]
  N --> BG
  N -. bends the lowest part of .-> HG
```

**One skeleton, two files.** `head-owyn-*.glb` stays as it is: no bones, 67 standard keys plus its own. The body GLB brings the skeleton,
and the head hangs from the `head` bone where today's pivot is. Heads can still be swapped live, and the publish gate for the
head doesn't change.

Why the head doesn't simply get bones in Blender: the strands, shells, lid shadows and light bake all compute from the head's
points as a rigid object with shape keys. Bones on the whole head would mean changing every one of them.

**The neck.** Today it turns as one rigid piece with the head. Against a still body, 25° of turn would tear the ring open. So:

- Each point of the neck gets a share of the head's movement: 1 at the jaw and beard, falling smoothly to 0 at the collarbones. The
  ring lies in the middle of that range, and **both sides use the same shares and the same bones**, so they can't separate.
- In the client the `head` mesh becomes a skinned mesh at load, with every point above the beard line fixed to the `head` bone. Those
  move exactly as now, so hair, beard and eyes need no change. three.js applies shape keys before bones, and does the shadows too.
- If some beard roots fall into the bending part, `RootMorph` in `src/strands.ts` has to apply the same shares. The phase 1 test
  decides that.
- Head turns split between the `neck` and `head` bones, starting at 40/60.

**Ring and light.**

- At load the body's ring snaps to the head's ring, fading out over 30 mm, so any head fits a body. Normals along the ring
  are averaged on both sides, or the seam shows as a line in the light even when closed.
- The three jaw keys are fixed at the ring in the head build, fading in over 25 mm (owyn-wkk.14).
- `bakeHead` in `src/skin.ts` spreads 96 cells over everything it is given. Adding the body would make it two to three times coarser on
  the face, so the head is baked alone and the body gets its own values, with a soft shade under the chin.
- The key light's shadow is fitted to the head. It needs a wider fit in `bust` and `half`, with its cost measured.

**Skin colour.** The neck uses the head's skin shader. The head's skin image already has only a smooth fill on the neck, so the
body needs no photo or scan colour: the colour along the ring, taken from the approved head, carried down smoothly, plus the
shared pore tile. The ring's colours are written into the head file at build, so a new head brings its own.

**Beard.** The neckline stays 14 mm behind the jawline, so the visible neck between beard and collar is bare skin. Every tier draws the beard as
strands (low since owyn-9ah.124), which follow that neckline.

## 6. Clothes

**First: a plain crew-neck T-shirt.** One colour, matte, collar close to the neck. It hides the end of the skin and suits every scene.

| | For | Against |
|---|---|---|
| **Folds baked into shape and normal map, moved by bones** | Cheap, stable, works on phones | Folds don't change with a pose |
| Two or three corrective keys (shoulder up, arm forward, deep breath) | Folds react where it shows | A little work per garment |
| Cloth simulated in Blender, baked as keys or a vertex texture | Good for drapes and robes | Size; only for fixed movements |
| Cloth simulated in the browser | Reacts to all | Cost on phones, unstable; little to see at these sizes |

Recommendation: the first two. The body moves by millimetres, where a simulation would hardly show.

- Colour and weave are made by us, not taken from the scan. Only shape comes from him.
- **Wardrobe (owyn-wkk.3)**, first version built ([wardrobe](wardrobe.md)); still to come with his scan: a garment is its own GLB on the same skeleton, listing which body parts it hides. Painting costumes
  (velvet, collar) are garments too. Free garments need a licence that allows passing the file on.

## 7. Skeleton and breathing

| Bones | Count | From |
|---|---|---|
| root, spine, chest, neck, head | 5 | phase 1 |
| clavicle, upper arm, left and right | 4 | phase 2 |
| forearm, wrist, twist, left and right | 6 | phase 4 |
| fingers, left and right (three per finger, thumb included) | 30 | phase 4, only in `half` |

Names and rest pose follow MPFB2's standard skeleton, so clips can be moved between bodies.

**Breathing: keys and bones together.** Keys `breathChest` and `breathBelly` widen the ribcage and move the shirt. Bones lift the collarbones and
tip the chest slightly. Bones alone look like shrugging; keys alone leave the shoulders dead.

## 8. What moves it

One new layer, called after `FaceLife` and `Gaze` in the frame loop, returns bone angles and breathing weights. It is pure and testable like
`src/life.ts`. The starting values below are guesses to tune, except where a measurement is named.

| Layer | Driven by | Starting values |
|---|---|---|
| **Breathing, silent** | the phase `life.ts` already has | 0.23 Hz (0.16 waiting), shoulders up 3 mm peak to peak, in 40 % / out 60 % |
| **Breathing, speaking** | the reply's audio and phoneme times | quick breath in (0.3-0.5 s) in pauses of 0.25 s or more, slow release over the phrase |
| **First breath of a reply** | the thinking state | in during the "heard you" gesture, held, released at the first sound |
| **Weight shift** | time, at random | every 15-40 s, 5-10 mm to one side over 1.5-2.5 s; pelvis first, then chest, the head stays level |
| **Small movement** | slow noise | under 1 mm and 0.3°, different for left and right shoulder |
| **Following the head** | gaze and head pose | the chest takes 25 % of sideways head movement (measured 0.20-0.28) and 15 % of a turn held over 0.6 s, 0.3-0.5 s late |
| **Speech** | `src/prosody.ts` and loudness | on stressed words that already get a nod: chest 0.5-1°, shoulder 1-2 mm; a slow lean over a phrase |
| **Expressions and states** | the expression library | a shrug with "considering", a lean forward of 2-3° while listening, shoulders drop after a laugh |

**Rules**

- **Eyes first, then head, then chest.** The gaze module stays the only owner of where he looks. The torso follows and never steers.
- **The head must not get worse.** Its position is computed after the torso, and the torso's movement is taken out of the gaze target, so eye contact
  holds. Today's head breathing (1.5 mm, 0.4°) moves into the chest and isn't added twice.
- **Speech breathing needs lookahead.** The player knows the queued audio, so it can see a pause coming within a sentence. Where the next
  sentence hasn't arrived, he breathes in and holds.
- **Not on every word.** At most one torso accent in 1.5 s. His own reading shows hardly any beat ([lipsync-spec 5.1](../architecture/lipsync-spec.md)).
- **Reduced motion:** breathing at half size, nothing else. **Tests** (`setPose`): everything still.

**Attract mode.** With nobody there: slower breathing, weight shifts, the torso turning a little with a long look around. When someone arrives,
the chest turns to them after the head (up to 10°) and rises with the greeting. Speech interrupted by a visitor stops any
gesture within 0.3 s.

### Gestures and hands (phase 4)

Only when the framing shows them. Hands at rest come first: painted portraits need no more.

| Option | Licence | Verdict |
|---|---|---|
| **Clips of Owyn himself**, from a video with hands visible, tracked on the Mac (MediaPipe, Apache-2.0) and cleaned in Blender | his own | **Use this**: his gestures, 15-25 clips |
| Hand-made in Blender | our own | For rest poses and fixes |
| CMU motion library | free, also in products; not to be resold as data | Fallback; few talking gestures, no fingers |
| Mixamo, Rokoko library | free in projects, but the raw files may not be passed on | No: a public GLB comes too close to that |
| Speech-to-gesture models (EMAGE, StreamTalk, GestureLSM, UpBeat) | see below | Not now |
| A small model trained on his own recordings | his own | Later, if clips repeat too visibly |

The models can run in real time now (StreamTalk reports 76 frames a second on a V100). The problem is what they learned from. Several publish weights
under MIT or Apache-2.0 while the training data, BEAT, was released as
[CC BY-NC 4.0](https://github.com/ryo-skr/BEAT), and their output is in SMPL-X form. BEAT2's own page now says Apache-2.0, which contradicts
that. UpBeat's weights are plainly CC BY-NC. Trinity, TalkSHOW and ZeroEGGS data are non-commercial as well. It would also be another
person's body language, and an extra GPU service in every reply.

**Choosing clips:** by what the sentence does (greeting, listing, contrast, "I don't know", emphasis), using the cues that
already pick expressions, with the stroke placed on the stressed word. At most one in 6-10 s, never the same twice in a row, and most sentences get none.

## 9. Budgets

The live head file is 3.8 MB with about 71,000 triangles. The high tier's beard strands add about 420,000 more, so the body's
triangles matter less than its download, extra passes and screen area.

| | high | mid (phones) | low |
|---|---|---|---|
| Triangles, `close` and `bust` | 12,000 | 7,000 | 3,000 |
| Triangles added for arms and hands (`half`) | 10,000 | 6,000 | 3,000 |
| Bones, without / with hands | 9 / 45 | 9 / 45 | 9 / 15, no finger bones |
| Shape keys on the body | 5 | 5 | 2 |
| Shirt normal map | 1024² | 512² | none |
| Shadow | casts and receives | casts and receives | none |

- **Download:** 600 KB for body and shirt, 900 KB more for arms and hands, fetched only when a scene shows them.
- **Loading:** after the head, like the default scene's HDRI, fading in from the dark. If it fails, the page looks as it does today.
- **Draws:** two extra, plus two in the shadow pass.
- **Frame time:** at most 0.7 ms more on the dev Mac at 390x844@2x (`tools/skin/bench.mjs --gpu`). **No phone has been measured yet**, for the head
  either. The 45 fps phone check remains open even though Owyn chose to enable the body by default everywhere.
- LODs: made in the browser ([Levels of detail](#levels-of-detail)). The ring keeps its points in all.

## 10. Privacy

- The scan, videos, photos and tape measurements stay on the share. Logs and docs get only general proportions.
- The public body GLB shows his build to anybody who downloads it, as the head does his face. It is committed only after he approves it, like the head.
- It holds **no texture from him**: shirt and neck colour as described above. So the clothed body can be shown in clay to agents.
- The unclothed fit is an intermediate file. It stays on the share, is never rendered for review and never exported.
- New videos for gestures are tracked on the Mac. Only cleaned clips (bone angles) are published, after his approval.

## 11. Capture instructions

For owyn-wkk.13. Everything goes to `owyn.ai-assets/Capture/<date>/body/` on the share, by AirDrop to the Mac or direct copy. No shared albums, no cloud apps.

**Preparation**

- A second person holds the phone. The subject can't scan himself without moving.
- A plain, fitted, matte crew-neck T-shirt in mid-grey or another mid tone. Not black, white, shiny or patterned. No hoodie, necklace,
  glasses or lanyard; pockets empty. Beard trimmed as it should look on the site, neck shaved to the usual line.
- Even light from all sides, no direct sun, no lamp behind. A room with things in it helps tracking; a bare white wall doesn't.
- Sit upright on a stool without a back, or stand. Shoulders loose. Arms hang 15-20 cm away from the body, so that light shows between arm and chest.
  Look straight ahead at a mark at eye height, mouth closed, breathing shallowly.

**Scans** (Scaniverse, mesh mode, not splat; highest detail offered)

1. **Main scan, in the shirt:** from the top of the head to the waist, elbows included. Go round slowly twice, about 60-80 cm away: once at chest height, once
   at face height looking slightly down. Finish with the tops of the shoulders and under the chin.
2. **The same again.** Two scans show what is real and what is noise.
3. **Chin up about 20°:** only neck, collar and underside of the jaw. This is the part no scan has yet.
4. *Optional:* one with the neck and collarbones uncovered (a wide collar or tank top), for later open collars.

Check each on the phone before moving on: no doubled edges at the shoulders, no hole under the chin or in the armpits, gap between arm and
chest open. Export as **GLB** with the original file name.

**Tape measure** (needed: one of the two earlier scans came out 1.5 times too small). In cm, in a text file in the same folder: neck girth just
below the Adam's apple; shoulder width, bone to bone across the back; chest girth under the armpits; from the chin to the notch between the
collarbones; and the distance between the pupils.

**Photos:** rear camera, 2x lens, from 2.5 m at chest height, head to waist, same shirt and light: front, both 45°, both sides, back.

**Video, optional now, needed for gestures** (phase 4): phone on a tripod, 2-2.5 m away, head to hips with both hands always in view, 60 fps, same
shirt. One minute sitting quietly; then three to five minutes talking freely to somebody beside the camera, telling stories and not reading.

## 12. Realism checks and tools

**New checks**, added to the suite in the phase that needs them. Limits are first proposals; noise is measured before any of them blocks.

| Check | Compares | Limit |
|---|---|---|
| `body.shoulderWidth`, `body.neckWidth`, `body.neckGirth` | body to scan and tape measure, relative to the eye distance | within 3 % |
| `body.surface` | shirt to the new scan, median and 95 % distance | 3 / 10 face mm |
| `body.outline` | outline from chin to chest against photos taken from 2.5 m, camera found from the face | overlap at least 0.93 |
| `body.shoulderSlope` | left and right slope against the scan, his asymmetry kept | within 2° |
| `seam.gap` | largest opening along the ring, for all face keys and the largest head turns | 0.05 mm |
| `seam.shade`, `seam.colour` | step in brightness and colour across the ring, unlit and lit | 1.5 dE |
| `neck.volume` | neck cross-section at 25° turn, 15° nod | loses at most 8 % |
| `body.poke` | body through shirt, collar through neck, beard through collar | none |
| `motion.breath` | rate, size and in/out ratio against his videos | within his range |
| `motion.coupling` | shoulder against head movement: slope and delay | slope 0.15-0.35 |
| `motion.pauses` | share of breaths in the speech that start in a pause | at least 90 % |
| `motion.still` | longest stretch with the shoulders under 0.2 mm; repeats in ten minutes | under 2 s; no visible loop |

- Photos taken from arm's length can't judge shoulders, so `body.outline` needs the new set.
- The two videos come from one session each. They are a sanity check for movement and not a target to copy frame by frame.
- Whether it feels natural is Owyn's call: clay clips of 30 s, idle and talking, old and new side by side, in the review page.
- The head's 54 checks must give the same results with the body on. CI's smoke keeps running without the body.

**Workflow.** Blender on the art PC through blendermcp, by the `owyn-blender-conventions` skill: `npm run art:check-pc` first, one GPU job at a time, a scene of its own,
scripts in `tools/blender/` copied to the share. Asset ids are `body-owyn-a1` and so on, sources in `source/<id>.blend`. Agents look at clay only. `gltf-transform`
needs a check that bones, weights and the ring survive quantising; the ring may have to stay unquantised. `tools/art-glb.mjs check` learns the body's rules.

## 13. Decisions for Owyn

Answered on 2026-12-26 (owyn-wkk.19):

| | Question | Owyn |
|---|---|---|
| 1 | How should the body be built? | MPFB2 body wrapped to his scan: yes |
| 2 | What does he wear first? | Plain crew-neck T-shirt, dark blue |
| 3 | Does the default view get wider? | Close on phones. He chooses for the desktop after seeing both |
| 4 | Is your real build published in a public file? | Yes, clothed, after he approves it |
| 5 | Do the paintings need hands? | Bust first, hands later; hands are wanted |
| 6 | Whose gestures? | His own |
| 7 | Is the project commercial in any way (tickets, sponsors, sale of the piece)? | No. The material chosen here would allow it anyway |
| 8 | Start now with the hoodie scans or wait? | Start now |

## 14. Phases

| Phase | Result | Beads | Needs |
|---|---|---|---|
| 0. Head's neck edge | jaw keys no longer move the ring | owyn-wkk.14 | nothing |
| 1. Joint test | generic clay body with the two scans' shoulder width, skeleton, neck that bends without a gap, bake and shadow unchanged on the face, frame times including a phone | owyn-wkk.15 | phase 0 |
| 2. His body | wrapped body and T-shirt, neck colour, LODs, checks; review | owyn-wkk.1, owyn-wkk.17 (checks) | phase 1, the scan (owyn-wkk.13) |
| 2b. Framing | `camera` field in presets, `bust` option, painting framing | owyn-wkk.16 | phase 1 |
| 3. Life | breathing, following the head, weight shifts, speech accents, attract mode; review | owyn-wkk.11 | phase 1; tuned again on phase 2 |
| 4. Arms, hands, gestures | hands at rest, then clips from his video | owyn-wkk.18 | phases 2 and 3, the video |
| Later | wardrobe, costumes | owyn-wkk.3 | phase 2 |

**Phase 1 decides the design.** If the skinned neck doesn't work with the beard and light bake, the fallback is a head whose neck ends under the beard line,
with the whole visible neck belonging to the body. That means a new head build and a seam closer to the face.

**Main risks:** a visible line at the neck in some light; a head that looks pasted on because the torso reacts late or not at all; a phone
that can't carry it. Phases 1 and 3 test these before the detailed work.

## 15. Phase 1 as built

The "Upper body" setting is on by default in every scene (Owyn, 2026-12-27; before that only in modelled rooms);
`?body=0` or the setting turns it off. It hangs `body-owyn-a4` under whichever head is shown.
It needs `body.glb` in `public/models/`; without it the page looks as before. The code is `src/body.ts`, described in
[client.md](../architecture/client.md#body-srcbodyts).

**Building it**

1. `tools/blender/body_base.py` in an empty Blender file with the MPFB2 extension enabled (disable it again afterwards): the generic body with
   the head's settings, arms hanging, cut where the head was cut. Writes `source/body-owyn-base.npz`. Needed once.
2. `tools/blender/body_build.py <share root>` on the Mac (`realism-py` environment, a few seconds): fits it to the head's edge, brings the
   shoulders down, sets their width, makes shirt, collar band, bones and weights, writes `export/models/body-owyn-a4.raw.glb`.
3. `gltf-transform optimize` with the head's flags (`owyn-export` skill), then copy to `body.glb` in `public/models/`.
4. `npx tsx tools/body/check.ts [head.glb] [body.glb]` for the numbers below; `npx tsx tools/body/shots.ts <dev server> <folder>` for clay pictures.

**Phase 0.** `tools/blender/neck_ring.py` is the last step of a head build: it fades every key to nothing over 25 mm at the neck's edge. On b14
(`head-owyn-b14n` on the share) the edge moves 0.00 mm in every key, before 6.9, and the lip-sync evaluation is the same line for line. The client
does the same at load when the body is on, so heads built without that step, like today's live one, fit too.

**Results**, the same on the live head (b12's file) and b14, all 84 keys at full weight in eight head poses up to 25° of turn with 15° of nod:

| | result | limit |
|---|---|---|
| Gap at the edge | 0.0000 mm | 0.05 |
| Face, beard, hair and eyes against the rigid head of today | 0.0000 mm; the close-up picture is the same pixel for pixel down to the neck | 0.05 |
| Points of the head that bend | 208 of 9,120, none with beard shell. With the neckline setting at its lowest, 3 beard hairs stand on them | |
| Neck size at the edge | 2.2 % narrower at worst, about 4 % of the cross-section | 8 % |
| Neck skin through the shirt | none | none |
| Stretch of the neck's mesh edges, 1st to 99th percentile | x0.70 to x1.56, nothing folds over | |
| Shirt width at 270 / 320 below the eyes | 437 / 472 | 430 / 470, 3 % |
| Size | 53 KB, 6,000 triangles, 9 bones | 600 KB, 12,000 |

Frame time on the dev Mac at 390x844@2x, clay skin, 6 alternating runs each, median (another job was using the machine): high 9.3 to 9.9 ms, mid
8.3 to 8.8 ms, so 0.5-0.6 ms more. The limit is 0.7.

**Phone check** (nobody has measured a phone yet; Owyn's has to hold 45 fps). `body.glb` in `public/models/` must be in the checkout. On the Mac:
`npx vite --host`; it prints a "Network" address. On the phone, on the same Wi-Fi, open it with `/?debug=1&tier=mid&body=0` and then with
`/?debug=1&tier=mid`. After half a minute each, read `fps` in the overlay. The first must say `body off`, the second `body on`. The microphone doesn't work on
this address; that doesn't matter here.

**The design holds, so the fallback isn't needed.** What differs from the plan above:

- **Which points bend** is worked out at load instead of being stored: every head point above 90 mm below the eyes, or touching the beard, is fixed to
  the head bone; the skin under the collar to the chest; the points between get an even spread over head and body as one surface. So the beard needs no
  change (`RootMorph` stays as it is) and any head with the 54-point edge fits.
- **Nine bones** already, because MPFB2's weights for collarbones and upper arms come for free. Nothing moves them yet.
- **The head bone is today's pivot.** Phase 3 can hang the pivot from the chest.
- **The shadow covers what is framed** (owyn-v1z; at first it was fitted to the head, which left a hard edge on the outer
  shoulder under side lights). The face's texels grow from about 0.5 to 0.8 mm in `bust` on the 1024² map. See
  [client](../architecture/client.md#body-srcbodyts).
- The body is the generic one. Fitted by its neck edge alone it stood far too high at the shoulders (above the chin) and
  wide in the neck, so `body_build.py` brings the shoulders down to a man's line (`SHOULDER`), flattens the upper back
  (`NAPE`) and narrows the neck's base (`NECK_HALF`), leaving the edge where the head has it (owyn-wkk.51). The widths are
  the scans' hoodie less a guess at its bulk. Neck girth, slope and chest aren't his yet; his scan replaces all this.
- Not done yet: folds, breathing keys, collar with long hair (its shoulder shape is separate from the body).

### Levels of detail

`src/lod.ts` makes them in the browser with meshoptimizer's simplifier, when a tier first needs one: new triangles over the same
vertices, so weights, normals and colours stay, and any rebuilt body or garment has them without a build step or a download.

| | mid | low |
|---|---|---|
| Triangles kept at best / surface moved at most | 60 % / 1.5 face mm | 25 % / 6 face mm |
| Body and T-shirt (7,450 on high) | 6,100 | 3,800 |

Open edges (the neck's ring, hems, cuffs) and the T-shirt's neck band stay whole. The band is why low misses the 3,000 of
[section 9](#9-budgets): without it the collar turned into facets. The hands keep their own three meshes; `_hi` trousers are
never thinned and `_lo` ones only on low. Garments are thinned the same way; hats and glasses are not.

## 16. Arms and hands, as built

owyn-wkk.27 (Owyn, 2026-12-28: model the hands and animate them; he talks with his hands). On the **generic** MPFB2 body,
so the shape and length of his arms and hands aren't his yet.

- **Shape:** `tools/blender/body_base.py` keeps the arms whole and the trunk to the hips (`source/body-owyn-base2.npz`; it
  works in a Blender scene of its own). `body_build.py` with `body_arms.py` makes `body-owyn-a4`: the shirt to 680 face mm
  below the eyes, and the hands with forearms as separate meshes. Nails (raised, in a groove, paler at root and edge), knuckle
  and flexion creases, warmer tips and palms are computed from the finger joints, as small shifts of the surface and a colour
  multiplier over the neck's skin colour. No photo of him is read.
- **Rig:** 45 bones, MPFB's weights: forearm, wrist twist, hand and three per finger on each side.
- **Size:** 212 KB for the whole body file (budget 600 + 900). Arms and hands in triangles: about 10,000 high, 5,000 mid,
  3,100 low. The low tier keeps the finger bones (the plan said none). One file, so the arms are downloaded with every body,
  not only when a wider framing shows them.
- **Movement:** not the clips of him that [section 8](#gestures-and-hands-phase-4) plans, which wait for his video. Instead
  rules on the reply's sounds and words, with a library of hand-made poses
  ([client](../architecture/client.md#arms-hands-and-gestures-srcarmsts-srcgesturets)). The clips can later replace the poses.
- **Not done:** shape and lengths from his scan and hand photos; no table or other furniture to avoid; phone frame rate unmeasured.

**Refitting to him.** Needed: the body scan of [section 11](#11-capture-instructions) with the arms 15-20 cm from the trunk,
plus, for each hand, photos flat (palm and back), and a hand length and palm width by tape. Then: (1) wrap the arm vertices to
the scan and move the arm and finger joints to his lengths in `body_build.py` (the client reads joints from the file, so
nothing changes there); (2) set nail length and crease places from the photos in `body_arms.py`; (3) rebuild the body and
the [wardrobe](wardrobe.md#a-new-head-or-body), and look at `tools/body/gestures.ts`. Gesture clips tracked from his video
(section 8) replace the hand-made poses.

**Armpits** (owyn-wkk.57): with the arms held further out, the shirt's weights are evened out below the shoulder when the body is
joined to the head (`src/body.ts`, `evenArmpits`), and garments are weighted from the result.

## 17. Legs and feet, as built

owyn-wkk.52 (Owyn: "can I get legs and feet and pants/etc that go with each outfit"). Still the **generic** body.

- **The form:** `tools/blender/body_base.py` with `PART = "legs"` keeps the MPFB2 body below 1.12 m, feet and all, without
  arms (`source/body-owyn-legs.npz` on the share). `tools/blender/legs_build.py <share root>` (on the Mac, seconds) places it with
  the head's edge and shoulder widening exactly as `body_build.py` places the trunk, swings the generic body's spread legs in until
  the ankles are 128 face mm either side of the middle, turns the toes out 6 degrees, and writes `tools/wardrobe/legs-form.glb`
  with nine bones (hips; thigh, shin, foot and toe each side). They are part of the body's skeleton
  ([section 18](#18-rig-and-shoulders-in-motion-as-built)).
- **Never shown.** Every outfit has trousers and shoes, so the form is only what they are drafted on
  ([wardrobe](wardrobe.md#below-the-waist)); the page downloads no legs of skin. The soles' underside is about 1,646 face mm
  below the eyes: the floor.
- **Standing** (`src/legs.ts`: `Stance`; reworked after Owyn's review, owyn-wkk.57): every 4 to 9 s his weight moves to one
  leg, or back to both, over 1.5 s: the hips go up to 58 mm sideways, tip and turn about 5 degrees, and drop as the knees give. Sometimes
  the free leg rests on the ball of its foot. Every 6 to 14 s that foot takes a small step (heel first off the floor, then
  lifted and set down), out to about 85 mm wider, a little forward or back, turned out up to 17 degrees. While he talks it all
  comes about half again as often. Two-bone IK keeps a planted foot exactly where it is, and lowers the hips if a leg would have
  to stretch. The trunk counters it ([section 19](#19-the-trunk-in-motion-as-built)). Reduced motion
  and posed tests stand still.
- **Contact shadow:** a soft blob under each shoe (it follows the foot, fading when lifted) and a fainter one round both; the floor takes no cast shadow (he casts on himself,
  [section 15](#15-phase-1-as-built)).
- **Budget:** trousers about 16,000 to 21,000 triangles on the high tier and 4,000 to 8,000 on mid and low (`*_hi`, `*_lo`),
  shoes about 5,500 for all tiers; 130 to 210 KB for one outfit's lower pieces, fetched only when the framing is wider than
  head and shoulders.

**Refitting to him.** With the body scan of [section 11](#11-capture-instructions) taken head to foot: wrap the form to the scan in
`legs_build.py` (or take his leg lengths and girths there), run it, then `npx tsx tools/wardrobe/build.ts`. Trousers, stockings and
shoes are drafted from the form's surface and joints.

## 18. Rig and shoulders in motion, as built

owyn-wkk.62 (Owyn: the shoulders look fine, but how they move with the arms does not; hands a little large; a skeleton that
animation libraries fit). The rest shape of neck and shoulders is unchanged.

- **Skeleton:** one tree from `mixamorig:Hips`, with Mixamo's names, hierarchy and fingers (`src/rig.ts`,
  [client](../architecture/client.md#motion-from-clips-srcmotionts-srcclipsts-srcrigts)). The rest pose stays as modelled (arms
  hanging slightly out), not a T-pose; the retargeter allows for the difference. Two extra bones per side,
  `ForeArmTwist` and `ArmHelper`, carry no animation of their own.
- **Shoulder girdle:** the collarbone rises by a third of the arm's angle beyond 30 degrees from hanging, and comes a little
  forward with a reaching arm (scapulohumeral rhythm, about 2:1 arm to shoulder blade: Inman, Saunders and Abbott, *J Bone
  Joint Surg* 26, 1944).
- **Weights** (`shoulderWeights`, `src/body.ts`): near the joint the upper arm's weight goes to the helper bone, which turns
  half as far; then shoulders, trapezius and armpits are evened out over the mesh. Garments are weighted from the result.
- **Measured** (`npx tsx tools/body/shoulder.ts`, every gesture, face mm; held by `tools/wardrobe/shoulder.test.ts`):

  | Worst over all gestures | Before | After |
  | --- | --- | --- |
  | Shoulder line falls below rest | 52 | 19 |
  | Sharpest new bend of the line, per 8 mm | 85 | 72 (counting); 35 otherwise |
  | Edge stretch | 3.2× | 2.7× |

  The shrug squeezed one spot harder than before (4.5× against 3.0×; 3.1× since [section 19](#19-the-trunk-in-motion-as-built), which stretches it slightly more, 2.9×). Garments split the upper arm's weight with the helper
  by their own height, as the arm under them does, or it shows through (`tools/wardrobe/build.test.ts`).
- **Hands:** the generic hand is scaled to 0.92 about the wrist: length about 0.105 of the height, against 0.108 in Drillis
  and Contini's segment tables (*Body Segment Parameters*, 1966; in Winter, *Biomechanics and Motor Control of Human
  Movement*, figure 4.1).

## 19. The trunk in motion, as built

owyn-wkk.66 (Owyn: too rigid, the whole body must move). Why, and what other rigs do: [comparison](body-rig-comparison.md).

- **Spine** (`src/torso.ts`, `TorsoRig`): the chest is given an attitude against the floor; the three spine bones share the way there from
  the hips' (20, 65 and 100 %), so the hem stays with the hips. The head goes where the chest carries it, keeps facing the
  visitor and tips along by a third; the neck bends between the two (`poseNeck`, `src/body.ts`).
- **What moves it** (`TrunkLife`): each breath lifts the chest and shoulders; every 6 to 14 s he settles another way (up to
  8 degrees of turn, 3 of tilt, each shoulder by itself); slow drift in between; the chest tips and turns against the hips when his
  weight shifts; it follows a quarter of the head's turn; and a gesturing hand brings its shoulder forward. All through one damped
  spring slower than the hips, so they lead. The chest never goes more than 25 degrees from straight ahead, what the neck is tested to.
- **Planted poses** shift their weight too, without stepping (`Stance.lean`); seated ones keep the pelvis on the seat.
- **Hands stay where they belong:** each place in `config/poses.json` says what it is `on`: the `set` (chair, desk), his `hips` (pocket),
  `loose` (hanging, half with the hips), else the chest (`anchored`, `src/arms.ts`).
- **Weights:** the pelvis's flesh goes with the lowest spine bone, not the chest (`body_build.py`, `body-owyn-a4`), and the muscle
  between neck and shoulder with the collarbone (`GIRDLE`, `src/body.ts`). The shrug's worst squeeze went from 4.5 to 3.1 times.
- **Clothes over the belt** go with the hips, not the spine ([wardrobe](wardrobe.md#below-the-waist)).
- **Close-up:** half as much, breathing included. Reduced motion and posed tests: the pose alone.
- **Checked:** `tools/body/check.ts` with the chest bent (no gap at the neck, nothing through the shirt), the suit's layers and
  the hem at the ends of the range (`tools/wardrobe/build.test.ts`), `src/torso.test.ts`.
- **Videos:** `npx tsx tools/body/idle.ts <dev server> <folder> <scene ...>`; seeded, so two builds compare.

## 20. Shoulders and trunk going with the arms, as built

owyn-wkk.67 (Owyn, round 4: shoulders still too rigid when the arms move; the whole body should flow more).

- **The clips move the whole body** ([motion from clips](../architecture/client.md#motion-from-clips-srcmotionts-srcclipsts-srcrigts)):
  pelvis, spine and collarbones, silent and talking. The rules of section 19 are added to it.
- **Each arm takes its shoulder along** (`REACH`, `src/torso.ts`), on top of the collarbone's rise with the arm: a hand
  reaching forward brings its shoulder up to 10 degrees forward and turns the chest 10 degrees after it, a raised one lifts it
  6 degrees more, hands out wide draw both back and open the chest. The shoulder starts sooner than the chest, and the pelvis
  goes 30 % of the way when he stands.
- **Stressed syllables** dip the chest and shoulders by about 1.5 degrees.
- **Between gestures** more drift, and another way of sitting or standing every 5 to 11 s.
- A hand resting on a prop moves nothing by itself; the shoulder moves over it.
