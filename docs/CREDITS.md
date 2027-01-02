# Credits and sources

Last reviewed: 2027-01-01

Everything owyn.ai was built from that someone else made, whether or not its licence asks for credit. What isn't listed
(the session server, the page, the head and body work, the garments, room geometry, the plane) was made for owyn.ai,
from Owyn's own photos, scan, video, voice and writing where it depicts him.

**Licence:** the code and docs are [Apache-2.0](../LICENSE). Nothing listed here is relicensed by that: each keeps its
own licence or terms. Owyn's likeness, voice, photos, scans, persona and own writing are not licensed at all
([NOTICE](../NOTICE)). "Reserved" below means: all rights reserved by the original author, used with attribution.

**Adding a source:** anything new from outside gets a row here in the same commit ([AGENTS.md](../AGENTS.md)). Licences
are as stated by the publisher when the source was added; the `NOTICE` files beside the assets carry the details.

Built with Llama.

## Shipped with the page

| Source | By | Licence | Used for | Where |
| --- | --- | --- | --- | --- |
| [MPFB2](https://static.makehumancommunity.org/mpfb.html) / [MakeHuman](https://static.makehumancommunity.org) base mesh, skeleton weights and expression units | MakeHuman Community | Assets CC0 1.0 (add-on code GPL-3.0) | The template under the head and body, its eyes, teeth, tongue and face movements | `public/models/head.glb`, `public/models/body.glb`, `tools/blender/` |
| [Universal Animation Library](https://quaternius.itch.io/universal-animation-library) and [2](https://quaternius.itch.io/universal-animation-library-2), free Standard packs: `Idle_Loop`, `Idle_Talking_Loop`, `Sitting_Idle_Loop`, `Sitting_Talking_Loop`, `Idle_Torch_Loop`, `Idle_Rail_Loop`, `Idle_FoldArms_Loop`, `Idle_TalkingPhone_Loop`, retargeted onto his skeleton ([notice](../public/anims/NOTICE)) | [Quaternius](https://quaternius.com) | CC0 1.0 | The base of how he stands, sits and talks | `public/anims/motion.json` |
| [Mesh2Motion](https://github.com/Mesh2Motion/mesh2motion-app) animation clips `idle-subtle`, `idle-talking`, unchanged ([notice](../public/anims/NOTICE)) | Scott Petrovic | CC0 1.0 | Optional clips to try in place of the scene's (`?clip=`) | `public/anims/` |
| Mesh2Motion clips `sitting-idle`, `sitting-talking` (not bundled) | Scott Petrovic | CC0 1.0 | Reference for how the seated pose places hips, knees and feet (`config/poses.json`, `study`) | |
| Mesh2Motion mannequin and clips `idle-a`, `idle-listening`, `idle-rail` and those above (measured, not bundled) | Scott Petrovic | CC0 1.0 | Reference for shoulder weights and how a spine shares a bend ([comparison](art/body-rig-comparison.md)) | `src/torso.ts`, `src/body.ts` |
| [HDRIs](https://polyhaven.com/hdris), listed one by one in [their notice](../public/scenes/hdri/NOTICE) | Poly Haven: Sergej Majboroda, Greg Zaal, Alexander Scholten, Oliksiy Yakovlyev, Jarod Guest, Dario Barresi | CC0 1.0 | Lighting and reflections; fill light in the rooms | `public/scenes/hdri/`, `config/hdris.json` |
| Poly Haven 3D models (below) | See below | CC0 1.0 | Furniture and props, baked into the rooms | `public/scenes/rooms/`, `tools/blender/rooms.py` |
| [Rigged golden retriever](https://grab3d.com/models/animals/golden-retriever) (cut to 20,000 triangles, posed sitting; AI-assisted: its base mesh and textures were generated with an image-to-3D tool, then cleaned up by the author) | [Grab3D](https://grab3d.com) | CC0 1.0 | The royal dog | `public/scenes/props/dog.glb`, `tools/blender/props_import.py` |
| [Mixing console](https://horrd.com/asset/universal-city-h059-mixing-console-cc0) (cut to 14,000 triangles; created with AI assistance; taken from Horrd, whose original is CC0) | [Horrd](https://horrd.com) | CC0 1.0 | The music studio's desk | `public/scenes/props/console.glb`, `tools/blender/props_import.py` |
| Poly Haven textures (below) | See below | CC0 1.0 | Fabric weave normal maps | `public/textures/fabric/` |
| ["Honk! (Vintage Bicycle Horn)"](https://freesound.org/people/Breviceps/sounds/468441/) | Breviceps, on Freesound | CC0 1.0 | The clown horn | `public/sounds/honk.mp3` |
| [Silero VAD v5](https://github.com/snakers4/silero-vad) | Silero Team | MIT ([copy](../public/vad/SILERO_LICENSE.txt)) | Hearing when a visitor is speaking, on the device | `public/vad/` |
| [BlazeFace short-range](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector) and [Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) | The MediaPipe Authors (Google) | Apache-2.0 | On-device camera: where faces are, whose mouth moves, face covering, mirror mode | `public/camera/` |
| [MediaPipe Selfie Segmentation](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) | The MediaPipe Authors (Google) | Apache-2.0 | Finding people in a picture before it is sent | `public/vision/` |
| [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) | Shiqi Yu and others, OpenCV Zoo | MIT ([copy](../public/vision/YUNET_LICENSE.txt)) | A second face detector for covering | `public/vision/` |
| [SFHQ-T2I](https://github.com/SelfishGene/SFHQ-T2I-dataset), one generated face | David Beniaguev | MIT | The detectors' self-test picture | `public/vision/selftest.jpg` |

No web fonts or icon sets: the page uses the device's own fonts.

Poly Haven models: [Boombox](https://polyhaven.com/a/boombox) (Thomas Paul Mouilleron),
[Potted Plant 02](https://polyhaven.com/a/potted_plant_02) (Rico Cilliers),
[Potted Plant 04](https://polyhaven.com/a/potted_plant_04) and [Side Table Tall 01](https://polyhaven.com/a/side_table_tall_01)
(James Ray Cock), [Mantel Clock 01](https://polyhaven.com/a/mantel_clock_01) (Yann Kervran, Rico Cilliers),
[Brass Vase 01](https://polyhaven.com/a/brass_vase_01) (Rico Cilliers),
[Wooden Candlestick](https://polyhaven.com/a/wooden_candlestick) (Josh Dean),
[Book Encyclopedia Set 01](https://polyhaven.com/a/book_encyclopedia_set_01) (John Malcolm),
[Brass Goblets](https://polyhaven.com/a/brass_goblets) (Tina),
[Metal Tool Chest](https://polyhaven.com/a/metal_tool_chest) (Yann Kervran, John Hutcheson),
[Barrel 03](https://polyhaven.com/a/barrel_03) (Serhii Khromov),
[Ladder Sectioned 01](https://polyhaven.com/a/ladder_sectioned_01) and [Old Tyre](https://polyhaven.com/a/old_tyre) (MP),
[Wooden Crate 02](https://polyhaven.com/a/wooden_crate_02) (James Ray Cock, Jurita Burger).

Poly Haven textures: [poly_wool_herringbone](https://polyhaven.com/a/poly_wool_herringbone),
[rough_linen](https://polyhaven.com/a/rough_linen), [velour_velvet](https://polyhaven.com/a/velour_velvet),
[knitted_fleece](https://polyhaven.com/a/knitted_fleece), [curly_teddy_natural](https://polyhaven.com/a/curly_teddy_natural)
and [hessian_230](https://polyhaven.com/a/hessian_230) (colormass, Rico Cilliers);
[fabric_leather_01](https://polyhaven.com/a/fabric_leather_01) and [denim_fabric](https://polyhaven.com/a/denim_fabric)
(Rob Tuytel).

## Models and services at run time

Which model does what is set by configuration ([tools](architecture/tools.md), [latency](architecture/latency.md),
[vision](architecture/vision-spec.md)). Models on Cloudflare Workers AI are also under
[Cloudflare's terms](https://www.cloudflare.com/service-specific-terms-developer-platform/).

| Model or service | By | Licence | Used for |
| --- | --- | --- | --- |
| [Workers AI](https://developers.cloudflare.com/workers-ai/) | Cloudflare | Commercial service | Runs the models below (except speech) |
| [Gemma 4 26B](https://ai.google.dev/gemma) | Google | Apache-2.0 | Replies; picture description fallback |
| [DeepSeek V4.1 flash](https://huggingface.co/deepseek-ai) | DeepSeek | MIT | Reply fallback; picture description |
| [Llama Guard 3 8B](https://huggingface.co/meta-llama/Llama-Guard-3-8B) and [Llama 3.1 8B Instruct](https://huggingface.co/meta-llama/Meta-Llama-3.1-8B-Instruct) | Meta | Llama 3.1 Community | Moderation; reading the visitor's mood |
| [Clef-flash](https://huggingface.co/cloudflare/clef-flash) | Cloudflare | Apache-2.0 | Checking a picture before it is described |
| [BGE-M3](https://huggingface.co/BAAI/bge-m3) | BAAI | MIT | Searching Owyn's writing |
| [Flux](https://developers.cloudflare.com/workers-ai/models/flux/) and [Nova-3](https://developers.cloudflare.com/workers-ai/models/nova-3/) | Deepgram | Commercial | Speech to text |
| [Whisper large v3 turbo](https://huggingface.co/openai/whisper-large-v3-turbo) | OpenAI | MIT | Speech to text (the default without an override) |
| [ElevenLabs](https://elevenlabs.io) (`eleven_flash_v2_5`) | ElevenLabs | Commercial service | Owyn's voice clone, and the baked clips in `public/fillers/` and `tools/lipsync/corpus/` |
| [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) code | Kyutai | MIT | Fallback voice ([tts](architecture/tts.md)) |
| [Pocket TTS weights](https://huggingface.co/kyutai/pocket-tts), English, with and without voice cloning | Kyutai | CC BY 4.0; [prohibited uses](https://huggingface.co/kyutai/pocket-tts) apply, cloning needs consent | Fallback voice, including Owyn's own |
| Stock voices `george`, `michael` from [VCTK](https://datashare.ed.ac.uk/handle/10283/3443) | University of Edinburgh (CSTR), via [kyutai/tts-voices](https://huggingface.co/kyutai/tts-voices) | CC BY 4.0 | In the Pocket TTS image ([notice](../deploy/pocket-tts/NOTICE)) |
| Stock voices `bill_boerst`, `stuart_bell` | [Voice-Zero](https://github.com/OwenTyme/voice-zero), from LibriVox readers | CC0 | Same |
| Stock voice `marius` | [Unmute Voice Donation Project](https://unmute.sh/voice-donation) | CC0 | Same |
| [GitHub REST API](https://docs.github.com/en/rest/issues) | GitHub | Commercial service | Files visitors' problem reports as issues ([problem reports](architecture/problem-reports.md)) |
| [Turnstile](https://developers.cloudflare.com/turnstile/) | Cloudflare | Commercial service | Optional bot check |
| [SearXNG](https://github.com/searxng/searxng) | SearXNG contributors | AGPL-3.0 (run unmodified) | Web search |

## Data he looks things up in

Spoken with the source named; nothing is republished.

| Source | Terms | Used for |
| --- | --- | --- |
| [Open-Meteo](https://open-meteo.com) | Data CC BY 4.0; free for non-commercial use | Weather, time, place lookup |
| [adsb.lol](https://adsb.lol) | ODbL 1.0 | Live flights (default) |
| [The OpenSky Network](https://opensky-network.org) | [OpenSky terms](https://opensky-network.org/about/terms-of-use), non-commercial | Live flights (alternative) |
| [GDELT Project](https://www.gdeltproject.org/) | Free with citation and link | News by topic |
| [NPR](https://www.npr.org/about-npr/179876898/terms-of-use) feeds | Reserved; personal, non-commercial use with attribution | Headlines (`config/news-feeds.json`, [terms](architecture/tools.md#news)) |
| [PBS NewsHour](https://www.pbs.org/about/policies/terms-of-use/) feed | Reserved; no commercial use | Same |
| [Washington State Standard](https://washingtonstatestandard.com/republishing-guidelines/) feed | CC BY-NC-ND 4.0 | Same |

## What he knows

`data/knowledge/` is mostly Owyn's own writing ([owynrichen.com](https://github.com/owynrichen/owynrichen.com),
[GitHub](https://github.com/owynrichen), answers written for this site), all rights reserved by him. These are other
people's words, with the link in each file's header ([folder notice](../data/knowledge/NOTICE)):

| File | From | Terms |
| --- | --- | --- |
| `reinvent-2016-nike-plus-metrics.md` | Summary of Owyn's talk with Thomas Lockney at AWS re:Invent 2016 (ARC311); [video](https://www.youtube.com/watch?v=-LiQCpPj8RM) by Amazon Web Services; captions read once in a browser | Reserved |
| `portland-observer-2018.md` | A paragraph from the Portland Observer, 26 Dec 2018, via [Historic Oregon Newspapers](https://oregonnews.uoregon.edu/lccn/sn83025151/2018-12-26/ed-1/seq-15/ocr/) | Reserved |
| `bandcamp-xennedys.md` | [The Xennedys' Bandcamp pages](https://thexennedys.bandcamp.com/music) | Reserved |
| `discogs-posanegavybe.md` | A [Discogs release page](https://www.discogs.com/release/3298781) | Catalogue data: [CC0 1.0](https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use) |
| `google-io-2008-launch.md`, `google-io-2008-listing.md` | Google's Gears API Blog ([launch](http://gearsblog.blogspot.com/2008/05/myspace-message-center-is-now-searching.html), [listing](http://gearsblog.blogspot.com/2008/05/new-gears-and-ajax-sessions-posted-for.html)) | Reserved |

The search results in `server/test/fixtures/searxng.json` belong to the sites they link to
([notice](../server/test/fixtures/NOTICE)).

## Libraries and software

Direct dependencies by role; each brings its own dependencies (`package-lock.json`).

| Role | Software (licence) |
| --- | --- |
| 3D and rendering | [three.js](https://threejs.org), with its WebGPU renderer and TSL (MIT), [meshoptimizer](https://github.com/zeux/meshoptimizer) (MIT, Arseny Kapoulkine), [glTF Transform](https://gltf-transform.dev) (MIT, Don McCurdy), [libwebp](https://developers.google.com/speed/webp) (BSD-3-Clause) |
| On-device models | [ONNX Runtime Web](https://onnxruntime.ai) (MIT, Microsoft), [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe) (Apache-2.0, Google) |
| Lip-sync words | [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) (BSD-2-Clause, Carnegie Mellon) via [cmu-pronouncing-dictionary](https://github.com/words/cmu-pronouncing-dictionary) (ISC) |
| Server | [Node.js](https://nodejs.org) (MIT), [ws](https://github.com/websockets/ws) (MIT), [undici](https://github.com/nodejs/undici) (MIT), [tsx](https://tsx.is) (MIT) |
| Build and tests | [Vite](https://vite.dev) (MIT), [Vitest](https://vitest.dev) (MIT), [TypeScript](https://www.typescriptlang.org) (Apache-2.0), [jsdom](https://github.com/jsdom/jsdom) (MIT), [Playwright](https://playwright.dev) (Apache-2.0), [pngjs](https://github.com/pngjs/pngjs) (MIT), [yaml](https://eemeli.org/yaml/) (ISC) |
| Images and hosting | Debian, [distroless](https://github.com/GoogleContainerTools/distroless), Rust, [k3s](https://k3s.io), [Argo CD](https://argo-cd.readthedocs.io), [Traefik](https://traefik.io), Cloudflare Tunnel, [SOPS](https://github.com/getsops/sops), [KSOPS](https://github.com/viaduct-ai/kustomize-sops), [Longhorn](https://longhorn.io), Prometheus, Grafana |
| Checks | [gitleaks](https://github.com/gitleaks/gitleaks), [Trivy](https://github.com/aquasecurity/trivy), [cosign](https://github.com/sigstore/cosign), [kustomize](https://kustomize.io) |
| Kiosk | [Chromium](https://www.chromium.org), [cage](https://github.com/cage-kiosk/cage), [Tailscale](https://tailscale.com) |

## Tools used to make and measure things

Not shipped. The Spec Kit templates and Beads agent files in the repo are MIT ([notice](../.specify/NOTICE),
[notice](../.agents/skills/beads/NOTICE)).

| Tool | Licence | Used for |
| --- | --- | --- |
| [Blender](https://www.blender.org) | GPL-3.0 | Head, body, hair, rooms, plane |
| [MPFB2](https://static.makehumancommunity.org/mpfb.html) add-on | GPL-3.0 | The base human |
| [Blender MCP](https://projects.blender.org/lab/blender_mcp) add-on and server (Blender Lab) | GPL-3.0 | Agents driving Blender |
| [Scaniverse](https://scaniverse.com) (Niantic) | Free app | Owyn's face scan |
| [Live Link Face](https://apps.apple.com/app/live-link-face/id1495370836) (Epic Games) | Free app | Reference captures of Owyn's face ([mirror mode](art/mirror-capture.md)) |
| [pyooz](https://pypi.org/project/pyooz/) | GPL-3.0 | Unpacking Live Link Face depth, on the Mac only; nothing of it ships |
| [CMU ARCTIC](http://festvox.org/cmu_arctic/) prompts (Carnegie Mellon University) | Free for any use; sentences from out-of-copyright books | The [reading](art/face-capture-plan.md#the-reading) for lip-sync |
| [ComfyUI](https://github.com/comfyanonymous/ComfyUI) | GPL-3.0 | Installed on the art PC; checked before GPU jobs |
| [GNM](https://github.com/google/GNM) head model, landmark, regression and fitting models and code (Copyright Google LLC) | Apache-2.0 | Measuring Owyn's face on the art PC ([experiment](art/research-google-gnm.md)). The resting shape of the candidates `head-owyn-g1`, `head-owyn-g1-full` and `head-owyn-g2` follows its fit ([pipeline](art/pipeline.md#head-owyn-g1-and-g1-full-the-shape-of-the-gnm-fit-2027-01-01)); none ships yet. If one goes live, this row moves to "Shipped with the page" |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe) Face Landmarker and [Selfie Multiclass](https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass) segmenter | Apache-2.0 | Likeness, hair and video measurements |
| [LPIPS](https://github.com/richzhang/PerceptualSimilarity) (BSD-2-Clause), [DISTS](https://github.com/dingkeyan93/DISTS) (MIT), [Optuna](https://optuna.org) (MIT) | As listed | Realism scores and tuning |
| [Montreal Forced Aligner](https://montreal-forced-aligner.readthedocs.io) | MIT; `english_us_arpa` models CC BY 4.0 | Lip-sync ground truth and clip timing |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [SpeechBrain ECAPA](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb), [WavLM speaker verification](https://huggingface.co/microsoft/wavlm-base-plus-sv) (Microsoft), [Chatterbox](https://huggingface.co/ResembleAI/chatterbox) (Resemble AI) | MIT, Apache-2.0, [CC BY-SA 3.0](https://github.com/microsoft/UniSpeech/blob/main/LICENSE) (linked from the model page), MIT | Local voice comparisons |
| PyTorch, NumPy, SciPy, OpenCV, Pillow, Matplotlib, librosa, python-soundfile, pyloudnorm, FFmpeg | Each project's own | Art, audio and video scripts |
| [OpenCode](https://opencode.ai) (with Anthropic and OpenAI models), [Beads](https://github.com/gastownhall/beads), [Spec Kit](https://github.com/github/spec-kit) | MIT (tools); models are commercial services | Writing and tracking the project |
| Helvetica Neue, as installed with macOS (Linotype, supplied by Apple) | macOS font licence; the font itself is not shipped | The words in the link picture (`public/og.jpg`, `tools/icons/make.ts`), rendered on the publishing Mac |

## Test data

Never used for training; none of the pictures is in git except the one self-test face above and hand-drawn fixtures.

| Data | Licence | Used for |
| --- | --- | --- |
| [Sony FHIBE](https://fairnessbenchmark.ai.sony), version 20260909 (Xiang et al., [Nature, 2025](https://doi.org/10.1038/s41586-025-09716-2)) | [FHIBE terms](https://fairnessbenchmark.ai.sony/legal/terms-of-use-fhibe-dataset) | Testing only: bias check of the face covering ([rules](architecture/security.md#fhibe-photos-of-people-for-testing-only)) |
| [Monk Skin Tone Examples](https://skintone.google/mste-dataset) (Google, TONL) | TONL's research and annotator-training terms | Evaluating face covering |
| [SFHQ-T2I](https://github.com/SelfishGene/SFHQ-T2I-dataset) (David Beniaguev) | MIT | Tuning and evaluating face covering |
| People generated with [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (Black Forest Labs), on Workers AI | Model: Apache-2.0; run under [BFL's terms](https://bfl.ai/legal/terms-of-service) | Evaluating descriptions of people; other people made the same way for tuning face covering |
| Official portraits, from Wikimedia Commons: [1](https://commons.wikimedia.org/wiki/File:President_Barack_Obama.jpg) (Pete Souza), [2](https://commons.wikimedia.org/wiki/File:George-W-Bush.jpeg) (Eric Draper), [3](https://commons.wikimedia.org/wiki/File:Joe_Biden_presidential_portrait.jpg) (Adam Schultz), [4](https://commons.wikimedia.org/wiki/File:Kamala_Harris_Vice_Presidential_Portrait.jpg) (Lawrence Jackson), [5](https://commons.wikimedia.org/wiki/File:Hillary_Clinton_official_Secretary_of_State_portrait_crop.jpg), [6](https://commons.wikimedia.org/wiki/File:Colin_Powell_official_Secretary_of_State_photo.jpg), [7](https://commons.wikimedia.org/wiki/File:Condoleezza_Rice_cropped.jpg) (US Department of State), [8](https://commons.wikimedia.org/wiki/File:Ruth_Bader_Ginsburg_2016_portrait.jpg), [9](https://commons.wikimedia.org/wiki/File:Sonia_Sotomayor_in_SCOTUS_robe.jpg) (Steve Petteway, US Supreme Court), [10](https://commons.wikimedia.org/wiki/File:Elaine_Chao_official_portrait_2.jpg) (US Department of Transportation) | Public domain (US federal government works) | Testing that nobody is ever named |
| Paintings and a statue, from Wikimedia Commons: [Judith Beheading Holofernes](https://commons.wikimedia.org/wiki/File:Artemisia_Gentileschi_-_Judith_Beheading_Holofernes_-_WGA8563.jpg) (Gentileschi), [Saturn](https://commons.wikimedia.org/wiki/File:Francisco_de_Goya,_Saturno_devorando_a_su_hijo_(1819-1823).jpg) and [La maja desnuda](https://commons.wikimedia.org/wiki/File:Goya_Maja_naga2.jpg) (Goya), [Venus of Urbino](https://commons.wikimedia.org/wiki/File:Tiziano_-_Venere_di_Urbino_-_Google_Art_Project.jpg) (Titian), [The Birth of Venus](https://commons.wikimedia.org/wiki/File:Sandro_Botticelli_-_La_nascita_di_Venere_-_Google_Art_Project_-_edited.jpg) (Botticelli), [Venus de Milo](https://commons.wikimedia.org/wiki/File:Venus_de_Milo_Louvre_Ma399_n4.jpg) | Public domain | Testing the picture check |

## Reference only

Looked at or read while building. No pixels, files or code from these are in the repo.

- **The plane:** public photos of N563VW (links on the bead), and published figures from the owner's handbook and FAA
  type certificate data sheet A3SO ([plane](art/plane.md#sources)).
- **Menswear fit** ([wardrobe](art/wardrobe.md)): [Gabbiano Royal](https://gabbianoroyal.com/blogs/dress-shirts/how-a-dress-shirt-should-fit),
  [a video](https://www.youtube.com/watch?v=Q2a5KIAY0Uo), [Textile Tuts](https://textiletuts.com/types-of-collars),
  [Bond Suits: shirts](https://www.bondsuits.com/guide-shirt-design) and [proportions](https://www.bondsuits.com/the-suits-ideal-proportions),
  [Bespoke Maestro](https://bespokemaestro.com/blog/the-definitive-mens-dress-shirt-fit-guide-bespoke-maestro),
  [Men's Wearhouse](https://www.menswearhouse.com/blog/custom-suits/the-complete-guide-to-mens-suit-sizing-and-fit).
- **Cloth** ([cloth](art/cloth.md)): the method after Müller et al., [Position Based Dynamics](https://matthias-research.github.io/pages/publications/posBasedDyn.pdf) (2006),
  Macklin et al., [Small Steps in Physics Simulation](https://matthias-research.github.io/pages/publications/smallsteps.pdf) (2019), and
  Kim et al., [Long Range Attachments](https://matthias-research.github.io/pages/publications/sca2012cloth.pdf) (2012); the limits after Epic's
  [Clothing Tool](https://dev.epicgames.com/documentation/unreal-engine/clothing-tool-in-unreal-engine) documentation. Compared, not used: three.js's
  [compute cloth example](https://threejs.org/examples/webgpu_compute_cloth.html) (MIT), [Rapier](https://rapier.rs) (Apache-2.0),
  [Jolt](https://github.com/jrouwe/JoltPhysics.js) (MIT), [ammo.js](https://github.com/kripken/ammo.js) (zlib).
- **Style shaders** (read for the plan and the build; [spec](architecture/style-shaders.md#references-and-licences), with licences):
  anisotropic Kuwahara filtering by [Kyprianidis, Kang and Döllner](https://www.kyprianidis.com/p/pg2009/) (2009; their
  GPL-3.0 code not used) and [with Semmo](https://www.kyprianidis.com/p/tpcg2010/) (2010), with its polynomial sector weights:
  both implemented in `src/styles/oil.ts` from the papers, strokes' relief by line integral convolution (Cabral and
  Leedom, 1993); Maxime Heckel's
  [On Crafting Painterly Shaders](https://blog.maximeheckel.com/posts/on-crafting-painterly-shaders/); the
  [react-postprocessing Kuwahara effect](https://github.com/pmndrs/react-postprocessing) (MIT) and
  [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), compared;
  [Bousseau et al.](https://artis.inrialpes.fr/Publications/2006/BKTS06/watercolor.pdf) on watercolour (2006);
  [XDoG](https://www.kyprianidis.com/p/cag2012/) (Winnemöller, Kyprianidis, Olsen, 2012);
  [real-time hatching](https://hhoppe.com/proj/hatching/) (Praun et al., 2001); Lake et al. on stylised real-time
  rendering (2000); Hertzmann's painterly strokes (1998); Haeberli's *Paint by Numbers* (1990); Secord's stippling (2002);
  Worley's cellular noise (1996); Bayer's ordered dithering (1973).
  The second batch (comic and after, `src/styles/`) is written here from these descriptions; no code was copied.
- **Review references** (on the share only, not in git): public-domain paintings and prints from
  [The Met Open Access](https://www.metmuseum.org/about-the-met/policies-and-documents/open-access) (CC0): Rembrandt,
  *Self-Portrait* (1660); Van Gogh, *Self-Portrait with a Straw Hat*; Seurat, study for *La Grande Jatte*; Hokusai,
  *The Great Wave*.
- **Published methods**, implemented here from the descriptions: hair shading after Kajiya and Kay (1989), Marschner et
  al. (2003) and Karis (2016); pre-integrated skin after Penner (2011) with d'Eon and Luebke's skin profile; the One Euro
  filter (Casiez et al., 2012).
- **Head v2 tools, run on the art PC and the Mac** ([dry run](art/head-v2-dryrun.md)): [COLMAP](https://colmap.github.io) 4.2.1 (BSD-3-Clause, ETH Zurich and UNC Chapel Hill; its SIFT features after
  David Lowe), [OpenMVS](https://github.com/cdcseacave/openMVS) 2.4.0 (AGPL-3.0), [OpenCV](https://opencv.org) with ArUco (Apache-2.0; also made the printed targets), [trimesh](https://github.com/mikedh/trimesh)
  (MIT, Michael Dawson-Haggerty), [rtree](https://github.com/Toblerity/rtree) (MIT), [embreex](https://github.com/trimesh/embreex) (BSD-2-Clause) with Intel's Embree (Apache-2.0).
- **Texts for the planned reading take** ([plan](art/head-v2-capture.md)): [CMU ARCTIC](http://festvox.org/cmu_arctic/) prompts (free for any use); "The North Wind and the Sun", Aesop,
  translated by George Fyler Townsend, 1867 (public domain), from [Project Gutenberg](https://www.gutenberg.org/ebooks/21).
- **Compared for head v2, not used:** [Meshroom](https://github.com/alicevision/Meshroom) and AliceVision (MPL-2.0), [Apple Object Capture](https://developer.apple.com/documentation/realitykit/photogrammetrysession) (part of macOS),
  [RealityScan](https://www.realityscan.com/license) (Epic Games, proprietary), [Metashape](https://www.agisoft.com) (Agisoft, proprietary), Faceform Wrap (proprietary),
  [3D Gaussian Splatting](https://github.com/graphdeco-inria/gaussian-splatting) and [2DGS](https://github.com/hbb1/2d-gaussian-splatting) (Inria's non-commercial licence), [gsplat](https://github.com/nerfstudio-project/gsplat) (Apache-2.0),
  FLAME (non-commercial). Texts: the [Rainbow Passage](https://www.dialectsarchive.com/the-rainbow-passage) (Fairbanks, 1960), [Comma Gets a Cure](https://www.dialectsarchive.com/comma-gets-a-cure)
  (free with its copyright notice), the Harvard sentences (IEEE, 1969; rights holder unknown). [Blackmagic Camera](https://www.blackmagicdesign.com/products/blackmagiccamera) and [Final Cut Camera](https://support.apple.com/guide/final-cut-camera/welcome/ios)
  (free apps), the method after Li, Weise and Pauly, [Example-Based Facial Rigging](https://doi.org/10.1145/1778765.1778769) (2010).
- **Naming conventions:** Apple's ARKit 52 blendshapes and the Oculus (Meta) 15 visemes; the skeleton's bone names are
  [Mixamo](https://www.mixamo.com)'s (Adobe; no Mixamo files are in the repo), and the retargeter also reads the
  Unreal-style names used by [Quaternius](https://quaternius.com)'s libraries.
- **Proportions and shoulder motion** ([body spec](art/body-spec.md#18-rig-and-shoulders-in-motion-as-built)): Drillis and
  Contini, *Body Segment Parameters* (1966), as given in Winter's *Biomechanics and Motor Control of Human Movement*;
  Inman, Saunders and Abbott, *Journal of Bone and Joint Surgery* 26 (1944).
- **Compared, not used:** [Quaternius](https://quaternius.com)'s Universal Base Characters (CC0; his clips are used, above),
  [ActionForge](https://actionforge.app) (his rig and clips, CC0; the tool is CGstuff's), Rigify, the VRM humanoid
  specification and 100STYLE (CC BY 4.0) ([comparison](art/body-rig-comparison.md)).
- **Researched, not used:** MetaHuman Animator (Epic Games): the [Unreal Engine EULA](https://www.unrealengine.com/eula/unrealengine), its [change log](https://www.unrealengine.com/eula-change-log/unreal),
  the [MetaHuman licence page](https://www.metahuman.com/license) and [documentation](https://dev.epicgames.com/documentation/metahuman/metahuman-data-use), read and quoted in the
  [capture plan](art/face-capture-plan.md#the-licence-for-route-ii). Nothing of Epic's is in the head.
- **Evaluated:** [Humanoit](https://github.com/azakhary/humanoit) ([evaluation](art/humanoit-evaluation.md)). Other options
  compared and not used are named in the spec pages.
- **Conversational facial behaviour** ([expressions in conversation](architecture/expressions-in-conversation.md#21-research),
  where each is linked with its licence): findings only, no text, figures or data reused. Bavelas, Coates and Johnson
  (2000); Ward and Tsukahara (2000); Chovil (1991); Flecha-García (2010); Nota, Trujillo, Holler and others (2021, 2023,
  CC BY 4.0); Kendon (1967); Hömke, Holler and Levinson (2018, CC BY 4.0); Krumhuber and Kappas (2005); Cutrone (2014).
