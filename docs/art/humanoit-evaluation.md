# Humanoit evaluation (2026-12-23)

Last reviewed: 2026-12-23

Bead: owyn-9ah.53. Source: github.com/azakhary/humanoit at HEAD of 2026-12-23 (v1.2.0), read from a clone in the
temp folder. Related: [hair-and-beard-spec.md](hair-and-beard-spec.md), [hair-tech.md](hair-tech.md), Phase 6
(owyn-wkk).

**Verdict: reference only, plus selective reuse of its permissively licensed hair code.** Don't adopt the editor
into the pipeline. Its characters are MetaHuman data under Epic's terms, our head can't keep its topology or its
67 shape keys through it, and the project is eight days old with one maintainer.

## 1. Licence audit

Treat owyn.ai as potentially commercial: a public site and an exhibited installation.

| Part | Licence | Usable for owyn.ai? |
| --- | --- | --- |
| Editor and Companion code and docs | MIT (Avetis Zakharyan) | Yes |
| NixieFX UI (`src/app/nixie/`) | MIT | Yes |
| Curl maths `src/hair-studio/lock-curl.js` (from GroomLab) | Apache-2.0 + NOTICE | Yes, keep the notice |
| AnyHair solver (`public/hair-solver/`, WASM) and `alembicExport.ts`, `types.ts` | Apache-2.0 (baitouwuya) | Yes, keep the notice |
| MediaPipe Tasks Vision and its models | Apache-2.0 | Yes |
| Separable SSS (`src/precision/`) | Its own permissive notice (`public/licenses/SeparableSSS.txt`) | Yes, with attribution |
| Soft Porcelain v1 skin maps (3 PNGs) | MIT | Yes (not needed: they aren't Owyn's skin) |
| npm dependencies (three, react, meshoptimizer, fflate, pako, lucide, fonts) | MIT, ISC, Apache-2.0, OFL | Yes |
| **Character models, rig, textures (Petite, the faces, the "private DNA" records)** | **Epic Unreal Engine EULA (MetaHuman) + OpenRigLogic** | **Restricted.** Free below Epic's revenue thresholds, but every GLB the editor exports embeds Epic geometry, rig and textures under Epic's terms. The editor's own docs say so (`docs/game-engines.md`). `npm run setup:local` makes you accept the EULA before downloading them. |
| Momentum Human Rig, pose data, studio maps | Apache-2.0 (Meta) | Yes |
| BodyParts3D anatomy | CC BY 4.0 | Yes, with attribution |
| Starter presets, Lexi, Sora 05, Shadow Blonde hairstyles, Footsie 2 | "Humanoit content terms" (separate from MIT, and built on the Epic characters) | No unless the content terms are reviewed. We don't need them. |
| Generated thumbnails and artwork | Excluded from MIT | Not needed |
| **SAFE-Hair portrait-to-hair generation** | **Internal non-commercial research only** (model weights plus the USC-HairSalon data, which forbids redistribution and needs credit) | **No.** Results from it are also tainted for publication. |
| Beard segmentation checkpoint (prashants975, Ultralytics YOLO) | Unclear redistribution; Ultralytics is AGPL-3.0 or commercial | **No** |
| Stocking detail package | Third-party, "distribution pending review" | No |
| After Hours textile maps | Private Gemini outputs, no redistribution | No (and not shipped) |
| MetaHuman Speech models | Epic agreement | No |
| Cloth baking (NeDO Blender integration) | GPL-3.0-or-later (installed separately) | Usable as a tool; outputs aren't GPL. Don't copy its code into the client. |
| Tripo and Google Nano Banana | Paid cloud APIs | **No**: they'd send Owyn's photos to third parties (see owyn-blender-conventions) |

The photo-driven features (SAFE-Hair, the wizard, Tripo, Nano Banana) are off-limits both by licence and by our
privacy rule.

## 2. Technical highlights

- **Stack:** three.js 0.181 with **WebGLRenderer** (no WebGPU path found), React panels, Vite, desktop Chrome or Edge
  only. Node 22.12+. A Companion process (Node, loopback HTTP/WebSocket) runs native solvers, cloth and the MCP
  bridge.
- **Groom model:** guides (24 points per curve) with interpolated followers; import solves around 20,000 strands
  by default. Tools: Sculpt, Part, Shape (comb a lock), Cut, Scissors (trim line), Select or lock groups, sections,
  pins. Per-lock refinements: local thickness, gather (clump), soften bends, stagger tips, root length, root
  pigment and a traced root line. Curl from GroomLab's lock-curl maths. Photo overlay with two-point alignment and
  a silhouette fit. Editable format `.hair` (archive plus a JPEG thumbnail ≤ 512 KB). Strand Alembic `groom.abc`
  (metres, Y up, width = diameter, RGBA in `rgba.f32`) for DCC tools.
- **Rendering:** "Strands" draws ribbons with an adaptive viewport (≤ 498k hair triangles in motion, ≤ 298k at
  rest). "Hybrid" keeps selected 3D hairs over a baked skin composite. "Bake onto skin" paints hair colour and
  roughness into the skin. Desktop-class budgets, far above our mobile tier.
- **Exports (Game-ready GLB):** hair cards (`Hair contour`, BLEND) with a neutral strand base colour and coverage
  in alpha, pigment in **`COLOR_0`**, and an **anisotropy map** (direction in RG, strength in B), plus a "Hair
  volume" shell underneath. Suggested alpha cutoffs are 0.24 for cards and 0.47 for volume. Facial hair goes out as
  skinned ribbons, with an AO map from the groom (`OcclusionGroom`) and an `attachFaceHair()` helper that moves
  strands with their face triangle and its morphs on the CPU. `bindings.json` gives the barycentric root bindings.
- **Dynamics:** `src/hair-studio/dynamics.js`, XPBD distance constraints at spans 1, 2 and 4 (stretch plus bend) at
  120 Hz, a rest target that keeps the silhouette, pins, colliders and scalp contact. Plus "Shake test" and
  "Balance pins". It's close to what .47 describes.
- **Face and rig:** a MetaHuman (DNA/RigLogic) face; "ARKit-compatible expressions fitted to the neutral face",
  51 ARKit poses (no MouthClose, no tongue). Game-ready GLB has a reduced skeleton plus facial blendshapes.
  No Oculus visemes.
- **Body:** a MetaHuman body (Petite) with parametric measurements and Momentum rig poses.
- **Garments:** 2D pattern, sew, drape (Companion or NeDO solver), refit on body change, export in the GLB.
- **Custom meshes:** "Conform mesh → Different topology" fits *their* topology onto a scan. It doesn't keep the
  input topology.
- **MCP:** a Companion-bundled stdio MCP server paired to a browser tab by a one-time code. It has inspect and
  control permissions and tools such as `humanoit_measure_hair_guides` and `humanoit_verify_head`. An agent can
  drive grooming much as blendermcp drives Blender, but only through a live, paired Chrome tab.

## 3. Hands-on

Not run. The local editor can't start without the private character pack, and `npm run setup:local` requires
accepting Epic's Unreal Engine EULA (`--accept-terms`). An agent shouldn't accept a licence on Owyn's behalf, and
the hosted humanoit.dev would load the same terms. So there's no groom of the short-hair and beard look and no GLB
test in our client yet. From the export spec, a Game-ready GLB should load in our GLTFLoader path as-is. Our
current hair material ignores `COLOR_0` and the anisotropy texture, so it would render untinted. If Owyn accepts
the EULA for a personal trial, the test is: groom the look on Petite, export a Game-ready GLB with Hybrid facial
hair, and load it with a standalone three.js page.

## 4. Fit with our plan

| Item | Fit |
| --- | --- |
| .44 parametric groom | Reference. Port the lock-curl maths (Apache) and copy the control vocabulary (gather, stagger tips, root line, sections, lock groups) into the GN groom. The groom stays in Blender on our topology. |
| .31 groom-baked cards v2 | Adopt the **material contract**: neutral strand texture, pigment per vertex in `COLOR_0`, anisotropy map RG direction + B strength, a volume shell beneath, and the documented alpha cutoffs. Add it to atlas contract v2. |
| .45 beard shells v2 | Reference: the Hybrid model (few 3D hairs over a skin composite) and the groom-derived AO under facial hair (`OcclusionGroom` into the AO input, never into base colour). |
| .33 / .49 WebGPU strands | No help: Humanoit is WebGL ribbons at desktop budgets. |
| .47 guide simulation | Strong reference: its XPBD multi-span constraints with a rest target and root pins are a fit for our worker sim (MIT, can port). |
| .30 groom from scan | Possible: the AnyHair WASM solver (mesh-to-groom, Apache) could turn the scan's hair envelope into guide curves. Worth a spike only if the Blender approach stalls. |
| wkk.1 body | No: an Epic-licensed MetaHuman body that doesn't keep our head topology. |
| wkk.3 wardrobe | Reference: the pattern, sew, drape and refit workflow. The MIT code could become a garment tool later, but bodies and fit targets would have to be ours. |
| Our head in Humanoit | No. Conform replaces our template topology, so the 67 shape keys (ARKit 52 plus 15 visemes) and the scan bake would be lost, and the result would be Epic-licensed. Grooming on our mesh and binding back isn't supported. |
| MCP | Works in principle, but needs a paired desktop Chrome tab and the Epic pack. blendermcp stays our agent surface. |

**Risks:** the repo was created on 2026-12-15 (eight days ago), with about 7k stars and one maintainer (bus factor 1),
so the formats will churn. It needs desktop Chrome or Edge. The `.hair` format and its DNA-based characters
lock you in. The licence boundaries are mixed and easy to cross by accident (the SAFE-Hair checkbox, imported
library styles).

## 5. Recommendation and next steps

Reference only for the editor. Selectively port MIT and Apache hair code with notices:

1. .31: adopt the `COLOR_0` pigment plus anisotropy-map card contract (comment on the bead).
2. .47: port the XPBD multi-span guide solver as the starting point (comment on the bead).
3. .44: port the GroomLab lock-curl maths (Apache-2.0, keep NOTICE) and the refine controls.
4. .30: keep AnyHair mesh-to-groom as a fallback spike, noted on the bead.
5. Optional: if Owyn accepts the Epic EULA for a personal trial, run the hands-on test from section 3. Nothing
   from that trial ships.

No new beads are needed. The work folds into existing beads.
