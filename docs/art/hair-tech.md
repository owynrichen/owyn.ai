# Hair tech: next-gen realistic hair and beard on the web

Last reviewed: 2026-12-24

Spec for owyn-9ah.26. Owyn (2026-12-23): "The hair and beard need to look more realistic, it feels very early 2000s
video game right now."

**Superseded for planning by [hair-and-beard-spec.md](hair-and-beard-spec.md) (owyn-9ah.41: grooming, curl at
length, density, tiers, dynamics and wind, evaluation).** This page remains the record of the first round.

Status: written 2026-12-23. Phase 1 steps 1–3 built 2026-12-23: realism metrics (owyn-9ah.27, likeness-tests.md),
Marschner + melanin shading (owyn-9ah.28, head-owyn-a8a), beard shells (owyn-9ah.29, head-owyn-a8b).
Beard strands 2026-12-24 (owyn-9ah.62): the shells are now only the low tier's beard, see the spec's Path B2.
Flakes fix 2026-12-23 (owyn-9ah.40, head-owyn-a9): flow-field strand tangents and card-widened lobes in the client
(per-card tangents gave each card its own glint), highlights toned to `hairSpec` 0.35, narrower longer overlapping
scalp strips, a scalp shell undercoat, denser beard/sideburn shells, and an ear exclusion mask (`EAR_CLEAR`).

## Where we were (head-owyn-a5)

- ~33k triangles of alpha-tested strand cards (scalp `hair` ~19k, `facial-hair` ~14k), one 2048² procedural strand
  atlas (16 x 4 tiles, `tools/blender/head_a4_hairtex.py`), Kajiya-Kay with two shifted highlights, alpha-to-coverage,
  six springs for sway (`src/hair.ts`, [client.md](../architecture/client.md#hair-srchairts-head-owyn-a4)).
- Beard and brows follow the jaw because every head shape key is transferred to the cards; the facial-hair morph
  deltas dominate the GLB (owyn-9ah.23).
- Note the card budget in the owyn-likeness skill (hair ≤ 10k tris) is already exceeded 3x; the phone tiers still
  hold (SwiftShader FPS went up a3 → a4), so the real limit is overdraw and morph data, not triangles.

Why it reads as "early 2000s": (1) the atlas is procedural, so the strands have no real clumping, flyaway or
root/tip structure, and every card shows the same texture statistics; (2) Kajiya-Kay is a cosine lobe with no
transmission (TT) or proper secondary (TRT) colour, so highlights look like a plastic stripe instead of a soft
broken band; (3) no hair self-shadowing, so the volume is uniformly lit and the beard looks like a painted shell;
(4) cards are few and wide, so the silhouette is a set of ribbons with hard edges; (5) the beard is cards on a
surface, where a short beard and stubble are really a dense field of short strands seen mostly end-on.

## Sources and how they were checked

Web search returned no results during this session, so sources were fetched directly or come from well-known
papers and docs (marked *not re-fetched*). Re-verify licences before adopting anything.

| Source | Date | Checked |
| --- | --- | --- |
| WebKit, "News from WWDC25: web technology coming this fall in Safari 26 beta" (WebGPU ships in Safari 26 for macOS, iOS, iPadOS, visionOS; "supersedes WebGL ... preferred for new sites") https://webkit.org/blog/16993/ | 2025-06 | fetched 2026-12-23 |
| three.js examples list (`examples/files.json`, dev branch): has `webgpu_compute_*` (particles, cloth, sort_bitonic, prefix_sum), `webgpu_gaussian_splat`, `webgpu_materials_sss`, `webgpu_lines_fat*`; **no hair, fur or strand example** | 2026-12 | fetched 2026-12-23 |
| Unity demo-team hair (`com.unity.demoteam.hair`, from *Enemies*): strand authoring/sim/render, Alembic import, needs compute; **Unity Companion License (Unity-dependent projects only)** | 2020-2024 | fetched README + LICENSE 2026-12-23 |
| AMD TressFX 4.1 (GPUOpen): strand sim/render, DX12/Vulkan sample; MIT-style GPUOpen licence | 2020 | README fetched; licence *not re-fetched* |
| Unreal Engine 5.x "Hair Rendering and Simulation" docs: grooms with LODs of strands → cards → meshes, "Strands Texture Generation" (bake card textures from a groom) | UE 5.x docs, 2026 | fetched 2026-12-23 |
| Bhokare, Montalvo, Diaz, Yuksel, "Real-Time Hair Rendering with Hair Meshes" (hair meshes expanded to strands on the GPU, 100 characters in real time) https://www.cemyuksel.com/research/hairmesh_rendering/ | SIGGRAPH 2024 | fetched 2026-12-23 |
| GaussianAvatars (Qian et al., CVPR 2024): **CC BY-NC-SA 4.0** and built on FLAME (non-commercial) | 2024 | LICENSE fetched 2026-12-23 |
| Spark (World Labs), Gaussian-splat renderer for three.js: **MIT** https://github.com/sparkjsdev/spark | 2025 | fetched 2026-12-23 |
| Blender manual, Hair Nodes (geometry-nodes hair assets on hair curves) | Blender 5.3 manual | fetched 2026-12-23 |
| Marschner et al., "Light Scattering from Human Hair Fibers" (R, TT, TRT lobes) | SIGGRAPH 2003 | *not re-fetched* |
| Zinke et al., "Dual Scattering Approximation for Fast Multiple Scattering in Hair" | SIGGRAPH 2008 | *not re-fetched* |
| Yuksel & Keyser, "Deep Opacity Maps" | Eurographics 2008 | *not re-fetched* |
| Karis, "Physically Based Hair Shading in Unreal" (cheap Marschner fit used for cards and strands) | SIGGRAPH 2016 PBS course | *not re-fetched* |
| Tafuri, "Strand-based Hair Rendering in Frostbite" (visibility buffer, software rasterised strands, LODs) | SIGGRAPH 2019 Advances course | *not re-fetched* (EA's page 404s now) |
| Jansson et al., EA SEED / Frostbite physics-based hair and the Unity HDRP Hair shader ("Physical" Marschner and "Approximate" KK modes) | 2019-2023 | *not re-fetched* |

## Options

Device tiers below: **desktop** = any discrete or Apple-silicon GPU; **mid phone** = recent Android with Adreno 6xx/7xx
or Mali-G7x; **iOS** = Safari on A14+ (iOS 26 has WebGPU). Costs are estimates against our measured frame (v2 skin
high ≈ 6 ms at 390x844@2x on the dev Mac, client.md), not measurements.

### 1. Better hair cards (what shipping games do)

What AAA does in 2024-2026: a real strand groom is the source of truth; cards are an LOD generated from it (UE
"cards" LOD with strands-texture generation; Frostbite and Unity ship strands on high-end and cards below). Cards are
many and thin (MetaHuman card LODs are tens of thousands of triangles for a short haircut), textured from the groom
itself, and shaded with a Marschner approximation.

- **Groom-baked textures.** Render small patches of a real Blender groom (hair curves) orthographically into an atlas
  with several channels: coverage/alpha, depth (per-texel offset from the card plane, for parallax-ish shading and
  shadowing), root-to-tip gradient, per-strand ID (random hue/roughness/shift per strand), flow/tangent (so the
  highlight follows each strand, not the card), and AO. This removes the procedural look: clumps, crossings and
  flyaways come from a groom. We can do the bake ourselves in Blender (Cycles AOVs of curves on a camera facing each
  patch); no paid tool needed.
- **More, thinner cards**, packed by layer (under-layer opaque-ish, mid, flyaways), oriented along the groom's
  guides, with the silhouette layer narrow. Budget ~30-45k hair tris is fine; overdraw (layers x screen area) is
  the cost that matters on phones.
- **Marschner-style shading** (Karis 2016 fit): R (white, shifted toward root), TT (forward scatter, strong when
  backlit, tinted by absorption), TRT (tinted, shifted toward tip, with glints), plus a cheap **dual-scattering**
  term (Zinke 2008, Karis's fit) for the soft multiply-scattered colour of light hair (Owyn's is light brown going
  grey, where multiple scattering dominates). Melanin-based absorption gives the salt-and-pepper beard physically
  instead of by painting. Per-strand ID drives shift/roughness/melanin jitter. Replaces KK in the same
  `onBeforeCompile` patch.
- **Transparency**: keep alpha-to-coverage (it already works with MSAA, no sorting). Add a blue-noise/temporal
  dither only where A2C has few samples (low tier without MSAA). Fully sorted blending (OIT) is not worth it on
  phones.
- **Self-shadowing**: cheapest first: (a) baked per-vertex/per-texel hair AO and "depth into the volume" from the
  groom, used as an opacity proxy for the key light (fakes deep opacity maps, free at runtime); (b) on high tier a
  single deep-opacity-style map from the key light (3-4 layers, Yuksel 2008) rendered from the cards, ~0.5-1 ms.

| | desktop | mid phone | iOS |
| --- | --- | --- | --- |
| Cost | +0.3-1 ms (shader + optional DOM) | +1-2 ms if cards double (overdraw); shader ALU modest | same as mid phone |
| Realism gain | large: real structure, highlights, depth | large | large |

Effort: medium-high (groom + bake script + atlas contract v2 + shader). Licences: none (our code, Blender GPL tool
output is ours). Fit: excellent, same GLB/morph pipeline, WebGL2, all tiers. Risk: the cards' morph deltas grow with
card vertices; mitigate per owyn-9ah.23 (transfer only the keys that move each region, sparse accessors).

### 2. Real strand rendering on the web (WebGPU)

- **Platform**: WebGPU is now on Chrome/Edge desktop and Android, and in Safari 26 on iOS/iPadOS/macOS (WebKit, June
  2025, shipped with iOS 26 in autumn 2025). So a WebGPU tier is reachable on most current devices; WebGL2 stays the
  fallback.
- **three.js**: `WebGPURenderer` + TSL have compute (`webgpu_compute_*`, bitonic sort, prefix sum) and instanced
  line rendering, but there is no hair/strand example or library (files.json, Dec 2026). We would write: strand
  buffers (from the Blender groom, exported as a custom binary, not glTF; glTF has no curves), a compute skinning pass
  that attaches roots to head triangles and applies the beard's jaw/mouth morphs (sample the morphed head surface at
  each root's barycentrics, then rigid-frame the strand), and either (a) instanced camera-facing ribbons with
  analytic coverage, MSAA and A2C, or (b) Frostbite-style compute software rasterisation of sub-pixel segments into a
  visibility buffer with per-pixel K-buffer blending. (a) is the realistic first spike; (b) is research-grade work.
- Switching the whole client to `WebGPURenderer` would mean porting the `onBeforeCompile` patches in `skin.ts` and
  `hair.ts` to TSL nodes: that port is the bigger cost, not the strands.
- **Strand counts** (estimates, ribbons with 4-8 segments): desktop 50-150k strands comfortably (a short haircut is
  ~60-100k real hairs; a short beard ~20-30k visible); mid phone ~15-30k with heavy overdraw cost; iOS similar to
  mid phone with thermal throttling over a long installation-style session. So phones get "strands for the beard,
  cards for the scalp" at best; full strand hair is a desktop feature.
- **LOD**: strands when the head is large on screen (our default framing is a close-up, so this is always), cards
  otherwise; in practice our LOD is per device tier, not per distance.
- Prior art: Unity's hair (UCL, Unity-only, use as reference not code), TressFX (MIT-style, HLSL, porting reference),
  Yuksel's hair meshes (2024 paper; algorithm reference). None is drop-in for three.js.

Effort: high (renderer port + strand pipeline + per-tier fallback). Realism: highest for silhouette, beard and
motion. Risk: two render paths to maintain, WebGPU driver variance on Android, the 5-10 MB GLB budget does not cover
strand data (100k strands x 8 points x 3 floats ≈ 10 MB raw, so quantise to 16-bit and generate in-between strands
at runtime from guides).

### 3. Hybrids for short hair: shells, instanced stubble, Gaussian splats

- **Fur shells for stubble and the short beard** (strongest cheap win). Draw the head mesh N times (8-16 shells high,
  4-6 mid, 0-2 low) offset along the normal up to the beard length, with a noise/strand-mask texture discarding
  everything but the strand cross-sections, combed by a flow map. Because the shells are the head mesh itself in the
  vertex shader, they follow every morph target (jaw, mouth, visemes) for free and add **zero GLB bytes and no morph
  deltas**, which also frees the facial-hair morph budget (owyn-9ah.23). Weak spots: silhouette (shells show as
  layers edge-on) and longer hair; fix with a few fin or card strips along the jaw silhouette and keep the
  moustache's longer strands as cards. Cost: N x the beard area of fragment work (restrict shells to a beard-region
  index buffer, not the whole head): ~0.3-1 ms high, 0.5-1.5 ms mid phone at 4-6 shells. WebGL2, all tiers.
- **Instanced stubble strands**: thousands of tiny instanced quads/lines on the chin, rooted by barycentrics on the
  head and morphed by reading the morphed head positions (needs the morph result in a texture or compute: easy in
  WebGPU, awkward in WebGL2). Better silhouette than shells, more work; a WebGPU-tier upgrade of the shells.
- **Gaussian-splat heads** (GaussianAvatars and successors): photoreal hair from multi-view video, but (a) the
  well-known ones are non-commercial (GaussianAvatars CC BY-NC-SA 4.0 and FLAME-based), (b) they need multi-view
  capture rigs, not a phone scan, (c) driving them from our ARKit/viseme keys means FLAME or a re-rig, (d) splats
  are a separate renderer (Spark, MIT, works with three.js; three.js also has `webgpu_gaussian_splat`) with large
  downloads (tens of MB) and sorting cost on phones. A **static** splat of hair only (from the Scaniverse scan,
  which can export splats) attached rigidly to the skull is technically possible with Spark, but lighting is baked
  (no relighting with our rig) and it will not match the mesh-rendered face. Not recommended now; revisit for the
  installation.

### 4. Neural / learned approaches (installation tier)

On a local RTX GPU (art PC 2070 8 GB, or the proposed 3090 in local-engines.md) the options are: native strand
rendering (TressFX-class, or a desktop browser with WebGPU strands at full counts, the same code as Phase 2),
neural Gaussian avatars (non-commercial licences, see above), and image-space neural refinement (a per-frame
super-resolution/"neural render" pass over the hair region). The last is not practical: temporal flicker, latency
and VRAM competing with the voice stack (local-engines.md budgets the GPU for STT/LLM/TTS). Recommendation: the
installation runs the same web client on desktop-tier WebGPU at maximum strand counts with deep shadows; no
neural path until a permissively licensed, drivable hair model exists.

### 5. What the Scaniverse scan (owyn-9ah.4) gives us

- A dense textured mesh of the hair **envelope** (outer volume, hairline, part, crown whorl, beard thickness), not
  strands. That is exactly what a groom needs as a constraint; today the volume is guessed from photos.
- Pipeline (Blender, free): register the scan to the head (already planned for track B), then
  1. scalp/beard **root regions** from the scan's hairline/beard boundary (projected onto our head mesh);
  2. **outer envelope** = scan surface minus head; per-root length = distance along the growth direction to the
     envelope (beard thickness and hair volume measured, not guessed);
  3. **growth direction/flow** from the scan texture's strand orientation (structure tensor of the texture) and the
     photos, painted/combed into a vector field;
  4. guide curves with Blender **hair curves** (Add Empty Hair, comb/grow brushes) and geometry-node hair assets
     (Blender manual, Hair Nodes: generate, interpolate, clump, frizz, noise, "deform curves on surface");
  5. children by interpolation (Interpolate Hair Curves), clump/frizz for realism;
  6. this groom feeds Option 1's bake (patches → atlas, guides → card layout) and Option 2's strand export.
- Research tools that grow strands from scans/photos (NeuralHaircut, GaussianHaircut, HairStep, MonoHair, 2023-2024)
  exist but are research code with mostly non-commercial or unclear licences and heavy CUDA setups; at best a
  one-off reference for flow, not a pipeline dependency. *Licences not re-fetched; vet before any use.*
- Privacy: the scan and groom are photo-derived: they stay on the NAS share like the rest (AGENTS.md).

## Recommendation (phased)

**Phase 1: all devices, WebGL2 (recommended now).** In order:

1. **Measure first**: add hair-realism metrics to the likeness suite (below), so changes are judged against the
   photos, not by eye only.
2. **Marschner shading** (R/TT/TRT + dual-scattering fit + melanin absorption + per-strand ID jitter) on the current
   cards. Cheap, independent of the scan; likely the most visible single fix for the "plastic stripe" highlights.
3. **Beard and stubble as shells** from the head mesh (beard-region index buffer, flow map, strand-mask noise, 2-16
   shells by tier), with cards kept only for the moustache and jaw silhouette. Removes most facial-hair cards and
   their morph deltas (GLB smaller), and follows the jaw for free.
4. **Groom from the scan** (blocked on owyn-9ah.4): Blender hair curves constrained by the scan envelope.
5. **Groom-baked cards v2**: bake the atlas (alpha, depth, root-tip, ID, flow, AO) from the groom; denser, thinner
   cards laid out along the guides; atlas contract v2 in `hair.ts`; baked volume opacity as a self-shadow proxy.
6. **Owyn review** of Phase 1 vs a5.

Expected gain: from "game hair 2005" to roughly current mobile-game/MetaHuman-card quality at default framing; the
beard gains the most (shells + real absorption colour). Cost: ~+1-2 ms on phones at mid tier, GLB about the same
(more scalp card vertices, far fewer beard morph deltas). Risks: card morph data (mitigation in owyn-9ah.23), shell
silhouette layering (fins/cards on the jaw line), the groom being time-consuming art work.

**Phase 2: WebGPU tier for capable devices, with the Phase 1 card fallback.** Spike first: a WebGPU strand beard
(roots on the morphed head, ribbons, Marschner, A2C) at ~20k strands, then scalp strands from the same groom on
desktop. Includes the three.js `WebGPURenderer`/TSL port of skin and hair materials, so gate it on the spike showing
a clear visual win at an acceptable cost on an iPhone with iOS 26 and a mid Android. Gain: real silhouettes,
flyaways, strand-level motion. Cost: high engineering, two render paths. Risk: device variance, data size.

**Phase 3: installation.** Same client, desktop-tier strands at full counts, deep opacity shadows, higher
resolution; local GPU sharing per local-engines.md. Revisit Gaussian/neural hair only if a permissive, drivable
model appears.

### Measuring hair realism in the likeness suite

Extend `tools/likeness` (hair masks already exist: `hair.py`, `hairScores`) with per-region (scalp, beard,
moustache, brows) metrics against the photos at matching pose:

- **Orientation structure**: structure-tensor coherence and dominant-angle histogram (photo vs render); procedural or
  clumpy hair has wrong coherence (too uniform or too blocky).
- **Texture statistics**: band-pass energy spectrum (e.g. 3-4 octaves of a Laplacian pyramid) and LBP histograms
  in the hair region; chi-square/EMD distance. Catches "too smooth" and "too regular".
- **Edge softness**: width of the alpha/luminance transition across the hair silhouette and the beard boundary on
  skin (10-90 % rise in px, normalised by interocular distance); cards give hard edges.
- **Highlight structure**: luminance profile across the hair perpendicular to flow: peak count, width and
  colour (R white, TRT tinted) vs the photo; and the highlight's fragmentation (stripe vs broken band).
- **Colour and coverage**: the existing region ΔE and `beardCoverageErr`, plus per-pixel luminance variance for
  salt-and-pepper grey.
- **Temporal**: flicker (frame-to-frame high-frequency difference in the hair region during sway) to catch dither or
  aliasing regressions.

## Beads

owyn-9ah.27 metrics → .28 Marschner and .29 beard shells; owyn-9ah.4 scan → .30 groom → .31 baked cards v2 (also after .28); .32 Owyn review (after .28, .29, .31) → .33 WebGPU strand spike (also after .30) → .34 installation tier.
