# Hair and beard: lifelike grooming, rendering and motion (spec)

Last reviewed: 2026-12-31

Spec for owyn-9ah.41. Supersedes the plan in [hair-tech.md](hair-tech.md) (owyn-9ah.26), which stays as the
record of the first round (Marschner shading, beard shells, metrics). Written 2026-12-23. Docs only: the current
glitter/patchiness fix is owyn-9ah.40 and is not covered here except as a dependency.

## Why this spec

Owyn, 2026-12-23, on head-owyn-a8b: the scalp hair is patchy and reflects light too brightly; his hair is thinning
but not that patchy; the beard and sideburns are very patchy; there is no hair inside the ears; "When my hair gets
longer it curls up. I think we might need to do a broader research and spec task around hair and beards so it looks
more realistic and lifelike, and responds to movement/wind/etc."

His description (the target, until the scan lands):

| Feature | Target |
| --- | --- |
| Scalp colour | light brown; no grey on the scalp |
| Hairline | near normal, slightly high; no strong recession implied |
| Short state | neat, close to the head |
| Growth | curls as it grows; thinner on top when long |
| Beard | full, short, trimmed; moustache full |
| Grey | only light patches in the beard at the chin |
| Brows | slightly thick |
| Ears | a little fine hair in/at the ears (currently none) |

## Sources (searched 2026-12-23)

Web search worked this session. Dates are publication or page dates; "fetched" means read on 2026-12-23.

| Source | Date | What we use it for |
| --- | --- | --- |
| Chang et al., "Mapping the hair density, thickness and volume in normal and AGA subjects", JEADV Clin. Pract. | 2023-03 | male scalp density by site: parietal ~139/cm², frontal 115-127, temporal ~74-81; AGA 5-7 drops to ~104-122 |
| Barman et al. 1965 via BioNumbers BNID 116431 | 1965 / page 2026 | normal scalp 175-300 terminal hairs/cm² (mean 223) |
| "Logic of Hair Transplantation", PMC6371726 | 2019 | scalp ~500 cm², ~1 follicular unit/mm², ~2 hairs per unit, ~100k hairs |
| Maurer et al., "The male beard hair and facial skin", Int. J. Cosmet. Sci. | 2016-05 | beard 20-80 follicles/cm²; beard hair ~2x scalp diameter |
| keratin.com, "Beard hair biology" | 2024-02 | per zone: upper lip 80-110/cm², chin 70-120, upper cheek 30-80, lower cheek 20-40; beard 90-230 µm vs scalp 80-120 µm |
| myhair.ai blog citing Nwosu & Miteva (Skin Appendage Disord. 2023) and Dua (HTFI) | 2026-12-06 | chin and moustache densest; sideburn and neck lines sparsest |
| Blender 5.2/5.3 manual: Hair Nodes, Clump, Curl, Frizz, Interpolate, Blend Hair Curves | 2026-11/12 | groom node inputs (below) |
| scenario-labs `scenario-blender-hair` skill (numbers from Bystedt/Thommes/Schmidbauer tutorials) | 2026 | starting values: density maps, sub-clumps 1 mm/4 mm, frizz 2 mm, strays 10 % |
| FollicleFX (Blender 5 groom add-on; free Community tier 50k strands, Pro $79-149) | 2026-11 | modifier order clump → coil → frizz; optional, not required |
| Unreal Engine 5.8 docs, "Hair Physics overview" | 2026 | guides 5-10 % of strands; sim guides 4-32 points; GPU XPBD in Niagara |
| Müller et al., "Fast Simulation of Inextensible Hair and Fur" (FTL) | 2012 | follow-the-leader length constraint; used by most solvers below |
| Indiana Jones and the Great Circle strand hair, SIGGRAPH 2025 Advances | 2025-10 | shipping PBD/FTL strand sim, head SDF collisions (0.25 MB), density voxel grid for shadows |
| Huang et al., "Real-time LoD strand-based rendering" (EGSR 2025) | 2025-06 | aggregated BCSDF, cluster → thick-strand LoD, guide skinning |
| "High-performance real-time implicit strand hair via software rasterization", PACMCGIT | 2026-07 | software-raster strands with filtering at 1 spp |
| H. et al., "Augmented Mass-Spring model for real-time dense hair" (ICCV 2025) | 2025 | 7-15k strands in real time with CUDA; a 1,100-strand beard at 0.03 ms |
| Real-time physically guided hair interpolation (ACM TOG) | 2024-07 | interpolate forces rather than positions (reference, not needed) |
| Scthe/frostbitten-hair-webgpu (demo) | 2024-25 | WebGPU software-rasterised strands with analytic AA + OIT (Frostbite-style); licence to check |
| SETech "Strand Hair" WebGPU demo (split-e.net/demos/hair) | 2026 | browser XPBD guides, one thread per strand, ribbons built in the vertex shader from the solver buffer |
| sbobyn/three-avbd HAIR_AUTHORING.md | 2026-12 | three.js WebGPU guide sim + follower ribbons (density variation, clumping, taper); Blender groom export |
| vibegameengine/mesh-2-hair | 2026 | three.js TSL: FTL-XPBD guides with wind gusts and capsule colliders, guides in an RGBA32F texture skinned in the vertex shader |
| creategamecharacters/threejs-hair-shader (MIT) | 2026 | hair-card shader for WebGL + WebGPU/TSL; compact atlas R coverage, G root-tip, B variation |
| Zephyr3d hair docs | 2026 | cards vs strands guidance; strand sim WebGPU-only |
| SiTronXD/WebHairSim | 2021-11 | WebGPU Verlet guides + sphere colliders + fixed-step interpolation |
| WebKit, Safari 26 WebGPU (from hair-tech.md) | 2025-06 | WebGPU on iOS/iPadOS/macOS 26 |

None of the WebGPU projects is a drop-in dependency (vet licences before copying code); together they show the
recommended design (GPU guides, vertex-shader expansion) now runs in browsers.

## 1. Reference and analysis

### What makes short, thinning hair and a short beard read as real

**Coverage is a fine-grained, even fraction, not patches.** A hair 0.08 mm wide and ~20 mm long lying on the scalp
covers ~1.6 mm². At 150 hairs/cm² (normal parietal) that is 2.4 cm² of hair per cm² of scalp: several layers, so the
scalp is hidden. At ~100/cm² with finer hairs (thinning top) it is ~1.3 layers before overlap; by the Poisson
estimate the visible-scalp fraction is e^(−1.3) ≈ 27 %, spread *evenly* as thousands of sub-millimetre gaps. At
the default framing one screen pixel is ~0.3-0.5 mm, so this reads as a *lighter, skin-tinted haze*, not holes.
Our patchiness comes from the opposite statistics: a few wide cards leave gaps 5-20 mm wide (low spatial frequency),
which no real head has. Rule: **coverage variance must live above ~2 cycles/mm, not at 1-2 cycles/cm**, except for
real structure (part, crown whorl, hairline).

**Hierarchy of clumps.** Real hair groups at two or three scales: follicular units (1-4 hairs from one point),
small clumps (2-5 mm, from oil and combing), and larger locks (1-3 cm) that appear only at length. Short neat hair
shows mostly the first two; curls at length are locks. Clump tips spread (Blender's "Tip Spread"), roots don't.

**Root-to-tip variation.** Roots darker and denser (less light reaches them, shadowing), tips thinner (taper over the
last 10-20 %), slightly lighter and more translucent. Thinning hair is also *finer*, not only sparser.

**Flyaways and strays.** 2-10 % of strands leave the layer (a few mm for short hair), and they are what catches the
backlight. Too few = helmet; too many = frizz.

**Hairline, sideburns and ear.** The frontal hairline is a 5-10 mm gradient of fine, short, lighter (vellus-like)
hairs, not a line; the temples (temporal density ~75/cm², about half the crown) are sparser and directed down and
back. The **sideburn** is where scalp hair (down, back) meets beard (down, forward): density stays continuous, the
direction rotates over 1-2 cm, and the hairs get coarser and shorter. Hair inside and on the ear (tragus,
antitragus, a few on the helix rim) is short, sparse, light and mostly seen against the ear shadow.

**Short beard.** Densest on the upper lip (80-110/cm²) and chin (70-120), lower on the cheeks (20-80) and sparsest
at the cheek line and neck line; beard hairs are about twice the scalp diameter and wavy/coarse, so even a
2-6 mm trimmed beard reads as a dense, matte, slightly fuzzy layer whose *edge* is soft (density falls over
5-15 mm on the cheek and neck, trimmed slightly sharper on a groomed beard). A real beard is *not* patchy at the
centre; Owyn says his is full. The look comes from growth direction, which varies smoothly: down on the cheeks,
down and forward on the jaw, converging/whorled under the chin, down and outward from the philtrum on the
moustache, and swirling on the neck. Grey: individual white/unpigmented hairs mixed in (salt-and-pepper), in two
or three soft patches at the chin, not a separate grey layer.

**Shading.** Light-brown hair is dominated by multiple scattering (soft, warm, low contrast), with a broad, broken
primary highlight (R) and a warmer secondary (TRT). Bright narrow highlights mean the roughness is too low, the
highlights are not broken up per strand, or there is no self-shadowing. Short beards are almost matte: the
highlight is spread over the many orientations of seen-end-on hairs.

### Capturing Owyn without sending photos to AI APIs

Photos and anything derived from them stay on the NAS share and must not go to hosted AI models. Local tools
(Blender, Python/OpenCV, the likeness suite on the art PC or dev Mac) may read them.

| Input | How | What we measure locally (scripts, no AI APIs) |
| --- | --- | --- |
| Scaniverse scan (owyn-9ah.4) | already planned; add: hair dry and as worn, one session short and (later) one long; even light | hair **envelope** (outer volume), hairline/sideburn/beard boundary curves, beard thickness per region, crown whorl position |
| Photo set (existing 14 + an add-on set) | add close-ups at ~30 cm with a ruler or coin in frame: crown from above, hairline, temples/sideburns both sides, chin under the jaw, moustache, ear; diffuse light plus one shot with a single side light | **density** by counting strands/gaps in 1 cm² patches (structure tensor and gap ratio), **flow direction** fields (structure-tensor orientation, combined over views), **grey ratio** and location (luminance/saturation of hair pixels on the chin), colour (median hair albedo under the diffuse shot), highlight width and contrast under the side light |
| Short video (10-20 s, phone) | slow head turns, nod, shake, a speaking line, and 5 s by a fan | spring frequency and damping of the fringe/crown (track the silhouette), how much short hair moves at all, beard stiffness (does it move? almost not) |
| Owyn's words | the table above; checkpoints in the review beads | length/curl behaviour (curl onset length, curl size) that we can't observe until it grows: ask for one old photo with long hair, measured locally only |

All derived maps (density, flow, grey) are textures on the NAS share, painted/cleaned in Blender; the GLB only
carries the per-vertex attributes the client needs (as `_beard*` already does).

## 2. Grooming: a parametric groom in Blender

### Tools

Blender 5.2 LTS / 5.3 hair curves with the built-in geometry-node hair assets (manual, Dec 2026): *Generate*
(Distribute/Interpolate Hair Curves from guides with a density attribute), *Guides* (Clump, Curl), *Deformation*
(Frizz, Noise, Blend, Displace, Shrinkwrap, Smooth, Trim, Set Length/Radius), *Read/Write* (Attach to surface,
Deform Curves on Surface). Free and scriptable through blendermcp. FollicleFX (Blender 5 add-on) is a faster
authoring option but its curl modifier is paid; not needed. No scan-to-strand research models (licences, CUDA).

### Design: one groom asset, parameters in, variants out

A single geometry-nodes group `owyn_groom` on a hair-curves object attached to the head (`Deform Curves on
Surface`, so shape keys carry the roots). Inputs are scalars plus painted maps on the head mesh (vertex
attributes, so they survive retopology by data transfer). The **length/curl** variants are presets of the same
group; nothing is regroomed.

| Parameter | Type | Default (short-neat) | long-curly | Notes |
| --- | --- | --- | --- | --- |
| `region` | int attr on head | scalp / hairline / temple / sideburn / ear / beard / moustache / brow / lash / neck | | painted once from the scan boundaries |
| `density` | float map, hairs/cm² | crown 100, top 110, sides 120, back 130, temples 75, hairline ramp 5-10 mm | top ×0.85 | Owyn thins on top; never below ~70 in the scalp interior |
| `strand_count` | int | 60k scalp render strands in Blender (≈ ¼-½ real), 25k beard | same | visual density is restored by `radius`; bake and export subsample |
| `length` | float + map (cm) | 2.5 top, 1.5 sides, 1.0 back/neck, 0.6 hairline | 7-10 top, 4-5 sides | the master knob |
| `radius_root`, `taper` | mm, fraction | 0.04 mm (render 0.06), taper last 20 % | | beard ×1.8 |
| `flow` | vector map | combed guides from scan + photo flow | same | guides are the flow; ~300-600 scalp guides, ~200 beard |
| `lift` | angle map | 15-25° from scalp, 5° nape | 35° top | volume = envelope fit |
| `clump_unit` | factor, dist | 0.6, 1 mm (follicular units) | | Clump node, guide distance 1 mm, mask 0.1 |
| `clump_small` | factor, dist, shape | 0.35, 4 mm, shape 0.3, tip spread 0.3 | 0.5 | |
| `clump_lock` | factor, dist | 0 | 0.7, 12-15 mm | locks only appear with curl |
| `curl_onset` | cm | 4.0 | | below this length no curl |
| `curl_full` | cm | 8.0 | | full curl from here |
| `curl_radius` | mm | 6 | 6-10 | wavy-curly (type 2C-3A) |
| `curl_pitch` | mm per turn | 25 | 20-30 | → Curl node `frequency = length / pitch` |
| `curl_phase_rand` | 0-1 | 1.0 | | Curl node Random Offset |
| `frizz` | mm, share | 0.3 mm on 100 % + 1.5 mm on 8 % (strays) | 1 mm / 12 % | cumulative on strays only |
| `noise` | mm, scale | 0.5 mm @ 3 mm | 2 mm @ 10 mm | breaks perfect parallelism |
| `melanin` | [eu, pheo] + jitter | scalp [0.17, 0.03] ±8 % per strand | | matches `HAIR_MELANIN` in `src/hair.ts` |
| `grey_map` | float map | beard chin patches 15-35 % unpigmented, 0 elsewhere | | per strand, not per region |
| `seed` | int | | | for A/B variants |

**Length-dependent curl.** Curl strength is a function of the strand's length, so trimming or growing one groom
moves between states continuously:

```
c(L)      = smoothstep(curl_onset, curl_full, L)           # 0 short, 1 long
Curl node: Factor = c(L), Curl Start = 0.35 (straight root section),
           Radius = curl_radius · lerp(0.6, 1.0, s),        # s = 0..1 along the strand: tighter near the root
           Frequency = L / curl_pitch,  Random Offset = curl_phase_rand
lock clumping  = clump_lock · c(L)                          # curls group into locks
lift          += 15° · c(L)                                 # curly hair stands off the scalp
density_top   *= lerp(1, 0.85, c(L))                        # thinner on top when long (Owyn)
```

The equivalent explicit model for the client and the baker (used when strands are generated on the GPU) is a helix
around the guide's tangent frame: `p(s) = g(s) + c·r(s)·(cos θ(s)·n + sin θ(s)·b)` with
`θ(s) = 2π·s·L/pitch + φ_strand`, plus low-frequency noise on r and pitch (±15 %) so curls are irregular, and a
per-lock shared φ so clumps curl together. Coily (type 4) hair would need radius 1-3 mm, pitch 3-6 mm and
per-strand rather than per-lock phase; not Owyn, but the same parameters cover it.

Presets: `short-neat` (current), `grown-3cm` (slight wave), `long-curly` (8-10 cm), `beard-trim-3mm`,
`beard-6mm`. The export step writes the preset name into the GLB/groom metadata.

### Beard, moustache, sideburns, brows, lashes, ears

- **Beard**: short strands (length 3-6 mm, map: longest at the chin, shorter on the cheek), density map from the
  zone values above scaled to "full" (upper lip 100, chin 100, jaw 80, cheek 55 tapering to 0 over 10 mm at the
  trimmed cheek line, neck 60 tapering over 15 mm at the neckline), flow map combed per region (down, forward on
  the jaw, converging under the chin, swirl on the neck), wave/frizz 0.3 mm, grey by `grey_map`. Coverage at these
  densities and 0.15 mm diameter is ~2-3 layers: never patchy in the interior; that is the acceptance criterion.
- **Moustache**: 8-15 mm, down and out from the philtrum, slight tip curl over the lip (must not enter the mouth:
  trim by the lip margin and keep clearance with jawOpen and visemes).
- **Sideburns**: a blend band where `flow = slerp(scalp_flow, beard_flow, t)` over 15 mm and `length`,
  `radius` and `density` interpolate; no gap, no density dip (Owyn: sideburns currently very patchy).
- **Brows**: grown in the client (`src/brows.ts`), as measured on his photos: 5-7.5 mm hairs, 600 per brow, lift low, up
  and out at the inner end, then sideways, then down at the tail ([client.md](../architecture/client.md), Hair).
- **Lashes**: grown there too: curved clumps on the lid's front edge, longest over the outer third.
- **Ears**: 30-60 short (3-6 mm), fine, light hairs on the tragus and in the concha, plus a few on the rim:
  cheap (a handful of cards or strands), and part of "no hair inside the ears".
- **Neck and hairline**: vellus fringe strands (0.02 mm, 3-5 mm, light) along the hairline and nape: the soft edge.

## 3. Rendering per device tier

### Why the current cards glitter and look patchy (context for .40)

Few wide cards, each with one normal and a narrow specular lobe, flash as a unit ("flakes"); gaps between cards are
large-scale holes; procedural atlas tiles repeat. The fix is not only shading: it is denser coverage plus specular
that is driven by *strand* tangents and *coverage*, not by the card.

### Path A: groom-baked cards v2 (all tiers, WebGL2)

1. **Bake from the groom** (Blender, Cycles AOVs or EEVEE, orthographic per patch): coverage, root-to-tip, strand
   ID, per-texel strand tangent (flow, 2 channels), depth into the layer, AO. Same patches baked for each preset
   (short-neat, long-curly).
2. **Layered cards along the guides**: an *underlayer* (wide, near-opaque, scalp-coloured-hair, hides the scalp
   evenly), a *main* layer of thinner cards following clumps, a *silhouette/flyaway* layer of very thin cards.
   Thinning on top = lower main-layer coverage over a uniform underlayer, not gaps. Budget 25-45k tris scalp.
3. **Normal bending**: shade each card with a normal bent toward the head-envelope normal (blend 0.5-0.7) so
   neighbouring cards light continuously instead of flashing individually; tangents from the baked flow.
4. **Coverage-weighted specular**: scale R and TRT by local coverage and by a strand-ID jitter of the shift (±3°)
   and roughness (0.3-0.45), and attenuate by baked AO/depth (a self-shadow proxy). Thin fringes get little
   specular; dense centres get a broken band.
5. **Matte multiple scattering** for light brown hair: dual-scattering fit dominant; R gain lowered
   (Owyn: "reflects light too brightly"). Target: highlight peak ≤ 1.6× the hair's diffuse mean under the
   key light (measured, below).
6. **Self-shadowing**: high tier, a 3-4 layer deep-opacity map from the key light (Yuksel 2008) rendered from the
   cards at 256-512²; mid and low use the baked proxy.

### Path B: beard shells v2 (all tiers)

The shells (`src/beard.ts`) stay the beard's core: they follow every morph for free. Improve them with the groom's
maps: density and length from the groom (per-vertex attributes baked from the groom, replacing hand-painted
`_beard`), **cell size by zone** (finer and denser at the lip and chin), clumped cells (2-4 hairs share a slant),
the sideburn blend band carried into the scalp underlayer, soft trimmed edges from the length map, and
**fins/short cards along the jaw and cheek silhouette** (shells show layering edge-on). Shells are the right
choice for a 3-6 mm beard at every tier; strands are only worth it at the high and installation tiers.

### Path B2: beard strands in WebGL2 (built, owyn-9ah.62)

Supersedes Path B at the high and mid tiers. Owyn, 2026-12-24, on shells of the right thickness: "the beard still looks
painted on". Shells only show depth at grazing angles; from the front, our default view, every layer lines up and the
beard is a flat sheet, and its cut-out cells leave a speckled edge. No shell setting fixes that, so the beard is now
hair geometry. Built in `src/strands.ts` ([client.md](../architecture/client.md), Hair).

| Option | For | Against |
| --- | --- | --- |
| Strands baked in Blender with their own shape keys | full groom tools | 42k strands × 78 keys: far over the GLB budget; every head rebuilt for each change |
| Strands in the GLB, roots bound by barycentrics | groom tools, small morph cost | a new export format and a rebuild per head |
| **Strands grown in the client from the head's maps** (chosen) | no GLB bytes, works on every head and key at once, tuned without Blender | grown at load (0.2–0.4 s); limited to what the maps describe |
| More or better cards | cheap | clumpy; the same painted look from the front |

Measured with the realism checklist ([realism-loop.md](realism-loop.md); before = `real2-*-n1`, after = `beardfinal-*`):

| Check (limit) | a9 | a10 | b3 |
| --- | --- | --- | --- |
| strand coherence (≥ 0.45) | 0.43 → 0.66 | 0.44 → 0.68 | 0.31 → 0.66 |
| contrast vs photos, log2 (≥ -0.4) | -0.74 → -0.32 | -0.72 → -0.35 | -0.81 → **-0.54** |
| apparent height, mm (≥ 3) | 2.2 → 3.6 | 1.9 → 3.9 | 2.0 → 3.3 |
| edge specks per cm² (≤ 30) | 515 → 5 | 516 → 4 | 206 → 2 |
| LPIPS beard (≤ 0.563) | 0.67 → 0.48 | 0.67 → 0.48 | 0.67 → 0.49 |
| cheek edge width, mm (4-15) | 8.6 → **3.2** | 8.4 → **3.2** | 7.9 → **3.2** |
| coverage error vs photos (≤ 0.15) | 0.16 → **0.21** | 0.17 → **0.22** | 0.26 → **0.20** |

Bold = still fails. `hair.scalpGap` also fails, and wrongly: it counts forehead skin between the fine hairs in front of
the hairline as a gap in the scalp. Frame time (dev Mac, headless Chrome, uncapped, a9, before → after): 390x844@2 high
7.4 → 8.7 ms, mid 6.6 → 6.9, low unchanged; 1280x800 high 3.8 → 5.1, mid 3.5 → 3.8. No phone measured yet.

Morphed roots come from a small CPU-filled texture: transform feedback isn't exposed by three.js, and sampling the
full morph texture in the vertex shader would cost 3 vertices × every active key per strand vertex. A groom from the
scan (owyn-9ah.30) can later replace the growing step and keep the storage, shader and tiers.

#### Adjustable length, density and colour (built, owyn-9ah.87, .80)

Owyn on the strand beard: "a little thick compared to my real beard", and "mine isn't speckled grey, but more grey in
spots". Both, and the colours, are now live settings with measured defaults: how it works in
[client.md](../architecture/client.md), Hair; what was measured in [likeness-tests.md](likeness-tests.md#hair-colour).

| Check (limit), a9 | before | new defaults |
| --- | --- | --- |
| strand coherence (≥ 0.45) | 0.66 | 0.62 |
| contrast vs photos, log2 (≥ -0.4) | -0.32 | -0.33 |
| apparent height, mm (≥ 3) | 3.6 | **2.8** (noise 0.26) |
| edge specks per cm² (≤ 30) | 5 | 1 |
| cheek edge width, mm (4-15) | **3.2** | **3.2** |
| coverage error vs photos (≤ 0.15) | **0.21** | **0.23** |
| LPIPS beard (≤ 0.563) | 0.48 | 0.44 |

The apparent height ends just under its limit: the limit guards against a painted-on look and was met by a beard Owyn
finds too thick. Strand-to-strand variation (1.35) is set so the contrast matches the photos again after thinning.
Frame rate is unchanged within noise (dev Mac, 390x844@2
high 115 → 129 fps, 1280x800 mid 272 → 279).

### Path C: WebGPU strands (high tier and installation)

Feasibility (Dec 2026): WebGPU ships in Chrome/Edge (desktop and Android) and Safari 26 (iOS/iPadOS/macOS). Several
browser demos now do strand hair: Frostbite-style software rasterisation with analytic AA and OIT
(frostbitten-hair-webgpu), XPBD guides expanded into vertex-shader ribbons (SETech, three-avbd, mesh-2-hair). The
design to adopt: **guides in a storage buffer, render strands generated in the vertex shader** (root barycentrics
on the morphed head + guide weights + per-strand offsets/curl phase), camera-facing ribbons, Marschner, MSAA +
alpha-to-coverage, deep opacity map. Software rasterisation is research-grade; only for the installation if
ribbons don't look good enough.

| | strands (render) | segments | notes |
| --- | --- | --- | --- |
| desktop / installation | scalp 60-100k, beard 20-30k | 8-12 (short), 16-24 (long-curly) | full Marschner + DOM; no cards except fallback |
| iOS 26 (A15+), recent Android (Adreno 7xx, Mali-G7xx Immortalis) | 15-30k scalp, beard via shells | 6-8 | thermal limit over minutes; measure, ship only if ≤ 4 ms total hair at 60 fps |
| mid / older Android, WebGL2 only | cards v2 + shells | | |

Strand LOD is per tier (our camera is always a close-up), with automatic downgrade by the existing FPS watchdog
(strands → cards), and thick-strand aggregation (EGSR 2025) only if needed. Moving the client to
`WebGPURenderer` means porting the `onBeforeCompile` patches in `skin.ts`, `hair.ts`, `beard.ts` and `eyes.ts`
to TSL: that port is the main cost and should be a separate bead.

### Recommended target per tier

| Tier | Scalp | Beard / moustache | Shading | Shadows | Motion |
| --- | --- | --- | --- | --- | --- |
| low (WebGL2, weak phones) | cards v2, single A2C pass | shells 3 | Marschner lite (R + MS), no TT | baked AO proxy | vertex-shader wind + springs |
| mid (most phones, WebGL2 or WebGPU) | cards v2 + edge pass | strands 20k (built) | full Marschner | baked proxy | springs → guide-skinned cards (CPU worker) |
| high (desktop, iOS 26 A15+) | WebGPU strands 15-60k (cards v2 if WebGL2) | strands 42k (built, WebGL2) | full Marschner + DOM | 512² DOM | GPU guides (compute) |
| installation (local RTX) | WebGPU strands 100k+, long-curly preset if Owyn wants | strands 30k + shells underlayer | full + DOM 1024² | DOM + contact shadow on skin | GPU guides + room wind |

**Installation.** Use the same web client in a kiosk browser (Chrome, WebGPU, D3D12/Vulkan) at
`?tier=install` (new): highest strand counts, 4k render, DOM 1024². An RTX 2070 (or the proposed 3090,
local-engines.md) handles 100k strands × 16 segments easily; GPU time is shared with the voice stack (STT/LLM/TTS),
so cap hair at ~4 ms/frame and measure VRAM (hair < 300 MB). A native renderer (Unreal 5.x grooms, TressFX) would
look best, but means a second avatar implementation (face rig, lip sync, protocol client): not recommended.

## 4. Dynamics

### Behaviour targets

- **Short-neat**: nearly rigid. Fringe tips ±1-2 mm on a fast head turn, settling in ~0.3 s; no visible
  movement from idle motion. The beard does not visibly move except with the jaw (shells already do that).
- **Long-curly**: curls bounce (lock-level spring, 2-3 Hz, damping 0.2-0.3), lag on turns 5-15 mm, wind lifts tips.
- **Wind**: a light breeze should visibly stir the fringe and the flyaways, more at length. Gusts, not a
  constant push.

### Method ladder

1. **Now (cards, all tiers)**: keep the six springs, but add a **procedural wind field** in the vertex shader
   (cheap, no state): `w(x,t) = dir · A · (0.6 + 0.4·gust(t)) · (fbm(x·k − dir·v·t) − 0.5)`, weighted per region
   (flyaways 1.0, mid 0.6, base 0.2, beard 0.03, brows 0) and by (along-card)². Gusts from a slow 1D noise
   (0.1-0.3 Hz). Parameters: direction, amplitude (mm), speed, gustiness. Respects `prefers-reduced-motion`.
2. **Guide-skinned cards and shells (mid+)**: export ~200-400 **simulation guides** (4-6 points each, scalp; ~40
   beard/moustache guides, very stiff) with each card vertex bound to 2-3 guides (weights + rest offset in the
   guide frame). Simulate guides with **PBD + follow-the-leader** (Müller 2012): Verlet integrate, gravity, wind,
   head inertia (roots move with the head transform and the morphed root triangle), FTL length, **local shape**
   stiffness (rest angle per segment) and **global shape** stiffness toward the groomed pose (roots strong),
   collisions with the head (2-4 spheres/capsules: cranium, face, neck, shoulders; or a 32³ SDF baked from the
   head, ~0.13 MB at 8 bit). 120 Hz fixed steps, interpolation to the frame.
   - **CPU in a Web Worker** (mid tier, WebGL2): 400 guides × 6 points × 2 substeps ≈ 5k point updates/step,
     well under 0.5 ms on a phone; send guide positions as a 400×6 RGBA32F/half-float texture each frame; the
     vertex shader skins cards/shells from it. No main-thread cost besides the upload (~40 KB/frame).
   - **WebGPU compute** (high/installation): one thread per guide, root to tip (as UE Niagara, Indiana Jones,
     SETech); render strands read guides from the storage buffer directly.
3. **Beard stiffness**: beard guides at global-shape stiffness ~0.95 and wind weight 0.03: they mostly follow
   jaw morphs. Moustache tips may move 0.2-0.5 mm with breath/wind (subtle realism).
4. **Curl bounce** (long-curly): simulate lock guides (1 per clump), keep the curl as a rest-shape offset in the
   guide frame (helix stays attached to the deforming guide) so curls stretch and bounce instead of straightening.

### Wind sources in the installation

- **Ambient**: preset breeze (`?wind=0..1`).
- **Room/fan**: a real fan in the installation: either a fixed direction preset, or the mic noise floor in the
  low band (fan rumble 20-150 Hz, after the VAD's high-pass) mapped to gust strength, gated off while anyone is
  speaking (the VAD state is known). Fun, cheap and safe; off by default on the web.
- **Visitor**: optional, the look-at's face position could set wind direction toward the visitor (gentle).

### Budgets

| Tier | Sim | Hair render (total incl. shells) | Data upload |
| --- | --- | --- | --- |
| low | 0 (vertex wind + springs) | ≤ 2.5 ms @ 390×844@1.25 | none |
| mid | ≤ 0.5 ms worker, ≤ 0.1 ms main | ≤ 3 ms | ≤ 50 KB/frame |
| high | ≤ 0.3 ms GPU compute | ≤ 4 ms | none (GPU) |
| installation | ≤ 0.5 ms | ≤ 4 ms at 4k | none |

Temporal stability is a requirement, not polish: dither and A2C noise must not shimmer as the hair moves
(evaluation below).

## 5. Pipeline: scan → groom → export

```mermaid
flowchart LR
  S[Scaniverse scan<br/>owyn-9ah.4] --> R[register to head<br/>track B]
  P[photos + close-ups + video<br/>local measurement only] --> M[density / flow / grey maps<br/>on head mesh]
  R --> E[hair envelope + boundaries]
  E --> G[guides: combed, fit to envelope]
  M --> G
  G --> N[owyn_groom GN group<br/>presets short-neat / long-curly]
  N --> B[bake: card atlas v2 + card layout]
  N --> SG[sim guides 4-6 pts]
  N --> ST[render strands subsample]
  N --> SH[shell attributes: _beard density/length/flow/grey]
  B --> GLB[head GLB<br/>cards, shells attrs, morphs]
  SH --> GLB
  SG --> HG[groom.bin]
  ST --> HG
  GLB --> C[client]
  HG --> C
```

- **GLB** (as today, `owyn-export`): head + cards v2 + shell attributes; card vertices carry guide bindings
  (`_guide` uvec3 indices, `_gweight` vec3) as custom attributes. Cards keep the morph transfer only for regions
  that move with the face (beard-line cards, brows, lashes); the scalp cards no longer need morphs (the
  skull doesn't deform), which cuts morph bytes (owyn-9ah.23).
- **`groom.bin`** (new, separate file, loaded only by tiers that use it; quantised, meshopt-compressible):
  header (magic `OWGR`, version, preset, units m, head-space bounding box, counts); guides: root triangle index +
  barycentrics, point count, points as int16 offsets from the root in the root's tangent frame (scale in the header:
  ±0.3 m range gives ~0.01 mm steps), rest lengths; render strands: root tri + barycentrics, guide ids (3 × uint16) +
  weights (3 × uint8), per-strand: length (uint8 mm/4), radius, melanin jitter, grey flag, curl phase, clump id
  (uint16). Per-strand shape is *generated* from the guides + the parametric curl/clump/frizz parameters (stored
  once in the header), so 60k strands ≈ 60k × ~20 B ≈ 1.2 MB before compression, plus ~50 KB of guides.
  Documented in `docs/architecture/` when built.
- **Morph compatibility**: everything is rooted on head triangles by barycentrics. Each frame (or each vertex
  shader invocation) the root frame comes from the *morphed* head: in WebGL2 via the shells' approach (draw from
  the head's own vertices) or a small morphed-root texture computed by transform feedback / CPU for the few
  hundred guide roots; in WebGPU by a compute pass that applies the morph deltas of the root triangles. Visemes,
  jawOpen and ARKit keys therefore move beard and moustache without per-strand morph data. Clearance rule: no
  strand or shell enters the mouth for any viseme/jawOpen (checked by the export test).

## 6. Evaluation

Extend the likeness suite's hair metrics (owyn-9ah.27, `tools/likeness`) with:

| Metric | How | Target |
| --- | --- | --- |
| **Coverage uniformity** | in the scalp/beard masks of the render (clay off, fixed light), local hair coverage (hair vs skin classifier or alpha AOV in a debug render) in windows of 2, 5 and 15 mm; coefficient of variation at each scale; plus the largest connected skin gap (mm²) | CV at 15 mm ≤ 0.15 (beard interior ≤ 0.1); no skin gap > 4 mm² in the beard interior or > 15 mm² on the scalp outside the part |
| **Coverage vs photo** | same windows in the photo masks at matching pose (local only) | within ±10 % per region |
| **Highlight energy** | luminance in the hair mask: ratio of the 99th percentile to the median, and the fraction of hair pixels above 2× median, under the key light; same in photos | ratio within 15 % of the photos; above-2× fraction ≤ photo + 2 % (catches "too bright" and glitter) |
| **Glitter / sparkle** | count of isolated bright blobs (< 1 mm²) per cm² of hair | ≤ photo level |
| **Clump statistics** | orientation coherence (existing) at 1, 4 and 12 mm scales; dominant spatial frequency of the coherence map | coherence spectrum within the photo's band per region |
| **Edge softness** | existing 10-90 % rise at the hairline, sideburn, beard cheek line and neckline | 3-10 mm cheek line; ≥ 5 mm hairline gradient |
| **Sideburn continuity** | coverage along a path from temple to jaw | no dip > 25 % |
| **Temporal stability** | render a 3 s orbit and a head-turn clip (fixed seed); per-pixel high-frequency temporal difference in the hair mask, compared with the same clip with motion blur | flicker index ≤ a5 baseline × 0.5 |
| **Motion** | in the turn clip, fringe-tip lag (mm) and settle time vs the short video measurement | within ±30 % |
| **Cost** | `tools/skin/bench.mjs --gpu` per tier, plus phone runs | budgets in §4 |

**Owyn checkpoints** (each a bead, each with the URLs to compare and `?orbit=1`, `?orbit=1&clay=skin`,
`?tier=mid|low`, and the metric table): (1) after .40 lands, cards/beard patchiness gone; (2) density/flow maps on
the head (painted overlay `?debug=1&hairmap=1`) before grooming; (3) groom short-neat in Blender renders (turntable
on the share); (4) web cards v2 + shells v2; (5) wind and motion (`?wind=0.5`); (6) long-curly preset (optional
fun, also tests curl); (7) WebGPU strands vs cards on his iPhone; (8) installation tier.

## 7. Phased plan

| Phase | Work | Effort | Risk | Beads |
| --- | --- | --- | --- | --- |
| 0 | finish glitter/patchiness fix; Owyn checks | done (head-owyn-a9) | | .40, .38, .39 |
| 1 | evaluation additions (coverage uniformity, highlight energy, sparkle, sideburn, temporal) | 1-2 days | low | new: evaluation |
| 1 | capture add-on (close-ups with scale, video, old long-hair photo) and local measurement script (density, flow, grey maps) | ½ day Owyn + 2 days | low; privacy handled locally | new: capture; .4 scan |
| 2 | parametric groom `owyn_groom` with presets (short-neat, long-curly), regions incl. sideburns, ears, hairline vellus | 4-6 days | medium (art time, scan dependency) | .30 (updated), new: parametric groom |
| 2 | cards v2 baked from the groom, layered, bent normals, coverage specular, matte MS | 4-6 days | medium (morph bytes, overdraw on phones) | .31 (updated) |
| 2 | beard shells v2 from groom maps + jaw fins + sideburn band | 2-3 days | low | new |
| 3 | vertex-shader wind (all tiers) | 1 day | low | new: wind |
| 3 | guide sim in a worker + guide-skinned cards/shells; collisions | 4-6 days | medium | new: guides |
| 3 | installation room wind (fan / mic noise) | 1 day | low | new |
| 4 | WebGPU spike (renderer port to TSL is the cost), strands + compute guides | 2-3 weeks | high (port, device variance) | .33 (updated), new: TSL port |
| 5 | installation tier | 1 week | medium (GPU shared with voice stack) | .34 (updated) |

## Growing, trimming and a fuller beard

Built 2026-12-31 (owyn-dp4).

**A fuller beard.** Past the reviewed length (`beardLength` 0.65) the beard gains more than length (`beardFullness` and
`FULLER` in `src/hairlook.ts`, 0 at 0.65 to 1 at 1.8): up to 1.9x the share of grown hairs shown, hairs 30 % thicker,
cheeks 30 % longer (not the sideburns, which would cover the ears) and standing 35 % further off the skin. The
undercoat and the low-tier shells follow the density. At 0.65 and shorter nothing changes. The hair count stays within
the tier's strands (42k high, 20k mid and low): more of those already grown are drawn.

**Easing.** A change asked for by voice (and its reset) takes 1.2 s (`MORPH_S`, `src/morph.ts`). Nothing is rebuilt per
frame: beard strands, undercoat and scalp cards keep the old per-hair values beside the new ones and the vertex shader
mixes them (`strandMorph`, `hairMorph`); long hair grows out along where it will lie, or draws back along where it lay
(`longGrow`). WebGL and the TSL twins (`src/tsl/`) both do this. Sliders, grey
and colour apply at once, as do the low tier's beard shells on heads with no strands. Reduced motion: at once.

**No long frame at the start** (owyn-vqv). Working out a new look (every hair's length, the guides of long hair, and the
first time its roots) took one frame, and on WebGPU the first frame with long hair also built its pipeline, again after
every trim, because trimmed hair was thrown away. Now the look is worked out while the old one stays on screen, 4 ms of
each frame (`Job`, `src/morph.ts`); long hair is made hidden, its shader built in the background, and kept when trimmed.
The change starts a moment later instead of stuttering. Buffers have a fixed size per tier; only the draw count changes.

Longest frame, `npx tsx scripts/check-webgpu.ts <url> <dir> grow` (390x844, mid tier, dev Mac, 2026-12-31), before / after in ms:

| | WebGPU, processor 4x slower | WebGL, 4x slower | WebGPU, full speed |
| --- | --- | --- | --- |
| beard, first step | 150 / 51 | 153 / 36 | 59 / 29 |
| hair, first growth | 510 then 404 / 81 | 424 / 60 | 124 / 37 |
| hair, longer still | 321 / 29 | 338 / 23 | 94 / 21 |
| hair, trimmed | 108 / 30 | 137 / 28 | 43 / 21 |
| hair, grown again | 495 / 23 | 507 / 22 | 128 / 20 |

## Decisions in this spec

- Beard: strands at high and mid, shells only at low (owyn-9ah.62; replaces "shells stay the core on all tiers").
- Length, density and colour are client settings, not groom variants; grey is a smooth patch mask, never per-hair
  chance (owyn-9ah.87, .80).
- The groom is the single source of truth; cards, shell maps, guides and strands are all derived from it.
- Curl is a function of length inside one groom, not separate grooms.
- Dynamics go springs → vertex wind → simulated guides (worker, then GPU), with the same guide data at every step.
- The installation runs the same web client at a new `install` tier, not a native renderer.
- Humanoit (github.com/azakhary/humanoit) is a reference, not a pipeline tool: its characters are Epic-licensed
  MetaHuman data, it can't keep our head topology or shape keys, and SAFE-Hair is non-commercial. We port only its
  MIT or Apache hair pieces: the `COLOR_0` pigment plus anisotropy-map card contract (.31), the XPBD multi-span guide
  solver (.47), and the GroomLab lock-curl maths (.44). See [humanoit-evaluation.md](humanoit-evaluation.md).
