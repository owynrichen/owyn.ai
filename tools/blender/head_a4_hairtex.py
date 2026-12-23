"""head-owyn-a4 hair strand atlas: 2048x2048 RGBA of procedural strands (no photo), packed as <ASSET>-hair.

g = {"SHARE": ..., "ASSET": "head-owyn-a4"}; exec(open(f"{SHARE}/scripts/head_a4_hairtex.py").read(), g)
Strands are polylines (root -> tip, x(v) with wave, kink, curve and drift) rasterised with analytic anti-aliased
coverage, i.e. the same result as rendering thin hair curves orthographically, without a GPU job on the shared
art PC. Tiles of 128 x 512 px (16 columns x 4 rows; close to a card's on-screen aspect, so the GPU doesn't drop to a
blurry mip along the card); v = 0 at a tile's root edge, 1 at its tip (glTF flips V: the client uses
1 - fract(4 uv.y)). The column (u) is the region the client (src/hair.ts) uses for motion and shading:
  col 0-4   scalp base: 34-44 fine strands across the full tile, gentle wave, ragged roots and ends     (sway 0.6)
  col 5-7   scalp mid layer: 18-24 longer, wavier strands                                  (sway 1.0)
  col 8-9   flyaways / baby hairs: 1-3 very fine curved strands                           (sway 1.4)
  col 10-12 beard: 30-40 short kinked strands                                             (nearly stiff)
  col 13    beard salt-and-pepper (colour in the texture: brown + light grey strands, vertex colour ~white)
  col 14    brows: 6-9 thick tapered strands                                              (fixed)
  col 15    rows 0-1 lashes (2-3 curved strands), rows 2-3 single light-grey beard strands (colour in the texture)
RGB: luminance per strand (0.7-1.0) x root-to-tip ramp (darker roots, slightly lighter tips) x per-strand hue jitter;
hue comes from per-card vertex colours (COLOR_0 x baseColorTexture) except the colour tiles. A: coverage.
Also writes review/<ASSET>/hair_atlas.png (procedural, safe to view).
"""
import os
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a4")
N, NC, NR = 2048, 16, 4
CW, RH = N // NC, N // NR
rng = np.random.default_rng(41)
v = (np.arange(RH) + 0.5) / RH
col_x = np.arange(CW) + 0.5
rgb = np.zeros((N, N, 3), np.float32)
alpha = np.zeros((N, N), np.float32)


def srgb(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


BEARD_T = srgb(np.array([0.50, 0.32, 0.18]) * 0.55 * globals().get("BEARD_T_SCALE", 1.0))    # brown strand colour in the colour columns
GREY_T = srgb(np.array([0.74, 0.68, 0.58]))             # light grey strands (Owyn: light grey patches at the chin)


def strands(c, r, count, w0, w1, wave, kink, lmin, curve=0.0, margin=8, rag=0.25, drift=4.0, colours=None, lum=(0.72, 1.0)):
    a = np.zeros((RH, CW), np.float32)
    out = np.zeros((RH, CW, 3), np.float32)
    for k in range(count):
        x0 = rng.uniform(margin, CW - margin)
        ln = rng.uniform(lmin, 1.0)
        ph, fr = rng.uniform(0, 6.28), rng.uniform(0.8, 2.2)
        cv = curve * rng.uniform(0.5, 1.2) * rng.choice([-1, 1])
        x = (x0 + wave * np.sin(ph + fr * 6.28 * v) + kink * np.sin(ph * 3 + 38 * v * fr)
             + cv * (v ** 2) * CW + rng.uniform(-1, 1) * drift * v)
        w = w0 + (w1 - w0) * np.clip(v / ln, 0, 1)
        w = w * rng.uniform(0.8, 1.2)
        d = np.abs(col_x[None, :] - x[:, None])
        s = np.clip(w[:, None] / 2 - d + 0.5, 0, 1)
        v0 = rng.uniform(0, rag)
        tip = np.clip((ln - v) / 0.1, 0, 1) * np.clip((v - v0) / 0.06, 0, 1)
        s *= tip[:, None]
        b = rng.uniform(*lum)
        ramp = (0.78 + 0.22 * np.clip(v * 1.6, 0, 1)) * (1 + 0.06 * np.clip((v - 0.6) / 0.4, 0, 1))
        hue = 1 + rng.normal(0, 0.035) * np.array([1.0, 0.1, -1.0])    # warm/cool jitter, neutral on average
        col = (colours[k % len(colours)] if colours is not None else np.ones(3)) * b * hue
        cs = np.clip(col[None, :] * ramp[:, None], 0, 1)
        top = s > a
        out = np.where(top[..., None], cs[:, None, :], out)
        a = np.maximum(a, s)
    alpha[r * RH:(r + 1) * RH, c * CW:(c + 1) * CW] = a
    rgb[r * RH:(r + 1) * RH, c * CW:(c + 1) * CW] = out


tiles = lambda c0, c1: [(c, r) for c in range(c0, c1) for r in range(NR)]
for c, r in tiles(0, 5):
    strands(c, r, rng.integers(34, 44), 6.4, 2.6, 4.0, 0.8, 0.45, margin=4, rag=0.15)
for c, r in tiles(5, 8):
    strands(c, r, rng.integers(18, 25), 6.0, 2.2, 7.0, 1.6, 0.6, curve=0.08, margin=8)
for c, r in tiles(8, 10):
    strands(c, r, rng.integers(1, 4), 5.0, 2.0, 6.0, 1.2, 0.7, curve=0.18, margin=28, rag=0.1, drift=16)
for c, r in tiles(10, 13):
    strands(c, r, rng.integers(30, 40), 7.0, 2.8, 2.4, 3.2, 0.55, rag=0.15, margin=4)
for c, r in tiles(13, 14):
    cl = [np.array(GREY_T) if rng.random() < 0.55 else np.array(BEARD_T) for _ in range(24)]
    strands(c, r, rng.integers(30, 40), 7.0, 2.8, 2.4, 3.2, 0.55, rag=0.15, colours=cl, lum=(0.85, 1.0), margin=4)
for c, r in tiles(14, 15):
    strands(c, r, rng.integers(6, 10), 11.0, 3.5, 1.6, 0.6, 0.65, margin=18, rag=0.05)
LASH_TEX = globals().get("LASH_TEX", None)   # a7: (count, root px, tip px): fine separate lashes, not a3's thick comb
for r in (0, 1):
    if LASH_TEX:
        strands(15, r, LASH_TEX[0], LASH_TEX[1], LASH_TEX[2], 0.6, 0.0, 0.8, curve=0.1, margin=26, rag=0.02, drift=6.0)
    else:
        strands(15, r, 3, 24.0, 7.0, 0.8, 0.0, 0.75, curve=0.12, margin=30, rag=0.02)   # as thick as a3's lashes
for r in (2, 3):
    strands(15, r, 3, 7.2, 2.8, 2.4, 2.8, 0.6, margin=24, colours=[np.array(GREY_T)], lum=(0.9, 1.0))

px = np.ones((N, N, 4), np.float32)
px[..., :3] = np.where(alpha[..., None] > 0, rgb, 0.55)      # sRGB-encoded (byte image); bleed colour under alpha 0
px[..., 3] = alpha
name = f"{ASSET}-hair"
old = bpy.data.images.get(name)
if old is not None:
    old.name = name + "-old"
img = bpy.data.images.new(name, N, N, alpha=True)
img.alpha_mode = "STRAIGHT"
img.pixels.foreach_set(px.ravel())
img.pack()
img.use_fake_user = True
if old is not None:
    for m in bpy.data.materials:
        if m.name.startswith(ASSET) and m.use_nodes:
            for nd in m.node_tree.nodes:
                if nd.type == "TEX_IMAGE" and nd.image == old:
                    nd.image = img
    bpy.data.images.remove(old)
os.makedirs(f"{SHARE}/review/{ASSET}", exist_ok=True)
prev = img.copy()
prev.filepath_raw = f"{SHARE}/review/{ASSET}/hair_atlas.png"
prev.file_format = "PNG"
prev.save()
bpy.data.images.remove(prev)
groups = ((0, 5), (5, 8), (8, 10), (10, 13), (13, 14), (14, 15), (15, 16))
result = {"image": img.name, "size": N, "coverage": round(float(alpha.mean()), 3),
          "per_group": [round(float(alpha[:, a * CW:b * CW].mean()), 3) for a, b in groups]}
