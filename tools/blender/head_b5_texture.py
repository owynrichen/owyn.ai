"""head-owyn-b5 skin (owyn-9ah.64): b4's head with a rebuilt base colour. Runs on the Mac, on numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b5_texture.py <share root> [KEY=json ...]

Reads export/models/head-owyn-b4.raw.glb (geometry, UVs, the scan skin) and head-owyn-a2.raw.glb (the photo skin a9/a10
are made from, before their stubble and scalp layers; same UVs), writes source/head-owyn-b5/skin.png and texture.json.
Then head_b5_build.py puts it on b4. Privacy: the inputs and skin.png are Owyn's face. Never view them.

The low bands live on the mesh, not in the UV image: every triangle is split SUB x SUB, vertices are welded across UV
seams and colours are diffused over the surface, so an island border (the front face is one island at 0.1 mm/texel, the
sides others at 0.3) can't show as a step. All in log RGB:
  tone    > TONE mm      photo, bare skin only, shading fitted on the normals removed, left and right averaged; diffused
                         into everything that isn't bare photo skin (sides, beard, scalp, neck, ears)
  relief  FINE-TONE mm   lightness from the scan (it follows this head's shape), redness from the photo
  detail  < FINE mm      photo; where it is weaker than on the cheeks (turned away from the camera, under the beard, scalp)
                         it is topped up with noise that has the cheek detail's spectrum
Lips, lids, brows and nostrils keep the photo's own colour relative to the skin around them. Last come head_a3_skin's
scalp underpaint and stubble, from b4's hair roots, and b4's mouth bag.
"""
import io
import json
import os
import struct
import sys

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, label
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import splu
from scipy.spatial import cKDTree

SHARE = sys.argv[1]
K = {"SRC": "head-owyn-b4", "PHOTO": "head-owyn-a2", "OUT": "head-owyn-b5", "ROOTS": "head-owyn-b3", "FIT": "source/head-owyn-b1/fit2.json",
     "SUB": 4, "FINE": 2.5, "TONE": 12.0, "SCAN_L": 0.45, "SCAN_AB": 0.0, "RELIEF": 1.15, "LIDS": 0.8, "DELIGHT": 0.9, "MIRROR": 0.8, "RELIEF_MIRROR": 0.0,
     "DETAIL": 1.0, "TOPUP": 0.9, "CHROMA": 1.0, "LIGHT": 0.0, "REGION_AB": 1.0,
     "STUBBLE": 0.12, "SCALP_HAIR_MIX": 0.95, "SCALP_HAIR": [0.075, 0.045, 0.026], "BEARD_SHADOW": [0.16, 0.10, 0.065], "FILE": "skin.png"}
for a in sys.argv[2:]:
    k, v = a.split("=", 1)
    assert k in K, k
    K[k] = json.loads(v) if v[0] in "[-0123456789" else v
N = 2048
LUM = np.array([0.2126, 0.7152, 0.0722])
rng = np.random.default_rng(5)
smooth01 = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
to_lin = lambda s: np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
to_srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, 1) ** (1 / 2.4) - 0.055)


def load(asset):
    b = open(f"{SHARE}/export/models/{asset}.raw.glb", "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j, B = json.loads(b[20:20 + n]), b[28 + n:]

    def acc(i):
        a = j["accessors"][i]
        v = j["bufferViews"][a["bufferView"]]
        dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[a["componentType"]]
        k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        return np.frombuffer(B, dt, a["count"] * k, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, k)
    p = [m for m in j["meshes"] if m["name"].endswith("-head")][0]["primitives"][0]
    out = {k: acc(v) for k, v in p["attributes"].items()}
    out["tri"] = acc(p["indices"]).reshape(-1, 3).astype(int)
    tex = j["materials"][p["material"]]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    v = j["bufferViews"][j["images"][j["textures"][tex]["source"]]["bufferView"]]
    im = Image.open(io.BytesIO(B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB")
    out["img"] = to_lin(np.asarray(im, np.float32) / 255).astype(np.float32)
    return out


H, PH = load(K["SRC"]), load(K["PHOTO"])
assert H["img"].shape == PH["img"].shape == (N, N, 3)
pos, nrm, uv, tri = H["POSITION"] * 1000.0, H["NORMAL"], H["TEXCOORD_0"] * N - 0.5, H["tri"]   # mm, glTF axes: y up, face +z
d, _ = cKDTree(PH["TEXCOORD_0"]).query(H["TEXCOORD_0"])
uv_moved = d > 1e-4   # the mouth bag and rounding: everything else has the photo skin's UVs

# ---------------------------------------------------------------- dense welded surface and its diffusion
S = K["SUB"]
bc = np.array([(i, j, S - i - j) for i in range(S + 1) for j in range(S + 1 - i)], float) / S
at = {(i, j): n for n, (i, j) in enumerate((i, j) for i in range(S + 1) for j in range(S + 1 - i))}
small = [(at[i, j], at[i + 1, j], at[i, j + 1]) for i in range(S) for j in range(S - i)] + \
        [(at[i + 1, j], at[i + 1, j + 1], at[i, j + 1]) for i in range(S) for j in range(S - 1 - i)]
corner = lambda a: np.einsum("kc,tcd->tkd", bc, a[tri])
dp, dn, duv = (corner(a).reshape(-1, a.shape[1]) for a in (pos, nrm, uv))
key = np.unique(np.round(dp, 2), axis=0, return_inverse=True)[1].ravel()
nd = key.max() + 1
mean = lambda x: np.stack([np.bincount(key, x[:, c], nd) for c in range(x.shape[1])], 1) / np.bincount(key, minlength=nd)[:, None]
V, VN = mean(dp), mean(dn)
VN /= np.linalg.norm(VN, axis=1, keepdims=True) + 1e-9
F = key[(np.arange(len(tri))[:, None, None] * len(bc) + np.array(small)).reshape(-1, 3)]
F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
area = 0.5 * np.linalg.norm(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]), axis=1)
mass = np.maximum(sum(np.bincount(F[:, c], area / 3, nd) for c in range(3)), 1e-4)
W = coo_matrix((nd, nd))
for c in range(3):   # cotangent Laplacian
    i, j, k = F[:, c], F[:, (c + 1) % 3], F[:, (c + 2) % 3]
    u, v = V[i] - V[k], V[j] - V[k]
    cot = np.clip((u * v).sum(1) / np.maximum(np.linalg.norm(np.cross(u, v), axis=1), 1e-6), 0.02, 8) / 2
    W = W + coo_matrix((np.r_[cot, cot], (np.r_[i, j], np.r_[j, i])), (nd, nd))
Lap = (diags(np.asarray(W.sum(1)).ravel()) - W).tocsc()
_lu = {}


def diffuse(x, sigma, steps=3):
    """Gaussian of `sigma` mm over the surface (implicit heat steps)."""
    if sigma not in _lu:
        _lu[sigma] = splu((diags(mass) + (sigma ** 2 / 2 / steps) * Lap).tocsc())
    y = np.asarray(x, float).reshape(nd, -1)
    for _ in range(steps):
        y = _lu[sigma].solve(mass[:, None] * y)
    return y.reshape(np.shape(x))


def low(x, w, sigma, reach=(1, 2, 4, 8)):
    """Weighted low-pass, continued from ever wider neighbourhoods where the weight runs out."""
    out, left = np.zeros_like(x), np.ones(nd)
    for r in reach:
        den = diffuse(w, sigma * r)
        a = left * (smooth01(den, 0.02, 0.35) if r != reach[-1] else 1.0)
        out += a[:, None] * diffuse(x * w[:, None], sigma * r) / np.maximum(den, 1e-6)[:, None]
        left = left - a
    return out


# ---------------------------------------------------------------- texels <-> surface
cov, tid, tbc = np.zeros((N, N), bool), np.zeros((N, N), int), np.zeros((N, N, 3), np.float32)


def paint(ts):
    """Marks the texels of these triangles; where UVs overlap (lips, lids) the last triangle wins."""
    for t in ts:
        P = uv[tri[t]]
        x0, y0 = np.maximum(np.floor(P.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(P.max(0)).astype(int), N - 1)
        a, b, c = P
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9 or x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den
        l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den
        m = (l1 >= -0.02) & (l2 >= -0.02) & (l1 + l2 <= 1.02)
        cov[ys[m], xs[m]], tid[ys[m], xs[m]] = True, t
        tbc[ys[m], xs[m]] = np.stack([l1, l2, 1 - l1 - l2], -1)[m]


paint(range(len(tri)))
grid = np.full((S + 1, S + 1), -1)
for (i, j), n in at.items():
    grid[i, j] = n


def weights():
    """Dense vertices and their weights for every covered texel."""
    B_ = np.clip(tbc[cov], 0, 1) * S
    fi, fj = np.minimum(np.floor(B_[:, 0]).astype(int), S - 1), np.minimum(np.floor(B_[:, 1]).astype(int), S - 1)
    ri, rj = B_[:, 0] - fi, B_[:, 1] - fj
    up = (ri + rj > 1) & (fi + fj + 2 <= S)
    fits = fi + fj + 1 <= S
    fi, ri = np.where(fits, fi, np.maximum(fi - 1, 0)), np.where(fits, ri, 1.0)
    corners = np.where(up[:, None], np.stack([grid[np.minimum(fi + 1, S), np.minimum(fj + 1, S)], grid[fi, np.minimum(fj + 1, S)], grid[np.minimum(fi + 1, S), fj]], 1),
                       np.stack([grid[fi, fj], grid[np.minimum(fi + 1, S), fj], grid[fi, np.minimum(fj + 1, S)]], 1))
    cw = np.where(up[:, None], np.stack([ri + rj - 1, 1 - ri, 1 - rj], 1), np.stack([1 - ri - rj, ri, rj], 1))
    cw = np.where(corners < 0, 0, np.clip(cw, 0, 1))
    cw /= np.maximum(cw.sum(1, keepdims=True), 1e-6)
    return cw, key[tid[cov][:, None] * len(bc) + np.maximum(corners, 0)]


cw, tv = weights()


def texels(x):
    """A field on the dense surface, at every covered texel."""
    x = np.asarray(x, float)
    out = np.zeros((N, N, *x.shape[1:]), np.float32)
    out[cov] = np.einsum("nc,nc...->n...", cw, x[tv])
    return out


def lookup(img, x, y):
    """Bilinear samples at n points (cv2.remap takes at most 32k per side)."""
    n, w = len(x), 4096
    pad = lambda a: np.pad(np.asarray(a, np.float32).ravel(), (0, -n % w), mode="edge").reshape(-1, w)
    r = cv2.remap(img, pad(x), pad(y), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return r.reshape(r.shape[0] * w, -1)[:n]


def sample(img, valid):
    """An image on the dense surface: mean of ~0.6 mm around each vertex (all its UV copies), covered texels only."""
    v = (cov & valid).astype(np.float32)
    k = (0, 0)
    out = []
    for s in (1.5, 6.0):
        den = cv2.GaussianBlur(v, k, s)
        im = cv2.GaussianBlur(img * v[..., None], k, s) / np.maximum(den, 1e-4)[..., None]
        out.append([lookup(a, duv[:, 0], duv[:, 1]) for a in (im, den)])
    (f, df), (c, dc) = out
    front = (dens < 0.18)[:, None]   # 0.1 mm/texel islands need the wider kernel for the same mm
    x = np.where(front, c, f)
    return mean(np.where(np.where(front, dc, df) > 0.02, x, np.nan_to_num(c)))


e = np.linalg.norm(pos[tri[:, 0]] - pos[tri[:, 1]], axis=1) / np.maximum(np.linalg.norm(uv[tri[:, 0]] - uv[tri[:, 1]], axis=1), 1e-3)
isl, ni = label(cov)
tdens = np.zeros((N, N), np.float32)
tdens[cov] = e[tid[cov]]
imm = np.array([0] + [np.median(tdens[isl == i]) if i <= ni else 0 for i in range(1, ni + 1)])
tdens = imm[isl].astype(np.float32)   # mm per texel, per island
ctr = (uv[tri].mean(1) + 0.5).astype(int).clip(0, N - 1)
dens = np.repeat(np.where(tdens[ctr[:, 1], ctr[:, 0]] > 0, tdens[ctr[:, 1], ctr[:, 0]], e), len(bc))

# ---------------------------------------------------------------- regions
fit = json.load(open(f"{SHARE}/{K['FIT']}"))
k_ = fit["ortho"] / fit["res"]
fr = VN[:, 2] > 0.05
tree2 = cKDTree(V[fr][:, :2])
LM = np.zeros((468, 3))
for i, (px, py) in enumerate(fit["centers"][:468]):   # the front-most surface point under each landmark
    q = [((px - fit["res"] / 2) * k_ + fit["cam"][0]) * 1000, (fit["cam"][2] - (py - fit["res"] / 2) * k_) * 1000]
    near = tree2.query(q, 12)[1]
    LM[i] = V[fr][near[np.argmax(V[fr][near][:, 2])]]
iod = np.linalg.norm(LM[263] - LM[33])
cx = LM[[33, 263, 133, 362]].mean(0)[0]
brow_y = LM[[70, 63, 105, 66, 107, 300, 293, 334, 296, 336], 1].mean()


def along(ids, closed=True, step=1.0):
    P = LM[ids + ids[:1] if closed else ids]
    return np.concatenate([a + (b - a) * np.linspace(0, 1, max(2, int(np.linalg.norm(b - a) / step)))[:, None] for a, b in zip(P[:-1], P[1:])])


def inside(ids, grow=0.0):
    """Signed distance (mm, > 0 inside) to a landmark polygon seen from the front; far behind the outline counts as outside."""
    poly = LM[ids][:, :2].astype(np.float32).reshape(-1, 1, 2)
    d = np.array([cv2.pointPolygonTest(poly, (float(x), float(y)), True) for x, y in V[:, :2]]) + grow
    return np.where((V[:, 2] > LM[ids][:, 2].min() - 12) & (VN[:, 2] > -0.3), d, -99)


LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
EYES = [[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249]]
BROWS = [[70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]]
feat = smooth01(inside(LIPS), -3.0, 0.5)
lids = np.max([smooth01(inside(p), -5.0, -1.5) for p in EYES], 0)
feat = np.maximum(feat, lids)
for p in BROWS:
    feat = np.maximum(feat, smooth01(inside(p), -3.5, 0))
for p in ([98], [327]):   # nostrils
    c_ = LM[p].mean(0) * [0.6, 1, 1] + np.array([cx, 0, 0]) * [0.4, 0, 0]
    feat = np.maximum(feat, smooth01(-np.linalg.norm(V - c_, axis=1), -9, -5) * (VN[:, 1] < 0.1))

roots = json.load(open(f"{SHARE}/source/{K['ROOTS']}/hair_roots.json"))
gl = lambda pts: np.asarray(pts, float).reshape(-1, 3)[:, [0, 2, 1]] * [1000, 1000, -1000]


def field(pts, sigma, radius, q):
    """head_a3_skin's root density, evaluated on the head's own vertices as there."""
    t = cKDTree(pts)
    f = np.array([np.exp(-np.sum((pts[ix] - p) ** 2, 1) / (2 * sigma ** 2)).sum() if ix else 0 for p, ix in zip(pos, t.query_ball_point(pos, radius))])
    return np.clip(f / max(np.percentile(f[f > 0], q), 1e-6), 0, 1)


fb0, fs0 = field(gl(roots["beard"] + roots["moustache"]), 4, 9, 60), field(gl(roots["scalp"]), 6, 14, 80)
dense = lambda f: mean(corner(np.asarray(f, float).reshape(-1, 1)).reshape(-1, 1))[:, 0]
fb, fs = dense(fb0), dense(fs0)
beard = np.maximum(fb, dense(H["_BEARD"]))
hairline = cKDTree(gl(roots["scalp"] + roots.get("baby", []) + roots.get("fly", []))).query(V)[0]
beard_d = cKDTree(gl(roots["beard"] + roots["moustache"])).query(V)[0]
bald = smooth01(hairline, 4, 9) * smooth01(-(V[:, 1] - brow_y), -34, -26) * smooth01(beard_d, 2.5, 6) * (1 - smooth01(beard, 0.02, 0.15))
mouth_v = dense(uv_moved) > 0.3   # mouth bag
bare = bald * (1 - feat) * ~mouth_v * mass
face = V[:, 1] > LM[152][1] - 5
wP = bare * smooth01(VN[:, 2], 0.3, 0.6) * face      # what the front photo saw squarely
wS = bare * smooth01(VN[:, 2], 0.0, 0.3) * face * smooth01(np.min([np.linalg.norm(V[:, :2] - LM[p][:, :2].mean(0), axis=1) for p in EYES], 0), 22, 30)
wP, wS = wP / mass, wS / mass

ok = np.ones((N, N), bool)
logP, logS = np.log(np.maximum(PH["img"], 2e-3)), np.log(np.maximum(H["img"], 2e-3))
vP, vS = sample(logP, ok), sample(logS, ok)
# hair and shine left in the photo skin's bare areas: not skin tone
lum = lambda x: x @ LUM   # log-RGB weighted: close enough to log luminance for skin
for _ in range(2):
    r = lum(vP) - lum(low(vP, wP, 8.0))
    s = 1.48 * np.median(np.abs(r[wP > 0.5]))
    wP = wP * smooth01(-np.abs(r), -4.5 * s, -3 * s)

# ---------------------------------------------------------------- tone
def sh(n):
    x, y, z = n.T
    return np.stack([np.ones_like(x), x, y, z, x * y, y * z, x * z, x * x - y * y, 3 * z * z - 1], -1)


def delight(x, w):
    """log luminance of bare skin fitted on the normals; the fit (relative to its mean) is baked shading."""
    B, y, m = sh(VN), lum(x), w * mass * np.maximum(VN[:, 2], 0)   # weighted as the front view sees it
    keep = m > 0
    for _ in range(3):
        c = np.linalg.lstsq(B[keep] * np.sqrt(m[keep])[:, None], y[keep] * np.sqrt(m[keep]), rcond=None)[0]
        r = y - B @ c
        keep = (m > 0) & (np.abs(r) < 2.5 * np.std(r[keep]))
    f = B @ c
    lo, hi = np.percentile(f[keep], [1, 99])
    return np.clip(f, lo, hi) - np.average(f[keep], weights=m[keep]), float(np.exp(np.subtract(*np.percentile(f[keep], [95, 5]))))


mir = cKDTree(np.c_[V, VN * 6]).query(np.c_[V * [-1, 1, 1] + [2 * cx, 0, 0], VN * [-6, 6, 6]])[1]


def both(x, k):
    """Average with the other side; the mean keeps its level."""
    return (1 - k / 2) * x + k / 2 * x[mir]


tone0 = low(vP, wP, K["TONE"])
shade, baked = delight(vP, wP)
tone = low(vP - K["DELIGHT"] * shade[:, None], wP, K["TONE"])
tone = both(tone, K["MIRROR"])
t2, left = delight(tone, wP)   # what the blur and the mirroring left over
tone = tone - K["DELIGHT"] * t2[:, None]
ref = np.average(tone, axis=0, weights=wP * mass)
t_l, r_l = lum(tone)[:, None], lum(ref)
tone = ref + (t_l - r_l) + K["REGION_AB"] * ((tone - t_l) - (ref - r_l))
tone = diffuse(tone, 4.0)

# ---------------------------------------------------------------- relief
lowP, lowS = low(vP, wP, K["FINE"], (1, 2)), low(vS, wS, K["FINE"], (1, 2))
bP, bS = lowP - low(vP, wP, K["TONE"]), lowS - low(vS, wS, K["TONE"])
Pl, Sl = lum(bP)[:, None], lum(bS)[:, None]
kS = K["SCAN_L"] * smooth01(diffuse(wS, 4.0), 0.3, 0.8)[:, None]
kP = smooth01(diffuse(wP, 4.0), 0.25, 0.75)[:, None]
relief = (1 - kS) * kP * Pl + kS * Sl + kP * (1 - K["SCAN_AB"]) * (bP - Pl) + K["SCAN_AB"] * kS * (bS - Sl)
relief = both(relief, K["RELIEF_MIRROR"]) * K["RELIEF"]
own = diffuse(vP, K["FINE"]) - low(vP, wP, K["TONE"])   # lips, lids, brows, nostrils against the skin around them
own = own - K["DELIGHT"] * (shade[:, None] - low(shade[:, None], wP, K["TONE"]))   # as lit as the skin they sit in
own = own * (1 - (1 - K["LIDS"]) * lids[:, None])   # part of the photo's lid contrast is shadow, which the client adds itself
tone = tone - delight(tone + relief, wP)[0][:, None]
base = tone + (1 - feat[:, None]) * relief + feat[:, None] * own

# ---------------------------------------------------------------- detail
Hp = (logP - texels(diffuse(vP, K["FINE"]))) * cov[..., None]
tone_t, feat_t = texels(base), texels(feat)
wd = texels(wP * smooth01(VN[:, 2], 0.55, 0.8)) * (tdens < 0.18)
src = np.zeros((N, N))   # squares of clean cheek and forehead detail, for the spectrum
B = 96
spec, blocks = 0, 0
win = np.hanning(B)[:, None] * np.hanning(B)[None]
for y in range(0, N - B, B // 3):
    for x in range(0, N - B, B // 3):
        if wd[y:y + B, x:x + B].min() > 0.8:
            p = Hp[y:y + B, x:x + B] - Hp[y:y + B, x:x + B].mean((0, 1))
            f = np.fft.fft2(p * win[..., None], axes=(0, 1))
            spec, blocks = spec + np.einsum("yxa,yxb->yxab", f, f.conj()), blocks + 1
assert blocks > 20, blocks
spec = spec / blocks / (win ** 2).sum()
T = 1024                 # noise tile with that spectrum (and its colour correlation), front-island texels
rs = np.stack([np.stack([cv2.resize(np.fft.fftshift(spec[..., a, b]).real.astype(np.float32), (T, T), interpolation=cv2.INTER_LINEAR) for b in range(3)], -1) for a in range(3)], -2)
wv, vecs = np.linalg.eigh(np.fft.ifftshift((rs + rs.transpose(0, 1, 3, 2)) / 2, (0, 1)))
z = np.fft.fft2(rng.normal(size=(T, T, 3)), axes=(0, 1))
tile = np.fft.ifft2(np.einsum("yxab,yxb->yxa", vecs * np.sqrt(np.maximum(wv, 0))[..., None, :], z), axes=(0, 1)).real.astype(np.float32)
front_mm = float(np.median(tdens[wd > 0.9]))
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
noise = np.zeros((N, N, 3), np.float32)
for i in range(1, ni + 1):
    m = isl == i
    r = imm[i] / front_mm
    t = cv2.GaussianBlur(np.tile(tile, (2, 2, 1)), (0, 0), 0.45 * r) if r > 1.3 else np.tile(tile, (2, 2, 1))
    noise[m] = lookup(t, (xx[m] * r + 97 * i) % T, (yy[m] * r + 61 * i) % T)


def energy(a):
    """Local RMS of lightness detail within ~4 mm, seam-free."""
    v = sample(np.repeat((lum(a) ** 2)[..., None], 3, 2).astype(np.float32), ok)[:, 0]
    return np.sqrt(np.maximum(diffuse(v, 4.0), 0))


conf = smooth01(texels(diffuse(wP, 1.5)), 0.2, 0.7)[..., None]
keep = np.maximum(conf, feat_t[..., None])
photo_d = Hp * keep
eP, eN = energy(photo_d), energy(noise)
clean = diffuse(wP, 3.0) > 0.9   # away from features and creases: what plain skin has
target = K["TOPUP"] * np.median(energy(Hp)[clean])
gain = np.sqrt(np.maximum(target ** 2 - eP ** 2, 0)) / np.maximum(eN, 1e-6)
gain = diffuse(np.clip(gain, 0, 3) * (1 - feat), 2.0)
detail = K["DETAIL"] * (photo_d + texels(gain)[..., None] * noise)
albedo = np.exp(tone_t + detail)

# colour level: one lightness and one chroma factor for the whole skin
L_ = (albedo @ LUM)[..., None]
albedo = np.clip(L_ + K["CHROMA"] * (albedo - L_), 0, 1) * np.exp(K["LIGHT"])

# ---------------------------------------------------------------- head_a3_skin's layers, the mouth interior
FBt, FSt = texels(fb), texels(fs)
shadow = np.array(K["BEARD_SHADOW"])
albedo = albedo * (1 - 0.3 * FSt[..., None])
hm = (K["SCALP_HAIR_MIX"] * np.clip(FSt, 0, 1) ** 0.6)[..., None]
albedo = albedo * (1 - hm) + np.array(K["SCALP_HAIR"]) * hm
grain = rng.random((N, N)).astype(np.float32)
grain = 0.8 + 0.2 * (grain + np.roll(grain, 1, 0) + np.roll(grain, 1, 1)) / 3
wb = (np.clip(FBt, 0, 1) * K["STUBBLE"] * grain * np.clip((albedo @ LUM - 0.08) / 0.2, 0, 1))[..., None]
albedo = albedo * (1 - wb) + shadow * wb
lip_z = LM[[0, 17], 2].mean()
deep = smooth01(lip_z - V[:, 2], 6, 10) * (np.abs(V[:, 0] - LM[[0, 17], 0].mean()) < 32) * (np.abs(V[:, 1] - LM[[13, 14], 1].mean()) < 18) * smooth01(-VN[:, 2], -0.4, 0.1)
mt = texels(diffuse(deep, 1.0))[..., None]
albedo = np.exp((1 - mt) * np.log(np.maximum(albedo, 1e-4)) + mt * logP)   # behind the lips: the photo skin's dark interior
bag = np.isin(tid, np.flatnonzero(uv_moved[tri].any(1))) & cov
albedo = np.where(cv2.dilate(bag.astype(np.uint8), np.ones((5, 5), np.uint8))[..., None] > 0, H["img"], albedo)
# bleed into the gutters so mip levels never reach the background
ix = distance_transform_edt(~(cov | bag), return_distances=False, return_indices=True)
out = np.where((cov | bag)[..., None], albedo, albedo[ix[0], ix[1]])
free = ~cov & (distance_transform_edt(~cov) > 24)
out = np.where(free[..., None], H["img"], out)   # b4's mouth-bag gradient sits in a free corner
os.makedirs(f"{SHARE}/source/{K['OUT']}", exist_ok=True)
Image.fromarray((to_srgb(np.clip(out, 0, 1)) * 255 + rng.random(out.shape) * 0.999).astype(np.uint8)).save(f"{SHARE}/source/{K['OUT']}/{K['FILE']}")
report = {"params": K, "vertices": int(nd), "photo_bare_frac": round(float((wP * mass).sum() / mass.sum()), 3), "baked_ratio_photo": round(baked, 3),
          "baked_ratio_after_mirror": round(left, 3), "detail_rms_target": round(float(target), 4), "noise_rms": round(float(np.median(eN)), 4), "spectrum_blocks": blocks, "front_mm_per_texel": round(front_mm, 4),
          "gain_p5_50_95": np.round(np.percentile(gain, [5, 50, 95]), 2).tolist(), "tone_mean_lin": np.round(np.exp(ref), 4).tolist(), "bag_texels": int(bag.sum())}
json.dump(report, open(f"{SHARE}/source/{K['OUT']}/texture.json", "w"), indent=1)
print(json.dumps(report))
