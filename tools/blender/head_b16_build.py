"""head-owyn-b16 = head-owyn-b15 + the expression keys of expr_keys.py (owyn-9ah.138).

g = {"SHARE": ..., "SRC": "head-owyn-b15", "ASSET": "head-owyn-b16"}
exec(open(f"{SHARE}/scripts/head_b16_build.py").read(), g)
Run in an empty Blender file, with expr_keys.py in scripts/ and own.npz (tools/mirror/depth_fit.py: his own movements, so it stays on
the share) in source/<ASSET>/. The face at rest, textures, eyes, hair and every key expr_keys.py doesn't name are SRC's. Exports and saves
source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac: art-glb.mjs fix -> gltf-transform
optimize -> texture.py -> art-glb.mjs check (owyn-export).
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b15")
ASSET = globals().get("ASSET", "head-owyn-b16")
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
g = {"SHARE": SHARE, "ASSET": ASSET, "OWN": globals().get("OWN", f"{SHARE}/source/{ASSET}/own.npz"), "EXPR_KEYS": globals().get("EXPR_KEYS", {})}
exec(open(f"{SHARE}/scripts/expr_keys.py").read(), g)
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
result = {"keys": g["result"], "export": x["result"]}
