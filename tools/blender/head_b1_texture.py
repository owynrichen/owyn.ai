"""head-owyn-b1 step 4: bake the scan's colour onto the template UVs, de-light it, merge with the photo skin.

g = {"SHARE": ..., "ASSET": "head-owyn-b1"}; exec(open(f"{SHARE}/scripts/head_b1_texture.py").read(), g)
Needs head_b1_wrap.py (collection <BASE>, `b1scan-aligned`). GPU job (Cycles): run `npm run art:check-pc` first.
Privacy: the scan texture, the bake and the merged skin are Owyn's face. Never view them; only numbers are returned.
1. Bake: Cycles selected-to-active, DIFFUSE colour only (the scan material's base colour = the scan texture), RES^2,
   cage extrusion CAGE, max ray distance MAXRAY, margin 0, into an image cleared to alpha 0 (hit texels get alpha 1).
2. Confidence per vertex (rasterised over the UVs, blurred): 0 in the eye sockets/lid margins (the scan's eyes are
   closed dents), the mouth interior and the neck under the jaw (a hoodie in the scan), 0.4 in the nostrils, 0.7 on
   the ears, fading to 0 where the wrapped surface is > 5 mm from the scan; 1 elsewhere (face, lips, scalp, beard).
3. De-lighting: the scan has the room's light baked in. Luminance Y of the bare-skin texels (no scalp or beard) is fit
   as Y = albedo * S(n) with S a 2nd-order spherical-harmonic function of the wrapped surface normal (9 coefficients,
   least squares in log space, 3 trimmed passes), i.e. a low-frequency shading estimate. Every texel is divided by
   S(n)/mean(S) (clamped 0.6..1.6). Colour (chroma) is untouched. Fine shadows (nostrils, lid creases) remain.
4. Merge: the a2 photo skin is colour-matched to the de-lit scan (per-channel median ratio over confident skin) and
   used where the confidence is low: final = c * scan + (1 - c) * photo. New image <BASE>-scanskin replaces the head's
   texture (a2's mouth/inner-lip colours survive where c = 0).
"""
import json
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-b1")
BASE = globals().get("BASE", ASSET + "-base")
RES = globals().get("RES", 2048)
CAGE = globals().get("CAGE", 0.012)
MAXRAY = globals().get("MAXRAY", 0.03)
SAMPLES = globals().get("SAMPLES", 4)
ROOTS = globals().get("ROOTS", "head-owyn-a9")
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)
sc = bpy.context.scene
col = bpy.data.collections[BASE]
head = g2["head_object"](col)
me = head.data
scan = bpy.data.objects["b1scan-aligned"]
for k in me.shape_keys.key_blocks:
    k.value = 0.0
nv = len(me.vertices)
co, tris = g2["tri_data"](me)
mat = head.active_material
nodes = mat.node_tree.nodes
tex = [n for n in nodes if n.type == "TEX_IMAGE" and n.image][0]
photo = bpy.data.images.get(mat.get("b1_photo", "")) or tex.image   # re-runs: keep using the a2 photo skin
mat["b1_photo"] = photo.name

# ---------------------------------------------------------------- 1. bake
for nm in (f"{BASE}-scanbake", f"{BASE}-scanskin"):
    old = bpy.data.images.get(nm)
    if old:
        bpy.data.images.remove(old)
bake = bpy.data.images.new(f"{BASE}-scanbake", RES, RES, alpha=True, float_buffer=True)
bake.pixels.foreach_set(np.zeros(RES * RES * 4, np.float32))
bn = nodes.new("ShaderNodeTexImage")
bn.image = bake
nodes.active = bn
prev = (sc.render.engine, sc.cycles.samples, sc.cycles.device)
sc.render.engine = "CYCLES"
sc.cycles.device = "GPU"
sc.cycles.samples = SAMPLES
vl = bpy.context.view_layer
scan.hide_set(False)
scan.hide_render = False
for o in vl.objects:
    o.select_set(False)
scan.select_set(True)
head.select_set(True)
vl.objects.active = head
try:
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=CAGE,
                        max_ray_distance=MAXRAY, margin=0, use_clear=False, target="IMAGE_TEXTURES")
finally:
    nodes.remove(bn)
    nodes.active = tex
    sc.render.engine, sc.cycles.samples, sc.cycles.device = prev
    scan.hide_render = True
    scan.select_set(False)
px = np.zeros(RES * RES * 4, np.float32)
bake.pixels.foreach_get(px)
px = px.reshape(RES, RES, 4)
hit = px[..., 3] > 0.5

# ---------------------------------------------------------------- 2. per-vertex fields -> texels
wrap = json.load(open(f"{SHARE}/source/{ASSET}/wrap.json"))
T = np.array(json.load(open(f"{SHARE}/source/{ASSET}/template_lm.json"))["lm"], dtype=float)
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sco, stris = g2["tri_data"](scan.data)
bvh = BVHTree.FromPolygons([Vector(c) for c in sco], stris.tolist())
dist = np.array([(bvh.find_nearest(Vector(c), 0.05)[3] or 0.05) for c in co])
vn = np.zeros(nv * 3)
me.vertices.foreach_get("normal", vn)
vn = vn.reshape(-1, 3)
eyes = [np.array([v.co[:] for v in col.objects[n].data.vertices]).mean(0) for n in ("eye-L", "eye-R")]
eye_d = np.minimum(*[np.linalg.norm(co - c, axis=1) for c in eyes])
gi = head.vertex_groups["ears"].index
ears = np.array([any(g.group == gi for g in v.groups) for v in me.vertices])
# regions from the wrap (template geometry): the mouth interior / nostrils / neck masks recomputed the same way
M = np.array(wrap["M_scan_to_template"])
chin_z = co[np.argmin(np.linalg.norm(co - T[152], axis=1)), 2]
mouth_c = np.nanmean(T[[13, 14, 61, 291]], 0)
rel = co - mouth_c
lip_y = float(np.nanmean(T[[0, 17], 1]))
mouth_in = (np.abs(rel[:, 0]) < 0.03) & (np.abs(rel[:, 2]) < 0.015) & (co[:, 1] > lip_y + 0.004) & (vn[:, 1] > -0.3)
nose_base = np.nanmean(T[[2, 98, 327]], 0)
nostril = (np.linalg.norm(co - nose_base, axis=1) < 0.014) & ((vn[:, 2] < -0.3) | (vn[:, 1] > 0.2))
jaw_y = float(np.nanmean(T[[172, 397], 1]))
neck = (co[:, 2] < chin_z - 0.004) & ~((co[:, 1] < jaw_y) & (co[:, 2] > chin_z - 0.012))
conf = np.ones(nv)
conf[eye_d < 0.0145] = 0
conf[mouth_in | neck] = 0
conf[nostril] = np.minimum(conf[nostril], 0.4)
conf[ears] = np.minimum(conf[ears], 0.7)
conf *= np.clip((0.005 - dist) / 0.002, 0, 1)
roots = json.load(open(f"{SHARE}/source/{ROOTS}/hair_roots.json"))
from mathutils.kdtree import KDTree


def near(pts, r):
    if not pts:
        return np.zeros(nv, bool)
    kd = KDTree(len(pts))
    for i, p in enumerate(pts):
        kd.insert(p, i)
    kd.balance()
    return np.array([kd.find(c)[2] < r for c in co])


hairy = near(roots.get("scalp", []) + roots.get("beard", []) + roots.get("moustache", []) + roots.get("brows", []), 0.008)

me.calc_loop_triangles()
nlt = len(me.loop_triangles)
lt_loops = np.zeros(nlt * 3, np.int64)
me.loop_triangles.foreach_get("loops", lt_loops)
lt_verts = np.zeros(nlt * 3, np.int64)
me.loop_triangles.foreach_get("vertices", lt_verts)
uv = np.zeros(len(me.loops) * 2)
me.uv_layers.active.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
T_uv = uv[lt_loops].reshape(-1, 3, 2) * RES - 0.5
T_v = lt_verts.reshape(-1, 3)
F = np.c_[conf, vn, hairy.astype(float)]        # fields to rasterise
NF = F.shape[1]
tex_f = np.zeros((RES, RES, NF), np.float32)
cov = np.zeros((RES, RES), bool)
for t in range(nlt):
    P = T_uv[t]
    x0, y0 = np.floor(P.min(0)).astype(int)
    x1, y1 = np.ceil(P.max(0)).astype(int)
    x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, RES - 1), min(y1, RES - 1)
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
    m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
    if not m.any():
        continue
    vals = l1[m, None] * F[T_v[t, 0]] + l2[m, None] * F[T_v[t, 1]] + l3[m, None] * F[T_v[t, 2]]
    tex_f[ys[m], xs[m]] = vals
    cov[ys[m], xs[m]] = True


def blur(a, r):
    out = a.astype(np.float32)
    for _ in range(3):
        for ax in (0, 1):
            c = np.cumsum(np.pad(out, [(r + 1, r) if i == ax else (0, 0) for i in range(out.ndim)], mode="edge"), axis=ax)
            hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + out.shape[ax]), axis=ax)
            lo = np.take(c, np.arange(0, out.shape[ax]), axis=ax)
            out = (hi - lo) / (2 * r + 1)
    return out


c_tex = blur(np.where(hit & cov, tex_f[..., 0], 0), max(2, RES // 256)) * (hit & cov)
n_tex = tex_f[..., 1:4]
n_tex /= np.linalg.norm(n_tex, axis=2, keepdims=True) + 1e-9
hairy_t = tex_f[..., 4] > 0.3

# ---------------------------------------------------------------- 3. de-light (SH2 shading from normals)
C = px[..., :3]
Y = C @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def sh(n):
    x, y, z = n[..., 0], n[..., 1], n[..., 2]
    return np.stack([np.ones_like(x), x, y, z, x * y, y * z, x * z, x * x - y * y, 3 * z * z - 1], -1)


fit = (c_tex > 0.95) & ~hairy_t & (Y > 1e-3)
Bm = sh(n_tex[fit])
logY = np.log(Y[fit])
keep = np.ones(len(logY), bool)
for _ in range(3):
    coef, *_ = np.linalg.lstsq(Bm[keep], logY[keep], rcond=None)
    r = logY - Bm @ coef
    keep = np.abs(r - np.median(r[keep])) < 2.5 * np.std(r[keep])
coef[0] = 0.0                                  # albedo level stays in the texture
S = np.exp(sh(n_tex) @ coef)
S /= np.exp(np.mean(Bm[keep] @ coef))
S = np.clip(S, 0.6, 1.6)
D = C / S[..., None]
Yd = D @ np.array([0.2126, 0.7152, 0.0722], np.float32)
spread_before = float(np.std(np.log(Y[fit][keep])))
spread_after = float(np.std(np.log(np.maximum(Yd[fit][keep], 1e-4))))

# ---------------------------------------------------------------- 4. merge with the photo skin
pw, ph = photo.size
pp = np.zeros(pw * ph * 4, np.float32)
photo.pixels.foreach_get(pp)
pp = pp.reshape(ph, pw, 4)
if not photo.is_float:   # byte images hold sRGB-encoded values; the bake (float) is linear
    pp[..., :3] = np.where(pp[..., :3] <= 0.04045, pp[..., :3] / 12.92, ((pp[..., :3] + 0.055) / 1.055) ** 2.4)
if (pw, ph) != (RES, RES):   # nearest resample
    yi = (np.arange(RES) * ph / RES).astype(int)
    xi = (np.arange(RES) * pw / RES).astype(int)
    pp = pp[yi][:, xi]
ref = (c_tex > 0.95) & ~hairy_t
ratio = np.median(D[ref], 0) / np.maximum(np.median(pp[..., :3][ref], 0), 1e-4)
P_adj = np.clip(pp[..., :3] * ratio, 0, 1)
w = c_tex[..., None]
out = np.clip(w * D + (1 - w) * P_adj, 0, 1)
img = bpy.data.images.new(f"{BASE}-scanskin", RES, RES, alpha=True)
enc = np.where(out <= 0.0031308, out * 12.92, 1.055 * np.power(out, 1 / 2.4) - 0.055).astype(np.float32)
img.pixels.foreach_set(np.concatenate([enc, np.ones((RES, RES, 1), np.float32)], 2).ravel())
img.pack()
tex.image = img
bpy.data.images.remove(bake)

result = {"bake_hit_frac_of_uv": round(float((hit & cov).sum() / max(cov.sum(), 1)), 3),
          "conf_mean_on_uv": round(float(c_tex[cov].mean()), 3), "conf_full_frac": round(float((c_tex[cov] > 0.95).mean()), 3),
          "sh_coef": np.round(coef, 3).tolist(), "shading_range": [round(float(np.percentile(S[ref], p)), 3) for p in (2, 50, 98)],
          "skin_logY_std_before_after": [round(spread_before, 3), round(spread_after, 3)],
          "photo_to_scan_ratio_rgb": np.round(ratio, 3).tolist(), "skin_lin_median_rgb": np.round(np.median(out[ref], 0), 3).tolist(),
          "photo": photo.name, "image": img.name}
json.dump(result, open(f"{SHARE}/source/{ASSET}/texture.json", "w"))
