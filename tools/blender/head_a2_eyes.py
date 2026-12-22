"""head-owyn-a2 eyes: anatomical eyeball size so the lids rest on the eyes instead of being cut by them.

g = {"SHARE": ..., "ASSET": "head-owyn-a2"}; exec(open(f"{SHARE}/scripts/head_a2_eyes.py").read(), g)
head_a_parts.py sized the eye spheres from the MPFB helper's bounding box (cornea bulge included): radius 15.5 mm
(a real eyeball is ~12 mm), so the front of the eye sat 3-4 mm in front of the lid margins and poked through
them (thin, sharp lids with a dark slit; Owyn: "doesn't like the eyelids"). This scales each eye about its centre
to RADIUS, moves it forward by FORWARD so the front pole stays just behind the lid opening, and regenerates the
eye texture with an iris of real size (~11.5 mm) for the smaller sphere. Then run head_a2_lids.py for the
remaining small intersections.
"""
import json
import math
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a2")
RADIUS = globals().get("RADIUS", 0.0122)
FORWARD = globals().get("FORWARD", 0.0012)   # m toward -Y
IRIS_MM, PUPIL_MM = 11.5, 3.8

col = bpy.data.collections[ASSET]
out = {}
for n in ("eye-L", "eye-R"):
    me = col.objects[n].data
    co = np.array([v.co[:] for v in me.vertices])
    c = co.mean(0)
    r0 = float(np.linalg.norm(co - c, axis=1).mean())
    new = c + (co - c) * (RADIUS / r0) + np.array([0, -FORWARD, 0])
    me.vertices.foreach_set("co", new.ravel())
    me.update()
    out[n] = {"r_before_mm": round(r0 * 1000, 2), "r_mm": RADIUS * 1000, "front_y": float(new[:, 1].min())}

# eye texture: v=1 is the front pole; angular radius -> v distance = angle / pi
cols = json.load(open(f"{SHARE}/source/head-owyn-a/colors.json"))
lin = lambda c: tuple(((x / 255) / 12.92 if x / 255 <= 0.04045 else (((x / 255) + 0.055) / 1.055) ** 2.4) for x in c)
iris_v = math.asin(min(1, IRIS_MM / 2000 / RADIUS)) / math.pi
pupil_v = math.asin(PUPIL_MM / 2000 / RADIUS) / math.pi
old = bpy.data.images.get(f"{ASSET}-eye")
img = bpy.data.images.new(f"{ASSET}-eye-new", 512, 512)   # new image: re-packing an appended one kept its old data
yy, xx = np.mgrid[0:512, 0:512] / 512.0
r = np.abs(yy - 1.0)
px = np.ones((512, 512, 4))
px[..., :3] = (0.85, 0.82, 0.78)
iris = np.array(lin(cols["iris"])) * 2.2 + 0.02
irm = r < iris_v
px[irm, :3] = iris * (0.75 + 0.5 * np.clip((iris_v - r[irm]) / iris_v, 0, 1)[:, None])
px[r < pupil_v, :3] = 0.01
limbal = (r > iris_v * 0.9) & (r < iris_v * 1.08)
px[limbal, :3] *= 0.5
img.pixels.foreach_set(px.astype(np.float32).ravel())
img.pack()
for m in bpy.data.materials:
    if m.name.startswith(ASSET) and m.use_nodes:
        for nd in m.node_tree.nodes:
            if nd.type == "TEX_IMAGE" and nd.image == old:
                nd.image = img
if old is not None:
    bpy.data.images.remove(old)
img.name = f"{ASSET}-eye"
out["iris_v"] = round(iris_v, 4)
result = out
