"""head-owyn-b13's skin and normal map from everything known about his skin (owyn-9ah.112): step 2, after head_b13_sources.py. Mac,
numbers only. Privacy: input and output are Owyn's face; they stay on the share, never view them.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b13_texture.py <share root> [KEY=value ...] [TRY=<head.glb>]

b12's finished skin stays around the eyes and mouth, in hair, and off the front of the face. On bare skin between them:
  fine   < 1.4 mm      from one photo at a time (the one that looks straightest at the place), so pores stay sharp
  mid    1.4-5 mm      mean of the photos, weighted by how squarely they saw it
  blotch 5-14 mm       photos and both scans, each with its shading (a fit on the normals) taken off
  tone   > 14 mm       colour only: b12's lightness, the photos' and scans' mean hue relative to the whole face
Gains per region bring them to the photos' level, in the image itself and as the likeness suite sees it rendered. The forehead's
shortfall there is shine on pores and lines: more of it in the image looks like grit, so its relief is deeper instead. The same fine and mid lightness
gives normal.png (dark = deep), without the lids, where the client already makes relief from the skin.
Writes skin-lines.png and normal.png to source/<ASSET>/. TRY=<glb>: also puts both into a copy of that head, <ASSET>/try.glb.
"""
import io
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "../realism"))
import texture as tx  # noqa: E402

P = {"ASSET": "head-owyn-b13", "SRC": "head-owyn-b12", "PHOTOS": ["5707", "8CC2", "4632", "BCB6", "E5AF", "F66C"], "TRY": "",
     "FINE": 1.0, "MID": 1.0, "BLOTCH": 1.2, "TONE": 0.65, "KEEP": 1.25, "KEEP_EYES": 1.2, "EYE_ODD": 0.9, "EYE_LINES": 1.0,         # KEEP: detail of the parts kept from b12 (mouth, eyes); EYE_LINES: how much of it goes to lines
     "R_FOREHEAD": 1.5, "MID_FOREHEAD": 1.5, "R_CHEEK_L": 1.45, "R_CHEEK_R": 1.45, "R_NOSE": 1.0, "R_UNDER": 1.0,       # more or less of fine and mid there
     "RED": 1.2, "RED_FOREHEAD": 1.3,                                           # colour variation over lightness variation
     "LIP_PALE": 1.3,                                                          # how much of the lips' pale and unred specks goes
     "SCAN": 0.35, "LIM_UP": 0.2, "LIM_DOWN": 0.3, "DEPTH": 0.6, "DEPTH_FOREHEAD": 2.0, "NORMAL_SIZE": 1024}
SHARE = sys.argv[1]
for a in sys.argv[2:]:
    k, v = a.split("=", 1)
    assert k in P, k
    P[k] = v if isinstance(P[k], str) else json.loads(v)
DIR = f"{SHARE}/source/{P['ASSET']}"
LUM = tx.LUM
S = np.load(f"{DIR}/sources.npz")
rng = np.random.default_rng(13)


def smooth01(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)


# ---------------------------------------------------------------- the front of the face in the texture
j, B = tx.split(open(f"{SHARE}/export/models/{P['SRC']}.raw.glb", "rb").read())
mesh = next(m for m in j["meshes"] if m["name"].endswith("-head") or m["name"] == "head")["primitives"][0]
at = {n: tx.accessor(j, B, i) for n, i in mesh["attributes"].items() if n in ("POSITION", "NORMAL", "TEXCOORD_0")}
eyes = np.array([next(n["translation"] for n in j["nodes"] if n.get("name", "").endswith(e)) for e in ("eye-L", "eye-R")])
rgb0 = np.asarray(Image.open(f"{SHARE}/source/{P['SRC']}/skin-lines.png").convert("RGB"))
N = rgb0.shape[0]
geo, hit = tx.raster(at["TEXCOORD_0"], tx.accessor(j, B, mesh["indices"]).reshape(-1, 3).astype(int), np.c_[at["POSITION"], at["NORMAL"]], N)
pos, nrm = geo[..., :3] * 1000, geo[..., 3:]
nrm = nrm / np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
ipd = np.linalg.norm(eyes[0] - eyes[1]) * 1000
q = (pos - eyes.mean(0) * 1000) / ipd          # from between the eyes, in eye distances; +x = his left
step = np.linalg.norm(np.diff(pos, axis=1, append=pos[:, -1:]), axis=-1)
front = hit & S["b8.cov"] & (nrm[..., 2] > .1) & (np.abs(q[..., 0]) < 1.2) & (q[..., 1] > -2.2) & (q[..., 1] < 1.6)
mm = float(np.median(step[front]))
front &= (step > .5 * mm) & (step < 2.2 * mm)
front = cv2.morphologyEx(front.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
n_, lab_, st_, _ = cv2.connectedComponentsWithStats(front, connectivity=4)
front = (lab_ == 1 + st_[1:, 4].argmax()).astype(np.uint8)
front[[0, -1]] = front[:, [0, -1]] = 0
edge = cv2.distanceTransform(front, cv2.DIST_L2, 5) * mm

# the dense surface's fields at the texels (they are smooth: a quarter of the resolution is enough)
from scipy.spatial import cKDTree  # noqa: E402
V, Q4 = S["b5.V"], 4
sm = front[::Q4, ::Q4] > 0
_, near = cKDTree(V).query(pos[::Q4, ::Q4][sm], 4, workers=-1)


def texels(a):
    a = np.asarray(a, np.float32).reshape(len(V), -1)
    o = np.zeros((*sm.shape, a.shape[1]), np.float32)
    o[sm] = a[near].mean(1)
    den = cv2.GaussianBlur(sm.astype(np.float32), (0, 0), 1)[..., None]
    o = cv2.GaussianBlur(o, (0, 0), 1).reshape(*sm.shape, -1) / np.maximum(den, 1e-3)
    return cv2.resize(o, (N, N), interpolation=cv2.INTER_LINEAR).reshape(N, N, -1)


hair = np.max([texels(S["b5.fb"])[..., 0], texels(S["b5.fs"])[..., 0]], 0)
bare = smooth01(-hair, -.25, -.05) * (1 - smooth01(S["b8.mask"].astype(np.float32), 0, .6)) * smooth01(S["b8.brow"], 1.5, 5) * (texels(S["b5.mouth_v"])[..., 0] < .01) * smooth01(edge, .5, 6)
M = bare > .02


def blur(a, w, s):
    """Gaussian of s mm over the skin with weight w; coarse ones on a smaller image."""
    if a.ndim == 3 and a.shape[2] > 4:
        return np.stack([blur(a[..., i], w, s) for i in range(a.shape[2])], -1)
    f = max(1, int(s / mm / 6))
    w = w.astype(np.float32)
    x = a * (w[..., None] if a.ndim == 3 else w)
    size = (N // f, N // f)
    d = lambda v: cv2.GaussianBlur(cv2.resize(v, size, interpolation=cv2.INTER_AREA) if f > 1 else v, (0, 0), s / mm / f)
    up = lambda v: cv2.resize(v, (N, N), interpolation=cv2.INTER_LINEAR) if f > 1 else v
    den = np.maximum(up(d(w)), 1e-3)
    return up(d(x)) / (den[..., None] if a.ndim == 3 else den)


def soft(x, up, down):
    return np.where(x > 0, up * np.tanh(x / up), down * np.tanh(x / down))


def lab(x):
    """log linear RGB -> L*a*b*, with the face's median skin at b12's"""
    c = np.exp(x) @ np.array([[.4124, .2126, .0193], [.3576, .7152, .1192], [.1805, .0722, .9505]]) / [.9505, 1, 1.089]
    f = np.cbrt(np.maximum(c, 1e-4))
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def shading(y, w):
    """Lightness fitted on the normals (smooth light), relative to its mean."""
    x, yy, z = np.moveaxis(nrm, -1, 0)
    A = np.stack([np.ones_like(x), x, yy, z, x * yy, yy * z, x * z, x * x - yy * yy, 3 * z * z - 1], -1)
    k = w > .3
    s = np.flatnonzero(k.ravel())[::23]
    c = np.linalg.lstsq(A.reshape(-1, 9)[s] * w.ravel()[s, None], y.ravel()[s] * w.ravel()[s], rcond=None)[0]
    f = A @ c
    lo, hi = np.percentile(f.ravel()[s], [1, 99])
    return (np.clip(f, lo, hi) - np.median(f.ravel()[s])).astype(np.float32)


def bands(x, w):
    a, b, c = blur(x, w, .8), blur(x, w, 2.4), blur(x, w, 6.0)
    return {"fine": x - a, "mid": a - b, "blotch": b - c, "tone": c}


x0 = np.log(np.maximum(tx.to_lin(rgb0 / 255.0), 1e-3)).astype(np.float32)
b0 = bands(x0, (front > 0) & (S["b8.mask"] < .5) & (hair < .2))
src = {}
for p in P["PHOTOS"]:
    x, c = S[f"photo.{p}"].astype(np.float32), S[f"cos.{p}"].astype(np.float32)
    w = smooth01(c, .3, .7) * bare * (c > 0)
    # hair, glasses' shade and shine that isn't skin: far from its surroundings' lightness
    y = x @ LUM
    r = y - blur(y, w > .05, 8.0)
    s = 1.48 * np.median(np.abs(r[w > .5]))
    w = w * smooth01(-np.abs(r), -4.5 * s, -3 * s)
    w = np.minimum(w, cv2.erode(w, np.ones((5, 5), np.uint8)))
    x = x - shading(y, w)[..., None]
    x = x - np.median(x[w > .5], 0)
    src[p] = (bands(x, np.maximum(w, 1e-4 * (c > 0))), w, c)
for p in ("scan1", "scan2"):
    x, off = texels(S[p]), texels(np.minimum(S[f"off.{p}"], 9))[..., 0]
    w = bare * smooth01(-off, -4, -2)
    x = x - shading(x @ LUM, w)[..., None]
    x = x - np.median(x[w > .5], 0)
    src[p] = (bands(x, np.maximum(w, 1e-4)), w, None)

# ---------------------------------------------------------------- how well the sources agree
photos, report = P["PHOTOS"], {"params": P, "mm_per_texel": round(mm, 3)}
ref = {b: sum(src[p][1][..., None] * src[p][0][b] for p in photos) / np.maximum(sum(src[p][1] for p in photos), 1e-3)[..., None] for b in ("mid", "blotch", "tone")}
corr = {}
for p in src:
    for b in ("mid", "blotch"):
        o = [r for r in photos if r != p]
        wo = sum(src[r][1] for r in o)
        m = (src[p][1] > .5) & (wo > .5)
        if m.sum() < 5000:
            continue
        mean = sum(src[r][1][..., None] * src[r][0][b] for r in o)[m] / wo[m][:, None]
        a = src[p][0][b][m]
        corr[f"{p}.{b}"] = [round(float(np.corrcoef(a @ LUM, mean @ LUM)[0, 1]), 2), round(float(np.corrcoef(a[:, 0] - a[:, 1], mean[:, 0] - mean[:, 1])[0, 1]), 2)]
report["agreement with the other photos (lightness, redness)"] = corr

# ---------------------------------------------------------------- fuse
W = np.stack([src[p][1] * src[p][2] ** 2 for p in photos], -1)
have = smooth01(W.sum(-1), .05, .4) * bare
one = np.exp(14 * (blur(W, np.ones((N, N), np.float32), 2.5) - W.max(-1, keepdims=True))) * (W > .02)
one = blur(one / np.maximum(one.sum(-1, keepdims=True), 1e-6), np.ones((N, N), np.float32), .5) * (W > .02)
one /= np.maximum(one.sum(-1, keepdims=True), 1e-6)
fuse = lambda b, w: sum(w[..., i, None] * src[p][0][b] for i, p in enumerate(photos))
W1 = W / np.maximum(W.sum(-1, keepdims=True), 1e-6)
fine, mid = fuse("fine", one), fuse("mid", W1)
wide = {}
for b in ("blotch", "tone"):
    num, den = fuse(b, W), W.sum(-1)
    for p in ("scan1", "scan2"):
        num, den = num + P["SCAN"] * src[p][1][..., None] * src[p][0][b], den + P["SCAN"] * src[p][1]
    wide[b] = num / np.maximum(den, 1e-6)[..., None]
report["share of the bare skin's fine detail"] = {p: round(float((one[..., i] * have).sum() / have.sum()), 3) for i, p in enumerate(photos)}
den = W.sum(-1) + P["SCAN"] * (src["scan1"][1] + src["scan2"][1])
report["scans' share of blotch and tone"] = [round(float((P["SCAN"] * src[p][1] / np.maximum(den, 1e-6) * have).sum() / have.sum()), 3) for p in ("scan1", "scan2")]

ax, ay = q[..., 0], q[..., 1]
bump = lambda x, a, b, c, d: smooth01(x, a, b) * (1 - smooth01(x, c, d))
reg = {"R_FOREHEAD": smooth01(ay, .4, .6) * (1 - .8 * smooth01(np.abs(ax), .4, .6)), "R_NOSE": (1 - smooth01(np.abs(ax), .25, .4)) * bump(ay, -1.1, -.95, 0, .3),
       "R_CHEEK_L": smooth01(ax, .3, .5) * bump(ay, -1.6, -1.3, -.35, -.15), "R_CHEEK_R": smooth01(-ax, .3, .5) * bump(ay, -1.6, -1.3, -.35, -.15),
       "R_UNDER": bump(np.abs(ax), .2, .35, .85, 1) * bump(ay, -.5, -.35, -.12, 0)}
gain = 1 + sum(m * (P[k] - 1) for k, m in reg.items())
calm = 1 + reg["R_FOREHEAD"] * (P["MID_FOREHEAD"] - 1)   # his forehead is even: averaging the photos loses more of it there
red = P["RED"] * (1 + reg["R_FOREHEAD"] * (P["RED_FOREHEAD"] - 1))


def det(b, g):
    """A band with its gain, lightness and colour apart, held within the limits."""
    y = (b @ LUM)[..., None]
    return soft(g[..., None] * y, P["LIM_UP"], P["LIM_DOWN"]) + soft((g * red)[..., None] * (b - y), .12, .12)


# hue: b12's lightness stays, and its mean colour
hue = wide["tone"] - (wide["tone"] @ LUM)[..., None]
hue0 = b0["tone"] - (b0["tone"] @ LUM)[..., None]
k = have > .5
dt = (hue - np.median(hue[k], 0)) - (hue0 - np.median(hue0[k], 0))
new = b0["tone"] + P["TONE"] * dt + det(wide["blotch"], P["BLOTCH"] * calm) + det(mid, P["MID"] * gain * calm) + det(fine, P["FINE"] * gain)
x = x0 + have[..., None] * (new - x0)
if P["KEEP"] != 1 or P["KEEP_EYES"] != 1:   # the parts kept from b12: his lids, corners and lips
    y = x0 @ LUM
    f = front.astype(np.float32)
    local = np.sqrt(blur((blur(y, f, .35) - blur(y, f, 1.4)) ** 2, f, 1.0))        # more where there are lines, less on plain skin between
    lines = np.where(ay > -.55, np.clip(local / np.median(local[(S["b8.eye"] > 1) & (S["b8.eye"] < 14) & (front > 0)]), 0, 2.5) ** P["EYE_LINES"], 1)
    x += (lines.astype(np.float32) * smooth01(S["b8.mask"].astype(np.float32), 0, .6) * smooth01(edge, .3, 1.5) * (np.where(ay > -.55, P["KEEP_EYES"], P["KEEP"]) - 1).astype(np.float32) * soft(blur(y, f, .25) - blur(y, f, 1.6), .12, .16))[..., None]
if P["LIP_PALE"]:   # b12's image was compressed enough to hide these: beard and shine between his lip lines
    lips = smooth01(S["b8.lip"], .3, 1.5) * front
    y = x @ LUM
    r = x[..., 0] - x[..., 1]                                                    # redness
    less = np.minimum(blur(r, lips, .25) - blur(r, lips, 4.0) + .02, 0)
    pale = np.maximum(blur(y, lips, .25) - blur(y, lips, 4.0) - .12, 0)
    x += (P["LIP_PALE"] * lips)[..., None] * (-less[..., None] * np.array([.55, -.45, -.1], np.float32) - pale[..., None])
if P["EYE_ODD"]:   # patches round the eyes much darker or lighter than the skin there, part of the way back; his creases are finer and stay
    ring = smooth01(S["b8.eye"], .3, 1.2) * (1 - smooth01(S["b8.eye"], 11, 14)) * smooth01(S["b8.brow"], 1, 2.5) * front
    y = blur(x @ LUM, ring, 2.5)
    y -= np.median(y[ring > .9])
    x -= (P["EYE_ODD"] * ring * np.sign(y) * np.maximum(np.abs(y) - .12, 0))[..., None]
rms = lambda a: round(float(np.sqrt(np.mean((a[k] @ LUM) ** 2))), 4)
report["lightness rms b12 -> b13"] = {n: [rms(b0[n]), rms(a)] for n, a in (("fine", det(fine, P["FINE"] * gain)), ("mid", det(mid, P["MID"] * gain)), ("blotch", P["BLOTCH"] * wide["blotch"]))}
for n_, a_ in (("b12", x0), ("b13", x)):
    t = (S["b8.eye"] > 1) & (S["b8.eye"] < 11) & (S["b8.brow"] > 2) & (front > 0) & (nrm[..., 2] > .45)
    v = lab(blur(a_, front.astype(np.float32), .5))[t] - np.median(lab(a_)[t], 0)
    report[f"odd colours round the eyes, {n_}"] = round(float(((np.abs(v[:, 0]) > 10) | (np.hypot(v[:, 1], v[:, 2]) > 5)).mean()), 4)
report["share of the front rebuilt"] = round(float(have[front > 0].mean()), 3)
out = np.where((front > 0)[..., None], tx.to_srgb(np.exp(x)), rgb0 / 255.0)
out = np.where(np.abs(x - x0).max(-1, keepdims=True) > 1e-5, np.clip(out, 0, 1) * 255 + rng.random((N, N, 1)) - .5, rgb0)
skin = np.clip(np.round(out), 0, 255).astype(np.uint8)
Image.fromarray(skin).save(f"{DIR}/skin-lines.png")

# ---------------------------------------------------------------- normal map (glTF: +x right, +y up in the image)
y = x @ LUM
f = front.astype(np.float32)
h = P["DEPTH"] * (1 + reg["R_FOREHEAD"] * (P["DEPTH_FOREHEAD"] - 1)) * soft(blur(y, f, .15) - blur(y, f, 1.6), .15, .25)            # mm
h *= smooth01(S["b8.eye"], 5, 9) * smooth01(-hair, -.25, -.05) * smooth01(S["b8.brow"], 1.5, 5) * smooth01(edge, .5, 3) * (front > 0)
h = cv2.resize(h, (P["NORMAL_SIZE"],) * 2, interpolation=cv2.INTER_AREA)
mt = mm * N / P["NORMAL_SIZE"]
gx, gy = np.gradient(h, axis=1) / mt, np.gradient(h, axis=0) / mt
n = np.stack([-gx, gy, np.ones_like(h)], -1)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
nm = np.round((n * .5 + .5) * 255).astype(np.uint8)
Image.fromarray(nm).save(f"{DIR}/normal.png")
kk = cv2.resize(have, h.shape[::-1]) > .5
report["normal map slope p50 p95"] = np.round(np.percentile(np.hypot(gx, gy)[kk], [50, 95]), 3).tolist()

if P["TRY"]:
    enc = lambda a, q_: (lambda b: (Image.fromarray(a).save(b, "WEBP", quality=q_, method=6), b.getvalue())[1])(io.BytesIO())
    j, B = tx.split(open(P["TRY"], "rb").read())
    j, B = tx.replace_view(j, B, tx.skin_view(j), enc(skin, tx.QUALITY))
    ni = enc(nm, 90)
    B = bytes(B) + b"\0" * (-len(B) % 8)
    j["bufferViews"].append({"buffer": 0, "byteOffset": len(B), "byteLength": len(ni)})
    B += ni
    j["buffers"][0]["byteLength"] = len(B)
    j["images"].append({"bufferView": len(j["bufferViews"]) - 1, "mimeType": "image/webp"})
    j["textures"].append({"extensions": {"EXT_texture_webp": {"source": len(j["images"]) - 1}}})
    m = next(m for m in j["materials"] if m["name"].endswith("-skin") or m["name"] == "skin")
    m["normalTexture"] = {"index": len(j["textures"]) - 1}
    open(f"{DIR}/try.glb", "wb").write(tx.join(j, B))
    report["normal map bytes"] = len(ni)

# ---------------------------------------------------------------- per area: b12 and b13 against each source, light taken off all
AREAS = {"forehead": (0, 40, 26, 46), "brow": (12, 45, 10, 20), "radix and bridge": (0, 9, -24, 8), "nose tip": (0, 8, -46, -28), "alae": (9, 18, -46, -30),
         "under the eyes": (16, 42, -24, -12), "cheeks": (24, 50, -46, -26), "nasolabial fold": (18, 30, -60, -42)}   # tools/likeness/scans.py


def plain(x, w):
    x = x - shading(x @ LUM, w)[..., None]
    return x - np.median(x[w > .5], 0) + np.median(x0[bare > .5], 0)


full = lambda p: sum(src[p][0].values()) + np.median(x0[bare > .5], 0)
all_photos = sum(W[..., i, None] * full(p) for i, p in enumerate(photos)) / np.maximum(W.sum(-1), 1e-6)[..., None]
skins = {"b12": (plain(x0, bare), bare), "b13": (plain(x, bare), bare), "photos": (all_photos, have), "scan 1": (full("scan1"), src["scan1"][1]), "scan 2": (full("scan2"), src["scan2"][1])}
fm = {n: (lab(v), w, bands(v, np.maximum(w, 1e-4))) for n, (v, w) in skins.items()}
table = {}
for a, (xa, xb, ya, yb) in AREAS.items():
    t = (np.abs(ax) * 60 >= xa) & (np.abs(ax) * 60 <= xb) & (ay * 60 >= ya) & (ay * 60 <= yb) & (have > .5)
    row = {}
    for n in ("b12", "b13"):
        for r in ("photos", "scan 1", "scan 2"):
            m = t & (fm[r][1] > .5)
            if m.sum() < 300:
                continue
            de = np.linalg.norm(np.median(fm[n][0][m], 0) - np.median(fm[r][0][m], 0))
            sd = lambda k, b: np.std(fm[k][2][b][m] @ LUM)
            row[f"{n} vs {r}"] = [round(float(de), 2)] + [round(float(np.log2(sd(n, b) / sd(r, b))), 2) for b in (("fine", "mid", "blotch") if r == "photos" else ("mid", "blotch"))]
    if row:
        table[a] = row
report["areas: colour distance dE, then log2 of detail (photos: fine, mid, blotch; scans: mid, blotch)"] = table
json.dump(report, open(f"{DIR}/texture-b13.json", "w"), indent=1)
for k_, v_ in report.items():
    print(k_, json.dumps(v_).replace("}, ", "},\n  "))
