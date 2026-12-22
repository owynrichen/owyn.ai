"""head-owyn-a2 skin texture: seam-free face UVs and a landmark-aligned, feathered front-photo projection.

g = {"SHARE": ..., "ASSET": "head-owyn-a2", "SRC_A": "head-owyn-a"}
exec(open(f"{SHARE}/scripts/head_a2_texture.py").read(), g)
Needs source/<SRC_A>/front_crop.jpg + colors.json and source/<ASSET>/fit2.json (tools/blender/fit_projection.py
on a clay ortho front render of the current mesh). Fixes in head-owyn-a's head_a_parts.py texture:
- UVs: smart_project at 70 deg cut ~300 UV seams through the lips/upper lip; texture filtering and the bake
  margin turned them into hard lines (the "mustache line"). The face is now one conformal island (seams only at
  the face border and inside the mouth); the rest of the head keeps smart_project islands.
- Projection: per-landmark residual warp (fit2.json) so photo lids/lips land on the mesh's lids/lips.
- Blend: front-facing and visible from the front -> sharp photo; grazing or hidden inside the face -> blurred
  photo; outside the face -> skin/hair fill. No flat-fill patches inside the face.
- Mouth: the inner lip roll and mouth interior face away from the camera, so head-owyn-a filled them with skin
  colour; when jawOpen/visemes open the mouth that skin band showed as a hard line at the lip line (owyn-9ah.13).
  Inside the lip outline, surfaces hidden behind the outer lip get lip colour (feathered over LIP_MM of depth)
  and turn dark deeper in (mouth interior, from DARK_MM).
- Always bakes into a new image: re-baking into the image appended from head-owyn-a kept its old packed PNG,
  and the glTF exporter shipped that instead of the new bake.
"""
import json
import math
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a2")
SRC_A = f"{SHARE}/source/{globals().get('SRC_A', 'head-owyn-a')}"
SRC = f"{SHARE}/source/{ASSET}"
TEX = 2048
BLUR_PX = globals().get("BLUR_PX", 10)
LIP_MM, DARK_MM = globals().get("LIP_MM", (1.0, 3.0)), globals().get("DARK_MM", (7.0, 14.0))
LIP_OUTLINE = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]

fit = json.load(open(f"{SRC}/fit2.json"))
cols = json.load(open(f"{SRC_A}/colors.json"))
lin = lambda c: tuple(((x / 255) / 12.92 if x / 255 <= 0.04045 else (((x / 255) + 0.055) / 1.055) ** 2.4) for x in c)
skin = np.mean([lin(cols["cheekL"]), lin(cols["cheekR"]), lin(cols["forehead"])], 0)
hair = np.mean([lin(cols["hair_top"]), lin(cols["hair_side"])], 0)

col = bpy.data.collections[ASSET]
head = [o for o in col.objects if o.type == "MESH" and o.name.startswith("head")][0]
me = head.data
for x in bpy.context.view_layer.objects:
    x.select_set(False)
bpy.context.view_layer.objects.active = head
head.select_set(True)

res, k = fit["res"], fit["ortho"] / fit["res"]
camx, _, camz = fit["cam"]
C, W = np.array(fit["centers"]), np.array(fit["weights"])
s, R2, t2 = fit["sim"]["s"], np.array(fit["sim"]["R"]), np.array(fit["sim"]["t"])
co = np.array([v.co[:] for v in me.vertices])
nrm = np.array([v.normal[:] for v in me.vertices])
lmx = (C[:, 0] - res / 2) * k + camx
lmz = camz - (C[:, 1] - res / 2) * k
cx, cz = lmx.mean(), lmz.mean()
hx, hz = (lmx.max() - lmx.min()) / 2, (lmz.max() - lmz.min()) / 2
ell = np.sqrt(((co[:, 0] - cx) / hx) ** 2 + ((co[:, 2] - cz) / hz) ** 2)
front = co[:, 1] < np.median(co[:, 1])

# --- UVs: one conformal face island + smart_project elsewhere ---------------------------------------
while len(me.uv_layers) > 0:
    me.uv_layers.remove(me.uv_layers[0])
me.uv_layers.new(name="UVMap")
face_v = (ell < 1.2) & front
pf = np.array([all(face_v[i] for i in p.vertices) for p in me.polygons])
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_mode(type="FACE")
bpy.ops.mesh.select_all(action="DESELECT")
bpy.ops.object.mode_set(mode="OBJECT")
me.polygons.foreach_set("select", pf)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.uv.unwrap(method="CONFORMAL", margin=0.002)
bpy.ops.mesh.select_all(action="INVERT")
bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, scale_to_bounds=False)
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.pack_islands(margin=0.004, rotate=False)
bpy.ops.object.mode_set(mode="OBJECT")
islands_face_faces = int(pf.sum())

# --- projection: template px -> residual warp -> inverse similarity -> photo-crop px ----------------
q = np.stack([(co[:, 0] - camx) / k + res / 2, (camz - co[:, 2]) / k + res / 2], 1)
g = np.zeros_like(q)
for a in range(0, len(q), 2000):
    d2 = ((q[a:a + 2000, None, :] - C[None]) ** 2).sum(-1)
    g[a:a + 2000] = np.exp(-d2 / (2 * fit["sigma_px"] ** 2)) @ W
p = ((q + g - t2) @ R2) / s
crop = fit["crop_px"]
puv = np.stack([p[:, 0] / crop, 1 - p[:, 1] / crop], 1)

# --- weights ----------------------------------------------------------------------------------------
bvh = BVHTree.FromPolygons([tuple(c) for c in co], [tuple(pg.vertices) for pg in me.polygons])
vis = np.zeros(len(co))
for i, c in enumerate(co):
    hit = bvh.ray_cast((c[0], c[1] - 0.5, c[2]), (0, 1, 0))
    vis[i] = 1.0 if hit[0] is not None and hit[3] < 0.5 - 0.0015 + 0.003 and abs(hit[0][1] - c[1]) < 0.0015 else 0.0
depth = np.zeros(len(co))
for i, c in enumerate(co):
    if vis[i] < 0.5:
        hit = bvh.ray_cast((c[0], c[1] - 0.5, c[2]), (0, 1, 0))
        depth[i] = max(0.0, c[1] - hit[0][1]) if hit[0] is not None else 0.0
poly = np.stack([lmx[LIP_OUTLINE], lmz[LIP_OUTLINE]], 1)
poly = poly.mean(0) + (poly - poly.mean(0)) * 1.15
def inside_poly(x, z):
    res_ = np.zeros(len(x), bool)
    for (x1, z1), (x2, z2) in zip(poly, np.roll(poly, 1, 0)):
        cross = (z1 > z) != (z2 > z)
        xi = x1 + (z - z1) / np.where(z2 == z1, 1e-12, z2 - z1) * (x2 - x1)
        res_ ^= cross & (x < xi)
    return res_
in_mouth = inside_poly(co[:, 0], co[:, 2]).astype(float)
lipw = in_mouth * np.clip((depth * 1000 - LIP_MM[0]) / (LIP_MM[1] - LIP_MM[0]), 0, 1)
darkw = in_mouth * np.clip((depth * 1000 - DARK_MM[0]) / (DARK_MM[1] - DARK_MM[0]), 0, 1)
lip = np.array(lin(cols["lip"])) * 0.85
inside = np.clip((1.08 - ell) / 0.2, 0, 1)
sharp = inside * vis * np.clip((-nrm[:, 1] - 0.05) / 0.3, 0, 1)
blur = inside * np.clip((-nrm[:, 1] + 0.3) / 0.4, 0, 1)
scalp_gi = head.vertex_groups["scalp"].index if "scalp" in head.vertex_groups else None
hairw = np.zeros(len(co))
if scalp_gi is not None:
    for v in me.vertices:
        for gg in v.groups:
            if gg.group == scalp_gi:
                hairw[v.index] = gg.weight
hairw = np.maximum(hairw, np.clip((co[:, 2] - (cz + hz * 0.95)) / 0.02, 0, 1) * (co[:, 1] > co[:, 1].min() + 0.02))

uvp = me.uv_layers.new(name="proj")
lv = np.array([l.vertex_index for l in me.loops])
uvp.data.foreach_set("uv", puv[lv].ravel())
ca = me.color_attributes.new(f"{ASSET}-mask", "FLOAT_COLOR", "POINT")
ca.data.foreach_set("color", np.stack([sharp, hairw, blur, np.ones(len(co))], 1).astype(np.float32).ravel())
cm = me.color_attributes.new(f"{ASSET}-mouth", "FLOAT_COLOR", "POINT")
cm.data.foreach_set("color", np.stack([lipw, darkw, np.zeros(len(co)), np.ones(len(co))], 1).astype(np.float32).ravel())
me.uv_layers.active = me.uv_layers["UVMap"]
me.uv_layers["UVMap"].active_render = True

# --- photo + blurred photo (3 box passes ~ Gaussian) --------------------------------------------------
photo = bpy.data.images.load(f"{SRC_A}/front_crop.jpg", check_existing=True)
photo.name = f"{ASSET}-front-crop"
pw, ph = photo.size
px = np.array(photo.pixels[:], dtype=np.float32).reshape(ph, pw, 4)
def box(a, r, axis):
    c = np.cumsum(np.pad(a, [(r + 1, r) if i == axis else (0, 0) for i in range(3)], mode="edge"), axis=axis)
    hi = np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis)
    lo = np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)
    return (hi - lo) / (2 * r + 1)
bl = px.copy()
for _ in range(3):
    bl = box(box(bl, BLUR_PX, 0), BLUR_PX, 1)
pblur = bpy.data.images.get(f"{ASSET}-front-blur") or bpy.data.images.new(f"{ASSET}-front-blur", pw, ph)
pblur.colorspace_settings.name = photo.colorspace_settings.name
pblur.pixels.foreach_set(bl.astype(np.float32).ravel())

old = bpy.data.images.get(f"{ASSET}-skin")
if old is not None:
    old.name = f"{ASSET}-skin-old"
bake = bpy.data.images.new(f"{ASSET}-skin-new", TEX, TEX)
bake.generated_color = (*skin, 1)
hm = bpy.data.materials.get(f"{ASSET}-skin") or bpy.data.materials.new(f"{ASSET}-skin")
hm.use_nodes = True
nt = hm.node_tree
nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial")
uvn = nt.nodes.new("ShaderNodeUVMap"); uvn.uv_map = "proj"
def img_node(im):
    n = nt.nodes.new("ShaderNodeTexImage"); n.image = im; n.extension = "EXTEND"
    nt.links.new(uvn.outputs["UV"], n.inputs["Vector"])
    return n
ph_n, bl_n = img_node(photo), img_node(pblur)
attr = nt.nodes.new("ShaderNodeAttribute"); attr.attribute_name = f"{ASSET}-mask"
sep = nt.nodes.new("ShaderNodeSeparateColor")
nt.links.new(attr.outputs["Color"], sep.inputs["Color"])
def mix(fac, a, b):
    m = nt.nodes.new("ShaderNodeMix"); m.data_type = "RGBA"
    nt.links.new(fac, m.inputs["Factor"])
    for sock, v in (("A", a), ("B", b)):
        if isinstance(v, tuple):
            m.inputs[sock].default_value = v
        else:
            nt.links.new(v, m.inputs[sock])
    return m.outputs["Result"]
fill = mix(sep.outputs["Green"], (*skin, 1), (*hair, 1))
base = mix(sep.outputs["Blue"], fill, bl_n.outputs["Color"])
photo_mix = mix(sep.outputs["Red"], base, ph_n.outputs["Color"])
attr2 = nt.nodes.new("ShaderNodeAttribute"); attr2.attribute_name = f"{ASSET}-mouth"
sep2 = nt.nodes.new("ShaderNodeSeparateColor")
nt.links.new(attr2.outputs["Color"], sep2.inputs["Color"])
lipped = mix(sep2.outputs["Red"], photo_mix, (*lip, 1))
final = mix(sep2.outputs["Green"], lipped, (0.035, 0.01, 0.01, 1))
emis = nt.nodes.new("ShaderNodeEmission")
nt.links.new(final, emis.inputs["Color"])
nt.links.new(emis.outputs["Emission"], out.inputs["Surface"])
target = nt.nodes.new("ShaderNodeTexImage"); target.image = bake
nt.nodes.active = target
me.materials.clear()
me.materials.append(hm)

sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.device = "GPU"
sc.cycles.samples = 4
sc.render.bake.margin = 16
bpy.ops.object.bake(type="EMIT", use_clear=True)
bake.name = f"{ASSET}-skin"
bake.filepath_raw = f"{SRC}/{ASSET}-skin.png"
bake.file_format = "PNG"
bake.save()
bake.pack()

nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
bsdf.inputs["Roughness"].default_value = 0.55
tex = nt.nodes.new("ShaderNodeTexImage"); tex.image = bake
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
me.uv_layers.remove(me.uv_layers["proj"])
me.color_attributes.remove(me.color_attributes[f"{ASSET}-mask"])
me.color_attributes.remove(me.color_attributes[f"{ASSET}-mouth"])
for im in (pblur, photo, bpy.data.images.get(f"{ASSET}-skin-old")):
    if im is not None:
        bpy.data.images.remove(im)
result = {"face_island_faces": islands_face_faces, "visible_frac": float(vis.mean()), "sharp_mean": float(sharp.mean()),
          "warp_max_px": float(np.linalg.norm(g, axis=1).max()), "skin": bake.name,
          "mouth_lip_verts": int((lipw > 0.5).sum()), "mouth_dark_verts": int((darkw > 0.5).sum())}
