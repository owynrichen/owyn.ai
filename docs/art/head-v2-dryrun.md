# Head v2: the dry run

> **History (2027-01-02).** The plan this tested, a head rebuilt from a photogrammetry scan, was replaced when the head became GNM-based. The capture plan is now
> [Capture for the GNM head](head-v2-capture.md), without COLMAP or OpenMVS. This page and `tools/capture/` stay for the measurements; its "Still open" list is closed.

Last reviewed: 2027-01-02

The head v2 scan pipeline of 2026-12-31 run once on a made-up face whose shape is known to the last vertex, before anyone sits still for it
(owyn-9ah.164). **Result: it works on our own machines.** Cameras, surface, scale, mesh fit and held expressions all stay inside the plan's targets, except the eyeballs
and the insides of mouth and nostrils. It needed five fixes, listed below; without them it failed or gave half of each movement.

**What this does not prove:** the test person has no beard, moustache, hair or wet eyes, skin that is speckled but never shiny, and no film grain from a phone, motion blur or tremble in
the held expressions. Real pictures will be worse. By how much, a [5-minute trial](#still-open) has to say.

## The test person

`tools/capture/synth.py` takes b19's clay and bends it into someone else: nose root, nose tip, lips, jaw, cheeks and eye spacing moved by up to 3.2 mm, everything 4 % bigger. Four held
expressions are b19's keys made stronger here and weaker there by a quarter, plus a bulge the keys don't have. Skin gets pores and blotches of about 5 % contrast, 12 dots, a cap, 12 printed
markers on the cap and two ruler cards. `render.py` photographs it with the phone's lens, sensor and aperture (so depth of field is real), 32 samples, no denoising.

| Set | Photos | What |
|---|---|---|
| `cap-a` | 72, 12 MP | pass A of the plan, perfectly still |
| `cap-b` | 72 | other camera places, and a face that drifts a little between photos (jaw, smile, lips, brows) |
| `cap-soft` | 72 | `cap-a` with a third of the skin's speckle |
| `cap-half` | 36 | every second photo of `cap-a` |
| `sweep-jaw`, `-grin`, `-oo`, `-brows` | 48 each, 4K | one arc ear to ear per held expression |

## How far off, stage by stage

mm, median / 95 %. The plan's targets are in brackets.

| Stage | Still (`cap-a`) | Drifting (`cap-b`) | Smooth skin | Half the photos | Sweeps |
|---|---|---|---|---|---|
| Photos placed | 72 of 72 | 72 | 72 | 36 of 36 | 48 of 48, all four |
| Camera places | 0.23 | 0.63 | 0.72 | 0.27 | 0.10-0.15 |
| Scale, from the bar (1 %) | +0.01 % | +0.02 % | -0.02 % | +0.01 % | up to 0.02 % |
| Surface, bare skin | 0.02 / 0.06 | 0.05 / 0.16 | 0.05 / 0.19, 81 % covered | 0.02 / 0.08 | 0.04 / 0.16 |
| Surface, nose | 0.03 / 0.11 | 0.03 / 0.15 | 0.06 / 0.32 | 0.03 / 0.16 | 0.07 / 0.26 |
| Surface, lips | 0.04 / 0.32 | 0.09 / 0.34 | 0.07 / 0.43 | 0.05 / 0.46 | 0.09 / 0.36 |
| Our mesh on it, bare skin (0.3) | 0.06 / 0.58 | 0.09 / 0.65 | 0.12 / 0.70 | | |
| Our mesh, lips | 0.09 / 0.47 | 0.14 / 0.41 | 0.16 / 0.58 | | |
| The two passes against each other (0.5 / 1) | | 0.09 / 0.25 | 0.08 / 0.27 | | |

- On a perfect surface the fit alone adds 0.02 / 0.20 mm. The rest of the 95 % is the rim of the nostrils.
- **Sideways** the mesh can slide without the surface showing it: a vertex is 0.7 / 2.2 mm from where it should be on the skin, most on the forehead, which has no landmarks. Harmless for the
  shape, but it is the floor for lids and lip border, which need D's close-ups.
- **Hidden parts** (inside mouth and nostrils, behind the lids) only follow along: 0.9 / 2.2 mm.
- **Eyeballs** placed from the face detector's iris points: 0.6-2.6 mm off, mostly in depth. Not good enough (owyn-9ah.177).

**Held expressions**, against the true movement of each vertex on the front of the face:

| | He moves (rms) | Off by | Lips off by | Movement caught | Amounts found (true) |
|---|---|---|---|---|---|
| Jaw half open | 10.7 mm | 0.29 / 0.81 | 0.41 / 1.18 | 100 % | `jawOpen` 0.47 (0.5) |
| Grin | 3.7 mm | 0.35 / 0.94 | 0.39 / 1.11 | 98 % | `mouthSmile*` 0.70, 0.75 (0.8, 0.7); `cheekSquint*` 0.79, 0.48 (0.5, 0.5) |
| "oo" | 4.3 mm | 0.33 / 0.96 | 0.52 / 1.44 | 99 % | `mouthPucker` 0.81 (0.8) |
| Brows up | 4.4 mm | 0.26 / 0.82 | 0.27 / 1.03 | 99 % | `browInnerUp` 0.91 (0.8), `browOuterUp*` 0.65, 0.61 (0.7) |

The new keys made from these four give each face back to within 0.26-0.35 mm (median), 98-100 % of the movement. b19's own keys already reach 98-100 % here, because the test person was made
from them: this shows that the method finds the right amounts, not that the plan's 85 % is safe. Small amounts of wrong keys creep in (`mouthFrownRight` 0.22 in the jaw item).

## How long

Seconds on the art PC (i7-9700, RTX 2070 8 GB), one job at a time.

| Step | 72 photos, 12 MP | 48 frames, 4K | 36 photos | Graphics memory |
|---|---|---|---|---|
| Render (test only) | 316 | about 130 | | 3.2 GB |
| Find features (processor) | 172 | 135 | 90 | |
| Match | 16 (chosen pairs) | 7-17 (chosen pairs) | 14 (every pair) | 7.3 GB |
| Cameras | 269-304 | 175-275 | 95 | |
| Depth, 1600 pixels, 8 neighbours | 640 | 336-346 | 318 | 1.6 GB |
| Fuse, mesh | 200 | 83-135 | 130 | |
| **All of it** | **24 min** | **13-16 min** | **11 min** | 7.3 GB at most |

On the Mac, per set: landmarks 40 s, markers and checks 40 s, mesh fit 25 s, one expression 2¼ min.

Installing took a few minutes. So session 1 (two passes and a sweep) is about an hour of computing. **Session 2 is the long one: some 38 held items, each with its own sweep, at 14 min are about
9 hours**, so they run overnight while nobody else needs the card. 36 frames per item would bring that to about 7.

## What failed, and the fix

| What went wrong | Fix, now in `tools/capture/` |
|---|---|
| COLMAP as it comes finds too little on skin: 65 of 72 photos, cameras 1.2 mm off, and only 2 of 48 frames of one sweep | finer features (`peak_threshold` 0.002, affine shape, domain-size pooling) and guided matching: every photo, 0.23 mm |
| More features on the graphics card: matching was still running after 20 minutes | the same features from the processor, 10,000 per photo: seconds |
| Choosing the pairs from a quick first solution: 8 of 36 photos when that solution was poor | match every pair, and take the largest piece COLMAP finds |
| Scale 0.7 % off from the cards' own edges: a soft black square looks smaller in the picture | **two cards on one stiff strip**, distance between their middles: 0.02 %. Edges, read in linear light, as the check: 0.2 % |
| Expressions fitted to the surface alone: skin slid, 41-46 % of the grin caught | follow some 3,000 spots of skin from the rest photos to the sweep, three times, each time looking where the last fit says: 98 % |
| OpenMVS's own depth step: its CUDA build stops with "named symbol not found" on driver 617; on the processor 41 s per photo and round | depth from COLMAP, only the mesh from OpenMVS |
| COLMAP's depth at its defaults, 2000 pixels: on course for about 50 minutes per pass when stopped | half the window samples, 8 neighbours, 1600 pixels, 3 rounds: 11 minutes, 0.05 mm |
| COLMAP's learned features (ALIKED) | don't start: its ONNX part needs CUDA libraries the package lacks. Not needed |
| OpenMVS's mesh refinement | stopped after 4 minutes; 0.02 mm without it leaves nothing to gain |
| A face that drifts bends the lens that COLMAP solves for (+0.4 % focal length) | no harm here; with real photos, fix the lens from the board film and compare |

**Photo spacing:** 72 is right. Half of them (30° apart) still gave 0.02 mm, so a few spoilt photos cost nothing.

## Run it again

Installed in `owyn-tools\` in the art PC's user folder, from the projects' own GitHub releases:

| | sha256 |
|---|---|
| COLMAP 4.2.1, `colmap-x64-windows-cuda.zip` | `e9c5cbd84c2ea986d2e970a2473fc2d2e6b34a2cdcf5d3df2765c319a63af881` |
| OpenMVS 2.4.0, `OpenMVS_Windows_x64_CUDA.7z` | `6aac6b14ef478e501d2514cd1d74ed20e659b53b3bc2835d45a473ddfb921621` |

```sh
python3.12 -m venv ~/.cache/owyn-ai/capture-py && ~/.cache/owyn-ai/capture-py/bin/pip install --only-binary :all: -r tools/capture/requirements.txt
PY=~/.cache/owyn-ai/capture-py/bin/python; S=<share>/source/head-v2-dryrun; D=<private folder>
$PY tools/capture/synth.py <share>/export/models/head-owyn-b19.raw.glb $S && cp tools/capture/{artpc,render}.py $S/
# art PC, through blendermcp, art:check-pc first: artpc.py with DO "render", then "solve", "status", and "clean" at the end
# then, with truth.npz, keys.npz, jobs.json, img/ and rec/ copied to $D:
~/.cache/owyn-ai/likeness-py/bin/python tools/capture/landmarks.py $D/img/cap-a $D/lm/cap-a.json    # also template, and every sweep
$PY tools/capture/dryrun.py scan $D cap-a
$PY tools/capture/dryrun.py fit $D cap-a
$PY tools/capture/dryrun.py passes $D cap-a cap-b
$PY tools/capture/dryrun.py keys $D cap-a jaw grin oo brows
```

`rebuild.py` holds everything a real capture needs (scale, placing, fit, tracking, keys); `dryrun.py` only adds the comparison with the truth. `dryrun.py --self-test` runs in seconds.
The final `solve` matches every pair; of the sets above only `cap-half` was run that way, the others on chosen pairs.

## Still open

- **Real skin** (owyn-9ah.176): 5 minutes with the real lights, a helper and the phone: 24 photos and one sweep of a grin, through `artpc.py`. It answers what this page can't: shine, beard, tremble,
  motion blur, video compression. Best before session 1, otherwise its first 5 minutes.
- **Eyeballs from the rim of the iris** in several photos, with the optician's PD (owyn-9ah.177, before stage 4).
- **Scale strip and order of the day on the printed checklist** (owyn-9ah.178).
- **Keys from 38 faces at once:** tried with four that hardly share keys. Which keys may explain which item has to be limited per item (stage 6, owyn-9ah.168).
