# Client settings

Last reviewed: 2027-01-01

<!-- generated from src/settings/registry.ts by `npx tsx scripts/settings-doc.ts`; do not edit by hand -->

Every setting is a URL parameter and a control in the Settings menu (hidden panel > Settings). Precedence: URL
parameter > saved on this device > default ("auto" = the module default, or the server's `/api/config` value).
Visibility: **public** settings show for every visitor; the rest with `?debug=1` or the panel's "Advanced"
switch. **Debug-only** settings take effect only with `?debug=1` or Advanced on; **dev** ones only in dev builds.
See [client.md, Settings](client.md#settings-srcsettings).

## Conversation and voice

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?mic=` | Microphone | `handsfree` / `ptt` / `off` | `handsfree` | live | public | How you talk to Owyn. |
| `?captions=` | Captions | bool | off | live | public | Show what you said and what Owyn answers. |
| `?volume=` | Volume | number 0..1 (step 0.05) | `1` | live | public | Owyn's voice volume. |
| `?drunk=` | Drunk mode | bool | off | live | public | He plays it tipsy: slurred speech, a looser manner, a sway and heavy eyelids. Also "have a drink" (it wears off after a few minutes) and "sober up". |
| `?honk=` | Clown horn | bool | auto | live | public | A honk now and then after one of his jokes. Auto: with the clown outfit. |
| `?honkvolume=` | Horn volume | number 0..1 (step 0.05) | `0.5` | live | public | How loud the clown horn is, under the overall volume. 0 is off. |
| `?vad=` | Speech detector | `silero` / `energy` | auto | live | advanced | Auto: neural unless the server says VAD_NEURAL=0 or on the low tier. |
| `?hangover=` | Hangover | number 100..3000 (step 10, ms) | auto | live | advanced | Silence before your turn ends. Auto: the server value. |
| `?extend=` | Hangover extension | number 0..3000 (step 10, ms) | auto | live | advanced | Extra wait after a trailing-off phrase. |
| `?pause=` | Pause reaction | number 40..1000 (step 10, ms) | auto | live | advanced | Silence before the provisional "heard you" reaction. |
| `?vadprob=` | Speech probability | number 0.05..0.99 (step 0.01) | auto | live | advanced | Neural VAD threshold for speech. |
| `?bargeprob=` | Barge-in probability | number 0.05..0.99 (step 0.01) | auto | live | advanced | Neural VAD threshold for interrupting Owyn. |
| `?bargems=` | Barge-in time | number 0..2000 (step 10, ms) | auto | live | advanced | Speech needed while Owyn talks before he stops. |
| `?lead=` | Player lead | number 0..1000 (step 10, ms) | auto | live | advanced | Audio buffered before playback starts. |

## View

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?styles=` | Style shaders | bool | off | reload | advanced | The feature switch for styles (the painted and filmed looks): off, there are none, by room, voice, menu or URL. On: ?styles=1. |
| `?style=` | Style | `off` / `oil` / `oldmaster` / `silent` / `comic` / `sketch` / `watercolour` / `matrix` / `portrait` / `ink` / `popart` / `vhs` / `pixel` | auto | live | public | A painted or filmed look over the whole picture. Auto: the room's own (brushwork in the Rembrandt corner, old master in the royal portrait). Also "paint me like Rembrandt", "old master style", "normal style". |
| `?stylestrength=` | Style strength | number 0..1 (step 0.05) | auto | live | public | How much of the style is mixed over the picture. Auto: 1. |
| `?oilbrush=` | Painted styles: brush strokes | number 0..1 (step 0.05) | auto | live | public | The strokes of the painted styles: 0 smooth, 1 broad and visible. Auto: the style's own (brushwork 1, old master 0). |
| `?styleguard=` | Style frame guard | bool | on | live | advanced, debug-only | Gives a style up, a step at a time, where frames take too long. Off for measuring and screenshots. |
| `?orbit=` | Orbit | bool | off | live | public | Drag to turn the head under fixed lights; wheel or +/- to zoom, arrows to turn, 0 or double-click to reset. |
| `?spin=` | Spin | number -180..180 (step 1, °/s) | `0` | live | public | Turns the head on its own. 0 is off. |
| `?head=` | Head model | string | `head` | live | public | Which head to show (/models/NAME.glb), from the models this server lists. |
| `?body=` | Upper body | bool | on | reload | advanced | Neck, shoulders and clothes under the head, in every scene. Off (?body=0) shows the head alone, and no outfit. |
| `?framing=` | Framing | `bust` / `waist` / `knees` / `full` / `life` | auto | live | public | How much of him is in the picture. Wider than head and shoulders he talks with his hands. Auto: head and shoulders. |
| `?pose=` | Pose | string | auto | live | advanced | How he stands or sits, when the framing shows him: a name in config/poses.json, or off. Auto: the scene's own. |
| `?clip=` | Animation clip | string | auto | live | advanced | A clip played under his gestures in place of the scene clips: a file in /anims (idle-subtle, idle-talking, or a .fbx you put there). Auto: those of the scene. |
| `?cloth=` | Cloth | bool | on | live | advanced | The loose parts of his clothes (hems, coat skirts, scarf ends) hang, swing and take the wind, and stay off his legs and seat. Wider than head and shoulders; not on the low tier. Turns itself off where frames take too long. |
| `?outfit=` | Outfit | `tshirt` / `casual` / `suit` / `suit-open` / `flight` / `bridge` / `doublet` / `royal` / `clown` | auto | live | public | What he wears; anything but the T-shirt puts the upper body in. Auto: the room's own. |
| `?hat=` | Hat | `none` / `cap` / `headset` / `cap-headset` / `beanie` / `beret` | auto | live | public | A hat or headset; the hair under it is not drawn. Auto: the room's own. |
| `?glasses=` | Glasses | `none` / `aviator` | auto | live | public | Sunglasses that reflect the room. Auto: the room's own. |
| `?wig=` | Wig | `none` / `white` / `grey` / `chestnut` / `black` / `clown` / `clown-red` / `clown-blue` / `clown-green` | auto | live | public | A period or clown wig instead of his own hair. Auto: the room's own. |
| `?facepaint=` | Face paint | number 0..1 (step 0.05) | auto | live | public | A clown's greasepaint. 0 is off. Auto: the outfit's or room's own. |
| `?paintbeard=` | Paint on the beard | number 0..1 (step 0.05) | auto | live | public | The face paint taken onto the beard's tips, so less of it shows dark over the paint. Shows below half face paint; from half up the beard is off. 0 is off. Auto: the outfit's or room's own. |
| `?rednose=` | Red nose | number 0..1 (step 0.05) | auto | live | public | A clown's nose; higher is bigger. 0 is off. Auto: the outfit's or room's own. |
| `?soot=` | Soot and grime | number 0..1 (step 0.05) | auto | live | public | Dirt on his face and neck. 0 is off. Auto: the outfit's or room's own. |
| `?sweat=` | Sweat | number 0..1 (step 0.05) | auto | live | public | A sweaty, oily shine. 0 is off. Auto: the outfit's or room's own. |
| `?greasyhair=` | Greasy hair | number 0..1 (step 0.05) | auto | live | public | Matted, darker hair and beard. 0 is off. Auto: the outfit's or room's own. |
| `?clothesgrime=` | Dirty clothes | number 0..1 (step 0.05) | auto | live | public | Grime on what he wears. 0 is off. Auto: the outfit's or room's own. |
| `?parallax=` | Room parallax | bool | on | live | public | In a room scene the view drifts a little (and toward the pointer), so the room has depth. Off with reduced motion. |
| `?roomlight=` | Room brightness | number 0.2..1.5 (step 0.05) | auto | live | public | How bright the room behind him is (not the light on his face). Auto: 1. |
| `?wind=` | Wind | `off` / `breeze` / `fan` / `custom` | `off` | live | public | Stirs the hair. Off with reduced motion. Strength, direction and gusts below override the preset; moving one while Off switches to Custom. |
| `?windstrength=` | Wind strength | number 0..1.5 (step 0.05) | auto | live | public | 1 = 8 mm at the longest scalp tips. Auto: the preset (breeze 0.3, fan 0.7, custom 0.5). |
| `?winddir=` | Wind from | number -180..180 (step 5, °) | auto | live | public | 0 = from the front (the viewer), 90 = from his left (your right). Click the dial to aim it. Auto: the preset (breeze 35, fan 0, custom 0). |
| `?windgust=` | Gustiness | number 0..1 (step 0.05) | auto | live | public | 0 = steady, 1 = strong gusts and lulls. Auto: the preset (breeze 0.7, fan 0.1, custom 0.4). |
| `?windviz=` `?showwind=` | Show wind | bool | auto | live | public | Draws a fan upwind of the head, streamlines and a strength/direction/gust readout. Auto: on with the debug overlay. |

## Lip-sync

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?expressions=` | Automatic expressions | bool | on | live | advanced | Automatic expression-library reactions; debug expression controls work either way. |
| `?liveliness=` | Liveliness | `calm` / `normal` / `lively` | `normal` | live | public | How strongly and how often his face reacts. Calm: smaller, half as often, no grin. Not remembered between visits. |
| `?lipProfile=` | Way of speaking | `owyn` / `owyn-3` / `owyn-2` / `owyn-1` / `generic` | auto | live | advanced, debug-only | Whose mouth: fitted to how Owyn's own moves, the fit before that, the same without the lip arch and drop, the first fit (same shapes, held and snapped between), or the generic table (A/B). Auto: the server's LIP_PROFILE, else Owyn. |
| `?lipAhead=` | Anticipation | number 0..300 (step 5, ms) | auto | live | advanced, debug-only | How early the mouth moves before the sound. Auto: the server's LIP_* value. |
| `?lipAttack=` | Attack | number 0..500 (step 5, ms) | auto | live | advanced, debug-only | Time to reach a viseme. Auto: the server's LIP_* value. |
| `?lipRelease=` | Release | number 0..500 (step 5, ms) | auto | live | advanced, debug-only | Time to leave a viseme. Auto: the server's LIP_* value. |
| `?lipJaw=` | Jaw | number 0..2 (step 0.05) | auto | live | advanced, debug-only | How far the jaw opens (1 = normal). Auto: the server's LIP_* value. |
| `?lipLips=` | Lips | number 0..2 (step 0.05) | auto | live | advanced, debug-only | How strongly the lips shape (1 = normal). Auto: the server's LIP_* value. |
| `?lipAsym=` | Asymmetry | number 0..0.3 (step 0.01) | auto | live | advanced, debug-only | Left/right imbalance of the lips (0 = symmetric). Auto: the server's LIP_* value. |
| `?lipVary=` | Variation | number 0..0.3 (step 0.01) | auto | live | advanced, debug-only | How much the same sound differs each time. Auto: the server's LIP_* value. |
| `?lipEnv=` | Loudness envelope | number 0..1 (step 0.01) | auto | live | advanced, debug-only | How much loudness opens the mouth. Auto: the server's LIP_* value. |
| `?lipGain=` | Gain | number 0..3 (step 0.05) | auto | live | advanced, debug-only | Overall mouth opening. Auto: the server's LIP_* value. |
| `?lipSmooth=` | Smoothing | number 0..200 (step 5, ms) | auto | live | advanced, debug-only | Morph smoothing. Auto: the server's LIP_* value. |
| `?lipRefine=` | Onset refinement | number 0..150 (step 5, ms) | auto | live | advanced, debug-only | How far a phoneme's start may move to meet the audio (0 = off). Auto: the server's LIP_* value. |
| `?lipProsody=` | Emphasis | number 0..2 (step 0.05) | auto | live | advanced, debug-only | Brow pulses and small nods on stressed syllables (0 = off). Auto: the server's LIP_* value. |
| `?lipLatency=` | Latency | number -200..300 (step 5, ms) | auto | live | advanced, debug-only | Extra audio latency compensation. Auto: the server's LIP_* value. |

## Fillers

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?fillers=` | Short filler after | number 0..5000 (step 50, ms) | auto | live | advanced | "Hmm"-style clip if the reply is late, from the end of speech. 0 turns fillers off. Auto: the server value. |
| `?fillerhint=` | Short filler (slow reply) | number 0..5000 (step 50, ms) | auto | live | advanced | Same, once the server says the reply is slow. |
| `?fillerlong=` | Long filler after | number 0..8000 (step 50, ms) | auto | live | advanced | "Give me a second" clip. |

## Camera and greeting

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?camera=` | Camera on at load | bool | off | reload | advanced | Starts the camera without the panel toggle (the installation). Visitors use the "Camera" switch above. |
| `?mirror=` | Mirror me | bool | off | live | public | He copies your expression and head movement, worked out on this device; nothing is sent or stored. Turns the camera on. Also by voice: "copy me", "stop copying". Not remembered between visits. |
| `?camfov=` | Camera field of view | number 20..150 (step 1, °) | auto | live | advanced | Horizontal FOV of the webcam (60). |
| `?camx=` | Camera x | number -2..2 (step 0.005, m) | auto | live | advanced | Position from the screen centre, + right. Overrides the calibration. |
| `?camy=` | Camera y | number -2..2 (step 0.005, m) | auto | live | advanced | + up (0.12). Overrides the calibration. |
| `?camz=` | Camera z | number -2..2 (step 0.005, m) | auto | live | advanced | + toward the viewer (0). |
| `?camflip=` | Mirror camera image | bool | on | live | advanced | Off if the camera image is already mirrored. |
| `?camface=` | Face width | number 0.08..0.3 (step 0.005, m) | auto | live | advanced | Average face width, for distance (0.16). |
| `?camscale=` | Metres to head units | number 0.1..10 (step 0.1) | auto | reload | advanced | (1) |
| `?camfps=` | Detection rate | number 1..30 (step 1, fps) | auto | reload | advanced | Ceiling (12). |
| `?camscreencm=` | Screen width | number 5..1000 (step 0.5, cm) | auto | reload | advanced | Visible screen width, for gaze geometry. |
| `?camdpi=` | Screen DPI | number 30..1000 (step 1, dpi) | auto | reload | advanced | Physical pixels per inch (if no screen width). |
| `?camenv=` | Camera-lit environment | `1` / `0` | auto | reload | advanced | Auto: on with the camera, except on the low tier. |
| `?camenvk=` | Camera light strength | number 0..1 (step 0.05) | auto | reload | advanced | (0.75) |
| `?cammouth=` | Who is speaking: mouth samples | number 0..15 (step 1, /s) | auto | live | advanced | With 2+ people, how often mouth movement is measured on this device to find who is talking (8). 0: the closest face is assumed. |
| `?spkswitch=` | Speaker switch | number 0..2000 (step 10, ms) | auto | live | advanced | How long a new speaker must lead before Owyn looks at them (250). |
| `?attnphrase=` | Group: time per person | number 0.5..15 (step 0.1, s) | auto | live | advanced | While Owyn talks to a group, how long he looks at one person before moving on (2.8). |
| `?attnquiet=` | Group: glance at quiet people | number 0..1 (step 0.05) | auto | live | advanced | Chance a hand-over is a short glance at someone who has not spoken (0.25). |
| `?attnyaw=` | Turned away above | number 0.1..1 (step 0.05) | auto | live | advanced | Head turn (0 facing, 1 profile) beyond which Owyn does not look at someone (0.5). |
| `?vision=` | Let Owyn look (pictures) | bool | on | reload | advanced | "What do you see?" and the Show Owyn button: one picture, every face covered on this device, sent only when you approve it. The camera debug window previews what would be sent. Needs a server with VISION=on; not for the kiosk. |
| `?attract=` | Greet people (attract) at load | bool | off | live | advanced | Greets people who walk up while the camera is on. With "Camera on at load" it is the kiosk. |
| `?attractdwell=` | Greet after | number 0.2..10 (step 0.1, s) | auto | live | advanced | How long someone must approach. |
| `?attractcool=` | Greeting cooldown | number 0..3600 (step 5, s) | auto | live | advanced | Between any two greetings. |
| `?attracttrackcool=` | Per-person cooldown | number 0..3600 (step 5, s) | auto | live | advanced | Before greeting the same person again. |
| `?attractleave=` | Gone after | number 0.5..120 (step 0.5, s) | auto | live | advanced | Nobody seen for this long = left. |
| `?attractminw=` | Band: min face width | number 0.01..1 (step 0.01) | auto | live | advanced | Distance band as face box width. |
| `?attractmaxw=` | Band: max face width | number 0.01..1 (step 0.01) | auto | live | advanced | Distance band as face box width. |
| `?attractwait=` | Hand-off wait | number 2..120 (step 1, s) | auto | live | advanced | Wait after a greeting before the nudge / giving up. |
| `?attractnudge=` | Nudge | bool | on | live | advanced | A second prompt if nobody answers. |

## Appearance

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?motion=` | Motion | `reduce` / `full` | auto | live | public | Auto: your device's reduced-motion setting. Reduced keeps the hair still and skips fades. |
| `?tier=` | Quality | `auto` / `high` / `mid` / `low` | `auto` | reload | public | Auto adapts to the frame rate. |
| `?pacing=` | Steady frame rate | bool | on | reload | advanced | Where the device can't draw at every refresh of the screen, he is drawn at every second or third one, evenly. Off: as often as it manages, which stutters. |
| `?renderer=` | Renderer | `webgpu` / `webgl` | `webgpu` | reload | advanced | What draws him. A browser without WebGPU, or where it fails, uses WebGL. |
| `?skin=` | Shading model | `v2` / `v1` | `v2` | reload | advanced | v1 is the pre-2026-12 look for A/B. |
| `?blink=` | Blinks | `quick` / `his` | `quick` | reload | advanced | How long a blink takes, for A/B until Owyn picks one. |
| `?clay=` | Clay | `off` / `on` / `skin` | `off` | reload | advanced | Untextured head, for screenshots (privacy). |
| `?tone=` | Tone mapping | `agx` / `aces` / `neutral` | auto | reload | advanced, debug-only | Auto: the shading model default. |
| `?sss=` | Feature: subsurface | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?wrinkle=` | Feature: expression wrinkles | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?detail=` | Feature: detail normals | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?ao=` | Feature: ambient occlusion | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?dual=` | Feature: dual specular | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?trans=` | Feature: translucency | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?shadow=` | Feature: shadows | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?eyeocc=` | Feature: eye occlusion | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?eyeedge=` | Feature: eye edge | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?tear=` | Feature: tear line | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |
| `?hairsoft=` | Feature: soft hair | bool | auto | reload | advanced, debug-only | Auto: the quality tier decides. A/B switch for one shading feature. |

## Hair and beard

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?beardlength=` | Beard length | number 0.2..1.8 (step 0.05) | `0.65` | live | advanced | All of the beard and moustache. 1 = 8.5 mm at its fullest; past 0.65 it also gets fuller. |
| `?bearddensity=` | Beard thickness | number 0.1..1.5 (step 0.05) | `0.45` | live | advanced | Share of the hairs that show; above 1 the hairs get thicker. |
| `?beardcheekline=` | Cheek line | number 0..25 (step 1, mm) | `11` | live | advanced | How far the upper edge of the beard sits below the painted one. |
| `?beardneckline=` | Neckline | number 0..60 (step 1, mm) | `14` | live | advanced | How far back from the jawline the hair on the neck is kept; less = trimmed higher. |
| `?moustachereach=` | Moustache reach to the lip | number 0..6 (step 0.5, mm) | `3` | live | advanced | The lower moustache hairs hang this much further down, toward the lip. |
| `?beardpatchsize=` | Bare spots under the lip: size | number 0..9 (step 0.5, mm) | `9` | live | advanced | Radius of the two spots where nothing grows. 0 = none. |
| `?beardpatchspread=` | Bare spots: from the middle | number 4..25 (step 0.5, mm) | `13.5` | live | advanced | Each spot, from the middle of the chin. |
| `?beardpatchheight=` | Bare spots: height | number -105..-72 (step 1, mm) | `-81` | live | advanced | Below the eyes; the lips meet near -67, the chin tip is near -110. |
| `?beardmoustache=` | Moustache length | number 0.3..1.5 (step 0.05) | `0.65` | live | advanced | Times the beard length. It never grows past the line above the lip. |
| `?beardchin=` | Chin length | number 0.3..2 (step 0.05) | `1.2` | live | advanced | Times the beard length. |
| `?beardcheeks=` | Cheek and sideburn length | number 0.3..2 (step 0.05) | `0.9` | live | advanced | Times the beard length. |
| `?beardneck=` | Neck length | number 0.3..2 (step 0.05) | `0.45` | live | advanced | Under the jaw, times the beard length. |
| `?hairlength=` | Hair length | number 0.5..16 (step 0.05) | `2.5` | live | advanced | Head hair. 1 = as modelled (about 2.5 cm on top); past 3.5 it grows long strands: 6 = 15 cm, 16 = 40 cm (curly, to the shoulders). |
| `?hairtop=` | Hair length: top | number 0.25..4 (step 0.05) | `1.3` | live | advanced | Times the hair length, on top and over the forehead. |
| `?hairsides=` | Hair length: sides | number 0.25..4 (step 0.05) | `0.65` | live | advanced | Times the hair length, at the sides. |
| `?hairback=` | Hair length: back and nape | number 0.25..4 (step 0.05) | `0.6` | live | advanced | Times the hair length, at the back and nape. |
| `?curlonset=` | Curls start at | number 1..25 (step 0.5, cm) | `4` | live | advanced | Strand length where the hair starts to wave. Long hair only. |
| `?curlfull=` | Fully curled at | number 2..35 (step 0.5, cm) | `15` | live | advanced | Strand length from which it curls fully. |
| `?curlsize=` | Curl width | number 4..40 (step 1, mm) | `5` | live | advanced | Across one coil; smaller = tighter. |
| `?curlpitch=` | Curl spacing | number 10..70 (step 1, mm) | `34` | live | advanced | Length of hair per turn; smaller = tighter. |
| `?curlclump=` | Curl clumping | number 0..1 (step 0.05) | `0` | live | advanced | How strongly neighbouring hairs gather into the same lock. |
| `?curlpoof=` | Volume | number 0..2.5 (step 0.05) | `1.8` | live | advanced | How far long, curly hair stands off the head. |
| `?curlfrizz=` | Frizz | number 0..1.5 (step 0.05) | `0.15` | live | advanced | Stray waves and flyaways. |
| `?curlnape=` | Curl at sides and nape | number 0..2 (step 0.05) | `0` | live | advanced | Times the curl on top. |
| `?hairdark=` | Hair darkness | number 0.1..4 (step 0.05) | `2.35` | live | advanced | Pigment. 1 = measured, higher = darker. |
| `?hairwarm=` | Hair warmth | number 0..1.6 (step 0.05) | `0.35` | live | advanced | 0 = ash, 1 = measured, higher = more golden. |
| `?hairtips=` | Hair tips | number -0.8..0.8 (step 0.05) | `-0.2` | live | advanced | Tips lighter (+) or darker (-) than the roots. |
| `?hairvary=` | Hair variation | number 0..2 (step 0.05) | `1.35` | live | advanced | Brightness differences from strand to strand. |
| `?bearddark=` | Beard darkness | number 0.1..4 (step 0.05) | `0.75` | live | advanced | Pigment. 1 = measured, higher = darker. |
| `?beardwarm=` | Beard warmth | number 0..1.6 (step 0.05) | `0.9` | live | advanced | 0 = ash, 1 = measured, higher = redder. |
| `?beardtips=` | Beard tips | number -0.8..0.8 (step 0.05) | `-0.25` | live | advanced | Tips lighter (+) or darker (-) than the roots. |
| `?beardvary=` | Beard variation | number 0..2 (step 0.05) | `1.45` | live | advanced | Brightness differences from hair to hair. |
| `?grey=` | Grey | number 0..1 (step 0.05) | `0.15` | live | advanced | How grey the middle of a grey patch is. 0 = no grey anywhere. |
| `?greytone=` | Grey lightness | number 0.3..1.6 (step 0.05) | `0.3` | live | advanced | 1 = light grey, higher = whiter. |
| `?greysize=` | Grey patch size | number 0.3..3 (step 0.05) | `1.45` | live | advanced | 1 = measured (about 25 mm across). |
| `?greyspeckle=` | Grey speckle | number 0..1 (step 0.05) | `0.2` | live | advanced | 0 = every hair in a patch equally grey, 1 = salt and pepper. |
| `?greyspread=` | Chin patches: distance apart | number 0..50 (step 1, mm) | `19` | live | advanced | From the middle of the chin to each patch. |
| `?greyheight=` | Chin patches: height | number -115..-65 (step 1, mm) | `-96` | live | advanced | Below the eyes; the tip of the chin is near -100. |
| `?greychin=` | Grey at the chin corners | number 0..1 (step 0.05) | `0.85` | live | advanced | Strength of this pair of patches. |
| `?greymoustache=` | Grey in the moustache | number 0..1 (step 0.05) | `0.35` | live | advanced | Strength of this pair of patches. |
| `?greyjaw=` | Grey along the jaw | number 0..1 (step 0.05) | `0.25` | live | advanced | Strength of this pair of patches. |
| `?greysides=` | Grey in the sideburns | number 0..1 (step 0.05) | `0.25` | live | advanced | Strength of this pair of patches. |
| `?greytemples=` | Grey at the temples | number 0..1 (step 0.05) | `0.35` | live | advanced | Strength of this pair of patches. |
| `?browlength=` | Brow length | number 0.4..1.6 (step 0.05) | `0.85` | live | advanced | 1 = as measured, about 7 mm in the middle of the brow. |
| `?browdensity=` | Brow thickness | number 0.1..1.6 (step 0.05) | `1.2` | live | advanced | Share of the hairs that show; above 1 the hairs get thicker. |
| `?browdark=` | Brow darkness | number 0.1..4 (step 0.05) | `1.75` | live | advanced | Pigment. 1 = measured, higher = darker. |
| `?lashlength=` | Lash length | number 0.3..1.5 (step 0.05) | `1.05` | live | advanced | 1 = about 8 mm on the upper lid, 4 mm on the lower. |
| `?lashdark=` | Lash darkness | number 0.1..4 (step 0.05) | `3.1` | live | advanced | Pigment. Higher = darker. |

## Debug

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?debug=` | Debug overlay | bool | off | reload | advanced | State, FPS, VAD, latency, lip plot; also shows every setting. |
| `?perf=` | Performance readout | bool | off | live | advanced | Frame times, draws, the quality tier and why it is that one in a corner, with buttons that copy them or put them in a report: for checking on a phone. |
| `?camdebug=` | Camera debug window | bool | auto | live | advanced | Auto: on with the debug overlay. |
| `?expr=` | Expression | string | auto | live | advanced, debug-only | Loops one expression (e.g. warm, grin, considering; warm:1.4 = stronger), all of them, or off for none. The buttons below play one once. |
| `?scenedebug=` | Scene editor | bool | off | live | advanced | Lighting and scene debug editor. |
| `?scene=` | Scene preset | string | auto | reload | advanced | A built-in lighting preset by name (plain, window, gallery, dramatic, rembrandt, royal, vandyck; rooms: musicstudio, study, hangar, bridge, circus). Unset: the default scene. |
| `?preset=` | Preset (JSON or /scenes/ path) | string | auto | reload | advanced | Wins over the scene preset. |
| `?env=` | Environment | `studio` / `studio_small_09` / `soft` / `night_bridge` / `circus` / `study` / `music` / `hangar` / `airfield` / `golden` / `kloofendal_overcast` / `lebombo` / `hotel_room` / `museum_of_ethnography` / `christmas_photo_studio_01` / `church_museum_table` / `church_stairway` / `ballroom` / `music_hall_01` / `lythwood_terrace` | auto | reload | advanced | What lights and reflects on the face (HDRIs from Poly Haven). Auto: the scene preset's (the default scene's is the music hall). |
| `?envbg=` | Environment as background: blur | number 0..1 (step 0.05) | auto | reload | advanced | Shows the environment behind the head with this blur. Auto: the page background. |
| `?envrot=` | Environment rotation | number -180..180 (step 5, °) | auto | reload | advanced | Turns the environment about the head. |
| `?envint=` | Environment intensity | number 0..3 (step 0.05) | auto | reload | advanced | How strongly the environment lights the face. Auto: the environment's own default. |
| `?nosw=` | No asset cache | bool | off | reload | advanced | Removes the service worker that keeps models and other large files between visits, and empties its cache. |

## Kiosk

| URL | Setting | Type | Default | Applies | Visibility | Help |
| --- | --- | --- | --- | --- | --- | --- |
| `?kiosk=` | Kiosk mode | bool | off | reload | advanced | Hides the cursor, blocks zoom, heartbeats to the local kiosk agent. |
| `?kioskcal=` | Eye contact calibration by voice | bool | off | reload | advanced | Lets "look at me" recalibrate the camera position on the kiosk. Off: the kiosk keeps its fixed calibration. |
| `?kioskscenes=` | Rooms, looks and tricks by voice | bool | off | reload | advanced | Lets visitors at the kiosk say "take me to the hangar", "put on the suit", "grow your beard" or "turn on the horn". A change lasts until the page reloads or "back to normal". |
| `?kioskmirror=` | Mirror mode by voice | bool | off | reload | advanced | Lets visitors at the kiosk say "copy me". |
| `?screenheight=` | Screen height (cm) | number 30..300 (step 1) | auto | live | advanced | The height of the picture on the screen, for the life-size framing. Auto: 144, a 65-inch screen on its side. |
| `?kioskport=` | Kiosk agent port | number 1024..65535 (step 1) | auto | reload | advanced | On 127.0.0.1 (9333). |
