"""body-owyn step 1: the MPFB2 (CC0) body the head was cut from, below the same cut, arms hanging with their hands, as numbers for
body_build.py. The trunk ends at the hips; the arms are whole.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/body_base.py").read(), g)
With g["PART"] = "legs" it keeps the hips, legs and feet instead (no arms), into source/body-owyn-legs.npz for legs_build.py.
Run with the MPFB2 extension enabled; it works in a scene of its own. Same settings as build_head_a.py, so the cut's points are the head's
lower edge. Writes source/body-owyn-base2.npz: points, quads and triangles, weights per MPFB bone, joints. Generic: nothing of Owyn
in it. Removes what it made.
"""
import math
import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ZCUT, ZLOW = 1.47, 0.85
LEGS = globals().get("PART") == "legs"
ZHIPS = 1.12
HANG = globals().get("HANG", 14)     # degrees the upper arm stays away from the body
was = bpy.context.window.scene
own = bpy.data.scenes.new("owyn-arms")
bpy.context.window.scene = own

macro = TargetService.get_default_macro_info_dict()
macro.update(gender=1.0, age=0.6, muscle=0.5, weight=0.5)
o = HumanService.create_human(mask_helpers=False, detailed_helpers=True, extra_vertex_groups=True,
                              feet_on_ground=True, scale=0.1, macro_detail_dict=macro)
TargetService.bake_targets(o)
rig = HumanService.add_builtin_rig(o, "default", import_weights=True)
bones = [b.name for b in rig.data.bones]

# ---- arms down
bpy.context.view_layer.update()
for side in "LR":
    pb = rig.pose.bones[f"upperarm01.{side}"]
    d = (rig.pose.bones[f"lowerarm01.{side}"].head - pb.head).normalized()
    want = Vector((math.copysign(math.sin(math.radians(HANG)), d.x), 0.0, -math.cos(math.radians(HANG))))
    turn = d.rotation_difference(want).to_matrix().to_4x4()
    pb.matrix = Matrix.Translation(pb.head) @ turn @ Matrix.Translation(-pb.head) @ pb.matrix
    bpy.context.view_layer.update()
joints = {b.name: (np.array(rig.matrix_world @ b.head), np.array(rig.matrix_world @ b.tail)) for b in rig.pose.bones}

for x in bpy.context.view_layer.objects:
    x.select_set(False)
bpy.context.view_layer.objects.active = o
o.select_set(True)
if o.data.shape_keys:
    o.shape_key_clear()
for m in list(o.modifiers):
    if m.type == "ARMATURE":
        bpy.ops.object.modifier_apply(modifier=m.name)
    else:
        o.modifiers.remove(m)

me = o.data
gi = {g.name: g.index for g in o.vertex_groups}
bm = bmesh.new()
bm.from_mesh(me)
bm.transform(o.matrix_world)
dl = bm.verts.layers.deform.verify()
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v[dl].get(gi["body"], 0) <= 0 or v.co.z > ZCUT + 0.05], context="VERTS")
geom = lambda: bm.verts[:] + bm.edges[:] + bm.faces[:]
if LEGS:
    arm = {gi[n] for n in bones if n in gi and n.startswith(("upperarm", "lowerarm", "wrist", "metacarpal", "finger"))}
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if sum(w for g, w in v[dl].items() if g in arm) > .5], context="VERTS")
    bmesh.ops.bisect_plane(bm, geom=geom(), plane_co=(0, 0, ZHIPS), plane_no=(0, 0, 1), clear_outer=True)
else:
    bmesh.ops.bisect_plane(bm, geom=geom(), plane_co=(0, 0, ZCUT), plane_no=(0, 0, 1), clear_outer=True)
# the hands hang lower than the trunk ends: only the trunk is cut there
arm = {gi[n] for n in bones if n in gi and n.startswith(("upperarm", "lowerarm", "wrist", "metacarpal", "finger"))}
limb = {v for v in bm.verts if sum(w for g, w in v[dl].items() if g in arm) > .5}
trunk = lambda: [g for g in geom() if all(v not in limb for v in (g.verts if hasattr(g, "verts") else [g]))]
if not LEGS:
    bmesh.ops.bisect_plane(bm, geom=trunk(), plane_co=(0, 0, ZLOW), plane_no=(0, 0, 1), clear_inner=True)
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
bm.verts.ensure_lookup_table()
bm.verts.index_update()

P = np.array([v.co[:] for v in bm.verts])
W = np.zeros((len(P), len(bones)))
at = {gi[n]: k for k, n in enumerate(bones) if n in gi}
for v in bm.verts:
    for g, w in v[dl].items():
        if g in at:
            W[v.index, at[g]] = w
quads = np.array([[v.index for v in f.verts] for f in bm.faces if len(f.verts) == 4])
tris = np.array([[v.index for v in f.verts] for f in bm.faces if len(f.verts) == 3]).reshape(-1, 3)
other = sum(len(f.verts) > 4 for f in bm.faces)
if other:
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    quads = np.array([[v.index for v in f.verts] for f in bm.faces if len(f.verts) == 4])
    tris = np.array([[v.index for v in f.verts] for f in bm.faces if len(f.verts) == 3]).reshape(-1, 3)
ring = [v.index for v in bm.verts if abs(v.co.z - ZCUT) < 1e-5 and v.is_boundary]
bm.free()
np.savez_compressed(f"{SHARE}/source/body-owyn-{'legs' if LEGS else 'base2'}.npz", P=P, quads=quads, tris=tris, W=W, bones=np.array(bones), ring=np.array(ring),
                    joints=np.array([np.r_[joints[b]] for b in bones]))
bpy.context.window.scene = was
for x in list(own.collection.all_objects):
    data = x.data
    bpy.data.objects.remove(x, do_unlink=True)
    if data is not None and not data.users:
        {bpy.types.Mesh: bpy.data.meshes, bpy.types.Armature: bpy.data.armatures}.get(type(data), bpy.data.meshes).remove(data)
bpy.data.scenes.remove(own)
result = {"points": len(P), "quads": len(quads), "tris": len(tris), "ring": len(ring), "unweighted": int((W.sum(1) < .5).sum()),
          "bones": [n for n in bones if n.startswith(("finger", "metacarpal", "wrist", "lowerarm"))], "bbox": [P.min(0).round(3).tolist(), P.max(0).round(3).tolist()]}
