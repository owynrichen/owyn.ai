"""Owyn's face scans against each other and against finished heads: what the scans agree on, and how far a head is from it
(owyn-vwb.37; docs/art/likeness-tests.md "Scans"). Numbers only: the scans' textures are never read here.

  ~/.cache/owyn-ai/realism-py/bin/python tools/likeness/scans.py <share root> [head id ...]
  ... scans.py <share root> --surface <placed.npz> head id ...   distance from each head's skin to each scan's surface, per area
  ... scans.py --self-test

The first scan is placed by b1's wrap.json; the second is registered to it by ICP on the bare face (forehead, brows, nose, cheeks:
not lids, mouth or beard), scale included. Then every surface is compared in face mm (origin between the eyes, 60 mm apart):
depth per region, nose width by height, how far the skin under the eyes stands out. Writes nothing, but --surface keeps both
scans' placed surfaces (no texture) in placed.npz, for tools/blender/head_b13_nose.py.
"""
import glob, itertools, json, os, sys
import numpy as np
import trimesh
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../blender"))
from head_b11_relief import depth, read_glb, X, Y

BASE = "head-owyn-b10"
# boxes in face mm (|x| from, to, y from, to)
REGIONS = {"nose bridge": (0, 9, -8, 8), "beside the bridge": (9, 16, -10, 6), "brow": (12, 45, 10, 20), "between the brows": (0, 11, 9, 24),
           "under the eyes": (16, 42, -24, -12), "cheek": (22, 46, -40, -26), "beside the fold": (14, 24, -46, -32),
           "forehead": (0, 40, 26, 46), "nose tip and wings": (0, 18, -44, -24), "lips": (0, 24, -76, -56)}

# the same for --surface, finer and further down; chin, jaw and the lip's surroundings are his beard's surface on the scans
AREAS = {"forehead": (0, 40, 26, 46), "brow": (12, 45, 10, 20), "radix and bridge": (0, 9, -24, 8), "nose tip": (0, 8, -46, -28), "alae": (9, 18, -46, -30),
         "under the eyes": (16, 42, -24, -12), "cheeks": (24, 50, -46, -26), "nasolabial fold": (18, 30, -60, -42), "lips": (0, 24, -76, -56),
         "chin": (0, 18, -106, -84), "jaw": (30, 62, -96, -66)}


def rigid_face(p):
    x, y = np.abs(p[:, 0]), p[:, 1]
    lids = (x > 13) & (x < 48) & (y > -11) & (y < 9)
    return (x < 55) & (y > -42) & (y < 48) & (p[:, 2] > -45) & ~lids


def icp(src, surface, M, it=60, scale=False, keep=.85):
    """point-to-plane: src points onto the surface (points, normals), starting at M; returns M and the trimmed rms (mm)"""
    P, N = surface
    tree = cKDTree(P)
    for i in range(it):
        q = src @ M[:3, :3].T + M[:3, 3]
        reach = max(6, 40 * .85 ** i)
        d, j = tree.query(q, distance_upper_bound=reach)
        ok = np.isfinite(d)
        if ok.mean() < .6:
            return M, 99.
        ok &= d <= np.quantile(d[ok], keep)
        x, n = q[ok], N[j[ok]]
        c = x.mean(0)
        e = ((P[j[ok]] - x) * n).sum(1)
        A = np.c_[np.cross(x - c, n), n, ((x - c) * n).sum(1)]
        if not scale:
            A = A[:, :6]
        w = 1 / (1 + (e / 2) ** 2)
        v = np.linalg.lstsq((A * w[:, None]).T @ A + np.eye(A.shape[1]) * 1e-3, (A * w[:, None]).T @ e, rcond=None)[0]
        U = np.eye(4)
        U[:3, :3] = trimesh.transformations.rotation_matrix(np.linalg.norm(v[:3]), v[:3])[:3, :3] * (1 + v[6] if scale else 1)
        U[:3, 3] = c + v[3:6] - U[:3, :3] @ c
        M = U @ M
        if not .6 < np.cbrt(np.linalg.det(M[:3, :3])) < 1.7:   # shrunk to a point: nowhere near
            return M, 99.
    return M, float(np.sqrt((e ** 2).mean()))


def sample(m, n):
    p, f = trimesh.sample.sample_surface(m, n, seed=1)
    return p, m.face_normals[f]


def load(path):
    s = trimesh.load(path, process=False)
    return trimesh.util.concatenate(list(s.dump())) if hasattr(s, "dump") else s


def place(share, heads):
    """{name: depth map}, face mm; and the second scan's registration"""
    h = read_glb(f"{share}/export/models/{BASE}.raw.glb")
    eyes = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
    mid, mm = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    paths = sorted(glob.glob(f"{share}/Scaniverse/*.glb"))
    a, b = load(paths[0]), load(paths[1])
    M = np.array(json.load(open(f"{share}/source/head-owyn-b1/wrap.json"))["M_scan_to_template"])
    v = np.c_[a.vertices[:, 0], -a.vertices[:, 2], a.vertices[:, 1]] @ M[:3, :3].T + M[:3, 3]
    a.vertices = (np.c_[v[:, 0], v[:, 2], -v[:, 1]] - mid) / mm
    scale = np.cbrt(np.linalg.det(M[:3, :3])) / mm
    pa, _ = sample(a, 400000)
    face = pa[rigid_face(pa)]
    # start: both are upright, in metres and roughly facing +z; the nose tips together
    pb, nb = sample(b, 300000)
    pb = pb * scale
    starts = []
    tip = lambda q: q[np.argmax(q[:, 2])]
    nose = tip(pa[(np.abs(pa[:, 0]) < 12) & (np.abs(pa[:, 1] + 32) < 14)])
    for yaw, pitch, size in itertools.product(np.radians([-30, -15, 0, 15, 30]), np.radians([-15, 0, 15]), (1, 1.2, 1.45)):   # a phone scan's size can be far off
        R = trimesh.transformations.euler_matrix(pitch, yaw, 0, "sxyz")[:3, :3]
        q = size * pb @ R.T
        top = np.quantile(q[:, 1], .9995)
        up = q[:, 1] > top - 230
        q, n = q[up], (nb @ R.T)[up]
        head = q[(q[:, 1] > top - 160) & (q[:, 1] < top - 60)]   # above the chin and the collar
        N = np.eye(4)
        N[:3, :3], N[:3, 3] = size * R, nose - tip(head)
        U, rms = icp(face[::max(1, len(face) // 1500)], (q + N[:3, 3], n), np.eye(4), 45, scale=True)
        starts.append((rms, float(np.degrees(yaw)), float(np.degrees(pitch)), size, np.linalg.inv(U) @ N))
    starts.sort(key=lambda v: v[0])
    M2, rms = starts[0][4], starts[0][0]
    # the other way round and finer: the face of the first scan onto all of the second
    q = pb @ M2[:3, :3].T + M2[:3, 3]
    near = (np.abs(q) < 130).all(1)
    U, rms = icp(face, (q[near], (nb @ M2[:3, :3].T / np.cbrt(np.linalg.det(M2[:3, :3])))[near]), np.eye(4), 60, scale=True)
    M2 = np.linalg.inv(U) @ M2
    b.vertices = (b.vertices * scale) @ M2[:3, :3].T + M2[:3, 3]
    maps = {"scan 1": depth(a.vertices, a.faces), "scan 2": depth(b.vertices, b.faces)}
    for n in heads:
        g = read_glb(f"{share}/export/models/{n}.raw.glb")["head"]
        maps[n] = depth((g[0] - mid) / mm, g[1])
    return maps, {"rms_mm": round(rms, 2), "scale_vs_scan1": round(float(np.cbrt(np.linalg.det(M2[:3, :3]))), 4),
                  "other_starts_rms": [round(v[0], 2) for v in starts[1:8]], "start": starts[0][1:4]}, (a, b, M2, scale)


def texel(m):
    """median mm per texel of a scan's skin image on the face (its size is all that is read of it)"""
    im = m.visual.material.baseColorTexture
    t = m.vertices[m.faces]
    f = rigid_face(t.mean(1))
    uv = m.visual.uv[m.faces][f] * im.size
    a = np.linalg.norm(np.cross(t[f, 1] - t[f, 0], t[f, 2] - t[f, 0]), axis=1)
    e, g = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    b = np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0])
    ok = b > 1e-6
    return round(float(np.median(np.sqrt(a[ok] / b[ok]))), 3)


def box(r):
    gx, gy = np.meshgrid(X, Y)
    x0, x1, y0, y1 = REGIONS[r]
    return (np.abs(gx) >= x0) & (np.abs(gx) <= x1) & (gy >= y0) & (gy <= y1)


def smoothed(z, sigma=1.5):
    ok = np.isfinite(z)
    return np.where(ok, gaussian_filter(np.where(ok, z, 0), sigma) / (gaussian_filter(ok.astype(float), sigma) + 1e-6), np.nan)


def nose_width(z, y, down):
    """how wide the nose is `down` mm behind its ridge at height y (mm), both sides"""
    row = z[int(y - Y[0])]
    mid = np.abs(X) < 6
    k = np.flatnonzero(mid)[np.nanargmax(row[mid])]
    level, w = row[k] - down, 0.
    for s in (1, -1):
        i = k
        while 0 < i < len(row) - 1 and row[i] > level:
            i += s
        w += abs(X[i] - X[k]) - (level - row[i]) / max(row[i - s] - row[i], 1e-6)
    return float(w)


def puff(z):
    """how far the skin under the eyes stands out from a line between the lid's edge and the cheek (mm), mean of both sides"""
    at = lambda x, y: z[int(y - Y[0]), int(x - X[0])]
    return float(np.mean([at(s * x, -17) - (.5 * at(s * x, -11) + .5 * at(s * x, -23)) for s in (1, -1) for x in range(20, 41, 2)]))


def measures(z):
    z = smoothed(z)
    o = {f"nose width at y {y}, {d} mm down": nose_width(z, y, d) for y in (14, 9, 4, -2) for d in (3, 5)}
    o["under-eye bulge"] = puff(z)
    v = z[box("under the eyes")]
    c = z[box("cheek")]
    o["under-eye depth over the cheek"] = float(np.nanmean(v) - np.nanmean(c))
    at = lambda x, y: np.mean([z[int(y - Y[0]), int(s * x - X[0])] for s in (1, -1)])
    o["brow over the forehead"] = float(np.mean([at(x, 13) - at(x, 33) for x in (24, 30, 36)]))
    o["cheek over the fold"] = float(np.mean([at(18, y) - at(12, y) for y in (-38, -36, -34)]))
    return {k: round(v, 2) for k, v in o.items()}


def compare(p, q):
    """per region: mean offset, spread around it (mm), after the smoothing of both"""
    d = smoothed(q) - smoothed(p)
    d = np.where(np.abs(d) < 8, d, np.nan)
    return {r: [round(float(np.nanmean(d[box(r)])), 2), round(float(np.nanstd(d[box(r)])), 2)] for r in REGIONS}


def distances(head, scan):
    """per area: median and 90th percentile distance from the head's skin to the scan's surface, and how far the skin stands
    out from it on average (+ = in front); mm, points facing the same way"""
    p, n = head
    q, m = scan
    d, j = cKDTree(q).query(p, 24, distance_upper_bound=12, workers=-1)
    ok = np.isfinite(d)
    j = np.where(ok, j, 0)
    d = np.where(ok & ((m[j] * n[:, None]).sum(-1) > .5), d, np.inf)
    k = d.argmin(1)
    r = np.arange(len(p))
    d, j = d[r, k], j[r, k]
    side = ((p - q[j]) * m[j]).sum(1)
    x, o = np.abs(p[:, 0]), {}
    for a, (x0, x1, y0, y1) in AREAS.items():
        t = (x >= x0) & (x <= x1) & (p[:, 1] >= y0) & (p[:, 1] <= y1) & (n[:, 2] > .15) & (p[:, 2] > -25) & np.isfinite(d)
        o[a] = [round(float(v), 2) for v in (np.median(d[t]), np.percentile(d[t], 90), side[t].mean())]
    return o


def surface(share, out, heads):
    _, reg, (a, b, *_) = place(share, [])
    np.savez(out, a=a.vertices, af=a.faces, b=b.vertices, bf=b.faces)
    h = read_glb(f"{share}/export/models/{BASE}.raw.glb")
    eyes = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
    mid, mm = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    pts = {}
    for name, m in (("scan 1", a), ("scan 2", b)):
        t = np.abs(m.vertices[m.faces]).max((1, 2)) < 130
        pts[name] = sample(trimesh.Trimesh(m.vertices, m.faces[t], process=False), 1500000)
    skin = {}
    for name in heads:
        v, f = read_glb(f"{share}/export/models/{name}.raw.glb")["head"]
        skin[name] = sample(trimesh.Trimesh((v - mid) / mm, f, process=False), 200000)
    print(json.dumps({"registration": reg}))
    print("| mm: median / 90th / mean side (+ = in front) | " + " | ".join(f"{n} to {k}" for k in pts for n in heads) + " |\n|" + "---|" * (1 + 2 * len(heads)))
    d = {(n, k): distances(skin[n], pts[k]) for k in pts for n in heads}
    for r in AREAS:
        print(f"| {r} | " + " | ".join("{} / {} / {:+}".format(*d[n, k][r]) for k in pts for n in heads) + " |")


def self_test():
    """a made-up bumpy face, moved, turned and shrunk by a third, comes back"""
    gx, gy = np.meshgrid(np.arange(-60, 61, 2.), np.arange(-60, 61, 2.))
    z = -.006 * (gx ** 2 + .6 * gy ** 2) + 22 * np.exp(-(gx / 9) ** 2 - ((gy + 25) / 16) ** 2) - 6 * np.exp(-((np.abs(gx) - 30) / 9) ** 2 - (gy / 8) ** 2)
    n = np.stack([-np.gradient(z, 2, axis=1), -np.gradient(z, 2, axis=0), np.ones_like(z)], -1).reshape(-1, 3)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    p = np.stack([gx, gy, z], -1).reshape(-1, 3)
    M = trimesh.transformations.euler_matrix(.08, -.12, .05)
    M[:3, :3] *= .9
    M[:3, 3] = [3, -4, 5]
    inner = p[(np.abs(p[:, :2]) < 45).all(1)]
    got, rms = icp((inner - M[:3, 3]) @ np.linalg.inv(M[:3, :3]).T, (p, n), np.eye(4), 60, scale=True)
    assert np.abs(got - M).max() < .05 and rms < .05, (got, rms)
    X0 = np.where(np.abs(X) < 60, -np.abs(X) * .5, np.nan)
    assert abs(nose_width(np.tile(X0, (len(Y), 1)), 0, 4) - 16) < .1
    flat = np.stack([*np.meshgrid(np.arange(-60, 61, .5), np.arange(-110, 50, .5)), np.zeros((320, 242))], -1).reshape(-1, 3)
    up = np.tile([0., 0, 1], (len(flat), 1))
    assert all(np.allclose(v, [2, 2, 2], atol=.01) for v in distances((flat + [0, 0, 2], up), (flat, up)).values())
    print("ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        sys.exit(self_test())
    share, *heads = sys.argv[1:]
    if heads[:1] == ["--surface"]:
        sys.exit(surface(share, heads[1], heads[2:]))
    maps, reg, (a, b, *_) = place(share, heads or [BASE])
    both = np.nanmean(np.stack([np.where(np.isfinite(maps[k]), maps[k], np.nan) for k in ("scan 1", "scan 2")]), 0)
    reg["mm per texel on the face"] = [texel(a), texel(b)]
    print(json.dumps({"registration": reg, "scan 2 - scan 1": compare(maps["scan 1"], maps["scan 2"]),
                      **{f"{n} - scans' mean": compare(both, maps[n]) for n in maps if not n.startswith("scan")},
                      "measures": {n: measures(z) for n, z in maps.items()}}, indent=None).replace('}, "', '},\n"'))
