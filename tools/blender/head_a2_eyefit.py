"""head-owyn-a2: move the lids/eye corners toward Owyn's photo lids (front-view residuals from fit2.json).

g = {"SHARE": ..., "ASSET": "head-owyn-a2"}; exec(open(f"{SHARE}/scripts/head_a2_eyefit.py").read(), g)
head_a_fit.py's wide RBF (sigma 3 cm, capped) left the lids ~2-2.5 mm off the photo's (mesh upper lids higher than
Owyn's). Re-projecting the texture onto the mesh lids then put the eyes where the generic mesh has them. This warps
only the eye region in X/Z (front plane) by a narrow RBF through the eye-landmark residuals, faded out beyond
FADE of the eye centres, and applies the same delta to every shape key. Run head_a2_lids.py afterwards (keeps the
lids on the eyeballs), then a new clay ortho render + fit_projection.py + head_a2_texture.py.
"""
import json
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a2")
SIGMA, REG = globals().get("SIGMA", 0.006), globals().get("REG", 0.05)
FADE = globals().get("FADE", (0.018, 0.028))   # full weight inside 18 mm of an eye centre, zero beyond 28 mm
EYE_LM = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
          263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466,
          130, 247, 30, 29, 27, 28, 56, 190, 243, 359, 467, 260, 259, 257, 258, 286, 414, 463,
          25, 110, 24, 23, 22, 26, 112, 255, 339, 254, 253, 252, 256, 341]

fit = json.load(open(f"{SHARE}/source/{ASSET}/fit2.json"))
res, k = fit["res"], fit["ortho"] / fit["res"]
camx, _, camz = fit["cam"]
T = np.array(fit["centers"])
s, R2, t2 = fit["sim"]["s"], np.array(fit["sim"]["R"]), np.array(fit["sim"]["t"])
# residual at each landmark = what the projection warp had to fit: sim(P) - T  ==  (K W) at the centres
d2 = ((T[:, None, :] - T[None]) ** 2).sum(-1)
resid = np.exp(-d2 / (2 * fit["sigma_px"] ** 2)) @ np.array(fit["weights"])
idx = np.array(EYE_LM)
C = np.stack([(T[idx, 0] - res / 2) * k + camx, camz - (T[idx, 1] - res / 2) * k], 1)   # world x, z
D = np.stack([resid[idx, 0] * k, -resid[idx, 1] * k], 1)

col = bpy.data.collections[ASSET]
head = [o for o in col.objects if o.type == "MESH" and o.name.startswith("head")][0]
eyes = [np.array([v.co[:] for v in col.objects[n].data.vertices]).mean(0) for n in ("eye-L", "eye-R")]
kern = lambda a, b: np.exp(-((a[:, None, :] - b[None]) ** 2).sum(-1) / (2 * SIGMA ** 2))
Wt = np.linalg.solve(kern(C, C) + REG * np.eye(len(C)), D)

me = head.data
base = np.array([v.co[:] for v in me.vertices])
xz = base[:, [0, 2]]
dist = np.min([np.linalg.norm(base - e, axis=1) for e in eyes], 0)
fade = np.clip((FADE[1] - dist) / (FADE[1] - FADE[0]), 0, 1) * (base[:, 1] < max(e[1] for e in eyes) + 0.005)
dxz = kern(xz, C) @ Wt * fade[:, None]
delta = np.zeros_like(base)
delta[:, 0], delta[:, 2] = dxz[:, 0], dxz[:, 1]
if me.shape_keys:
    for kb in me.shape_keys.key_blocks:
        kb.data.foreach_set("co", (np.array([p.co[:] for p in kb.data]) + delta).ravel())
me.vertices.foreach_set("co", (base + delta).ravel())
me.update()
result = {"landmarks": len(idx), "target_max_mm": float(np.linalg.norm(D, axis=1).max() * 1000),
          "moved_max_mm": float(np.linalg.norm(delta, axis=1).max() * 1000), "moved_verts": int((fade > 0).sum())}
