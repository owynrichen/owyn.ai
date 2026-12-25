"""head-owyn-b6 skin (owyn-9ah.90): b5's skin with the eye and mouth regions rebuilt. Runs on the Mac, on numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b6_texture.py <share root> [KEY=json ...]

Reads source/head-owyn-b5/skin.png and re-runs head_b5_texture.py for its surface, tone and noise (about 2 minutes), writes
source/head-owyn-b6/skin.png and texture.json. head_b5_build.py with SRC=head-owyn-b5 ASSET=head-owyn-b6 puts it on b5.
Privacy: skin.png is Owyn's face. Never view it.

What was wrong there: b5 kept the a2 photo skin's own colour and detail on lips, lids and brows, and that image is a patchwork
in those places: flat skin colour or flat lip colour wherever a mesh vertex turned away from the camera, next to sharp photo,
switched per triangle; the photo's 16 px (2.3 mm) JPEG chroma blocks; lashes, moustache hair and lip shine baked in. Hidden faces share texels with visible ones there, and b5
painted those as mouth interior, which in that image is flat skin colour too: most of the lower lip.
Here, inside feathered masks (EYE_MM around the eye openings, MOUTH_MM around the lips), none of that is used:
  colour   b5's bare-skin tone and softened relief, plus smooth lid and lip tints measured on the photos (medians over nine
           photos, as log RGB against each photo's own cheek)
  detail   noise with the spectrum of his clean cheek skin; the photo's lightness detail stays only where it looks like
           skin (no lashes, no fill, 3 mm from the lids); its colour detail is dropped
Outside the masks every pixel is b5's.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

P = {"SRC": "head-owyn-b5", "OUT": "head-owyn-b6", "FIT_PHOTO": "source/head-owyn-a2/fit2.json",
     "EYE_MM": [11.0, 15.0], "MOUTH_MM": [9.0, 14.0], "RELIEF_MAX": 0.06, "RELIEF_AB": 0.5,
     # log RGB against the cheek. LID, LOWER: 0.7 x the photos' median (the rest is shadow, which the client adds)
     "LID": [-0.18, -0.15, -0.13], "LOWER": [-0.13, -0.15, -0.14], "RIM": [-0.14, -0.27, -0.22], "LASH": -0.5, "CANTHUS": [-0.06, -0.10, -0.08],
     "LIP_LOWER": [-0.16, -0.38, -0.22], "LIP_UPPER": [-0.26, -0.50, -0.36], "LIP_INNER": [-0.36, -0.75, -0.60],
     "LIP_EDGE": [-0.9, 1.1], "DARK_MM": [5.0, 11.0], "SKIN_DETAIL": 1.0, "LIP_DETAIL": 0.035, "PHOTO_L": 1.0}
for a in sys.argv[2:]:
    k, v = a.split("=", 1)
    assert k in P, k
    P[k] = json.loads(v) if v[0] in "[-0123456789" else v
OUT_DIR = f"{sys.argv[1]}/source/{P['OUT']}"
sys.argv = [sys.argv[0], sys.argv[1], f"OUT={P['OUT']}", "FILE=b5-check.png"]
g = {"__name__": "b5"}
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "head_b5_texture.py")).read(), g)
globals().update({k: g[k] for k in ("SHARE N LUM smooth01 to_lin to_srgb H PH pos nrm uv tri cov tid tbc tdens LM EYES BROWS LIPS wP vP tone relief diffuse texels "
                                    "Hp noise eN target energy grain hm shadow bag lum").split()})
B5 = np.asarray(Image.open(f"{SHARE}/source/{P['SRC']}/skin.png").convert("RGB"))
redo = np.asarray(Image.open(f"{OUT_DIR}/b5-check.png").convert("RGB"))
os.remove(f"{OUT_DIR}/b5-check.png")
assert np.abs(B5.astype(int) - redo).max() <= 1, "head_b5_texture.py no longer reproduces the b5 skin"
rng = np.random.default_rng(6)

# ---------------------------------------------------------------- the photo's landmarks on this head, seen from the front
MM = 0.2


def front(p, t, c, mm, n):
    """Orthographic z-buffer of a head from the front: depth, triangle, barycentrics."""
    q = np.stack([(p[:, 0] - c[0]) / mm + n / 2, (c[1] - p[:, 1]) / mm + n / 2], 1)
    zb, ti, bc = np.full((n, n), -1e9), np.full((n, n), -1), np.zeros((n, n, 3))
    for i, (Q, z) in enumerate(zip(q[t], p[t][:, :, 2])):
        x0, y0 = np.maximum(np.ceil(Q.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.floor(Q.max(0)).astype(int), n - 1)
        a, b, d = Q
        den = (b[1] - d[1]) * (a[0] - d[0]) + (d[0] - b[0]) * (a[1] - d[1])
        if x1 < x0 or y1 < y0 or abs(den) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l1 = ((b[1] - d[1]) * (xs - d[0]) + (d[0] - b[0]) * (ys - d[1])) / den
        l2 = ((d[1] - a[1]) * (xs - d[0]) + (a[0] - d[0]) * (ys - d[1])) / den
        w = np.stack([l1, l2, 1 - l1 - l2], -1)
        zz = w @ z
        m = (w >= -1e-6).all(-1) & (zz > zb[ys, xs])
        zb[ys[m], xs[m]], ti[ys[m], xs[m]], bc[ys[m], xs[m]] = zz[m], i, w[m]
    return zb, ti, bc


fit = json.load(open(f"{SHARE}/{P['FIT_PHOTO']}"))
k_ = fit["ortho"] / fit["res"] * 1000
_, ti, bc = front(PH["POSITION"].astype(float) * 1000, PH["tri"], (fit["cam"][0] * 1000, fit["cam"][2] * 1000), k_ / 2, fit["res"] * 2)
same = g["cKDTree"](H["TEXCOORD_0"]).query(PH["TEXCOORD_0"])[1]   # a2 vertex -> this head's, through the shared UVs
ys, xs = np.where(ti >= 0)
seen = g["cKDTree"](np.c_[xs, ys])
lm = np.zeros((468, 2))
for i, c in enumerate(fit["centers"][:468]):
    j = seen.query(np.array(c) * 2)[1]
    lm[i] = (bc[ys[j], xs[j]] @ pos[same[PH["tri"][ti[ys[j], xs[j]]]]])[:2]
C0, NV = lm[[168, 17]].mean(0), 900
zf, tf, _ = front(pos.astype(float), tri, C0, MM, NV)

# On the lips and lids the UVs of hidden faces overlap those of visible ones. b5 gave such texels to whichever triangle came
# last, so visible lip was treated as mouth interior. Here the faces seen from the front win, then those seen from +-40 deg.
order = np.zeros(len(tri), int)
for turn, rank in ((-40, 1), (40, 1), (0, 2)):
    a = np.radians(turn)
    M = np.array([[np.cos(a), 0, -np.sin(a)], [0, 1, 0], [np.sin(a), 0, np.cos(a)]])
    t = np.unique(front(pos @ M.T, tri, (M @ [*C0, 110.0])[:2], MM, NV)[1])
    order[t[t >= 0]] = rank
was = tid.copy()
g["paint"](np.flatnonzero(order == 1))
g["paint"](np.flatnonzero(order == 2))
regained = int((order[tid[cov]] > order[was[cov]]).sum())
g["cw"], g["tv"] = g["weights"]()
FBt, FSt = texels(g["fb"]), texels(g["fs"])


def signed(ids, hull=False, up=4, smooth=0.6):
    """Distance (mm, > 0 inside) to a landmark polygon in the front view, its corners rounded."""
    q = ((np.c_[lm[ids][:, 0] - C0[0], C0[1] - lm[ids][:, 1]] / MM + NV / 2) * up)
    q = cv2.convexHull(q.astype(np.float32))[:, 0] if hull else q
    m = cv2.fillPoly(np.zeros((NV * up, NV * up), np.uint8), [np.round(q).astype(np.int32)], 1)
    m = (cv2.GaussianBlur(m.astype(np.float32), (0, 0), smooth / MM * up) > 0.5).astype(np.uint8)
    d = (cv2.distanceTransform(m, cv2.DIST_L2, 5) - cv2.distanceTransform(1 - m, cv2.DIST_L2, 5)) * MM / up
    return cv2.resize(d, (NV, NV), interpolation=cv2.INTER_AREA)


def field(a):
    o = np.zeros((N, N, a.shape[1]), np.float32)
    o[cov] = np.einsum("nc,ncd->nd", tbc[cov], a[tri[tid[cov]]])
    return o


XYZ, NZ = field(pos), field(nrm)[..., 2]
mx, my = (XYZ[..., 0] - C0[0]) / MM + NV / 2, (C0[1] - XYZ[..., 1]) / MM + NV / 2
at = lambda im: cv2.remap(np.asarray(im, np.float32), mx.astype(np.float32), my.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
hidden = np.maximum(at(cv2.dilate(np.maximum(zf, -300).astype(np.float32), np.ones((3, 3)))) - XYZ[..., 2], 0)   # mm behind the front-most skin
vis = 1 - smooth01(hidden, 1.5, 4.0)
eye2 = [-at(signed(e)) for e in EYES]           # > 0 outside the opening
eye = np.minimum(*eye2)
brow = np.minimum(*(-at(signed(b, True)) for b in BROWS))
lip = at(signed(LIPS))                          # > 0 inside the lips
nostril = np.min([np.hypot(XYZ[..., 0] - lm[i][0], XYZ[..., 1] - lm[i][1]) for i in (98, 327, 2, 97, 326)], 0)

# ---------------------------------------------------------------- masks
near = cov & (XYZ[..., 2] > at(np.maximum(zf, -300)) - 30)
front_ = smooth01(NZ, 0.0, 0.25)
Me = (1 - smooth01(eye, *P["EYE_MM"])) * smooth01(brow, 0.3, 2.5)
Me = Me * np.maximum(front_ * vis, (1 - vis) * (eye < 5)) * near
Mm = (1 - smooth01(-lip, *P["MOUTH_MM"])) * smooth01(nostril, 4, 7.5)
Mm = Mm * np.maximum(front_ * vis, (1 - vis) * (lip > -3) * (hidden < 20)) * near
Mm = Mm * ~cv2.dilate(bag.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)   # the mouth bag stays
mask = np.maximum(Me, Mm)
mask[mask < 1 / 512] = 0

# ---------------------------------------------------------------- colour
soft = lambda x, m: m * np.tanh(x / m)
rl = lum(relief)[:, None]
base = texels(diffuse(tone + soft(rl, P["RELIEF_MAX"]) + P["RELIEF_AB"] * soft(relief - rl, P["RELIEF_MAX"] / 2), 1.0))
mid = [lm[e][:, 1].mean() for e in EYES]
side = (eye2[1] < eye2[0]).astype(int)
upper = smooth01(XYZ[..., 1] - np.choose(side, mid), -2.0, 2.0)
tint = upper[..., None] * (1 - smooth01(eye, 3, 11))[..., None] * np.array(P["LID"]) + (1 - upper)[..., None] * (1 - smooth01(eye, 1.5, 9))[..., None] * np.array(P["LOWER"])
can = np.min([np.hypot(XYZ[..., 0] - lm[i][0], XYZ[..., 1] - lm[i][1]) for i in (133, 362)], 0)
tint += (1 - smooth01(can, 1.5, 6))[..., None] * np.array(P["CANTHUS"])
rim = np.maximum(1 - smooth01(eye, -0.6, 0.8), (1 - vis) * (eye < 5))[..., None]
tint = tint * (1 - rim) + rim * np.array(P["RIM"])
UP_, LO_ = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
tint += (upper * vis * (1 - smooth01(np.abs(eye), 0.3, 1.5)) * P["LASH"])[..., None]   # soft shade under the upper lash roots
line = (lm[UP_] + lm[LO_]) / 2
seam = np.interp(XYZ[..., 0], line[:, 0], line[:, 1])
top = smooth01(XYZ[..., 1] - seam, -0.6, 0.6)[..., None]
wl = np.maximum(smooth01(lip, *P["LIP_EDGE"]), (1 - vis) * (lip > -3))[..., None]
ltint = top * np.array(P["LIP_UPPER"]) + (1 - top) * np.array(P["LIP_LOWER"])
inner = np.maximum(1 - smooth01(np.abs(XYZ[..., 1] - seam), 0.3, 2.5), 1 - vis)[..., None]   # wetter, redder toward the seam
ltint = ltint * (1 - inner) + inner * np.array(P["LIP_INNER"])
ref = np.log(np.asarray(g["report"]["tone_mean_lin"]))
eyes_c, lips_c = base + tint, base + wl * (0.5 * (ref - base) + ltint)    # lips: half their own surroundings, half the face's mean
low6 = np.where((Mm > Me)[..., None], lips_c, eyes_c)

# ---------------------------------------------------------------- detail
rms = lambda x, s: np.sqrt(np.maximum(cv2.GaussianBlur(x * x, (0, 0), s), 0))
gain = texels(np.clip(target / np.maximum(eN, 1e-6), 0, 3))[..., None] * P["SKIN_DETAIL"]
nz_ = gain * noise
Ln, Lp = (nz_ @ LUM), (Hp @ LUM)
clean = texels(diffuse(wP, 1.5)) > 0.9
r = rms(Lp, 1.0 / 0.113) / max(np.median(rms(Lp, 1.0 / 0.113)[clean]), 1e-6)
keep = smooth01(r, 0.45, 0.7) * (1 - smooth01(r, 1.3, 1.7)) * smooth01(eye, 3, 5) * smooth01(texels(diffuse(wP, 1.0)), 0.4, 0.8) * (lip < -3) * (1 - smooth01(FBt, 0.05, 0.3))
keep = P["PHOTO_L"] * cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 0.8 / 0.113)
lim = 3 * np.std(Lp[clean])
L6 = keep * np.clip(Lp, -lim, lim) + np.sqrt(np.clip(1 - keep ** 2, 0, 1)) * Ln
detail = L6[..., None] + (nz_ - Ln[..., None])
w = cv2.GaussianBlur(cv2.GaussianBlur(rng.normal(size=(N, N)).astype(np.float32), (0, 0), sigmaX=2.2, sigmaY=11), (0, 0), 0.8)   # fine folds across the lip
w = w / w.std() * P["LIP_DETAIL"]
detail = (1 - wl) * detail + wl * (0.6 * detail + w[..., None] * np.array([0.8, 1.15, 1.0]))
new = np.exp(low6 + detail)
# the scalp and stubble layers, as in head_b5_texture.py
new = new * (1 - 0.3 * FSt[..., None])
new = new * (1 - hm) + np.array(g["K"]["SCALP_HAIR"]) * hm
wb = (np.clip(FBt, 0, 1) * g["K"]["STUBBLE"] * grain * np.clip((new @ LUM - 0.08) / 0.2, 0, 1) * (1 - wl[..., 0]))[..., None]
new = new * (1 - wb) + shadow * wb
dark = ((1 - vis) * (lip > -3) * smooth01(hidden, *P["DARK_MM"]))[..., None]   # behind the lips: the mouth interior
new = np.exp((1 - dark) * np.log(np.maximum(new, 1e-4)) + dark * np.log([0.035, 0.01, 0.01]))

old = to_lin(B5.astype(np.float32) / 255)
mix = np.exp((1 - mask[..., None]) * np.log(np.maximum(old, 1e-4)) + mask[..., None] * np.log(np.clip(new, 1e-4, 1)))
out = np.where(mask[..., None] > 0, np.clip(to_srgb(mix) * 255 + rng.random(mix.shape) * 0.999, 0, 255).astype(np.uint8), B5)
free = ~cov & (cv2.dilate((mask > 0).astype(np.uint8), np.ones((13, 13), np.uint8)) > 0)   # gutters beside the masks follow them
ix = g["distance_transform_edt"](~cov, return_distances=False, return_indices=True)
out = np.where(free[..., None], out[ix[0], ix[1]], out)
Image.fromarray(out).save(f"{OUT_DIR}/skin.png")
report = {"params": P, "texels_given_back_to_visible_faces": regained, "changed_texels": int((out != B5).any(-1).sum()), "of": int(cov.sum()), "eye_texels": int((Me > 0.5).sum()), "mouth_texels": int((Mm > 0.5).sum()),
          "photo_detail_kept_eyes": round(float(keep[Me > 0.5].mean()), 3)}
json.dump(report, open(f"{OUT_DIR}/texture.json", "w"), indent=1)
print(json.dumps(report))
