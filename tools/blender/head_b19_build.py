"""head-owyn-b19 = head-owyn-b18-all + rest_face.py: the mouth higher and flatter, his own bridge of the nose (owyn-9ah.152, .153).

g = {"SHARE": ..., "SRC": "head-owyn-b18-all", "ASSET": "head-owyn-b19"}      with "WANT": {"tip": 1} for the option b19-tip
exec(open(f"{SHARE}/scripts/head_b19_build.py").read(), g)
Run in an empty Blender file, with expr_keys.py and rest_face.py in scripts/. Textures and every key's movement are SRC's. Exports and saves
source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac as for b18.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b18-all")
ASSET = globals().get("ASSET", "head-owyn-b19")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "WANT": globals().get("WANT", {}), "REST_FACE": globals().get("REST_FACE", {})}
exec(open(f"{SHARE}/scripts/rest_face.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"face": g["result"], "export": x["result"]}
