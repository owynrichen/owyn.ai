"""Track A parts and texture for head-owyn-a (run after build_head_a.py and head_a_fit.py).

g = {"SHARE": ..., "ASSET": "head-owyn-a"}; exec(open(f"{SHARE}/scripts/head_a_parts.py").read(), g)
- eyes: helper spheres replaced by UV spheres with a generated sclera/iris texture (iris colour from colors.json)
- teeth/tongue: helper geometry smoothed (subdivision applied, no shape keys yet) with flat materials
- head: new head-only UV map, front-photo projection (fit.json similarity) blended into a skin/hair fill by
  a facing/landmark mask, baked (Cycles EMIT) to a 2048 texture saved on the share (never in git)
Origin moved to the neck base on Z=0, face toward -Y.
All datablocks are prefixed with the asset id: the art PC session may hold wiz-war data with names like
"skin"/"eye"/"head" and reusing them overwrote wiz-war materials once (2026-12-21).
"""
import json
import math
import bmesh
import bpy
import numpy as np
from mathutils import Vector

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a")
SRC = f"{SHARE}/source/{ASSET}"
TEX = 2048

fit = json.load(open(f"{SRC}/fit.json"))
cols = json.load(open(f"{SRC}/colors.json"))
lin = lambda c: tuple(((x / 255) / 12.92 if x / 255 <= 0.04045 else (((x / 255) + 0.055) / 1.055) ** 2.4) for x in c)
skin = np.mean([lin(cols["cheekL"]), lin(cols["cheekR"]), lin(cols["forehead"])], 0)
hair = np.mean([lin(cols["hair_top"]), lin(cols["hair_side"])], 0)

sc = bpy.context.scene
col = bpy.data.collections[ASSET]
objs = {o.name.split(".")[0]: o for o in col.objects if o.type == "MESH"}
head = objs["head"]

def select_only(o):
    for x in bpy.context.view_layer.objects:
        x.select_set(False)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)

def flat_mat(name, rgb, rough=0.5):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    m.diffuse_color = (*rgb, 1)
    return m

# --- eyes ---------------------------------------------------------------------------------------
eye_img = bpy.data.images.get(f"{ASSET}-eye") or bpy.data.images.new(f"{ASSET}-eye", 512, 512)
iris = np.array(lin(cols["iris"])) * 2.2 + 0.02
yy, xx = np.mgrid[0:512, 0:512] / 512.0
r = np.abs(yy - 1.0)   # v=1 is the front pole of the sphere (rotated to -Y)
px = np.ones((512, 512, 4))
px[..., :3] = (0.85, 0.82, 0.78)
irm = r < 0.11
px[irm, :3] = iris * (0.75 + 0.5 * np.clip((0.11 - r[irm]) / 0.11, 0, 1)[:, None])
px[r < 0.045, :3] = 0.01
limbal = (r > 0.1) & (r < 0.12)
px[limbal, :3] *= 0.5
eye_img.pixels.foreach_set(px.astype(np.float32).ravel())
eye_img.pack()
em = bpy.data.materials.get(f"{ASSET}-eye") or bpy.data.materials.new(f"{ASSET}-eye")
em.use_nodes = True
em.diffuse_color = (0.85, 0.82, 0.78, 1)
nt = em.node_tree
tx = nt.nodes.get("tex") or nt.nodes.new("ShaderNodeTexImage")
tx.name, tx.image = "tex", eye_img
bsdf = nt.nodes["Principled BSDF"]
nt.links.new(tx.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.05
for side in ("eye-L", "eye-R"):
    old = objs[side]
    if old.data.shape_keys:
        old.shape_key_clear()
    c = sum((v.co for v in old.data.vertices), Vector()) / len(old.data.vertices)
    rad = max(old.dimensions) / 2 * 0.98
    bmsh = bmesh.new()
    bmesh.ops.create_uvsphere(bmsh, u_segments=24, v_segments=16, radius=rad, calc_uvs=True)
    bmesh.ops.rotate(bmsh, verts=bmsh.verts, cent=(0, 0, 0), matrix=__import__("mathutils").Matrix.Rotation(math.pi / 2, 3, "X"))
    bmesh.ops.translate(bmsh, verts=bmsh.verts, vec=c)
    bmsh.to_mesh(old.data)
    bmsh.free()
    old.data.materials.clear()
    old.data.materials.append(em)
    for p in old.data.polygons:
        p.use_smooth = True

# --- teeth / tongue -----------------------------------------------------------------------------
for name, rgb, rough in (("teeth-upper", (0.78, 0.74, 0.64), 0.35), ("teeth-lower", (0.76, 0.72, 0.62), 0.35),
                         ("tongue", (0.45, 0.13, 0.13), 0.45)):
    o = objs[name]
    select_only(o)
    if o.data.shape_keys:
        o.shape_key_clear()
    if not any(m.type == "SUBSURF" for m in o.modifiers):
        o.modifiers.new("sub", "SUBSURF").levels = 1
    bpy.ops.object.modifier_apply(modifier=o.modifiers[-1].name)
    o.data.materials.clear()
    o.data.materials.append(flat_mat(f"{ASSET}-{name}", rgb, rough))
    for p in o.data.polygons:
        p.use_smooth = True

# --- head UV, projection, mask ------------------------------------------------------------------
me = head.data
for p in me.polygons:
    p.use_smooth = True
select_only(head)
while len(me.uv_layers) > 0:
    me.uv_layers.remove(me.uv_layers[0])
me.uv_layers.new(name="UVMap")
me.uv_layers.active = me.uv_layers["UVMap"]
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, scale_to_bounds=True)
bpy.ops.object.mode_set(mode="OBJECT")

res, k, camz = fit["res"], fit["ortho"] / fit["res"], fit["cam_z"]
s, R, t = fit["sim"]["s"], np.array(fit["sim"]["R"]), np.array(fit["sim"]["t"])
co = np.array([v.co[:] for v in me.vertices])
nrm = np.array([v.normal[:] for v in me.vertices])
xz = np.array(fit["tpl_world_xz"])
q = np.stack([co[:, 0] / k + res / 2, (camz - co[:, 2]) / k + res / 2, (co[:, 1] - co[:, 1].mean()) / k], 1)
p = ((q - t) @ R) / s          # inverse similarity: template px -> photo-crop px
crop = fit["crop_px"]
puv = np.stack([p[:, 0] / crop, 1 - p[:, 1] / crop], 1)
# mask: facing the camera, inside the landmark hull (soft) in XZ
facing = np.clip((-nrm[:, 1] - 0.25) / 0.45, 0, 1)
cx, cz = xz[:, 0].mean(), xz[:, 2].mean()
hx = (xz[:, 0].max() - xz[:, 0].min()) / 2
hz = (xz[:, 2].max() - xz[:, 2].min()) / 2
ell = np.sqrt(((co[:, 0] - cx) / hx) ** 2 + ((co[:, 2] - cz) / hz) ** 2)
inside = np.clip((1.05 - ell) / 0.15, 0, 1)
mask = facing * inside
scalp_gi = head.vertex_groups["scalp"].index if "scalp" in head.vertex_groups else None
hairw = np.zeros(len(co))
if scalp_gi is not None:
    for v in me.vertices:
        for g in v.groups:
            if g.group == scalp_gi:
                hairw[v.index] = g.weight
hairw = np.maximum(hairw, np.clip((co[:, 2] - (cz + hz * 0.95)) / 0.02, 0, 1) * (co[:, 1] > co[:, 1].min() + 0.02))

uvp = me.uv_layers.get("proj") or me.uv_layers.new(name="proj")
ca = me.color_attributes.get("mask") or me.color_attributes.new("mask", "FLOAT_COLOR", "POINT")
for i in range(len(co)):
    ca.data[i].color = (mask[i], hairw[i], 0, 1)
lv = np.array([l.vertex_index for l in me.loops])
uvp.data.foreach_set("uv", puv[lv].ravel())
me.uv_layers.active = me.uv_layers["UVMap"]
me.uv_layers["UVMap"].active_render = True

photo = bpy.data.images.load(f"{SRC}/front_crop.jpg", check_existing=True)
bake = bpy.data.images.get(f"{ASSET}-skin") or bpy.data.images.new(f"{ASSET}-skin", TEX, TEX)
bake.generated_color = (*skin, 1)

hm = bpy.data.materials.get(f"{ASSET}-skin") or bpy.data.materials.new(f"{ASSET}-skin")
hm.use_nodes = True
hm.diffuse_color = (*skin, 1)
nt = hm.node_tree
nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
bsdf.inputs["Roughness"].default_value = 0.55
uvn = nt.nodes.new("ShaderNodeUVMap"); uvn.uv_map = "proj"
ph = nt.nodes.new("ShaderNodeTexImage"); ph.image = photo; ph.extension = "EXTEND"
nt.links.new(uvn.outputs["UV"], ph.inputs["Vector"])
attr = nt.nodes.new("ShaderNodeAttribute"); attr.attribute_name = "mask"
sep = nt.nodes.new("ShaderNodeSeparateColor")
nt.links.new(attr.outputs["Color"], sep.inputs["Color"])
hairmix = nt.nodes.new("ShaderNodeMix"); hairmix.data_type = "RGBA"
hairmix.inputs["A"].default_value = (*skin, 1)
hairmix.inputs["B"].default_value = (*hair, 1)
nt.links.new(sep.outputs["Green"], hairmix.inputs["Factor"])
mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"
nt.links.new(sep.outputs["Red"], mix.inputs["Factor"])
nt.links.new(hairmix.outputs["Result"], mix.inputs["A"])
nt.links.new(ph.outputs["Color"], mix.inputs["B"])
emis = nt.nodes.new("ShaderNodeEmission")
nt.links.new(mix.outputs["Result"], emis.inputs["Color"])
nt.links.new(emis.outputs["Emission"], out.inputs["Surface"])
target = nt.nodes.new("ShaderNodeTexImage"); target.image = bake; target.name = "bake"
nt.nodes.active = target
me.materials.clear()
me.materials.append(hm)

sc.render.engine = "CYCLES"
sc.cycles.device = "GPU"
sc.cycles.samples = 4
sc.render.bake.margin = 8
select_only(head)
bpy.ops.object.bake(type="EMIT", use_clear=True)
bake.filepath_raw = f"{SRC}/{ASSET}-skin.png"
bake.file_format = "PNG"
bake.save()
bake.pack()

# final skin material: baked texture -> Principled
nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
bsdf.inputs["Roughness"].default_value = 0.55
tex = nt.nodes.new("ShaderNodeTexImage"); tex.image = bake
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
me.uv_layers.remove(me.uv_layers["proj"])
me.color_attributes.remove(me.color_attributes["mask"])

# origin: neck base on Z=0 (centre of the cut)
zmin = co[:, 2].min()
ring = co[co[:, 2] < zmin + 0.003]
base = Vector((float(ring[:, 0].mean()), float(ring[:, 1].mean()), float(zmin)))
for o in col.objects:
    if o.type != "MESH":
        continue
    if o.data.shape_keys:
        for kb in o.data.shape_keys.key_blocks:
            for d in kb.data:
                d.co -= base
    else:
        o.data.transform(__import__("mathutils").Matrix.Translation(-base))
    if o.data.shape_keys:
        o.data.vertices.foreach_set("co", np.array([d.co[:] for d in o.data.shape_keys.key_blocks[0].data]).ravel())
    o.data.update()
dims = {o.name: [round(x, 3) for x in o.dimensions] for o in col.objects if o.type == "MESH"}
result = {"skin_lin": skin.round(3).tolist(), "hair_lin": hair.round(3).tolist(), "base": base[:], "dims": dims,
          "mask_mean": float(mask.mean())}
