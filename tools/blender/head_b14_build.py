"""head-owyn-b14 = head-owyn-b13 + head_b14_nose.py (a narrower top, higher nostril rims, nostrils with real cavities) + the skin and
normal map of head_b14_texture.py (owyn-9ah.116).

g = {"SHARE": ...}
exec(open(f"{SHARE}/scripts/head_b14_build.py").read(), g)
Run in an empty Blender file, with head_b14_nose.py in scripts/ and skin-lines.png and normal.png in source/<ASSET>/. The nose moves the
head at rest and every key with it, so all keys move as in b13; the hair cards follow the skin under them. The mesh is only refined round
the openings, where Blender carries keys, UVs and the hair maps over to the new vertices. Exports and saves; load an empty file afterwards.
"""
import bmesh
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC, ASSET = "head-owyn-b13", globals().get("ASSET", "head-owyn-b14")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
bpy.context.view_layer.update()
obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
c3, nose = {}, {"__name__": "nose", "__file__": f"{SHARE}/scripts/head_b14_nose.py"}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), c3)
exec(open(f"{SHARE}/scripts/head_b14_nose.py").read(), nose)
nose["OPEN"].update(globals().get("OPEN", {}))            # head_b15_build.py: other openings


def co(data, n):
    c = np.zeros(n * 3)
    data.foreach_get("co", c)
    return c.reshape(-1, 3)


def shift(o, by):
    me = o.data
    me.vertices.foreach_set("co", (co(me.vertices, len(me.vertices)) + by).ravel())
    if me.shape_keys:
        for k in me.shape_keys.key_blocks:
            k.data.foreach_set("co", (co(k.data, len(me.vertices)) + by).ravel())
    me.update()


head = obj["head"]
me = head.data
rest = lambda: co(me.shape_keys.key_blocks[0].data, len(me.vertices))
eyes = []
for n in ("eye-L", "eye-R"):
    v = co(obj[n].data.vertices, len(obj[n].data.vertices))
    m = np.array(head.matrix_world.inverted() @ obj[n].matrix_world)
    eyes.append((v @ m[:3, :3].T + m[:3, 3]).mean(0))
mid, unit = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60


def face(p):   # Blender (x, y back, z up) -> face mm (x, up, forward)
    q = (p - mid) / unit
    return np.c_[q[:, 0], q[:, 2], -q[:, 1]]


back = lambda d: np.c_[d[:, 0], -d[:, 2], d[:, 1]] * unit

base = rest()
_, tris = c3["tri_data"](me, base)
by = back(nose["move"](face(base)))
by[np.linalg.norm(by, axis=1) < 1e-5 * unit] = 0
for part in ("facial-hair", "hair"):
    o = obj.get(part)
    if o:
        P = co(o.data.shape_keys.key_blocks[0].data if o.data.shape_keys else o.data.vertices, len(o.data.vertices))
        bound = c3["bind"](P, base, tris)
        shift(o, c3["pose"](bound, base + by, tris) - c3["pose"](bound, base, tris))
shift(head, by)

# ---- finer triangles round the openings
before = len(me.vertices)
for _ in range(5):
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    p = face(np.array([v.co[:] for v in bm.verts]))
    r = nose["opening"](p)
    long_ = [e for e in bm.edges if min(r[e.verts[0].index], r[e.verts[1].index]) < 1.2 and np.linalg.norm(p[e.verts[0].index] - p[e.verts[1].index]) > nose["EDGE"]]
    if long_:
        n0 = len(bm.verts)
        bmesh.ops.subdivide_edges(bm, edges=long_, cuts=1)
        bm.verts.index_update()
        assert np.allclose(face(np.array([v.co[:] for v in bm.verts][:n0])), p), "new vertices come last"
        # only the faces it cut: the head's other quads keep their shape, or its shading and its hair would change everywhere
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3 and any(v.index >= n0 for v in f.verts)])
        bm.to_mesh(me)
    bm.free()
    if not long_:
        break
me.update()
assert sum(len(f.vertices) == 4 for f in me.polygons) > 4000, "the head lost its quads"

# ---- the cavities; "down" from the surface around, seams counted once
p = face(rest())
me.calc_loop_triangles()
t = np.array([x.vertices[:] for x in me.loop_triangles])
key = np.unique(np.round(p, 3), axis=0, return_inverse=True)[1].ravel()
fn = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
N = np.zeros((key.max() + 1, 3))
for i in range(3):
    np.add.at(N, key[t[:, i]], fn)
near = np.flatnonzero(nose["opening"](p) < 2)
n = N[key] / np.maximum(np.linalg.norm(N[key], axis=1, keepdims=True), 1e-12)
down = np.zeros(len(p))
for i in near:                                              # evened out over 1.5 mm, so the wall doesn't step
    w = np.exp(-((p[near] - p[i]) ** 2).sum(1) / (2 * 1.5 ** 2))
    down[i] = -(n[near] * w[:, None]).sum(0)[1] / w.sum()
deep = nose["cavity"](p, down)
shift(head, back(deep))
a = me.attributes.new("_hollow", "FLOAT", "POINT")          # for the client: no light gets in there (src/skin.ts)
a.data.foreach_set("value", nose["hollow"](p, down).astype(np.float32))

# ---- skin and normal map; new images: a re-packed one can export its old pixels
tree = head.active_material.node_tree
for node in [n for n in tree.nodes if n.type == "TEX_IMAGE" and n.image]:
    kind = "normal" if "normal" in node.image.name else "skin-lines"
    old = node.image
    img = bpy.data.images.load(f"{SHARE}/source/{ASSET}/{kind}.png")
    img.colorspace_settings.name = old.colorspace_settings.name
    img.pack()
    node.image = img
    bpy.data.images.remove(old)
    img.name = f"{ASSET}-skin" + ("-normal" if kind == "normal" else "")

x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"nose_mm": round(float(np.linalg.norm(by, axis=1).max() / unit), 2), "cavity_mm": round(float(np.linalg.norm(deep, axis=1).max()), 2),
          "vertices": [before, len(me.vertices)], "images": [i.name for i in bpy.data.images if i.name.startswith(ASSET)], "export": x["result"]}
