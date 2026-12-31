"""head-owyn-b17 = head-owyn-b16 + grin_keys.py: the grin's and smirks' upper lip, the frown, the shut smile, the lower lid's roll (owyn-9ah.142).

g = {"SHARE": ..., "SRC": "head-owyn-b16", "ASSET": "head-owyn-b17"}
exec(open(f"{SHARE}/scripts/head_b17_build.py").read(), g)
Run in an empty Blender file, with expr_keys.py and grin_keys.py in scripts/. Textures, eyes, hair and every key grin_keys.py doesn't name are
SRC's. Exports and saves source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac as for b16.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b16")
ASSET = globals().get("ASSET", "head-owyn-b17")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "GRIN_KEYS": globals().get("GRIN_KEYS", {})}
exec(open(f"{SHARE}/scripts/grin_keys.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"keys": g["result"], "export": x["result"]}
