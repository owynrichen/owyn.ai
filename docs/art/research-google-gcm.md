# Google "GCM" (GNM): what it is and whether it helps the face

Last reviewed: 2026-12-28

Research for owyn-9ah.125; nothing was run and no code changed. Owyn decides (review bead owyn-9ah.126).

## Recommendation

Change nothing in the head or the client now. Try one offline experiment: run GNM's tracker over his own videos as a
**second measuring instrument** for the known mouth and brow gaps, next to MediaPipe. It doesn't give us a better face,
lip-sync or skin by itself.

## What it is

"GCM" is almost certainly **GNM** ("Generative aNthropometric Model", said "genome"). No Google release called GCM turned
up in a web search. It is an open parametric 3D head model plus models that fit it to photos and video:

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

## The experiment, if approved

1. Art PC, after `npm run art:check-pc`: Python 3.12 environment, install GNM, cache the weights, block the network.
2. Fit his reading and expressions videos; write parameters and numbers to the share.
3. Compare with MediaPipe on the same frames and with our head's movement. Stop if it doesn't explain the known gaps
   better than MediaPipe does.
