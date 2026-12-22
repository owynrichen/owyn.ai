"""head-owyn-a3 eyes: procedural hazel irises, sclera, clearcoat cornea, pivots at the eyeball centres.

g = {"SHARE": ..., "ASSET": "head-owyn-a3"}; exec(open(f"{SHARE}/scripts/head_a3_eyes.py").read(), g)
- Origins: head-owyn-a/a2 eyes had their origin at the neck base, so the client's gaze rotation (it rotates the
  eye-L/eye-R nodes) swung the eyeballs around the neck. Each eye's mesh is now centred on its own origin, placed at
  the eyeball centre: the iris turns in place and stays on the eyeball.
- UVs: planar front projection (u, v linear in the eye's x, z), so the iris is a round image: one 1024x512 atlas,
  eye-L in the left half and eye-R in the right (a slightly different seed per eye). Back hemisphere is never seen.
- Texture (no photo; generated here): sclera warm off-white, darker where the lids meet the eyeball (baked
  occlusion: the client has no shadow maps, and the clearcoat's grazing reflection otherwise lights the eyeball
  edges so the eyes read wider open), faint vessels near the canthi; hazel iris: green-brown outer stroma with radial fibres and a few crypts, amber/gold collarette ring around
  the pupil, dark limbal ring; pupil 4 mm (indoor light). Iris 11.5 mm. Albedo kept dark: the photos' iris
  median is sRGB (37, 41, 42), and a light iris made MediaPipe read the eyes as wider open (likeness eyeAperture).
- Material: Principled with coat 1 / coat roughness 0.03 (exports as KHR_materials_clearcoat, three.js
  MeshPhysicalMaterial) as the cornea: a sharp wet highlight (catchlight) over a matte iris without a second,
  transparent mesh (no sorting, one draw call per eye).
Also writes review/<ASSET>/eye_atlas.png (procedural, safe to view).
"""
import math
import os
import bpy
import numpy as np
from mathutils import Vector

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a3")
IRIS_MM, PUPIL_MM = globals().get("IRIS_MM", 11.5), globals().get("PUPIL_MM", 4.0)
W, H = 1024, 512
col = bpy.data.collections[ASSET]


def srgb2lin(c):
    c = np.asarray(c, float) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def eye_image(R_mm, seed):
    rng = np.random.default_rng(seed)
    n = H
    yy, xx = (np.mgrid[0:n, 0:n] + 0.5) / n * 2 - 1           # -1..1 = -R..R
    xmm, zmm = xx * R_mm, yy * R_mm
    r = np.hypot(xmm, zmm)
    th = np.arctan2(zmm, xmm)
    ri, rp = IRIS_MM / 2, PUPIL_MM / 2
    # sclera: warm white, slight darkening toward the canthi, faint vessels near the corners
    sclera = srgb2lin([222, 208, 194]) * (1 - 0.06 * smooth(0.7, 1.0, np.abs(xx)))[..., None]
    # lid occlusion (no shadow maps in the client): the sclera darkens under the upper lid and a little at the lower
    occl = (1 - 0.3 * smooth(0.3, 0.8, yy)) * (1 - 0.55 * smooth(0.5, 0.9, np.hypot(xx * 0.8, yy * 1.5)))
    sclera = sclera * occl[..., None]
    ves = np.zeros((n, n))
    for _ in range(14):
        side = rng.choice([-1, 1])
        p = np.array([side * rng.uniform(0.75, 0.98), rng.uniform(-0.45, 0.45)])
        ang = math.atan2(-p[1] * 0.3, -side) + rng.normal(0, 0.4)
        for _ in range(60):
            ang += rng.normal(0, 0.25)
            p = p + 0.006 * np.array([math.cos(ang), math.sin(ang)])
            if abs(p[0]) < 0.5:
                break
            i, j = int((p[1] + 1) / 2 * n), int((p[0] + 1) / 2 * n)
            if 0 <= i < n and 0 <= j < n:
                ves[max(i - 1, 0):i + 1, max(j - 1, 0):j + 1] = np.maximum(ves[max(i - 1, 0):i + 1, max(j - 1, 0):j + 1], smooth(0.5, 0.95, abs(p[0])))
    img = sclera * (1 - 0.2 * ves[..., None]) + srgb2lin([170, 70, 60]) * 0.2 * ves[..., None]
    # iris: radial fibres (angular noise), green-brown stroma, amber collarette, crypts, limbal ring
    fib = np.zeros((n, n))
    for k in rng.integers(40, 160, 10):
        fib += np.sin(k * th + rng.uniform(0, 6.3) + 2.0 * np.sin(r * rng.uniform(0.6, 1.4))) / 10
    fib += 0.5 * np.sin(rng.integers(200, 320) * th + rng.uniform(0, 6.3))
    t = np.clip((r - rp) / (ri - rp), 0, 1)                       # 0 at the pupil edge, 1 at the limbus
    stroma = srgb2lin([84, 82, 46]) * (1 + 0.1 * rng.normal())   # green-brown (hazel)
    amber = srgb2lin([138, 92, 36])
    coll = 1 - smooth(0.18, 0.36 + 0.06 * np.sin(7 * th + rng.uniform(0, 6)), t)   # wavy collarette edge
    iris = stroma[None, None] * (1 - coll[..., None]) + amber[None, None] * coll[..., None]
    iris = iris * (0.78 + 0.32 * fib[..., None])
    crypt = np.zeros((n, n))
    for _ in range(18):
        a0, rr = rng.uniform(0, 6.28), rng.uniform(0.3, 0.8)
        cx, cz = (rp + rr * (ri - rp)) * math.cos(a0), (rp + rr * (ri - rp)) * math.sin(a0)
        crypt = np.maximum(crypt, np.exp(-(((xmm - cx) ** 2) / 0.06 + ((zmm - cz) ** 2) / 0.06)))
    iris *= (1 - 0.45 * crypt)[..., None]
    limb = smooth(0.78, 1.0, t)
    iris = iris * (1 - 0.6 * limb[..., None]) + srgb2lin([38, 40, 30]) * 0.3 * limb[..., None]
    iris *= (0.55 + 0.45 * smooth(0.0, 0.08, t))[..., None]       # dark pupillary ruff
    w_ir = 1 - smooth(ri - 0.15, ri + 0.25, r)
    iris = iris * (1 - 0.35 * smooth(0.25, 0.7, yy))[..., None]   # lid shadow over the top of the iris
    out = img * (1 - w_ir[..., None]) + iris * w_ir[..., None]
    w_p = 1 - smooth(rp - 0.08, rp + 0.08, r)
    out = out * (1 - w_p[..., None]) + 0.004 * w_p[..., None]
    return out


out = {}
halves = {"eye-L": 0, "eye-R": 1}
atlas = np.ones((H, W, 4), np.float32)
for name, half in halves.items():
    ob = col.objects[name]
    me = ob.data
    if ob.parent is not None:
        raise RuntimeError(f"{name} is parented; expected a top-level eye")
    co = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    wm = np.array(ob.matrix_world)
    co = co.reshape(-1, 3) @ wm[:3, :3].T + wm[:3, 3]           # world positions
    c = co.mean(0)
    R = float(np.linalg.norm(co - c, axis=1).mean())
    local = co - c
    me.vertices.foreach_set("co", local.ravel())
    ob.matrix_world = np.eye(4).tolist()
    ob.location = Vector(c)
    me.update()
    uv = me.uv_layers.active or me.uv_layers.new(name="UVMap")
    lv = np.zeros(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", lv)
    u = half * 0.5 + 0.25 + 0.25 * local[lv, 0] / R
    v = 0.5 + 0.5 * local[lv, 2] / R
    uv.data.foreach_set("uv", np.stack([u, v], 1).ravel())
    lin_ = eye_image(R * 1000, 11 + half)
    # byte images hold sRGB-encoded pixels
    atlas[:, half * H:(half + 1) * H, :3] = np.where(lin_ <= 0.0031308, lin_ * 12.92, 1.055 * np.power(np.clip(lin_, 0, 1), 1 / 2.4) - 0.055)
    out[name] = {"centre": [round(float(x), 4) for x in c], "R_mm": round(R * 1000, 2)}

old = bpy.data.images.get(f"{ASSET}-eye")
img = bpy.data.images.new(f"{ASSET}-eye-new", W, H)
img.pixels.foreach_set(atlas.ravel())
img.pack()
mat = col.objects["eye-L"].data.materials[0]
mat.use_nodes = True
nt = mat.node_tree
nt.nodes.clear()
o = nt.nodes.new("ShaderNodeOutputMaterial")
b = nt.nodes.new("ShaderNodeBsdfPrincipled")
t = nt.nodes.new("ShaderNodeTexImage")
t.image = img
nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
b.inputs["Roughness"].default_value = 0.35
b.inputs["Coat Weight"].default_value = globals().get("COAT", 1.0)
b.inputs["Coat Roughness"].default_value = 0.03
b.inputs["Coat IOR"].default_value = 1.376
nt.links.new(b.outputs["BSDF"], o.inputs["Surface"])
for n in halves:
    me = col.objects[n].data
    me.materials.clear()
    me.materials.append(mat)
if old is not None:
    bpy.data.images.remove(old)
img.name = f"{ASSET}-eye"
os.makedirs(f"{SHARE}/review/{ASSET}", exist_ok=True)
prev = img.copy()
prev.filepath_raw = f"{SHARE}/review/{ASSET}/eye_atlas.png"
prev.file_format = "PNG"
prev.save()
bpy.data.images.remove(prev)
bpy.context.view_layer.update()
result = out
