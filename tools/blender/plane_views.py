"""Review screenshots of plane_pa32.py's model (owyn-wkk.24): clay and coloured, four views, into review/plane-pa32/.

Run on the art PC after plane_pa32.py, with SHARE in globals.
"""
import math

import bpy
from mathutils import Vector

out = f"{SHARE}/review/{globals().get('OUT', 'plane-pa32')}"  # noqa: F821
col = bpy.data.collections["plane-pa32"]
scene = bpy.data.scenes["plane-pa32"]

cam = bpy.data.objects.get("plane-cam")
if not cam:
    cam = bpy.data.objects.new("plane-cam", bpy.data.cameras.new("plane-cam"))
if cam.name not in scene.collection.objects:
    scene.collection.objects.link(cam)
scene.camera = cam
scene.render.resolution_x, scene.render.resolution_y = 1400, 800
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.render.engine = "BLENDER_WORKBENCH"
scene.view_settings.view_transform = "Standard"
sh = scene.display.shading
sh.light = "STUDIO"
sh.show_cavity = True
sh.cavity_type = "BOTH"
sh.show_shadows = False
sh.background_type = "VIEWPORT"
sh.background_color = (0.22, 0.24, 0.27)

VIEWS = {  # direction from the target to the camera, orthographic scale
    "left": ((1, 0, 0), 9.6),
    "right": ((-1, 0, 0), 9.6),
    "front": ((0, -1, 0), 10.8),
    "top": ((0, 0, 1), 18),
    "quarter": ((0.75, -1, 0.28), None),
    "rear-quarter": ((-0.8, 0.9, 0.35), None),
}
target = Vector((0, 0.6, 1.0))
done = []
for name, (d, scale) in VIEWS.items():
    d = Vector(d).normalized()
    cam.data.type = "ORTHO" if scale else "PERSP"
    if scale:
        cam.data.ortho_scale = scale
        cam.location = target + d * 30
    else:
        cam.data.lens = 70
        cam.location = target + d * 22
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    if name == "top":
        cam.rotation_euler = (0, 0, math.radians(90))
    for kind, colour in (("clay", "SINGLE"), ("colour", "MATERIAL")):
        sh.color_type = colour
        sh.single_color = (0.62, 0.6, 0.57)
        col.objects["shadow"].hide_render = True
        scene.view_layers[0].update()  # the scene is not the one on screen
        scene.render.filepath = f"{out}/{kind}-{name}.png"
        bpy.ops.render.render(write_still=True, scene=scene.name)
        done.append(f"{kind}-{name}")
result = {"written": done}
