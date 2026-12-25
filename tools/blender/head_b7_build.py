"""A finished head + the upper-face keys of face_keys.py (owyn-vwb.25): head-owyn-b7 (= b6, or b5 until it is out),
head-owyn-a12 (= a11).

g = {"SHARE": ..., "SRC": "head-owyn-b5", "ASSET": "head-owyn-b7"}
exec(open(f"{SHARE}/scripts/head_b7_build.py").read(), g)
Run in an empty Blender file. Only shape keys change (and the hair cards' copies of them): geometry at rest, textures, beard
attributes, eyes, teeth, tongue and every mouth and viseme key are SRC's. Exports and saves source/<ASSET>.blend; load an
empty file afterwards (the skin image is Owyn's face). Then on the Mac: art-glb.mjs fix -> gltf-transform optimize ->
art-glb.mjs check (owyn-export). When SRC gets a new version, run this again on it: nothing here depends on the textures.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b5")
ASSET = globals().get("ASSET", "head-owyn-b7")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "FACE_KEYS": globals().get("FACE_KEYS", {})}
exec(open(f"{SHARE}/scripts/face_keys.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"keys": g["result"], "export": x["result"]}
