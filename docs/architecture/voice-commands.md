# Voice commands: the fun settings, and help

Last reviewed: 2026-12-31

What a visitor can change by asking, and how "help" answers. How commands are matched and what is sent is in
[session-protocol.md](session-protocol.md#voice-commands); the camera, eye contact, mirror, report and "remember me"
commands are in [client.md](client.md#voice-commands). Phrases, groups and the lines he says are all in
[`config/commands.json`](../../config/commands.json).

- Matched by the server on the **whole** utterance, typed or spoken; no model decides.
- Everything here lasts **for the page view**, like mirror mode: nothing is saved and settings are left as they were. A
  setting changed by hand (menu or slider) takes over again.
- "Back to normal" / "reset everything" undoes it all: clothes, hair, beard, horn, paint, wind, framing, drunk, mirror,
  the view, and the room (back to the one he was in before the first room asked for).
- Availability: every row needs the client's `scenes` capability. **Web**: always. **Kiosk**: only with
  `?kioskscenes=1` (mirror: `?kioskmirror=1`). What isn't available is neither matched nor listed.

## Catalogue

| Command | Say, for example | Effect | Range and limits | Reset by |
| --- | --- | --- | --- | --- |
| Outfit | "put on the suit", "dress as a clown", "take off the tie" | changes clothes | every outfit in [`config/wardrobe.json`](../../config/wardrobe.json) | next room, "back to normal" |
| Next outfit | "next outfit", "change your clothes", "surprise me" | the next one in the catalogue, or a random other one | all outfits | "back to normal" |
| Hats, glasses, wigs | "hat on", "sunglasses off", "no wig", "put on a beret" | on or off | catalogue items | "back to normal" |
| Room | "take me to the hangar", "next room", "change location", "go back to the normal room" | changes the room and its clothes | the rooms in [`config/rooms.json`](../../config/rooms.json) | "back to normal", "back to plain" |
| Hair | "grow your hair", "get a haircut", "reset your hair" | a step longer or shorter; takes off a wig or hat | 8 steps, 0.2 to 6.4 times the set length (about 0.5 to 16 on the slider) | "reset your hair" |
| Beard | "grow your beard", "trim your beard", "shave", "reset my beard" | a step longer or shorter; washes off clown paint, which hides it | 6 steps, 0.3 to 2.75 times the set length (0.2 to 1.8); "shave" is stubble; past 0.65 it also gets fuller | "reset your beard" |
| Clown paint | "clown face", "wash your face" | greasepaint and red nose on or off | the clown's strengths | "back to normal" |
| Wind | "turn on the fan", "make it windy", "turn off the fan" | the fan preset on the hair and cloth | on or off; off with reduced motion | "back to normal" |
| Framing | "zoom out", "come closer", "stand up" | head and shoulders, waist, knees, head to foot | stops at both ends | "back to normal" |
| Drunk mode | "have a drink", "sober up" | [drunk mode](client.md#drunk-mode) | wears off after 4 minutes | "sober up" |
| Joke horn | "turn on the horn", "horn off", "honk" | [clown horn](client.md#clown-horn) after some jokes, or one honk now | volume setting still applies; muted at 0 | "back to normal" (then the outfit decides) |
| Pull a face | "smile", "make a funny face", "look surprised" | plays one of his expressions | a few seconds | by itself |
| Style | "paint me like Rembrandt" (or "with brush strokes"), "old master style", "make it a comic", "sketch me", "paint me in watercolour", "enter the matrix" / "take the red pill", "pop art", "next style", "normal style" (or "take the blue pill") | a [style](style-shaders.md) over the picture, or none; only with the [`styles` switch](style-shaders.md) on (`?styles=1`, off by default) | the styles in [`config/styles.json`](../../config/styles.json), whose phrases these are; "rembrandt" alone is the room | "back to normal" (then the room's own) |
| Mirror | "copy me", "stop copying" | [mirror mode](client.md#mirror-mode) | needs the camera | "stop copying" |

Clothes and rooms [fade over](client.md#changes-of-clothes-and-room-srccurtaints); hair and beard
[grow and trim before your eyes](../art/hair-and-beard-spec.md#growing-trimming-and-a-fuller-beard). Reduced motion: a
shorter fade, and the hair changes at once.

The steps are in [`shared/looks.ts`](../../shared/looks.ts). The server counts the level (from what the page reports), so
at an end he says so ("That's as long as it gets.") and nothing changes.

### Not offered by voice

| Setting | Why |
| --- | --- |
| Camera, pictures, eye contact | only through their own commands and consent steps ([client.md](client.md#voice-commands)) |
| Problem reports, "remember me" | their own flows; nothing personal is kept by a casual phrase |
| Operator, spend, limits, moderation, kiosk and debug settings | not for visitors |
| Microphone, volume, captions, quality, motion | how the visitor uses the page; in the menu, where they can't be changed by mishearing |
| Grey, hair colour, curls, brows, face pulls, lip-sync, scene lighting presets | tuning of the likeness: easy to make look wrong |
| Soot, sweat, greasy hair, spin, orbit, head model, pose, clip | could be added; less fun or meant for review |

## Help

"Help", "help me", "what can you do", "what commands can I ask you to do", "what can I say" and close variants (the
phrases and `help.patterns` in `config/commands.json`) are matched like any command, so the answer never depends on the
model:

- **Spoken**: a fixed summary built by `spokenHelp` (`shared/command-registry.ts`): one example for each group that has
  something available (my look, the scenery, party tricks, the site), "back to normal", and that the list is on screen.
- **On screen** (`src/help-card.ts`): the server sends the ids of the available commands, and the card lists them by
  group with two example phrases each, from the same registry. A bottom sheet on phones, down the right side on wide
  screens; a `role="dialog"` that doesn't take focus when asked by voice. It goes away after 15 s without being
  scrolled or pointed at, on a tap, on the close button or with Escape.
- **From the menu**: the panel's "What can I say?" button shows the same card.
- "Help me" from someone who sounds upset is left to the model, which has the support line
  ([mood and tone](session-protocol.md#visitor-mood-and-tone)), instead of a list of tricks.
- Other ways of asking go to the model; the persona file tells it to suggest saying "help".

A new command needs an entry in `commands` (with its `group` and example `phrases`) and, for a look or trick, its
phrases in `scenes.fun`; a test checks that the examples listed really work.
