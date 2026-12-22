"""Blender side of the Track A landmark fit: warp the MPFB head (and its eyes/teeth/tongue) toward
Owyn's front-photo landmarks using fit.json from tools/blender/fit_landmarks.py.

Run in Blender with g = {"SHARE": "<blender share root>", "ASSET": "head-owyn-a"}:
    exec(open(f"{SHARE}/scripts/head_a_fit.py").read(), g)
Applies the same displacement to every shape key so key deltas are preserved.
"""
import json
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a")
SIGMA = globals().get("SIGMA", 0.03)   # RBF radius (m)
REG = globals().get("REG", 0.05)       # smoothing; small values overshoot (26 mm bumps at 0.02/1e-4)

fit = json.load(open(f"{SHARE}/source/{ASSET}/fit.json"))
col = bpy.data.collections[ASSET]
objs = {o.name.split(".")[0]: o for o in col.objects if o.type == "MESH"}
head = [o for o in col.objects if o.type == "MESH" and o.name.startswith("head")][0]

me = head.data
co = np.array([v.co[:] for v in me.vertices])
tris = [tuple(p.vertices) for p in me.polygons]
bvh = BVHTree.FromPolygons([tuple(c) for c in co], tris)

centers, disps = [], []
for (x, _, z), d in zip(fit["tpl_world_xz"], fit["disp"]):
    hit = bvh.ray_cast((x, -1.0, z), (0, 1, 0))
    if hit[0] is not None:
        centers.append(hit[0][:])
        disps.append(d)
C = np.array(centers)
D = np.array(disps)

def kern(a, b):
    r2 = ((a[:, None, :] - b[None, :, :]) ** 2).sum(-1)
    return np.exp(-r2 / (2 * SIGMA ** 2))

W = np.linalg.solve(kern(C, C) + REG * np.eye(len(C)), D)

def warp(points):
    return points + kern(points, C) @ W

out = {"landmarks_hit": len(C)}
for o in col.objects:
    if o.type != "MESH":
        continue
    m = o.data
    base = np.array([v.co[:] for v in m.vertices])
    if o is head:
        delta = warp(base) - base
    else:  # rigid parts: translate by the warp at their centre
        c = base.mean(0, keepdims=True)
        delta = np.repeat(warp(c) - c, len(base), 0)
    if m.shape_keys:
        for kb in m.shape_keys.key_blocks:
            arr = np.array([p.co[:] for p in kb.data]) + delta
            kb.data.foreach_set("co", arr.ravel())
    m.vertices.foreach_set("co", (base + delta).ravel())
    m.update()
    out[o.name] = round(float(np.abs(delta).max()) * 1000, 2)
result = out
