"""head-owyn-a4 step 0: copy head-owyn-a2 from source/head-owyn-a2.blend into scene "owyn-head-a4", a4-prefixed.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a4_init.py").read(), g)
a4 = a3 with layered strand hair (owyn-9ah.19). head_a4_build.py runs everything; build order (each with g = {"SHARE": ..., "ASSET": "head-owyn-a4"};
docs/art/pipeline.md): head_a4_init -> head_a3_eyes -> head_a4_hairtex -> head_a4_hair -> head_a3_skin ->
head_a3_export (saves source/head-owyn-a4.blend).
Removes a previous "head-owyn-a4" collection and unused a4-prefixed datablocks first.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-a2")   # b1: the wrapped base (source/head-owyn-b1-base.blend)
ASSET = globals().get("ASSET", "head-owyn-a4")
SCENE = "owyn-head-" + ASSET.rsplit("-", 1)[-1]   # owyn-head-a4, owyn-head-a5, ...
OLD, NEW = SRC + "-", ASSET + "-"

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
seen = set()
for o in col.objects:
    o.name = o.name.split(".")[0]
    if o.type != "MESH":
        continue
    o.data.name = NEW + o.name
    for m in o.data.materials:
        if m and m not in seen:
            seen.add(m)
            m.name = NEW + (m.name[len(OLD):] if m.name.startswith(OLD) else m.name)
            if m.use_nodes:
                for n in m.node_tree.nodes:
                    if n.type == "TEX_IMAGE" and n.image and not n.image.name.startswith(NEW):
                        n.image.name = NEW + (n.image.name[len(OLD):] if n.image.name.startswith(OLD) else n.image.name)

result = {
    "objects": {o.name: {"type": o.type, "verts": len(o.data.vertices) if o.type == "MESH" else 0,
                         "keys": len(o.data.shape_keys.key_blocks) if o.type == "MESH" and o.data.shape_keys else 0,
                         "mats": [m.name for m in o.data.materials] if o.type == "MESH" else [],
                         "loc": [round(x, 4) for x in o.location], "parent": o.parent.name if o.parent else None}
                for o in col.objects},
    "images": [(i.name, tuple(i.size)) for i in bpy.data.images],
}
