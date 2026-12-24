"""head-owyn-b1 step 3 (Track B): wrap the rigged template (head-owyn-a2: topology, 67 keys, eyes, teeth, tongue) onto
the aligned scan. Writes collection `<BASE>` (default head-owyn-b1-base) in scene `owyn-head-b1base`.

g = {"SHARE": ..., "ASSET": "head-owyn-b1"}; exec(open(f"{SHARE}/scripts/head_b1_wrap.py").read(), g)
Needs head_b1_scan.py (`b1scan-clean`) and head_b1_align.py (source/<ASSET>/align.json) first.
1. Load the template collection (source/head-owyn-a2.blend), datablocks prefixed `<BASE>-`. Removes an old <BASE> first.
2. Scan copy `b1scan-aligned` in the template frame (align.json similarity), then trimmed ICP (similarity, face and
   forehead skin only: no lids, lips, mouth, nostrils, ears, beard, hair or neck) from that start.
3. Non-rigid fit: per vertex the closest scan point (normals within ~60 deg, <= MAXD away), moved inward by the hair
   thickness HAIR_T where the template grows scalp hair and BEARD_T under the beard (weights from the a9 build's
   source/head-owyn-a9/hair_roots.json: the scan's hair/beard surface is not the skin), plus landmark pins (nose,
   mouth corners, chin, eye corners; only those the views agree on). Weights: lids/eye sockets, lips, mouth interior,
   nostrils and the neck under the jaw (the scan's neck is a hoodie) are 0, ears EAR_W; they follow the smooth field.
   The displacement field minimises sum w|u - d|^2 + LAM sum_edges |u_i - u_j|^2 (Jacobi), OUTER times.
4. Eyes, teeth and tongue translate with the field (mean displacement of the lid rings / lips). Lids re-cleared
   (head_a2_lids.py). Shape keys: each head key delta is rotated by the vertex's 1-ring rotation (Kabsch of the
   edge vectors, template -> wrapped), so expressions keep their local direction on the new surface.
Returns the alignment/ICP/fit errors (mm) and key checks; writes source/<ASSET>/wrap.json.
"""
import json, os
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-b1")
BASE = globals().get("BASE", ASSET + "-base")
TEMPLATE = globals().get("TEMPLATE", "head-owyn-a2")
ROOTS = globals().get("ROOTS", "head-owyn-a9")
HAIR_T = globals().get("HAIR_T", 0.004)     # scalp hair thickness on the scan (m)
BEARD_T = globals().get("BEARD_T", 0.003)   # beard thickness on the scan (m)
MAXD = globals().get("MAXD", 0.02)
EAR_W = globals().get("EAR_W", 0.35)
PIN_W = globals().get("PIN_W", 2.0)
LAM = globals().get("LAM", 1.0)
OUTER = globals().get("OUTER", 4)
ICP_IT = globals().get("ICP_IT", 25)
MOUTH_SOFT = globals().get("MOUTH_SOFT", 6)   # smoothing passes of the lip/mouth protection (wider blend band)
ROT_R = globals().get("ROT_R", 0.025)   # neighbourhood radius for the per-vertex key-delta rotation
SCENE = "owyn-head-b1base"
OLD, NEW = TEMPLATE + "-", BASE + "-"
EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]
PINS = [1, 4, 61, 291, 152, 33, 133, 362, 263, 0, 17]

g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)


def umeyama(src, dst):
    mu_s, mu_d = src.mean(0), dst.mean(0)
    a, b = src - mu_s, dst - mu_d
    U, D, Vt = np.linalg.svd(b.T @ a / len(src))
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1
    R = U @ S @ Vt
    s = np.trace(np.diag(D) @ S) / (a ** 2).sum(1).mean()
    return s, R, mu_d - s * R @ mu_s

# ---------------------------------------------------------------- 1. template copy
old_col = bpy.data.collections.get(BASE)
if old_col:
    for o in list(old_col.objects):
        data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if isinstance(data, bpy.types.Mesh) and data.users == 0:
            bpy.data.meshes.remove(data)
    bpy.data.collections.remove(old_col)
for o in list(bpy.data.objects):
    if o.name == "b1scan-aligned":
        m = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.meshes.remove(m)
for coll in (bpy.data.materials, bpy.data.images, bpy.data.meshes):
    for d in list(coll):
        if d.name.startswith(NEW) and d.users == 0:
            coll.remove(d)
sc = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
bpy.context.window.scene = sc
sc.unit_settings.system, sc.unit_settings.scale_length = "METRIC", 1.0
with bpy.data.libraries.load(f"{SHARE}/source/{TEMPLATE}.blend", link=False) as (src, dst):
    dst.collections = [TEMPLATE]
col = dst.collections[0]
col.name = BASE
sc.collection.children.link(col)
seen = set()
for o in col.objects:
    o.name = o.name.split(".")[0]
    if o.type != "MESH":
        continue
    o.data.name = NEW + o.name
    for m in o.data.materials:
        if m and m not in seen:
            seen.add(m)
            m.name = NEW + (m.name[len(OLD):] if m.name.startswith(OLD) else m.name).split(".")[0]
            if m.use_nodes:
                for n in m.node_tree.nodes:
                    if n.type == "TEX_IMAGE" and n.image and not n.image.name.startswith(NEW):
                        n.image.name = NEW + (n.image.name[len(OLD):] if n.image.name.startswith(OLD) else n.image.name)
head = g2["head_object"](col)
me = head.data
kb = me.shape_keys.key_blocks
nv = len(me.vertices)
co0 = np.zeros(nv * 3)
kb[0].data.foreach_get("co", co0)
co0 = co0.reshape(-1, 3)
_, tris = g2["tri_data"](me, co0)
T = np.array(json.load(open(f"{SHARE}/source/{ASSET}/template_lm.json"))["lm"], dtype=float)

# ---------------------------------------------------------------- vertex regions
def vgroup(name):
    gi = head.vertex_groups[name].index
    w = np.zeros(nv)
    for v in me.vertices:
        for g in v.groups:
            if g.group == gi:
                w[v.index] = g.weight
    return w


me.calc_normals_split() if hasattr(me, "calc_normals_split") else None
nrm0 = np.zeros(nv * 3)
me.vertices.foreach_get("normal", nrm0)
nrm0 = nrm0.reshape(-1, 3)
ears = vgroup("ears") > 0
lips = vgroup("lips") > 0
edges = np.array([e.vertices[:] for e in me.edges])


def dist_to(pts):
    pts = np.asarray(pts)
    pts = pts[np.isfinite(pts[:, 0])]
    return np.min(np.linalg.norm(co0[:, None, :] - pts[None, :, :], axis=2), axis=1)


lid_d = np.minimum(dist_to(T[EYE_R]), dist_to(T[EYE_L]))
eyes0 = {n: np.array([v.co[:] for v in col.objects[n].data.vertices]) for n in ("eye-L", "eye-R")}
eye_c = {n: c.mean(0) for n, c in eyes0.items()}
eye_d = np.minimum(*[np.linalg.norm(co0 - c, axis=1) for c in eye_c.values()])
mouth_c = np.nanmean(T[[13, 14, 61, 291]], 0)
lip_y = float(np.nanmean(T[[0, 17, 13, 14], 1]))
rel_m = co0 - mouth_c
mouth_in = (np.abs(rel_m[:, 0]) < 0.03) & (np.abs(rel_m[:, 2]) < 0.015) & (co0[:, 1] > lip_y + 0.002) & (nrm0[:, 1] > -0.3)
nose_base = np.nanmean(T[[2, 98, 327]], 0)
nostril = (np.linalg.norm(co0 - nose_base, axis=1) < 0.014) & ((nrm0[:, 2] < -0.3) | (nrm0[:, 1] > 0.2))
chin_z = float(T[152, 2])
jaw_y = float(np.nanmean(T[[172, 397], 1]))
neck = (co0[:, 2] < chin_z - 0.004) & ~((co0[:, 1] < jaw_y) & (co0[:, 2] > chin_z - 0.012))
eye_zone = (lid_d < 0.007) | (eye_d < 0.02)


def soft(mask, it=3):
    w = mask.astype(float)
    for _ in range(it):
        acc = np.zeros(nv)
        cnt = np.zeros(nv)
        np.add.at(acc, edges[:, 0], w[edges[:, 1]])
        np.add.at(acc, edges[:, 1], w[edges[:, 0]])
        np.add.at(cnt, edges[:, 0], 1)
        np.add.at(cnt, edges[:, 1], 1)
        w = 0.5 * w + 0.5 * acc / np.maximum(cnt, 1)
    return w


protect = np.maximum(soft(eye_zone | nostril | neck, 2), soft(lips | mouth_in, MOUTH_SOFT))
w_fit = np.clip(1 - 1.5 * protect, 0, 1) * np.where(ears, EAR_W, 1.0)
# hair / beard thickness from the a9 card roots (template geometry)
roots = json.load(open(f"{SHARE}/source/{ROOTS}/hair_roots.json"))


def root_field(pts, r=0.008):
    if not pts:
        return np.zeros(nv)
    from mathutils.kdtree import KDTree
    kd = KDTree(len(pts))
    for i, p in enumerate(pts):
        kd.insert(p, i)
    kd.balance()
    f = np.array([len(kd.find_range(c, r)) for c in co0], float)
    return np.clip(f / max(np.percentile(f[f > 0], 50), 1), 0, 1) if (f > 0).any() else f


f_scalp = soft(root_field(roots.get("scalp", [])) > 0.15, 3)
f_beard = soft(root_field(roots.get("beard", []) + roots.get("moustache", [])) > 0.15, 3)
offset = HAIR_T * f_scalp + BEARD_T * f_beard * (1 - f_scalp)

# ---------------------------------------------------------------- 2. aligned scan + ICP
al = json.load(open(f"{SHARE}/source/{ASSET}/align.json"))
s0, R0, t0 = al["s"], np.array(al["R"]), np.array(al["t"])
raw = bpy.data.objects["b1scan-clean"].data
sme = raw.copy()
sme.name = "b1scan-aligned"
M = np.eye(4)
M[:3, :3], M[:3, 3] = s0 * R0, t0
from mathutils import Matrix
sme.transform(Matrix(M.tolist()))
sob = bpy.data.objects.new("b1scan-aligned", sme)
sc.collection.objects.link(sob)
sob.hide_render = True
sco, stris = g2["tri_data"](sme)
icp_mask = (w_fit > 0.99) & ~ears & (f_scalp < 0.05) & (f_beard < 0.05) & (co0[:, 2] > chin_z) & (co0[:, 1] < jaw_y + 0.01)


def bvh_of(c):
    return BVHTree.FromPolygons([Vector(x) for x in c], stris.tolist())


bvh = bvh_of(sco)
src_pts = co0[icp_mask]
S_acc = np.eye(4)
icp_hist = []
for it in range(ICP_IT):
    q = np.array([bvh.find_nearest(Vector(p))[0][:] for p in src_pts])
    d = np.linalg.norm(q - src_pts, axis=1)
    keep = d <= np.percentile(d, 80)
    icp_hist.append(float(np.sqrt((d[keep] ** 2).mean()) * 1000))
    # move the scan onto the template: fit scan points q -> template points
    s, R, t = umeyama(q[keep], src_pts[keep])
    A = np.eye(4)
    A[:3, :3], A[:3, 3] = s * R, t
    sco = (s * (R @ sco.T)).T + t
    S_acc = A @ S_acc
    bvh = bvh_of(sco)
    if it > 3 and abs(icp_hist[-1] - icp_hist[-2]) < 0.01:
        break
sme.vertices.foreach_set("co", sco.ravel())
sme.update()
M_total = S_acc @ M
P_raw = np.array([(np.linalg.inv(R0) @ ((np.array(p) - t0) / s0)) if p is not None else [np.nan] * 3
                  for p in al["scan_lm"]], dtype=float)
lm_scan = (M_total[:3, :3] @ P_raw.T).T + M_total[:3, 3]
lm_err = np.linalg.norm(lm_scan - T, axis=1)
okl = np.array(al["ok"], bool) & np.isfinite(lm_err)

# ---------------------------------------------------------------- 3. non-rigid fit
pin_v = {}
for i in PINS:
    if okl[i]:
        pin_v[int(np.argmin(np.linalg.norm(co0 - T[i], axis=1)))] = lm_scan[i] - T[i]
cnt = np.zeros(nv)
np.add.at(cnt, edges[:, 0], 1)
np.add.at(cnt, edges[:, 1], 1)
u = np.zeros((nv, 3))
cur = co0.copy()
fit_hist = []
for outer in range(OUTER):
    _, nrm = None, None
    # normals of the current surface
    vn = np.zeros((nv, 3))
    a, b, c = cur[tris[:, 0]], cur[tris[:, 1]], cur[tris[:, 2]]
    fn = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(vn, tris[:, k], fn)
    vn /= np.linalg.norm(vn, axis=1, keepdims=True) + 1e-12
    d = np.zeros((nv, 3))
    w = np.zeros(nv)
    snrm_ok = np.zeros(nv, bool)
    for i in np.where(w_fit > 0)[0]:
        loc, n, _, dist = bvh.find_nearest(Vector(cur[i]), MAXD)
        if loc is None or Vector(vn[i]).dot(n) < 0.5:
            continue
        tgt = np.array(loc[:]) - np.array(n[:]) * offset[i]
        d[i] = tgt - co0[i]
        w[i] = w_fit[i]
        snrm_ok[i] = True
    for vi, dv in pin_v.items():
        d[vi] = (w[vi] * d[vi] + PIN_W * dv) / (w[vi] + PIN_W)
        w[vi] += PIN_W
    for _ in range(300):
        acc = np.zeros((nv, 3))
        np.add.at(acc, edges[:, 0], u[edges[:, 1]])
        np.add.at(acc, edges[:, 1], u[edges[:, 0]])
        u = (w[:, None] * d + LAM * acc) / (w[:, None] + LAM * cnt[:, None])
    cur = co0 + u
    res = np.linalg.norm(cur - (co0 + d), axis=1)[w_fit > 0.99]
    fit_hist.append(round(float(np.sqrt((res[snrm_ok[w_fit > 0.99]] ** 2).mean()) * 1000), 2))

# surface distance after the wrap (skin regions; hair/beard reported net of the offset)
dist = np.full(nv, np.nan)
for i in range(nv):
    loc, n, _, dd = bvh.find_nearest(Vector(cur[i]), 0.03)
    if loc is not None:
        dist[i] = dd - offset[i]
skin = (w_fit > 0.99) & np.isfinite(dist)


def stat(m):
    x = np.abs(dist[m & np.isfinite(dist)]) * 1000
    return {"n": int(len(x)), "rms": round(float(np.sqrt((x ** 2).mean())), 2), "p95": round(float(np.percentile(x, 95)), 2),
            "max": round(float(x.max()), 2)} if len(x) else None


fit_err = {"skin": stat(skin), "face_icp_region": stat(icp_mask), "scalp": stat(f_scalp > 0.5), "beard": stat(f_beard > 0.5),
           "ears": stat(ears)}
disp = np.linalg.norm(u, axis=1) * 1000

# ---------------------------------------------------------------- 4. parts, keys
def ring_mean(mask):
    return u[mask].mean(0)


moves = {}
for n in ("eye-L", "eye-R"):
    ring = np.linalg.norm(co0 - eye_c[n], axis=1) < 0.02
    moves[n] = ring_mean(ring & (lid_d < 0.008))
mt = ring_mean(lips | mouth_in)
moves["teeth-upper"] = moves["teeth-lower"] = moves["tongue"] = mt
for n, t in moves.items():
    o = col.objects[n]
    pm = o.data
    if pm.shape_keys:
        for k in pm.shape_keys.key_blocks:
            c = np.zeros(len(pm.vertices) * 3)
            k.data.foreach_get("co", c)
            k.data.foreach_set("co", (c.reshape(-1, 3) + t).ravel())
    c = np.zeros(len(pm.vertices) * 3)
    pm.vertices.foreach_get("co", c)
    pm.vertices.foreach_set("co", (c.reshape(-1, 3) + t).ravel())
    pm.update()

nbrs = [[] for _ in range(nv)]
for a_, b_ in edges:
    nbrs[a_].append(b_)
    nbrs[b_].append(a_)
from mathutils.kdtree import KDTree
kd0 = KDTree(nv)
for i, c in enumerate(co0):
    kd0.insert(c, i)
kd0.balance()
Rv = np.zeros((nv, 3, 3))
for i in range(nv):   # spatial (not 1-ring) neighbourhood: thin mouth/lid tubes don't flip their frames
    nb = [j for _, j, _ in kd0.find_range(co0[i], ROT_R)]
    if len(nb) < 6:
        Rv[i] = np.eye(3)
        continue
    E0 = co0[nb] - co0[i]
    E1 = cur[nb] - cur[i]
    U_, S_, Vt = np.linalg.svd(E0.T @ E1)
    D = np.eye(3)
    D[2, 2] = np.sign(np.linalg.det(Vt.T @ U_.T))
    Rv[i] = Vt.T @ D @ U_.T
ang = np.degrees(np.arccos(np.clip((np.trace(Rv, axis1=1, axis2=2) - 1) / 2, -1, 1)))
# lips/mouth and each lid zone turn as one piece (a varying rotation across the lip corners tears the open mouth)


def kabsch(idx):
    E0 = co0[idx] - co0[idx].mean(0)
    E1 = cur[idx] - cur[idx].mean(0)
    U_, S_, Vt = np.linalg.svd(E0.T @ E1)
    D = np.eye(3)
    D[2, 2] = np.sign(np.linalg.det(Vt.T @ U_.T))
    return Vt.T @ D @ U_.T


def quat(Rm):
    from mathutils import Matrix as Mx
    return Mx(Rm.tolist()).to_quaternion()


for zone in (soft(lips | mouth_in, 4), soft((lid_d < 0.007) & (co0[:, 0] > 0), 3), soft((lid_d < 0.007) & (co0[:, 0] < 0), 3)):
    core = np.where(zone > 0.5)[0]
    if not len(core):
        continue
    qz = quat(kabsch(core))
    for i in np.where(zone > 0.02)[0]:
        a_ = min(1.0, zone[i] * 2)
        Rv[i] = np.array(quat(Rv[i]).slerp(qz, a_).to_matrix())
buf = np.zeros(nv * 3)
key_chk = {}
for k in kb[1:]:
    k.data.foreach_get("co", buf)
    dlt = buf.reshape(-1, 3) - co0
    nd = np.einsum("nij,nj->ni", Rv, dlt)
    k.data.foreach_set("co", (cur + nd).ravel())
    key_chk[k.name] = round(float(np.linalg.norm(dlt, axis=1).max() * 1000), 2)
kb[0].data.foreach_set("co", cur.ravel())
me.vertices.foreach_set("co", cur.ravel())
me.update()
gl = {"ASSET": BASE}
exec(open(f"{SHARE}/scripts/head_a2_lids.py").read(), gl)

# lip checks per key: inner-lip gap (landmarks 13/14) template vs wrapped, and the min lip-to-teeth clearance
lm_v = {i: int(np.argmin(np.linalg.norm(co0 - T[i], axis=1))) for i in (13, 14)}
tu = np.array([v.co[:] for v in col.objects["teeth-upper"].data.vertices])
lipv = np.where(lips)[0]
gaps = {}
for kn in ("Basis", "mouthClose", "jawOpen", "viseme_PP", "viseme_aa", "viseme_FF", "mouthFunnel"):
    k = kb.get(kn)
    if k is None:
        continue
    k.data.foreach_get("co", buf)
    c1 = buf.reshape(-1, 3)
    c0 = co0 + np.einsum("nij,ni->nj", Rv, c1 - cur)   # template pose of this key (inverse rotation)
    clear = np.min(np.linalg.norm(c1[lipv][:, None, :] - tu[None, ::3, :], axis=2)) * 1000
    gaps[kn] = {"gap_tmpl": round(float(np.linalg.norm(c0[lm_v[13]] - c0[lm_v[14]]) * 1000), 2),
                "gap_b1": round(float(np.linalg.norm(c1[lm_v[13]] - c1[lm_v[14]]) * 1000), 2),
                "lip_teeth_min_mm": round(float(clear), 2)}

os.makedirs(f"{SHARE}/source/{ASSET}", exist_ok=True)
out = {"icp_rms_mm": [round(x, 2) for x in icp_hist], "icp_scale": round(float(np.cbrt(np.linalg.det(S_acc[:3, :3]))), 4),
       "total_scale_scan_to_template": round(float(np.cbrt(np.linalg.det(M_total[:3, :3]))), 4),
       "landmark_err_after_icp_mm": {"rigid_rms": round(float(np.sqrt(np.mean(lm_err[[i for i in al["rigid"]]] ** 2)) * 1000), 2),
                                     "all_ok_rms": round(float(np.sqrt(np.mean(lm_err[okl] ** 2)) * 1000), 2)},
       "pins": len(pin_v), "fit_rms_mm_per_outer": fit_hist, "fit_err_mm": fit_err,
       "disp_mm_p50_p95_max": [round(float(np.percentile(disp, p)), 2) for p in (50, 95, 100)],
       "frame_rot_deg_p95_max": [round(float(np.percentile(ang, 95)), 1), round(float(ang.max()), 1)],
       "part_moves_mm": {n: np.round(t * 1000, 2).tolist() for n, t in moves.items()},
       "inner_lip_gap_mm": gaps, "lids": gl.get("result"),
       "regions": {"protect": int((protect > 0.5).sum()), "scalp": int((f_scalp > 0.5).sum()), "beard": int((f_beard > 0.5).sum()),
                   "icp": int(icp_mask.sum()), "neck": int(neck.sum()), "mouth_in": int(mouth_in.sum()), "nostril": int(nostril.sum())},
       "M_scan_to_template": M_total.tolist()}
json.dump(out, open(f"{SHARE}/source/{ASSET}/wrap.json", "w"))
np.save if False else None
result = {k: v for k, v in out.items() if k != "M_scan_to_template"}
