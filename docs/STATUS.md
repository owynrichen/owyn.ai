# Status

_Last updated: 2027-01-02._ Tasks live in beads: run `bd ready`. This page is a short snapshot only.

## Live at https://owyn.ai

Image `5b61e2a` (Argo CD `owyn-ai-prod` and `searxng-prod`; `docs/architecture/deploy.md`):

- Voice and typed conversation, session protocol 3: Flux streaming STT with a Nova-3 fallback, Gemma 4 with a DeepSeek
  V4.1 flash fallback, ElevenLabs voice clone, fillers (`docs/architecture/latency.md`).
- <!-- live-head -->Live head: `head-owyn-g3` (sha256 `a1dc48feeb58`, since 2027-01-02), as `public/models/head.glb`.<!-- /live-head -->
- Lip-sync tier A, camera look-at with multi-person attention, attract mode,
  settings menu, scene editor, hair wind (`docs/architecture/client.md`).
- News answers (owyn-5v7.14, on `main`, not yet promoted): publishers' RSS feeds and GDELT behind the `news` tool
  (`docs/architecture/tools.md`, "News").
- Persona v2, knowledge retrieval, tools with SearXNG search (`docs/architecture/tools.md`, `knowledge.md`).
- Guardrails, Llama Guard moderation, daily spend cap, limits, AI disclosure. Turnstile and ntfy
  alerts are off until their keys are added (`docs/architecture/security.md`).

`head-owyn-b20` (b19 with a curled upper lip, pucker and wide eyes nearer to his, and ch/sh showing teeth again:
[b20](art/pipeline.md#head-owyn-b20-keys-that-reach-as-far-as-his-again-2026-12-31)) is on `main`, approved on owyn-9ah.173; it reaches owyn.ai with the
next promote. No waivers; `hair.scalpGap` fails as on b16, advisory and unreliable (owyn-9ah.86). Known gap: sucked-in cheeks. Mirror mode doesn't drive
b16's new keys yet (owyn-5v7.56, .57).

## In review (built, not live)

- Suit collars, second round (owyn-wkk.100): the shirt collar stands round the neck, the jacket's tucks under it, both stiff
  cloth ([collars](art/cloth.md#collars)). Clay stills and clips in `owyn.ai-assets/review/wkk100/`; not promoted.
- The link picture now carries the share card's tagline, and `head:publish` renders the icons and link picture with each head
  (owyn-4u1). On `main`, not promoted; review owyn-1l1.
- Steady frame rate and a fuller `?perf=1` readout, for the stutter on Owyn's iPhone (owyn-9ah.196, [pacing](architecture/performance.md#frame-pacing)).
  On `main`, not promoted; review owyn-9ah.201 needs a deploy.
- Styles are **shipped dark** (owyn-7kb): off unless `?styles=1`, so `main` can be promoted while the WebGPU work
  (owyn-9ah.132, owyn-163) lands; switching them on is a later decision, after owyn-163.
- WebGPU is the default renderer (owyn-9ah.132, owyn-eb2, [WebGPU port](architecture/client.md#webgpu-port-srctsl)): Owyn saw it at
  54-60 fps on his iPhone; WebGL stays the fallback, `?renderer=webgl`, and the kiosk's choice. With it: the new room no longer fades in as the
  old one (owyn-59p) and hair grows without a long first frame (owyn-vqv). On `main`, not promoted; no Android phone tried.
- Styles (owyn-wkk.77, .8, .78, [style shaders](architecture/style-shaders.md#what-is-built)): Rembrandt brushwork (default in the
  Rembrandt corner), old master (default in the royal portrait) and a silent film, then comic, charcoal, watercolour, Matrix, state
  portrait, ink and wash, pop art, VHS and pixel art (owyn-wkk.79-.81, .83, .85-.89), by voice, menu or `?style=`, on both renderers;
  on `main`, not promoted. Waiting for Owyn (`owyn.ai-assets/review/style-shaders-build/` and `-build-2/`). No phone tested. Not built:
  impasto, pointillism, risograph, stained glass, blueprint, ukiyo-e, claymation (owyn-wkk.90-.96).
- `head-owyn-g2` ([pipeline](art/pipeline.md#head-owyn-g2-g1-full-tidied-2027-01-01), owyn-9ah.187): g1-full, which Owyn took as the base, with his notes worked in: lash line that follows the lid, each eye
  by itself, narrower jaw and chin, higher mouth, his beard's edge, smoother lips. 53 of 54 checks, one waiver (lip asymmetry 2.7 % in the CI smoke). Live on 2027-01-02, until g3.
- `head-owyn-g3` ([pipeline](art/pipeline.md#head-owyn-g3-what-the-debug-presets-showed-2027-01-02), owyn-9ah.190): g2 with the throat still while the jaw goes sideways, an even squint and softer mouth corners; winks,
  squint, wide smile and jaw presets fitted again. Live since 2027-01-02, approved on owyn-9ah.203 with one waiver (`skin.periocular.outlier`). His notes on it: owyn-9ah.204.
- The lip-sync's stiffness is the client's, not the head's ([why](architecture/lipsync-spec.md#59-why-it-still-looks-a-little-stiff-owyn-9ah187)): owyn-vwb.40 and .41.
- From b18's review, still open: Owyn's blink times (`?blink=his`). `head-owyn-b19-tip` (b19 with a lower tip of the nose) is built but not approved.
- Voice commands v2 (owyn-3qa, [voice commands](architecture/voice-commands.md)): "help" with an on-screen list; outfits, rooms, hair and
  beard, joke horn, paint, wind, zoom and "back to normal"; on `main`, not promoted.
- Smoother changes (owyn-dp4): outfits and rooms fade over, hair and beard grow and trim over 1.2 s, and a longer beard is fuller; on `main`, not
  promoted. Waits for Owyn on owyn-bx5.
- "Remember me" and the corrected privacy text (owyn-5v7.65, on `main`): in the next promoted image.
- Problem reports (owyn-clh.12, [problem reports](architecture/problem-reports.md)): "Report a problem" files a public GitHub issue;
  live. By voice (owyn-clh.14): "report a bug", a summary read back, and a yes; on `main`, not promoted.
- Mirror mode (owyn-5v7.34, [mirror mode](architecture/client.md#mirror-mode)): "copy me" or `?mirror=1`; on `main`, not promoted. Clay demo
  in `owyn.ai-assets/review/mirror-mode/`. Scored against Owyn's first face capture ([results](art/mirror-capture.md#results-2026-12-29-stand-in-reference-head-owyn-b15));
  fixes wait for his ARKit take (owyn-5v7.52).
- Scene poses (owyn-wkk.63, [scene poses](art/scene-poses.md)): the pose system, default, circus, bridge, royal, the seated study, music studio,
  Rembrandt and the hangar (leaning on the plane's wing), and life-size kiosk framing; each stage waits for Owyn's review.
  Prop fixes from his 2026-12-28 notes (owyn-wkk.68: palette grip, throne, brush, contact points) wait in owyn-1yz; poses v2 (owyn-wkk.67, on `main`): Quaternius's clips under every scene, crossed legs and resting forearms in the study, the lean on the
  wing, the king's weight on his throne; before/after videos in `owyn.ai-assets/review/poses-v2/`, reviewed (owyn-4is).
  His notes are answered (owyn-wkk.69: clipping belts and legs, the trembling arm, relaxed hands, a [check](art/scene-poses.md#checks) for all of it); before/after in `owyn.ai-assets/review/poses-v2-fixes/`, reviewed (owyn-0qa): default, hangar, bridge and royal approved; study legs lowered and the studio's right arm relaxed (owyn-wkk.73), before/after in `review/poses-v3/`, waiting for Owyn.
- Cloth (owyn-wkk.70, [cloth](art/cloth.md)): approved (owyn-3zp) and now on by default on the high and middle tiers, with a frame-time
  guard; every hem, the scarf ends and tie, and sitting (owyn-0y7, owyn-3j6). Clips in `owyn.ai-assets/review/cloth-hems-seated/`, waiting for
  Owyn; no phone timed yet (owyn-55k).
- Fourth body round (owyn-wkk.66): the whole trunk moves (breath, settling, weight, gestures), shoulder and hem weights fixed
  ([body spec](art/body-spec.md#19-the-trunk-in-motion-as-built)); videos in `owyn.ai-assets/review/body-round4/`, waiting for Owyn. Scene poses v2 (owyn-wkk.67) build on it.
- Third body round (owyn-wkk.62): the shoulders move with the arms, hands 8 % smaller, a Mixamo-named skeleton with a
  clip loader ([body spec](art/body-spec.md#18-rig-and-shoulders-in-motion-as-built)); Owyn: better, not good yet.
- Owyn's first review of arms and legs is in (owyn-wkk.57): wider arms, straighter wrists, weight shifts and small steps,
  looser calves and forearms, a longer suit coat, the shirt no longer through the jacket; waiting for his second look.
- Legs, feet, trousers and shoes (owyn-wkk.52, [body spec](art/body-spec.md#17-legs-and-feet-as-built)): `?framing=knees|full`;
  waiting for Owyn's review. Generic body until his scan.
- Arms, hands and gestures (owyn-wkk.27, [body spec](art/body-spec.md#16-arms-and-hands-as-built)): `?framing=waist`; waiting
  on his review of the clay videos, and whether it should become the default. Generic hands until his scan.

- Clown and dirt (owyn-wkk.44, owyn-wkk.29, [wardrobe](art/wardrobe.md#overlays-face-paint-and-dirt)): the `clown` outfit
  (suit, ruff, curly wig, face paint, red nose) and the dirt overlays, on by default for the bridge room; waiting on his
  review. The circus room itself is not built (owyn-wkk.43).
- Wardrobe (owyn-wkk.28, [wardrobe](art/wardrobe.md)): outfits, hats, aviators and wigs on the generic body, each room
  dressing him; on `main`, not yet promoted, waiting on his review.
- Fallback voice (owyn-jbm.11): Pocket TTS in Owyn's cloned voice (approved, owyn-jbm.12) is in the prod overlay; the
  app uses it from its next promoted image (`docs/architecture/tts.md`, "Turning it on").

- Face pull presets (Owyn, b9 default, Video match, Midpoint), hair length for top, sides and back, and the beard's shape
  from Owyn's description (neckline, moustache to the lip, two bare spots): owyn-88y, clay renders in
  `owyn.ai-assets/review/beard-shape-presets/` (`docs/architecture/client.md`).
- Tone that follows the visitor's mood (owyn-5v7.9, `docs/architecture/session-protocol.md` "Visitor mood and tone"):
  `config/tone.md` wording and the voice changes want Owyn's ear; `TONE=off` turns it off.
- Lip-sync fitted to Owyn's own reading (owyn-vwb.18, `docs/architecture/lipsync-spec.md` 5.1): generic against
  owyn clips in `owyn.ai-assets/review/lipsync-fit/`, and the open questions in section 7.
- Mouth flow (owyn-vwb.27, `docs/architecture/lipsync-spec.md` 4.3): before/after clay clips with his curves in
  `owyn.ai-assets/review/mouth-flow/`; live with `?lipProfile=owyn` against `owyn-1`.
- Lip-sync against his videos (owyn-vwb.34, `docs/architecture/lipsync-spec.md` 5.7): before/after clay clips and smiles in
  `owyn.ai-assets/review/lip-corners/`; live against `?lipProfile=owyn-3`.
- `head-owyn-a10` (a9 + jaw, lip and tongue keys) and `head-owyn-b3` (b2 + the same), F/V and CH/SH
  reworked: owyn-vwb.21.
- `head-owyn-a11` and `head-owyn-b4` (a10 / b3 + individual teeth, gums and a new tongue): owyn-9ah.78.
- Expression library with Owyn's recipes (owyn-vwb.23, `docs/architecture/client.md` "Expressions"): clay clips in
  `owyn.ai-assets/review/expressions/`.
- `head-owyn-b5` (b4's shape with a rebuilt skin texture): owyn-9ah.88. `head-owyn-b6` repairs its blocky eyes and mouth:
  owyn-9ah.91.
- `head-owyn-b7` and `head-owyn-a12` (b6 / a11 + upper-face rig, wrinkles, retuned expressions; owyn-vwb.25; review owyn-jle): clay
  before/after in `owyn.ai-assets/review/expressions-rig/`. Automatic expressions are on for visitors since 2026-12-25 (owyn-cfg.14), which also made
  Owyn's music-hall scene the default (`?preset=plain`: the old look).
- `head-owyn-b9` (b7 + a smile that pulls outward, owyn-vwb.31) and the scene editor's Face pulls: review owyn-7av; clay before/after in
  `owyn.ai-assets/review/face-pulls/`.
- `head-owyn-b8` (b7 with his own skin detail around the eyes and mouth; owyn-9ah.94): review owyn-9ah.98. b9 doesn't have
  this skin; b10 does.
- `head-owyn-b10` (b9 + Owyn's own face pulls, on b8's skin; owyn-vwb.32): review owyn-8yo; clay before/after in
  `owyn.ai-assets/review/head-owyn-b10/`.
- His head over his own videos, with notes and gaps in mm (owyn-vwb.30, `docs/architecture/lipsync-spec.md` 5.3): review owyn-vwb.33 in
  `owyn.ai-assets/review/video-overlay/`. The gaps to fix are owyn-vwb.34.
- `head-owyn-b1` (scan-based): owyn-9ah.55.
- Persona: remaining gaps (owyn-vwb.6); knowledge corpus (owyn-5v7.13).
- Kiosk shell (`kiosk/`): needs real hardware (owyn-jbm.10).

## In progress

- `head-owyn-b2`: fixes from Owyn's b1 review, beard and under-eye colour (owyn-9ah.56).
- Groom from the scan (owyn-9ah.30), then parametric groom and baked cards (owyn-9ah.44, .31).
- Realism (`docs/art/realism-loop.md`): the suite is repeatable, runs nightly on the Mac, a loop tunes knobs and stops for Owyn, and
  `npm run head:publish` guards the live head (owyn-9ah.71, .72, .73). b12 and b15 to b20 pass every blocking check;
  b10 and b11 fail two each, on skin detail.

## Waiting on Owyn

- Head v2 (owyn-9ah.157, [plan](art/head-v2-capture.md)): eight questions, then four capture sessions; checklist in
  `owyn.ai-assets/review/head-v2-capture/`. The plan recommends no more small changes to the head's shape until then. The tools' [dry run](art/head-v2-dryrun.md) worked (owyn-9ah.164); next is a 5-minute trial with him and the real lights (owyn-9ah.176).
- Long hair with curls: curl onset, poof and length (owyn-4q4; try `?hairlength=8`).
- Keys: `TURNSTILE_SECRET` and `NTFY_WEBHOOK_URL` in the prod secret, plus the Turnstile site key (owyn-clh.7); Cloudflare and
  GitHub settings and the tracker decision (owyn-clh.8.11, .12). Steps: `docs/architecture/security.md`, "For Owyn".
- A promote, to put the security review's fixes live (owyn-clh.8).
- Phone tests: voice and barge-in, VAD in a noisy room, thinking reaction and fillers (owyn-5uy.4, owyn-s3t,
  owyn-cfg.6, owyn-cfg.11).
- Hair capture add-on and a controlled photo set (owyn-9ah.43, .10).
- Upper body ([body-spec.md](art/body-spec.md)): the first joint test is built; on by default in every scene on `main` (not yet promoted; `?body=0` turns it off): look at it and check a phone's frame rate (owyn-wkk.20);
  a scan in a plain T-shirt with tape measurements (owyn-wkk.13).
- Who may judge textured renders: local model only, or a named provider (owyn-9ah.65).
- Rooms behind the head (owyn-wkk.2, [client](architecture/client.md#rooms)): all are modelled, baked sets, up for review: music studio `?preset=musicstudio` (and whether it becomes the default, owyn-wkk.30), study, Rembrandt corner, royal portrait setting, the hangar with N563VW and a night under a bridge with a fire
  (`?preset=bridge`, owyn-wkk.26) and a circus big top with a running light show (`?preset=circus`, owyn-wkk.43). None is the live default.
- Reviews: the heads and corpus above.
- Voice: reference audio cut from Owyn's videos and Chatterbox clones made; and the Pocket TTS clone made; he preferred Chatterbox over ElevenLabs, he approved Pocket TTS as the backup; it is in the prod overlay with his voice on a cluster volume, active once the app image is promoted (owyn-jbm.11) ([tts.md](architecture/tts.md#cloning-owyn)). Later: the local inference hardware choice (owyn-jbm.8).

## Next

- Seeing people (`docs/architecture/vision-spec.md`, section 16): describing one approved picture with every face covered (owyn-5v7.21) is switched on for the web, and live with the next promote ([check, and off again](architecture/deploy.md#turning-vision-on)). DeepSeek looks first, Gemma is the fallback (owyn-5v7.35). Covering meets its release threshold, also on Sony's FHIBE (1,903 people), and hides far less in good light (owyn-5v7.49): he counts one person right every time and groups of up to four in 88%, which Owyn accepts (owyn-osf), and says when he can't tell (owyn-5v7.59). On Owyn's iPhone 17 Pro Max a picture takes 300-700 ms (owyn-5v7.38); no Android phone is timed yet. Next "show my face" (owyn-5v7.31), then recognition at invited events.
- Pick the head to ship (A vs B, owyn-9ah.6).
- Expressions in conversation (owyn-xpe): [spec and plan](architecture/expressions-in-conversation.md); phase 1 (owyn-xpe.1-4) built 2027-01-01; Owyn rates the clips in owyn-n7u, then phase 2 (sentence tags).
- Lip-sync tier B spike (owyn-vwb.16).
- Local engines for the installation (`docs/architecture/local-engines.md`, epic owyn-jbm).
