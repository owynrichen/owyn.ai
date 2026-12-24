"""head-owyn-b1 base: wrap + scan texture + clay front view for landmarks, saved as source/<BASE>.blend.

g = {"SHARE": ..., "ASSET": "head-owyn-b1"}; exec(open(f"{SHARE}/scripts/head_b1_base.py").read(), g)
Order (docs/art/pipeline.md § head-owyn-b1): head_b1_scan -> (Mac) scan_landmarks -> head_b1_align (repeat scan render +
landmarks + align once the first alignment exists, for frontal views) -> head_b1_base (this: head_b1_wrap ->
head_b1_texture [GPU] -> clay front view) -> (Mac) scan_landmarks fit2 -> head_b1_build.
Saves a copy (the open file is unchanged) with the scene `owyn-head-b1base`, collection <BASE> and the scan objects.
WRAP / TEXTURE dicts override the steps' parameters.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-b1")
BASE = globals().get("BASE", ASSET + "-base")
steps = {}
for name, params in (("head_b1_wrap", globals().get("WRAP", {})), ("head_b1_texture", globals().get("TEXTURE", {}))):
    g = {"SHARE": SHARE, "ASSET": ASSET, "BASE": BASE, **params}
    exec(open(f"{SHARE}/scripts/{name}.py").read(), g)
    steps[name] = g.get("result")
col = bpy.data.collections[BASE]
gv = {}
exec(open(f"{SHARE}/scripts/head_b1_views.py").read(), gv)
gv["render_views"](bpy.context.scene, [o for o in col.objects if o.type == "MESH"], (0.0, 0.0, 0.15), [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
                   0.32, 1024, f"{ASSET}/base_clay", SHARE, f"source/{ASSET}/base_views.json", 30.0)
for coll in (bpy.data.images, bpy.data.materials, bpy.data.meshes):
    for d in list(coll):
        if (d.name.startswith(BASE) or d.name.startswith("b1")) and d.users == 0:
            coll.remove(d)
bpy.ops.wm.save_as_mainfile(filepath=f"{SHARE}/source/{BASE}.blend", compress=True, copy=True)
result = {"steps": steps, "saved": f"source/{BASE}.blend"}
