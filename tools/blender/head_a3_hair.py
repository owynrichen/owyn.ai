"""head-owyn-a3 hair cards: scalp (receding, thinner on top), sideburns, full short beard + moustache, brows, lashes.

g = {"SHARE": ..., "ASSET": "head-owyn-a3"}; exec(open(f"{SHARE}/scripts/head_a3_hair.py").read(), g)
Needs head_a3_common.py, head_a3_hairtex.py (atlas) run first, source/head-owyn-a2/fit2.json (landmarks of this
head geometry) and source/head-owyn-a3/hair.json (tools/likeness/hair.py on the photos: numbers only).
Procedural cards grown on the head surface (all own work, CC0-compatible; no third-party asset):
- roots sampled by area inside region masks placed from landmarks (face units) and azimuth around the skull;
- each card is a ribbon snapped to the surface with a small lift, UV column from the atlas, per-card vertex colour
  (brown with some grey, darker at the root), custom normals = the scalp normal (hair lit like the surface);
- every vertex is bound to a head triangle (head_a3_common.bind); beard, moustache and lashes bind all their vertices
  to the root's triangle so they move rigidly with the skin under the root (a short card never stretches across
  the mouth opening onto the other lip); every head shape key that moves the cards is
  transferred (jawOpen/visemes move the beard, blinks the lashes, brow keys the brows);
- the moustache stops >= TIP_CLEAR above the upper vermilion border, and clearance to the lip opening is measured
  in every key (result["lip_clearance"]).
One mesh `hair` (one draw call), material <ASSET>-hair: alpha-tested in the GLB (art-glb.mjs fix sets MASK and
double-sided), alphaToCoverage in the client (src/head.ts).
"""
import json
import math
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a3")
SEED = globals().get("SEED", 7)
# Owyn (2026-12-22, overrides the photo numbers): short and neat, near-normal hairline, slight wave, normal crown;
# grows curlier with a thinner top when longer. The photo segmentation suggested hairline ratio 0.66 (receding).
HL_RATIO = globals().get("HL_RATIO", 0.45)     # hairline height / head-top height above the brows
LENGTH = globals().get("LENGTH", 1.0)          # scalp hair length scale (longer variant: ~1.8)
CURL = globals().get("CURL", 0.35)             # wave amplitude (rad per segment); longer variant: ~0.9
CROWN_DENSITY = globals().get("CROWN_DENSITY", 1.0)   # longer/curlier variant: ~0.55
TIP_CLEAR = 0.0025
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)
rng = np.random.default_rng(SEED)

col = bpy.data.collections[ASSET]
head = g2["head_object"](col)
co, tris = g2["tri_data"](head.data)
L = g2["landmarks3d"](head, f"{SHARE}/source/head-owyn-a2/fit2.json")
o, iod = g2["face_frame"](L)
bvh = BVHTree.FromPolygons([Vector(c) for c in co], tris.tolist())
eye_z = float(o[2])
brow_z = float(np.mean(L[[70, 63, 105, 66, 107, 300, 293, 334, 296, 336], 2]))
mouth_z = float(np.mean(L[[61, 291], 2]))
up = co[co[:, 2] > eye_z]
y_c = float((up[:, 1].min() + up[:, 1].max()) / 2)
sym = lambda a, b: ((abs(L[a, 0]) + abs(L[b, 0])) / 2, (L[a, 2] + L[b, 2]) / 2)

# ---------------------------------------------------------------- candidate points on the surface
A, B, C = co[tris[:, 0]], co[tris[:, 1]], co[tris[:, 2]]
area = np.linalg.norm(np.cross(B - A, C - A), axis=1) / 2
NC = 120000
ti = rng.choice(len(tris), NC, p=area / area.sum())
r1, r2 = rng.random(NC), rng.random(NC)
s = np.sqrt(r1)
P = A[ti] * (1 - s)[:, None] + B[ti] * (s * (1 - r2))[:, None] + C[ti] * (s * r2)[:, None]
Nn = np.cross(B - A, C - A)
Nn /= np.linalg.norm(Nn, axis=1, keepdims=True)
PN = Nn[ti]
cand_area = area.sum() / NC   # m^2 represented by one candidate
x, y, z = P[:, 0], P[:, 1], P[:, 2]
ax = np.abs(x)
phi = np.degrees(np.abs(np.arctan2(x, -(y - y_c))))

# ---------------------------------------------------------------- scalp
# frontal rule (|phi| < 40): hairline at HL_RATIO of the local silhouette top above the brows, as measured on the
# photos, with a slight temple recession; around the skull: piecewise boundary by azimuth
bins = np.linspace(0, float(np.abs(co[:, 0]).max()) - 0.002, 31)
top_at = np.array([co[(np.abs(np.abs(co[:, 0]) - b) < 0.004)][:, 2].max() for b in bins])
top_local = np.interp(ax, bins, top_at) + 0.003
z_front = brow_z + HL_RATIO * (top_local - brow_z) 
side_ph = [40, 50, 70, 78, 92, 100, 115, 130, 150, 180]
side_z = [None, eye_z + 0.03, eye_z - 0.005, 0.105, 0.105, 0.162, 0.162, 0.13, 0.085, 0.06]
z40 = brow_z + HL_RATIO * (np.interp(ax, bins, top_at) + 0.003 - brow_z)
z_side = np.interp(phi, side_ph[1:], side_z[1:])
w = np.clip((phi - 40) / 10, 0, 1)
z_b = np.where(phi < 40, z_front, (1 - w) * z40 + w * z_side)
ear = (ax > 0.07) & (z > 0.085) & (z < 0.165) & (y > -0.037)
scalp = (z > z_b) & ~ear & (PN[:, 2] > -0.6)
# density: thinner on top (front and crown), full at the sides/back
top_w = np.clip((z - (eye_z + 0.075)) / 0.025, 0, 1) * np.exp(-((y - (y_c + 0.005)) / 0.05) ** 2)   # crown/vertex
dens_scalp = 1 - (1 - CROWN_DENSITY) * top_w
feather = np.clip((z - z_b) / 0.004, 0, 1)     # sparse at the hairline
dens_scalp *= 0.5 + 0.5 * feather

# ---------------------------------------------------------------- beard
LIP_OUTLINE = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
UPPER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291]
poly = L[LIP_OUTLINE][:, [0, 2]]
cen = poly.mean(0)
dv = poly - cen
poly_x = poly + dv / np.linalg.norm(dv, axis=1, keepdims=True) * np.where(poly[:, 1:] < mouth_z, 0.0022, 0.0012)


def inside(px, pz, pg):
    res = np.zeros(len(px), bool)
    for i in range(len(pg)):
        (x1, z1), (x2, z2) = pg[i], pg[(i + 1) % len(pg)]
        cond = ((z1 > pz) != (z2 > pz)) & (px < (x2 - x1) * (pz - z1) / (z2 - z1 + 1e-12) + x1)
        res ^= cond
    return res


up_lip = L[UPPER][:, [0, 2]]
order = np.argsort(up_lip[:, 0])
z_border = lambda xs: np.interp(xs, up_lip[order, 0], up_lip[order, 1])
x_corner = float((abs(L[61, 0]) + abs(L[291, 0])) / 2)
k_x = [0, abs(L[98, 0]), x_corner, x_corner + 0.008, sym(205, 425)[0], 0.055, 0.066, 1]
k_z = [L[2, 2] - 0.0015, L[98, 2] - 0.002, mouth_z + 0.016, mouth_z + 0.014,
       (sym(205, 425)[1] + sym(214, 434)[1]) / 2, 0.097, 0.105, 0.105]
z_top = np.interp(ax, k_x, k_z)
z_top = np.where(phi > 55, 0.105, z_top)
z_neck = np.interp(phi, [0, 40, 70, 92], [0.006, 0.02, 0.045, 0.07])
lips = inside(x, z, poly_x)   # any depth: behind the lips is the mouth interior
beard = (z < z_top) & (z > z_neck) & (phi < 92) & ~lips & ~scalp & ~ear
above = (ax < x_corner + 0.001) & (z > mouth_z - 0.002) & (z < L[2, 2] + 0.002)   # upper-lip skin: moustache only
must = beard & (ax < x_corner + 0.004) & (z > mouth_z - 0.002) & (z < L[2, 2] + 0.002) & (z > z_border(x) + 0.0025) & (y < L[0, 1] + 0.012)
beard &= ~above
beard &= ~((np.abs(ax - x_corner) < 0.004) & (np.abs(z - mouth_z) < 0.006))   # mouth corners stay clear
# hidden surfaces (mouth interior, inner lip roll): a ray along the normal hits the head again
for i in np.where(beard | must)[0]:
    if bvh.ray_cast(Vector(P[i] + PN[i] * 0.0005), Vector(PN[i]), 0.04)[0] is not None:
        beard[i] = must[i] = False
near_mouth = beard & (ax < x_corner + 0.008) & (z > L[17, 2] - 0.012)
for i in np.where(must | near_mouth)[0]:   # roots near the lips must be visible from the front (not inside the mouth)
    if bvh.ray_cast(Vector(P[i] + np.array([0, -0.0005, 0])), Vector((0, -1, 0)), 0.1)[0] is not None:
        must[i] = beard[i] = False
dens_beard = 0.4 + 0.6 * np.clip((z_top - z) / 0.006, 0, 1)       # soft upper edge on the cheeks
dens_beard *= np.where(phi > 70, 0.7, 1.0)

# ---------------------------------------------------------------- brows
def brow_poly(upper, lower):
    pts = np.r_[L[upper][:, [0, 2]], L[lower[::-1]][:, [0, 2]]]
    c = pts.mean(0)
    return c + (pts - c) * 1.08
brows = (inside(x, z, brow_poly([70, 63, 105, 66, 107], [46, 53, 52, 65, 55]))
         | inside(x, z, brow_poly([300, 293, 334, 296, 336], [276, 283, 282, 295, 285]))) & (y < y_c - 0.06)


# ---------------------------------------------------------------- growth
def snap(p):
    loc, nrm, idx, _ = bvh.find_nearest(Vector(p))
    return np.array(loc[:]), np.array(nrm[:]), idx


def rot_t(t, n, ang):
    b = np.cross(n, t)
    return t * math.cos(ang) + b * math.sin(ang)


def grow(root, dirf, length, segs, lift0, lift1, ang, curl=0.0):
    p, n, idx = snap(root)
    pts, nrms = [], []
    for s in range(segs + 1):
        if s:
            d = dirf(p)
            t = d - n * d.dot(n)
            t = rot_t(t / (np.linalg.norm(t) + 1e-12), n, ang + curl * math.sin(2.2 * s + 7 * ang))
            p, n, _ = snap(p + t * length / segs)
        pts.append(p + n * (lift0 + (lift1 - lift0) * s / segs))
        nrms.append(n)
    return np.array(pts), np.array(nrms), idx


def card(pts, nrms, width, taper, u0, u1):
    segs = len(pts) - 1
    V, UV, NR = [], [], []
    for i in range(segs + 1):
        t = pts[min(i + 1, segs)] - pts[max(i - 1, 0)]
        b = np.cross(nrms[i], t)
        b /= np.linalg.norm(b) + 1e-12
        w = width * (1 - taper * i / segs) / 2
        V += [pts[i] - b * w, pts[i] + b * w]
        UV += [(u0, i / segs), (u1, i / segs)]
        NR += [nrms[i], nrms[i]]
    F = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(segs)]
    return V, UV, NR, F


def lin(c):
    c = np.asarray(c) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# albedo picks tuned against the photos by numbers (hair.json Lab medians; likeness-suite chin/upperLip patch L*):
# scalp dark brown, beard lighter and greyer (grey mainly on the chin), moustache light
BROWN = np.array([0.30, 0.17, 0.085])   # light brown (Owyn); photo scalp median Lab L 26 read darker
BEARD = np.array([0.28, 0.165, 0.09])
MOUSTACHE = np.array([0.30, 0.18, 0.10])
GREY = np.array([0.40, 0.38, 0.36])
ncards = {}
roots_by_kind = {}
cards = {"V": [], "UV": [], "NR": [], "F": [], "COL": [], "force": [], "kind": []}


def add(kind, V, UV, NR, F, base, grey_p, force_tri=-1):
    off = len(cards["V"])
    ncards[kind] = ncards.get(kind, 0) + 1
    grey = rng.random() < grey_p
    c = (GREY if grey else base) * rng.uniform(0.85, 1.15) * (rng.uniform(0.9, 1.1, 3) if not grey else 1)
    segs = len(V) // 2 - 1
    for i in range(len(V)):
        f = 0.75 + 0.3 * (i // 2) / max(segs, 1)
        cards["COL"].append(np.r_[np.clip(c * f, 0, 1), 1.0])
    roots_by_kind.setdefault(kind, []).append([round(float(c_), 5) for c_ in (np.asarray(V[0]) + np.asarray(V[1])) / 2])
    cards["V"] += V
    cards["UV"] += UV
    cards["NR"] += NR
    cards["F"] += [tuple(off + j for j in f) for f in F]
    cards["force"] += [force_tri] * len(V)
    cards["kind"] += [kind] * len(V)


def pick(mask, dens, card_area, layers):
    idx = np.where(mask)[0]
    want = dens[idx].sum() * cand_area * layers / card_area
    pr = dens[idx] / dens[idx].sum()
    return rng.choice(idx, int(want), replace=False, p=pr) if want < len(idx) else idx


col_u = lambda c0, c1: (lambda c: (c / 16 + 0.004, (c + 1) / 16 - 0.004))(rng.integers(c0, c1))

# scalp: combed back on top, down-back on the sides
for i in pick(scalp, dens_scalp, 0.032 * 0.007, 6.0):
    e = float(np.clip((P[i, 2] - (eye_z + 0.04)) / 0.04, 0, 1))
    fr = float(np.clip(1 - (P[i, 2] - z_b[i]) / 0.02, 0, 1)) * float(phi[i] < 45)   # front edge: swept forward/sideways
    side = phi[i] > 60 and phi[i] < 100 and P[i, 2] < eye_z + 0.01   # sideburns
    def dirf(p, e=e, fr=fr):
        sx = float(np.clip(p[0] / 0.04, -1, 1))
        d = e * np.array([sx * 0.3, 1.0, 0.1]) + (1 - e) * np.array([sx * 0.1, 0.45, -1.0])
        return (1 - fr) * d + fr * np.array([sx * 0.8, -0.7, 0.0])
    ln = ((rng.uniform(0.022, 0.032) * e + rng.uniform(0.01, 0.014) * (1 - e)) if not side else rng.uniform(0.008, 0.012)) * LENGTH
    lay = rng.random() < 0.4
    pts, nr, _ = grow(P[i], dirf, ln, 3 if ln > 0.02 else 2, 0.0008 + 0.0015 * lay, 0.0022 + 0.002 * lay, rng.normal(0, 0.2), CURL)
    u0, u1 = col_u(0, 8)
    temples = 50 < phi[i] < 100
    add("scalp", *card(pts, nr, rng.uniform(0.006, 0.008), 0.3, u0, u1), BROWN, 0.0)   # no grey in the hair

# beard: down (and back under the chin), short
for i in pick(beard, dens_beard, 0.01 * 0.0042, 4.0):
    def dirf(p):
        return np.array([0.0, 0.55, -1.0])
    lay = rng.random() < 0.45
    pts, nr, _ = grow(P[i], dirf, rng.uniform(0.007, 0.011), 2, 0.0005 + 0.001 * lay, 0.0016 + 0.0012 * lay, rng.normal(0, 0.3))
    u0, u1 = col_u(8, 12)
    chin = P[i, 2] < mouth_z - 0.015 and ax[i] < 0.025
    _, _, tri = snap(P[i])
    add("beard", *card(pts, nr, rng.uniform(0.0038, 0.0046), 0.5, u0, u1), BEARD, (0.85 if math.sin(P[i, 0] * 380) + math.sin(P[i, 2] * 330 + 1) > 0.3 else 0.1) if chin else 0.0, force_tri=tri)   # grey only as light chin patches

# moustache: down and slightly outward; the tip stays TIP_CLEAR above the vermilion border; rigid on the root tri
mu_ids = pick(must, np.ones(len(P)), 0.009 * 0.003, 3.0)
for i in mu_ids:
    sx = np.sign(P[i, 0]) if abs(P[i, 0]) > 0.002 else rng.choice([-1, 1])
    def dirf(p, sx=sx):
        return np.array([sx * 0.35 * min(1, abs(p[0]) / 0.008 + 0.3), -0.15, -1.0])
    room = P[i, 2] - (z_border(P[i, 0]) + TIP_CLEAR)
    ln = min(rng.uniform(0.007, 0.011), room / 0.95)
    if ln < 0.002:
        continue
    pts, nr, tri = grow(P[i], dirf, ln, 2, 0.0006 + 0.0008 * (rng.random() < 0.4), 0.0014, rng.normal(0, 0.15))
    if pts[-1, 2] < z_border(pts[-1, 0]) + TIP_CLEAR:
        continue
    u0, u1 = col_u(8, 12)
    add("moustache", *card(pts, nr, rng.uniform(0.0026, 0.0032), 0.3, u0, u1), MOUSTACHE, 0.0, force_tri=tri)

# brows: medial third points up, the rest outward and slightly up
inner_x = {1: abs(L[107, 0]), -1: abs(L[336, 0])}
outer_x = {1: abs(L[70, 0]), -1: abs(L[300, 0])}
for i in pick(brows, np.ones(len(P)), 0.007 * 0.003, 6.0):   # a little thicker than average
    sx = 1 if P[i, 0] > 0 else -1
    t = (ax[i] - min(inner_x.values())) / (max(outer_x.values()) - min(inner_x.values()))
    def dirf(p, sx=sx, t=t):
        return np.array([sx * float(np.clip(t * 2.0, 0.3, 1.0)), 0.0, float(np.clip(1.0 - t * 2.0, 0.15, 1.0))])
    pts, nr, _ = grow(P[i], dirf, rng.uniform(0.005, 0.007), 2, 0.0003, 0.0009, rng.normal(0, 0.15))
    u0, u1 = col_u(12, 14)
    add("brows", *card(pts, nr, rng.uniform(0.0028, 0.0035), 0.3, u0, u1), BROWN * 0.85, 0.0)

# lashes: on the visible lid margins. Rays from the front over the eye: per 0.8 mm column, scanning up (down) from
# the eye centre, the first ray that hits the head before the eyeball is the upper (lower) lid margin. Rigid on the
# margin triangle, so blinks carry them.
lash_info = {}
bpy.context.view_layer.update()
for en in (("eye-L", "eye-R") if globals().get("LASHES", True) else ()):
    eo = col.objects[en]
    ec = np.array([(eo.matrix_world @ v.co)[:] for v in eo.data.vertices])
    cen_e = ec.mean(0)
    R = float(np.linalg.norm(ec - cen_e, axis=1).mean())
    for upper in (True, False):
        roots, rtri = [], []
        for xc in np.arange(cen_e[0] - R, cen_e[0] + R, 0.0008):
            open_seen = False
            for dz in np.arange(0, R, 0.0002):
                zz = cen_e[2] + (dz if upper else -dz)
                orig = Vector((xc, cen_e[1] - 0.05, zz))
                hh = bvh.ray_cast(orig, Vector((0, 1, 0)), 0.1)
                eye_d = 0.05 - math.sqrt(max(R * R - (xc - cen_e[0]) ** 2 - (zz - cen_e[2]) ** 2, 0)) \
                    if (xc - cen_e[0]) ** 2 + (zz - cen_e[2]) ** 2 < R * R else 1.0
                head_first = hh[0] is not None and hh[3] < eye_d
                if not head_first:
                    open_seen = True
                elif open_seen:
                    roots.append(np.array(hh[0][:]))
                    rtri.append(hh[2])
                    break
        roots = np.array(roots)
        lash_info[f"{en}-{'up' if upper else 'low'}"] = len(roots)
        if not upper:
            keep = np.arange(len(roots)) % 3 == 0      # lower lashes sparser
            roots, rtri = roots[keep], [t for t, k in zip(rtri, keep) if k]
        for j, r in enumerate(roots):
            tq = roots[min(j + 1, len(roots) - 1)] - roots[max(j - 1, 0)]
            tq /= np.linalg.norm(tq) + 1e-12
            rad = r - cen_e
            rad /= np.linalg.norm(rad)
            edge = abs((r[0] - cen_e[0]) / R)
            ln = (0.0055 if upper else 0.0025) * (1 - 0.45 * edge ** 2)
            vz = 1 if upper else -1
            d1 = rad * 0.4 + np.array([0, -0.75, 0.5 * vz])   # forward, then curling up (down for the lower lid)
            d2 = rad * 0.2 + np.array([0, -0.3, 1.0 * vz])
            d1, d2 = d1 / np.linalg.norm(d1), d2 / np.linalg.norm(d2)
            p0 = r + np.array([0, -0.0002, 0.0002 if upper else -0.0002])
            pts = np.array([p0, p0 + d1 * ln / 2, p0 + d1 * ln / 2 + d2 * ln / 2])
            nrm = np.cross(tq, d1)
            nrm = nrm * (1 if nrm[1] < 0 else -1)
            V = []
            for k, pk in enumerate(pts):
                w = 0.0021 * (1 - 0.3 * k / 2) / 2
                V += [pk - tq * w, pk + tq * w]
            UV = [(0, 0), (1, 0), (0, 0.5), (1, 0.5), (0, 1), (1, 1)]
            u0, u1 = col_u(14, 16)
            UV = [(u0 if a == 0 else u1, b) for a, b in UV]
            tri = rtri[j]
            add("lashes", V, UV, [nrm] * 6, [(0, 1, 3, 2), (2, 3, 5, 4)], np.array([0.02, 0.016, 0.014]), 0.0, force_tri=tri)

# ---------------------------------------------------------------- mesh
name = "hair"
old = col.objects.get(name)
if old is not None:
    od = old.data
    bpy.data.objects.remove(old, do_unlink=True)
    if od.users == 0:
        bpy.data.meshes.remove(od)
me = bpy.data.meshes.new(f"{ASSET}-hair")
V = np.array(cards["V"])
me.from_pydata(V.tolist(), [], cards["F"])
uv = me.uv_layers.new(name="UVMap")
lv = np.zeros(len(me.loops), dtype=np.int64)
me.loops.foreach_get("vertex_index", lv)
UVa = np.array(cards["UV"])
uv.data.foreach_set("uv", UVa[lv].ravel())
ca = me.color_attributes.new("Color", "BYTE_COLOR", "POINT")
ca.data.foreach_set("color", np.array(cards["COL"]).ravel())
me.color_attributes.active_color = ca
me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
me.normals_split_custom_set_from_vertices(np.array(cards["NR"]).tolist())
ob = bpy.data.objects.new(name, me)
col.objects.link(ob)

mat = bpy.data.materials.get(f"{ASSET}-hair") or bpy.data.materials.new(f"{ASSET}-hair")
mat.use_nodes = True
nt = mat.node_tree
nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
tex = nt.nodes.new("ShaderNodeTexImage")
tex.image = bpy.data.images[f"{ASSET}-hair"]
tex.image.use_fake_user = False
vc = nt.nodes.new("ShaderNodeVertexColor")
vc.layer_name = "Color"
mix = nt.nodes.new("ShaderNodeMix")
mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
mix.inputs["Factor"].default_value = 1.0
nt.links.new(tex.outputs["Color"], mix.inputs[6])
nt.links.new(vc.outputs["Color"], mix.inputs[7])
nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
bsdf.inputs["Roughness"].default_value = 0.75
nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
mat.surface_render_method = "DITHERED"
mat.use_backface_culling = False
me.materials.append(mat)

# ---------------------------------------------------------------- bind + keys
force = np.array(cards["force"])
binding = g2["bind"](V, co, tris)
fi = force >= 0
if fi.any():
    a, b, c, e1, e2, n = g2["_frames"](co, tris)
    t = force[fi]
    q = (a[t] + b[t] + c[t]) / 3
    d = V[fi] - q
    binding[0][fi] = t
    binding[1][fi] = 1 / 3
    binding[2][fi] = np.stack([(d * e1[t]).sum(1), (d * e2[t]).sum(1), (d * n[t]).sum(1)], 1)
moved = g2["transfer_keys"](head, ob, binding)

# lip clearance per key, in 1 mm x-bins between the mouth corners: the upper lip's lowest front vertex (stomion
# line, tracked through the key) vs the lowest moustache vertex in that bin, and the lower lip's highest front vertex
# vs the highest beard vertex. Margin < 0 means hair hangs into / covers the mouth opening.
kind = np.array(cards["kind"])
front = co[:, 1] < L[0, 1] + 0.008
xb = np.arange(-x_corner + 0.002, x_corner - 0.002, 0.001)
up_v, lo_v = [], []
for xc in xb:
    m = np.where(front & (np.abs(co[:, 0] - xc) < 0.0008) & (co[:, 2] < z_border(xc) + 0.0005) & (co[:, 2] > mouth_z - 0.012))[0]
    upm = m[co[m, 2] > mouth_z - 0.0005] if len(m) else m
    lom = m[co[m, 2] < mouth_z + 0.0005] if len(m) else m
    up_v.append(int(upm[np.argmin(co[upm, 2])]) if len(upm) else -1)
    lo_v.append(int(lom[np.argmax(co[lom, 2])]) if len(lom) else -1)
mus = np.where(kind == "moustache")[0]
brd = np.where(kind == "beard")[0]
kb = head.data.shape_keys.key_blocks
hb = np.zeros(len(co) * 3)
clear = {}
for k in ob.data.shape_keys.key_blocks:
    cv = np.zeros(len(V) * 3)
    k.data.foreach_get("co", cv)
    cv = cv.reshape(-1, 3)
    kb[k.name].data.foreach_get("co", hb)
    hk = hb.reshape(-1, 3)
    mu_m, be_m = 1.0, 1.0
    for xc, uv_, lv_ in zip(xb, up_v, lo_v):
        if uv_ >= 0:
            sel = mus[np.abs(cv[mus, 0] - hk[uv_, 0]) < 0.0005]
            if len(sel):
                mu_m = min(mu_m, float(cv[sel, 2].min() - hk[uv_, 2]))
        if lv_ >= 0:
            sel = brd[(np.abs(cv[brd, 0] - hk[lv_, 0]) < 0.0005) & (cv[brd, 1] < hk[lv_, 1] + 0.004)]
            if len(sel):
                be_m = min(be_m, float(hk[lv_, 2] - cv[sel, 2].max()))
    clear[k.name] = (round(mu_m * 1000, 2), round(be_m * 1000, 2))
worst = {"moustache": sorted(((k, v[0]) for k, v in clear.items()), key=lambda kv: kv[1])[:5],
         "beard": sorted(((k, v[1]) for k, v in clear.items()), key=lambda kv: kv[1])[:5]}

import os
os.makedirs(f"{SHARE}/source/{ASSET}", exist_ok=True)
json.dump(roots_by_kind, open(f"{SHARE}/source/{ASSET}/hair_roots.json", "w"))   # used by head_a3_skin.py
counts = ncards
result = {"verts": len(V), "tris": sum(len(f) - 2 for f in cards["F"]), "cards": counts, "keys": len(moved),
          "moved_mm_top": sorted(moved.items(), key=lambda kv: -kv[1])[:8], "lip_margin_mm_worst": worst,
          "lash_roots": lash_info, "frame": {"eye_z": round(eye_z, 4), "brow_z": round(brow_z, 4),
          "mouth_z": round(mouth_z, 4), "iod": round(iod, 4), "y_c": round(y_c, 4),
          "hairline_z0": round(float(np.interp(0, bins, top_at) + 0.003 - brow_z) * HL_RATIO + brow_z, 4)}}
