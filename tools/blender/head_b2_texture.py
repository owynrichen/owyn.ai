"""head-owyn-b2 texture (owyn-9ah.56): head_b1_texture with a fixed eye-socket fill, an occlusion-aware de-light and
the beard taken out of the skin.

g = {"SHARE": ..., "BASE": "head-owyn-b1-base", "DATA": "head-owyn-b1"}; exec(open(f"{SHARE}/scripts/head_b2_texture.py").read(), g)
Run in source/head-owyn-b1-base.blend (collection <BASE>, `b1scan-aligned`). GPU job (Cycles bake): run
`npm run art:check-pc` first. Privacy: the scan texture, the bake and the merged skin are Owyn's face. Never view
them; only numbers are returned. b1's diagnosis (docs/art/pipeline.md § head-owyn-b2):
- under the eyes b1 showed the a2 photo fill, matched to the scan by one global per-channel ratio: against the scan's
  much redder cheeks it read as a greyish-olive band (under-eye vs cheek dE 10.5, a* -8.1; photos dE ~3.9, a* -1.0);
- the de-light shading S(n) (SH of the normal alone) is 2.3x the cheek's under the eyes and clamped at 0.6 on 36-39 %
  of the beard/under-jaw texels: concave, occluded areas were corrected as if fully lit;
- the beard was baked into the skin: beard zone L* 21.6 below the cheek, with a 7 L* darker halo 2-10 mm outside it,
  under 3.4 mm shells.
Steps (1 as b1):
1. Bake: Cycles selected-to-active, DIFFUSE colour only, RES^2, cage CAGE, max ray MAXRAY, margin 0.
2. Confidence as b1 (eye sockets, mouth interior, neck 0; nostrils 0.4; ears 0.7; wrap > 5 mm off the scan 0), then
   pulled inward and feathered over FEATHER texels (the scan's dented eyes no longer leak into the blend).
3. De-light with occlusion: log Y = SH(n) + k log(AO) (AO: hemisphere visibility of the head + eyes, AO_RAYS rays
   within AO_DIST), so concave areas are not over-corrected; the correction is clamped to CLAMP and chroma untouched.
4. Merge, two bands: the photo fill keeps its own detail (high band) but takes the de-lit scan's local colour (low
   band, log RGB, normalised convolution over confident skin, radius BAND texels, pull-push for the holes).
5. De-beard: under the beard/moustache roots (hair_roots.json), the low band is replaced by the surrounding bare skin
   (pull-push inpaint from skin outside the beard) and the high band kept at HF_KEEP; the stubble shadow comes later
   from head_a3_skin (STUBBLE) and the volume from the shells and cards.
"""
import json
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
BASE = globals().get("BASE", "head-owyn-b1-base")
DATA = globals().get("DATA", "head-owyn-b1")             # source/<DATA>/: wrap.json, template_lm.json, hair_roots.json
OUT = globals().get("OUT", "head-owyn-b2")               # source/<OUT>/texture.json; image <BASE>-scanskin
RES = globals().get("RES", 2048)
CAGE = globals().get("CAGE", 0.012)
MAXRAY = globals().get("MAXRAY", 0.03)
SAMPLES = globals().get("SAMPLES", 4)
ROOTS = globals().get("ROOTS", "head-owyn-a9")           # hairy mask for the de-light fit (as b1)
BEARD_ROOTS = globals().get("BEARD_ROOTS", DATA)         # the built head's beard/sideburn/moustache roots
PHOTO = globals().get("PHOTO", "head-owyn-a2-skin")
FEATHER = globals().get("FEATHER", RES // 128)           # texels (~16 at 2048: ~3 mm on the face)
AO_RAYS = globals().get("AO_RAYS", 48)
AO_DIST = globals().get("AO_DIST", 0.03)
AO_MAX = globals().get("AO_MAX", 1.5)
CLAMP = globals().get("CLAMP", (0.6, 1.6))
BAND = globals().get("BAND", RES // 64)                  # low-band radius, texels (~32: ~6 mm)
HF_KEEP = globals().get("HF_KEEP", 0.35)
DEBEARD = globals().get("DEBEARD", 1.0)
PERI = globals().get("PERI", (0.021, 0.030))             # photo fallback: full inside 21 mm of the eye, none past 30 mm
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
photo = bpy.data.images[PHOTO]   # b1's mat["b1_photo"] name no longer exists in the base file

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
wrap = json.load(open(f"{SHARE}/source/{DATA}/wrap.json"))
T = np.array(json.load(open(f"{SHARE}/source/{DATA}/template_lm.json"))["lm"], dtype=float)
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
sco, stris = g2["tri_data"](scan.data)
bvh = BVHTree.FromPolygons([Vector(c) for c in sco], stris.tolist())
dist = np.array([(bvh.find_nearest(Vector(c), 0.05)[3] or 0.05) for c in co])
vn = np.zeros(nv * 3)
me.vertices.foreach_get("normal", vn)
vn = vn.reshape(-1, 3)
eye_objs = [col.objects[n] for n in ("eye-L", "eye-R")]
eyes = [np.array(o.matrix_world @ Vector(np.array([v.co[:] for v in o.data.vertices]).mean(0))) for o in eye_objs]
eye_d = np.minimum(*[np.linalg.norm(co - c, axis=1) for c in eyes])
gi = head.vertex_groups["ears"].index
ears = np.array([any(g.group == gi for g in v.groups) for v in me.vertices])
chin_z = co[np.argmin(np.linalg.norm(co - T[152], axis=1)), 2]
mouth_c = np.nanmean(T[[13, 14, 61, 291]], 0)
rel = co - mouth_c
lip_y = float(np.nanmean(T[[0, 17], 1]))
mouth_in = (np.abs(rel[:, 0]) < 0.03) & (np.abs(rel[:, 2]) < 0.015) & (co[:, 1] > lip_y + 0.004) & (vn[:, 1] > -0.3)
nose_base = np.nanmean(T[[2, 98, 327]], 0)
nostril = (np.linalg.norm(co - nose_base, axis=1) < 0.014) & ((vn[:, 2] < -0.3) | (vn[:, 1] > 0.2))
jaw_y = float(np.nanmean(T[[172, 397], 1]))
neck = (co[:, 2] < chin_z - 0.004) & ~((co[:, 1] < jaw_y) & (co[:, 2] > chin_z - 0.012))
LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 185, 40, 39, 37, 0, 267, 269, 270, 409]
lips = np.min([np.linalg.norm(co - T[i], axis=1) for i in LIPS], 0) < 0.004
conf = np.ones(nv)
conf[eye_d < 0.0145] = 0
conf[mouth_in | neck] = 0
conf[nostril] = np.minimum(conf[nostril], 0.4)
conf[ears] = np.minimum(conf[ears], 0.7)
far = np.clip((0.005 - dist) / 0.002, 0, 1)
conf *= far


def near(pts, r):
    if not pts:
        return np.zeros(nv, bool)
    kd = KDTree(len(pts))
    for i, p in enumerate(pts):
        kd.insert(p, i)
    kd.balance()
    return np.array([kd.find(c)[2] < r for c in co])


roots = json.load(open(f"{SHARE}/source/{ROOTS}/hair_roots.json"))
hairy = near(roots.get("scalp", []) + roots.get("beard", []) + roots.get("moustache", []) + roots.get("brows", []), 0.008)
broots = json.load(open(f"{SHARE}/source/{BEARD_ROOTS}/hair_roots.json"))
bpts = broots.get("beard", []) + broots.get("moustache", [])
hairy_all = hairy | near(bpts + broots.get("scalp", []) + broots.get("brows", []), 0.006)
# beard field: Gaussian root density (as head_a3_skin), normalised at its 60th percentile
kd = KDTree(len(bpts))
for i, p in enumerate(bpts):
    kd.insert(p, i)
kd.balance()
fb = np.array([sum(np.exp(-(d * d) / (2 * 0.004 ** 2)) for _, _, d in kd.find_range(Vector(c), 0.009)) for c in co])
fb = np.clip(fb / max(np.percentile(fb[fb > 0], 60), 1e-6), 0, 1)
BEARD_ATTR = globals().get("BEARD_ATTR", f"source/{DATA}/beard_attr.json")   # the built head's shell density
if BEARD_ATTR:   # also covers the chin fill under the jaw (shells without card roots)
    ba = np.array(json.load(open(f"{SHARE}/{BEARD_ATTR}"))["beard"][:nv])
    fb[:len(ba)] = np.maximum(fb[:len(ba)], ba)

# ambient occlusion of the head (+ eyes): fraction of the normal hemisphere open within AO_DIST
hco = [Vector(c) for c in co]
htri = tris.tolist()
for o in eye_objs:
    off = len(hco)
    eco, etri = g2["tri_data"](o.data)
    hco += [o.matrix_world @ Vector(c) for c in eco]
    htri += (etri + off).tolist()
hbvh = BVHTree.FromPolygons(hco, htri)
rng = np.random.default_rng(7)
dirs = rng.normal(size=(AO_RAYS, 3))
dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
ao = np.ones(nv)
for i in range(nv):
    n = vn[i]
    o = Vector(co[i] + n * 0.0004)
    open_, tot = 0.0, 0.0
    for d in dirs:
        c_ = float(d @ n)
        if c_ <= 0.05:
            d = d - 2 * c_ * n
            c_ = -c_
        if c_ <= 0.05:
            continue
        tot += c_
        if hbvh.ray_cast(o, Vector(d), AO_DIST)[0] is None:
            open_ += c_
    ao[i] = open_ / max(tot, 1e-6)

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
# periocular fallback weight: the scan's under-eye crescent (overhead light shadowed by the brow and nose, plus the
# dented closed eyes) is not removable by a normal/occlusion shading model; there the photo skin's own structure is
# used, colour-shifted to the scan's surrounding skin. Polar radius from the nearest eye in the front (x-z) plane.
E = np.array(eyes)
ej = np.argmin([np.linalg.norm(co - e, axis=1) for e in E], 0)
er = np.hypot(co[:, 0] - E[ej][:, 0], co[:, 2] - E[ej][:, 2])
pr = np.clip((PERI[1] - er) / (PERI[1] - PERI[0]), 0, 1)
pz = np.clip((E[ej][:, 2] + 0.008 - co[:, 2]) / 0.008, 0, 1)   # below the eye line (+8 mm ramp)
peri = pr * pr * (3 - 2 * pr) * pz * (vn[:, 1] < 0.3)
F = np.c_[conf, vn, hairy.astype(float), ao, fb, hairy_all.astype(float), lips.astype(float), eye_d, far, peri, (co[:, 2] < E[ej][:, 2] - 0.012).astype(float)]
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


def pull_push(v, w):
    """Fill v (H, W, C) where the weight w (H, W) is low from coarser weighted averages (power-of-two sizes)."""
    h, wd = w.shape
    if h <= 2 or wd <= 2:
        s = w.sum()
        return np.broadcast_to((v * w[..., None]).sum((0, 1)) / max(s, 1e-9), v.shape).copy()
    vw = (v * w[..., None]).reshape(h // 2, 2, wd // 2, 2, -1).sum((1, 3))
    ws = w.reshape(h // 2, 2, wd // 2, 2).sum((1, 3))
    coarse = pull_push(vw / np.maximum(ws, 1e-9)[..., None], np.minimum(ws, 1.0))
    up = np.repeat(np.repeat(coarse, 2, 0), 2, 1)
    a = np.clip(w, 0, 1)[..., None]
    return a * v + (1 - a) * up


def low_band(x, w, r):
    """Weighted low-pass of x (H, W, C) over the texels with weight w, extrapolated (pull-push) where w is absent."""
    num = blur(x * w[..., None], r)
    den = blur(w, r)
    est = num / np.maximum(den, 1e-6)[..., None]
    filled = pull_push(est, np.clip(den / 0.2, 0, 1))
    return blur(filled, max(2, r // 4))


hc = hit & cov
c_raw = np.where(hc, tex_f[..., 0], 0)
# b1: blur(c_raw, RES//256) * hit -> the step sat on the c_raw edge (socket seam). b2: pull the edge FEATHER texels
# inside the confident zone, then a wide smooth ramp, so the scan's dented eyes don't leak into the blend
c_soft = blur(c_raw, FEATHER)
c_tex = np.clip((c_soft - 0.5) * 2.0, 0, 1) ** 1.5 * hc
c_tex = c_tex * c_tex * (3 - 2 * c_tex)
n_tex = tex_f[..., 1:4]
n_tex /= np.linalg.norm(n_tex, axis=2, keepdims=True) + 1e-9
hairy_t = tex_f[..., 4] > 0.3
ao_t = np.clip(tex_f[..., 5], 0.05, 1)
fb_t = np.clip(tex_f[..., 6], 0, 1)
hairy_all_t = tex_f[..., 7] > 0.3
lips_t = tex_f[..., 8] > 0.3
peri_t = np.clip(tex_f[..., 11], 0, 1)
below_t = tex_f[..., 12] > 0.5

# ---------------------------------------------------------------- 3. de-light: SH2(n) + occlusion
C = px[..., :3]
Y = C @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def sh(n):
    x, y, z = n[..., 0], n[..., 1], n[..., 2]
    return np.stack([np.ones_like(x), x, y, z, x * y, y * z, x * z, x * x - y * y, 3 * z * z - 1], -1)


fit = (c_tex > 0.95) & ~hairy_t & (Y > 1e-3)
B_all = np.concatenate([sh(n_tex), np.log(ao_t)[..., None]], -1)
Bm = B_all[fit]
logY = np.log(Y[fit])
keep = np.ones(len(logY), bool)
for _ in range(3):
    coef, *_ = np.linalg.lstsq(Bm[keep], logY[keep], rcond=None)
    r = logY - Bm @ coef
    keep = np.abs(r - np.median(r[keep])) < 2.5 * np.std(r[keep])
coef[0] = 0.0                                  # albedo level stays in the texture
coef[9] = float(np.clip(coef[9], 0.0, AO_MAX))    # occlusion only darkens
S = np.exp(B_all @ coef - np.mean(Bm[keep] @ coef))
clamp_frac = float(((S[fit] < CLAMP[0]) | (S[fit] > CLAMP[1])).mean())
S = np.clip(S, *CLAMP)
D = C / S[..., None]
Yd = D @ np.array([0.2126, 0.7152, 0.0722], np.float32)
spread_before = float(np.std(np.log(Y[fit][keep])))
spread_after = float(np.std(np.log(np.maximum(Yd[fit][keep], 1e-4))))

# ---------------------------------------------------------------- 4. merge: photo fill matched per band
pw, ph = photo.size
pp = np.zeros(pw * ph * 4, np.float32)
photo.pixels.foreach_get(pp)
pp = pp.reshape(ph, pw, 4)
if not photo.is_float:
    pp[..., :3] = np.where(pp[..., :3] <= 0.04045, pp[..., :3] / 12.92, ((pp[..., :3] + 0.055) / 1.055) ** 2.4)
if (pw, ph) != (RES, RES):
    yi = (np.arange(RES) * ph / RES).astype(int)
    xi = (np.arange(RES) * pw / RES).astype(int)
    pp = pp[yi][:, xi]
pp = pp[..., :3]
ref = (c_tex > 0.95) & ~hairy_t & ~lips_t
wref = ref.astype(np.float32)
logD = np.log(np.maximum(D, 1e-4))
logP = np.log(np.maximum(pp, 1e-4))
offset = low_band(logD - logP, wref, BAND)    # local photo -> scan colour transfer, extrapolated into the sockets
P_adj = np.clip(np.exp(logP + offset), 0, 1)
w = c_tex[..., None]
out = np.clip(w * D + (1 - w) * P_adj, 0, 1)
# transfer from the cheek-level skin below the zone only (the scan's forehead/temples are far less red than its cheeks;
# including them left a grey-green crescent, a* -5..-8 vs the cheek where the photos have -1..-3)
off_peri = low_band(logD - logP, wref * (peri_t < 0.05) * below_t, 2 * BAND)
P_peri = np.clip(np.exp(logP + off_peri), 0, 1)
wp = (peri_t * cov)[..., None]
out = (1 - wp) * out + wp * P_peri

# ---------------------------------------------------------------- 5. de-beard: bare skin + attenuated detail
logO = np.log(np.maximum(out, 1e-4))
# the beard sits on the jaw underside and chin, where the scan's shading is strongest (the clamp leaves it dark): the
# bare-skin target comes from well-lit, open, front-facing skin only (cheeks, upper lip sides), extrapolated inward
wskin = (cov & (c_tex > 0.9) & ~hairy_all_t & ~lips_t & (n_tex[..., 1] < -0.3) & (ao_t > 0.8)).astype(np.float32)
skin_low = low_band(logO, wskin, 2 * BAND)
own_low = low_band(logO, cov.astype(np.float32), BAND)
bm = np.clip((fb_t - 0.1) / 0.5, 0, 1)
bm = (bm * bm * (3 - 2 * bm) * DEBEARD * cov)[..., None]
logB = skin_low + HF_KEEP * (logO - own_low)
out = np.clip(np.exp((1 - bm) * logO + bm * logB), 0, 1)

img = bpy.data.images.new(f"{BASE}-scanskin", RES, RES, alpha=True)
enc = np.where(out <= 0.0031308, out * 12.92, 1.055 * np.power(out, 1 / 2.4) - 0.055).astype(np.float32)
img.pixels.foreach_set(np.concatenate([enc, np.ones((RES, RES, 1), np.float32)], 2).ravel())
img.pack()
tex.image = img
bpy.data.images.remove(bake)
ue = cov & (tex_f[..., 9] > 0.0125) & (tex_f[..., 9] < 0.022) & (n_tex[..., 1] < -0.2) & (n_tex[..., 2] > -0.2)
result = {"bake_hit_frac_of_uv": round(float(hc.sum() / max(cov.sum(), 1)), 3),
          "conf_mean_on_uv": round(float(c_tex[cov].mean()), 3), "conf_full_frac": round(float((c_tex[cov] > 0.95).mean()), 3),
          "periocular_12_22mm": {"conf_raw_mean": round(float(c_raw[ue].mean()), 3), "conf_mean": round(float(c_tex[ue].mean()), 3),
                                 "bake_hit": round(float(hit[ue].mean()), 3), "wrap_within_5mm": round(float((tex_f[..., 10][ue] > 0.5).mean()), 3)},
          "sh_coef": np.round(coef[:9], 3).tolist(), "ao_coef": round(float(coef[9]), 3),
          "ao_p5_p50": [round(float(np.percentile(ao, q)), 3) for q in (5, 50)],
          "shading_range": [round(float(np.percentile(S[ref], p)), 3) for p in (2, 50, 98)], "clamped_frac": round(clamp_frac, 3),
          "skin_logY_std_before_after": [round(spread_before, 3), round(spread_after, 3)],
          "offset_rgb_p5_p50_p95": np.round(np.percentile(offset[cov], [5, 50, 95], axis=0), 3).tolist(),
          "debeard_texels": int((bm[..., 0] > 0.5).sum()), "skin_lin_median_rgb": np.round(np.median(out[ref], 0), 3).tolist(),
          "photo": photo.name, "image": img.name}
import os
os.makedirs(f"{SHARE}/source/{OUT}", exist_ok=True)
json.dump(result, open(f"{SHARE}/source/{OUT}/texture.json", "w"))
