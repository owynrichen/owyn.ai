"""head-owyn-b1 step 5: hair evidence from the scan (owyn-9ah.30 narrowed): hair-volume mesh, hairline / sideburn /
beard boundary curves and a per-vertex hair map for the groom, all in the template frame (head-owyn-b1 geometry).

g = {"SHARE": ..., "ASSET": "head-owyn-b1"}; exec(open(f"{SHARE}/scripts/head_b1_hairvol.py").read(), g)
Needs head_b1_base.py (collection <BASE> with the scan skin, `b1scan-aligned`). Numbers only: the scan colour is read
as numbers (never viewed). Writes to source/<ASSET>/ on the share:
- scan_hair.json: per head vertex `hair` (0..1: the scan's colour is hair-dark relative to the bare-skin median,
  smoothed), `thick` (m: scan surface to the wrapped skin along the normal), and the boundary curves:
  `hairline` (front: per 4 mm x column, the lowest z where the hair map stays on upward), `sideburn` (per side and
  3 mm z band: the front edge's x/y/z and its distance to the ear's front edge) and `beard_top` (per side, the cheek
  line: highest beard-map z per 4 mm column of the face angle);
- hair_volume.obj: the scan's surface faces whose nearest head vertex has hair > 0.5 (outer hair envelope), with the
  thickness in a comment header; hairline.obj: the hairline polyline.
HAIR_DARK: hair = 1 where the luminance is below HAIR_DARK x the bare-skin median (0 above SKIN_LIGHT x).
"""
import json, os
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-b1")
BASE = globals().get("BASE", ASSET + "-base")
HAIR_DARK = globals().get("HAIR_DARK", 0.55)
SKIN_LIGHT = globals().get("SKIN_LIGHT", 0.8)
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)
col = bpy.data.collections[BASE]
head = g2["head_object"](col)
me = head.data
nv = len(me.vertices)
co, tris = g2["tri_data"](me)
img = bpy.data.images[f"{BASE}-scanskin"]
W, H = img.size
px = np.zeros(W * H * 4, np.float32)
img.pixels.foreach_get(px)
px = px.reshape(H, W, 4)[..., :3]
px = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)   # sRGB -> linear
Y = px @ np.array([0.2126, 0.7152, 0.0722], np.float32)
uv = np.zeros(len(me.loops) * 2)
me.uv_layers.active.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
lv = np.zeros(len(me.loops), np.int64)
me.loops.foreach_get("vertex_index", lv)
yl = np.zeros(nv)
cnt = np.zeros(nv)
xi = np.clip((uv[:, 0] * W).astype(int), 0, W - 1)
yi = np.clip((uv[:, 1] * H).astype(int), 0, H - 1)
np.add.at(yl, lv, Y[yi, xi])
np.add.at(cnt, lv, 1)
yv = yl / np.maximum(cnt, 1)
tex = json.load(open(f"{SHARE}/source/{ASSET}/texture.json"))
roots = json.load(open(f"{SHARE}/source/head-owyn-a9/hair_roots.json"))
L = g2["landmarks3d"](head, f"{SHARE}/source/{ASSET}/fit2.json")
o, iod = g2["face_frame"](L)
from mathutils.kdtree import KDTree


def near(pts, r):
    kd = KDTree(len(pts))
    for i, p in enumerate(pts):
        kd.insert(p, i)
    kd.balance()
    return np.array([kd.find(c)[2] < r for c in co])


hairy_tmpl = near(roots["scalp"] + roots["beard"] + roots["moustache"] + roots["brows"], 0.01)
gi = head.vertex_groups["ears"].index
ears = np.array([any(g.group == gi for g in v.groups) for v in me.vertices])
# bare skin reference: forehead below the brows' top and the upper cheeks (not hairy in the template)
eye_z = float(o[2])
skin_ref = ~hairy_tmpl & ~ears & (co[:, 2] > eye_z - 0.03) & (co[:, 2] < eye_z + 0.04) & (co[:, 1] < o[1] + 0.01)
skin_y = float(np.median(yv[skin_ref]))
hair = np.clip((SKIN_LIGHT - yv / skin_y) / (SKIN_LIGHT - HAIR_DARK), 0, 1)
edges = np.array([e.vertices[:] for e in me.edges])
for _ in range(2):
    acc, c2 = np.zeros(nv), np.zeros(nv)
    np.add.at(acc, edges[:, 0], hair[edges[:, 1]])
    np.add.at(acc, edges[:, 1], hair[edges[:, 0]])
    np.add.at(c2, edges[:, 0], 1)
    np.add.at(c2, edges[:, 1], 1)
    hair = 0.5 * hair + 0.5 * acc / np.maximum(c2, 1)
# thickness: scan surface to the wrapped skin along the vertex normal (outward)
scan = bpy.data.objects["b1scan-aligned"]
sco, stris = g2["tri_data"](scan.data)
bvh = BVHTree.FromPolygons([Vector(c) for c in sco], stris.tolist())
vn = np.zeros(nv * 3)
me.vertices.foreach_get("normal", vn)
vn = vn.reshape(-1, 3)
thick = np.full(nv, np.nan)
for i in range(nv):
    h = bvh.ray_cast(Vector(co[i] - vn[i] * 0.002), Vector(vn[i]), 0.02)
    if h[0] is not None:
        thick[i] = h[3] - 0.002

# ---------------------------------------------------------------- curves
y_c = float((co[co[:, 2] > eye_z][:, 1].min() + co[co[:, 2] > eye_z][:, 1].max()) / 2)
phi = np.degrees(np.arctan2(co[:, 0], -(co[:, 1] - y_c)))   # signed: + = head's left (x > 0)
front = (np.abs(phi) < 45) & (co[:, 2] > eye_z + 0.02)
hairline = []
for x0 in np.arange(-0.06, 0.0601, 0.004):
    m = front & (np.abs(co[:, 0] - x0) < 0.003)
    if m.sum() < 4:
        continue
    idx = np.where(m)[0][np.argsort(co[m, 2])]
    on = hair[idx] > 0.5
    # lowest z from which at least 80 % of the column above is hair
    for k in range(len(idx)):
        if on[k:].mean() >= 0.8 and on[k]:
            hairline.append([round(float(c), 5) for c in co[idx[k]]])
            break
ear_v = np.where(ears)[0]
sideburn = {}
for side, sg in (("L", 1), ("R", -1)):
    rows = []
    ev = ear_v[np.sign(co[ear_v, 0]) == sg]
    for z0 in np.arange(eye_z - 0.05, eye_z + 0.03, 0.003):
        band = (np.abs(co[:, 2] - z0) < 0.002) & (np.sign(co[:, 0]) == sg) & ~ears
        eb = ev[np.abs(co[ev, 2] - z0) < 0.004]
        if not len(eb) or band.sum() < 3:
            continue
        ear_front_phi = float(np.min(np.abs(phi[eb])))
        cand = band & (hair > 0.5) & (np.abs(phi) < ear_front_phi) & (np.abs(phi) > 45)
        if not cand.any():
            rows.append({"z": round(float(z0), 4), "front_phi": None, "ear_phi": round(ear_front_phi, 1)})
            continue
        j = np.where(cand)[0][np.argmin(np.abs(phi[cand]))]
        arc = float(np.radians(ear_front_phi - abs(phi[j])) * np.hypot(co[j, 0], co[j, 1] - y_c))
        rows.append({"z": round(float(z0), 4), "front": [round(float(c), 5) for c in co[j]], "front_phi": round(float(abs(phi[j])), 1),
                     "ear_phi": round(ear_front_phi, 1), "width_mm": round(arc * 1000, 1),
                     "cover": round(float((hair[band & (np.abs(phi) > abs(phi[j])) & (np.abs(phi) < ear_front_phi)] > 0.5).mean()), 2)})
    sideburn[side] = rows
beard_top = {}
for side, sg in (("L", 1), ("R", -1)):
    rows = []
    for p0 in np.arange(10, 90, 5):
        m = (np.abs(np.abs(phi) - p0) < 2.5) & (np.sign(co[:, 0]) == sg) & (co[:, 2] < eye_z - 0.015) & ~ears
        on = m & (hair > 0.5)
        rows.append({"phi": float(p0), "z": round(float(co[on, 2].max()), 4) if on.any() else None})
    beard_top[side] = rows

os.makedirs(f"{SHARE}/source/{ASSET}", exist_ok=True)
json.dump({"hair": hair.round(3).tolist(), "thick": np.where(np.isfinite(thick), thick, -1).round(5).tolist(),
           "skin_y": skin_y, "hairline": hairline, "sideburn": sideburn, "beard_top": beard_top,
           "params": {"HAIR_DARK": HAIR_DARK, "SKIN_LIGHT": SKIN_LIGHT}}, open(f"{SHARE}/source/{ASSET}/scan_hair.json", "w"))
# hair-volume mesh: scan faces over hair
kd = KDTree(nv)
for i, c in enumerate(co):
    kd.insert(c, i)
kd.balance()
fc = sco[stris].mean(1)
keep = np.array([hair[kd.find(c)[1]] > 0.5 and kd.find(c)[2] < 0.012 for c in fc])
ft = stris[keep]
used = np.unique(ft)
remap = -np.ones(len(sco), np.int64)
remap[used] = np.arange(len(used))
with open(f"{SHARE}/source/{ASSET}/hair_volume.obj", "w") as f:
    th = thick[(hair > 0.5) & np.isfinite(thick)]
    f.write(f"# head-owyn-b1 scan hair envelope (template frame, m, Z up). thickness p10/50/90 mm: "
            f"{np.percentile(th, 10) * 1000:.1f} {np.percentile(th, 50) * 1000:.1f} {np.percentile(th, 90) * 1000:.1f}\n")
    for p in sco[used]:
        f.write(f"v {p[0]:.5f} {p[1]:.5f} {p[2]:.5f}\n")
    for t in remap[ft] + 1:
        f.write(f"f {t[0]} {t[1]} {t[2]}\n")
with open(f"{SHARE}/source/{ASSET}/hairline.obj", "w") as f:
    for p in hairline:
        f.write(f"v {p[0]} {p[1]} {p[2]}\n")
    f.write("l " + " ".join(str(i + 1) for i in range(len(hairline))) + "\n")


def reg(m):
    t = thick[m & np.isfinite(thick)] * 1000
    return {"n": int(m.sum()), "hair_frac": round(float((hair[m] > 0.5).mean()), 2) if m.any() else None,
            "thick_mm_p50": round(float(np.median(t)), 2) if len(t) else None}


chin = (np.abs(co[:, 0]) < 0.025) & (co[:, 2] < L[17, 2] - 0.004) & (co[:, 2] > L[152, 2] - 0.01) & (co[:, 1] < L[152, 1] + 0.015)
result = {"skin_y": round(skin_y, 4), "verts_hair": int((hair > 0.5).sum()),
          "regions": {"scalp_tmpl": reg(near(roots["scalp"], 0.006)), "beard_tmpl": reg(near(roots["beard"], 0.006)),
                      "chin": reg(chin), "ears": reg(ears), "skin_ref": reg(skin_ref)},
          "hairline_pts": len(hairline), "hairline_z_mm_rel_eye": [round((p[2] - eye_z) * 1000, 1) for p in hairline[::3]],
          "sideburn": {s: [(r["z"], r.get("front_phi"), r["ear_phi"], r.get("width_mm"), r.get("cover")) for r in rows]
                       for s, rows in sideburn.items()},
          "beard_top": {s: [(r["phi"], r["z"]) for r in rows] for s, rows in beard_top.items()},
          "hair_volume_faces": int(len(ft)), "eye_z": round(eye_z, 4)}
