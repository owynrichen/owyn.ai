# Scene poses and props: options

Last reviewed: 2026-12-30

Options for owyn-wkk.63. Owyn approved the recommended pose per room (owyn-ed9, 2026-12-28); they are being built in the
order below. **Built:** the [pose system](../architecture/client.md#scene-poses-srcposets-configposesjson), all seven, each awaiting Owyn's review. Contact props are code (`src/props.ts`, `src/regalia.ts`) and a few downloaded models (`public/scenes/props/`); the far drum and throne were taken out of
the `bridge` and `royal` bakes. In `bust` no prop is drawn, so the bridge's close-up keeps the firelight without the fire. Owyn: "each scene needs the body to be posed in a certain way so they
don't look so rigid at full scale but still work when up-close or at the scale." Today every room has the same stance: he
stands, shifting his weight ([body spec](body-spec.md#17-legs-and-feet-as-built)). Owyn picks per room
([questions](#questions-for-owyn)); the picks become build beads, after the Mixamo-compatible rig (owyn-wkk.62).

## Props and contact points (as built, owyn-wkk.68)

**Royal and studio redressed (owyn-wkk.71, .72, 2026-12-29):**

- **Royal:** the throne is set with jewels and more gilt work. He and it stand on a two-step dais carpeted in crimson velvet
  (`dais`; the pose's `lift` puts the set's floor 0.24 m lower, so his feet and the hand on the throne's knob are unchanged).
  `regalia` adds blue velvet over the far arm, folded velvet with ermine, two cushions, the crown, orb and sceptre. A golden
  retriever (`dog`) sits at the throne's foot: it breathes, looks about and now and then sweeps its tail (still with reduced
  motion). Its sit is posed from the download's standing rig by `tools/blender/props_import.py`.
- **Music studio:** `desk` is a wooden studio desk with a 12-channel mixing console (turned a little to the viewer), a padded
  armrest along his side, two near-field monitors and headphones. `contact.handL` and `contact.elbowL` are on the armrest,
  where they were; `contact.fader` is now over the console's near corner.
- **Budget:** royal props about 20,000 triangles for the dog (one draw, 0.95 MB with its textures) and under 60,000 in under
  30 draws for the rest, built in code; the console 14,000 (one draw, 0.5 MB). Both files are fetched only in their room.
  Still meshes of a prop are joined by material (`weld`), so both rooms draw in fewer calls than before (royal 371 to 120,
  studio 183 to 84 at `full`, high).

Changes from Owyn's earlier feedback:

From 2026-12-28 (props only; whole-body poses are redone in owyn-wkk.67):

- **Rembrandt:** the palette is fitted to the hand every frame (`paletteFit`, `src/props.ts`): it lies over the fingers,
  which carry it from underneath, with the thumb up through its hole. The brush runs through the hollow of the closed
  hand. A prop's `grip` fixes its hand's finger curls, so both stay held while the arm gestures.
- **Royal:** a throne (tall carved gilt back, tufted velvet, crown crest, finials, clawed feet) replaces the chair; his
  hand goes on the knob at the front of the near arm.
- **Music studio:** a padded rest along his side of the desk, with the knobs moved past it; the desk hand lies flat,
  its lowest finger above the knobs (`tools/body/contacts.ts` prints `lowestL`: keep it 9 mm above what is under it).
- **Bridge:** the drum is further from him and more to his side, so the hands are short of the flames.
- **Hangar:** Bessie sits on her wheels and he leans nearer the root: the wing under his elbow is about 0.2 m lower.
- **Study:** named resting places on the armrests.

Contact points are empties named `contact.<name>` in a prop, +y pointing out of the surface; L and R are his.
`contactsOf` (or `avatar.contacts()`, `window.__owynContacts()` with `?debug=1`) gives them in metres on the pose's floor,
and `npx tsx tools/body/contacts.ts <dev server> <scene ...>` prints them next to where his arm joints end up.

| Prop | Contacts |
| --- | --- |
| `throne` | `handR` (the knob), `armL`, `armR`, `seat` |
| `armchair` | `elbowL`, `elbowR`, `handL`, `handR`, `seat` |
| `desk` | `handL`, `elbowL`, `fader` |
| `stool` | `seat` |
| `drum` | `warmL`, `warmR` (places in the air to hold the hands) |
| `plane` | `elbowL` (the wing's upper skin) |
| `palette` | `thumbHole` |

A contact is the surface: a wrist goes about 20 mm out along its normal, an elbow about 40 mm. A hand place in
`config/poses.json` names its `contact` (and `lean` for the elbow) and counts from there.

## The poses (as built, owyn-wkk.67)

Every pose stands on Quaternius's clips ([motion from clips](../architecture/client.md#motion-from-clips-srcmotionts-srcclipsts-srcrigts)):
`stand` and `talk` standing, `sit` and `sit-talk` seated. The rest is adjusted from there in `config/poses.json`:

| Scene | From the clip | Set by hand on top |
| --- | --- | --- |
| default | trunk, arms, feet | clasped hands and a hand at the pocket as other rests |
| circus | trunk, livelier (`size` 2.2) | showman's feet, fists on the hips, open arms, bounce |
| study | trunk, the talking hands | reclined against the back, right knee over the left with the foot hanging (hips tipped and turned a little), both forearms on the armrests, fingers hanging over their ends (`drape`) |
| musicstudio | trunk slumped, the talking hand | leaning on the heel of the hand on the desk's rest, fingers let down over its edge (`edge`), the other laid along his thigh (`lay`), its elbow bent and free (`follow`) |
| hangar | trunk, the free arm | leaning back and to his left with the elbow on the wing, ankles crossed, the front foot on its toes |
| royal | trunk | leaning onto the hand on the throne's knob, the other fist on his hip, one foot forward |
| bridge | trunk stooped | palms to the fire, short of the drum; rubbing them near his chest, only when they are together |
| rembrandt | trunk | palette held, the brush at rest, dabbing at the canvas or low |

Which way he holds his hands: `__owynGestures.way = 1` with `?debug=1`. To pose live: `__owynStance({...})` takes an entry.

### Checks

`src/test/scene-poses.test.ts` runs every scene's pose on the real body, clothes and props for half a minute of page time, silent
and talking, with no browser (`src/test/stage.ts`; about 45 s in all). It fails when:

| Check | Limit |
| --- | --- |
| one leg is in the other (below the crotch) | 12 face mm: cloth and flesh give that much. Thigh into thigh in the study, where a knee lies over a knee, 40. The clown's balloon trousers are exempt |
| belt, buckle or waistband comes through the shirt or jacket | 1 % of its front; sitting, belt and buckle only. Every belted outfit is also run standing and on the stool |
| a resting hand (study, music studio) hovers over its place or sinks into it | 6 face mm |
| a wrist or elbow jumps from one frame to the next | 10 face mm |

It doesn't check legs against furniture, or hands against clothes while gesturing. The measures are in `tools/body/clash.ts`.

## Recommendations

| Room | Recommended pose | Effort | Cheaper fallback |
| --- | --- | --- | --- |
| plain / default | [relaxed standing](#plain--default), with more idle variety | S | today's |
| `musicstudio` | [on a stool beside the mixing desk, one forearm on it](#music-studio) | M | standing at the mic |
| `study` | [seated in a leather armchair](#study) | L (first seated pose) | perched on a desk edge |
| `hangar` | [leaning back on Bessie's wing](#hangar-with-n563vw-bessie) | L | standing, plane where it is |
| `bridge` | [standing, warming his hands at the drum](#bridge) | M | sitting on a crate |
| `rembrandt` | [painter at the easel, palette and brush](#rembrandt) | M | seated at the table |
| `royal` | [standing state portrait, hand on the chair back](#royal) | M | the same without the hand contact |
| `circus` | [showman's stance](#circus) | S | today's |

Effort is relative: **S** pose values and idle tuning only; **M** also one or two simple props with a hand or hip on
them; **L** also new machinery (sitting, or a large model moved in front of the room).

Suggested build order: pose system with plain and circus, then bridge and royal (standing contacts), then study (sitting),
then music studio and Rembrandt, and the hangar last.

## What limits every pose

- **The room is a blurred backdrop.** `roomview.ts` draws it and uses the picture as the background, so nothing in it can be
  in front of him or be touched. A chair, desk, wing or drum he touches is a **contact prop**: its own GLB, drawn sharp with
  him, lit by the preset's lights, and removed from the room's bake. Its contact shadow is a soft blob, as under his shoes.
- **`bust` (the default) shows the face and very little else.** A pose reads there only as a head tilt, the line of the
  shoulders and the light. No prop below the chin shows. `waist` reaches 655 mm below the eyes (hands, table, armrests);
  `full` shows the legs and seat ([framing](../architecture/client.md#framing)).
- **The eyes stay at the origin.** A pose never moves the camera: it says how high the eyes are above the floor, and the set
  and props move to suit (the page already does this for standing). Gaze and lip-sync don't change.
- **Seated already fits the sets.** Their floor is 1.15 m below the eyes, a seated man's eye height. Standing is 1.64 m.
- **Scale.** Heights below are in scene metres, about 0.9 of real ones, because the head is built about 10 % smaller than he
  is ([body spec](body-spec.md#2-what-we-have-measured)). Props are modelled at the same scale. All are first values to
  tune on clay.
- **Body turn at most about 25°** from the camera, shared by hips, spine and neck: the neck is tested to 25° of head turn.

## Options per room

"Free" hands talk with the [gesture layer](../architecture/client.md#arms-hands-and-gestures-srcarmsts-srcgesturets);
"held" ones are placed on a prop by IK. A held hand may leave for one gesture and come back.

### Plain / default

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Relaxed standing** (recommended) | level shoulders, slight tilt / hands clasped, hanging or one thumb in a pocket / weight on one leg | both free | none | S | trouser pocket needs a matched hand place, else clips |
| B. Perched on a plain stool | a little lower at the shoulders / forearm on a thigh / one foot on the rung | both free | stool, seat 0.62 | M | needs sitting; trousers at the knee |
| C. Arms folded while listening | shoulders forward / folded arms | both free once he talks | none | S | forearms through sleeves and chest; reads as closed |

### Music studio

The room has guitars, a keyboard, a mic, an amp and a shelf, all behind him. There is no desk.

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Stool beside the mixing desk** (recommended): turned 20°, inside forearm on the desk's edge, now and then nudging a fader | shoulder line tipped, head square to you / desk, faders and lamps at the lower side / stool, feet on rung and floor | outer free, inner held, leaving for big gestures | new: console (top 0.70) with a few lit meters; stool (seat 0.62) | M | forearm through the desk's edge as he breathes; faders are small |
| B. Stool with an acoustic guitar on his knee | guitar neck may just enter at the side / guitar fills the lower half / classic player | both held on the guitar; gestures with the right only | new: sharp copy of the room's guitar, strings and strap; stool | L | fingers on strings; hands locked kills the talking with hands; invites "play something" |
| C. Standing at the mic, headphones on | headphones show at once / hand on the stand / full stance | one held on the stand | new near mic (move the room's); headset is in the [wardrobe](wardrobe.md) | S-M | mic must stay below the chin, or it hides the mouth |

### Study

The room has a bookcase, a window, a side table with a lamp and a lounge chair about 2.3 m back. No desk.

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Leather armchair** (recommended): settled back, forearms on the arms, sometimes one ankle on the other knee; leans forward to listen | the chair's high back frames the shoulders / hands on arms or steepled / whole chair, legs | both free (rest on the arms) | new: armchair (seat 0.41, arms 0.58, back to shoulder height); move or drop the far lounge chair | L | first seated pose: trousers at hip and knee, the suit coat's skirt through the seat and thighs |
| B. Perched on a desk edge, one foot down | slight lean, shoulders uneven / desk edge at the hip / easy lecturer | one rests on the edge, or both free | new: desk (edge 0.68) | M | coat hem against the desktop |
| C. Standing by the bookcase with an open book | head tilt / book and both hands / standing | one held by the book | new: book; a sharp shelf edge if he leans on it | M | the book hides gestures; page poses look stiff |

### Hangar with N563VW ("Bessie")

The plane is baked 18 m back. From [its model](plane.md), the wing stands about 0.7 m high at the root and 1.2 m at the
tip; the propeller's hub is about 1.35 m, the blade 1.04 m long.

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Leaning back on the wing** (recommended): ahead of the leading edge, elbow back on it about 3.5 m out, ankles crossed | wing edge and tip tank run behind the shoulder, tilted shoulder line / elbow on the wing / man and plane | outer free, inner held by the elbow | the whole plane as a sharp foreground model, parked beside him; hangar rebaked without it | L | plane 30,000 triangles plus paint, sharp, on phones; its baked look must be matched; the framing sees only part of it |
| B. Standing by the prop, a hand on the spinner or a blade | blade crosses behind the shoulder / hand on spinner / nose and man | one held | same moved plane | L | a blade can cross the face on narrow screens; would a pilot pose with a hand on the prop? |
| C. Plane where it is; he stands, thumbs in jacket pockets, glancing back at it now and then | as today plus the glance / pockets / wide pilot stance | both free | none | S | still looks placed in front of a picture |

Sitting on the wing is left out: not something to show a pilot doing to his own aeroplane unless he says so.

### Bridge

The drum is 0.93 m high and 1.5 m back; the fire, its light and heat shimmer are drawn into the room's picture.

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Standing at the drum, warming his hands** (recommended): body turned 20° to it, face to you; rubs them together | firelight stronger on one side, hunched shoulders / hands over the flames at waist / standing at the fire | both over the fire, free to talk, back afterwards | drum moved to beside and slightly ahead of him, as a sharp prop; flames drawn with it | M | the fire effect moves to the sharp pass; hands must stay above the rim; keep the scarf out of the flame |
| B. On an upturned crate, elbows on knees, hands to the fire | head forward and lower, looks up to you / hunched over clasped hands / crate and boots | both free from the knees | sharp crate (seat 0.40) and drum | L | elbows on moving knees; the field jacket folding |
| C. Sitting on the bedroll against the boxes | tired, head tipped back / knees in front of chest / low, long legs | both free | sharp bedroll and boxes | L | knees hide the body in waist; worst case for trousers |

### Rembrandt

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Painter at the easel** (recommended): three-quarter, palette on the left forearm, brush in the right; dabs, steps back, looks to you | beret, head turned from the body / palette and brush / easel to one side, back of canvas | palette hand held; brush hand free, brush and all | new: easel, canvas, palette, brush, maulstick (optional) | M | brush near the face; easel must not cover him on a phone |
| B. Seated at the table, elbow by the candle, other hand in lap (the sitter) | strong side light on a turned head: the best bust of all / table edge, both hands / chair and table | one held by the elbow | sharp table (top 0.74, move the room's), chair | L | sitting; candle flame is baked, so it moves with the table |
| C. Standing three-quarter, hand on chest | turned shoulders / the hand / dark, little to see below | one on chest, both free to talk | none | S | hand on chest through the doublet |

### Royal

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Standing state portrait** (recommended): weight on the back leg, one foot forward, right hand on the chair back, left fist on the hip | chin a little up, mantle's line / hand on the hip and the chair / the classic full length | right held, left free (returns to the hip) | sharp carved chair (the room's, moved to his side) | M | mantle against the raised arm; the front foot needs the new stance values |
| B. On the throne, forearms on its arms, one foot forward | throne back behind the wig / hands on the arms / enthroned | both free from the arms | sharp throne (seat 0.54) with arms, on a step | L | worst garments: mantle and coat skirts through seat and back |
| C. Orb and sceptre | little change / both hands full | both held | new: orb, sceptre | M | no talking hands; a joke that wears off |

### Circus

He wears the clown outfit, huge shoes and all. A ringmaster's coat and top hat would be a new outfit.

| Option | bust / waist / full | Hands | Props | Effort | Risks |
| --- | --- | --- | --- | --- | --- |
| **A. Showman** (recommended): wide stance, chest out, bouncing on his heels, big sweeping gestures, a bow after a honk | livelier head and shoulders / arms wide / toes out, big shoes | both free, larger than usual | none | S | hands leave a phone's frame; the ruff |
| B. On the painted tub, big shoes splayed, chin on fist when thinking | head on the fist / elbows on knees / a sad-clown picture | both free | sharp tub | L | chin on fist hides the mouth: only while silent |
| C. Ringmaster with a cane | top hat, high collar / cane hand / full dress | cane hand held | new outfit, hat, cane | L | costume work outweighs the pose |

## Not rigid: idle life and transitions

| Layer | Standing | Seated or leaning | When |
| --- | --- | --- | --- |
| Breathing | built (head and face); add chest and shoulders (body spec section 7) | the same, a little slower seated | always |
| Weight | built: shifts and small steps | slides in the seat, re-crosses ankles, moves the elbow | every 15-40 s |
| Fidgets | adjust a cuff, roll a shoulder, thumb in pocket | drum fingers on the arm, smooth a trouser leg | at most one in 30 s, silent or listening |
| Scene business | warm hands, flourish | dab at canvas, nudge a fader, glance at the plane | idle and attract mode |
| Attention | torso turns up to 10° to the visitor after the head | leans forward 5-8° while listening | with the conversation state |

- **Never** a hand above the chin while speaking, a prop in front of the mouth, or a look away during the visitor's words.
  A fidget stops within 0.3 s when someone speaks.
- **Reduced motion:** base pose and small breathing only. Tests freeze it.
- **Changing room** (voice or settings): fade, swap set, props and pose together. No walking between rooms.
- **Sit down and stand up** in view is not needed for the options above. Later, as a treat: in the kiosk he stands, or sits
  forward, when someone walks up. That needs a transition clip and coat handling, so it is its own bead.

## Where movement comes from

| Source | For | Note |
| --- | --- | --- |
| **Pose values by hand** (our own) and the procedural layers | all base poses, idle, contacts | **start here**; small files, adjustable live |
| Clips of Owyn (video, hands visible) | gestures and fidgets that look like him | best, later ([body spec](body-spec.md#gestures-and-hands-phase-4)) |
| Mixamo (idle, sitting idle, sitting talking, stand/sit transitions, leaning) | base loops and transitions | the body spec ruled it out: raw files may not be passed on, and a public GLB comes close. The new rig makes it easy to retarget, not to publish: decide first (question 8) |
| CMU motion library | fallback base loops | free to use in products |

## Architecture

```mermaid
flowchart TB
  S[room or scene preset] --> P[pose entry: config/poses.json]
  F[framing] --> P
  P --> B[1 base pose or looping clip: hips, spine, legs, resting arms]
  B --> A[2 additive: breathing, weight, fidgets]
  A --> C[3 contacts: pelvis pinned to the seat, IK for hands and feet on the prop's points]
  C --> G[4 gestures on the free hands]
  G --> H[5 head and gaze, last]
  P --> R[props GLB with contact points] --> C
```

- **Pose entry** (data, one per room, like `config/rooms.json`): base pose or clip, eye height above the floor, body turn,
  props, and per limb `free`, `resting` (may leave to gesture) or `held`. An unknown or failed pose falls back to standing.
- **Contacts** are named empties in the prop's GLB (`contact.seat`, `contact.handL`, `contact.elbowR`, `contact.footL`), so
  moving a prop moves the pose. Arm IK exists (`src/arms.ts`) and leg IK too (`src/legs.ts`); new: pelvis pinning, an elbow
  target, and keeping hands off props (today only off the trunk and each other).
- **Gestures** already pose each hand separately; they need a per-hand mask, a one-handed version of each two-handed
  gesture, and a gesture scale (small seated, big in the circus).
- **Per framing:** `bust` runs only spine, shoulders and head, and loads no prop unless it shows (a chair back); `waist`
  adds hands and table-height props; `knees` and `full` add legs and the rest. One pose, not three.
- **No protocol or server change.** A `pose` setting (debug) would go in the settings registry; the scene editor gets a
  pose picker and prop offsets.
- **Garments** need their own work for sitting: hip and knee weights, a vent or fold for coat skirts, the mantle. The wig and
  long hair don't collide with chair backs, so backs stay behind and below them. The build's tests (`tools/wardrobe/pose.ts`,
  `through.ts`) should run every scene pose, including seated ones.
- **Budget** per room's props: about 8,000 triangles and 200 KB (the plane is the exception), fetched only when shown, and a
  phone's frame rate checked before the next room.

## Kiosk

- **Life size decides a lot.** A 65-inch display on its side (about 81 x 144 cm) holds a **seated** man head to floor at
  life size; a standing one needs about 98 inches, or a `knees` crop. So seated or cropped poses suit the installation.
- Life size is the framing times about 1.11 (the build's scale), set per installation (owyn-wkk.22).
- The floor line should meet the display's lower edge, or the furniture floats.
- A visitor stands above a seated Owyn: the screen camera and his gaze handle it (he looks up slightly). Check on site.
- Runs for hours: fidgets and scene business need enough variants and random timing that no loop shows.
- In a [window or frame](body-spec.md#3-framing-how-much-body-each-scene-needs) with head-tracked parallax, sharp props and
  the blurred room move as two layers: keep props and set depths consistent, with no seam between prop and floor.

## Questions for Owyn

1. Study: the leather armchair (A), or the cheaper desk perch first?
2. Hangar: lean on Bessie's wing (A), stand by the prop (B), or leave the plane where it is (C)? Is either contact
   something you would do with her?
3. Music studio: beside the mixing desk, or with a guitar (and do you want to be seen playing)?
4. Bridge: standing at the fire, or sitting on a crate?
5. Rembrandt: the painter, or the sitter at the table?
6. Royal: standing with a hand on the chair, or on the throne?
7. Circus: clown showman, or a ringmaster outfit later?
8. Animation: our own poses only, or should someone read Mixamo's current terms so its clips can be used?
9. Kiosk: what display size do you have in mind? It decides how much of the standing poses can be life size.
