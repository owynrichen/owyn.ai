"""Build Track A head (head-owyn-a) from the MPFB2 base mesh in its own scene and collection.

Run in Blender (MPFB2 extension enabled) with g = {"SHARE": "<blender share root>"}:
    exec(open(f"{SHARE}/scripts/build_head_a.py").read(), g)
Stage 1 here: human -> head cut -> separate eyes/teeth/tongue -> MPFB expression units as shape keys.
Then head_a_fit.py (landmark warp), head_a_parts.py (eyes/teeth/tongue/material), head_a_keys.py (ARKit + visemes).
Only touches the "owyn-head-a" scene and the "head-owyn-a" collection.
"""
import os
import bmesh
import bpy
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService

ASSET, SCENE, ZCUT = "head-owyn-a", "owyn-head-a", 1.47
PARTS = {"helper-l-eye": "eye-L", "helper-r-eye": "eye-R", "helper-upper-teeth": "teeth-upper",
         "helper-lower-teeth": "teeth-lower", "helper-tongue": "tongue"}

sc = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
bpy.context.window.scene = sc
sc.unit_settings.system, sc.unit_settings.scale_length = "METRIC", 1.0
col = bpy.data.collections.get(ASSET) or bpy.data.collections.new(ASSET)
if col.name not in sc.collection.children:
    sc.collection.children.link(col)
for o in list(col.objects):
    data = o.data
    bpy.data.objects.remove(o, do_unlink=True)
    if data and data.users == 0 and isinstance(data, bpy.types.Mesh):
        bpy.data.meshes.remove(data)
bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[col.name]

macro = TargetService.get_default_macro_info_dict()
macro.update(gender=1.0, age=0.6, muscle=0.5, weight=0.5)
o = HumanService.create_human(mask_helpers=False, detailed_helpers=True, extra_vertex_groups=True,
                              feet_on_ground=True, scale=0.1, macro_detail_dict=macro)
TargetService.bake_targets(o)
units = os.path.join(bpy.utils.user_resource("EXTENSIONS"), "user_default", "mpfb", "data", "targets",
                     "expression", "units", "caucasian")
for f in sorted(os.listdir(units)):
    TargetService.load_target(o, os.path.join(units, f), weight=0.0, name="u_" + f.replace(".target.gz", ""))

me = o.data
gi = {g.name: g.index for g in o.vertex_groups}
helpers = {gi[n]: n for n in PARTS}
def keep(v):
    gs = {g.group for g in v.groups if g.weight > 0}
    return bool(gs & helpers.keys()) or (gi["body"] in gs and v.co.z >= ZCUT - 0.03)
flags = [keep(v) for v in me.vertices]
for x in bpy.context.view_layer.objects:
    x.select_set(False)
bpy.context.view_layer.objects.active = o
o.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
b = bmesh.from_edit_mesh(me)
b.verts.ensure_lookup_table()
bmesh.ops.delete(b, geom=[b.verts[i] for i, k in enumerate(flags) if not k], context="VERTS")
bmesh.update_edit_mesh(me)
bpy.ops.object.mode_set(mode="OBJECT")

for vg, name in PARTS.items():
    for x in bpy.context.view_layer.objects:
        x.select_set(False)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    o.vertex_groups.active_index = o.vertex_groups[vg].index
    bpy.ops.object.vertex_group_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    new = [x for x in bpy.context.selected_objects if x != o][0]
    new.name = new.data.name = name

o.name = o.data.name = "head"   # may become head.00N if another file object is called "head"; fixed in the GLB
bpy.ops.object.mode_set(mode="EDIT")
b = bmesh.from_edit_mesh(me)
bmesh.ops.bisect_plane(b, geom=b.verts[:] + b.edges[:] + b.faces[:], plane_co=(0, 0, ZCUT),
                       plane_no=(0, 0, 1), clear_inner=True)
bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_faces], context="VERTS")
bmesh.update_edit_mesh(me)
bpy.ops.object.mode_set(mode="OBJECT")
result = {x.name: len(x.data.vertices) for x in col.objects}
