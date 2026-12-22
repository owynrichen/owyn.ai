"""head-owyn-a3 hair card atlas: procedural strand clumps (no photo), 1024x1024 RGBA, packed as head-owyn-a3-hair.

g = {"SHARE": ..., "ASSET": "head-owyn-a3"}; exec(open(f"{SHARE}/scripts/head_a3_hairtex.py").read(), g)
16 columns of 64 px, v = 0 at the root, 1 at the tip. Colour is near-white luminance (strand-to-strand and
root-to-tip variation); the hue comes from per-card vertex colours (brown, some grey), which glTF multiplies
with the texture (COLOR_0 x baseColorTexture), so one atlas serves scalp, beard, brows and lashes.
  cols 0-7   scalp clumps: 10-14 long, gently wavy strands, random root offsets and lengths (ragged ends)
  cols 8-11  beard clumps: 7-10 kinked strands, denser
  cols 12-13 brow clumps: 4-5 thick tapered strands
  cols 14-15 lash clumps: 3-4 thick strands, curved, strong taper
Strands are wide (6-12 px of a 64 px column): at the client's framing a beard card is ~15 px on screen, so the
texture is seen at mip 2-3; thinner strands average out below the alpha cutoff and the cards break into flakes
(and lashes vanish). Also writes review/<ASSET>/hair_atlas.png (procedural, safe to view).
"""
import os
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a3")
N, CW = 1024, 64
rng = np.random.default_rng(31)
v = (np.arange(N) + 0.5) / N
col_x = np.arange(CW) + 0.5
rgb = np.zeros((N, N), np.float32)
alpha = np.zeros((N, N), np.float32)


def strands(c, count, w0, w1, wave, kink, lmin, curve=0.0, margin=10):
    a = np.zeros((N, CW), np.float32)
    lum = np.zeros((N, CW), np.float32)
    for _ in range(count):
        x0 = rng.uniform(margin, CW - margin)
        ln = rng.uniform(lmin, 1.0)
        ph, fr = rng.uniform(0, 6.28), rng.uniform(1.0, 2.5)
        x = x0 + wave * np.sin(ph + fr * 6.28 * v) + kink * np.sin(ph * 3 + 40 * v * fr) + curve * (v ** 2) * CW
        x += rng.uniform(-1, 1) * 4 * v
        w = w0 + (w1 - w0) * np.clip(v / ln, 0, 1)
        d = np.abs(col_x[None, :] - x[:, None])
        s = np.clip(w[:, None] / 2 - d + 0.5, 0, 1)
        v0 = rng.uniform(0, 0.3) if lmin < 0.7 else 0.0     # ragged roots too, so cards don't read as rectangles
        tip = (np.clip((ln - v) / 0.08, 0, 1) * np.clip((v - v0) / 0.05, 0, 1))[:, None]
        s *= tip
        b = rng.uniform(0.72, 1.0) * (0.86 + 0.14 * v)[:, None]
        lum = np.where(s > a, b, lum)
        a = np.maximum(a, s)
    alpha[:, c * CW:(c + 1) * CW] = a
    rgb[:, c * CW:(c + 1) * CW] = lum


for c in range(8):
    strands(c, rng.integers(10, 15), 6.0, 3.0, 2.5, 0.4, 0.55)
for c in range(8, 12):
    strands(c, rng.integers(7, 11), 8.0, 4.0, 1.5, 1.6, 0.5)
for c in range(12, 14):
    strands(c, rng.integers(4, 6), 12.0, 5.0, 1.0, 0.3, 0.6, margin=12)
for c in range(14, 16):
    strands(c, rng.integers(3, 5), 12.0, 4.0, 0.5, 0.0, 0.75, curve=0.12, margin=12)

px = np.ones((N, N, 4), np.float32)
px[..., 0] = px[..., 1] = px[..., 2] = np.where(alpha > 0, rgb, 0.6)   # sRGB-encoded (byte image)
px[..., 3] = alpha
name = f"{ASSET}-hair"
old = bpy.data.images.get(name)
if old is not None:
    old.name = name + "-old"
img = bpy.data.images.new(name, N, N, alpha=True)
img.alpha_mode = "STRAIGHT"
img.pixels.foreach_set(px.ravel())
img.pack()
img.use_fake_user = True   # no user until head_a3_hair.py assigns it; keeps it alive in between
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
result = {"image": img.name, "coverage": round(float(alpha.mean()), 3),
          "per_group": [round(float(alpha[:, a * CW:b * CW].mean()), 3) for a, b in ((0, 8), (8, 12), (12, 14), (14, 16))]}
