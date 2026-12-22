"""head-owyn-a3 shared helpers (exec'd by the other head_a3_* scripts; no side effects on import).

- landmarks3d(): MediaPipe landmarks of the current mesh (source/head-owyn-a2/fit2.json "centers": a clay ortho front
  render of the same head geometry) raycast onto the head, so hair regions are placed in face units.
- face_frame(): eye-midpoint origin, x along the eye line, z up, y into the head; unit = IOD (outer eye corners).
- bind()/transfer_keys(): card vertices bound to the nearest head triangle (barycentric point + offset in the
  triangle's frame) and re-posed for every head shape key, so hair follows jawOpen/visemes/blinks/brows. Bindings
  use head triangle indices only: on a head with the same template topology (Track B wrap) re-run bind on the new
  basis and the keys come out of the new head's keys.
"""
import json
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def head_object(col):
    return [o for o in col.objects if o.type == "MESH" and o.name.split(".")[0] == "head"][0]


def tri_data(me, co=None):
    me.calc_loop_triangles()
    tris = np.zeros(len(me.loop_triangles) * 3, dtype=np.int64)
    me.loop_triangles.foreach_get("vertices", tris)
    tris = tris.reshape(-1, 3)
    if co is None:
        co = np.zeros(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
    return co, tris


def landmarks3d(head, fit_path):
    """468x3 world-space (head has identity transform) landmarks, NaN where the ray misses."""
    fit = json.load(open(fit_path))
    res, k = fit["res"], fit["ortho"] / fit["res"]
    camx, camy, camz = fit["cam"]
    co, tris = tri_data(head.data)
    bvh = BVHTree.FromPolygons([Vector(c) for c in co], tris.tolist())
    out = np.full((468, 3), np.nan)
    for i, (px, py) in enumerate(fit["centers"]):
        x = (px - res / 2) * k + camx
        z = camz - (py - res / 2) * k
        hit = bvh.ray_cast(Vector((x, camy, z)), Vector((0, 1, 0)))
        if hit[0] is not None:
            out[i] = hit[0][:]
    return out


def face_frame(L):
    eye_l = np.nanmean(L[[33, 133]], 0)
    eye_r = np.nanmean(L[[362, 263]], 0)
    o = (eye_l + eye_r) / 2
    iod = float(np.linalg.norm(L[263] - L[33]))
    return o, iod


def boundary_loops(me):
    """Vertex loops of open boundaries (eye openings, neck cut)."""
    from collections import defaultdict
    cnt = defaultdict(int)
    for p in me.polygons:
        vs = p.vertices
        for i in range(len(vs)):
            cnt[tuple(sorted((vs[i], vs[(i + 1) % len(vs)])))] += 1
    adj = defaultdict(list)
    for (a, b), c in cnt.items():
        if c == 1:
            adj[a].append(b)
            adj[b].append(a)
    seen, loops = set(), []
    for s in adj:
        if s in seen:
            continue
        loop, prev, cur = [s], None, s
        seen.add(s)
        while True:
            nxt = [n for n in adj[cur] if n != prev and n not in seen]
            if not nxt:
                break
            prev, cur = cur, nxt[0]
            seen.add(cur)
            loop.append(cur)
        loops.append(loop)
    return loops


def _frames(co, tris):
    a, b, c = co[tris[:, 0]], co[tris[:, 1]], co[tris[:, 2]]
    e1 = b - a
    e1 /= np.linalg.norm(e1, axis=1, keepdims=True) + 1e-12
    n = np.cross(b - a, c - a)
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    e2 = np.cross(n, e1)
    return a, b, c, e1, e2, n


def bind(points, co, tris):
    """points Nx3 -> (tri index, barycentric Nx3, local offset Nx3)."""
    bvh = BVHTree.FromPolygons([Vector(c) for c in co], tris.tolist())
    a, b, c, e1, e2, n = _frames(co, tris)
    ti = np.zeros(len(points), dtype=np.int64)
    q = np.zeros((len(points), 3))
    for i, p in enumerate(points):
        loc, _, idx, _ = bvh.find_nearest(Vector(p))
        ti[i], q[i] = idx, loc[:]
    A, B, C = a[ti], b[ti], c[ti]
    v0, v1, v2 = B - A, C - A, q - A
    d00, d01, d11 = (v0 * v0).sum(1), (v0 * v1).sum(1), (v1 * v1).sum(1)
    d20, d21 = (v2 * v0).sum(1), (v2 * v1).sum(1)
    den = d00 * d11 - d01 * d01 + 1e-18
    w1 = (d11 * d20 - d01 * d21) / den
    w2 = (d00 * d21 - d01 * d20) / den
    bary = np.stack([1 - w1 - w2, w1, w2], 1)
    d = points - q
    off = np.stack([(d * e1[ti]).sum(1), (d * e2[ti]).sum(1), (d * n[ti]).sum(1)], 1)
    return ti, bary, off


def pose(binding, co, tris):
    ti, bary, off = binding
    a, b, c, e1, e2, n = _frames(co, tris)
    q = a[ti] * bary[:, :1] + b[ti] * bary[:, 1:2] + c[ti] * bary[:, 2:3]
    return q + off[:, :1] * e1[ti] + off[:, 1:2] * e2[ti] + off[:, 2:3] * n[ti]


def transfer_keys(head, obj, binding, min_delta=5e-5):
    """Adds Basis + every head key that moves the bound mesh by >= min_delta m. Returns {key: max delta mm}."""
    me = obj.data
    if me.shape_keys:
        obj.shape_key_clear()
    _, tris = tri_data(head.data)
    kb = head.data.shape_keys.key_blocks
    n = len(head.data.vertices)
    basis = np.zeros(n * 3)
    kb[0].data.foreach_get("co", basis)
    base_pts = pose(binding, basis.reshape(-1, 3), tris)
    obj.shape_key_add(name="Basis", from_mix=False)
    moved = {}
    buf = np.zeros(n * 3)
    for k in kb[1:]:
        k.data.foreach_get("co", buf)
        pts = pose(binding, buf.reshape(-1, 3), tris)
        dmax = float(np.linalg.norm(pts - base_pts, axis=1).max())
        if dmax < min_delta:
            continue
        sk = obj.shape_key_add(name=k.name, from_mix=False)
        sk.data.foreach_set("co", pts.ravel())
        moved[k.name] = round(dmax * 1000, 2)
    return moved
