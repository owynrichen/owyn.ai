"""A finished head + individual teeth, gums and a new tongue (owyn-9ah.57): head-owyn-a11 (= a10), head-owyn-b4 (= b3).

g = {"SHARE": ..., "SRC": "head-owyn-a10", "ASSET": "head-owyn-a11"}
exec(open(f"{SHARE}/scripts/head_mouthparts_build.py").read(), g)
b4: SRC head-owyn-b3 and MOUTH_PARTS {"UPPER_LIFT": 0.3} (at 0.35 one CH/SH in the eval shows just under 1.5 mm of teeth).
Run in an empty Blender file. Only teeth-upper, teeth-lower and tongue change (mouth_parts.py); skin, hair, eyes and
every key of the head are SRC's. A new head gets the same parts from head_mouthkeys_build.py. Exports and saves
source/<ASSET>.blend; load an empty file afterwards. Then on the Mac: art-glb.mjs fix -> gltf-transform optimize ->
art-glb.mjs check (owyn-export).
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
    dst.images = [n for n in src.images if n == f"{SRC}-skin-preview"]   # not used by any object
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "MOUTH_PARTS": globals().get("MOUTH_PARTS", {})}
exec(open(f"{SHARE}/scripts/mouth_parts.py").read(), g)
parts = g["result"]
g = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), g)
result = {"parts": parts, "export": g["result"]}
