"""head-owyn-b13 = head-owyn-b12 + a new nose (head_b13_nose.py) + a skin image and a normal map from all his photos and both
scans (head_b13_texture.py) (owyn-9ah.112).

g = {"SHARE": ..., "SRC": "head-owyn-b12", "ASSET": "head-owyn-b13"}
exec(open(f"{SHARE}/scripts/head_b13_build.py").read(), g)
Run in an empty Blender file, after nose.npz, skin-lines.png and normal.png are in source/<ASSET>/. The nose moves the head at
rest and every key with it (their deltas stay b12's, lip keys included), and the hair cards with the skin under them. Exports and
saves source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac: art-glb.mjs fix ->
gltf-transform optimize -> art-glb.mjs check (owyn-export).
"""
import bpy
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b12")
ASSET = globals().get("ASSET", "head-owyn-b13")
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
c3 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), c3)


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


# ---- the nose: the file has the export's vertices (split at UV seams), found again by their place
head = obj["head"]
base = co(head.data.shape_keys.key_blocks[0].data, len(head.data.vertices))
_, tris = c3["tri_data"](head.data, base)
f = np.load(f"{SHARE}/source/{ASSET}/nose.npz")
kd = KDTree(len(f["at"]))
for i, p in enumerate(f["at"]):
    kd.insert(Vector(p), i)
kd.balance()
near = [kd.find(Vector(p)) for p in base]
assert max(d for _, _, d in near) < 1e-5, "nose.npz was made from another head"
by = f["move"][[i for _, i, _ in near]]
for part in ("facial-hair", "hair"):
    o = obj.get(part)
    if o:
        P = co(o.data.shape_keys.key_blocks[0].data if o.data.shape_keys else o.data.vertices, len(o.data.vertices))
        bound = c3["bind"](P, base, tris)
        shift(o, c3["pose"](bound, base + by, tris) - c3["pose"](bound, base, tris))
shift(head, by)

# ---- skin and normal map; new images: a re-packed one can export its old pixels
tree = head.active_material.node_tree
node = [n for n in tree.nodes if n.type == "TEX_IMAGE" and n.image][0]
old = node.image
img = bpy.data.images.load(f"{SHARE}/source/{ASSET}/skin-lines.png")
assert tuple(img.size) == tuple(old.size)
img.pack()
node.image = img
bpy.data.images.remove(old)
img.name = f"{ASSET}-skin"
nrm = bpy.data.images.load(f"{SHARE}/source/{ASSET}/normal.png")
nrm.colorspace_settings.name = "Non-Color"
nrm.pack()
nrm.name = f"{ASSET}-skin-normal"
tex, bump = tree.nodes.new("ShaderNodeTexImage"), tree.nodes.new("ShaderNodeNormalMap")
tex.image = nrm
tree.links.new(tex.outputs["Color"], bump.inputs["Color"])
tree.links.new(bump.outputs["Normal"], [n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"][0].inputs["Normal"])

x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"nose_mm": round(float(np.linalg.norm(by, axis=1).max() * 1000), 2), "images": [img.name, nrm.name], "export": x["result"]}
