"""head-owyn-a3 clay review renders (Workbench, flat object colours, no textures: safe to view).

g = {"SHARE": ..., "ASSET": "head-owyn-a3", "SHOTS": [(name, {key: value}, view), ...]}
exec(open(f"{SHARE}/scripts/head_a3_clay.py").read(), g)
view: "front" | "mouth" | "eyeL" | "left34" | "right34" | "side" | "top" | "back". Writes review/<ASSET>/clay_<name>.png.
Hair cards render as solid dark ribbons (no alpha), skin as clay.
"""
import math
import bpy
from mathutils import Vector

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a3")
SHOTS = globals().get("SHOTS", [("front", {}, "front")])
RES = globals().get("RES", 900)
col = bpy.data.collections[ASSET]
sc = bpy.context.scene
for c in sc.collection.children:
    bpy.context.view_layer.layer_collection.children[c.name].exclude = c.name != ASSET

VIEWS = {  # target, distance, azimuth deg (0 = front), elevation deg, lens mm
    "front": ((0, -0.08, 0.13), 0.75, 0, 3, 85), "mouth": ((0, -0.12, 0.075), 0.22, 0, 0, 85),
    "eyeL": ((0.029, -0.11, 0.142), 0.12, 0, 0, 85), "left34": ((0, -0.06, 0.13), 0.75, 40, 3, 85),
    "right34": ((0, -0.06, 0.13), 0.75, -40, 3, 85), "side": ((0, -0.03, 0.13), 0.8, 90, 0, 85),
    "top": ((0, -0.03, 0.2), 0.75, 0, 55, 85), "back": ((0, -0.03, 0.13), 0.75, 180, 5, 85),
    "mouth34": ((0, -0.11, 0.075), 0.28, 35, 5, 85),
}
cd = bpy.data.cameras.get(f"{ASSET}-clay") or bpy.data.cameras.new(f"{ASSET}-clay")
cam = bpy.data.objects.get(f"{ASSET}-clay") or bpy.data.objects.new(f"{ASSET}-clay", cd)
if cam.name not in sc.collection.objects:
    sc.collection.objects.link(cam)
sc.camera = cam
sc.render.engine = "BLENDER_WORKBENCH"
sh = sc.display.shading
sh.light, sh.color_type = "STUDIO", "OBJECT"
sh.show_cavity = False
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.film_transparent = False
colors = {"head": (0.72, 0.66, 0.6, 1), "hair": (0.18, 0.13, 0.1, 1), "eye-L": (0.9, 0.9, 0.9, 1),
          "eye-R": (0.9, 0.9, 0.9, 1)}
for o in col.objects:
    o.color = colors.get(o.name, (0.85, 0.8, 0.75, 1))
keyed = [o for o in col.objects if o.type == "MESH" and o.data.shape_keys]
out = []
for name, keys, view in SHOTS:
    for o in keyed:
        for kb in o.data.shape_keys.key_blocks[1:]:
            kb.value = keys.get(kb.name, 0.0)
    tgt, dist, az, el, lens = VIEWS[view]
    a, e = math.radians(az), math.radians(el)
    d = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
    cam.location = Vector(tgt) + d * dist
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    cd.lens = lens
    sc.render.filepath = f"{SHARE}/review/{ASSET}/clay_{name}.png"
    bpy.ops.render.render(write_still=True)
    out.append(sc.render.filepath)
for o in keyed:
    for kb in o.data.shape_keys.key_blocks[1:]:
        kb.value = 0.0
result = {"written": out}
