"""Any template-based head + the lip-sync mouth keys (owyn-vwb.11): head-owyn-a10 (= a9 + keys), head-owyn-b3 (= b2 + keys).

g = {"SHARE": ..., "ASSET": "head-owyn-a10", "BUILD": "head_a9_build", "BASE_SRC": "head-owyn-a2"}
exec(open(f"{SHARE}/scripts/head_mouthkeys_build.py").read(), g)
b3: ASSET "head-owyn-b3", BUILD "head_b2_build", BASE_SRC "head-owyn-b2-base". Run in an empty Blender file.
1. BASE_SRC's collection -> <ASSET>-base, mouth_keys.py and mouth_parts.py (teeth, gums, tongue) on it, saved as source/<ASSET>-base.blend; the session is
   emptied again (the base's object names would collide with the build's).
2. BUILD with SRC = <ASSET>-base: hair cards, beard shells and the mouth bag are rebuilt against the new keys, so they
   follow them, and moustache cards that would touch the lip in any new key are dropped.
Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check (owyn-export).
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
BASE = ASSET + "-base"
assert not bpy.data.objects, "run in an empty Blender file"
steps = {}
for name, params in (("head_a4_init", {"SRC": BASE_SRC}), ("mouth_keys", {"MOUTH_KEYS": globals().get("MOUTH_KEYS", {})}),
                     ("mouth_parts", {"MOUTH_PARTS": globals().get("MOUTH_PARTS", {})})):
    g = {"SHARE": SHARE, "ASSET": BASE, **params}
    exec(open(f"{SHARE}/scripts/{name}.py").read(), g)
    steps[name] = g["result"]
bpy.data.libraries.write(f"{SHARE}/source/{BASE}.blend", {bpy.data.collections[BASE]}, compress=True)
sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
bpy.data.collections.remove(bpy.data.collections[BASE])
bpy.context.window.scene = next(x for x in bpy.data.scenes if x != sc)
bpy.data.scenes.remove(sc)
bpy.data.orphans_purge(do_recursive=True)
g = {"SHARE": SHARE, "ASSET": ASSET, "SRC": BASE, "SAVE": globals().get("SAVE", True)}
exec(open(f"{SHARE}/scripts/{BUILD}.py").read(), g)
steps[BUILD] = g["result"]
result = {"mouth_keys": steps["mouth_keys"], "mouth_parts": steps["mouth_parts"], "build": steps[BUILD]}
