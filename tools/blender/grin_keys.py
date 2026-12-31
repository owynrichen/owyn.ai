"""b16's faults from Owyn's overlay review, repaired on a finished head that has expr_keys.py's keys (owyn-9ah.142, .143). head_b17_build.py
runs it, last.

- mouthUpperUpLeft/Right   rebuilt at the lip: it pushed the red 10 mm back while the lip's inner rows stayed, so a grin turned the upper lip
                           inside out. Now the whole lip rises as one, most beside the middle, and lies against the teeth
- corrSmileJawLeft/Right   evened out: it moved neighbours at the corner by 0.5 and 5 mm, which folded the skin there
- mouthSmirkLeft/Right     the lips rise evenly from the other side of the middle to the corner, with no step and no knob at its end
- browDownLeft/Right       the skin between the brows bunches forward and the forehead stays, as his does (depth take); it only slid down
- corrSmileShutLeft/Right  new corrective: a smile with shut lips lifts the whole mouth (src/facerig.ts sets it, never a recipe)
- the face at rest         the roll under the lower lid stood 3-5 mm in front of his depth and of both scans: eased back, never into the eye
Every other key's movement is untouched.

compute() and lid_roll() are plain numpy in face mm (x to his left, y up, z forward, 60 mm between the eyes), like expr_keys.py, whose helpers
they use. Sizes are P0.
"""
import os
import numpy as np

KEYS = "mouthUpperUpLeft mouthUpperUpRight corrSmileJawLeft corrSmileJawRight mouthSmirkLeft mouthSmirkRight browDownLeft browDownRight corrSmileShutLeft corrSmileShutRight".split()
NEW = KEYS[-2:]
# his: grin 3.8 up at the lip, shut smile 2.8 up at the upper lip and 2.5 at the lower, corners 5.1 (ours 1.4), frown 1.9 forward between the brows
P0 = {"UP_MID": 4.6, "UP_SIDE": 5.3, "UP_CORNER": 1.8, "UP_BACK": 1.6,
      "SHUT_UP": 2.7, "SHUT_CORNER": 3.4, "SHUT_OUT": 1.6, "SHUT_SEAL": 0.7,
      "CORNER_HOLD": 1.4,
      "KNOT": 3.4, "KNOT_SIDE": 1.4, "HEAD_BACK": 0.9, "DOWN_IN": 0.6,
      "ROLL": (4.3, 3.6), "LID": 0.9}

h = {}
if "SHARE" in globals():
    exec(open(f"{globals()['SHARE']}/scripts/expr_keys.py").read(), h)
else:
    exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "expr_keys.py")).read(), h)
smooth, bump = h["smooth"], h["bump"]


def _weld(M):
    _, first, inv = np.unique(np.round(M["B"] * 1e3).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    t = inv[M["tris"]]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]
    return M["B"][first], {k: v[first] for k, v in M["K"].items()}, t, inv


def compute(M, params=None):
    """M: {"B": Nx3, "K": {key: delta}, "tris"} in face mm. Returns ({key: delta}, info)."""
    p = {**P0, **(params or {})}
    B, K, t, inv = _weld(M)
    n, e = len(B), h["_edges"](t)
    X, Y, A = B[:, 0], B[:, 1], np.abs(B[:, 0])
    relax = lambda q, it: h["_relax"](q, e, n, it)
    v = lambda f, axis: np.asarray(f)[:, None] * np.asarray(axis, float)
    ex, ey, ez = np.eye(3)
    half = smooth(-6, 6, X)
    sides = (("Left", 1, half), ("Right", -1, 1 - half))

    # the lips, as expr_keys.py finds them
    jaw = -K["jawOpen"][:, 1]
    low = smooth(.12, .5, jaw / jaw.max())
    lips = np.linalg.norm(K["lipClosed"], axis=1) > .2
    up, lo = np.where(lips & (low < .35))[0], np.where(lips & (low >= .35))[0]
    d = np.linalg.norm(B[up][:, None] - B[lo][None], axis=2)
    seeds = np.unique(np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]])
    xc = float(A[seeds].max()) + 1.5
    seam_y, seam_z = float(np.median(Y[seeds])), float(np.median(B[seeds, 2]))
    dist = h["_geodesic"](B, e, seeds, 60.)
    front = smooth(-12, 2, B[:, 2])
    out = {}

    # ---- the upper lip up, as one piece
    a = np.clip(A / xc, 0, 1.4)
    rise = np.interp(a, [0, .2, .5, 1, 1.4], [p["UP_MID"], p["UP_MID"] + .3, p["UP_SIDE"], p["UP_CORNER"], 0])
    skirt = 1 - smooth(8, 27, dist)
    lift = v((1 - low) * rise * skirt, ey) - v((1 - low) * p["UP_BACK"] * (1 - smooth(3, 12, dist)) * (1 - smooth(.7, 1.1, a)), ez)
    lift = relax(lift, 3)
    own = (1 - smooth(18, 29, dist))[:, None]
    for nm, s, part in sides:
        # what the old key does to the nose's wing and the fold stays
        out["mouthUpperUp" + nm] = own * lift * part[:, None] + (1 - own) * relax(K["mouthUpperUp" + nm], 8)

        # ---- the open smile's corner: near it, the mean movement of the skin around
        q = K["corrSmileJaw" + nm]
        c = np.array([s * (xc - 1), seam_y, seam_z])
        r = np.linalg.norm((B - c) * [1, 1, .6], axis=1)
        g = np.exp(-(r / 5) ** 2)
        mean = p["CORNER_HOLD"] * (g[:, None] * q).sum(0) / g.sum()
        near = (1 - smooth(4, 17, r))[:, None]
        out["corrSmileJaw" + nm] = relax(near * mean + (1 - near) * relax(q, 12), 6)

        # ---- the smirk: one ramp for both lips and what is behind them
        q = K["mouthSmirk" + nm]
        end = np.where((dist < 6) & (X * s > xc - 5) & (X * s < xc + 1))[0]
        top = np.median(q[end], 0)
        ramp = smooth(-9, xc + 5, X * s) / smooth(-9, xc + 5, np.array(xc))
        f = (1 - smooth(7, 20, dist)) * (X * s < xc + 14)
        beyond = 1 - .45 * smooth(xc, xc + 14, X * s)                 # past the corner it fades into the cheek
        out["mouthSmirk" + nm] = relax(f[:, None] * v(ramp * beyond, top) + (1 - f)[:, None] * q, 5)

        # ---- a shut smile lifts the mouth: both lips alike, so they stay shut
        x = np.clip(X * s / xc, -1, 1.5)
        corner = smooth(.2, 1, x) * (1 - smooth(1, 1.9, X * s / xc))
        body = (1 - smooth(9, 24, dist)) * (1 - smooth(xc + 2, xc + 18, A)) * front
        chin = .35 * bump(Y, seam_y - 24, 22, 14) * (1 - smooth(10, 26, A)) * front
        w = part * np.maximum(body, chin)
        out["corrSmileShut" + nm] = relax(v(w * (p["SHUT_UP"] + (p["SHUT_CORNER"] - p["SHUT_UP"]) * corner) + part * p["SHUT_SEAL"] * low * np.clip(1 - np.abs(X / xc) ** 2, 0, 1) * (1 - smooth(4, 16, dist)), ey) + v(w * corner * p["SHUT_OUT"] * s, ex), 4)

        # ---- the frown
        q = K["browDown" + nm]
        hold = 1 - .6 * smooth(17, 25, Y) * (1 - smooth(20, 34, A))    # the forehead over the knot stays: that is what folds the skin
        knot = v(part * bump(A, 0, 1, 9) * bump(Y, 12, 13, 11) * p["KNOT"] + part * bump(A, 7, 5, 5) * bump(Y, 14, 11, 9) * p["KNOT_SIDE"], ez)
        dent = v(-part * p["HEAD_BACK"] * bump(A, 13, 5, 8) * bump(Y, 13, 9, 9), ez)
        pull = v(-s * p["DOWN_IN"] * part * bump(A, 13, 9, 16) * bump(Y, 12, 11, 12), ex)
        near = (1 - smooth(26, 34, Y))[:, None] * front[:, None]
        out["browDown" + nm] = q * hold[:, None] + near * relax(knot + dent + pull, 1)
    for q in out.values():
        q[np.linalg.norm(q, axis=1) < .03] = 0
    info = {"half_width_mm": round(xc, 1), "max_mm": {k: round(float(np.linalg.norm(q, axis=1).max()), 1) for k, q in out.items()}}
    return {k: q[inv] for k, q in out.items()}, info


def lid_roll(M, eyes, params=None):
    """What to add to the face at rest (N x 3): eyes = [(centre, radius) his left, right], face mm."""
    p = {**P0, **(params or {})}
    B, _, t, inv = _weld(M)
    n, e = len(B), h["_edges"](t)
    out = np.zeros((n, 3))
    for (c, r), much in zip(eyes, p["ROLL"]):
        w = B - c
        gap = np.linalg.norm(w, axis=1) - r
        on = (np.abs(w[:, 0]) < 22) & (w[:, 2] > 0) & (gap < 14)
        out[:, 2] -= on * much * bump(w[:, 1], -9, 4.5, 11) * np.clip(np.cos(np.clip(w[:, 0] / 17, -1, 1) * np.pi / 2), 0, 1) ** .7 * (gap < 13)
    out = h["_relax"](out, e, n, 2)
    for c, r in eyes:                                             # the lid keeps its thickness over the eye
        for _ in range(3):
            w = B + out - c
            dd = np.linalg.norm(w, axis=1)
            least = np.minimum(r + p["LID"], np.linalg.norm(B - c, axis=1))
            bad = (dd < least) & (np.abs(out).sum(1) > 0)
            out[bad] += w[bad] * (least[bad] / dd[bad] - 1)[:, None]
    out[np.linalg.norm(out, axis=1) < .03] = 0
    return out[inv]


def _run(SHARE, ASSET, params):
    import bpy
    bpy.context.view_layer.update()
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head, me = obj["head"], obj["head"].data
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    kb = me.shape_keys.key_blocks
    assert "mouthSmirkLeft" in kb and NEW[0] not in kb, "needs expr_keys.py's keys, and runs once"
    a3 = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), a3)
    co, put = h["_co"], h["_set"]
    n = len(me.vertices)
    base = co(kb[0].data, n)
    _, tris = a3["tri_data"](me, base)
    eyes = []
    for name in ("eye-L", "eye-R"):
        o = obj[name]
        m = np.array(o.matrix_world)
        q = co(o.data.vertices, len(o.data.vertices)) @ m[:3, :3].T + m[:3, 3]
        eyes.append((q.mean(0), float(np.linalg.norm(q - q.mean(0), axis=1).mean())))
    mid, mm = (eyes[0][0] + eyes[1][0]) / 2, np.linalg.norm(eyes[0][0] - eyes[1][0]) / 60
    face = lambda d: np.c_[d[:, 0], d[:, 2], -d[:, 1]] / mm
    back = lambda d: np.c_[d[:, 0], -d[:, 2], d[:, 1]] * mm
    old = {k.name: co(k.data, n) - base for k in kb[1:]}
    M = {"B": face(base - mid), "K": {k: face(d) for k, d in old.items()}, "tris": tris}
    new, info = compute(M, params)
    new = {k: back(d) for k, d in new.items()}
    rest = back(lid_roll(M, [(face((c - mid)[None])[0], r / mm) for c, r in eyes], params))
    info["lid_roll_mm"] = round(float(np.linalg.norm(rest, axis=1).max() / mm), 1)
    for part in ("teeth-lower", "tongue"):                       # every mesh has every key; these stay still
        o = obj[part]
        still = co(o.data.shape_keys.key_blocks[0].data, len(o.data.vertices))
        for k in NEW:
            put(o, k, still)
        o.data.update()
    info["hair_mm"] = {}
    o = obj.get("facial-hair")
    if o and o.data.shape_keys:                                  # lashes with the lid, beard and brow cards with the keys
        kh = o.data.shape_keys.key_blocks
        m = len(o.data.vertices)
        P = co(kh[0].data, m)
        bound = a3["bind"](P, base, tris)
        was = a3["pose"](bound, base, tris)
        shift = a3["pose"](bound, base + rest, tris) - was
        shift[np.linalg.norm(shift, axis=1) < 2e-5] = 0
        moves = {k.name: co(k.data, m) - P for k in kh[1:]}
        for k, d in new.items():
            q = a3["pose"](bound, base + d, tris) - was
            q[np.linalg.norm(q, axis=1) < 2e-5] = 0
            if q.any() or k in kh:
                moves[k] = q
                info["hair_mm"][k] = round(float(np.linalg.norm(q, axis=1).max() * 1000), 1)
        for k, q in moves.items():
            put(o, k, P + shift + q)
        kh[0].data.foreach_set("co", (P + shift).ravel())
        o.data.vertices.foreach_set("co", (P + shift).ravel())
        info["lashes_mm"] = round(float(np.linalg.norm(shift, axis=1).max() * 1000), 2)
        o.data.update()
    for k, d in {**old, **new}.items():
        put(head, k, base + rest + d)
    kb[0].data.foreach_set("co", (base + rest).ravel())
    me.vertices.foreach_set("co", (base + rest).ravel())
    me.update()
    info["keys"] = len(me.shape_keys.key_blocks) - 1
    return info


if "ASSET" in globals():
    result = _run(globals()["SHARE"], globals()["ASSET"], globals().get("GRIN_KEYS", {}))
