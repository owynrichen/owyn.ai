"""Expression keys ARKit's 52 have no name for, and wider ranges for the ones that were too small (owyn-9ah.138), on any
finished head that has mouth_keys.py's and face_keys.py's. head_b16_build.py runs it, last.

new, on the head (and its beard and brow cards):
- noseFlareLeft/Right     the nostril's wing out and a little up
- lipBite                 the lower lip under the upper front teeth, the jaw a little down
- lipRollUpper/Lower      the red of the lip turned in (mouthRoll* only slide the lips up: they stay as they are, the expressions use them)
- lipCurlUpper/Lower      the lip turned out: a snarl's upper lip, a pout's lower lip
- cheekSuckLeft/Right     the cheek drawn in between the teeth
- mouthSmirkLeft/Right    the corner out, up and back as Owyn's own smirk does, with the fold beside it
- corrSmileJawLeft/Right  corrective: a smile with the mouth open (src/facerig.ts sets it, never a recipe)
rebuilt: cheekPuff. Larger, same shape: jawLeft, jawRight, jawForward, mouthLeft, mouthRight.
Every other key is untouched.

compute() is plain numpy in face mm (x to his left, y up, z forward, 60 mm between the eyes). Sizes are P0. `own` are his own
movements, measured from the depth of his take (tools/mirror/depth_fit.py); that file is likeness and stays on the share. Without it
the same keys are made from P0 alone, for a head that isn't his.
"""
import heapq
import numpy as np

NEW = ("noseFlareLeft noseFlareRight lipBite lipRollUpper lipRollLower lipCurlUpper lipCurlLower cheekSuckLeft cheekSuckRight "
       "mouthSmirkLeft mouthSmirkRight corrSmileJawLeft corrSmileJawRight").split()
CHANGED = "cheekPuff jawLeft jawRight jawForward mouthLeft mouthRight".split()
# his chin: 12-15 mm to the side and 12 forward, his lips 9-12 to the side; nostrils 1 mm a side; the cheeks 11 out, 5 in
P0 = {"JAW_SIDE": 1.55, "JAW_FWD": 1.7, "MOUTH_SIDE": 1.65,
      "FLARE": 2.2, "FLARE_UP": 0.6, "BITE_LIFT": 0.6, "BITE_JAW": 0.1,
      "ROLL_UP": 4.0, "ROLL_LOW": 5.0, "ROLL_BACK": 0.4, "ROLL_SHUT": 1.3, "CURL_UP": 3.6, "CURL_LOW": 4.2, "CURL_FWD": 2.4, "CURL_LIFT": 3.0, "CURL_DROP": 1.5,
      "PUFF": 11.0, "PUFF_LIPS": 8.0, "SUCK": 6.5, "SMIRK": 1.25, "SMIRK_OUT": 3.5, "SMIRK_RISE": 3.5, "SMIRK_BACK": 7.5, "SMILE_JAW": 0.6}
FIELDS = ("puff", "suck", "smirk", "smileJaw")


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bump(x, c, lo, hi):
    """1 at c, 0 at c - lo and c + hi."""
    return np.where(x < c, smooth(c - lo, c, x), 1 - smooth(c, c + hi, x))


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


def _normals(B, t):
    f = np.cross(B[t[:, 1]] - B[t[:, 0]], B[t[:, 2]] - B[t[:, 0]])
    n = np.zeros_like(B)
    for k in range(3):
        np.add.at(n, t[:, k], f)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-20)


def _near(P, Q, k=4):
    """for each of P the k nearest of Q and their weights"""
    idx, w = np.zeros((len(P), k), int), np.zeros((len(P), k))
    for i in range(0, len(P), 512):
        d = np.linalg.norm(P[i:i + 512, None] - Q[None], axis=2)
        j = np.argpartition(d, k, axis=1)[:, :k]
        q = 1 / (np.take_along_axis(d, j, 1) + 0.05) ** 2
        idx[i:i + 512], w[i:i + 512] = j, q / q.sum(1, keepdims=True)
    return idx, w


def compute(M, own=None, params=None):
    """M: {"B": Nx3, "K": {key: delta}, "tris"} in face mm; own: {"V": Mx3, field: Mx3}, the left side's movement.
    Returns ({key: delta}, {key: factor for the teeth and tongue}, info)."""
    p = {**P0, **(params or {})}
    _, first, inv = np.unique(np.round(M["B"] * 1e3).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    B, K = M["B"][first], {k: v[first] for k, v in M["K"].items()}
    t = inv[M["tris"]]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]
    n, e = len(B), _edges(t)
    X, Y, A = B[:, 0], B[:, 1], np.abs(B[:, 0])
    N = _relax(_normals(B, t), e, n, 2)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    ex, ey, ez = np.eye(3)
    v = lambda f, axis: np.asarray(f)[:, None] * axis
    half = smooth(-6, 6, X)
    part = {"Left": half, "Right": 1 - half}
    sign = {"Left": 1, "Right": -1}

    # ---- the lips: seam, how far from it, inside or outside
    jaw = -K["jawOpen"][:, 1]
    low = smooth(0.12, 0.5, jaw / jaw.max())
    lips = np.linalg.norm(K["lipClosed"], axis=1) > 0.2
    up, lo = np.where(lips & (low < 0.35))[0], np.where(lips & (low >= 0.35))[0]
    d = np.linalg.norm(B[up][:, None] - B[lo][None], axis=2)
    seeds = np.unique(np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]])
    xc = float(A[seeds].max()) + 1.5
    seam = B[seeds]
    dist = _geodesic(B, e, seeds, 60.0)
    q = np.linspace(0, xc - 2, 9)
    at = lambda c: np.interp(A, q, [seam[np.abs(np.abs(seam[:, 0]) - w) < 3, c].mean() for w in q])
    seam_y, seam_z = at(1), at(2)
    a = np.clip(A / xc, 0, 1)
    bow = np.clip(1 - a ** 2.6, 0, 1)
    inside = (B[:, 2] < seam_z - 0.5) & (dist < 25) & (A < xc)

    def roll(side, mm, back):
        """The lip slides along its own profile: mm > 0 into the mouth, < 0 out of it."""
        own_ = (1 - low) if side == "up" else low
        s = np.where(inside, -dist, dist)                      # along the profile: 0 at the seam, + on the outside
        near = np.where((own_ > 0.5) & (dist < 24) & (A < xc + 6))[0]
        order = near[np.argsort(s[near])]
        # the profile in 7 mm slices across the mouth: height and depth over the way along it
        w_s = np.linspace(-10, 20, 61)
        mids = np.linspace(0, xc, 8)
        prof = []
        for m in mids:
            g = np.exp(-((A[order][None] - m) / 3.0) ** 2) * np.exp(-((s[order][None] - w_s[:, None]) / 1.1) ** 2) + 1e-9
            prof.append((g[..., None] * B[order][None][..., 1:]).sum(1) / g.sum(1, keepdims=True))
        prof = np.array(prof)                                  # slices x way x (y, z)
        fx = np.clip(A / mids[1], 0, len(mids) - 1.001)
        i0, f0 = fx.astype(int), (fx % 1)[:, None]

        def on(way):
            c = np.clip((way - w_s[0]) / (w_s[1] - w_s[0]), 0, len(w_s) - 1.001)
            j, g = c.astype(int), (c % 1)[:, None]
            r = lambda i: prof[i, j] * (1 - g) + prof[i, j + 1] * g
            return r(i0) * (1 - f0) + r(np.minimum(i0 + 1, len(mids) - 1)) * f0
        reach = np.where(s >= 0, 1 - smooth(4, 15, s), 1 - smooth(3, 9, -s))
        w = own_ * np.clip(1 - a ** 1.8, 0, 1) * reach
        dd = np.zeros((n, 3))
        dd[:, 1:] = (on(s - mm * w) - on(s)) * (own_ * (A < xc + 6))[:, None]
        return dd + v(-back * w, ez)

    out, info = {}, {"half_width_mm": round(xc, 1), "seam_verts": int(len(seeds))}
    d_up = roll("up", p["ROLL_UP"], p["ROLL_BACK"])
    d_lo = roll("low", p["ROLL_LOW"], p["ROLL_BACK"])
    skirt = lambda f0, f1: bow * (1 - smooth(f0, f1, dist))
    # the red leaves a gap: what is left of the lips closes it
    out["lipRollUpper"], out["lipRollLower"] = d_up - v((1 - low) * skirt(3, 14), p["ROLL_SHUT"] * ey), d_lo + v(low * skirt(3, 14), p["ROLL_SHUT"] * ey)
    c_up = roll("up", -p["CURL_UP"], 0)
    c_lo = roll("low", -p["CURL_LOW"], 0)
    out["lipCurlUpper"] = c_up + v((1 - low) * skirt(4, 16), p["CURL_LIFT"] * ey + 0.7 * p["CURL_FWD"] * ez)
    out["lipCurlLower"] = c_lo + v(low * skirt(4, 16), -p["CURL_DROP"] * ey + p["CURL_FWD"] * ez)

    # ---- the bite: f/v's lower lip without its raised upper lip
    lower = (smooth(0.3, 0.7, low) * (1 - smooth(0.7, 1.05, a)))[:, None]      # not at the corners, or they fold
    out["lipBite"] = K["lipTuck"] * (lower + (1 - lower) * p["BITE_LIFT"]) + p["BITE_JAW"] * K["jawOpen"]

    # ---- the nostrils: placed on the wings, which are the widest part of the nose over the lip
    nose = (A > 9) & (A < 24) & (Y > seam_y + 17) & (Y < seam_y + 38) & (B[:, 2] > 4)
    wing_y = float(np.median(Y[nose & (np.abs(N[:, 0]) > 0.8)])) if (nose & (np.abs(N[:, 0]) > 0.8)).any() else float(seam_y.min() + 27)
    for nm, s_ in sign.items():
        x = X * s_
        w = smooth(3.5, 12.5, x) * (1 - smooth(18, 27, x)) * bump(Y, wing_y, 10, 12) * smooth(-4, 6, B[:, 2])
        out["noseFlare" + nm] = v(w, s_ * p["FLARE"] * ex + p["FLARE_UP"] * ey)

    # ---- the cheeks
    def mine(name, side):
        """his own movement, on this side"""
        P = B * [sign[side], 1, 1]
        return (own[name][near_[side][0]] * near_[side][1][..., None]).sum(1) * [sign[side], 1, 1]
    lipskin = np.where((dist < 14) & ~inside)[0]

    def shut(q):
        """the lips move as one: the landmarks of the two differ by a mm or so, which would part them"""
        k = np.where((dist < 12) & (A < xc + 8))[0]
        w = np.exp(-((B[k][:, None, :2] - B[lipskin][None, :, :2]) ** 2).sum(2) / (2 * 3.5 ** 2)) + 1e-12
        f = (1 - smooth(5, 12, dist[k]))[:, None]
        out_ = q.copy()
        out_[k] = (1 - f) * q[k] + f * (w @ q[lipskin]) / w.sum(1, keepdims=True)
        return out_
    if own:
        near_ = {s_: _near(B * [sign[s_], 1, 1], own["V"]) for s_ in sign}
    cy = float(np.median(seam_y)) + 6
    front = smooth(-0.15, 0.25, N[:, 2]) * (Y > -125)
    pad = lambda x: bump(x, 43, 24, 24) * bump(Y, cy, 30, 27) * front
    if own:
        out["cheekPuff"] = shut(mine("puff", "Left") * v(half, np.ones(3)) + mine("puff", "Right") * v(1 - half, np.ones(3)))
    else:
        out["cheekPuff"] = v(p["PUFF"] * (pad(X) + pad(-X)), np.ones(3)) * N + v(p["PUFF_LIPS"] * (1 - smooth(6, 24, dist)) * (1 - smooth(20, 34, A)), ez)
    for nm, s_ in sign.items():
        shape = bump(X * s_, 40, 20, 24) * bump(Y, cy + 2, 26, 24) * front
        out["cheekSuck" + nm] = mine("suck", nm) if own else v(-p["SUCK"] * shape, np.ones(3)) * N
        # ---- the smirk
        corner = np.exp(-(((X * s_ - xc) / 13) ** 2 + ((Y - cy + 5) / 12) ** 2)) * front
        out["mouthSmirk" + nm] = (shut(mine("smirk", nm)) if own else v(corner, np.array([s_ * p["SMIRK_OUT"], p["SMIRK_RISE"], -p["SMIRK_BACK"]]))) * p["SMIRK"]
        # ---- a smile with the mouth open: the jaw may not drag the corner down with it
        hold = np.exp(-(((X * s_ - xc) / 11) ** 2 + ((Y - cy + 6) / 11) ** 2))
        out["corrSmileJaw" + nm] = p["SMILE_JAW"] * (mine("smileJaw", nm) if own else v(-hold, np.ones(3)) * K["jawOpen"])

    # ---- larger, as they were
    scale = {"jawLeft": p["JAW_SIDE"], "jawRight": p["JAW_SIDE"], "jawForward": p["JAW_FWD"], "mouthLeft": p["MOUTH_SIDE"], "mouthRight": p["MOUTH_SIDE"]}
    for k, f in scale.items():
        out[k] = K[k] * f
    for k, q in out.items():
        if k not in scale:
            q = _relax(q, e, n, 1 if k.startswith("lip") else 2)
            q[np.linalg.norm(q, axis=1) < 0.03] = 0
            out[k] = q
    info["max_mm"] = {k: round(float(np.linalg.norm(q, axis=1).max()), 1) for k, q in out.items()}
    # the parts behind the lips: jaw keys grow with the head's, the bite takes its bit of jaw along
    parts = {**{k: {k: f} for k, f in scale.items() if k.startswith("jaw")}, "lipBite": {"jawOpen": p["BITE_JAW"]}}
    return {k: q[inv] for k, q in out.items()}, parts, info


def _co(data, n):
    c = np.zeros(n * 3)
    data.foreach_get("co", c)
    return c.reshape(-1, 3)


def _set(o, name, co):
    k = o.data.shape_keys.key_blocks.get(name) or o.shape_key_add(name=name, from_mix=False)
    k.data.foreach_set("co", co.ravel())
    k.value = 0.0


def _run(SHARE, ASSET, own_file, params):
    import bpy
    bpy.context.view_layer.update()
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head, me = obj["head"], obj["head"].data
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    kb = me.shape_keys.key_blocks
    assert not set(NEW) & set(kb.keys()), "expr_keys already applied to this head"
    h = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), h)
    n = len(me.vertices)
    base = _co(kb[0].data, n)
    _, tris = h["tri_data"](me, base)
    eyes = []
    for name in ("eye-L", "eye-R"):
        o = obj[name]
        m = np.array(o.matrix_world)
        eyes.append((_co(o.data.vertices, len(o.data.vertices)) @ m[:3, :3].T + m[:3, 3]).mean(0))
    mid, mm = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    face = lambda d: np.c_[d[:, 0], d[:, 2], -d[:, 1]] / mm      # Blender (x, y back, z up) -> face mm (x, up, forward)
    back = lambda d: np.c_[d[:, 0], -d[:, 2], d[:, 1]] * mm
    own = dict(np.load(own_file)) if own_file else None
    new, parts, info = compute({"B": face(base - mid), "K": {k.name: face(_co(k.data, n) - base) for k in kb[1:]}, "tris": tris}, own, params)
    new = {k: back(d) for k, d in new.items()}
    for part in ("teeth-lower", "tongue"):                       # what the jaw carries; still in the rest, but every mesh has every key
        o = obj[part]
        k2 = o.data.shape_keys.key_blocks
        m = len(o.data.vertices)
        rest = _co(k2[0].data, m)
        old = {k.name: _co(k.data, m) - rest for k in k2[1:]}
        for k in new:
            if k in parts or k in NEW:
                _set(o, k, rest + sum((f * old[j] for j, f in parts.get(k, {}).items()), np.zeros_like(rest)))
        o.data.update()
    info["hair_mm"] = {}
    o = obj.get("facial-hair")
    if o and o.data.shape_keys:                                  # beard, moustache and brow cards follow
        P = _co(o.data.shape_keys.key_blocks[0].data, len(o.data.vertices))
        bound = h["bind"](P, base, tris)
        rest = h["pose"](bound, base, tris)
        for k, d in new.items():
            q = h["pose"](bound, base + d, tris) - rest
            q[np.linalg.norm(q, axis=1) < 2e-5] = 0
            if q.any() or k in o.data.shape_keys.key_blocks:
                _set(o, k, P + q)
                info["hair_mm"][k] = round(float(np.linalg.norm(q, axis=1).max() * 1000), 1)
        o.data.update()
    for k, d in new.items():
        _set(head, k, base + d)
    me.update()
    info["keys"] = len(kb) - 1
    return info


if "ASSET" in globals():
    result = _run(globals().get("SHARE", "Y:/owyn.ai-assets"), globals()["ASSET"], globals().get("OWN"), globals().get("EXPR_KEYS", {}))
