"""head-owyn-a3 skin: beard shadow/stubble under the beard cards and a softened scalp under the thinning hair.

g = {"SHARE": ..., "ASSET": "head-owyn-a3"}; exec(open(f"{SHARE}/scripts/head_a3_skin.py").read(), g)
Run after head_a3_hair.py (reads source/<ASSET>/hair_roots.json). Works on the a2 skin texture (photo-derived:
never view it; only numbers are returned):
- fields per head vertex from the card roots (Gaussian-weighted root density within ~6 mm): beard (beard +
  moustache + sideburn roots) and scalp; interpolated per texel by rasterising the head's UV triangles.
- stubble: texels under the beard move toward a dark stubble colour (BEARD_SHADOW), with per-texel grain; gated by
  the texel's own lightness so beard already in the photo isn't darkened twice.
- scalp: above the forehead (from brow + SCALP_FROM), the painted hair fill / photo hair is replaced by skin
  (colors.json forehead) shaded by the local hair density (darker where the hair is dense), so the receding
  hairline and thin crown show skin, not a painted helmet; the photo forehead below is kept, blended over 15 mm.
Always writes a new image (see head_a2_texture.py: re-baking an appended image kept its old pixels). Not
idempotent (it edits the current skin): rebuild from head_a3_init.py.
"""
import json
import bpy
import numpy as np
from mathutils.kdtree import KDTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a3")
BEARD_SHADOW = np.array(globals().get("BEARD_SHADOW", (0.16, 0.10, 0.065)))
STUBBLE = globals().get("STUBBLE", 0.3)
SCALP_FROM = globals().get("SCALP_FROM", 0.035)   # m above the brow line where the scalp repaint starts
# a4+: under dense hair the scalp reads as hair (root colour), not skin; 0 keeps a3's skin-only scalp
SCALP_HAIR = np.array(globals().get("SCALP_HAIR", (0.10, 0.06, 0.035)))
SCALP_HAIR_MIX = globals().get("SCALP_HAIR_MIX", 0.0)
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)
col = bpy.data.collections[ASSET]
head = g2["head_object"](col)
me = head.data
co, _ = g2["tri_data"](me)
L = g2["landmarks3d"](head, f"{SHARE}/{globals().get('FIT', 'source/head-owyn-a2/fit2.json')}")   # b1: own fit2
brow_z = float(np.mean(L[[70, 63, 105, 66, 107, 300, 293, 334, 296, 336], 2]))
roots = json.load(open(f"{SHARE}/source/{ASSET}/hair_roots.json"))
cols = json.load(open(f"{SHARE}/source/head-owyn-a/colors.json"))
lin = lambda c: np.array([((x / 255) / 12.92 if x / 255 <= 0.04045 else (((x / 255) + 0.055) / 1.055) ** 2.4) for x in c])
skin = lin(cols["forehead"])


def field(pts, sigma=0.004, radius=0.009):
    if not pts:
        return np.zeros(len(co))
    kd = KDTree(len(pts))
    for i, p in enumerate(pts):
        kd.insert(p, i)
    kd.balance()
    f = np.zeros(len(co))
    for i, c in enumerate(co):
        for _, _, d in kd.find_range(c, radius):
            f[i] += np.exp(-(d * d) / (2 * sigma * sigma))
    return f


beard_pts = roots.get("beard", []) + roots.get("moustache", [])
fb = field(beard_pts)
fs = field(roots.get("scalp", []), sigma=0.006, radius=0.014)
fb = np.clip(fb / max(np.percentile(fb[fb > 0], 60), 1e-6), 0, 1) if (fb > 0).any() else fb
fs_n = np.clip(fs / max(np.percentile(fs[fs > 0], 80), 1e-6), 0, 1) if (fs > 0).any() else fs

# ---------------------------------------------------------------- rasterise UV triangles -> per-texel fields
img_old = [n.image for n in head.active_material.node_tree.nodes if n.type == "TEX_IMAGE" and n.image][0]
Wd, Ht = img_old.size
px = np.zeros(Wd * Ht * 4, np.float32)
img_old.pixels.foreach_get(px)
px = px.reshape(Ht, Wd, 4)
me.calc_loop_triangles()
uvl = me.uv_layers.active.data
nlt = len(me.loop_triangles)
lt_loops = np.zeros(nlt * 3, dtype=np.int64)
me.loop_triangles.foreach_get("loops", lt_loops)
lt_verts = np.zeros(nlt * 3, dtype=np.int64)
me.loop_triangles.foreach_get("vertices", lt_verts)
uv = np.zeros(len(me.loops) * 2)
uvl.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
T_uv = uv[lt_loops].reshape(-1, 3, 2) * [Wd, Ht]
T_v = lt_verts.reshape(-1, 3)
FB = np.full((Ht, Wd), np.nan, np.float32)
FS = np.zeros((Ht, Wd), np.float32)
FZ = np.zeros((Ht, Wd), np.float32)
for t in range(nlt):
    a, b, c = T_uv[t]
    x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int)
    x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int)
    x0, y0, x1, y1 = max(x0 - 1, 0), max(y0 - 1, 0), min(x1 + 1, Wd), min(y1 + 1, Ht)
    if x1 <= x0 or y1 <= y0:
        continue
    gy, gx = np.mgrid[y0:y1, x0:x1] + 0.5
    v0, v1 = b - a, c - a
    den = v0[0] * v1[1] - v1[0] * v0[1]
    if abs(den) < 1e-12:
        continue
    px_, py_ = gx - a[0], gy - a[1]
    w1 = (px_ * v1[1] - v1[0] * py_) / den
    w2 = (v0[0] * py_ - px_ * v0[1]) / den
    w0 = 1 - w1 - w2
    m = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)   # slight overdraw covers the bake margin edge
    if not m.any():
        continue
    vi = T_v[t]
    sl = (slice(y0, y1), slice(x0, x1))
    FB[sl][m] = (w0 * fb[vi[0]] + w1 * fb[vi[1]] + w2 * fb[vi[2]])[m]
    FS[sl][m] = (w0 * fs_n[vi[0]] + w1 * fs_n[vi[1]] + w2 * fs_n[vi[2]])[m]
    FZ[sl][m] = (w0 * co[vi[0], 2] + w1 * co[vi[1], 2] + w2 * co[vi[2], 2])[m]
covered = ~np.isnan(FB)
FB = np.nan_to_num(FB)

srgb = px[..., :3]
rgb = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)   # byte image: sRGB-encoded
lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
rng = np.random.default_rng(5)
grain = rng.random((Ht, Wd)).astype(np.float32)
grain = 0.8 + 0.2 * (grain + np.roll(grain, 1, 0) + np.roll(grain, 1, 1)) / 3

# scalp: skin shaded by hair density, from SCALP_FROM above the brows (15 mm blend)
zrel = FZ - brow_z
ws = np.clip((zrel - SCALP_FROM) / 0.015, 0, 1) * covered * (FB < 0.2)
scalp_col = skin[None, None] * (0.93 - 0.3 * FS[..., None]) + BEARD_SHADOW * 0.25 * FS[..., None]
hm = (SCALP_HAIR_MIX * np.clip(FS, 0, 1) ** 0.6 * covered)[..., None]   # hair underpaint, any height (sides too)
before_scalp_L = float(lum[ws > 0.5].mean()) if (ws > 0.5).any() else None
rgb = rgb * (1 - ws[..., None]) + scalp_col * ws[..., None]
rgb = rgb * (1 - hm) + SCALP_HAIR * hm

# stubble under the beard
lum2 = rgb @ np.array([0.2126, 0.7152, 0.0722])
gate = np.clip((lum2 - 0.08) / 0.2, 0, 1)
wb = np.clip(FB, 0, 1) * STUBBLE * grain * gate
before_beard_L = float(lum2[FB > 0.5].mean()) if (FB > 0.5).any() else None
rgb = rgb * (1 - wb[..., None]) + BEARD_SHADOW * wb[..., None]
lum3 = rgb @ np.array([0.2126, 0.7152, 0.0722])

# no-photo preview (flat skin + the same scalp/stubble layers) for agents/reviews that must not see the photo
if globals().get("PREVIEW", True):
    pv = np.broadcast_to(skin, rgb.shape).copy()
    pv = pv * (1 - ws[..., None]) + scalp_col * ws[..., None]
    pv = pv * (1 - hm) + SCALP_HAIR * hm
    pl = pv @ np.array([0.2126, 0.7152, 0.0722])
    wpv = np.clip(FB, 0, 1) * STUBBLE * grain * np.clip((pl - 0.08) / 0.2, 0, 1)
    pv = pv * (1 - wpv[..., None]) + BEARD_SHADOW * wpv[..., None]
    pv = np.where(pv <= 0.0031308, pv * 12.92, 1.055 * np.power(np.clip(pv, 0, 1), 1 / 2.4) - 0.055)
    old_pv = bpy.data.images.get(f"{ASSET}-skin-preview")
    if old_pv is not None:
        bpy.data.images.remove(old_pv)
    pimg = bpy.data.images.new(f"{ASSET}-skin-preview", Wd, Ht)
    pimg.pixels.foreach_set(np.concatenate([pv, np.ones_like(pv[..., :1])], -1).astype(np.float32).ravel())
    pimg.pack()
    pimg.use_fake_user = False

new = bpy.data.images.new(f"{ASSET}-skin-new", Wd, Ht)
enc = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * np.power(np.clip(rgb, 0, 1), 1 / 2.4) - 0.055)
out = np.concatenate([enc, px[..., 3:]], -1).astype(np.float32)
new.pixels.foreach_set(out.ravel())
new.pack()
for n in head.active_material.node_tree.nodes:
    if n.type == "TEX_IMAGE" and n.image == img_old:
        n.image = new
old_name = img_old.name
bpy.data.images.remove(img_old)
new.name = old_name
result = {
    "texels_beard": int((FB > 0.5).sum()), "texels_scalp": int((ws > 0.5).sum()),
    "beard_lum_before_after": [before_beard_L, float(lum3[FB > 0.5].mean()) if (FB > 0.5).any() else None],
    "scalp_lum_before_after": [before_scalp_L, float(lum3[ws > 0.5].mean()) if (ws > 0.5).any() else None],
    "skin_lum": float(skin @ np.array([0.2126, 0.7152, 0.0722])), "image": new.name, "size": [Wd, Ht],
}
