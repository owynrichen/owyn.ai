"""Clay (single colour, no texture) orbit shots of a collection for review: front, 3/4, side, below, plus optional keys.

g = {"SHARE": ..., "COL": "head-owyn-b1-base", "OUT": "review/head-owyn-b1/wrap", "KEYS": ["jawOpen"]}
exec(open(f"{SHARE}/scripts/head_b1_clay.py").read(), g)
Renders only the collection's meshes (others hidden from render while it runs); every material shows as one clay
colour (workbench SINGLE), so nothing photo- or scan-derived is visible. Hair meshes render as clay too.
"""
import math, os
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
COL = globals().get("COL", "head-owyn-b1-base")
OUT = globals().get("OUT", "review/head-owyn-b1/wrap")
KEYS = globals().get("KEYS", [])
RES = globals().get("RES", 640)
SHOTS = globals().get("SHOTS", [("front", 0, 0), ("q34", 35, 0), ("side", 90, 0), ("below", 20, -35), ("back34", 145, 10)])
sc = bpy.context.scene
col = bpy.data.collections[COL]
mine = {o for o in col.all_objects}
hidden = [o for o in sc.objects if o not in mine and not o.hide_render]
for o in hidden:
    o.hide_render = True
cam = bpy.data.objects.new("b1clay-cam", bpy.data.cameras.new("b1clay-cam"))
sc.collection.objects.link(cam)
cam.data.lens = 85
prev = (sc.camera, sc.render.engine, sc.render.resolution_x, sc.render.resolution_y, sc.render.filepath)
sc.camera = cam
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "SINGLE"
sc.display.shading.single_color = (0.75, 0.6, 0.52)
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.resolution_percentage = 100
os.makedirs(f"{SHARE}/{OUT}", exist_ok=True)
keyed = [o for o in col.objects if o.type == "MESH" and o.data.shape_keys]


def setkey(name):
    for o in keyed:
        for k in o.data.shape_keys.key_blocks[1:]:
            k.value = 1.0 if k.name == name else 0.0


def shot(path, yaw, pitch, dist=0.62, z=0.14):
    a, p = math.radians(yaw), math.radians(pitch)
    cam.location = (dist * math.sin(a) * math.cos(p), -dist * math.cos(a) * math.cos(p), z + dist * math.sin(p))
    cam.rotation_euler = (math.radians(90) - p, 0, a)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=sc.name)


files = []
try:
    setkey(None)
    for name, yaw, pitch in SHOTS:
        shot(f"{SHARE}/{OUT}/{name}.png", yaw, pitch)
        files.append(f"{OUT}/{name}.png")
    for kn in KEYS:
        setkey(kn)
        shot(f"{SHARE}/{OUT}/key_{kn}.png", 20, 0, dist=0.45, z=0.11)
        files.append(f"{OUT}/key_{kn}.png")
finally:
    setkey(None)
    sc.camera, sc.render.engine, sc.render.resolution_x, sc.render.resolution_y, sc.render.filepath = prev
    bpy.data.objects.remove(cam, do_unlink=True)
    for o in hidden:
        o.hide_render = False
result = {"files": files}
