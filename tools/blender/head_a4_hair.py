"""head-owyn-a4 hair: layered fine strand cards (scalp base/mid/flyaways + baby hairs), beard, moustache, brows, lashes.

g = {"SHARE": ..., "ASSET": "head-owyn-a4"}; exec(open(f"{SHARE}/scripts/head_a4_hair.py").read(), g)
Needs head_a3_common.py, head_a4_hairtex.py (strand atlas) run first, source/head-owyn-a2/fit2.json (landmarks of this
head geometry) and source/head-owyn-a3/hair.json (tools/likeness/hair.py on the photos: numbers only).
a3 -> a4 (owyn-9ah.19, "the clumps are not lifelike"):
- scalp in three layers: base coverage (wider, low), mid (narrower, longer, wavier, lifted), flyaways (1-2 fine
  strands, lifted, random direction) on top and at the edges; card width, length, curl and direction all jittered;
- irregular hairline at the photo-measured height (HL_RATIO 0.66, Owyn accepted it), modulated by low-frequency noise,
  with a 4 mm sparse feather and short baby hairs (fine strands, varied direction) along it;
- beard: narrower denser short cards following a growth field (cheeks down toward the chin, chin down, under the
  jaw back toward the neck, neck down), soft density ramps at the cheek line and neck; grey patches on the chin are
  salt-and-pepper strand columns and single grey strands (colour in the texture), not a tint;
- brows: narrow individual strips (3-5 strands each) following the growth direction;
- two meshes: `hair` (scalp, sways in the client) and `facial-hair` (beard, moustache, brows, lashes: carry the face
  keys). Same material <ASSET>-hair (art-glb.mjs fix: MASK + double-sided); the client reads the region from the
  atlas column (src/hair.ts).
Every vertex is bound to a head triangle (head_a3_common.bind; beard/moustache/lashes rigid on the root triangle) and
head shape keys are transferred, so the hair stays bound to the template topology (Track B: re-run on the wrapped
head). All procedural, own work; no third-party assets.
"""
import json
import math
import os
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a4")
SEED = globals().get("SEED", 11)
HL_RATIO = globals().get("HL_RATIO", 0.66)           # photo-measured hairline (hair.json; a3 used Owyn's 0.45)
LENGTH = globals().get("LENGTH", 1.0)
CURL = globals().get("CURL", 0.35)
CROWN_DENSITY = globals().get("CROWN_DENSITY", 1.0)
DENSITY = globals().get("DENSITY", 1.0)              # global card count scale (triangle budget)
BASE_LAYERS = globals().get("BASE_LAYERS", 4.5)      # scalp coverage layers (cards per area x card area)
MID_LAYERS = globals().get("MID_LAYERS", 2.0)
BEARD_LAYERS = globals().get("BEARD_LAYERS", 4.8)
MOUSTACHE_LAYERS = globals().get("MOUSTACHE_LAYERS", 5.5)
CHIN_KEEP = globals().get("CHIN_KEEP", 1.0)          # fraction of the brown (not grey) chin cards kept
EDGE_SOFT = globals().get("EDGE_SOFT", 1.0)          # scales the beard's cheek/neck density ramps
MU_SOFT = globals().get("MU_SOFT", 0.0)              # moustache density ramp toward the corners/nose (m; 0 = flat)
KEY_REGIONS = globals().get("KEY_REGIONS", False)    # facial-hair: per-card-region keys, zero deltas elsewhere
# a8 (owyn-9ah.28): neutral vertex colours (per-strand brightness and root darkening only; the client colours the
# strands from per-region melanin) and the moustache on its own atlas column (12; beard 10-11 + grey 13) so the
# client can tell them apart
NEUTRAL = globals().get("NEUTRAL", False)
BEARD_COLS = (10, 12) if NEUTRAL else (10, 13)
MU_COLS = (12, 13) if NEUTRAL else (10, 13)
# a8b (owyn-9ah.29): the beard is drawn by the client as fur shells over the head mesh (src/hair.ts); the head gets
# per-vertex attributes `_beard` (density 0..1, also the shell length), `_beardgrey` (grey-patch share) and
# `_beardflow` (growth direction, unit, model space); beard cards are kept only where the jaw line makes the
# silhouette (root normal within ~60 deg of side-on to the front view), the grey single strands are dropped
SHELLS = globals().get("SHELLS", False)
SIL_KEEP = globals().get("SIL_KEEP", 0.6)
# a7 lashes (owyn-9ah.36/.35): roots on the lid-margin vertices (as src/eyes.ts finds them) instead of front rays,
# which put the lower lashes ~2 mm low on the lid's front face; narrower, sparser, curled, lighter cards
LASH_MARGIN = globals().get("LASH_MARGIN", False)
LASH = {"up_step": 0.0006, "up_len": 0.0072, "up_width": 0.0012, "low_step": 0.0018, "low_len": 0.0028,
        "low_width": 0.0009, "colour": [0.075, 0.052, 0.036], "root_dark": 0.3, "tuck": 0.00025, "out": 0.0003,
        **globals().get("LASH", {})}
TIP_CLEAR = globals().get("TIP_CLEAR", 0.003)
# a9 (owyn-9ah.40): explicit ear exclusion from the template's `ears` vertex group: no root, card point or shell within
# EAR_CLEAR of an ear vertex (0 = the old box mask only)
EAR_CLEAR = globals().get("EAR_CLEAR", 0.0)
# a9: scalp card shape (long narrow overlapping strips instead of chips; kept as parameters for longer/curly hair):
# widths (min, max) in m, length scale, segment count per card, layer counts; SCALP_SHELL > 0 also writes the scalp
# into the shell attributes (short fur undercoat under the cards, `_shellscalp` = 1)
SCALP_CARD = {"base_w": (0.006, 0.008), "mid_w": (0.0035, 0.005), "base_len": 1.0, "mid_len": (1.0, 1.2),
              "base_segs": None, "mid_segs": 4, **globals().get("SCALP_CARD", {})}
SCALP_SHELL = globals().get("SCALP_SHELL", 0.0)
SIDEBURN_DENS = globals().get("SIDEBURN_DENS", 0.75)   # beard density behind phi 70 deg (sideburns)
# b1 (owyn-9ah.54): landmarks of this head's geometry (Track B heads have their own clay-render fit2.json)
FIT = globals().get("FIT", "source/head-owyn-a2/fit2.json")
# b1: a real sideburn band from the temple down in front of the ear to the beard at the jaw (None = a4..a9 behaviour):
# width (m of arc in front of the ear's front edge), ear gap (m), top (m above the eye line), blend (m: scalp -> beard
# flow and the overlap with the scalp's lower edge), front-edge noise (m) and soft front edge (m)
SIDEBURN = globals().get("SIDEBURN")
# b1: chin fill for the shells (density floor on the chin and under the jaw, then one smoothing pass over the beard
# vertices so there are no holes) and a cap on the grey share so the light chin patches stay individual light hairs
CHIN_FILL = globals().get("CHIN_FILL", 0.0)
GREY_MAX = globals().get("GREY_MAX", 1.0)
# b2 (owyn-9ah.56): per-vertex shell length `_beardlen` (m) so the beard has volume (a short beard is 5-10 mm, not
# a 3.4 mm film): {"beard": full length, "edge": share kept at the cheek-line / neck edge (soft taper by density),
# "lip": clearance (m) within which it shortens toward the lips, "sideburn": share on the sideburn band}. Scalp
# undercoat vertices keep the client's default (4.5 mm x density ramp). None = no attribute (client default).
SHELL_LEN = globals().get("SHELL_LEN")
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)
rng = np.random.default_rng(SEED)

col = bpy.data.collections[ASSET]
head = g2["head_object"](col)
co, tris = g2["tri_data"](head.data)
L = g2["landmarks3d"](head, f"{SHARE}/{FIT}")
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
NCAND = 160000
ti = rng.choice(len(tris), NCAND, p=area / area.sum())
r1, r2 = rng.random(NCAND), rng.random(NCAND)
s = np.sqrt(r1)
P = A[ti] * (1 - s)[:, None] + B[ti] * (s * (1 - r2))[:, None] + C[ti] * (s * r2)[:, None]
Nn = np.cross(B - A, C - A)
Nn /= np.linalg.norm(Nn, axis=1, keepdims=True)
PN = Nn[ti]
cand_area = area.sum() / NCAND
x, y, z = P[:, 0], P[:, 1], P[:, 2]
ax = np.abs(x)
phi = np.degrees(np.abs(np.arctan2(x, -(y - y_c))))

# ---------------------------------------------------------------- scalp boundary (irregular hairline)
bins = np.linspace(0, float(np.abs(co[:, 0]).max()) - 0.002, 31)
top_at = np.array([co[(np.abs(np.abs(co[:, 0]) - b) < 0.004)][:, 2].max() for b in bins])
top_local = np.interp(ax, bins, top_at) + 0.003
z_front = brow_z + HL_RATIO * (top_local - brow_z)
# irregular: low-frequency waviness (+-2.5 mm), a slight widow's-peak dip at the centre, deeper temple corners
hl_noise = 0.0016 * np.sin(x * 160 + 0.7) + 0.0010 * np.sin(x * 390 + 2.1) + 0.0006 * np.sin(x * 900 + 4.0)
z_front = z_front + hl_noise - 0.0025 * np.exp(-(x / 0.008) ** 2) + 0.004 * np.clip((ax - 0.03) / 0.02, 0, 1)
side_ph = [50, 70, 78, 92, 100, 115, 130, 150, 180]
side_z = [eye_z + 0.03, eye_z - 0.005, 0.105, 0.105, 0.162, 0.162, 0.13, 0.085, 0.06]
z_side = np.interp(phi, side_ph, side_z) + 0.6 * hl_noise
w = np.clip((phi - 40) / 10, 0, 1)
z_b = np.where(phi < 40, z_front, (1 - w) * z_front + w * z_side)
ear = (ax > 0.07) & (z > 0.085) & (z < 0.165) & (y > -0.037)
ear_kd = None
if EAR_CLEAR > 0:
    from mathutils.kdtree import KDTree as _KD
    _gi = head.vertex_groups["ears"].index
    ear_v = np.array([v_.index for v_ in head.data.vertices if any(g_.group == _gi and g_.weight > 0.5 for g_ in v_.groups)])
    ear_kd = _KD(len(ear_v))
    for k_, i_ in enumerate(ear_v):
        ear_kd.insert(Vector(co[i_]), k_)
    ear_kd.balance()
    near_ear = lambda p_: ear_kd.find(Vector(p_))[2] < EAR_CLEAR
    ear |= np.array([near_ear(p_) for p_ in P])
scalp = (z > z_b) & ~ear & (PN[:, 2] > -0.6)
top_w = np.clip((z - (eye_z + 0.075)) / 0.025, 0, 1) * np.exp(-((y - (y_c + 0.005)) / 0.05) ** 2)
dens_scalp = 1 - (1 - CROWN_DENSITY) * top_w
feather = np.clip((z - z_b) / 0.004, 0, 1)       # sparser 4 mm band at the hairline
dens_scalp *= 0.3 + 0.7 * feather
baby = (np.abs(z - z_b) < 0.0035) & ~ear & (phi < 105) & (PN[:, 2] > -0.6)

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
# cheek line: irregular and feathered 3 mm higher (soft edge); the upper-lip / nose-base line stays exact
cheek_w = np.clip((ax - x_corner - 0.008) / 0.01, 0, 1)
z_top = np.interp(ax, k_x, k_z) + cheek_w * (0.0012 * np.sin(z * 700 + x * 300) + 0.003)
z_top = np.where(phi > 55, 0.105, z_top)
z_neck = np.interp(phi, [0, 40, 70, 92], [0.006, 0.02, 0.045, 0.07])
lips = inside(x, z, poly_x)
beard = (z < z_top) & (z > z_neck - 0.006) & (phi < 92) & ~lips & ~scalp & ~ear
above = (ax < x_corner + 0.001) & (z > mouth_z - 0.002) & (z < L[2, 2] + 0.002)
must = beard & (ax < x_corner + 0.004) & (z > mouth_z - 0.002) & (z < L[2, 2] + 0.002) & (z > z_border(x) + 0.0025) & (y < L[0, 1] + 0.012)
beard &= ~above
beard &= ~((np.abs(ax - x_corner) < 0.004) & (np.abs(z - mouth_z) < 0.006))
for i in np.where(beard | must)[0]:
    if bvh.ray_cast(Vector(P[i] + PN[i] * 0.0005), Vector(PN[i]), 0.04)[0] is not None:
        beard[i] = must[i] = False
near_mouth = beard & (ax < x_corner + 0.008) & (z > L[17, 2] - 0.012)
for i in np.where(must | near_mouth)[0]:
    if bvh.ray_cast(Vector(P[i] + np.array([0, -0.0005, 0])), Vector((0, -1, 0)), 0.1)[0] is not None:
        must[i] = beard[i] = False
# soft edges: 9 mm ramp below the cheek line, 10 mm above the neck line
dens_beard = (np.clip((z_top - z) / ((0.003 + 0.006 * cheek_w) * EDGE_SOFT), 0, 1) ** 1.3
              * np.clip((z - z_neck + 0.006) / (0.010 * EDGE_SOFT), 0, 1) ** 1.3)
dens_beard *= np.where(phi > 70, SIDEBURN_DENS, 1.0)
sb_band = np.zeros(len(P), bool)
sb_t = np.zeros(len(P))
sb_info = {}
if SIDEBURN:
    SB = {"width": 0.016, "gap": 0.0045, "top": 0.012, "blend": 0.015, "noise": 0.0015, "soft": 0.003, **SIDEBURN}
    _gi2 = head.vertex_groups["ears"].index
    _ev = np.array([v_.index for v_ in head.data.vertices if any(g_.group == _gi2 and g_.weight > 0.5 for g_ in v_.groups)])
    _rad = lambda q: np.hypot(q[..., 0], q[..., 1] - y_c)
    _phi_e = np.degrees(np.abs(np.arctan2(co[_ev, 0], -(co[_ev, 1] - y_c))))
    zs_ = np.arange(co[_ev, 2].min() - 0.01, co[_ev, 2].max() + 0.01, 0.002)
    ear_front = np.array([np.min(np.where(np.abs(co[_ev, 2] - z_) < 0.006, _phi_e, 999)) for z_ in zs_])
    _okf = ear_front < 900
    ear_front = np.interp(zs_, zs_[_okf], ear_front[_okf])
    ef = np.interp(z, zs_, ear_front)                     # ear front edge (deg) at each candidate's height
    rad = _rad(P)
    back_deg = ef - np.degrees(SB["gap"] / rad)
    front_deg = back_deg - np.degrees((SB["width"] + SB["noise"] * np.sin(z * 520 + 1.3)) / rad)
    z_lo = float(np.interp(80, [0, 40, 70, 92], [0.006, 0.02, 0.045, 0.07])) + 0.01   # meets the jaw beard
    z_hi = eye_z + SB["top"]
    sb_band = (phi > front_deg) & (phi < back_deg) & (z > z_lo) & (z < z_hi) & (PN[:, 2] > -0.6)
    # natural front edge: soft over SB["soft"]; soft top into the scalp
    sb_soft = (np.clip(np.radians(phi - front_deg) * rad / SB["soft"], 0, 1)
               * np.clip((z_hi - z) / SB["soft"], 0, 1))
    sb_t = np.clip((z_hi - z) / SB["blend"], 0, 1)        # 0 at the top (scalp flow) .. 1 (beard flow)
    ear &= ~sb_band          # the old ear box cut the sideburn; the ear itself stays excluded by EAR_CLEAR
    if ear_kd is not None:
        sb_band &= ~np.array([near_ear(p_) if b_ else False for p_, b_ in zip(P, sb_band)])
    beard |= sb_band & ~scalp
    dens_beard = np.where(sb_band, np.maximum(dens_beard, SIDEBURN_DENS * sb_soft), dens_beard)
    sb_info = {"cands": int(sb_band.sum()), "z_range": [round(z_lo, 4), round(z_hi, 4)],
               "ear_front_deg": [round(float(ear_front.min()), 1), round(float(ear_front.max()), 1)]}
chin_c = np.array([0.0, float(L[152, 1]), float(L[152, 2])])

# ---------------------------------------------------------------- brows
def brow_poly(upper, lower):
    pts = np.r_[L[upper][:, [0, 2]], L[lower[::-1]][:, [0, 2]]]
    c = pts.mean(0)
    return c + (pts - c) * 1.1


brows = (inside(x, z, brow_poly([70, 63, 105, 66, 107], [46, 53, 52, 65, 55]))
         | inside(x, z, brow_poly([300, 293, 334, 296, 336], [276, 283, 282, 295, 285]))) & (y < y_c - 0.06)


# ---------------------------------------------------------------- growth
def snap(p):
    loc, nrm, idx, _ = bvh.find_nearest(Vector(p))
    return np.array(loc[:]), np.array(nrm[:]), idx


def rot_t(t, n, ang):
    b = np.cross(n, t)
    return t * math.cos(ang) + b * math.sin(ang)


def grow(root, dirf, length, segs, lift0, lift1, ang, curl=0.0, ph=0.0):
    p, n, idx = snap(root)
    pts, nrms = [], []
    for s_ in range(segs + 1):
        if s_:
            d = dirf(p, n)
            t = d - n * d.dot(n)
            t = rot_t(t / (np.linalg.norm(t) + 1e-12), n, ang + curl * math.sin(2.2 * s_ + ph))
            p, n, _ = snap(p + t * length / segs)
        f = s_ / segs
        pts.append(p + n * (lift0 + (lift1 - lift0) * f ** 1.4))
        nrms.append(n)
    return np.array(pts), np.array(nrms), idx


def card(pts, nrms, width, taper, u0, u1, row, twist=0.0):
    segs = len(pts) - 1
    V, UV, NR = [], [], []
    for i in range(segs + 1):
        t = pts[min(i + 1, segs)] - pts[max(i - 1, 0)]
        t /= np.linalg.norm(t) + 1e-12
        b = np.cross(nrms[i], t)
        b /= np.linalg.norm(b) + 1e-12
        if twist:   # tilt the card about its axis toward the tip so layers don't read as flat sheets
            b = rot_t(b, t, twist * i / segs)
        wd = width * (1 - taper * i / segs) / 2
        V += [pts[i] - b * wd, pts[i] + b * wd]
        UV += [(u0, tile_v(row, i / segs)), (u1, tile_v(row, i / segs))]
        NR += [nrms[i], nrms[i]]
    F = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(segs)]
    return V, UV, NR, F


BROWN = np.array(globals().get("SCALP", [0.32, 0.185, 0.095]))   # light brown (Owyn); a7: darker (his review)
BEARD = np.array(globals().get("BEARD", [0.50, 0.32, 0.18]))   # much lighter than a3: photos measure beard L* 38, moustache 53 (likeness suite)
MOUSTACHE = np.array(globals().get("MOUSTACHE", [0.66, 0.45, 0.27]))
WHITE = np.array([0.95, 0.95, 0.95])      # colour columns carry their own colour
meshes = {m: {"V": [], "UV": [], "NR": [], "F": [], "COL": [], "force": [], "kind": [], "card": []}
          for m in ("hair", "facial-hair")}
ncards, roots_by_kind = {}, {}


ear_dropped = 0


def add(mesh, kind, V, UV, NR, F, base, force_tri=-1, jitter=0.12, root_dark=0.25):
    global ear_dropped
    if ear_kd is not None and kind not in ("brows", "lashes") and any(near_ear(v_) for v_ in V):
        ear_dropped += 1
        return
    cd = meshes[mesh]
    off = len(cd["V"])
    ncards[kind] = ncards.get(kind, 0) + 1
    c = base * rng.uniform(1 - jitter, 1 + jitter) * rng.uniform(0.94, 1.06, 3)
    if NEUTRAL:
        c = np.full(3, 0.92 * float(c.mean() / np.mean(base)))
    segs = len(V) // 2 - 1
    for i in range(len(V)):
        f = (1 - root_dark) + root_dark * (i // 2) / max(segs, 1)
        cd["COL"].append(np.r_[np.clip(c * f, 0, 1), 1.0])
    rk = "scalp" if kind in ("base", "mid") else kind
    roots_by_kind.setdefault(rk, []).append([round(float(c_), 5) for c_ in (np.asarray(V[0]) + np.asarray(V[1])) / 2])
    cd["V"] += V
    cd["UV"] += UV
    cd["NR"] += NR
    cd["F"] += [tuple(off + j for j in f_) for f_ in F]
    cd["force"] += [force_tri] * len(V)
    cd["kind"] += [kind] * len(V)
    cd["card"] += [sum(ncards.values())] * len(V)


def pick(mask, dens, card_area, layers):
    idx = np.where(mask)[0]
    want = dens[idx].sum() * cand_area * layers * DENSITY / card_area
    pr = dens[idx] / dens[idx].sum()
    return rng.choice(idx, int(want), replace=False, p=pr) if want < len(idx) else idx


def col_u(c0, c1, r0=0, r1=4):
    """A random atlas tile (head_a4_hairtex: 16 columns x 4 rows): (u0, u1, row)."""
    c = int(rng.integers(c0, c1))
    return c / 16 + 0.002, (c + 1) / 16 - 0.002, int(rng.integers(r0, r1))


tile_v = lambda r, f: (r + 0.004 + 0.992 * f) / 4


def scalp_dir(i):
    e = float(np.clip((P[i, 2] - (eye_z + 0.04)) / 0.04, 0, 1))
    fr = float(np.clip(1 - (P[i, 2] - z_b[i]) / 0.02, 0, 1)) * float(phi[i] < 45)

    def dirf(p, n, e=e, fr=fr):
        sx = float(np.clip(p[0] / 0.04, -1, 1))
        d = e * np.array([sx * 0.3, 1.0, 0.1]) + (1 - e) * np.array([sx * 0.1, 0.45, -1.0])
        return (1 - fr) * d + fr * np.array([sx * 0.45, 0.8, 0.35])   # hairline: combed back, a little sideways
    side = 60 < phi[i] < 100 and P[i, 2] < eye_z + 0.01
    ln = (rng.uniform(0.020, 0.030) * e + rng.uniform(0.009, 0.014) * (1 - e)) if not side else rng.uniform(0.007, 0.011)
    return dirf, ln * LENGTH


# scalp base layer: coverage, close to the skin
_bw, _mw = SCALP_CARD["base_w"], SCALP_CARD["mid_w"]
for i in pick(scalp, dens_scalp, 0.022 * SCALP_CARD["base_len"] * float(np.mean(_bw)), BASE_LAYERS):
    dirf, ln = scalp_dir(i)
    ln *= SCALP_CARD["base_len"]
    segs = SCALP_CARD["base_segs"] or (3 if ln > 0.016 else 2)
    pts, nr, _ = grow(P[i], dirf, ln, segs, 0.0004, 0.0014, rng.normal(0, 0.18), CURL * 0.7,
                      rng.uniform(0, 6.3))
    add("hair", "base", *card(pts, nr, rng.uniform(*_bw), rng.uniform(0.1, 0.25), *col_u(0, 5)), BROWN)
# scalp mid layer: narrower, a bit longer and wavier, lifted
for i in pick(scalp, dens_scalp * np.clip((z - z_b) / 0.004, 0, 1), 0.024 * float(np.mean(_mw)), MID_LAYERS):
    dirf, ln = scalp_dir(i)
    pts, nr, _ = grow(P[i], dirf, ln * rng.uniform(*SCALP_CARD["mid_len"]), SCALP_CARD["mid_segs"], 0.0012, rng.uniform(0.0024, 0.0034),
                      rng.normal(0, 0.28), CURL * 1.4, rng.uniform(0, 6.3))
    add("hair", "mid", *card(pts, nr, rng.uniform(*_mw), rng.uniform(0.25, 0.45), *col_u(5, 8),
                             twist=rng.normal(0, 0.35)), BROWN, jitter=0.15)
# flyaways: a few fine strands standing off the top and the edges
edge_w = np.clip(1 - (z - z_b) / 0.03, 0, 1) + top_w
for i in pick(scalp, (0.25 + edge_w) * dens_scalp, 0.025 * 0.002, 0.08):
    dirf, ln = scalp_dir(i)
    pts, nr, _ = grow(P[i], dirf, ln * rng.uniform(0.8, 1.3), 4, 0.002, rng.uniform(0.004, 0.006),
                      rng.normal(0, 0.6), CURL * 2.2, rng.uniform(0, 6.3))
    add("hair", "fly", *card(pts, nr, rng.uniform(0.0015, 0.0025), 0.5, *col_u(8, 10), twist=rng.normal(0, 0.8)),
        BROWN * 1.08, jitter=0.18)
# baby hairs along the hairline: short, fine, varied direction (forward/down/sideways)
for i in pick(baby, np.ones(len(P)), 0.005 * 0.0018, 0.6):
    sx = 1.0 if P[i, 0] > 0 else -1.0

    def dirf(p, n, sx=sx):
        return np.array([sx * 0.5, -0.6, -0.6])
    pts, nr, _ = grow(P[i], dirf, rng.uniform(0.003, 0.007), 3, 0.0003, 0.0012, rng.normal(0, 0.7), 0.6,
                      rng.uniform(0, 6.3))
    add("hair", "baby", *card(pts, nr, rng.uniform(0.0012, 0.002), 0.5, *col_u(8, 10)), BROWN * 1.12, jitter=0.15,
        root_dark=0.1)


# beard growth field: cheeks down toward the chin, chin down, under the jaw back toward the neck, neck down
def beard_dir(i):
    sx = 1.0 if P[i, 0] > 0 else -1.0
    under = float(np.clip((-PN[i, 2] - 0.25) / 0.4, 0, 1))
    neck = float(np.clip((chin_c[2] - 0.012 - P[i, 2]) / 0.015, 0, 1))

    sbt = float(sb_t[i]) if sb_band[i] else 1.0

    def dirf(p, n, sx=sx, under=under, neck=neck, sbt=sbt):
        if sbt < 1.0:   # sideburn: scalp flow (down, a little back) blending into the beard's
            d0 = np.array([0.0, 0.35, -1.0])
            d1 = np.array([0.0, -0.15, -1.0])
            return (1 - sbt) * d0 + sbt * d1
        # toward the chin on the lower cheeks, but straight down beside the mouth (tips never drift over the lips)
        inward = 0.22 * float(np.clip((abs(p[0]) - x_corner - 0.008) / 0.012, 0, 1))
        cheek = np.array([-sx * inward, -0.15, -1.0])
        d = (1 - under) * cheek + under * np.array([0.0, 1.0, -0.25])
        return (1 - neck) * d + neck * np.array([0.0, 0.1, -1.0])
    return dirf


grey_patch = lambda p: (p[2] < mouth_z - 0.014 and abs(p[0]) < 0.024
                        and math.sin(p[0] * 380) + math.sin(p[2] * 330 + 1) > 0.2)
for i in pick(beard, dens_beard, 0.007 * 0.0032, BEARD_LAYERS):   # one-segment cards: twice the count per triangle
    edge = float(dens_beard[i] < 0.6)
    ln = rng.uniform(0.005, 0.009) * (1 - 0.35 * edge)
    ang = rng.normal(0, 0.3)
    if ax[i] < x_corner + 0.012 and z[i] > mouth_z - 0.004:   # beside the mouth corner: tips stay above the opening
        ln, ang = min(ln, (z[i] - mouth_z - 0.004) / 0.95), ang * 0.3
        if ln < 0.002:
            continue
    pts, nr, tri = grow(P[i], beard_dir(i), ln, 1, 0.0003 + 0.0008 * (rng.random() < 0.5),
                        rng.uniform(0.0012, 0.0022), ang, 0.3 * (ln > 0.004), rng.uniform(0, 6.3))
    chin = z[i] < mouth_z - 0.012 and ax[i] < 0.03
    if SHELLS and (abs(PN[i, 1]) > 0.5 or rng.random() > SIL_KEEP):
        roots_by_kind.setdefault("beard", []).append([round(float(c_), 5) for c_ in P[i]])   # skin paint still uses them
        continue
    if grey_patch(P[i]):
        add("facial-hair", "beard", *card(pts, nr, rng.uniform(0.0028, 0.0038), 0.2, *col_u(13, 14)), WHITE,
            force_tri=tri, jitter=0.08, root_dark=0.15)
    elif not (chin and rng.random() > CHIN_KEEP):
        add("facial-hair", "beard", *card(pts, nr, rng.uniform(0.0028, 0.0038), 0.2, *col_u(*BEARD_COLS)), BEARD,
            force_tri=tri)
# single light-grey strands sprinkled through the chin patches
for i in ([] if SHELLS else pick(beard & (z < mouth_z - 0.012) & (ax < 0.028), dens_beard, 0.007 * 0.0015, 0.25)):
    if not grey_patch(P[i]) and rng.random() < 0.7:
        continue
    pts, nr, tri = grow(P[i], beard_dir(i), rng.uniform(0.005, 0.008), 2, 0.0008, 0.0022, rng.normal(0, 0.4), 0.4)
    add("facial-hair", "beard", *card(pts, nr, rng.uniform(0.0012, 0.0018), 0.4, *col_u(15, 16, 2, 4)), WHITE,
        force_tri=tri, jitter=0.05, root_dark=0.1)

mu_dens = np.ones(len(P))
if MU_SOFT > 0:   # thinner toward the mouth corners and the nose base: soft edges
    mu_dens = (np.clip((x_corner + 0.004 - ax) / MU_SOFT, 0.15, 1)
               * np.clip((L[2, 2] + 0.002 - z) / MU_SOFT, 0.15, 1))
mu_ids = pick(must, mu_dens, 0.007 * 0.0024, MOUSTACHE_LAYERS)
for i in mu_ids:
    sx = np.sign(P[i, 0]) if abs(P[i, 0]) > 0.002 else rng.choice([-1, 1])

    def dirf(p, n, sx=sx):
        return np.array([sx * 0.35 * min(1, abs(p[0]) / 0.008 + 0.3), -0.15, -1.0])
    room = P[i, 2] - (z_border(P[i, 0]) + TIP_CLEAR)
    ln = min(rng.uniform(0.006, 0.010), room / 0.95)
    if ln < 0.002:
        continue
    pts, nr, tri = grow(P[i], dirf, ln, 2, 0.0005 + 0.0007 * (rng.random() < 0.4), 0.0013, rng.normal(0, 0.18))
    if pts[-1, 2] < z_border(pts[-1, 0]) + TIP_CLEAR:
        continue
    add("facial-hair", "moustache", *card(pts, nr, rng.uniform(0.0022, 0.003), 0.4, *col_u(*MU_COLS)), MOUSTACHE,
        force_tri=tri)

inner_x = {1: abs(L[107, 0]), -1: abs(L[336, 0])}
outer_x = {1: abs(L[70, 0]), -1: abs(L[300, 0])}
for i in pick(brows, np.ones(len(P)), 0.0065 * 0.0016, 6.5):
    sx = 1 if P[i, 0] > 0 else -1
    t = (ax[i] - min(inner_x.values())) / (max(outer_x.values()) - min(inner_x.values()))

    def dirf(p, n, sx=sx, t=t):
        return np.array([sx * float(np.clip(t * 2.0, 0.3, 1.0)), 0.0, float(np.clip(1.0 - t * 2.0, 0.12, 1.0))])
    pts, nr, _ = grow(P[i], dirf, rng.uniform(0.004, 0.0075), 2, 0.0002, 0.0008, rng.normal(0, 0.22))
    add("facial-hair", "brows", *card(pts, nr, rng.uniform(0.0013, 0.0019), 0.4, *col_u(14, 15)), BROWN * 0.85)

# lashes (as head_a3_hair): visible lid margins found by rays from the front; rigid on the margin triangle
lash_info = {}
bpy.context.view_layer.update()


LID_LM = {"up": ([33, 246, 161, 160, 159, 158, 157, 173, 133], [263, 466, 388, 387, 386, 385, 384, 398, 362]),
          "low": ([33, 7, 163, 144, 145, 153, 154, 155, 133], [263, 249, 390, 373, 374, 380, 381, 382, 362])}


def lid_margins(eo, step=0.0002):
    """Per eye: upper and lower lid-margin polylines. x/z follow the fitted MediaPipe lid contours (the photo's lid
    edge; their raycast depth is unreliable at the opening), resampled densely; at each sample a front ray finds the
    lid's front edge (the first head hit in front of the eyeball, stepping away from the opening while the ray passes
    through it), so the roots sit on the margin itself. Blender frame: forward is -Y."""
    ec = np.array([(eo.matrix_world @ v_.co)[:] for v_ in eo.data.vertices])
    c = ec.mean(0)
    R = float(np.median(np.linalg.norm(ec - c, axis=1)))
    out = {}
    for nm_, (ia, ib) in LID_LM.items():
        ids = min((ia, ib), key=lambda q: abs(float(L[q, 0].mean()) - c[0]))
        xz = L[ids][:, [0, 2]]
        seg = np.linalg.norm(np.diff(xz, axis=0), axis=1)
        s_ = np.r_[0, np.cumsum(seg)]
        t = np.linspace(0, s_[-1], max(int(s_[-1] / 0.0004), 8))
        xz = np.stack([np.interp(t, s_, xz[:, 0]), np.interp(t, s_, xz[:, 1])], 1)
        sgn = 1 if nm_ == "up" else -1
        pts = []
        for x_, z_ in xz:
            for k in range(25):
                zz = z_ + sgn * k * step
                hh = bvh.ray_cast(Vector((x_, c[1] - 0.05, zz)), Vector((0, 1, 0)), 0.1)
                rr = R * R - (x_ - c[0]) ** 2 - (zz - c[2]) ** 2
                eye_y = c[1] - math.sqrt(rr) if rr > 0 else 1.0
                if hh[0] is not None and hh[0][1] < eye_y + 0.0005:
                    pts.append(np.array(hh[0][:]))
                    break
        out[nm_] = np.array(pts)
    return c, R, out


def resample(pts, step):
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.r_[0, np.cumsum(seg)]
    t = np.arange(step / 2, s[-1], step)
    return np.stack([np.interp(t, s, pts[:, k]) for k in range(3)], 1), t / s[-1]


if LASH_MARGIN:
    LC = np.array(LASH["colour"])
    for en in ("eye-L", "eye-R"):
        cen_e, R, marg = lid_margins(col.objects[en])
        for upper in (True, False):
            mp = marg["up" if upper else "low"]
            if len(mp) < 3:
                continue
            step = LASH["up_step" if upper else "low_step"]
            roots, fr = resample(mp, step)
            roots = roots + rng.normal(0, step * 0.15, roots.shape) * np.array([1, 0, 0])
            lash_info[f"{en}-{'up' if upper else 'low'}"] = len(roots)
            vz = 1 if upper else -1
            for j, r in enumerate(roots):
                edge = abs(2 * fr[j] - 1)                       # 0 mid-lid, 1 at the corners
                if not upper and (edge > 0.8 or rng.random() < 0.25):
                    continue
                # root: the anterior lid margin (a little forward/out of the eye-contact line), snapped to the lid
                # and tucked under its surface so the strand leaves the skin (no gap, no floating)
                rad = r - cen_e
                rad /= np.linalg.norm(rad)
                loc, nrm_s, tri_ = snap(r + np.array([0, LASH["out"], 0]))   # just behind the front edge, on the lid
                # staggered depth and height: the roots don't line up into one dark line along the lid
                p0 = loc - nrm_s * LASH["tuck"] * rng.uniform(0.4, 1.6) + np.array([0, 0, vz * rng.normal(0, 0.00012)])
                ln = LASH["up_len" if upper else "low_len"] * (1 - 0.5 * edge ** 2) * rng.uniform(0.85, 1.12)
                tq = roots[min(j + 1, len(roots) - 1)] - roots[max(j - 1, 0)]
                tq /= np.linalg.norm(tq) + 1e-12
                # out of the lid, then curling up (upper) / down (lower), fanning a little toward the corners
                fan = np.array([np.sign(rad[0]) * 0.25 * edge, 0, 0])
                if upper:
                    dirs = [np.array([0, -1.0, 0.25]) + rad * 0.35 + fan, np.array([0, -0.7, 0.8]) + fan,
                            np.array([0, -0.2, 1.0]) + fan * 1.5]
                else:   # mostly down along the lid: pointing at the camera they read as dots
                    dirs = [np.array([0, -0.55, -0.85]) + fan, np.array([0, -0.25, -1.0]) + fan,
                            np.array([0, 0.05, -1.0]) + fan * 1.5]
                pts = [p0]
                for k_, dk in enumerate(dirs):
                    pts.append(pts[-1] + dk / np.linalg.norm(dk) * ln * (0.4, 0.35, 0.25)[k_])
                pts = np.array(pts)
                nrm = np.cross(tq, dirs[0] / np.linalg.norm(dirs[0]))
                nrm = nrm * (1 if nrm[1] < 0 else -1)
                wd0 = LASH["up_width" if upper else "low_width"] * rng.uniform(0.8, 1.15)
                V = []
                for k, pk in enumerate(pts):
                    wd = wd0 * (1 - 0.45 * k / 3) / 2
                    V += [pk - tq * wd, pk + tq * wd]
                u0, u1, row = col_u(15, 16, 0, 2)
                UV = [(u, tile_v(row, f)) for f in (0, 1 / 3, 2 / 3, 1) for u in (u0, u1)]
                add("facial-hair", "lashes", V, UV, [nrm] * 8, [(0, 1, 3, 2), (2, 3, 5, 4), (4, 5, 7, 6)],
                    LC * (1.0 if upper else 1.25), force_tri=tri_, jitter=0.08, root_dark=LASH["root_dark"])
for en in (() if LASH_MARGIN else ("eye-L", "eye-R")):
    eo = col.objects[en]
    ec = np.array([(eo.matrix_world @ v_.co)[:] for v_ in eo.data.vertices])
    cen_e = ec.mean(0)
    R = float(np.linalg.norm(ec - cen_e, axis=1).mean())
    for upper in (True, False):
        roots, rtri = [], []
        for xc in np.arange(cen_e[0] - R, cen_e[0] + R, 0.0008):
            open_seen = False
            for dz in np.arange(0, R, 0.0002):
                zz = cen_e[2] + (dz if upper else -dz)
                hh = bvh.ray_cast(Vector((xc, cen_e[1] - 0.05, zz)), Vector((0, 1, 0)), 0.1)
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
            keep = np.arange(len(roots)) % 3 == 0
            roots, rtri = roots[keep], [t_ for t_, k in zip(rtri, keep) if k]
        for j, r in enumerate(roots):
            tq = roots[min(j + 1, len(roots) - 1)] - roots[max(j - 1, 0)]
            tq /= np.linalg.norm(tq) + 1e-12
            rad = r - cen_e
            rad /= np.linalg.norm(rad)
            edge = abs((r[0] - cen_e[0]) / R)
            ln = (0.0055 if upper else 0.0025) * (1 - 0.45 * edge ** 2)
            vz = 1 if upper else -1
            d1 = rad * 0.4 + np.array([0, -0.75, 0.5 * vz])
            d2 = rad * 0.2 + np.array([0, -0.3, 1.0 * vz])
            d1, d2 = d1 / np.linalg.norm(d1), d2 / np.linalg.norm(d2)
            p0 = r + np.array([0, -0.0002, 0.0002 if upper else -0.0002])
            pts = np.array([p0, p0 + d1 * ln / 2, p0 + d1 * ln / 2 + d2 * ln / 2])
            nrm = np.cross(tq, d1)
            nrm = nrm * (1 if nrm[1] < 0 else -1)
            V = []
            for k, pk in enumerate(pts):
                wd = 0.0021 * (1 - 0.3 * k / 2) / 2
                V += [pk - tq * wd, pk + tq * wd]
            u0, u1, row = col_u(15, 16, 0, 2)
            UV = [(u, tile_v(row, f)) for f in (0, 0.5, 1) for u in (u0, u1)]
            add("facial-hair", "lashes", V, UV, [nrm] * 6, [(0, 1, 3, 2), (2, 3, 5, 4)], np.array([0.02, 0.016, 0.014]),
                force_tri=rtri[j], jitter=0.0, root_dark=0.0)

# ---------------------------------------------------------------- beard shell attributes on the head (a8b)
shell_info = {}
if SHELLS:
    from mathutils.kdtree import KDTree
    bi = np.where(beard)[0]
    kd = KDTree(len(bi))
    for k_, i in enumerate(bi):
        kd.insert(Vector(P[i]), k_)
    kd.balance()
    kd_all = KDTree(len(P))
    for i in range(len(P)):
        kd_all.insert(Vector(P[i]), i)
    kd_all.balance()
    me_h = head.data
    nv = len(me_h.vertices)
    dens_v, grey_v, flow_v, scalp_v = np.zeros(nv), np.zeros(nv), np.zeros((nv, 3)), np.zeros(nv)
    hn = np.array([v_.normal[:] for v_ in me_h.vertices])
    si = np.where(scalp)[0]
    kd_s = KDTree(max(len(si), 1))
    for k_, i in enumerate(si):
        kd_s.insert(Vector(P[i]), k_)
    kd_s.balance()
    for vi in range(nv):
        pv = co[vi]
        if ear_kd is not None and near_ear(pv):
            continue
        near = kd_all.find_range(Vector(pv), 0.0025)
        if not near:
            continue
        ids = np.array([n_[1] for n_ in near])
        inb = beard[ids]
        dens_v[vi] = float((dens_beard[ids] * inb).sum() / len(ids))
        ds = float((dens_scalp[ids] * scalp[ids]).sum() / len(ids)) * SCALP_SHELL
        if ds > dens_v[vi] and ds > 0.02:   # scalp undercoat: flow from the scalp growth field
            dens_v[vi], scalp_v[vi] = ds, 1.0
            d = scalp_dir(si[kd_s.find(Vector(pv))[1]])[0](pv, hn[vi])
            d = d - hn[vi] * d.dot(hn[vi])
            flow_v[vi] = d / (np.linalg.norm(d) + 1e-9)
            continue
        if dens_v[vi] <= 0.02:
            dens_v[vi] = 0.0
            continue
        grey_v[vi] = float(np.mean([grey_patch(P[i]) for i in ids[inb]]))
        j = bi[kd.find(Vector(pv))[1]]
        d = beard_dir(j)(pv, hn[vi])
        d = d - hn[vi] * d.dot(hn[vi])
        flow_v[vi] = d / (np.linalg.norm(d) + 1e-9)
    fill_info = {}
    if CHIN_FILL > 0 or SIDEBURN:
        vz, vx = co[:, 2], np.abs(co[:, 0])
        vphi = np.degrees(np.abs(np.arctan2(co[:, 0], -(co[:, 1] - y_c))))
        z_neck_v = np.interp(vphi, [0, 40, 70, 92], [0.006, 0.02, 0.045, 0.07])
        lip_poly = inside(co[:, 0], vz, poly_x)
        chin_v = ((vx < 0.032) & (vz < L[17, 2] - 0.004) & (vz > z_neck_v - 0.004) & ~lip_poly & (vphi < 60)
                  & (scalp_v == 0))
        if ear_kd is not None:
            chin_v &= ~np.array([near_ear(c_) for c_ in co])
        before = dens_v[chin_v].copy()
        ramp = np.clip((vz - (z_neck_v - 0.004)) / 0.008, 0, 1)
        dens_v[chin_v] = np.maximum(dens_v[chin_v], CHIN_FILL * ramp[chin_v])
        # sideburn shells: density on the band's vertices from the band candidates
        sb_v = np.zeros(nv, bool)
        if SIDEBURN:
            si_ = np.where(sb_band)[0]
            if len(si_):
                kd_sb = KDTree(len(si_))
                for k_, i in enumerate(si_):
                    kd_sb.insert(Vector(P[i]), k_)
                kd_sb.balance()
                for vi in range(nv):
                    hit_ = kd_sb.find(Vector(co[vi]))
                    if hit_[2] < 0.002 and not (ear_kd is not None and near_ear(co[vi])):
                        sb_v[vi] = True
                        dens_v[vi] = max(dens_v[vi], float(dens_beard[si_[hit_[1]]]))
                        scalp_v[vi] = 0.0
        # fill holes: one smoothing pass over beard vertices (max of itself and the neighbour mean)
        bv = (dens_v > 0.02) & (scalp_v == 0)
        ed_ = np.array([e_.vertices[:] for e_ in me_h.edges])
        acc_, cnt_ = np.zeros(nv), np.zeros(nv)
        np.add.at(acc_, ed_[:, 0], dens_v[ed_[:, 1]] * bv[ed_[:, 1]])
        np.add.at(acc_, ed_[:, 1], dens_v[ed_[:, 0]] * bv[ed_[:, 0]])
        np.add.at(cnt_, ed_[:, 0], 1)
        np.add.at(cnt_, ed_[:, 1], 1)
        mean_ = acc_ / np.maximum(cnt_, 1)
        hole = (chin_v | sb_v) & (mean_ > dens_v)
        dens_v[hole] = mean_[hole]
        for vi in np.where((chin_v | sb_v) & (np.linalg.norm(flow_v, axis=1) < 0.5) & (dens_v > 0.02))[0]:
            j = bi[kd.find(Vector(co[vi]))[1]]
            d = beard_dir(j)(co[vi], hn[vi])
            d = d - hn[vi] * d.dot(hn[vi])
            flow_v[vi] = d / (np.linalg.norm(d) + 1e-9)
        grey_v = np.minimum(grey_v, GREY_MAX)
        fill_info = {"chin_verts": int(chin_v.sum()), "chin_dens_before_p10_p50": [round(float(np.percentile(before, q)), 2) for q in (10, 50)],
                     "chin_dens_after_p10_p50": [round(float(np.percentile(dens_v[chin_v], q)), 2) for q in (10, 50)],
                     "chin_holes_lt_0.3_before_after": [int((before < 0.3).sum()), int((dens_v[chin_v] < 0.3).sum())],
                     "sideburn_verts": int(sb_v.sum()), "sideburn_dens_p10_p50": [round(float(np.percentile(dens_v[sb_v], q)), 2) for q in (10, 50)] if sb_v.any() else None}
    attrs_ = [("_beard", dens_v, "FLOAT"), ("_beardgrey", grey_v, "FLOAT"), ("_beardflow", flow_v, "FLOAT_VECTOR")]
    if SHELL_LEN:
        sl = {"beard": 0.008, "edge": 0.35, "lip": 0.007, "sideburn": 0.75, **SHELL_LEN}
        dn = np.clip(dens_v, 0, 1)
        t_ = np.clip((dn - 0.1) / 0.75, 0, 1)
        len_v = sl["beard"] * (sl["edge"] + (1 - sl["edge"]) * t_ * t_ * (3 - 2 * t_))
        LIP_I = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 185, 40, 39, 37, 0, 267, 269, 270, 409]
        d_lip = np.min([np.linalg.norm(co - L[i], axis=1) for i in LIP_I if not np.isnan(L[i]).any()], 0)
        len_v *= np.clip(0.25 + 0.75 * (d_lip - 0.002) / max(sl["lip"], 1e-6), 0.25, 1.0)
        sbm = locals().get("sb_v")
        if sbm is not None and len(sbm) == nv:
            len_v[sbm] *= sl["sideburn"]
        len_v[scalp_v > 0] = 0.0045 * np.clip(dn[scalp_v > 0] / 0.7, 0, 1) ** 2 * (3 - 2 * np.clip(dn[scalp_v > 0] / 0.7, 0, 1))
        len_v[dens_v <= 0] = 0.0
        attrs_.append(("_beardlen", len_v, "FLOAT"))
        bvm = (dens_v > 0.5) & (scalp_v == 0)
        shell_info_len = {"beard_len_mm_p10_p50_p90": [round(float(np.percentile(len_v[bvm], q)) * 1000, 2) for q in (10, 50, 90)] if bvm.any() else None}
    else:
        shell_info_len = {}
    if SCALP_SHELL > 0:
        attrs_.append(("_shellscalp", scalp_v, "FLOAT"))
    for nm_, data, typ in attrs_:
        if nm_ in me_h.attributes:
            me_h.attributes.remove(me_h.attributes[nm_])
        at = me_h.attributes.new(nm_, typ, "POINT")
        at.data.foreach_set("vector" if typ == "FLOAT_VECTOR" else "value", data.ravel())
    shell_info = {"fill": fill_info, "sideburn": sb_info, "beard_verts": int(((dens_v > 0) & (scalp_v == 0)).sum()), "scalp_verts": int((scalp_v > 0).sum()),
                  "grey_verts": int((grey_v > 0.3).sum()), **shell_info_len}

# ---------------------------------------------------------------- material (shared)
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
bsdf.inputs["Roughness"].default_value = 0.7
nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
mat.surface_render_method = "DITHERED"
mat.use_backface_culling = False

# ---------------------------------------------------------------- meshes, bind + keys
for nm in ("hair", "facial-hair", "brows", "lashes"):
    old = col.objects.get(nm)
    if old is not None:
        od = old.data
        bpy.data.objects.remove(old, do_unlink=True)
        if od.users == 0:
            bpy.data.meshes.remove(od)


def bind_card_verts(cd):
    V = np.array(cd["V"])
    force = np.array(cd["force"])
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
    return binding


# drop facial-hair cards that show in the mouth opening when talking (jawOpen / viseme_aa / viseme_O at 0.5 and 1):
# a vertex inside the inner-lip contour seen from the front (contour vertices tracked through the key). (Strands seen
# 'in' the mouth at 3/4 views are far-cheek cards seen through the open back of the mouth interior: a head-mesh issue.)
INNER_LIP = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
lip_v = [int(np.argmin(np.linalg.norm(co - L[k], axis=1))) for k in INNER_LIP]
fh = meshes["facial-hair"]
fb = bind_card_verts(fh)
card_id = np.array(fh["card"])
bad = set()
hkb = head.data.shape_keys.key_blocks
buf = np.zeros(len(co) * 3)
for kname in ("jawOpen", "viseme_aa", "viseme_O"):
    for w_ in (0.5, 1.0):
        hkb[kname].data.foreach_get("co", buf)
        kc = co + w_ * (buf.reshape(-1, 3) - co)
        pv = g2["pose"](fb, kc, tris)
        lip3 = kc[lip_v]
        poly_k = lip3[:, [0, 2]]
        cen_k = poly_k.mean(0)
        poly_k = cen_k + (poly_k - cen_k) * 1.05
        ins = inside(pv[:, 0], pv[:, 2], poly_k)
        bad |= set(card_id[ins].tolist())
MU_CLEAR = globals().get("MU_CLEAR", 0.0)   # a7: drop moustache cards that come within this of the upper lip in any key
mu_clear_dropped = 0
if MU_CLEAR > 0:
    front_ = co[:, 1] < L[0, 1] + 0.008
    lipx, lipv = [], []
    for xc in np.arange(-x_corner + 0.002, x_corner - 0.002, 0.001):
        m = np.where(front_ & (np.abs(co[:, 0] - xc) < 0.0008) & (co[:, 2] < z_border(xc) + 0.0005) & (co[:, 2] > mouth_z - 0.0005))[0]
        if len(m):
            lipx.append(xc)
            lipv.append(int(m[np.argmin(co[m, 2])]))
    mu_v = np.where(np.array(fh["kind"]) == "moustache")[0]
    before = set(bad)
    for kb_k in hkb:
        kb_k.data.foreach_get("co", buf)
        kc = buf.reshape(-1, 3)
        pv = g2["pose"](fb, kc, tris)[mu_v]
        lz_x, lz_z = kc[lipv, 0], kc[lipv, 2]
        dxm = np.abs(pv[:, 0][:, None] - lz_x[None, :]) < 0.0005
        near = (dxm & ((pv[:, 2][:, None] - lz_z[None, :]) < MU_CLEAR)).any(1)
        bad |= set(card_id[mu_v[near]].tolist())
    mu_clear_dropped = len(bad - before)
if bad:
    keepv = ~np.isin(card_id, list(bad))
    remap = np.cumsum(keepv) - 1
    for key in ("V", "UV", "NR", "COL", "force", "kind", "card"):
        fh[key] = [x_ for x_, k_ in zip(fh[key], keepv) if k_]
    fh["F"] = [tuple(int(remap[j]) for j in f_) for f_ in fh["F"] if all(keepv[j] for j in f_)]
mouth_dropped = len(bad)

def transfer_region_keys(head, obj, binding, kinds, min_delta=5e-5, vert_min=2e-5):
    """As head_a3_common.transfer_keys, but each card region only takes the keys that move it (beard/moustache: not
    eye/brow keys; brows/lashes: eye/brow/cheek-squint/nose-sneer keys) and deltas under vert_min are exactly zero,
    so the GLB's sparse morph accessors stay small (owyn-9ah.23)."""
    me = obj.data
    if me.shape_keys:
        obj.shape_key_clear()
    kb_ = head.data.shape_keys.key_blocks
    n = len(head.data.vertices)
    b_ = np.zeros(n * 3)
    kb_[0].data.foreach_get("co", b_)
    base_pts = g2["pose"](binding, b_.reshape(-1, 3), tris)
    obj.shape_key_add(name="Basis", from_mix=False)
    upper = np.isin(kinds, ["brows", "lashes"])
    out = {}
    for k in kb_[1:]:
        k.data.foreach_get("co", b_)
        pts = g2["pose"](binding, b_.reshape(-1, 3), tris)
        face_up = k.name.startswith(("eye", "brow", "cheekSquint", "noseSneer"))
        allow = upper if face_up else ~upper
        if LASH_MARGIN:   # lashes follow every key that moves the lids (smiles raise the lower lid: owyn-9ah.35)
            allow = allow | (kinds == "lashes")
        if k.name.startswith(("cheekSquint", "noseSneer")):
            allow = np.ones(len(kinds), bool)
        d = np.linalg.norm(pts - base_pts, axis=1)
        keep = allow & (d >= vert_min)
        if not keep.any() or float(d[keep].max()) < min_delta:
            continue
        pts = np.where(keep[:, None], pts, base_pts)
        sk = obj.shape_key_add(name=k.name, from_mix=False)
        sk.data.foreach_set("co", pts.ravel())
        out[k.name] = round(float(d[keep].max()) * 1000, 2)
    return out


objs, moved, verts = {}, {}, {}
for nm, cd in meshes.items():
    me = bpy.data.meshes.new(f"{ASSET}-{nm}")
    V = np.array(cd["V"])
    me.from_pydata(V.tolist(), [], cd["F"])
    me.materials.append(mat)
    uv = me.uv_layers.new(name="UVMap")
    lv = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", lv)
    uv.data.foreach_set("uv", np.array(cd["UV"])[lv].ravel())
    ca = me.color_attributes.new("Color", "BYTE_COLOR", "POINT")
    ca.data.foreach_set("color", np.array(cd["COL"]).ravel())
    me.color_attributes.active_color = ca
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.normals_split_custom_set_from_vertices(np.array(cd["NR"]).tolist())
    ob = bpy.data.objects.new(nm, me)
    col.objects.link(ob)
    binding = bind_card_verts(cd)
    # scalp: only keys that move it visibly (brow raises reach the hairline); keeps the morph data small
    if nm == "facial-hair" and KEY_REGIONS:
        moved[nm] = transfer_region_keys(head, ob, binding, np.array(cd["kind"]))
    else:
        moved[nm] = g2["transfer_keys"](head, ob, binding, min_delta=3e-4 if nm == "hair" else 5e-5)
    objs[nm], verts[nm] = ob, V

# lip clearance per key (as head_a3_hair): moustache above the upper lip's stomion line, beard below the lower lip
fh = meshes["facial-hair"]
kind = np.array(fh["kind"])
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
ob = objs["facial-hair"]
for k in ob.data.shape_keys.key_blocks:
    cv = np.zeros(len(verts["facial-hair"]) * 3)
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
worst = {"moustache": sorted(((k, v_[0]) for k, v_ in clear.items()), key=lambda kv: kv[1])[:4],
         "beard": sorted(((k, v_[1]) for k, v_ in clear.items()), key=lambda kv: kv[1])[:4]}

os.makedirs(f"{SHARE}/source/{ASSET}", exist_ok=True)
json.dump(roots_by_kind, open(f"{SHARE}/source/{ASSET}/hair_roots.json", "w"))   # used by head_a3_skin.py
ear_check = None
if ear_kd is not None:   # no hair geometry (cards except brows/lashes) within EAR_CLEAR of an ear vertex
    ear_check = {nm: int(sum(near_ear(v_) for v_, k_ in zip(cd["V"], cd["kind"]) if k_ not in ("brows", "lashes")))
                 for nm, cd in meshes.items()}
    ear_check["dropped_cards"] = ear_dropped
    if SHELLS:
        ear_check["shell_verts"] = int(sum(1 for vi in np.where(dens_v > 0)[0] if near_ear(co[vi])))
    assert not any(v_ for k_, v_ in ear_check.items() if k_ != "dropped_cards"), ear_check
result = {"ear_check": ear_check, "shells": shell_info, "mouth_dropped_cards": mouth_dropped, "mu_clear_dropped": mu_clear_dropped, "tris": {nm: sum(len(f_) - 2 for f_ in cd["F"]) for nm, cd in meshes.items()},
          "verts": {nm: len(cd["V"]) for nm, cd in meshes.items()}, "cards": ncards,
          "keys": {nm: len(m_) for nm, m_ in moved.items()}, "lip_margin_mm_worst": worst, "lash_roots": lash_info,
          "hairline_z0": round(float(np.interp(0, bins, top_at) + 0.003 - brow_z) * HL_RATIO + brow_z, 4),
          "frame": {"eye_z": round(eye_z, 4), "brow_z": round(brow_z, 4), "mouth_z": round(mouth_z, 4)}}
