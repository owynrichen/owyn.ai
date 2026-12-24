"""head-owyn-b2 diagnosis (owyn-9ah.56): colour statistics of the skin textures in face regions, as numbers only.

g = {"SHARE": ..., "TEXTURES": {"b1": ("source/head-owyn-b1.blend", None), ...}}
exec(open(f"{SHARE}/scripts/head_b2_diag.py").read(), g)
Run with a b1/b2-topology head open (collection ASSET; regions come from its fit2 landmarks and `_beard`). Every
texture shares the template UVs (a2 topology), so the same texel masks apply to a9, b1 and the photo skin.
Privacy: the textures are Owyn's face; nothing is viewed, only CIELAB statistics are returned.
Regions (template space): underEye (8 mm discs below the lower lids, outside the eye-socket fill), socketRim (the
b1 confidence boundary, eye distance 12-17 mm), cheek (10 mm discs at MediaPipe 50/280), beardCore (`_beard` > 0.7),
beardRing (skin 2-10 mm outside the beard on the face), forehead. Edge profiles: mean L* in 1 mm bins of signed
distance across the beard edge (cheek side) and across the socket-fill boundary.
"""
import json
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-b1")
FIT = globals().get("FIT", "source/head-owyn-b1/fit2.json")
TEXTURES = globals().get("TEXTURES", {})   # label -> (blend path under SHARE or None for the open file, image name or None)
EXTRA = globals().get("EXTRA", {})         # label -> float32 linear RGB array (RES, RES, 3) computed by the caller
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)
col = bpy.data.collections[ASSET]
head = g2["head_object"](col)
me = head.data
for k in (me.shape_keys.key_blocks if me.shape_keys else []):
    k.value = 0.0
co, _ = g2["tri_data"](me)
nv = len(co)
L = g2["landmarks3d"](head, f"{SHARE}/{FIT}")
vn = np.zeros(nv * 3)
me.vertices.foreach_get("normal", vn)
vn = vn.reshape(-1, 3)
eyes = [np.array(col.objects[n].matrix_world @ __import__("mathutils").Vector(
    np.array([v.co[:] for v in col.objects[n].data.vertices]).mean(0))) for n in ("eye-L", "eye-R")]   # built heads: eye pivots
eye_d = np.minimum(*[np.linalg.norm(co - c, axis=1) for c in eyes])
bd = np.zeros(nv)
if "_beard" in me.attributes:
    me.attributes["_beard"].data.foreach_get("value", bd)
elif globals().get("BEARD_JSON"):   # base files (no hair yet): a built head's `_beard`, same vertex order
    b = json.load(open(f"{SHARE}/{BEARD_JSON}"))["beard"]
    bd[:min(nv, len(b))] = b[:nv]
if "_shellscalp" in me.attributes:   # a9+: the scalp undercoat shares `_beard`; it is not beard
    ss = np.zeros(nv)
    me.attributes["_shellscalp"].data.foreach_get("value", ss)
    bd[ss > 0.5] = 0.0
front = vn[:, 1] < -0.2


def disc(idx, r):
    return np.min([np.linalg.norm(co - L[i], axis=1) for i in idx], 0) < r


# under-eye: below the lower-lid centre (145 / 374), above the cheek top (119 / 348)
ue_c = [0.5 * (L[145] + L[119]), 0.5 * (L[374] + L[348])]
under = (np.min([np.linalg.norm(co - c, axis=1) for c in ue_c], 0) < 0.008) & front & (eye_d > 0.0125)
under_fill = under & (eye_d < 0.0145)
under_scan = under & (eye_d > 0.0165)
cheek = disc([50, 280], 0.010) & front & (bd < 0.05)
forehead = disc([151], 0.014) & front
beard_v = bd > 0.7
from mathutils.kdtree import KDTree
edge_pts = np.where((bd > 0.3) & (bd < 0.6))[0]
kd = KDTree(max(len(edge_pts), 1))
for j, i in enumerate(edge_pts):
    kd.insert(co[i], j)
kd.balance()
d_edge = np.array([kd.find(c)[2] if len(edge_pts) else 1.0 for c in co])
sd_beard = np.where(bd > 0.45, -d_edge, d_edge)   # signed: negative inside the beard
chin_z = float(L[152][2])
face_side = front & (co[:, 2] > chin_z - 0.002) & (co[:, 2] < float(L[1][2]))   # cheek-line edge, not the neck
ring = (sd_beard > 0.002) & (sd_beard < 0.010) & face_side & (eye_d > 0.02)
sd_sock = eye_d - 0.0145   # b1's socket fill boundary (confidence 0 inside)
sock_rim = (np.abs(sd_sock) < 0.0025) & front & (co[:, 2] < np.array([e[2] for e in eyes]).mean())  # lower half
regions = {"underEye": under, "cheek": cheek, "forehead": forehead, "beardCore": beard_v & front, "beardRing": ring,
           "socketRimLow": sock_rim, "underEyeFill": under_fill, "underEyeScan": under_scan}
fields = {"sd_beard": sd_beard, "sd_sock": sd_sock, "face_side": face_side.astype(float),
          "lowsock": (front & (co[:, 2] < np.array([e[2] for e in eyes]).mean() + 0.002)).astype(float)}


# ---------------------------------------------------------------- rasterise per-vertex fields to texels
def raster(res, F):
    me.calc_loop_triangles()
    nlt = len(me.loop_triangles)
    lt_loops = np.zeros(nlt * 3, np.int64)
    me.loop_triangles.foreach_get("loops", lt_loops)
    lt_verts = np.zeros(nlt * 3, np.int64)
    me.loop_triangles.foreach_get("vertices", lt_verts)
    uv = np.zeros(len(me.loops) * 2)
    me.uv_layers.active.data.foreach_get("uv", uv)
    T_uv = uv.reshape(-1, 2)[lt_loops].reshape(-1, 3, 2) * res - 0.5
    T_v = lt_verts.reshape(-1, 3)
    out = np.full((res, res, F.shape[1]), np.nan, np.float32)
    for t in range(nlt):
        P = T_uv[t]
        x0, y0 = np.floor(P.min(0)).astype(int)
        x1, y1 = np.ceil(P.max(0)).astype(int)
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, res - 1), min(y1, res - 1)
        if x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        a, b, c = P
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-12:
            continue
        l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den
        l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den
        l3 = 1 - l1 - l2
        m = (l1 >= 0) & (l2 >= 0) & (l3 >= 0)
        if not m.any():
            continue
        out[ys[m], xs[m]] = l1[m, None] * F[T_v[t, 0]] + l2[m, None] * F[T_v[t, 1]] + l3[m, None] * F[T_v[t, 2]]
    return out


def lab(rgb):   # linear sRGB -> CIELAB (D65)
    M = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = rgb @ M.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(np.maximum(xyz, 0)), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def load(path, name):
    if path is None:
        img = bpy.data.images[name] if name else [n.image for n in head.active_material.node_tree.nodes
                                                   if n.type == "TEX_IMAGE" and n.image][0]
        return img, False
    with bpy.data.libraries.load(f"{SHARE}/{path}", link=False) as (src, dst):
        names = [name] if name else [n for n in src.images if "skin" in n and "preview" not in n]
        dst.images = names[-1:]
    return dst.images[0], True


def pixels(img):
    w, h = img.size
    p = np.zeros(w * h * 4, np.float32)
    img.pixels.foreach_get(p)
    p = p.reshape(h, w, 4)[..., :3]
    if not img.is_float:
        p = np.where(p <= 0.04045, p / 12.92, ((p + 0.055) / 1.055) ** 2.4)
    return p


def stats(lab_img, F):
    out = {}
    for k in regions:
        m = F[..., list(regions).index(k)] > 0.5
        v = lab_img[m]
        out[k] = {"n": int(m.sum()), "Lab": np.round(v.mean(0), 2).tolist() if len(v) else None,
                  "Lsd": round(float(v[:, 0].std()), 2) if len(v) else None,
                  "hue": round(float(np.degrees(np.arctan2(v[:, 2].mean(), v[:, 1].mean()))), 1) if len(v) else None}
    c = np.array(out["cheek"]["Lab"])
    for k in ("underEye", "socketRimLow", "beardCore", "beardRing", "forehead", "underEyeFill", "underEyeScan"):
        if out[k]["Lab"] is None:
            continue
        out[k]["dE_cheek"] = round(float(np.linalg.norm(np.array(out[k]["Lab"]) - c)), 2)
        out[k]["dLab_cheek"] = np.round(np.array(out[k]["Lab"]) - c, 2).tolist()
    nf = len(regions)
    sdb, sds, fs, ls = (F[..., nf + i] for i in range(4))
    prof = lambda sd, m, lo, hi: {int(b): round(float(lab_img[..., 0][m & (np.floor(sd * 1000) == b)].mean()), 1)
                                  for b in range(lo, hi) if (m & (np.floor(sd * 1000) == b)).sum() > 20}
    out["beardEdgeProfileL"] = prof(sdb, fs > 0.5, -10, 12)
    out["socketProfileL"] = prof(sds, ls > 0.5, -6, 10)
    gy, gx = np.gradient(lab_img[..., 0])
    gm = np.hypot(gx, gy)
    bm = (np.abs(sds) < 0.0015) & (ls > 0.5)
    om = (sds > 0.004) & (sds < 0.012) & (ls > 0.5)
    out["socketSeamGrad"] = [round(float(np.nanmean(gm[bm])), 3), round(float(np.nanmean(gm[om])), 3)]   # at vs beside
    eb = (np.abs(sdb) < 0.0015) & (fs > 0.5)
    out["beardEdgeGrad"] = round(float(np.nanmean(gm[eb])), 3)
    # periocular table: Lab minus the cheek's, by sector below the eye (lateral / straight down / medial) and 3 mm
    # rings of distance from the eye centre in the front plane
    cl = lab_img[F[..., list(regions).index("cheek")] > 0.5].mean(0)
    r_, a_, f_ = F[..., nf + 4], F[..., nf + 5], F[..., nf + 6] > 0.5
    peri = {}
    for sec, (a0, a1) in {"lat": (-80, -25), "mid": (-25, 25), "med": (25, 80)}.items():
        row = {}
        for rb in range(12, 32, 3):
            m = f_ & (r_ >= rb / 1000) & (r_ < (rb + 3) / 1000) & (a_ >= a0) & (a_ < a1)
            if m.sum() > 50:
                row[rb] = np.round(lab_img[m].mean(0) - cl, 1).tolist()
        peri[sec] = row
    out["periocular_dLab_vs_cheek"] = peri
    p = out["beardEdgeProfileL"]
    if p:
        ins = np.mean([v for b, v in p.items() if b <= -4]) if any(b <= -4 for b in p) else None
        outs = np.mean([v for b, v in p.items() if b >= 4]) if any(b >= 4 for b in p) else None
        out["beardStepL"] = None if ins is None or outs is None else round(float(outs - ins), 1)
    return out


E = np.array(eyes)
ej = np.argmin([np.linalg.norm(co - e, axis=1) for e in E], 0)
er = np.hypot(co[:, 0] - E[ej][:, 0], co[:, 2] - E[ej][:, 2])
eang = np.degrees(np.arctan2(-(co[:, 0] - E[ej][:, 0]) * np.sign(E[ej][:, 0]), -(co[:, 2] - E[ej][:, 2])))   # 0 down, + medial
Fv = np.c_[np.stack([regions[k] for k in regions], 1).astype(float), sd_beard, sd_sock, fields["face_side"],
           fields["lowsock"], er, eang, front.astype(float)]
cache = {}
result = {"counts_v": {k: int(v.sum()) for k, v in regions.items()}}
SH = globals().get("SH")   # b1 de-light SH coefficients (texture.json): shading ratio per region, normalisation-free
if SH is not None:
    x, y, z = vn.T
    S = np.exp(np.stack([np.ones_like(x), x, y, z, x * y, y * z, x * z, x * x - y * y, 3 * z * z - 1], 1) @ np.array(SH))
    Sc = float(np.median(S[cheek]))
    result["shading_rel_cheek"] = {k: round(float(np.median(S[m]) / Sc), 3) for k, m in regions.items() if m.any()}
    result["shading_clamp_frac"] = {k: round(float(((S[m] / np.median(S[front & (bd < 0.05)])) < 0.6).mean()), 3)
                                    for k, m in regions.items() if m.any()}
SCALE = globals().get("SCALE", {})   # label -> linear RGB gain (e.g. the photo fill's colour match)
for label, (path, name) in TEXTURES.items():
    img, temp = load(path, name)
    p = pixels(img)
    if label in SCALE:
        p = np.clip(p * np.array(SCALE[label]), 0, 1)
    res = p.shape[0]
    if res not in cache:
        cache[res] = raster(res, Fv)
    result[label] = {"image": img.name, "size": list(img.size), **stats(lab(p), np.nan_to_num(cache[res], nan=0.0))}
    if temp:
        bpy.data.images.remove(img)
for label, p in EXTRA.items():
    res = p.shape[0]
    if res not in cache:
        cache[res] = raster(res, Fv)
    result[label] = stats(lab(p), np.nan_to_num(cache[res], nan=0.0))
OUT = globals().get("OUT")
if OUT:
    json.dump(result, open(f"{SHARE}/{OUT}", "w"))
