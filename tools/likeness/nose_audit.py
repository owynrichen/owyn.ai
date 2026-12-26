"""How wide is the nose, measured another way (owyn-9ah.116): cross-sections perpendicular to the nose's own axis, at fixed fractions
from the sellion (deepest point of the ridge) to the tip. The table of tools/blender/head_b13_nose.py cuts at heights under the eye line
instead, so a head whose sellion or tilt differs is compared at another part of the nose. Numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/likeness/nose_audit.py <share root> <placed.npz> [head id ...]
  ... nose_audit.py --self-test

Prints, per head and scan: where the axis is, the widths 2, 4, 6 and 8 mm below the crest at each fraction, the angle between the side
walls, and widths over the wings' (free of scale). Then what each doubt is worth in mm: the height, the scale, a scan's smoothing.
"""
import os, sys
import numpy as np
import trimesh
from scipy.ndimage import gaussian_filter1d
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../blender"))
from head_b11_relief import read_glb  # noqa: E402

T = (-.15, 0, .15, .3, .45, .6)                    # 0 = sellion, 1 = tip; bone ends near .4
DOWN = (2, 4, 6, 8)
S = np.arange(-24, 24.01, .25)


def crop(v, f):
    c = v[f]
    k = (np.abs(c[..., 0]).max(1) < 45) & (c[..., 1].min(1) > -62) & (c[..., 1].max(1) < 34) & (c[..., 2].max(1) > -22)
    return trimesh.Trimesh(v, f[k], process=False)


def cast(m, o, d):
    """height of the first surface met from above: rays from o along -d, or nan. Plain Moller-Trumbore in blocks"""
    t = m.triangles
    e1, e2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    h = np.cross(-d, e2)
    a = (e1 * h).sum(1)
    ok = np.abs(a) > 1e-9
    t, e1, e2, h, a = t[ok], e1[ok], e2[ok], h[ok], a[ok]
    out = np.full(len(o), np.nan)
    for i, p in enumerate(o):
        s = p - t[:, 0]
        u = (s * h).sum(1) / a
        q = np.cross(s, e1)
        w = (q @ -d) / a
        r = (e2 * q).sum(1) / a
        k = (u >= -1e-6) & (w >= -1e-6) & (u + w <= 1 + 1e-6) & (r > 0)
        if k.any():
            out[i] = r[k].min()
    return out


def section(m, at, up):
    """profile across the nose through `at`, looking along `up`: height over `at` at each of S"""
    o = at + up * 40 + np.c_[S, np.zeros((len(S), 2))]
    return 40 - cast(m, o, up)


def crest(m):
    ys = np.arange(-54, 22, 1.0)
    z = np.array([np.nanmax(section(m, np.array([0, y, 0.]), np.array([0, 0, 1.]))[np.abs(S) < 5]) for y in ys])
    return ys, gaussian_filter1d(z, 1.5)


def axis(m):
    ys, z = crest(m)
    k = (ys > -10) & (ys < 14)
    # deepest under the line from the brow to the tip, not lowest z: that one moves with the head's tilt
    tip = np.flatnonzero(ys < -26)[np.argmax(z[ys < -26])]
    top = np.flatnonzero(ys > 14)[np.argmax(z[(ys > 14)])]
    line = np.interp(ys, [ys[tip], ys[top]], [z[tip], z[top]])
    s = np.flatnonzero(k)[np.argmin((z - line)[k])]
    A, B = np.array([0, ys[s], z[s]]), np.array([0, ys[tip], z[tip]])
    return A, B


def width(p, down):
    k = np.argmax(np.where(np.abs(S) < 7, np.nan_to_num(p, nan=-99), -np.inf))
    level, o = p[k] - down, 0.
    for s in (1, -1):
        i = k
        while 0 < i < len(S) - 1 and p[i] > level:
            i += s
        if not np.isfinite(p[i]) or p[i] > level:
            return np.nan
        o += abs(S[i - s] - S[k]) + (p[i - s] - level) / max(p[i - s] - p[i], 1e-6) * .25
    return o


def walls(p):
    """angle between the side walls, degrees: slopes 2.5 to 6.5 mm from the crest"""
    k = np.argmax(np.where(np.abs(S) < 7, np.nan_to_num(p, nan=-99), -np.inf))
    a = []
    for s in (1, -1):
        i = [k + s * j for j in range(10, 27)]
        a.append(np.degrees(np.arctan(-s * np.polyfit(S[i], p[i], 1)[0])))
    return 180 - sum(a)


def measure(v, f, ax=None, slide=0.):
    m = crop(v, f)
    A, B = ax or axis(m)
    d = (B - A) / np.linalg.norm(B - A)
    up = np.array([0, -d[2], d[1]])
    up *= np.sign(up[2])
    o = {"sellion y": A[1], "sellion z": A[2], "tip y": B[1], "length": np.linalg.norm(B - A), "tilt": np.degrees(np.arctan2(B[2] - A[2], A[1] - B[1]))}
    wing = max(width(section(m, np.array([0, y, 0.]), np.array([0, 0, 1.])), 16) for y in range(-44, -33, 2))
    o["wings"] = wing
    for t in T:
        p = section(m, A + (B - A) * t + d * slide, up)
        for w in DOWN:
            o[f"{t:+.2f}: {w} mm down"] = width(p, w)
        o[f"{t:+.2f}: walls, deg"] = walls(p)
    return o


def smooth_like_scan(v, f, mm):
    """the head's surface as a scan of that sharpness would give it: a depth map blurred by mm (sigma), as a mesh"""
    from scipy.ndimage import gaussian_filter
    m = crop(v, f)
    X, Y = np.arange(-40, 40.01, .5), np.arange(-58, 30.01, .5)
    D = np.empty((len(Y), len(X)))
    P = trimesh.Trimesh(m.vertices, m.faces, process=False)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from head_b13_nose import front
    x, y, d = front(P.vertices, P.faces)
    ok = np.isfinite(d)
    w = gaussian_filter(ok.astype(float), mm / .5)
    d = gaussian_filter(np.where(ok, d, 0), mm / .5) / np.maximum(w, 1e-6)
    n, k = len(x), np.arange(len(y) * len(x)).reshape(len(y), len(x))
    gx, gy = np.meshgrid(x, y)
    q = np.c_[k[:-1, :-1].ravel(), k[:-1, 1:].ravel(), k[1:, 1:].ravel(), k[1:, :-1].ravel()]
    return np.c_[gx.ravel(), gy.ravel(), d.ravel()], np.r_[q[:, [0, 1, 2]], q[:, [0, 2, 3]]]


def table(M):
    keys = list(next(iter(M.values())))
    print("| | " + " | ".join(M) + " |\n|" + "---|" * (len(M) + 1))
    for k in keys:
        print(f"| {k} | " + " | ".join(f"{M[n][k]:.1f}" for n in M) + " |")


def main(share, placed, heads):
    s = np.load(placed)
    G = {}
    for n in heads:
        h = read_glb(f"{share}/export/models/{n}.raw.glb")
        e = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
        G[n] = ((h["head"][0] - (e[0] + e[1]) / 2) / (np.linalg.norm(e[0] - e[1]) / 60), h["head"][1])
    G |= {"scan 1": (s["a"], s["af"]), "scan 2": (s["b"], s["bf"])}
    M = {n: measure(*g) for n, g in G.items()}
    table(M)
    for n in ("scan 1", "scan 2"):
        m = crop(*G[n])
        c = m.triangles_center
        k = (np.abs(c[:, 0]) < 12) & (np.abs(c[:, 1]) < 14) & (c[:, 2] > -10)
        print(n, "triangle edge at the top of the nose, mm: %.2f" % np.median(m.edges_unique_length[np.unique(m.faces_unique_edges[k])]))
    key = [f"{t:+.2f}: {w} mm down" for t in (0, .15, .3) for w in (4, 6)]
    print("\nper wing width (no scale):")
    for n in M:
        print(f"  {n}", [round(M[n][k] / M[n]["wings"], 3) for k in key])
    ref = heads[-1]
    print("sections 2 mm higher / lower:")
    for n in G:
        a, b = measure(*G[n], slide=-2.), measure(*G[n], slide=2.)
        print(f"  {n}", [f"{a[k] - M[n][k]:+.1f}/{b[k] - M[n][k]:+.1f}" for k in key])
    print(f"{ref} blurred like a scan, against itself:")
    for mm in (.5, 1, 1.5, 2, 3):
        a = measure(*smooth_like_scan(*G[ref], mm))
        print(f"  sigma {mm} mm", [f"{a[k] - M[ref][k]:+.1f}" for k in key], "walls %+.0f" % (a["+0.15: walls, deg"] - M[ref]["+0.15: walls, deg"]))
    print("order of the columns:", key)


def self_test():
    x, y = np.meshgrid(np.arange(-40, 41, 1.), np.arange(-58, 31, 1.))
    z = np.maximum(20 - .6 * np.abs(np.minimum(y, 0) + 40) - 2 * np.abs(x), -10) - .02 * np.maximum(y, 0)
    z = np.where(y > 0, np.maximum(-4 + .5 * y - 2 * np.abs(x), -10), z)
    k = np.arange(x.size).reshape(x.shape)
    q = np.c_[k[:-1, :-1].ravel(), k[:-1, 1:].ravel(), k[1:, 1:].ravel(), k[1:, :-1].ravel()]
    m = crop(np.c_[x.ravel(), y.ravel(), z.ravel()], np.r_[q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    p = section(m, np.array([0, -30., 0]), np.array([0, 0, 1.]))
    assert abs(width(p, 6) - 6) < .1 and abs(walls(p) - 2 * np.degrees(np.arctan(.5))) < 1, (width(p, 6), walls(p))
    A, B = axis(m)
    assert abs(A[1]) <= 1.5 and abs(B[1] + 40) <= 1.5, (A, B)
    print("ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        sys.exit(self_test())
    main(sys.argv[1], sys.argv[2], sys.argv[3:] or ["head-owyn-b12", "head-owyn-b13"])
