# The downloaded props beside him (owyn-wkk.71, .72), cut to a web budget. Run on the art PC (copy to the share's scripts/):
#   g = {"SHARE": "<art:paths blender root>", "STEP": "dog" | "console"}
#   exec(open(f"{g['SHARE']}/scripts/props_import.py").read(), g)
# Writes <SHARE>/source/props2/<name>.raw.glb; then `node tools/art-glb.mjs prop <raw> public/scenes/props/<name>.glb`.
# Both models are CC0 (docs/CREDITS.md). Works in its own scene, "owyn-props2", and puts the open one back.
import math
import os
import urllib.request

import bmesh
import bpy
from mathutils import Matrix, Vector

SHARE = globals()["SHARE"]
STEP = globals().get("STEP", "dog")
OUT = f"{SHARE}/source/props2"
SCENE = "owyn-props2"
SOURCES = {
    "golden-retriever-rigged": "https://grab3d.com/dl/golden-retriever-rigged/golden-retriever-rigged.glb",
    "horrd-desk": "https://horrd.com/assets/files/universal-city-h059-mixing-console-cc0-model.glb",
}
os.makedirs(OUT, exist_ok=True)


def source(name):
    path = f"{OUT}/{name}.glb"
    if not os.path.exists(path):
        request = urllib.request.Request(SOURCES[name], headers={"User-Agent": "Mozilla/5.0 (owyn.ai)"})
        with open(path, "wb") as f:
            f.write(urllib.request.urlopen(request, timeout=300).read())
    return path


def bring(name):
    """the scene, emptied, with this file's things in it"""
    sc = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
    bpy.context.window.scene = sc
    for o in list(sc.collection.all_objects):
        bpy.data.objects.remove(o, do_unlink=True)
    before = set(sc.collection.all_objects)
    bpy.ops.import_scene.gltf(filepath=source(name))
    return sc, [o for o in sc.collection.all_objects if o not in before]


def thin(o, triangles):
    # seams split in the download would open into cracks as it is thinned
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(o.data)
    bm.free()
    bpy.context.view_layer.objects.active = o
    if o.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    o.data.shade_smooth()
    now = sum(len(p.vertices) - 2 for p in o.data.polygons)
    m = o.modifiers.new("decimate", "DECIMATE")
    m.ratio = min(1.0, triangles / now)
    m.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = o
    # (before the armature, so it can be applied to a skinned mesh)
    bpy.ops.object.modifier_move_to_index(modifier=m.name, index=0)
    bpy.ops.object.modifier_apply(modifier=m.name)


def shrink(o, size):
    for material in o.data.materials:
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image and max(node.image.size) > size:
                node.image.scale(size, size)


def export(objects, name, **more):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=f"{OUT}/{name}.raw.glb", use_selection=True, use_active_scene=True, export_animations=False, export_image_format="WEBP", export_image_quality=82, export_yup=True, **more)
    return {"file": f"{OUT}/{name}.raw.glb", "triangles": sum(len(p.vertices) - 2 for o in objects if o.type == "MESH" for p in o.data.polygons)}


def turn_about(arm, name, angle, about=None):
    """a bone turned about the world's X through `about` (its own head)"""
    bpy.context.view_layer.update()
    b = arm.pose.bones[name]
    at = Vector(about) if about else b.head.copy()
    b.matrix = Matrix.Translation(at) @ Matrix.Rotation(angle, 4, "X") @ Matrix.Translation(-at) @ b.matrix
    bpy.context.view_layer.update()


def aim(arm, name, child, y, z):
    """a bone turned about X so that its child's head lies toward (y, z)"""
    bpy.context.view_layer.update()
    head, end = arm.pose.bones[name].head, arm.pose.bones[child].head
    now = math.atan2(end.z - head.z, end.y - head.y)
    turn_about(arm, name, math.atan2(z - head.z, y - head.y) - now)


def level(arm, name):
    """a bone turned back to how it lies at rest, where it now is"""
    bpy.context.view_layer.update()
    b = arm.pose.bones[name]
    flat = b.bone.matrix_local.copy()
    flat.translation = b.head
    b.matrix = flat
    bpy.context.view_layer.update()


def dog():
    sc, new = bring("golden-retriever-rigged")
    arm = next(o for o in new if o.type == "ARMATURE")
    body = next(o for o in new if o.type == "MESH" and o.find_armature() == arm)
    arm.location = (0, 0, 0)
    arm.animation_data_clear()
    for b in arm.pose.bones:
        b.matrix_basis = Matrix()
    bpy.context.view_layer.update()
    thin(body, 20000)
    shrink(body, 1024)
    for material in body.data.materials:
        bsdf = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        for socket, value in (("Metallic", 0.0), ("Roughness", 0.8)):
            for link in list(bsdf.inputs[socket].links):
                material.node_tree.links.remove(link)
            bsdf.inputs[socket].default_value = value
    # it sits: the rump down about the shoulders, the fore legs left upright, the hind legs folded under, the tail on the floor
    sit = math.radians(-33)
    turn_about(arm, "root", sit, about=(0, -0.305, 0.40))
    for side in "LR":
        turn_about(arm, f"frontUpr.{side}", -sit)
        aim(arm, f"rearLeg.{side}_01", f"rearLwr.{side}", -0.08, 0.11)
        aim(arm, f"rearLwr.{side}", f"rearHorselink.{side}", 0.10, 0.05)
        aim(arm, f"rearHorselink.{side}", f"rearFoot.{side}", -0.02, 0.035)
        level(arm, f"rearFoot.{side}")
    aim(arm, "tail2", "tail3", 0.24, 0.05)
    aim(arm, "tail3", "tail4", 0.34, 0.035)
    aim(arm, "tail4", "tail_04", 0.45, 0.04)
    turn_about(arm, "neck1", math.radians(24))
    turn_about(arm, "head", math.radians(8))
    bpy.context.view_layer.update()
    evaluated = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    low = min((body.matrix_world @ v.co).z for v in mesh.vertices)
    evaluated.to_mesh_clear()
    arm.location.z = -low
    bpy.context.view_layer.update()
    return {"low": low, **export([arm, body], "dog", export_skins=True, export_rest_position_armature=False, export_def_bones=False)}


def console():
    sc, new = bring("horrd-desk")
    meshes = [o for o in new if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        world = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = world
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    desk = bpy.context.view_layer.objects.active
    desk.name = "console"
    thin(desk, 14000)
    shrink(desk, 1024)
    # its middle over the origin, standing on it
    low = [min(v.co[i] for v in desk.data.vertices) for i in range(3)]
    high = [max(v.co[i] for v in desk.data.vertices) for i in range(3)]
    desk.data.transform(Matrix.Translation((-(low[0] + high[0]) / 2, -(low[1] + high[1]) / 2, -low[2])))
    return {"size": [high[i] - low[i] for i in range(3)], **export([desk], "console")}


was = bpy.context.window.scene
try:
    result = {"dog": dog, "console": console}[STEP]()
finally:
    bpy.context.window.scene = was
