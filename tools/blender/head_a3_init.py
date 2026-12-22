"""head-owyn-a3 step 0: copy head-owyn-a2 from source/head-owyn-a2.blend into scene "owyn-head-a3", a3-prefixed.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a3_init.py").read(), g)
a3 = a2 + hazel irises with a cornea (head_a3_eyes) + hair cards bound to the head (head_a3_hair) + stubble and
scalp shading in the skin texture (head_a3_skin). Build order (docs/art/pipeline.md):
head_a3_init -> fit_hair.py (Mac, numbers only) -> head_a3_eyes -> head_a3_hair -> head_a3_skin -> export.
Removes a previous "head-owyn-a3" collection and unused a3-prefixed datablocks first.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC, ASSET, SCENE = "head-owyn-a2", "head-owyn-a3", "owyn-head-a3"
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
