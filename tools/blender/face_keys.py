"""Upper-face shape keys (owyn-vwb.25): brows with the forehead, glabella, lids, cheeks, nasolabial fold, nose and chin, on
any head built from the template.

g = {"SHARE": ..., "ASSET": "head-owyn-b7"}; exec(open(f"{SHARE}/scripts/face_keys.py").read(), g)
A step of head_b7_build.py, on a finished head (hair included: its cards are re-posed onto the changed keys).

Why: the template's expression units were carried to the heads as they were. They move a few forehead vertices *above* the
brow (none of Owyn's brow hair on b5), cheekSquint 0.6 mm, and a smile stops below the cheekbone. Everything here is
placed on the head's own landmarks instead (eyeballs, lid margins, the brow's hair cards, lip seam), in mm at an
interocular distance of 60, so it carries to every head. Units: metres, face toward -Y.
- rebuilt: browInnerUp, browDown*, browOuterUp*, eyeSquint*, eyeWide*, cheekSquint*, cheekPuff
- extended, unchanged at and around the lips: mouthSmile* (cheek bulge, nasolabial fold), noseSneer* (side of the nose),
  mouthShrugLower (chin boss)
- new correctives, driven by src/facerig.ts: corrWorry (browInnerUp x browDown), corrSmileSquint* (cheekSquint x eyeSquint)
All other keys, the visemes included, are untouched. compute() is plain numpy and also works on vertices split at UV seams.
"""
import numpy as np

REBUILT = ("browInnerUp browDownLeft browDownRight browOuterUpLeft browOuterUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight "
           "cheekSquintLeft cheekSquintRight cheekPuff").split()
EXTENDED = "mouthSmileLeft mouthSmileRight noseSneerLeft noseSneerRight mouthShrugLower".split()
CORRECTIVES = "corrWorry corrSmileSquintLeft corrSmileSquintRight".split()
# mm at weight 1. The brows follow what MediaPipe measured on Owyn: 6.5-7.7 mm up at 0.85-0.9, 5-6 mm down at 0.6
P0 = {"INNER_UP": 11.5, "OUTER_UP": 11.0, "DOWN": 8.0, "DOWN_IN": 3.2, "FURROW": 1.6, "FOREHEAD_BUNCH": 1.2,
      "SQUINT_LOW": 2.6, "SQUINT_UP": 1.3, "SQUINT_ROLL": 0.9, "WIDE_UP": 3.0, "WIDE_LOW": 0.7,
      "CHEEK_UP": 5.0, "CHEEK_OUT": 5.0, "CHEEK_LID": 1.5,
      "SMILE_UP": 3.0, "SMILE_OUT": 4.0, "FOLD": 2.2, "PUFF": 9.0, "SNEER": 1.8, "CHIN_UP": 3.6, "CHIN_OUT": 1.4,
      "WORRY_UP": 3.2, "WORRY_IN": 1.0}
LID_GAP = 0.0004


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


def _normals(B, t):
    f = np.cross(B[t[:, 1]] - B[t[:, 0]], B[t[:, 2]] - B[t[:, 0]])
    n = np.zeros_like(B)
    for k in range(3):
        np.add.at(n, t[:, k], f)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-20)


def _hidden(B, t, depth=0.004):
    """Vertices more than `depth` behind the face's front surface (the mouth's and nostrils' inside)."""
    P, a, b, c = B[:, [0, 2]], B[t[:, 0]], B[t[:, 1]], B[t[:, 2]]
    out = np.zeros(len(B), bool)
    e0, e1 = (b - a)[:, [0, 2]], (c - a)[:, [0, 2]]
    det = e0[:, 0] * e1[:, 1] - e0[:, 1] * e1[:, 0]
    ok = np.abs(det) > 1e-14
    det = np.where(ok, det, 1.0)
    for i in range(0, len(B), 256):
        q = P[i:i + 256, None] - a[None][:, :, [0, 2]]
        u = (q[..., 0] * e1[:, 1] - q[..., 1] * e1[:, 0]) / det
        v = (e0[:, 0] * q[..., 1] - e0[:, 1] * q[..., 0]) / det
        y = a[:, 1] + u * (b - a)[:, 1] + v * (c - a)[:, 1]
        hit = ok & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
        out[i:i + 256] = np.where(hit, y, np.inf).min(1) < B[i:i + 256, 1] - depth
    return out


def compute(M, params=None):
    """M: {"B": Nx3, "K": {key: delta}, "tris", "eyes": [(centre, radius) left (+X), right], "brow": hair root points or
    None}. Returns ({key: new delta}, info)."""
    p = {**P0, **(params or {})}
    _, first, inv = np.unique(np.round(M["B"] * 1e6).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    B, K = M["B"][first], {k: v[first] for k, v in M["K"].items()}
    tris = inv[M["tris"]]
    tris = tris[(tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 2] != tris[:, 0])]
    n, e = len(B), _edges(tris)
    centre = [np.asarray(c, float) for c, _ in M["eyes"]]
    mid = (centre[0] + centre[1]) / 2
    mm = np.linalg.norm(centre[0] - centre[1]) / 60          # one "mm" on this head, in metres
    q = (B - mid) / mm
    X, Z = q[:, 0], q[:, 2]
    N = _relax(_normals(B, tris), e, n, 2)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    slide = _relax(N, e, n, 14)                                # smooth: the lids' folds must not steer the skin over them
    slide /= np.linalg.norm(slide, axis=1, keepdims=True) + 1e-12
    skin = (~_hidden(B, tris)).astype(float) * (q[:, 1] < 70)

    def move(up=0, out=0, bulge=0):
        """Skin sliding over the bone: up / outward (+X) along the surface, plus `bulge` out of it (mm fields)."""
        d = np.zeros((n, 3))
        d[:, 0] += out
        d[:, 2] += up
        d -= 0.8 * (d * slide).sum(1, keepdims=True) * slide
        return d + np.asarray(bulge * np.ones(n))[:, None] * slide

    # ---- lips: nothing here may change them (lip-sync)
    lipk = [k for k in ("lipUpperUp", "lipLowerDown", "lipTuck", "lipRound", "mouthPucker") if k in K]
    lipv = np.linalg.norm(K.get("lipClosed", K["mouthPressLeft"] + K["mouthPressRight"]), axis=1) > 0.0002
    for k in lipk[:2]:
        lipv |= np.linalg.norm(K[k], axis=1) > 0.002
    L = B[lipv]
    dl = np.min(np.linalg.norm(B[:, None] - L[None], axis=2), axis=1) / mm
    off_lips = smooth(3.0, 13.0, dl) * skin
    seam_z, corner = float(np.median(q[lipv, 2])), float(np.abs(q[lipv, 0]).max())

    # ---- per side: lid margins and the brow's middle line
    side = []
    for s, c in zip((1, -1), centre):
        r = [r for _, r in M["eyes"]][0 if s > 0 else 1] / mm
        w = (B - c) / mm
        d = np.linalg.norm(w, axis=1)
        az, el = np.arctan2(w[:, 0] * s, -w[:, 1]), np.arctan2(w[:, 2], np.hypot(w[:, 0], w[:, 1]))
        # the opening is the widest step in elevation between skin that faces out, in slices across the eye
        bins = np.linspace(-0.75, 0.75, 13)
        up, lo, uz = np.full(13, np.nan), np.full(13, np.nan), np.full(13, np.nan)
        near = (d > 1.05 * r) & (d < 1.65 * r) & (w[:, 1] < 0) & (N[:, 1] < 0.5) & (np.abs(el) < 0.75)
        for i, a in enumerate(bins):
            m = np.where(near & (np.abs(az - a) < 0.1))[0]
            m = m[np.argsort(el[m])]
            if len(m) < 4:
                continue
            j = int(np.argmax(np.diff(el[m])))
            if el[m[j + 1]] - el[m[j]] > 0.12:
                lo[i], up[i], uz[i] = el[m[j]], el[m[j + 1]], w[m[j + 1], 2]
        ok = np.isfinite(up)
        up, lo, uz = [np.interp(bins, bins[ok], v[ok]) for v in (up, lo, uz)]
        ex = float((c - mid)[0] / mm) * s                      # the eye's own distance from the midline
        x = X * s
        brow = lambda x_: 13.5 + 0 * x_
        if M.get("brow") is not None:
            b = (np.asarray(M["brow"]) - mid) / mm
            b = b[(b[:, 0] * s > 8) & (b[:, 0] * s < 60)]
            if len(b) > 60:
                cx = np.linspace(12, 54, 8)
                cz = np.array([np.median(b[np.abs(b[:, 0] * s - v) < 5, 2]) if (np.abs(b[:, 0] * s - v) < 5).sum() > 5 else np.nan for v in cx])
                g = np.isfinite(cz)
                fit = np.polyfit(cx[g], cz[g], 2)
                brow = lambda x_, f=fit: np.polyval(f, np.clip(x_, 10, 58))
        side.append(dict(s=s, c=c, r=r, w=w, d=d, az=az, el=el, x=x, ex=ex, h=Z - brow(x), browz=brow(x),
                         up=np.interp(az, bins, up), lo=np.interp(az, bins, lo), zc=w[:, 2],
                         bins=(up, lo), lidz=np.interp(x - ex, np.sin(bins) * 1.3 * r, uz), name="Left" if s > 0 else "Right"))
    h = np.where(X > 0, side[0]["h"], side[1]["h"])
    browz = np.where(X > 0, side[0]["browz"], side[1]["browz"])
    lidz = np.where(X > 0, side[0]["lidz"], side[1]["lidz"])
    A = np.abs(X)
    half = smooth(-7, 7, X)                                    # 1 = his left
    part = {1: half, -1: 1 - half}

    # ---- brows: full at the hair, forehead dragged along (fading at the hairline), the lid's skin unfolding below
    root = np.interp(A, [0, 7, 14, 20], [-14, -9, 0, 0])       # the glabella moves down to the bridge of the nose
    foot = np.where(A < 14, root, lidz + 1.0)
    t = np.clip((Z - foot) / np.maximum(browz - 1.5 - foot, 3), 0, 1)
    under = 0.5 * t + 0.5 * smooth(0, 1, t)                    # evenly stretched, not in one crease
    above = 1 - 0.55 * smooth(3, 24, h) - 0.45 * smooth(18, 50, h)
    lift = under * above * skin
    furrows = bump(h, 17, 14, 22) * skin                       # where the frontalis bunches the skin
    out = {}
    inner = 0.88 + 0.12 * smooth(0, 9, A)
    inner = inner * (1 - 0.6 * smooth(17, 33, A) - 0.4 * smooth(28, 48, A))
    out["browInnerUp"] = move(up=p["INNER_UP"] * inner * lift, bulge=p["FOREHEAD_BUNCH"] * inner * furrows)
    for S in side:
        s, x, nm, own = S["s"], S["x"], S["name"], part[S["s"]]
        outer = smooth(18, 44, x) * (1 - smooth(56, 74, x))
        out["browOuterUp" + nm] = move(up=p["OUTER_UP"] * outer * lift, bulge=0.8 * p["FOREHEAD_BUNCH"] * outer * furrows)
        # corrugator and procerus: down and in, the skin between the brows pushed out
        down = (0.55 + 0.45 * bump(x, 16, 16, 34)) * (1 - 0.75 * smooth(38, 60, x)) * own * skin
        reach = under * (1 - smooth(4, 34, h))
        pull = bump(x, 15, 13, 30) * own * under * (1 - smooth(5, 26, h)) * skin
        knot = bump(x, 9, 9, 11) * own * bump(h, 0, 12, 13) * skin
        out["browDown" + nm] = move(up=-p["DOWN"] * down * reach, out=-s * p["DOWN_IN"] * pull, bulge=p["FURROW"] * knot)

    # ---- lids turn round the eyeball; the skin next to them follows
    def turn(S, mm_up, w):
        """Rotation of the lids about the eye's axis: `mm_up` at the lids' margins, weight w."""
        a = mm_up * w / (1.3 * S["r"])
        y, z = S["w"][:, 1], S["w"][:, 2]
        # up at the front of the eye = from -y toward +z
        return np.c_[np.zeros(n), y * np.cos(a) + z * np.sin(a) - y, z * np.cos(a) - y * np.sin(a) - z]

    for S in side:
        s, nm, x, r = S["s"], S["name"], S["x"], S["r"]
        across = np.clip(np.cos(np.clip(S["az"] / 0.95, -1, 1) * np.pi / 2), 0, 1) ** 0.6 * (S["w"][:, 1] < 0)
        gap = S["d"] - r
        lidt = 1 - smooth(6.5, 13, gap)
        midl = (S["up"] + S["lo"]) / 2
        low = (S["el"] < midl).astype(float)
        below = (S["lo"] - S["el"]) * 1.3 * r                         # mm of skin below the lower margin
        lowfall = 1 - smooth(3, 17, below)
        upfall = 1 - smooth(2, 7, (S["el"] - S["up"]) * 1.3 * r)
        lower = across * lidt * low * lowfall
        upper = across * lidt * (1 - low) * upfall
        near = np.hypot(x - S["ex"], 0)
        roll = bump(S["zc"], -9.5, 5, 6) * (1 - smooth(8, 17, near)) * skin * (gap < 12)
        crow = bump(x, S["ex"] + 19, 8, 14) * bump(S["zc"], -1, 13, 13) * skin
        sq = turn(S, p["SQUINT_LOW"], lower) + turn(S, -p["SQUINT_UP"], upper)
        sag = bump(S["zc"], -14, 8, 12) * (1 - smooth(14, 26, near)) * skin * (1 - lidt * across)
        out["eyeSquint" + nm] = sq + move(up=1.4 * sag, out=-s * 0.9 * crow, bulge=p["SQUINT_ROLL"] * roll + 0.4 * crow)

        out["eyeWide" + nm] = turn(S, p["WIDE_UP"], upper) + turn(S, -p["WIDE_LOW"], lower * (1 - smooth(1, 8, below)))

        # the cheek: zygomaticus and orbicularis lift the pad against the lower lid
        cx = S["ex"] + 6
        pad = bump(x, cx, 25, 26) * bump(Z, -26, 26, 17) * skin * off_lips
        mound = bump(x, cx, 19, 20) * bump(Z, -21, 19, 12) * skin * off_lips
        lidpush = lower * smooth(-0.02, 0.1, below / r + 0.1)
        nolid = 1 - lidt * across
        out["cheekSquint" + nm] = (move(up=p["CHEEK_UP"] * pad * nolid, bulge=p["CHEEK_OUT"] * mound * nolid)
                                   + move(out=-s * 1.0 * crow, bulge=0.5 * crow)
                                   + turn(S, p["CHEEK_LID"], lidpush))

        # smile: the cheek rounds up over the fold that runs from the nostril's wing past the mouth's corner
        fz = np.linspace(0, 1, 40)
        fx0, fx1 = 19.0, corner + 9.0
        line = np.c_[fx0 + (fx1 - fx0) * fz ** 1.15, -42 + (seam_z - 4 + 42) * fz]
        dd = np.hypot(x[:, None] - line[:, 0], Z[:, None] - line[:, 1])
        j = dd.argmin(1)
        sd = dd.min(1) * np.sign(x - line[j, 0])
        ends = np.clip(np.sin(np.pi * np.clip(fz[j] * 0.9 + 0.08, 0, 1)), 0, 1)
        groove = np.exp(-(sd / 3.2) ** 2) * ends
        ridge = bump(sd, 9, 8, 22) * bump(Z, -37, 24, 17) * smooth(8, 17, x)
        out["mouthSmile" + nm] = K["mouthSmile" + nm] + mm * (off_lips[:, None] * move(
            up=p["SMILE_UP"] * bump(x, cx - 2, 22, 26) * bump(Z, -31, 22, 18) * nolid,
            bulge=(p["SMILE_OUT"] * ridge - p["FOLD"] * groove) * nolid) + turn(S, 0.7, lidpush))
        # sneer: the skin beside the nose bunches up toward the inner eye corner
        ala = bump(x, 14, 10, 14) * bump(Z, -28, 18, 17) * skin * off_lips
        out["noseSneer" + nm] = K["noseSneer" + nm] + mm * move(up=p["SNEER"] * ala, bulge=0.6 * p["SNEER"] * bump(x, 9, 8, 9) * bump(Z, -14, 12, 12) * skin)
        # smile's cheek and a squint together push the lower lid twice and would hide the iris: take one back, puff the bag
        out["corrSmileSquint" + nm] = turn(S, -1.6, lower) + move(bulge=0.8 * roll)
    puff = sum(bump(S["x"], 41, 26, 24) * bump(Z, seam_z + 8, 30, 24) for S in side) * off_lips
    out["cheekPuff"] = move(bulge=p["PUFF"] * puff)
    # mentalis: the chin's pad slides up under the lower lip
    chin = bump(X, 0, 17, 17) * bump(Z, seam_z - 23, 16, 15) * off_lips
    out["mouthShrugLower"] = K["mouthShrugLower"] + mm * move(up=p["CHIN_UP"] * chin, bulge=p["CHIN_OUT"] * chin)
    # worry: brows pulled in and up at once. The sum of the two keys only lowers the raised brow; its inner ends stay up
    worry = bump(A, 11, 11, 17) * lift
    out["corrWorry"] = move(up=p["WORRY_UP"] * worry, out=-np.sign(X) * p["WORRY_IN"] * smooth(0, 9, A) * worry,
                            bulge=0.8 * bump(A, 8, 8, 12) * bump(h, 9, 9, 14) * skin)

    for k, d in out.items():
        if k in EXTENDED:
            old = K[k]
            fix = _relax(d - old, e, n, 2) * (off_lips[:, None] if k != "noseSneerLeft" and k != "noseSneerRight" else 1)
            out[k] = old + fix
        else:
            lidmask = np.min([S["d"] - S["r"] for S in side], axis=0) < 6
            soft = _relax(d, e, n, 3)
            out[k] = mm * np.where(lidmask[:, None], _relax(d, e, n, 1), soft)
    # no lid inside an eyeball, in any key and in the usual sums of them
    for k, d in out.items():
        for S in side:
            v = B + d - S["c"]
            dist, rr = np.linalg.norm(v, axis=1), S["r"] * mm + LID_GAP
            rest = np.linalg.norm(B - S["c"], axis=1)
            bad = (dist < np.minimum(rr, rest)) & (dist > 1e-6)
            d[bad] += (v[bad] / dist[bad, None]) * (np.minimum(rr, rest)[bad] - dist[bad])[:, None]
        d[np.linalg.norm(d, axis=1) < 2e-5] = 0
    info = {"mm": round(mm * 1000, 4), "seam_z": round(seam_z, 1), "corner_x": round(corner, 1),
            "brow_z": [round(float(np.interp(v, np.sort(S["x"]), S["browz"][np.argsort(S["x"])])), 1) for S in side for v in (14, 30, 48)],
            "lids_deg": [[np.degrees(v[2:11:4]).round().tolist() for v in S["bins"]] for S in side],
            "max_mm": {k: round(float(np.linalg.norm(d, axis=1).max() * 1000), 1) for k, d in out.items()}}
    return {k: d[inv] for k, d in out.items()}, info


def _co(data, n):
    c = np.zeros(n * 3)
    data.foreach_get("co", c)
    return c.reshape(-1, 3)


def _set(o, name, co):
    k = o.data.shape_keys.key_blocks.get(name) or o.shape_key_add(name=name, from_mix=False)
    k.data.foreach_set("co", co.ravel())
    k.value = 0.0


def _run(SHARE, ASSET, params):
    import bpy
    bpy.context.view_layer.update()                            # matrices of just-loaded objects
    col = bpy.data.collections[ASSET]
    obj = {o.name.split(".")[0]: o for o in col.objects if o.type == "MESH"}
    head = obj["head"]
    me = head.data
    assert not me.get("face_keys"), "face_keys already applied to this head"
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    h = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), h)
    n = len(me.vertices)
    kb = me.shape_keys.key_blocks
    base = _co(kb[0].data, n)
    _, tris = h["tri_data"](me, base)
    eyes = []
    for name in ("eye-L", "eye-R"):
        o = obj[name]
        c = _co(o.data.vertices, len(o.data.vertices)) @ np.array(o.matrix_world)[:3, :3].T + np.array(o.matrix_world)[:3, 3]
        eyes.append((c.mean(0), float(np.linalg.norm(c - c.mean(0), axis=1).mean())))
    brow = None
    fh = obj.get("facial-hair")
    if fh:                                                     # atlas column 14: the brow cards
        fm = fh.data
        uv, vi = np.zeros(len(fm.loops) * 2), np.zeros(len(fm.loops), dtype=np.int64)
        fm.uv_layers[0].data.foreach_get("uv", uv)
        fm.loops.foreach_get("vertex_index", vi)
        brow = _co(fm.vertices, len(fm.vertices))[np.unique(vi[np.floor(uv[::2] * 16) == 14])]
    new, info = compute({"B": base, "K": {k.name: _co(k.data, n) - base for k in kb[1:]}, "tris": tris, "eyes": eyes, "brow": brow}, params)
    info["hair_mm"] = {}
    for part in ("facial-hair", "hair"):                       # the cards follow the changed keys; every other key stays
        o = obj.get(part)
        if not o or not o.data.shape_keys:
            continue
        P = _co(o.data.shape_keys.key_blocks[0].data, len(o.data.vertices))
        bound = h["bind"](P, base, tris)
        rest = h["pose"](bound, base, tris)
        moved = {}
        for k, d in new.items():
            q = h["pose"](bound, base + d, tris) - rest
            top = float(np.linalg.norm(q, axis=1).max())
            if top < 5e-5 and k not in o.data.shape_keys.key_blocks:
                continue
            _set(o, k, P + (q if top >= 5e-5 else 0))
            moved[k] = round(top * 1000, 1)
        info["hair_mm"][part] = moved
        o.data.update()
    for k, d in new.items():
        _set(head, k, base + d)
    me["face_keys"] = 1
    me.update()
    info["keys"] = len(kb) - 1
    return info


if "ASSET" in globals():
    result = _run(globals().get("SHARE", "Y:/owyn.ai-assets"), globals()["ASSET"], globals().get("FACE_KEYS", {}))
