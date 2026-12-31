"""The face at rest, nearer to his: the mouth higher and flatter, the bridge of the nose with his own bump (owyn-9ah.152, .153).
head_b19_build.py runs it, last, on a finished head that has eye_keys.py's changes.

- mouth   the lips, everything inside the mouth, teeth and tongue go up and back as one piece, so every key keeps its movement; teeth and tongue half
          a millimetre further back, or they stand light behind the thinner lips. The skin round it follows less and less: the upper lip's border hardly
          rises and the lower one's rises more, so both lips get thinner. Corners up a little more.
- nose    the ridge comes forward between the eyes and the middle of the nose, most where the bone ends. Its sides come along, so it stays as narrow.
- tip     only when asked (WANT): the tip lower and its underside fuller, a look he should choose.
compute() is plain numpy in face mm (x to his left, y up, z forward), like expr_keys.py, whose helpers it uses. Sizes are P0.
"""
import os
import numpy as np

P0 = {"EYES": 57.6,                                             # mm between the eyeballs of a head with eye_keys.py's `eyes`
      "UP": 1.5, "BACK": 2.2, "UPPER_BORDER": .15, "LOWER_BORDER": 1.45, "CORNER": .6,        # borders: share of UP
      "TEETH_BACK": .5,                                         # teeth and tongue this much further back than the lips (mouth.innerLift)
      "HUMP": 2.2, "HUMP_AT": -14., "HUMP_ABOVE": 12., "HUMP_BELOW": 9., "RIDGE": .8,
      "TIP_DOWN": 1.2, "TIP_UNDER": 1.0}

h = {}
if "SHARE" in globals():
    exec(open(f"{globals()['SHARE']}/scripts/expr_keys.py").read(), h)
else:
    exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "expr_keys.py")).read(), h)
smooth = h["smooth"]


def hidden(B, t, ids, over=1.5):
    """of ids, those with another part of the surface more than `over` mm in front of them, seen from ahead"""
    T = B[t]
    near = (np.abs(T[..., 0]).min(1) < 60) & (T[..., 1].min(1) > -130) & (T[..., 1].max(1) < -20) & (T[..., 2].max(1) > -20)
    T = T[near]
    a, b, c = T[:, 0], T[:, 1], T[:, 2]
    det = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
    det = np.where(np.abs(det) < 1e-9, 1e-9, det)
    out = np.zeros(len(ids), bool)
    for n, i in enumerate(ids):
        x, y, z = B[i]
        u = ((b[:, 1] - c[:, 1]) * (x - c[:, 0]) + (c[:, 0] - b[:, 0]) * (y - c[:, 1])) / det
        v = ((c[:, 1] - a[:, 1]) * (x - c[:, 0]) + (a[:, 0] - c[:, 0]) * (y - c[:, 1])) / det
        k = (u > -1e-6) & (v > -1e-6) & (u + v < 1 + 1e-6)
        out[n] = (u[k] * a[k, 2] + v[k] * b[k, 2] + (1 - u[k] - v[k]) * c[k, 2] > z + over).any()
    return out


def compute(M, want=None, params=None):
    """What to add to the face at rest, and the move of teeth and tongue. M: {"B", "K", "tris"} as in expr_keys.py"""
    p, want = {**P0, **(params or {})}, want or {}
    _, first, inv = np.unique(np.round(M["B"] * 1e3).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    B, K = M["B"][first], {k: M["K"][k][first] for k in ("jawOpen", "lipClosed")}
    t = inv[M["tris"]]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]
    n, e = len(B), h["_edges"](t)
    X, Y, Z = B.T
    A = np.abs(X)

    # ---- mouth
    jaw = -K["jawOpen"][:, 1]
    low = smooth(.12, .5, jaw / jaw.max())
    on = np.linalg.norm(K["lipClosed"], axis=1) > .2
    up, lo = np.where(on & (low < .35))[0], np.where(on & (low >= .35))[0]
    d = np.linalg.norm(B[up][:, None] - B[lo][None], axis=2)
    seeds = np.unique(np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]])
    dist = h["_geodesic"](B, e, seeds, 70.)
    xc, seam = float(np.abs(X[seeds]).max()) + 1.5, float(np.median(Y[seeds]))
    near = np.where((dist < 65) & (A < 45) & (Y < -48) & (Y > seam - 45))[0]
    inside = np.zeros(n)
    inside[near[hidden(B, t, near)]] = 1
    # below or above the lips' line: by the jaw, and past the corners by height
    side = np.where(A < xc, low, smooth(-6, 6, seam - Y))
    # by height over or under that line: the lips are round, along the skin the upper one's lowest edge is already 5 mm from it
    xs = np.linspace(-xc, xc, 25)
    line = np.array([np.median(Y[seeds][np.abs(X[seeds] - x) < 3]) for x in xs])
    off = np.abs(Y - np.interp(X, xs, line))
    red_up, red_low = 5.0, 7.5
    f_up = np.interp(off, [0, 1, red_up, red_up + 8], [1, 1, p["UPPER_BORDER"], 0])
    f_low = np.interp(off, [0, 1.5, red_low, red_low + 3, red_low + 20], [1, 1, p["LOWER_BORDER"], p["LOWER_BORDER"], 0])
    f_corner = 1 - smooth(1, 18, dist)
    c = smooth(xc - 9, xc - 1, A)                                   # at the corners one even fade all round
    rise = p["UP"] * ((1 - c) * ((1 - side) * f_up + side * f_low) + c * f_corner)
    rise += p["CORNER"] * np.exp(-((A - xc) / 7) ** 2) * (1 - smooth(2, 14, dist))
    b_up = 1 - smooth(red_up - 2, red_up + 10, off)
    b_low = 1 - smooth(red_low, red_low + 18, off)
    back = p["BACK"] * ((1 - c) * ((1 - side) * b_up + side * b_low) + c * (1 - smooth(2, 20, dist)))
    d = np.zeros((n, 3))
    front = 1 - inside
    d[:, 1] = front * rise * (dist < 69) + inside * p["UP"]
    d[:, 2] = -front * back * (dist < 69) - inside * p["BACK"]
    keep = smooth(1, 6, dist)[:, None]                             # the edges that touch stay exactly together
    d = d * (1 - keep) + h["_relax"](d, e, n, 3) * keep

    # ---- nose
    ridge = 0.9
    a = np.abs(X - ridge)
    nose = smooth(6, 12, Z)
    along = np.where(Y > p["HUMP_AT"], np.exp(-((Y - p["HUMP_AT"]) / p["HUMP_ABOVE"] * 1.5) ** 2), np.exp(-((Y - p["HUMP_AT"]) / p["HUMP_BELOW"]) ** 2))
    along = p["HUMP"] * along
    along = np.maximum(along, p["RIDGE"] * smooth(-35, -28, Y) * (1 - smooth(-16, -8, Y)))
    wide = np.interp(Y, [-36, -14, 6], [5.5, 5., 4.])
    d[:, 2] += nose * along * (1 - smooth(wide, wide + 8, a))
    k = want.get("tip", 0)
    if k:
        tip = np.exp(-((Y + 42) / 6.5) ** 2) * smooth(22, 32, Z) * (1 - smooth(6, 14, a))
        d[:, 1] -= k * p["TIP_DOWN"] * tip
        d[:, 2] += k * p["TIP_UNDER"] * np.exp(-((Y + 47) / 4) ** 2) * smooth(16, 26, Z) * (1 - smooth(4, 10, a))
    d[np.linalg.norm(d, axis=1) < .02] = 0
    return d[inv], np.array([0, p["UP"], -p["BACK"] - p["TEETH_BACK"]]), {"seam_y": round(seam, 1), "corner_x": round(xc, 1), "inside": int(inside.sum())}


def _run(SHARE, ASSET, want, params):
    import bpy
    bpy.context.view_layer.update()
    p = {**P0, **(params or {})}
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head, me = obj["head"], obj["head"].data
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    assert me.get("eye_keys") and not me.get("rest_face"), "needs eye_keys.py's changes, and runs once"
    a3 = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), a3)
    n = len(me.vertices)

    def co(data, m):
        a = np.empty(m * 3)
        data.foreach_get("co", a)
        return a.reshape(-1, 3)
    kb = me.shape_keys.key_blocks
    base = co(kb[0].data, n)
    _, tris = a3["tri_data"](me, base)
    at = [np.array(obj[k].matrix_world)[:3, 3] for k in ("eye-L", "eye-R")]
    mid, mm = (at[0] + at[1]) / 2, np.linalg.norm(at[0] - at[1]) / p["EYES"]
    face = lambda d: np.c_[d[:, 0], d[:, 2], -d[:, 1]] / mm
    back = lambda d: np.c_[d[:, 0], -d[:, 2], d[:, 1]] * mm
    M = {"B": face(base - mid), "K": {k: face(co(kb[k].data, n) - base) for k in ("jawOpen", "lipClosed")}, "tris": tris}
    add, teeth, info = compute(M, want, params)
    add, teeth = back(add), back(teeth[None])[0]

    def shift(o, by):
        """by: one move, or one per vertex; every key keeps its movement"""
        m, ks = len(o.data.vertices), o.data.shape_keys
        for k in (ks.key_blocks if ks else []):
            k.data.foreach_set("co", (co(k.data, m) + by).ravel())
        o.data.vertices.foreach_set("co", (co(o.data.vertices, m) + by).ravel())
        o.data.update()
    info["hair_mm"] = {}
    for part in ("facial-hair", "hair"):
        o = obj.get(part)
        if not o:
            continue
        P = co(o.data.shape_keys.key_blocks[0].data if o.data.shape_keys else o.data.vertices, len(o.data.vertices))
        bound = a3["bind"](P, base, tris)
        by = a3["pose"](bound, base + add, tris) - a3["pose"](bound, base, tris)
        by[np.linalg.norm(by, axis=1) < 2e-5] = 0
        shift(o, by)
        info["hair_mm"][part] = round(float(np.linalg.norm(by, axis=1).max() * 1000), 2)
    for part in ("teeth-upper", "teeth-lower", "tongue"):
        o = obj[part]
        assert np.abs(np.array(o.matrix_world)[:3, :3] - np.eye(3)).max() < 1e-6
        shift(o, teeth)
    shift(head, add)
    me["rest_face"] = 1
    info["rest_mm"] = round(float(np.linalg.norm(add, axis=1).max() * 1000), 2)
    info["keys"] = len(kb) - 1
    return info


if "ASSET" in globals():
    result = _run(globals()["SHARE"], globals()["ASSET"], globals().get("WANT", {}), globals().get("REST_FACE", {}))
