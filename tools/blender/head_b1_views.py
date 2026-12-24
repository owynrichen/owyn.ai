"""head-owyn-b1 helper: clay ortho views of one mesh for MediaPipe (scan_landmarks.py). No side effects on exec.

render_views(sc, obj, center, basis, ortho, res, tag, out_json, yaw=30): the scene's other objects are hidden from
render while it runs; workbench single colour (no texture: these are safe to look at). basis is a 3x3 rotation whose
columns are the face frame in world space (x right of the image, -y toward the camera, z up): identity for the
template frame, align R^T for the raw scan. Views: front, yawL (+yaw about the frame's z), yawR (-yaw).
"""
import json, math
import bpy
import numpy as np
from mathutils import Matrix, Vector


def render_views(sc, obj, center, basis, ortho, res, tag, share, out_json, yaw=30.0):
    B = Matrix(np.asarray(basis).tolist())
    keep = set(obj) if isinstance(obj, (list, tuple, set)) else {obj}
    hidden = []
    for o in sc.objects:
        if o not in keep and not o.hide_render:
            o.hide_render = True
            hidden.append(o)
    old_cam = bpy.data.objects.get("b1v-cam")
    if old_cam:
        bpy.data.objects.remove(old_cam, do_unlink=True)
    cam = bpy.data.objects.new("b1v-cam", bpy.data.cameras.get("b1v-cam") or bpy.data.cameras.new("b1v-cam"))
    sc.collection.objects.link(cam)
    cam.data.type, cam.data.ortho_scale = "ORTHO", ortho
    cam.data.clip_start, cam.data.clip_end = 0.01, 5.0
    prev = (sc.camera, sc.render.engine, sc.render.resolution_x, sc.render.resolution_y, sc.render.filepath)
    sc.camera = cam
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "SINGLE"
    sc.display.shading.single_color = (0.8, 0.8, 0.8)
    sc.render.resolution_x = sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    C = Vector(center)
    views = {}
    try:
        for name, a in (("front", 0.0), ("yawL", yaw), ("yawR", -yaw)):
            rot = B @ Matrix.Rotation(math.radians(a), 3, "Z")
            d = rot @ Vector((0, -1, 0))   # from the head toward the camera
            cam.matrix_world = Matrix.Translation(C + d * 1.0) @ Matrix((rot @ Vector((1, 0, 0)), rot @ Vector((0, 0, 1)),
                                                                          d)).transposed().to_4x4()
            sc.render.filepath = f"{share}/review/{tag}_{name}.png"
            bpy.ops.render.render(write_still=True, scene=sc.name)
            mw = cam.matrix_world
            views[name] = {"png": f"review/{tag}_{name}.png", "res": res, "ortho": ortho, "yaw": a,
                           "loc": list(mw.translation), "right": list(mw.col[0].xyz), "up": list(mw.col[1].xyz),
                           "fwd": list(-mw.col[2].xyz)}
    finally:
        sc.camera, sc.render.engine, sc.render.resolution_x, sc.render.resolution_y, sc.render.filepath = prev
        bpy.data.objects.remove(cam, do_unlink=True)
        for o in hidden:
            o.hide_render = False
    json.dump({"center": list(C), "basis": np.asarray(basis).tolist(), "views": views}, open(f"{share}/{out_json}", "w"))
    return views
