"""head-owyn-b20 = head-owyn-b19 + reach_keys.py: pucker, curled upper lip, wide eyes and ch/sh reach further (owyn-9ah.155).

g = {"SHARE": ..., "SRC": "head-owyn-b19", "ASSET": "head-owyn-b20"}
exec(open(f"{SHARE}/scripts/head_b20_build.py").read(), g)
Run in an empty Blender file, with expr_keys.py, eye_keys.py and reach_keys.py in scripts/. Textures, the face at rest and every other key are
SRC's. Exports and saves source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac as for b19.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b19")
ASSET = globals().get("ASSET", "head-owyn-b20")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "REACH_KEYS": globals().get("REACH_KEYS", {})}
exec(open(f"{SHARE}/scripts/reach_keys.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"keys": g["result"], "export": x["result"]}
