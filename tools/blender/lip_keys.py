"""Three more lip shape keys (owyn-vwb.35), on any finished head that has mouth_keys.py's: what Owyn's mouth does on his
video that the others can't. Lips and the skin next to them only: teeth, tongue and jaw stay where they are.

- lipDrop: the upper lip and the corners come down and the corners go deeper, the way a mouth lengthens over an open jaw or
  a rounded vowel. The lower lip only follows at its ends: its middle is the jaw's.
- lipArch: the upper lip arched over the lower one. It comes forward with its two humps and the tubercle between them, the
  lower lip goes back under it. Goes with lipRound / mouthPucker (src/lipsync.ts), never with shut lips.
- lipCover: the lower lip up over the lower teeth, with the chin left down: an open jaw without a row of lower teeth.
compute() is plain numpy (metres, face toward -Y); the shapes' sizes are P0, in mm at 60 mm between the eyes. The numbers
come from his lip contour in the reading, measured against ours (docs/architecture/lipsync-spec.md 5.4). head_b11_build.py runs it.
"""
import heapq
import numpy as np

NEW = ("lipDrop", "lipArch", "lipCover")
P0 = {"DROP_MID": 4.2, "DROP_CORNER": 6.4, "DROP_BACK": 1.8, "DROP_IN": 0.0,
      "ARCH_FWD": 2.2, "ARCH_TUBERCLE": 1.2, "ARCH_DOWN": 0.9, "ARCH_PEAK": 1.0, "ARCH_PHILTRUM": 0.7, "ARCH_LOW_BACK": 2.0, "ARCH_LOW_UP": 0.6,
      "COVER_UP": 4.5, "COVER_FWD": 0.5}


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _edges(t):
    return np.unique(np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1), axis=0)


def _relax(x, e, n, it):
    cnt = np.maximum(np.bincount(e.ravel(), minlength=n), 1).reshape((-1,) + (1,) * (x.ndim - 1))
    for _ in range(it):
        s = np.zeros_like(x)
        np.add.at(s, e[:, 0], x[e[:, 1]])
        np.add.at(s, e[:, 1], x[e[:, 0]])
        x = 0.5 * x + 0.5 * s / cnt
    return x


def _geodesic(B, e, seeds, limit):
    nb = [[] for _ in range(len(B))]
    for (i, j), d in zip(e, np.linalg.norm(B[e[:, 0]] - B[e[:, 1]], axis=1)):
        nb[i].append((j, d))
        nb[j].append((i, d))
    dist = np.full(len(B), limit)
    dist[seeds] = 0
    h = [(0.0, int(s)) for s in seeds]
    while h:
        d, i = heapq.heappop(h)
        if d > dist[i]:
            continue
        for j, l in nb[i]:
            if d + l < dist[j]:
                dist[j] = d + l
                heapq.heappush(h, (d + l, j))
    return dist


def compute(M, params=None):
    """M: {"B": Nx3, "K": {key: delta}, "tris", "mm": metres per face mm}. Returns ({key: delta}, info)."""
    p = {**P0, **(params or {})}
    _, first, inv = np.unique(np.round(M["B"] * 1e6).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inv, mm = inv.ravel(), M["mm"]
    B, K = M["B"][first] / mm, {k: M["K"][k][first] / mm for k in ("jawOpen", "lipUpperUp", "lipLowerDown", "lipClosed")}
    tris = inv[M["tris"]]
    tris = tris[(tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 2] != tris[:, 0])]
    n, e = len(B), _edges(tris)
    X = B[:, 0]
    jaw = -K["jawOpen"][:, 2]
    low = smooth(0.12, 0.5, jaw / jaw.max())                      # 0 upper lip .. 1 what the jaw carries
    lips = np.linalg.norm(K["lipClosed"], axis=1) > 0.2
    up, lo = np.where(lips & (low < 0.35))[0], np.where(lips & (low >= 0.35))[0]
    d = np.linalg.norm(B[up][:, None] - B[lo][None], axis=2)
    su, sl = up[d.min(1) < 1.3], lo[d.min(0) < 1.3]               # the seam, from both sides
    seeds = np.unique(np.r_[su, sl])
    xc = float(np.abs(X[seeds]).max()) + 1.5
    dist = _geodesic(B, e, seeds, 60.0)
    seam_z = np.interp(np.abs(X), *(lambda q: (q, [B[seeds][np.abs(np.abs(X[seeds]) - v) < 3, 2].mean() for v in q]))(np.linspace(0, xc - 2, 9)))
    over = B[:, 2] - seam_z                                       # height over the seam
    a = np.clip(np.abs(X) / xc, 0, 1)
    bow = np.clip(1 - a ** 2.4, 0, 1)
    fall = lambda d0, d1: 1 - smooth(d0, d1, dist)
    ez, ey = np.array([0, 0, 1.0]), np.array([0, 1.0, 0])
    v = lambda f, axis: f[:, None] * axis[None]
    out = {}

    side = smooth(0.25, 1.0, a)
    own = (1 - low) + low * smooth(0.45, 1.0, a) ** 1.5           # the lower lip follows at its ends only
    # over the philtrum it fades quickly, beside the corners the cheek and chin come along
    reach = (1 - side) * fall(5, 17) + side * fall(5, 25)
    down = own * reach * (p["DROP_MID"] * (1 - side) + p["DROP_CORNER"] * side)
    deep = smooth(0.6, 1.0, a) * fall(1, 11)
    out["lipDrop"] = -v(down, ez) + v(p["DROP_BACK"] * deep, ey) - v(p["DROP_IN"] * np.sign(X) * deep, np.array([1.0, 0, 0]))

    U = 1 - low
    tub = np.exp(-(X / 3.6) ** 2) * np.exp(-((over - 2.0) / 3.0) ** 2)
    peak = np.exp(-((np.abs(X) - 7.0) / 3.2) ** 2) * np.exp(-((over - 6.0) / 3.2) ** 2)
    phil = np.exp(-(X / 2.6) ** 2) * np.exp(-((over - 9.0) / 3.5) ** 2)
    outer = fall(2, 15)
    out["lipArch"] = (v(U * bow * outer, -p["ARCH_FWD"] * ey) + v(U * tub, -p["ARCH_TUBERCLE"] * ey - p["ARCH_DOWN"] * ez)
                      + v(U * peak, p["ARCH_PEAK"] * (ez - ey)) + v(U * phil, p["ARCH_PHILTRUM"] * ey)
                      + v(low * bow * fall(2, 13), p["ARCH_LOW_BACK"] * ey + p["ARCH_LOW_UP"] * ez))
    out["lipCover"] = v(low * bow * fall(5, 19), p["COVER_UP"] * ez - p["COVER_FWD"] * ey)
    for k, q in out.items():
        q = _relax(q, e, n, 2)
        q[np.linalg.norm(q, axis=1) < 0.03] = 0
        out[k] = q * mm
    info = {"half_width_mm": round(xc, 1), "seam_verts": int(len(seeds)),
            "max_mm": {k: round(float(np.linalg.norm(q, axis=1).max() / mm), 1) for k, q in out.items()}}
    return {k: q[inv] for k, q in out.items()}, info


def _co(data, n):
    c = np.zeros(n * 3)
    data.foreach_get("co", c)
    return c.reshape(-1, 3)


def _run(SHARE, ASSET, params):
    import bpy
    bpy.context.view_layer.update()
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head, me = obj["head"], obj["head"].data
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    kb = me.shape_keys.key_blocks
    assert not set(NEW) & set(kb.keys()), "lip_keys already applied to this head"
    h = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), h)
    n = len(me.vertices)
    base = _co(kb[0].data, n)
    _, tris = h["tri_data"](me, base)
    eyes = [np.array(obj[k].matrix_world.translation) for k in ("eye-L", "eye-R")]
    new, info = compute({"B": base, "K": {k: _co(kb[k].data, n) - base for k in ("jawOpen", "lipUpperUp", "lipLowerDown", "lipClosed")},
                         "tris": tris, "mm": np.linalg.norm(eyes[0] - eyes[1]) / 60}, params)
    for k, d in new.items():
        s = head.shape_key_add(name=k, from_mix=False)
        s.data.foreach_set("co", (base + d).ravel())
        s.value = 0.0
    for part in ("teeth-lower", "tongue"):                     # the same key set on every mesh the mouth drives; these stay still
        o = obj[part]
        still = _co(o.data.shape_keys.key_blocks[0].data, len(o.data.vertices))
        for k in NEW:
            o.shape_key_add(name=k, from_mix=False).data.foreach_set("co", still.ravel())
    o = obj.get("facial-hair")
    if o and o.data.shape_keys:                                # the beard and moustache cards come along
        P = _co(o.data.shape_keys.key_blocks[0].data, len(o.data.vertices))
        bound = h["bind"](P, base, tris)
        rest = h["pose"](bound, base, tris)
        for k, d in new.items():
            s = o.shape_key_add(name=k, from_mix=False)
            s.data.foreach_set("co", (P + h["pose"](bound, base + d, tris) - rest).ravel())
            s.value = 0.0
        o.data.update()
    me.update()
    return info


if "ASSET" in globals():
    result = _run(globals().get("SHARE", "Y:/owyn.ai-assets"), globals()["ASSET"], globals().get("LIP_KEYS", {}))
