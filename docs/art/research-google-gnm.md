# Google GNM: what it is and whether it helps the face

Last reviewed: 2027-01-02

Research for owyn-9ah.125, then [tried on the art PC](#the-experiment-2026-12-31) on 2026-12-31 (owyn-9ah.171). Nothing from GNM is in the live head or the site;
since 2027-01-01 two candidates take their resting shape from it, because Owyn found its fit more like him: [g1 and g1-full](pipeline.md#head-owyn-g1-and-g1-full-the-shape-of-the-gnm-fit-2027-01-01).

## Verdict

**Keep it for head v2 as a check on the shape at rest and a filler for holes in the scan. Don't take lips, expressions or visemes from it.** Where the scan is good it has nothing to add: the
[dry run](head-v2-dryrun.md) measured a made-up face to 0.05 mm, GNM's own shapes come no closer than 0.4.

| Job | Verdict | Measured |
| --- | --- | --- |
| Shape of the face from photos, lens known | **Yes, as a second witness** | made-up face, 19 pictures: 0.6 mm median, lips and chin about 1. His photos: odd and even ones agree to 0.4 mm |
| Filling holes in a scan, evening out a noisy one (identity prior) | **Yes, where the scan is worse than about 0.5 mm** | its shapes come within 0.4 mm of both scans and b19; fine scan errors of 2 mm shrink to 0.8 |
| Guessing the jaw under the beard | Better than nothing | chin 1-3 mm off, jaw 3-4 |
| Landmarks for laying our mesh on the scan | Yes | same points on every face, no clicking |
| Lips at rest | No | its mouth is wider than his by some 3-7 mm, by either detector |
| Expressions, visemes | **No** | seen from the front it repeats MediaPipe; how far lips come forward is its guess, 2-3 mm off where he moves 2-4 |
| A new head from today's photos | No | no better than b19 against the scans; they disagree with each other by more |

## What it is

**GNM** ("Generative aNthropometric Model", said "genome"; confirmed by Owyn, who first wrote "GCM") is an open parametric 3D head model plus models that fit it to photos and video:

| Release | What it does | Input → output | Size |
| --- | --- | --- | --- |
| [gnm-v4](https://huggingface.co/google/gnm-v4) | The head model (skin, eyes, teeth, gums, tongue; 17,821 vertices, 4 joints). Also a body preview (2026-12-21) | 253 identity + 383 expression numbers, neck/eye rotations → mesh | 54 MB |
| [glr-v4](https://huggingface.co/google/glr-v4) | Landmarks | face crop → 729 2D points (66 on the tongue) with uncertainty | 33 MB / 1.6 GB |
| [gmr-v4](https://huggingface.co/google/gmr-v4) | First guess of the 3D head | one face crop → identity, expression, pose | 1.9 GB |
| [Fitter](https://github.com/google/GNM/blob/main/gnm/prediction/README.md) (code) | Refines that guess; one identity over several photos or a video, with smoothing | photos/video → GNM parameters per frame | code |
| [gnm-expression-mapper-v4](https://huggingface.co/google/gnm-expression-mapper-v4) | Converts expression numbers for Android XR avatars | 383 → 68 `XR_ANDROID_face_tracking` blendshapes | 2.6 MB |

The head was [published on 2026-12-15, the other three on 2026-12-16](https://www.orcarouter.ai/blog/gnm-v4-quiet-release),
with no announcement post. The head's shapes are unchanged since v3; "GNM Prediction" (the photo/video fitting) is what's
new ([repo](https://github.com/google/GNM), 2026-12-17). Head [technical report](https://arxiv.org/abs/2607.23687); the
prediction report is "coming soon". [Project page](https://google.github.io/GNM/).

**It does not do:** skin or hair textures (UV layouts only; no albedo model), hair, beard, audio or speech-driven
lip-sync, ARKit 52 or Oculus visemes, or a finished avatar of a person.

## Quality evidence

All of it is Google's own measurement; we found no independent test.

| Measure | Result | Source |
| --- | --- | --- |
| Fit to 15,000 held-out scans (mean) | GNM 0.75 mm, FLAME 0.97 mm | [report, table 2](https://arxiv.org/abs/2607.23687) |
| Fit from one synthetic image, perfect landmarks (mean) | GNM 1.68 mm, FLAME 2.17 mm | report, table 3 |
| Single-photo regressor, no refinement | 6.0 mm mean vertex error; 3.1 mm with a neutral pose | [gmr-v4 card](https://huggingface.co/google/gmr-v4) |
| Landmarks (large / small) | about 1.8 / 2.4 px at 448 px | [glr-v4 card](https://huggingface.co/google/glr-v4) |
| Mapper to 68 blendshapes | 1.4 mm mean RMSE | [mapper card](https://huggingface.co/google/gnm-expression-mapper-v4) |

These don't compare directly with our scan wrap's 2.9 mm skin RMS ([pipeline](pipeline.md)), but a single-photo guess at
6 mm is clearly no replacement for a scan of him. Training data: studio captures of about 5,000 consenting people with
about 150,000 expression samples, including visemes and tongue motions.

## Running it

- **Local, not a service.** Weights download once; inference runs on your machine. No hosted API or fee.
- **This Mac (Intel): no.** The current `ai-edge-litert`, `jaxlib` and `tensorflow` wheels on PyPI cover Apple silicon
  and Windows, not Intel Macs. The NumPy head model alone should run.
- **Art PC (Windows): should work, untested.** Needs Python 3.12. The models are TFLite on CPU, and JAX on native Windows
  is CPU-only, so the RTX 2070 isn't needed: fine for offline work, not for live use. Google gives no frame rate for the
  whole chain.

## Licence and privacy

- [Apache 2.0](https://github.com/google/GNM/blob/main/LICENSE), code and weights, commercial use included. It puts no
  restriction on outputs. If we ever ship GNM geometry or shapes (in the GLB), include the licence and attribution.
- The model cards mark identification, surveillance and medical use as out of scope. Modelling your own face for your
  own avatar is none of these; no third-party likeness is involved.
- Fits us only if run **locally on the art PC or the NAS files**. Never use the Hugging Face Spaces or the Colab
  notebook with his photos: those upload them. Block the network for the run after the weights are cached (we did not
  audit the code for network calls).
- Fitted parameters and renders of him are derived from his likeness: they stay on the share, as for scans. Agents read
  numbers only.

## Where it could slot in

| Step | Today | With GNM | Verdict |
| --- | --- | --- | --- |
| Scan to head | Scaniverse scan wrapped by an MPFB2 template | Fit GNM to the photos and use it as a second shape reference (nose, lids, where the scan is poor) | Maybe later. Replacing our template would redo eyes, teeth, hair binding, all keys and the body join |
| Blendshape authoring | Scripted ARKit + visemes + our own lip keys, tuned by Owyn | Take his fitted expressions from video and transfer the movement onto our mesh as better-shaped keys | Promising but large; needs a mesh-to-mesh mapping and his review |
| Measuring against video | MediaPipe ([lipsync-spec 5.3](../architecture/lipsync-spec.md#53-the-head-over-his-video-owyn-vwb30)) | 729 landmarks, tongue points and a fitted 3D head per frame | **Best fit.** Offline, numbers only, nothing shipped |
| Runtime expression mapping | [`expressions.json`](../architecture/client.md#expressions) | The mapper converts GNM numbers to XR shapes | No use: we have no GNM numbers at runtime |
| Lip-sync | Phoneme timings → our keys | Nothing: GNM takes images, not audio | No change |
| Mirror mode (owyn-5v7.34) | not built | Fitting a visitor's face | No: too heavy for a browser; MediaPipe already runs there |
| Skin, texture, beard | his photos and scan | nothing | No help |

The 68 XR shapes are close cousins of ARKit's 52 by name (jaw, lips, brows, lids, cheeks, nose, `tongue_out`), so
renaming would cover most of ARKit approximately. It gives no visemes, and the gaze channels are always zero.

## Cost, effort and risks

- **Money:** none. About 3.6 GB of model downloads.
- **Effort:** the video experiment is small (install on the art PC, fit, compare numbers with MediaPipe for lip gap,
  corner travel, upper lip and brows; see owyn-vwb.34 and owyn-m1v). Transferring shapes onto our head is large.
- **Risks:** two weeks old and marked for change; only vendor numbers; one camera can't really see depth (lip push),
  so the fit partly shows the model's expectations; a linear average-based face tends to smooth away what is
  particular about him; untested around a beard; TensorFlow/JAX setup on the art PC; art PC time is shared.

## The experiment (2026-12-31)

**Setup.** GNM at commit `aa3c115` on the art PC under `C:/Users/Owner/owyn-tools/gnm`, no admin rights, CPU only. TensorFlow 2.22.1 needs `numpy<2.5`. About 5 s per picture and
landmark pass, then 3-10 minutes of fitting; 9.4 GB of memory. The tools are in `tools/gnm/`:

| File | Does |
| --- | --- |
| `jobs.py` | writes the jobs: clay with known cameras, his photos, his videos. Face boxes come from landmarks we already had |
| `fit.py`, `run.py` | one fit per job, on the art PC; landmarks and first guesses are kept for the next job |
| `compare.py` | distance per area to a known face (`clay`), to scans and b19 (`his`), between fits (`each`), and GNM's shapes as a guide for a scan (`prior`) |
| `moves.py` | movement against the phone's depth, and per word |
| `states.py` | GNM in clay beside him and b19 in a States page; eye, mouth and nose sizes by one detector |

**Privacy.** Nothing went online. In `fit.py` every connection from Python is refused; `run.py` also asked Windows every 2 seconds what the process had open, native code included: no
connection in any run. That is a check, not a wall: a Windows Firewall rule would be one, and needs Owyn's admin rights. Parameters, meshes and pictures of him stay on the
share (`source/gnm/`, `review/head-v2-gnm/`).

### On a face we know

The [dry run's](head-v2-dryrun.md#the-test-person) clay: b19 bent by known amounts, with cap and dots, 19 pictures within 62 degrees. Median distance, face mm (60 between the eyeballs). "At best" is the
closest GNM's shapes come when they see the whole surface, so it is the floor.

| | average face | at best | lens known | lens guessed | cameras known too |
| --- | --- | --- | --- | --- | --- |
| forehead, brow | 1.0 / 0.5 | 0.3 | 0.3 / 0.4 | 0.3 | 0.3 |
| nose: root / bridge / tip | 1.4 / 1.6 / 1.1 | 0.5 / 0.2 / 0.3 | 0.6 / 0.3 / 0.3 | 0.5 / 0.3 / 0.6 | 0.9 / 0.5 / 0.2 |
| lids / sockets | 0.9 / 2.8 | 0.4 / 0.3 | 1.1 / 0.6 | 1.0 / 0.8 | 1.2 / 0.5 |
| cheeks | 2.9 | 0.3 | 0.5 | 0.9 | 0.5 |
| lips | 1.4 | 0.4 | 0.9 | 0.9 | 1.1 |
| chin / jaw | 3.0 / 5.0 | 0.4 / 0.5 | 1.2 / 1.1 | 2.0 / 0.7 | 0.7 / 1.2 |
| **whole face** | 1.5 | 0.4 | **0.6** | 0.7 | 0.7 |

- **Six pictures are enough:** six at eye level gave 0.6 as well.
- It found the changes we had made: nose tip 1.1 mm off in b19, 0.3 in the fit; chin 1.8 and 1.2.
- **Measure the lens.** GNM guessed 28 % short here and 33 % long on his photos, which moved his nose 1-2 mm.
- **It doesn't know size:** 3-4 % small here even with the cameras given, so scale comes from the markers.

**As a guide for a scan** (`compare.py prior`; the truth given with errors added, or with the beard area hidden; median mm):

| | whole face | nose tip | lips | chin | jaw |
| --- | --- | --- | --- | --- | --- |
| errors of 1 mm, about 2 cm from bump to bump | 0.6-0.7 | 0.3-0.4 | 1.1-1.2 | 0.9-1.0 | 1.0-1.4 |
| errors of 2 mm, the same | 0.8 | 0.6-0.7 | 1.1-1.6 | 1.3 | 1.7-2.5 |
| errors of 2 mm, over half the face | 1.6-2.0 | 3.4-6.0 | 3.4-4.8 | 4.5-9.4 | 6.5-11 |
| beard area hidden | 0.5 | 0.3 | 0.7-1.0 | 1.2-2.6 | 3.3-4.3 |

It removes bumps and fills holes; it can't correct a scan that is bent as a whole, and then makes things worse. So trust in the scan has to be set from the two passes' measured difference.

### On him

Nine of the 14 photos (the other five show no face to our detector), lens from the photo files. Median mm, and in brackets how far in front (+) of the reference:

| | error bar (odd / even photos) | GNM to scan 1 | b19 to scan 1 | GNM to scan 2 | b19 to scan 2 | GNM to b19 |
| --- | --- | --- | --- | --- | --- | --- |
| nose: root | 0.7 | 0.5 (-0.1) | 0.5 (-0.3) | 1.4 (+1.1) | 0.9 (+0.7) | 1.3 (+1.3) |
| nose: bridge | 0.8 | 0.9 (+0.6) | 0.7 (-1.1) | 1.5 (+1.4) | 1.0 (-0.5) | 2.3 (+2.2) |
| nose: tip | 0.8 | 0.8 (+0.7) | 0.6 (-0.8) | 2.4 (+2.5) | 1.1 (+0.9) | 2.5 (+2.4) |
| sockets | 0.3 | 1.0 (-0.4) | 0.5 (+0.1) | 0.7 (-0.1) | 0.5 (+0.1) | 0.7 (-0.2) |
| cheeks | 0.2 | 0.5 (0.0) | 0.4 (+0.2) | 0.4 (+0.1) | 0.5 (+0.1) | 0.6 (+0.3) |
| lips | 1.1 | 1.0 (-1.2) | 2.1 (-1.6) | 2.0 (+2.0) | 1.1 (+1.2) | 1.1 (+0.3) |
| chin / jaw | 2.0 / 0.9 | 0.6 / 2.6 | 1.1 / 2.7 | 4.4 / 0.8 | 2.9 / 1.7 | 2.2 / 1.5 |
| **whole face** | 0.4 | 0.9 | 0.8 | 0.8 | 0.9 | 1.0 |

- **No better than b19 overall:** both are 0.8-0.9 mm from either scan. The scans are 0.9 mm from each other, and b19 was built from scan 1, so they can't name a winner.
- **His nose, a new witness:** it stands 1.3 mm (root) to 2.4 mm (tip) further out than b19's, beyond the 0.8 mm error bar. The
  [depth take](face-capture-plan.md#his-nose-measured) says 1.4 to 3.5 as well; scan 1 says 0.3-1.1, scan 2 disagrees at the tip and root. A photo with a known lens settles it in head v2, so b19 isn't changed for it.
- **From the phone capture alone** (65 frontal frames): the same nose bridge and tip within 0.4 mm, but root 1.2, sockets 2.1 and lids 3.1 mm off: one front view isn't enough.
- **Eyes and mouth in the three frontal photos,** read by one detector from him, b19 and GNM (`states.py sizes`; +- is the spread of the three):

| | his | b19 | GNM |
| --- | --- | --- | --- |
| between the pupils | 55.9 | -0.5 +- 2.6 | -0.8 +- 1.1 |
| between the inner corners | 29.5 | +1.7 +- 0.1 | -0.9 +- 0.2 |
| between the outer corners | 77.3 | +2.4 +- 3.0 | -0.2 +- 1.5 |
| brow above the eye's corner line | 15.6 | +2.8 +- 2.2 | -2.0 +- 1.1 |
| mouth width | 41.3 | -0.1 +- 2.4 | **+7.7 +- 0.5** |

  GNM places the mouth's corners further out than MediaPipe does: on b19's clay, where we know the lips, by about 3 mm. The rest is probably the beard. So the lip outline is not usable.

### His movement

**From the front it agrees with MediaPipe,** so it adds nothing there. Expressions video, 0:01-0:20, ten frames a second, and the same test on separate pictures of 12 faces:

| | corners outward / up | upper lip up | lower lip up | inner brows up | chin up |
| --- | --- | --- | --- | --- | --- |
| video fit: r (size against MediaPipe's) | 0.97 (1.1) / 0.98 (1.0) | 0.96 (0.9) | 0.62 (0.6) | 0.40 (0.5) | 0.91 (**2.2**) |
| separate pictures | 0.99 (1.1) / 0.95 (1.0) | 0.87 (1.1) | 0.70 (0.7) | 0.91 (0.8) | 0.88 (**1.9**) |

At the widest grin (0:17.87) the corners go 6.1 mm out and 1.5 up (MediaPipe 4.6 and 2.9) and the chin drops 21 mm, where MediaPipe sees 8. At the tight smile (0:03.8) both say 3.0 out and 3.9 up.

**How far forward: wrong too often.** The phone take has depth, so 27 held faces can be checked (`moves.py held`). Forward movement at each place, his by depth against GNM's from the one front picture:

| | r | GNM's size (1 = his) | typical error | his typical movement |
| --- | --- | --- | --- | --- |
| upper lip | 0.68 | 0.7 | 2.3 mm | 2.7 mm |
| lower lip | 0.87 | 1.2 | 2.3 | 2.4 |
| corners | 0.87 | **1.6** | 3.3 | 2.4 |
| cheeks | 0.41 | 0.7 | 1.4 | 1.3 |
| chin | 0.53 | 0.5 | 3.3 | 3.6 |

- Pucker and kiss come out in the right direction (lips 4.7-6.8 mm forward, his 3.8-5.3), the corners twice as far as his (7.6-8.9 against 4). Wide smile: corners 10 mm back, his 5.
- Mouth to one side, fish face, jaw to one side, sneers and curled lips: wrong, often by more than the movement itself.
- Over the whole lower face its movement is a worse guess than no movement at all in 21 of 27 faces. Part of that is the yardstick: the depth is good to about 1 mm, and its sideways movement comes from MediaPipe and is evened out.
- **The person changes with the clip:** the expressions video alone gives cheeks 3.6 and sockets 2.1 mm off the photo fit. A frontal video isn't a source for his shape.

- **Speech** (reading, 97 frames of three stretches): from the front the corners follow MediaPipe (r 0.92 and 0.93). Forward, his lips come 1.6 and 3.0 mm out on "chose" and about 1 on "go",
  but on "really", "rather" and "read" GNM has them 1 mm *back*. The [phone's depth](../architecture/lipsync-spec.md) has them about 5 mm forward on r, in another take. So it isn't a visemes target; the side
  camera of session 3 is still needed.


### Two profiles more (2027-01-01)

Job `photos-sides`: the nine photos plus two profiles the detector can't read (face boxes from the selfie segmenter). Within 0.2-0.5 mm of the fit above; the profiles put the tip of the nose
0.3 mm further out still. A third, seen from behind his ear, made the fit worse (3.55 px against 3.18) and is left out. The candidates use this fit.

### If our head had GNM's own mesh

Not done: our mesh laid on GNM comes within 0.02-0.04 mm of it (median), so its mesh would add no likeness. It would cost a new neck join, hair, beard and brows bound again, all 99 keys moved over and
retuned, a new skin image layout, new places for hats and glasses, and the client's maps that count on our vertices (wrinkles, strands, lip border, smoke anchors).
`tools/gnm/rawhead.py` makes such a head for looking at only (`head-owyn-gnm`).

### How it was to join the scan rebuild

Written on 2026-12-31. Since 2027-01-02 there is no scan: GNM's shape is the head's, refitted to the new [texture photos](head-v2-capture.md#how-it-feeds-the-gnm-head). The plan then was to replace nothing:

1. Fit GNM to each cap pass with COLMAP's lens and cameras. It hardly costs anything, and a gap of over 1-2 mm to the scan at the nose, cheeks or brow means that something went wrong.
2. Where the scan has holes or the two passes disagree by more than 0.5 mm, fit GNM's shapes to the good parts (`compare.py`, `best`) and let our mesh follow them there: nostrils, sockets, under the beard,
   marked as estimated. Everywhere else the scan wins.
3. If real skin reconstructs much worse than clay did, step 2 carries more of the face.
4. Lips, lids, eyes and teeth come from the close-ups, expressions from the sweeps and the phone's depth, as planned.

If we ever ship geometry made from GNM, its Apache-2.0 notice has to go with it ([credits](../CREDITS.md)).
