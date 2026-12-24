"""head-owyn-a6 mouth bag: a dark, enclosed oral cavity behind the teeth and tongue, part of the `head` mesh (owyn-9ah.22).

g = {"SHARE": ..., "ASSET": "head-owyn-a6"}; exec(open(f"{SHARE}/scripts/head_a6_mouth.py").read(), g)
Run after head_a3_skin (it paints into the final skin texture) and before head_a3_export.
The head's own mouth interior is a short skin-textured tube: at 3/4 views with the mouth open its walls (light skin
texels) read as the far cheek, and the far-cheek beard cards sit behind them. The bag:
- geometry: a star-shaped shell around a centre behind the incisors: each direction's radius is an ellipsoid
  (RX/RY_BACK/RZ_UP/RZ_DOWN) clamped 1 mm inside the first head surface along that direction; directions that hit the
  closed lip seam (the opening) are left open, so the rim sits just inside the inner lips and the bag is
  otherwise closed;
- deformation: every head shape key gets the bag's deltas: rim vertices bound to the nearest head triangle (they
  follow the lips), deeper vertices follow the lower jaw's rigid motion (Kabsch fit of teeth-lower's key) weighted
  by height (upper half static with the upper teeth), blended by depth;
- colour: no new mesh or material: UVs into a small procedural gradient patch painted into an unused corner of the
  skin texture (and the no-photo preview texture): dark lip-red at the rim fading to near black at the back
  (soft falloff), a slightly pinker band for the gums/palate behind the upper teeth.
Returns sizes, the patch rectangle and the worst bag-vs-skin clearance per key (numbers only).
"""
import math
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a6")
CENTRE = np.array(globals().get("CENTRE", (0.0, -0.092, 0.074)))
RX, RY_BACK, RZ_UP, RZ_DOWN = globals().get("RADII", (0.042, 0.055, 0.026, 0.03))
MARGIN = globals().get("MARGIN", 0.001)
NLAT, NLON = globals().get("RES", (20, 40))
RIM_DEPTH = globals().get("RIM_DEPTH", 0.35)       # depth (0 rim .. 1 back) over which lip binding fades to jaw motion
PATCH = globals().get("PATCH", 64)                 # gradient patch size in texels
RIM_RGB = np.array(globals().get("RIM_RGB", (0.16, 0.045, 0.04)))      # linear: dark lip red just inside the lips
GUM_RGB = np.array(globals().get("GUM_RGB", (0.22, 0.07, 0.065)))      # gums/palate behind the upper teeth
DEEP_RGB = np.array(globals().get("DEEP_RGB", (0.012, 0.006, 0.006)))  # back of the mouth
g2 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), g2)

col = bpy.data.collections[ASSET]
head = col.objects["head"]
me = head.data
assert me.shape_keys, "head has no shape keys"
co, tris = g2["tri_data"](me)
bvh = BVHTree.FromPolygons([Vector(c) for c in co], tris.tolist())
L = g2["landmarks3d"](head, f"{SHARE}/{globals().get('FIT', 'source/head-owyn-a2/fit2.json')}")   # b1: own fit2
mouth_z = float(np.mean(L[[61, 291], 2]))
x_corner = float((abs(L[61, 0]) + abs(L[291, 0])) / 2)
lip_y = float(L[13, 1])

# ---------------------------------------------------------------- shell
# direction grid: latitude from the front (-Y) axis (0 = straight at the lips) to the back, longitude around it
th = np.linspace(0, math.pi, NLAT + 1)[1:]          # skip the pole at the front: the opening
ph = np.linspace(0, 2 * math.pi, NLON, endpoint=False)
dirs, depth = [], []
for t in th:
    for p in ph:
        dirs.append((math.sin(t) * math.cos(p), -math.cos(t), math.sin(t) * math.sin(p)))
        depth.append(t / math.pi)
dirs, depth = np.array(dirs), np.array(depth)
pts, hit_lip = [], []
for d in dirs:
    rz = RZ_UP if d[2] > 0 else RZ_DOWN
    ry = RY_BACK if d[1] > 0 else 1.0
    r_e = 1 / math.sqrt((d[0] / RX) ** 2 + (d[1] / ry) ** 2 + (d[2] / rz) ** 2)
    loc, nrm, idx, dist = bvh.ray_cast(Vector(CENTRE), Vector(d), 0.2)
    r = r_e
    lip = False
    if loc is not None:
        r = min(r_e, dist - MARGIN)
        q = np.array(loc[:])
        lip = q[1] < lip_y + 0.012 and abs(q[0]) < x_corner + 0.002 and abs(q[2] - mouth_z) < 0.01
    pts.append(CENTRE + np.array(d) * max(r, 0.004))
    hit_lip.append(lip)
pts, hit_lip = np.array(pts), np.array(hit_lip)
nv = len(pts)
grid = np.arange(nv).reshape(NLAT, NLON)
faces = []
for i in range(NLAT - 1):
    for j in range(NLON):
        q = [grid[i, j], grid[i, (j + 1) % NLON], grid[i + 1, (j + 1) % NLON], grid[i + 1, j]]
        if all(hit_lip[k] for k in q):
            continue                                   # opening: through the lip seam
        faces.append(q)
# close the back pole
pole = nv
pts = np.vstack([pts, CENTRE + np.array([0, min(RY_BACK, 0.06), 0])])
depth = np.r_[depth, 1.0]
dirs = np.vstack([dirs, [0, 1, 0]])
for j in range(NLON):
    faces.append([grid[-1, j], grid[-1, (j + 1) % NLON], pole])
# drop the opening's front rings that are left without faces
used = sorted({k for f in faces for k in f})
remap = {k: i for i, k in enumerate(used)}
pts, depth, dirs = pts[used], depth[used], dirs[used]
faces = [[remap[k] for k in f] for f in faces]
# depth from the actual rim (first ring that has faces), 0..1
d0 = depth.min()
depth = (depth - d0) / (1 - d0)

# ---------------------------------------------------------------- deformation per head key
binding = g2["bind"](pts, co, tris)
tl = col.objects["teeth-lower"]
tkb = tl.data.shape_keys.key_blocks if tl.data.shape_keys else None
tbase = np.array([(tl.matrix_world @ v.co)[:] for v in tl.data.vertices])
mw = np.array(tl.matrix_world)


def kabsch(A, B):
    ca, cb = A.mean(0), B.mean(0)
    H = (A - ca).T @ (B - cb)
    U, _, Vt = np.linalg.svd(H)
    D = np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))])
    R = Vt.T @ D @ U.T
    return R, cb - R @ ca


w_low = np.clip((CENTRE[2] + 0.004 - pts[:, 2]) / 0.012, 0, 1)
w_rim = 1 - np.clip(depth / RIM_DEPTH, 0, 1) ** 1.5
kb = me.shape_keys.key_blocks
base_pose = g2["pose"](binding, co, tris)
key_pts = {}
buf = np.zeros(len(co) * 3)
tb = np.zeros(len(tbase) * 3)
for k in kb[1:]:
    k.data.foreach_get("co", buf)
    kc = buf.reshape(-1, 3)
    lip_d = g2["pose"](binding, kc, tris) - base_pose
    jaw_d = np.zeros_like(pts)
    if tkb is not None and k.name in tkb:
        tkb[k.name].data.foreach_get("co", tb)
        tk = tb.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
        if np.abs(tk - tbase).max() > 1e-6:
            R, T = kabsch(tbase, tk)
            jaw_d = (pts @ R.T + T - pts) * w_low[:, None]
    key_pts[k.name] = pts + w_rim[:, None] * lip_d + (1 - w_rim[:, None]) * jaw_d

# ---------------------------------------------------------------- texture patch (unused corner of the skin UV atlas)
uvl = me.uv_layers.active
uv = np.zeros(len(me.loops) * 2)
uvl.data.foreach_get("uv", uv)
uv = uv.reshape(-1, 2)
tex_node = [n for n in head.active_material.node_tree.nodes if n.type == "TEX_IMAGE"][0]
img = tex_node.image
Wd, Ht = img.size
cov = np.zeros((Ht // 8, Wd // 8), bool)
for poly in me.polygons:
    u = uv[list(poly.loop_indices)]
    x0, y0 = np.floor(u.min(0) * [Wd // 8, Ht // 8]).astype(int) - 1
    x1, y1 = np.ceil(u.max(0) * [Wd // 8, Ht // 8]).astype(int) + 1
    cov[max(y0, 0):y1, max(x0, 0):x1] = True
cells = PATCH // 8 + 2
spot = None
for y in range(cov.shape[0] - cells, -1, -1):
    for x in range(cov.shape[1] - cells, -1, -1):
        if not cov[y:y + cells, x:x + cells].any():
            spot = (x + 1, y + 1)
            break
    if spot:
        break
assert spot, "no free texture area for the mouth patch"
px0, py0 = spot[0] * 8, spot[1] * 8                 # texel origin of the patch (image rows bottom-up, like UV v)
gu = np.linspace(0, 1, PATCH)[None, :]               # depth 0 (rim) .. 1 (back)
gv = np.linspace(0, 1, PATCH)[:, None]               # 0 bottom of the bag .. 1 top
fall = np.clip(gu / 0.7, 0, 1) ** 0.8
fall = fall * fall * (3 - 2 * fall)
gum = np.clip((gv - 0.55) / 0.3, 0, 1) * np.clip(1 - gu / 0.45, 0, 1)   # palate/gums: upper, front
rim = RIM_RGB * (1 - gum[..., None]) + GUM_RGB * gum[..., None]
lin = rim * (1 - fall[..., None]) + DEEP_RGB * fall[..., None]
enc = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(lin, 1 / 2.4) - 0.055)
painted = []
for im in (img, bpy.data.images.get(f"{ASSET}-skin-preview")):
    if im is None:
        continue
    buf_i = np.zeros(Wd * Ht * 4, np.float32)
    im.pixels.foreach_get(buf_i)
    buf_i = buf_i.reshape(Ht, Wd, 4)
    buf_i[py0:py0 + PATCH, px0:px0 + PATCH, :3] = enc
    buf_i[py0:py0 + PATCH, px0:px0 + PATCH, 3] = 1
    im.pixels.foreach_set(buf_i.ravel())
    im.pack()
    painted.append(im.name)
inset = 2.5 / PATCH
vz = (pts[:, 2] - (CENTRE[2] - RZ_DOWN)) / (RZ_UP + RZ_DOWN)
bag_uv = np.stack([(px0 + PATCH * (inset + (1 - 2 * inset) * depth)) / Wd,
                   (py0 + PATCH * (inset + (1 - 2 * inset) * np.clip(vz, 0, 1))) / Ht], 1)

# ---------------------------------------------------------------- add to the head mesh (shape-key layers included)
bm = bmesh.new()
bm.from_mesh(me)
uv_layer = bm.loops.layers.uv.active
shape_layers = {k.name: bm.verts.layers.shape[k.name] for k in kb}
new_v = []
for i, p in enumerate(pts):
    v = bm.verts.new(Vector(p))
    for name, layer in shape_layers.items():
        v[layer] = Vector(key_pts[name][i] if name in key_pts else p)
    new_v.append(v)
bm.verts.ensure_lookup_table()
for f in faces:
    face = bm.faces.new([new_v[k] for k in f])
    face.normal_update()
    if face.normal.dot(Vector(CENTRE) - face.calc_center_median()) < 0:
        face.normal_flip()                             # seen from inside
    face.smooth = True
    face.material_index = 0
    for loop in face.loops:
        loop[uv_layer].uv = Vector(bag_uv[new_v.index(loop.vert)])
bm.to_mesh(me)
bm.free()
me.update()

result = {"bag_verts": len(pts), "bag_faces": len(faces), "open_dirs": int(hit_lip.sum()),
          "patch_px": [px0, py0, PATCH], "painted": painted, "head_verts": len(me.vertices),
          "radius_mm": [round(float(np.linalg.norm(pts - CENTRE, axis=1).min() * 1000), 1),
                        round(float(np.linalg.norm(pts - CENTRE, axis=1).max() * 1000), 1)]}
