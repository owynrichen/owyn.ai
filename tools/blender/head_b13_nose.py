"""head-owyn-b13's nose (owyn-9ah.112): narrower where it meets the brow, a sharper bridge, a smaller tip, wings nearer the scans'
width and their rims more arched. Owyn's notes on b12, as smooth moves of the skin; measured on both Scaniverse scans. Mac, numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b13_nose.py <share root> [KEY=value ...]

Reads export/models/<SRC>.raw.glb, writes source/<ASSET>/nose.npz (Blender axes, metres) for head_b13_build.py and prints the
measures of <SRC>, the result and, with source/<ASSET>/scans-placed.npz (tools/likeness/scans.py --surface), both scans.
Every shape key keeps its movement: the build moves the resting face and all keys by the same amount.
Sizes in face mm (origin between the eyes, 60 mm apart, y up, z forward).
"""
import json, os, sys
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../likeness"))
from head_b11_relief import read_glb  # noqa: E402

P0 = {"RADIX": 0.12, "BRIDGE": 0.07, "WINGS": 0.025,      # how much narrower: beside the inner eye corners, halfway down, at the wings
      "CREST": 0.9, "FLANK": 0.2,                        # mm the ridge comes forward and the skin beside it goes back
      "TIP_NARROW": 0.08, "TIP_BACK": 0.1, "TIP_UP": 0.4,
      "RIM": 2.0}                                        # mm the middle of each nostril's outer rim goes up


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def window(x, a, b, c, d):
    return smooth(a, b, x) * (1 - smooth(c, d, x))


def move(p, ridge, P):
    """Displacement of points in face mm; ridge = x of the nose's middle."""
    x, y, z = p[:, 0] - ridge, p[:, 1], p[:, 2]
    a = np.abs(x)
    nose = smooth(8, 13, z)                      # not the inside of the head behind it
    # narrower: full on the nose, gone where the cheek and the inner eye corner begin
    k = np.interp(y, [-54, -46, -38, -26, -14, -2, 8, 18], [0, P["WINGS"], P["WINGS"], P["BRIDGE"], P["BRIDGE"], P["RADIX"], P["RADIX"] * .8, 0])
    end = np.interp(y, [-46, -34, -20, -8, 4, 14], [27, 27, 21, 16, 15, 20])
    start = np.interp(y, [-46, -34, -20, -8, 4, 14], [16, 15, 11, 8, 7, 9])
    d = np.zeros_like(p)
    d[:, 0] -= x * k * (1 - smooth(start, end, a)) * nose
    bridge = window(y, -36, -24, -2, 9)
    d[:, 2] += nose * bridge * (P["CREST"] * np.exp(-(a / 2.6) ** 2) - P["FLANK"] * np.exp(-((a - 6.5) / 3.0) ** 2))
    tip = np.exp(-((y + 40) / 7.5) ** 2) * smooth(24, 33, z) * (1 - smooth(10, 16, a))
    d[:, 0] -= x * P["TIP_NARROW"] * tip
    d[:, 2] -= P["TIP_BACK"] * tip * smooth(28, 37, z)
    d[:, 1] += P["TIP_UP"] * tip * (1 - smooth(-44, -36, y))
    rim = window(a, 7, 10.5, 17, 21) * window(z, 14, 21.5, 23.5, 32) * (1 - smooth(-44, -36, y)) * smooth(-54, -49, y)
    d[:, 1] += P["RIM"] * rim
    return d


# ---------------------------------------------------------------- measures
def rays(v, f):
    import trimesh
    m = trimesh.Trimesh(v, f, process=False)
    keep = (np.abs(m.triangles[:, :, 0]).min(1) < 40) & (m.triangles[:, :, 1].max(1) > -60) & (m.triangles[:, :, 1].min(1) < 30)
    m.update_faces(keep)
    return m


def front(v, f, step=0.5):
    """Front surface z on a fine grid over the nose: x -30..30, y -56..24."""
    X, Y = np.arange(-30, 30 + step / 2, step), np.arange(-56, 24 + step / 2, step)
    D = np.full((len(Y), len(X)), -np.inf)
    T = v[f]
    lo, hi = T.min(1), T.max(1)
    for t in T[(hi[:, 0] >= X[0]) & (lo[:, 0] <= X[-1]) & (hi[:, 1] >= Y[0]) & (lo[:, 1] <= Y[-1]) & (hi[:, 2] > -20)]:
        i = slice(max(0, int(np.ceil((t[:, 0].min() - X[0]) / step))), int(np.floor((t[:, 0].max() - X[0]) / step)) + 1)
        j = slice(max(0, int(np.ceil((t[:, 1].min() - Y[0]) / step))), int(np.floor((t[:, 1].max() - Y[0]) / step)) + 1)
        gx, gy = np.meshgrid(X[i], Y[j])
        e1, e2 = t[1] - t[0], t[2] - t[0]
        det = e1[0] * e2[1] - e2[0] * e1[1]
        if not gx.size or abs(det) < 1e-9:
            continue
        u = ((gx - t[0, 0]) * e2[1] - e2[0] * (gy - t[0, 1])) / det
        w = (e1[0] * (gy - t[0, 1]) - (gx - t[0, 0]) * e1[1]) / det
        z = np.where((u >= -1e-6) & (w >= -1e-6) & (u + w <= 1 + 1e-6), t[0, 2] + u * e1[2] + w * e2[2], -np.inf)
        D[j, i] = np.maximum(D[j, i], z)
    return X, Y, D


def width(X, row, level):
    k = np.argmax(np.where(np.abs(X) < 8, row, -np.inf))
    o = 0.0
    for s in (1, -1):
        i = k
        while 0 < i < len(X) - 1 and row[i] > level:
            i += s
        t = (row[i - s] - level) / max(row[i - s] - row[i], 1e-6)
        o += abs(X[i - s] - X[k]) + min(t, 1) * abs(X[1] - X[0])
    return o


def measures(v, f):
    X, Y, D = front(v, f)
    at = lambda y: np.mean([D[int(round((q - Y[0]) / (Y[1] - Y[0])))] for q in (y - 1, y - .5, y, y + .5, y + 1)], 0)
    top = lambda r: float(np.max(r[np.abs(X) < 8]))
    o = {}
    for y in (10, 6, 2, -2, -6):
        o[f"width at y {y}, 3 mm behind the ridge"] = width(X, at(y), top(at(y)) - 3)
    for y in (-12, -18, -24):
        o[f"bridge width at y {y}, 3 mm behind"] = width(X, at(y), top(at(y)) - 3)
    R = []                                                 # crest: circle through the ridge and what lies 3 mm to its sides
    for y in np.arange(-24, 1, 2.0):
        r = at(y)
        x0 = X[np.argmax(np.where(np.abs(X) < 6, r, -np.inf))]
        z = np.interp([x0 - 3.5, x0, x0 + 3.5], X, r)
        R.append((z[1] - (z[0] + z[2]) / 2) * 2 / 3.5 ** 2)
    o["bridge crest curvature, 1/mm"] = float(np.mean(R))
    o["bridge crest radius, mm"] = float(1 / max(np.mean(R), 1e-3))
    prof = np.array([top(D[j]) for j in range(len(Y))])
    lo = (Y > -50) & (Y < -28)
    tipz, tipy = float(prof[lo].max()), float(Y[lo][np.argmax(prof[lo])])
    o["tip projection over the radix, mm"] = tipz - float(prof[(Y > -4) & (Y < 6)].min())
    r = at(tipy)
    o["tip width 3 mm behind, mm"], o["tip width 6 mm behind, mm"] = width(X, r, tipz - 3), width(X, r, tipz - 6)
    box = np.where(np.abs(Y[:, None] - tipy) < 12, np.clip(D - (tipz - 8), 0, None), 0)
    o["tip volume in front of 8 mm behind it, cm3"] = float(box.sum() * (X[1] - X[0]) ** 2 / 1000)
    o["wing width, mm"] = max(width(X, at(y), top(at(y)) - 16) for y in (-44, -42, -40, -38, -36, -34))
    return {k: round(x, 3 if "1/mm" in k or "cm3" in k else 1) for k, x in o.items()}


def rim_arch(v0, heads, f):
    """How far the middle of each wing's lower rim stands over the line between its ends (mm), seen from the side: the same points of
    the skin on every head, picked on the first (v0). The scans have no nostrils, so only heads have it."""
    import trimesh
    m = trimesh.Trimesh(v0, f, process=False)
    p, i = trimesh.sample.sample_surface(m, 1500000, seed=1)
    w = trimesh.triangles.points_to_barycentric(m.triangles[i], p)
    n, o = m.face_normals[i], []
    zs = np.arange(21, 31, 1.0)
    rims = []
    for s in (1, -1):
        q = (p[:, 0] * s > 7) & (p[:, 0] * s < 20) & (p[:, 1] > -54) & (p[:, 1] < -30) & (n[:, 0] * s > .45)   # the wing's outer skin
        k = [np.flatnonzero(q & (np.abs(p[:, 2] - z) < .5)) for z in zs]
        rims.append([j[p[j, 1] <= np.percentile(p[j, 1], 3)] for j in k])
    for v in heads:
        g = np.einsum("nc,ncd->nd", w, v[f[i]])
        for rim in rims:
            z, y = (np.array([g[j, c].mean() for j in rim]) for c in (2, 1))
            o.append(float(np.max(y - np.interp(z, z[[0, -1]], y[[0, -1]]))))
    return o


def main(argv):
    share, args = argv[0], dict(a.split("=", 1) for a in argv[1:])
    SRC, ASSET = args.pop("SRC", "head-owyn-b12"), args.pop("ASSET", "head-owyn-b13")
    P = {**P0, **{k: float(v) for k, v in args.items()}}
    assert set(P) == set(P0), set(P) - set(P0)
    h = read_glb(f"{share}/export/models/{SRC}.raw.glb")
    B, tris = h["head"]
    eyes = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
    mid, mm = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    H = (B - mid) / mm
    d = move(H, 0.0, P)
    d[np.linalg.norm(d, axis=1) < 0.01] = 0
    b = lambda q: np.c_[q[:, 0], -q[:, 2], q[:, 1]]
    os.makedirs(f"{share}/source/{ASSET}", exist_ok=True)
    np.savez(f"{share}/source/{ASSET}/nose.npz", at=b(B), move=b(d * mm))
    M = {SRC: (H, tris), ASSET: (H + d, tris)}
    f = f"{share}/source/{ASSET}/scans-placed.npz"
    if os.path.exists(f):
        s = np.load(f)
        M |= {"scan 1": (s["a"], s["af"]), "scan 2": (s["b"], s["bf"])}
    out = {n: measures(*q) for n, q in M.items()}
    a = rim_arch(H, (H, H + d), tris)
    for n, q in ((SRC, a[:2]), (ASSET, a[2:])):
        out[n] |= dict(zip(("rim arch left, mm", "rim arch right, mm"), (round(x, 1) for x in q)))
    print("| | " + " | ".join(out) + " |\n|" + "---|" * (len(out) + 1))
    for k in out[SRC]:
        print(f"| {k} | " + " | ".join(str(out[n].get(k, '-')) for n in out) + " |")
    print(json.dumps({"params": P, "moved_mm_max": round(float(np.linalg.norm(d, axis=1).max()), 2), "vertices": int((np.abs(d).sum(1) > 0).sum())}))
    return M


if __name__ == "__main__":
    main(sys.argv[1:])
