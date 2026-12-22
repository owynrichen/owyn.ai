"""Clay shape-key sweep for review: one Workbench render per key (head, teeth-lower, tongue in sync).

g = {"SHARE": ..., "ASSET": "head-owyn-a"}; exec(open(f"{SHARE}/scripts/head_a_sweep.py").read(), g)
Writes review/<asset>/keys/<key>.png plus neutral front/34/profile clay renders and textured renders
(review/<asset>/textured_*.png). Clay renders use a single colour so no photo-derived texture is shown.
"""
import math
import os
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a")
OUT = f"{SHARE}/review/{ASSET}"
os.makedirs(f"{OUT}/keys", exist_ok=True)
sc = bpy.context.scene
col = bpy.data.collections[ASSET]
meshes = [o for o in col.objects if o.type == "MESH" and o.data.shape_keys]

cam = bpy.data.objects.get(f"{ASSET}-cam")
if not cam:
    cam = bpy.data.objects.new(f"{ASSET}-cam", bpy.data.cameras.new(f"{ASSET}-cam"))
    sc.collection.objects.link(cam)
sc.camera = cam
cam.data.lens = 85
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.show_cavity = False
sc.render.resolution_x = sc.render.resolution_y = 512

def shot(path, yaw_deg, dist=0.75, z=0.13, color="SINGLE"):
    a = math.radians(yaw_deg)
    cam.location = (dist * math.sin(a), -dist * math.cos(a), z)
    cam.rotation_euler = (math.radians(90), 0, a)
    sc.display.shading.color_type = color
    sc.display.shading.single_color = (0.75, 0.6, 0.52)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)

def zero():
    for o in meshes:
        for k in o.data.shape_keys.key_blocks[1:]:
            k.value = 0.0

zero()
for name, yaw in (("front", 0), ("34-left", 35), ("34-right", -35), ("profile-left", 90)):
    shot(f"{OUT}/clay_{name}.png", yaw)
    shot(f"{OUT}/textured_{name}.png", yaw, color="TEXTURE")
names = [k.name for k in meshes[0].data.shape_keys.key_blocks[1:]]
for n in names:
    zero()
    for o in meshes:
        k = o.data.shape_keys.key_blocks.get(n)
        if k:
            k.value = 1.0
    shot(f"{OUT}/keys/{n}.png", 20, dist=0.5, z=0.085)
zero()
result = {"keys": len(names), "out": OUT}
