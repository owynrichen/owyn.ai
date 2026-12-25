"""How far each vertex of a head has to move to get back the relief of Owyn's scan that the wrap smoothed away: brow ridge,
the hollow above it and over the eyes, the edge of the cheek at the nasolabial fold (owyn-vwb.35). Runs on the Mac; numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b11_relief.py <share root> [SRC] [ASSET]

Reads export/models/<SRC>.raw.glb, the Scaniverse scan and its alignment (source/head-owyn-b1/wrap.json); writes
source/<ASSET>/relief.npz (Blender axes, metres: from his scan, so it stays on the share) for head_b11_build.py.
Only where the scan shows bare skin: not the lids (it was taken with the eyes shut), nose, mouth or anything under the beard.
"""
import glob, json, os, struct, sys
import numpy as np
import trimesh
from scipy.ndimage import gaussian_filter, map_coordinates

LIMIT = 2.2        # mm: beyond this it is misalignment, not relief
BROW_HAIR = 0.5    # mm the brow hair adds to the scan's surface
SIGMA = 2.0        # mm, about the scan's own resolution (its edges are 3 mm)
X, Y = np.arange(-75, 76, 1.0), np.arange(-100, 71, 1.0)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def read_glb(path):
    """{node: (positions, triangles)} in glTF axes; the raw export has plain float positions."""
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j, data = json.loads(b[20:20 + n]), b[28 + n:]

    def acc(i):
        a = j["accessors"][i]
        v = j["bufferViews"][a["bufferView"]]
        t = {5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a["componentType"]]
        k = {"SCALAR": 1, "VEC3": 3}[a["type"]]
        return np.frombuffer(data, t, a["count"] * k, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, k)
    out = {}
    for nd in j["nodes"]:
        if "mesh" in nd:
            p = j["meshes"][nd["mesh"]]["primitives"][0]
            out[nd["name"].split(".")[0]] = (acc(p["attributes"]["POSITION"]) + np.array(nd.get("translation", [0, 0, 0])), acc(p["indices"]).reshape(-1, 3).astype(int))
    return out


def depth(P, F):
    """the front surface's z on the grid"""
    D = np.full((len(Y), len(X)), -np.inf)
    T = P[F]
    lo, hi = T.min(1), T.max(1)
    for t in T[(hi[:, 0] >= X[0]) & (lo[:, 0] <= X[-1]) & (hi[:, 1] >= Y[0]) & (lo[:, 1] <= Y[-1])]:
        i = slice(max(0, int(np.ceil(t[:, 0].min() - X[0]))), int(np.floor(t[:, 0].max() - X[0])) + 1)
        j = slice(max(0, int(np.ceil(t[:, 1].min() - Y[0]))), int(np.floor(t[:, 1].max() - Y[0])) + 1)
        gx, gy = np.meshgrid(X[i], Y[j])
        e1, e2 = t[1] - t[0], t[2] - t[0]
        det = e1[0] * e2[1] - e2[0] * e1[1]
        if not gx.size or abs(det) < 1e-9:
            continue
        u = ((gx - t[0, 0]) * e2[1] - e2[0] * (gy - t[0, 1])) / det
        w = (e1[0] * (gy - t[0, 1]) - (gx - t[0, 0]) * e1[1]) / det
        z = np.where((u >= -1e-6) & (w >= -1e-6) & (u + w <= 1 + 1e-6), t[0, 2] + u * e1[2] + w * e2[2], -np.inf)
        D[j, i] = np.maximum(D[j, i], z)
    return D


def weight(x, y):
    a = np.abs(x)
    brow = smooth(7.5, 11, y) * (1 - smooth(44, 58, y)) * (1 - smooth(42, 54, a))
    cheek = smooth(8, 13, a) * (1 - smooth(40, 52, a)) * smooth(-46, -41, y) * (1 - smooth(-20, -13, y))
    # beside the nostril's wing, not on it
    wing = 1 - (1 - smooth(13, 17, a)) * (1 - smooth(-24, -20, y)) * smooth(-40, -36, y)
    # the cheek's edge is narrower than SIGMA: smoothing takes a third of it, given back here
    return np.maximum(brow, 1.5 * cheek * wing)


def main(share, SRC="head-owyn-b10", ASSET="head-owyn-b11"):
    h = read_glb(f"{share}/export/models/{SRC}.raw.glb")
    B, tris = h["head"]
    eyes = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
    mid, mm = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    H = (B - mid) / mm
    scan = trimesh.load(sorted(glob.glob(f"{share}/Scaniverse/*.glb"))[0], process=False)
    scan = trimesh.util.concatenate(list(scan.dump())) if hasattr(scan, "dump") else scan
    M = np.array(json.load(open(f"{share}/source/head-owyn-b1/wrap.json"))["M_scan_to_template"])
    v = scan.vertices
    v = np.c_[v[:, 0], -v[:, 2], v[:, 1]] @ M[:3, :3].T + M[:3, 3]
    S = (np.c_[v[:, 0], v[:, 2], -v[:, 1]] - mid) / mm
    ds, dh = depth(S, scan.faces), depth(H, tris)
    ok = np.isfinite(ds) & np.isfinite(dh)
    gx, gy = np.meshgrid(X, Y)
    d = np.where(ok, np.subtract(ds, dh, where=ok), 0)
    d -= BROW_HAIR * smooth(9, 12, gy) * (1 - smooth(17, 20, gy)) * smooth(8, 12, np.abs(gx)) * (1 - smooth(48, 54, np.abs(gx)))
    good = (ok & (np.abs(d) < 5)).astype(float)
    d = gaussian_filter(d * good, SIGMA) / (gaussian_filter(good, SIGMA) + 1e-6)
    d = LIMIT * np.tanh(d / LIMIT) * weight(gx, gy)
    at = [H[:, 1] - Y[0], H[:, 0] - X[0]]
    move = map_coordinates(d, at, order=1, cval=0)
    front = map_coordinates(np.where(np.isfinite(dh), dh, -99), at, order=0, cval=-99)
    N = trimesh.Trimesh(H, tris, process=False)
    _, first, inv = np.unique(np.round(B * 1e6).astype(int), axis=0, return_index=True, return_inverse=True)
    n = np.zeros((len(first), 3))
    f = N.face_normals * N.area_faces[:, None]
    for k in range(3):
        np.add.at(n, inv.ravel()[tris[:, k]], f)
    n = (n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12))[inv.ravel()]
    move *= (H[:, 2] > front - 3) * np.clip(n[:, 2], 0, 1)
    D = (move[:, None] * n) * mm
    b = lambda q: np.c_[q[:, 0], -q[:, 2], q[:, 1]]
    os.makedirs(f"{share}/source/{ASSET}", exist_ok=True)
    np.savez(f"{share}/source/{ASSET}/relief.npz", at=b(B), move=b(D))
    after = depth(H + D / mm, tris)

    def ridge(q):
        """how far the brow stands out over the forehead above it and the lid below it, mm"""
        o = {}
        for name, s in (("left", 1), ("right", -1)):
            c = [q[int(y - Y[0]), int(s * x - X[0])] for y in (33, 13, 8) for x in (24, 30, 36)]
            c = np.array(c).reshape(3, 3).mean(1)
            o[name] = [round(float(c[1] - c[0]), 1), round(float(c[1] - c[2]), 1)]
        return o

    def fold(q):
        """how far the cheek beside the fold stands out over the groove (x 18 against 12, at the nostril's height), mm"""
        return {n: round(float(np.mean([q[int(y - Y[0]), int(s * 18 - X[0])] - q[int(y - Y[0]), int(s * 12 - X[0])] for y in (-38, -36, -34)])), 1) for n, s in (("left", 1), ("right", -1))}
    print(json.dumps({"moved_mm": {"max": round(float(np.abs(move).max()), 2), "vertices": int((np.abs(move) > 0.1).sum())},
                      "brow over forehead, over lid": {k: ridge(q) for k, q in (("scan", ds), (SRC, dh), (ASSET, after))},
                      "cheek over fold": {k: fold(q) for k, q in (("scan", ds), (SRC, dh), (ASSET, after))}}, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:])
