"""head-owyn-b18 = head-owyn-b17 + eye_keys.py: lids that travel as far as his, shut lips that shut (owyn-9ah.145, .146).

g = {"SHARE": ..., "SRC": "head-owyn-b17", "ASSET": "head-owyn-b18"}          with "REST": {"eyes": 1} etc. for the options Owyn chooses from:
exec(open(f"{SHARE}/scripts/head_b18_build.py").read(), g)                     b18-eyes, b18-brows, b18-lips, b18-iris, and b18-all
Run in an empty Blender file, with expr_keys.py and eye_keys.py in scripts/. Textures and every key eye_keys.py doesn't name are SRC's. Exports and
saves source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac as for b17.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b17")
ASSET = globals().get("ASSET", "head-owyn-b18")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "REST": globals().get("REST", {}), "EYE_KEYS": globals().get("EYE_KEYS", {})}
exec(open(f"{SHARE}/scripts/eye_keys.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"keys": g["result"], "export": x["result"]}
