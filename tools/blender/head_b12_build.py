"""head-owyn-b12 = head-owyn-b10's shape as it is + b11's lip keys (lip_keys.py) + a new skin image (owyn-vwb.37).

g = {"SHARE": ..., "SRC": "head-owyn-b10", "ASSET": "head-owyn-b12"}
exec(open(f"{SHARE}/scripts/head_b12_build.py").read(), g)
Run in an empty Blender file, after source/<ASSET>/skin-lines.png has been written on the Mac (docs/art/pipeline.md). None of
b11's relief: Owyn found its nose too wide at the top and the skin under the eyes puffy. Exports and saves source/<ASSET>.blend;
load an empty file afterwards (the skin image is Owyn's face). Then on the Mac: art-glb.mjs fix -> gltf-transform optimize ->
art-glb.mjs check (owyn-export).
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b10")
ASSET = globals().get("ASSET", "head-owyn-b12")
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

node = [n for n in obj["head"].active_material.node_tree.nodes if n.type == "TEX_IMAGE" and n.image][0]
old = node.image
img = bpy.data.images.load(f"{SHARE}/source/{ASSET}/skin-lines.png")   # a new image: a re-packed one can export its old pixels
assert tuple(img.size) == tuple(old.size)
img.pack()
node.image = img
bpy.data.images.remove(old)
img.name = f"{ASSET}-skin"

g = {"SHARE": SHARE, "ASSET": ASSET, "LIP_KEYS": globals().get("LIP_KEYS", {})}
exec(open(f"{SHARE}/scripts/lip_keys.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"image": img.name, "lips": g["result"], "export": x["result"]}
