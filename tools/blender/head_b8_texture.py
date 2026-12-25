"""head-owyn-b8 skin (owyn-9ah.94): b6's skin with Owyn's real detail back around the eyes and mouth. Runs on the Mac, on
numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b8_texture.py <share root> [KEY=json ...]

Re-runs head_b6_texture.py (which re-runs b5's, about 3 minutes), checks that it reproduces b6, writes
source/head-owyn-b8/skin.png and texture.json. head_b5_build.py with SRC=head-owyn-b7 ASSET=head-owyn-b8 puts it on b7.
Privacy: the photos and skin.png are Owyn's face. Never view them.

b6 painted these regions with smooth tints and cheek-like noise, and kept photo detail only where it was as fine and weak as on
the cheek. That threw away what is his: lid folds, crow's feet, the inner eye corners, creases at the mouth, lip lines.
Here, inside b6's masks:
  source   the original HEIC of the front photo (lossless PNG in Head/png: no 16 px JPEG blocks), placed exactly as in the a2
           skin; averaged with a second photo of the same session wherever the two agree. Never mirrored.
  bands    b6's colour keeps everything above SPLIT mm; below it the photo's lightness replaces b6's (GAIN per band), and part
           of its colour. Brightening is limited more than darkening: shine is light, creases aren't.
  mask     b6's, extended to 2-4 mm from the nostrils
  holes    lashes, brow and beard hairs (thin and dark, only looked for where hair grows) are cut out and filled from
           the skin between them; b6's generated detail remains only there
The other two front photos aren't used, so the likeness checks (real.detail.*) can compare against them.
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
P8 = {"OUT8": "head-owyn-b8", "PHOTOS": ["5707B484-4998-4F11-A2D2-55AF16B09262", "8CC27812-43D8-40DC-8CA3-EDBEB9DE1541"],
      "LANDMARKS": "review/likeness-tests/b6-final/work/realism-in.json", "CROP": "source/head-owyn-a/front_crop.jpg",
      "SPLIT": 6.0, "GAIN": [1.0, 1.05, 0.7], "BANDS": [1.4, 3.0], "SECOND": 0.35, "UP": 0.28, "DOWN": 0.65, "DOWN_LID": 0.35, "AB": 0.6, "AB_MAX": 0.06, "AB_FINE": 1.0,
      "LASH_MM": [0.6, 1.6], "HAIR": 0.14, "LASH_HAIR": 0.14, "FOLD_HAIR": 0.32, "NOSTRIL_MM": [2.0, 4.0], "UP_RING": 0.10, "DOWN_RING": 0.14, "LIP_UP": 0.12, "LIP_GAIN": 1.1, "LIP_AB": 0.6, "LIP_DOWN": 0.32, "RING_SHARE": 0.5}
for a in sys.argv[2:]:
    k, v = a.split("=", 1)
    assert k in P8, k
    P8[k] = json.loads(v) if v[0] in "[-0123456789" else v
sys.argv = [sys.argv[0], sys.argv[1], f"OUT={P8['OUT8']}"]
g6 = {"__name__": "b6", "__file__": os.path.join(HERE, "head_b6_texture.py")}
exec(open(g6["__file__"]).read(), g6)
globals().update({k: g6[k] for k in ("SHARE N LUM smooth01 to_lin to_srgb PH H pos cov tid tbc tri field fit k_ eye lip brow nostril vis front_ Me Mm mask low6 detail wl FBt FSt hm "
                                     "grain shadow dark rng g OUT_DIR B5".split())})
B6 = np.asarray(Image.open(f"{OUT_DIR}/skin.png").convert("RGB"))
want = np.asarray(Image.open(f"{SHARE}/source/head-owyn-b6/skin.png").convert("RGB"))
assert np.abs(B6.astype(int) - want).max() <= 1, "head_b6_texture.py no longer reproduces the b6 skin"
# b6's mouth mask faded out 4-7.5 mm from the nostrils and left b5's moustache hairs on the skin there
under_nose = (1 - smooth01(-lip, *g6["P"]["MOUTH_MM"])) * smooth01(nostril, *P8["NOSTRIL_MM"]) * front_ * vis * g6["near"] * (lip < 0)
Mm = np.maximum(Mm, under_nose * ~cv2.dilate(g6["bag"].astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool))
mask = np.maximum(Me, Mm)
mask[mask < 1 / 512] = 0
sys.path.insert(0, os.path.join(HERE, "../likeness"))
import facemap as fm  # noqa: E402

MMF, MMT = 0.12, 0.113   # mm per pixel of the photo frame, per texel of the front island


def srgb_photo(name):
    """The lossless copy, converted from the phone's Display P3 to sRGB like the a2 crop."""
    from io import BytesIO
    from PIL import ImageCms, ImageOps
    im = ImageOps.exif_transpose(Image.open(f"{SHARE}/Head/png/{name}.png"))
    if im.info.get("icc_profile"):
        im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(BytesIO(im.info["icc_profile"])), ImageCms.createProfile("sRGB"), outputMode="RGB")
    return np.asarray(im.convert("RGB"))


# ---------------------------------------------------------------- the photos in one frame
inp = json.load(open(f"{SHARE}/{P8['LANDMARKS']}"))
logs, flm = [], None
for i, name in enumerate(P8["PHOTOS"]):
    im = srgb_photo(name)
    lm8, mm = fm.photo_landmarks(inp["pairs"][name], im.shape[1])
    if i == 0:
        flm, n = fm.frame(lm8, mm, MMF)
        main, scale0, off0 = im, MMF / mm, lm8[[168, 199]].mean(0) - n / 2 * MMF / mm
        yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
        m = np.stack([xx * scale0 + off0[0], yy * scale0 + off0[1]], -1).astype(np.float32)
    else:
        m = fm.warp(flm, lm8, n)
    logs.append(np.log(np.maximum(fm.to_lin(np.clip(fm.pull(im, m, MMF / mm), 0, 255)), 2e-3)).astype(np.float32))
Gf = lambda x, s: cv2.GaussianBlur(x, (0, 0), s / MMF)
hp = lambda x: Gf(x, 0.15) - Gf(x, 2.0)
first = logs[0]
second = fm.shift(logs[1], fm.align(first @ LUM.astype(np.float32), logs[1] @ LUM.astype(np.float32), MMF))
a_, b_ = hp(first @ LUM.astype(np.float32)), hp(second @ LUM.astype(np.float32))
agree = Gf(a_ * b_, 1.5) / np.sqrt(np.maximum(Gf(a_ * a_, 1.5) * Gf(b_ * b_, 1.5), 1e-10))
w2 = P8["SECOND"] * smooth01(agree, 0.45, 0.75).astype(np.float32)[..., None]
second = second + Gf(first - second, 3.0)   # its light and colour above 3 mm are the first photo's
fused = (1 - w2) * first + w2 * second

# hairs: thinner than about 1 mm and darker than the skin on both sides, looked for only where hair grows
Lf = Gf(fused @ LUM.astype(np.float32), 0.12)
disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(1.2 / MMF) | 1,) * 2)
thin = cv2.morphologyEx(Lf, cv2.MORPH_CLOSE, disk) - Lf
eyef = np.minimum(*(fm.outline(flm, fm.EYE[s], n, MMF) for s in "RL"))
browf = np.minimum(*(fm.outline(flm, b, n, MMF, True) for b in fm.BROWS))
lipf = fm.outline(flm, fm.LIPS_OUT, n, MMF)
yy = np.mgrid[0:n, 0:n][0]
beardf = (yy > flm[2][1] - 1 / MMF) & (lipf > -1.2)
xx = np.mgrid[0:n, 0:n][1]
corner_d = np.min([np.hypot(xx - flm[i][0], yy - flm[i][1]) for i in (133, 362)], 0) * MMF
lash = (eyef < 3.5) & (corner_d > 5)   # no lashes at the inner corners: what is thin and dark there is a fold
fold_d = np.min([np.hypot(xx - flm[i][0], yy - flm[i][1]) for i in (61, 291)], 0) * MMF
cut = P8["FOLD_HAIR"] + (P8["HAIR"] - P8["FOLD_HAIR"]) * smooth01(fold_d, 4, 8)   # the creases at the mouth corners stay
hair = (beardf & (thin > cut)) | (lash & (thin > P8["LASH_HAIR"])) | ((browf < 2) & (thin > P8["HAIR"]))
hair = cv2.dilate(hair.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
ok = (~hair & (eyef > P8["LASH_MM"][0])).astype(np.float32)

# ---------------------------------------------------------------- frame -> texels, placed as in head_a2_texture.py
sift = cv2.SIFT_create(6000)
grey = lambda im: cv2.cvtColor(im, cv2.COLOR_RGB2GRAY)
crop = np.asarray(Image.open(f"{SHARE}/{P8['CROP']}").convert("RGB"))
ka, da = sift.detectAndCompute(grey(crop), None)
kb, db = sift.detectAndCompute(grey(main), None)
pairs = [q[0] for q in cv2.BFMatcher().knnMatch(da, db, k=2) if q[0].distance < 0.7 * q[1].distance]
T, inl = cv2.estimateAffinePartial2D(np.float32([ka[q.queryIdx].pt for q in pairs]), np.float32([kb[q.trainIdx].pt for q in pairs]), ransacReprojThreshold=1.0)
assert inl.sum() > 200, inl.sum()
C, W_ = np.array(fit["centers"]), np.array(fit["weights"])
co = PH["POSITION"].astype(float)
q = np.stack([(co[:, 0] - fit["cam"][0]) / (fit["ortho"] / fit["res"]) + fit["res"] / 2, (fit["cam"][2] - co[:, 1]) / (fit["ortho"] / fit["res"]) + fit["res"] / 2], 1)
gg = np.concatenate([np.exp(-((q[a:a + 2000, None] - C[None]) ** 2).sum(-1) / (2 * fit["sigma_px"] ** 2)) @ W_ for a in range(0, len(q), 2000)])
p = (q + gg - np.array(fit["sim"]["t"])) @ np.array(fit["sim"]["R"]) / fit["sim"]["s"]
p = ((p - 0.5) @ T[:, :2].T + T[:, 2] - off0) / scale0
back = g["cKDTree"](PH["TEXCOORD_0"]).query(H["TEXCOORD_0"])[1]
F = field(p[back]).astype(np.float32)
at = lambda im: cv2.remap(np.asarray(im, np.float32), F[..., 0], F[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
Pt = at(fused)
# how well it sits: the photo against the a2 skin b5 took its detail from
Gt = lambda x, s: cv2.GaussianBlur(np.asarray(x, np.float32), (0, 0), s / MMT)
chk = cov & (mask > 0.5) & (vis > 0.9)
u, v = (Gt(x @ LUM, 0.3) - Gt(x @ LUM, 1.5) for x in (Pt, np.log(np.maximum(PH["img"], 2e-3))))
placed = float(np.corrcoef(u[chk], v[chk])[0, 1])

# ---------------------------------------------------------------- his detail in, b6's out
conf = np.clip(at(ok), 0, 1) * np.where(cov, 1, 0) * vis * smooth01(front_, 0.3, 0.8) * (mask > 0)
conf = conf.astype(np.float32)
norm = lambda x, s: (Gt(x * (conf if x.ndim == 2 else conf[..., None]), s) / np.maximum(Gt(conf, s), 1e-3)[(...,) + (None,) * (x.ndim - 2)])
Pl, Tl = (Pt @ LUM).astype(np.float32), (low6 @ LUM).astype(np.float32)
r = Pl - Tl
fill = norm(r, 0.35)                                       # between the hairs
r = conf * r + (1 - conf) * np.where(Gt(conf, 0.35) > 0.05, fill, norm(r, 1.2))
lo = [r, *(norm(r, s) for s in (*P8["BANDS"], P8["SPLIT"]))]
lips = wl[..., 0]
ring = (Mm > Me) * (1 - lips) * smooth01(at(fold_d), 6, 9)   # around the lips, away from the corners: under the beard
S = sum(gain * w * (a - b) for gain, w, a, b in zip(P8["GAIN"], (1, 1, 1 - np.maximum(lips, ring)), lo[:-1], lo[1:]))   # lips and the skin round them keep b6's broad shading
up = (1 - lips) * P8["UP"] + lips * P8["LIP_UP"]
down = P8["DOWN_LID"] + (P8["DOWN"] - P8["DOWN_LID"]) * smooth01(eye, 2.0, 6.0)   # near the lids dark is also lash roots and their shade
down = down + lips * (P8["LIP_DOWN"] - down)   # deeper would also take the red out
up, down = up + ring * (P8["UP_RING"] - up), down + ring * (P8["DOWN_RING"] - down)
S = np.where(S > 0, up * np.tanh(S / up), down * np.tanh(S / down)) * (1 - (1 - P8["LIP_GAIN"]) * lips)
rc = (Pt - Pl[..., None]) - (low6 - Tl[..., None])
rc = norm(rc, P8["AB_FINE"]) - norm(rc, P8["SPLIT"])
rc = (P8["AB"] + (P8["LIP_AB"] - P8["AB"]) * wl) * P8["AB_MAX"] * np.tanh(rc / P8["AB_MAX"])
rc = rc * (1 - ring[..., None]) + wl * (low6 - Tl[..., None]) * np.clip(-S, 0, 1)[..., None] / 2   # a line in the lip is darker, not greyer
trust = smooth01(Gt(conf, 0.5), 0.15, 0.6) * smooth01(np.where(eye > 0, eye, 0), *P8["LASH_MM"])
trust = (trust * (1 - ring * (1 - smooth01(Gt(conf, 1.5), 0.15, 0.5))))[..., None].astype(np.float32)
trust = trust * (1 - (1 - P8["RING_SHARE"]) * ring[..., None])
fine = smooth01(conf, 0.2, 0.8)[..., None]                 # generated grain where the skin under a hair was filled in
gen = (1 - trust) * detail + trust * (1 - fine) * 0.7 * detail + trust * 0.35 * (detail - (detail @ LUM)[..., None])
add = trust * (S[..., None] + rc) + gen - detail
# on and round the lips b6's colour stays as it was above 2.5 mm: shine and hair would make it lighter and greyer
w = np.where(cov, 1, 0).astype(np.float32)
add = add - np.maximum(lips, ring)[..., None] * (Gt(add * w[..., None], 2.5) / np.maximum(Gt(w, 2.5), 1e-3)[..., None])
new = np.exp(low6 + detail + add)

# ---------------------------------------------------------------- head_b6_texture.py's layers and blend
new = new * (1 - 0.3 * FSt[..., None])
new = new * (1 - hm) + np.array(g["K"]["SCALP_HAIR"]) * hm
wb = (np.clip(FBt, 0, 1) * g["K"]["STUBBLE"] * grain * np.clip((new @ LUM - 0.08) / 0.2, 0, 1) * (1 - lips))[..., None]
new = new * (1 - wb) + shadow * wb
new = np.exp((1 - dark) * np.log(np.maximum(new, 1e-4)) + dark * np.log([0.035, 0.01, 0.01]))
old = to_lin(B5.astype(np.float32) / 255)
mix = np.exp((1 - mask[..., None]) * np.log(np.maximum(old, 1e-4)) + mask[..., None] * np.log(np.clip(new, 1e-4, 1)))
out = np.where(mask[..., None] > 0, np.clip(to_srgb(mix) * 255 + rng.random(mix.shape) * 0.999, 0, 255).astype(np.uint8), B5)
free = ~cov & (cv2.dilate((mask > 0).astype(np.uint8), np.ones((13, 13), np.uint8)) > 0)
ix = g["distance_transform_edt"](~cov, return_distances=False, return_indices=True)
out = np.where(free[..., None], out[ix[0], ix[1]], out)
Image.fromarray(out).save(f"{OUT_DIR}/skin.png")
E_, M_ = Me > 0.5, (Mm > 0.5) & (lip > 0)
report = {"params": P8, "crop_matches": int(inl.sum()), "placed_corr": round(placed, 3), "photos_agree": round(float(at(agree)[E_].mean()), 3),
          "photo_share": {k: round(float(trust[..., 0][q].mean()), 3) for k, q in {"eyes": E_, "lips": M_, "mouth": (Mm > 0.5) & (lip < 0)}.items()},
          "changed_texels": int((out != want).any(-1).sum())}
json.dump(report, open(f"{OUT_DIR}/texture.json", "w"), indent=1)
print(json.dumps(report))
