"""head-owyn-b1 step 1 (Track B): import a Scaniverse scan, clean it as a wrap target, render clay views for landmarks.

g = {"SHARE": ..., "SCAN": "Scaniverse/<file>.glb", "ASSET": "head-owyn-b1"}
exec(open(f"{SHARE}/scripts/head_b1_scan.py").read(), g)
Re-runnable on a new scan: removes previous `b1scan-*` datablocks and the scene `owyn-scan-b1` first.
- Import into scene `owyn-scan-b1`, names prefixed `b1scan-` (the scan and its texture are Owyn's face: never view the
  texture or a textured render; these clay renders use the workbench single colour).
- Clean copy `b1scan-clean`: vertices welded across the glTF UV seams (0.2 mm), so the scan is one watertight piece
  apart from the body cut; loose parts under MIN_PART vertices dropped; remaining holes filled (triangle fan).
- Clay ortho renders of the head (front and yaw +-YAW deg, VIEW_RES px) into review/<ASSET>/scan_lm_<view>.png with
  the camera parameters in source/<ASSET>/scan_views.json, for tools/blender/scan_landmarks.py (MediaPipe on the Mac)
  and head_b1_align.py. First pass: the scan's axes (face toward -Y) around HEAD_C (default: below the top of the
  scan). Once source/<ASSET>/align.json exists the views are frontal to the face through the alignment (REFINE,
  RENDER_ONLY=True re-renders without re-importing): the capture usually has the head turned.
"""
import json, math, os
import bpy, bmesh
import numpy as np
from mathutils import Vector

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SCAN = globals().get("SCAN", "Scaniverse/Scaniverse 2026-12-23 094857.glb")
ASSET = globals().get("ASSET", "head-owyn-b1")
YAW = globals().get("YAW", 30.0)
VIEW_RES = globals().get("VIEW_RES", 1024)
ORTHO = globals().get("ORTHO", 0.32)
MIN_PART = globals().get("MIN_PART", 200)
SCENE = "owyn-scan-b1"

RENDER_ONLY = globals().get("RENDER_ONLY", False)
filled, parts, cut, nv0, el, tex = [], [], [], 0, np.zeros(1), []
if RENDER_ONLY:
    sc = bpy.data.scenes[SCENE]
    bpy.context.window.scene = sc
    me = bpy.data.objects["b1scan-clean"].data
else:
    old = bpy.data.scenes.get(SCENE)
    for o in list(bpy.data.objects):
        if o.name.startswith("b1scan-"):
            bpy.data.objects.remove(o, do_unlink=True)
    if old:
        bpy.data.scenes.remove(old)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.cameras, bpy.data.textures):
        for d in list(coll):
            if d.name.startswith("b1scan-") and d.users == 0:
                coll.remove(d)
    sc = bpy.data.scenes.new(SCENE)
    bpy.context.window.scene = sc
    sc.unit_settings.system, sc.unit_settings.scale_length = "METRIC", 1.0

    before = {"o": set(bpy.data.objects), "m": set(bpy.data.materials), "i": set(bpy.data.images),
              "me": set(bpy.data.meshes)}
    bpy.ops.import_scene.gltf(filepath=f"{SHARE}/{SCAN}")
    for key, coll in (("o", bpy.data.objects), ("m", bpy.data.materials), ("i", bpy.data.images), ("me", bpy.data.meshes)):
        for d in list(coll):
            if d not in before[key]:
                d.name = "b1scan-" + d.name
    meshes = [o for o in bpy.data.objects if o.name.startswith("b1scan-") and o.type == "MESH"]
    src = max(meshes, key=lambda o: len(o.data.vertices))
    src.name = "b1scan-mesh"
    src.hide_render = True
    tex = [i for i in bpy.data.images if i.name.startswith("b1scan-")]

    # ---------------------------------------------------------------- clean copy (world space, transforms applied)
    me = src.data.copy()
    me.name = "b1scan-clean"
    me.transform(src.matrix_world)
    bm = bmesh.new()
    bm.from_mesh(me)
    nv0 = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
    bm.verts.ensure_lookup_table()
    lab = [-1] * len(bm.verts)
    parts = []
    for s in range(len(bm.verts)):
        if lab[s] >= 0:
            continue
        st, idx = [s], []
        lab[s] = len(parts)
        while st:
            v = bm.verts[st.pop()]
            idx.append(v)
            for e in v.link_edges:
                w = e.other_vert(v)
                if lab[w.index] < 0:
                    lab[w.index] = len(parts)
                    st.append(w.index)
        parts.append(idx)
    drop = [v for p in parts if len(p) < MIN_PART for v in p]
    bmesh.ops.delete(bm, geom=drop, context="VERTS")
    # fill holes except the largest boundary (the body cut)
    bnd = [e for e in bm.edges if e.is_boundary]
    loops = []
    seen = set()
    for e0 in bnd:
        if e0 in seen:
            continue
        st, L = [e0], []
        seen.add(e0)
        while st:
            e = st.pop()
            L.append(e)
            for v in e.verts:
                for e2 in v.link_edges:
                    if e2.is_boundary and e2 not in seen:
                        seen.add(e2)
                        st.append(e2)
        loops.append(L)
    loops.sort(key=len, reverse=True)
    filled = []
    for L in loops[1:]:
        bmesh.ops.holes_fill(bm, edges=L, sides=0)
        filled.append(len(L))
    cut = loops[0] if loops else []
    el = np.array([e.calc_length() for e in bm.edges])
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("b1scan-clean", me)
    sc.collection.objects.link(ob)
co = np.zeros(len(me.vertices) * 3)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)

# ---------------------------------------------------------------- clay views (frontal to the face once aligned)
top = co[:, 2].max()
os.makedirs(f"{SHARE}/review/{ASSET}", exist_ok=True)
os.makedirs(f"{SHARE}/source/{ASSET}", exist_ok=True)
ap = f"{SHARE}/source/{ASSET}/align.json"
if globals().get("REFINE", True) and os.path.exists(ap):
    al = json.load(open(ap))
    R, t, s = np.array(al["R"]), np.array(al["t"]), al["s"]
    T = np.array(json.load(open(f"{SHARE}/source/{ASSET}/template_lm.json"))["lm"], dtype=float)
    ct = np.nanmean(T[[1, 33, 263, 152, 10]], 0)
    HEAD_C = (R.T @ ((ct - t) / s)).tolist()
    basis, ortho, mode = R.T, ORTHO / s, "aligned"
else:
    HEAD_C = globals().get("HEAD_C")
    if HEAD_C is None:
        hc = co[co[:, 2] > top - 0.13]
        HEAD_C = [float(np.median(hc[:, 0])), float(np.median(hc[:, 1])), float(top - 0.12)]
    basis, ortho, mode = np.eye(3), ORTHO, "scan axes"
gv = {}
exec(open(f"{SHARE}/scripts/head_b1_views.py").read(), gv)
gv["render_views"](sc, bpy.data.objects["b1scan-clean"], HEAD_C, basis, ortho, VIEW_RES, f"{ASSET}/scan_lm", SHARE,
                   f"source/{ASSET}/scan_views.json", YAW)

result = {"verts_raw": nv0, "verts_clean": len(me.vertices), "tris": sum(len(p.vertices) - 2 for p in me.polygons),
          "parts_dropped": sum(1 for p in parts if len(p) < MIN_PART), "holes_filled": filled,
          "cut_edges": len(cut), "edge_mm_p5_50_95": [round(float(np.percentile(el, p)) * 1000, 2) for p in (5, 50, 95)],
          "bbox": [co.min(0).round(3).tolist(), co.max(0).round(3).tolist()], "head_c": HEAD_C, "view_mode": mode,
          "textures": [(i.name, tuple(i.size)) for i in tex]}
