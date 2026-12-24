"""head-owyn-b5: head-owyn-b4 with the skin of head_b5_texture.py (owyn-9ah.64).

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_b5_build.py").read(), g)
Run in an empty Blender file, after head_b5_texture.py has written source/<ASSET>/skin.png on the Mac. Only the skin image
changes: geometry, keys, hair, beard attributes, eyes, teeth and tongue are SRC's. The head has no normal, roughness or
scattering maps to rebuild: the client derives them from the mesh and a tile (src/skin.ts). Exports and saves
source/<ASSET>.blend; load an empty file afterwards (the image is Owyn's face). Then on the Mac: art-glb.mjs fix ->
gltf-transform optimize -> art-glb.mjs check (owyn-export).
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b4")
ASSET = globals().get("ASSET", "head-owyn-b5")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
mat = bpy.data.collections[ASSET].objects["head"].active_material
node = [n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image][0]
old = node.image
img = bpy.data.images.load(f"{SHARE}/source/{ASSET}/skin.png")   # a new image: a re-packed one can export its old pixels
assert tuple(img.size) == tuple(old.size)
img.pack()
node.image = img
bpy.data.images.remove(old)
img.name = f"{ASSET}-skin"
g = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), g)
result = {"image": img.name, "size": list(img.size), "export": g["result"]}
