"""head-owyn-b14's nose (owyn-9ah.116): a narrower top, the nostrils' rims a little higher, and real cavities behind them (b13 had
2 mm dimples). Owyn's notes on b13; how much is from tools/likeness/nose_audit.py. Plain numpy: head_b14_build.py runs the same
functions in Blender, head_b14_texture.py darkens the cavities it finds here.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/head_b14_nose.py <share root> [KEY=value ...]   the measures, nothing written

Sizes in face mm (origin between the eyes, 60 mm apart, x his left, y up, z forward).
"""
import json, os, sys
import numpy as np

P0 = {"TOP": 0.15,                                          # how much narrower, from the inner eye corners' height to halfway down
      "RIM_L": 1.4, "RIM_R": 1.9,                           # mm the middle of each nostril's outer rim goes up; b13's right one was flatter
      "DEPTH": 7.0}                                         # mm from the opening to the end of each cavity
MID = 0.9                                                   # x of the nose's middle at the nostrils
OPEN = {"x": 7.9, "z": 25.3, "across": 3.0, "along": 4.7, "turn": 18}   # each opening: from the middle; half sizes; front end inwards, degrees
EDGE = 0.5                                                  # mm: longest edge around the openings


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def window(x, a, b, c, d):
    return smooth(a, b, x) * (1 - smooth(c, d, x))


def move(p, P=P0):
    """Displacement of the skin (n, 3): the top and the rims."""
    x, y, z = p.T
    a = np.abs(x)
    k = np.interp(y, [-31, -20, -13, 0, 6, 15], [0, P["TOP"] * .8, P["TOP"], P["TOP"] * .85, P["TOP"] * .7, 0])
    end = np.interp(y, [-31, -20, -8, 4, 15], [19, 18, 15.5, 15, 19])
    start = np.interp(y, [-31, -20, -8, 4, 15], [9, 9, 8, 7.5, 9])
    d = np.zeros_like(p)
    d[:, 0] -= x * k * (1 - smooth(start, end, a)) * smooth(8, 13, z)
    b = np.abs(x - MID)                                     # b13 lifted the wings' back ends as much as their middles: hardly an arch
    d[:, 1] += np.where(x > MID, P["RIM_L"], P["RIM_R"]) * window(b, 7.5, 10.5, 16.5, 20.5) * window(z, 20, 25, 26.5, 32) * (1 - smooth(-44, -36, y)) * smooth(-54, -49, y)
    return d


def opening(p):
    """How far each point is from the middle of its nostril's opening: 0 there, 1 at the rim; big away from the nose's underside."""
    x, y, z = p.T
    b, t = np.abs(x - MID) - np.where(x > MID, OPEN["x"], OPEN.get("x_right", OPEN["x"])), np.radians(OPEN["turn"])
    u = z - OPEN["z"]
    r = np.hypot((b * np.cos(t) + u * np.sin(t)) / OPEN["across"], (u * np.cos(t) - b * np.sin(t)) / OPEN["along"])
    return np.where((y > -52) & (y < -38.5), r, 99.)


def _inside(p, down, start, end):
    # not what already faces up, and not the lip below
    return (1 - smooth(start, end, opening(p))) * smooth(-.45, -.1, down) * smooth(-50, -47, p[:, 1])


def hollow(p, down, P=P0):
    """How little light gets there: 0 on the skin, 1 inside, from just behind the rim on. down: how much the skin faces down (-normal y).
    With OPEN["deep"] (head-owyn-b15 on) it grows with the depth in the nose, from .. to mm, so one looks at lit skin under the rim first."""
    if "deep" in OPEN:
        return smooth(*OPEN["deep"], _inside(p, down, *OPEN["wall"]) * P["DEPTH"])
    return _inside(p, down, .72, 1.02)


def cavity(p, down, P=P0):
    """Displacement into the nose: a tube with a round end."""
    k = _inside(p, down, *OPEN.get("wall", (.5, 1.0)))
    side = np.sign(p[:, 0] - MID)
    return (k * P["DEPTH"])[:, None] * np.c_[-side * .12, np.full(len(p), .94), np.full(len(p), -.3)]


def arches(heads, f):
    """How far the middle of each wing's rim (left, right) stands over the line between its ends, mm, from the side; the same skin on
    every head, picked on the first. (head_b13_nose.rim_arch took skin between the nostrils: its numbers mean nothing.)"""
    import trimesh
    m = trimesh.Trimesh(heads[0], f, process=False)
    p, i = trimesh.sample.sample_surface(m, 1500000, seed=1)
    w = trimesh.triangles.points_to_barycentric(m.triangles[i], p)
    n, out = m.face_normals[i], []
    for v in heads:
        g = np.einsum("nc,ncd->nd", w, v[f[i]])
        for s in (1, -1):
            b = (p[:, 0] - MID) * s
            y = []
            for z in (20, 25, 30):
                k = np.flatnonzero((b > 9.6) & (b < 19) & (p[:, 1] > -54) & (p[:, 1] < -30) & (n[:, 0] * s > .3) & (np.abs(p[:, 2] - z) < .5))
                y.append(g[k[p[k, 1] <= np.percentile(p[k, 1], 3)], 1].mean())
            out.append(round(float(y[1] - (y[0] + y[2]) / 2), 1))
    return out


def main(argv):
    here = os.path.dirname(os.path.abspath(__file__))
    sys.path[:0] = [here, os.path.join(here, "../likeness")]
    import head_b13_nose as b13, nose_audit
    share, args = argv[0], dict(a.split("=", 1) for a in argv[1:])
    P = {**P0, **{k: float(v) for k, v in args.items()}}
    assert set(P) == set(P0), set(P) - set(P0)
    G = {}
    for n in ("head-owyn-b12", "head-owyn-b13", "head-owyn-b14"):
        f = f"{share}/export/models/{n}.raw.glb"
        if n == "head-owyn-b14":
            G[n + " (planned)"] = (G["head-owyn-b13"][0] + move(G["head-owyn-b13"][0], P), G["head-owyn-b13"][1])
        if os.path.exists(f):
            h = nose_audit.read_glb(f)
            e = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
            G[n] = ((h["head"][0] - (e[0] + e[1]) / 2) / (np.linalg.norm(e[0] - e[1]) / 60), h["head"][1])
    s = np.load(f"{share}/source/head-owyn-b13/scans-placed.npz")
    three = list(G)[:3]
    arch = arches([G[n][0] for n in ("head-owyn-b13", "head-owyn-b12", three[2])], G["head-owyn-b13"][1])
    G |= {"scan 1": (s["a"], s["af"]), "scan 2": (s["b"], s["bf"])}
    nose_audit.table({n: nose_audit.measure(*g) for n, g in G.items()})
    print("rim arch, mm, left / right:", dict(zip(("b13", "b12", three[2]), zip(arch[::2], arch[1::2]))))
    d = np.linalg.norm(move(G["head-owyn-b13"][0], P), axis=1)
    print(json.dumps({"params": P, "moved_mm_max": round(float(d.max()), 2), "vertices": int((d > .01).sum())}))


if __name__ == "__main__":
    main(sys.argv[1:])
