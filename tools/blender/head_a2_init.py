"""head-owyn-a2 step 0: copy head-owyn-a from source/head-owyn-a.blend into its own scene/collection, renamed.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a2_init.py").read(), g)
Removes a previous "owyn-head-a2" scene / "head-owyn-a2" collection (only datablocks with the a2 prefix) first.
Build order (docs/art/pipeline.md): head_a2_init -> head_a2_eyes -> head_a2_lids -> clay ortho render ->
fit_projection.py (Mac) -> head_a2_eyefit -> head_a2_lids -> clay ortho render -> fit_projection.py ->
head_a2_texture -> export.
"""
import math
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC, ASSET, SCENE, OLD = "head-owyn-a", "head-owyn-a2", "owyn-head-a2", "head-owyn-a-"
NEW = ASSET + "-"

old_col = bpy.data.collections.get(ASSET)
if old_col:
    for o in list(old_col.objects):
        data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if isinstance(data, bpy.types.Mesh) and data.users == 0:
            bpy.data.meshes.remove(data)
    bpy.data.collections.remove(old_col)
for coll in (bpy.data.materials, bpy.data.images, bpy.data.meshes):
    for d in list(coll):
        if d.name.startswith(NEW) and d.users == 0:
            coll.remove(d)
win = bpy.context.window
sc = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
win.scene = sc
sc.unit_settings.system, sc.unit_settings.scale_length = "METRIC", 1.0

with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
col = dst.collections[0]
col.name = ASSET
sc.collection.children.link(col)
for o in col.objects:
    if o.type == "MESH":
        for m in o.data.materials:
            if m and m.name.startswith(OLD):
                m.name = NEW + m.name[len(OLD):]
        o.data.name = NEW + o.name.split(".")[0]
for m in bpy.data.materials:
    if m.name.startswith(NEW) and m.use_nodes:
        for n in m.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image and n.image.name.startswith(OLD):
                n.image.name = NEW + n.image.name[len(OLD):]

for name, kind in ((f"{ASSET}-cam", "PERSP"), (f"{ASSET}-ortho", "ORTHO")):
    cd = bpy.data.cameras.get(name) or bpy.data.cameras.new(name)
    cd.type = kind
    cam = bpy.data.objects.get(name) or bpy.data.objects.new(name, cd)
    if cam.name not in sc.collection.objects:
        sc.collection.objects.link(cam)
ortho = bpy.data.objects[f"{ASSET}-ortho"]
ortho.data.ortho_scale = 0.32
ortho.location, ortho.rotation_euler = (0, -1, 0.15), (math.pi / 2, 0, 0)
result = {"objects": [o.name for o in col.objects]}
