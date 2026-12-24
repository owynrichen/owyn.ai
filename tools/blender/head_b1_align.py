"""head-owyn-b1 step 2: landmark similarity alignment of the scan to the template (head-owyn-a2 geometry).

g = {"SHARE": ..., "ASSET": "head-owyn-b1"}; exec(open(f"{SHARE}/scripts/head_b1_align.py").read(), g)
Inputs: source/<ASSET>/scan_lm.json (scan_landmarks.py rays of the scan's clay views), the scan `b1scan-clean`
(head_b1_scan.py) and the template: source/head-owyn-a2.blend's `head` with source/head-owyn-a2/fit2.json landmarks
(head_a3_common.landmarks3d). Each view's rays are cast onto the scan; a landmark's 3D point is the hit of the view
of the front view (MediaPipe guesses landmarks it can't see, so the yawed views only cross-check points both see
well, cos > 0.5) and points where the views disagree by > AGREE are dropped. Umeyama similarity (scale, rotation, translation) scan -> template on the rigid
points (forehead, nose bridge, eye corners, upper face outline; not lids, mouth or jaw), then writes
source/<ASSET>/align.json: s, R, t, rms/max (mm) on the rigid set and on all landmarks, and the aligned scan
landmarks for the wrap. head_b1_scan.py re-renders frontal views through FACE_R (the inverse rotation) for a second
pass: the scan's head is usually yawed in the capture.
"""
import json
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-b1")
TEMPLATE = globals().get("TEMPLATE", "head-owyn-a2")
AGREE = globals().get("AGREE", 0.006)
RIGID = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 98, 327, 33, 133, 362, 263, 70, 300, 107, 336,
         234, 454, 127, 356, 93, 323, 109, 338, 67, 297]
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)


def umeyama(src, dst):
    mu_s, mu_d = src.mean(0), dst.mean(0)
    a, b = src - mu_s, dst - mu_d
    U, D, Vt = np.linalg.svd(b.T @ a / len(src))
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1
    R = U @ S @ Vt
    s = np.trace(np.diag(D) @ S) / (a ** 2).sum(1).mean()
    return s, R, mu_d - s * R @ mu_s


# template landmarks (cached: the template doesn't change)
tpath = f"{SHARE}/source/{ASSET}/template_lm.json"
try:
    T = np.array(json.load(open(tpath))["lm"], dtype=float)
except (OSError, KeyError):
    with bpy.data.libraries.load(f"{SHARE}/source/{TEMPLATE}.blend", link=False) as (src, dst):
        dst.meshes = [n for n in src.meshes if n.endswith("head")]
    tme = dst.meshes[0]
    tob = bpy.data.objects.new("b1tmp-head", tme)
    T = g2["landmarks3d"](tob, f"{SHARE}/source/{TEMPLATE}/fit2.json")
    bpy.data.objects.remove(tob)
    bpy.data.meshes.remove(tme)
    json.dump({"template": TEMPLATE, "lm": np.where(np.isfinite(T), T, None).tolist()}, open(tpath, "w"))
    T = np.array(json.load(open(tpath))["lm"], dtype=float)

scan = bpy.data.objects["b1scan-clean"]
co, tris = g2["tri_data"](scan.data)
bvh = BVHTree.FromPolygons([Vector(c) for c in co], tris.tolist())
lm = json.load(open(f"{SHARE}/source/{ASSET}/scan_lm.json"))
hits, cosang = {}, {}
for name, v in lm["views"].items():
    d = Vector(v["dir"])
    H, C = np.full((468, 3), np.nan), np.full(468, -1.0)
    for i, o in enumerate(v["origin"]):
        h = bvh.ray_cast(Vector(o) - d * 0.5, d)
        if h[0] is not None:
            H[i], C[i] = h[0][:], -h[1].dot(d)
    hits[name], cosang[name] = H, C
names = list(hits)
P = hits["front"]
# cross-view check: where a yawed view sees the point well too, the distance to the front view's hit
spread = np.zeros(468)
for n in names:
    if n == "front":
        continue
    both = (cosang[n] > 0.5) & (cosang["front"] > 0.5)
    d = np.linalg.norm(hits[n] - P, axis=1)
    spread = np.where(both & np.isfinite(d), np.maximum(spread, d), spread)
ok = np.isfinite(P[:, 0]) & np.isfinite(T[:, 0]) & (spread <= AGREE)
rig = [i for i in RIGID if ok[i]]
s, R, t = umeyama(P[rig], T[rig])
for _ in range(2):   # drop rigid outliers (> 2.5 x median) and refit
    e = np.linalg.norm((s * (R @ P[rig].T)).T + t - T[rig], axis=1)
    rig = [i for i, ei in zip(rig, e) if ei <= max(2.5 * np.median(e), 0.003)]
    s, R, t = umeyama(P[rig], T[rig])
A = (s * (R @ P.T)).T + t
err = np.linalg.norm(A - T, axis=1)
er = err[rig]
ea = err[ok]
json.dump({"s": float(s), "R": R.tolist(), "t": t.tolist(), "rigid": rig, "ok": ok.tolist(),
           "scan_lm": np.where(np.isfinite(A), A, None).tolist(), "views": names,
           "rigid_rms_mm": float(np.sqrt((er ** 2).mean()) * 1000), "all_rms_mm": float(np.sqrt((ea ** 2).mean()) * 1000)},
          open(f"{SHARE}/source/{ASSET}/align.json", "w"))
yaw = float(np.degrees(np.arctan2(R[1, 0], R[0, 0])))
result = {"scale": round(float(s), 4), "yaw_deg": round(yaw, 1), "views": names, "n_ok": int(ok.sum()), "n_rigid": len(rig),
          "view_spread_mm_p50_p90": [round(float(np.nanpercentile(spread, p)) * 1000, 2) for p in (50, 90)],
          "rigid_rms_mm": round(float(np.sqrt((er ** 2).mean()) * 1000), 2), "rigid_max_mm": round(float(er.max()) * 1000, 2),
          "all_rms_mm": round(float(np.sqrt((ea ** 2).mean()) * 1000), 2), "all_max_mm": round(float(ea.max()) * 1000, 2),
          "R": np.round(R, 4).tolist()}
