"""Lids that move as far as his, shut lips that shut, and changes to the face at rest that Owyn chooses from (owyn-9ah.145, .146, .147).
head_b18_build.py runs it, last, on a finished head that has grin_keys.py's keys.

Always:
- eyeSquint*, eyeWide*     the lids travel as far as his do (he closes 5.8 mm in a hard squint and opens 2.5-4 when surprised; b17: 2.7 and 1.5)
- mouthSmile*, cheekSquint* push the lower lid up less (b17's eyes closed 0.6 mm more than his in the same smile)
- the face at rest         the lower lip meets the upper one in the middle: a slit of up to 0.4 mm there showed 3 mm2 of teeth from the front
Only when asked (REST), each at 1 = as measured; all of it is his face at rest, so his choice:
- eyes    both eyes 1.2 mm nearer the nose, inner corners 0.5 more, outer corners 1.1 lower
- brows   1.8 mm higher over the eyes
- lips    red of the upper lip 1.4 mm and of the lower 1.0 thinner, mouth 1.5 narrower. The line where they meet stays, and every shape made to touch (PLACED) ends where it did
- iris    brighter and less orange, the white brighter (colour only)
compute() is plain numpy in face mm (x to his left, y up, z forward, 60 mm between the eyes), like expr_keys.py, whose helpers it uses. Sizes are P0.
"""
import os
import numpy as np

SIDES = (("Left", 1), ("Right", -1))
P0 = {"SQUINT_LOW": 1.45, "SQUINT_UP": 3.0, "WIDE_UP": 1.9, "WIDE_LOW": 1.0, "SMILE_LID": .45, "CHEEK_LID": .75, "SEAL": .3, "SEAL_WIDE": 14.0,
      "EYES_IN": 1.2, "CORNER_IN": .5, "CORNER_DOWN": 1.1, "BROW_IN": .13, "BROW_OUT": .2, "LIP_UP": 1.4, "LIP_LOW": 1.0, "MOUTH_IN": .75,
      "IRIS_GAIN": 1.9, "IRIS_GREY": .5, "WHITE_GAIN": 1.5, "LID": .4}

# lip shapes made to a place (on the other lip, on the teeth): they end where they did, whatever the mouth at rest does
PLACED = ("lipClosed", "lipSeal", "lipTuck", "lipFlare", "lipBite", "viseme_PP", "viseme_FF", "viseme_CH")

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


def _clear(B, d, eyes, least):
    """pushes B + d out of the eyeballs: `least` mm over them, or as close as the skin is at rest"""
    for c, r in eyes:
        for _ in range(3):
            w = B + d - c
            dd = np.linalg.norm(w, axis=1)
            need = np.minimum(r + least, np.linalg.norm(B - c, axis=1))
            bad = (dd < need) & (np.abs(d).sum(1) > 0)
            d[bad] += w[bad] * (need[bad] / dd[bad] - 1)[:, None]
    return d


def lids(M, eyes, params=None):
    """{key: delta} of the lid-moving keys. eyes = [(centre, radius) his left, right]."""
    p = {**P0, **(params or {})}
    B, K, t, inv = _weld(M)
    n, e = len(B), h["_edges"](t)
    out = {}
    for (nm, _), (c, r) in zip(SIDES, eyes):
        w = B - c
        gap = np.linalg.norm(w, axis=1) - r
        near = (1 - smooth(5, 12, gap)) * (w[:, 2] > 0)
        # the upper lid is what a blink brings down and surprise lifts; the lower one what a squint brings up
        up = np.maximum(smooth(.4, 1.6, -K["eyeBlink" + nm][:, 1]), smooth(.3, 1.2, K["eyeWide" + nm][:, 1]))
        low = smooth(.3, 1.2, K["eyeSquint" + nm][:, 1]) * (1 - up)

        def scaled(key, a, b):
            f = 1 + near * (up * (a - 1) + low * (b - 1))
            return _clear(B, h["_relax"](K[key] * f[:, None], e, n, 1) * near[:, None] + K[key] * (1 - near)[:, None], eyes, p["LID"])
        out["eyeSquint" + nm] = scaled("eyeSquint" + nm, p["SQUINT_UP"], p["SQUINT_LOW"])
        out["eyeWide" + nm] = scaled("eyeWide" + nm, p["WIDE_UP"], p["WIDE_LOW"])
        out["mouthSmile" + nm] = scaled("mouthSmile" + nm, 1, p["SMILE_LID"])
        out["cheekSquint" + nm] = scaled("cheekSquint" + nm, 1, p["CHEEK_LID"])
    return {k: v[inv] for k, v in out.items()}


def _lips(B, K, e):
    """upper and lower lip vertices, distance along the skin from the line where they meet, its half width and height"""
    jaw = -K["jawOpen"][:, 1]
    low = smooth(.12, .5, jaw / jaw.max())
    on = np.linalg.norm(K["lipClosed"], axis=1) > .2
    up, lo = np.where(on & (low < .35))[0], np.where(on & (low >= .35))[0]
    d = np.linalg.norm(B[up][:, None] - B[lo][None], axis=2)
    seeds = np.unique(np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]])
    return low, up, lo, h["_geodesic"](B, e, seeds, 60.), float(np.abs(B[seeds, 0]).max()) + 1.5, float(np.median(B[seeds, 1]))


def rest(M, eyes, want=None, params=None):
    """What to add to the face at rest, the part of it that is the mouth, and what to add to each eyeball's centre. want: {"eyes": 0..1, "brows": ..., "lips": ...}"""
    p, want = {**P0, **(params or {})}, want or {}
    B, K, t, inv = _weld(M)
    n, e = len(B), h["_edges"](t)
    low, up, lo, dist, xc, seam = _lips(B, K, e)
    X, Y = B[:, 0], B[:, 1]
    d = np.zeros((n, 3))
    # the slit: the rise the lower lip needs, by width, to reach just past the upper one
    xs = np.linspace(-xc, xc, 41)
    edge = lambda ids, f: np.array([f(B[ids[np.abs(X[ids] - x) < 2.2], 1]) if (np.abs(X[ids] - x) < 2.2).any() else np.nan for x in xs])
    front = B[:, 2] > np.quantile(B[lo, 2], .35)
    slit = edge(up[front[up]], np.min) - edge(lo[front[lo] & (dist[lo] < 6)], np.max)
    need = np.interp(X, xs[np.isfinite(slit)], np.clip(slit[np.isfinite(slit)] + p["SEAL"], 0, 1.2)) * (1 - smooth(p["SEAL_WIDE"] * .6, p["SEAL_WIDE"], np.abs(X)))
    d[:, 1] += low * need * (1 - smooth(5, 16, dist)) * (B[:, 2] > 0)
    d = h["_relax"](d, e, n, 1)
    a = want.get("lips", 0)
    if a:
        flat = np.clip(1 - (np.abs(X) / xc) ** 2.5, 0, 1) * (B[:, 2] > 0)
        for mm, side, red in ((-p["LIP_UP"], 1 - low, 5.), (p["LIP_LOW"], low, 8.5)):
            d[:, 1] += a * mm * side * flat * smooth(.5, red, dist) * (1 - smooth(red + 1, red + 13, dist))
        d[:, 0] -= a * np.sign(X) * p["MOUTH_IN"] * smooth(2, xc, np.abs(X)) * (1 - smooth(xc, xc + 14, np.abs(X))) * (1 - smooth(8, 20, dist))
        d = h["_relax"](d, e, n, 1)
    mouth = d.copy()
    centres = np.zeros((2, 3))
    a = want.get("eyes", 0)
    if a:
        for i, ((nm, s), (c, r)) in enumerate(zip(SIDES, eyes)):
            w = B - c
            f = (1 - smooth(17, 34, np.hypot(w[:, 0], w[:, 1] * 1.1))) * smooth(-14, 0, w[:, 2]) * smooth(2, 12, X * s)
            d[:, 0] -= a * s * p["EYES_IN"] * f
            centres[i, 0] = -a * s * p["EYES_IN"]
            at = lambda dx, dy, wide: np.exp(-((w[:, 0] * s - dx) ** 2 + (w[:, 1] - dy) ** 2) / wide ** 2) * (w[:, 2] > -6)
            d[:, 0] -= a * s * p["CORNER_IN"] * at(-13.5, -4, 5)
            d[:, 1] -= a * p["CORNER_DOWN"] * at(11.5, -2, 7)
    a = want.get("brows", 0)
    if a:
        d += a * (p["BROW_IN"] * K["browInnerUp"] + p["BROW_OUT"] * (K["browOuterUpLeft"] + K["browOuterUpRight"]))
    moved = [(c + q, r) for (c, r), q in zip(eyes, centres)]
    d = _clear(B, d, moved, p["LID"])
    d[np.linalg.norm(d, axis=1) < .02] = 0
    mouth[np.linalg.norm(mouth, axis=1) < .02] = 0
    return d[inv], mouth[inv], centres, {"slit_mm": [round(float(v), 2) for v in slit[10:31:5]]}


def iris(px, size, r_mm, iris_mm, k, p):
    """the eye atlas (rows from the bottom, linear rgb): both halves, iris and white by distance from the middle"""
    w, hh = size
    y, x = np.mgrid[0:hh, 0:w]
    half = w / 2
    r = np.hypot((x % half + .5) / half * 2 - 1, (y + .5) / hh * 2 - 1) * r_mm
    on = 1 - smooth(iris_mm / 2 - .5, iris_mm / 2 + .2, r)
    pupil = 1 - smooth(1.7, 2.3, r)
    c = px[..., :3]
    grey = (c @ [.2126, .7152, .0722])[..., None] * [1.12, 1., .8]
    lit = (c * (1 - p["IRIS_GREY"]) + grey * p["IRIS_GREY"]) * p["IRIS_GAIN"]
    new = c * (1 - on)[..., None] * p["WHITE_GAIN"] + (lit * (1 - pupil)[..., None] + c * pupil[..., None]) * on[..., None]
    px[..., :3] = np.clip(c + k * (new - c), 0, .82)
    return px


def _run(SHARE, ASSET, want, params):
    import bpy
    bpy.context.view_layer.update()
    p = {**P0, **(params or {})}
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head, me = obj["head"], obj["head"].data
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    kb = me.shape_keys.key_blocks
    assert "corrSmileShutLeft" in kb and not me.get("eye_keys"), "needs grin_keys.py's keys, and runs once"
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
    balls = [(face((c - mid)[None])[0], r / mm) for c, r in eyes]
    new = {k: back(d) for k, d in lids(M, balls, params).items()}
    add, mouth, centres, info = rest(M, balls, want, params)
    for k in PLACED:
        new[k] = old[k] - back(mouth)
    add = back(add)
    for name, c in zip(("eye-L", "eye-R"), back(centres)):
        obj[name].location = [float(v) for v in np.array(obj[name].location) + c]
    if want.get("iris"):
        images = {nd.image for name in ("eye-L", "eye-R") for s in obj[name].material_slots for nd in s.material.node_tree.nodes if nd.type == "TEX_IMAGE" and nd.image}
        for im in images:
            if im.size[0] != 2 * im.size[1] or im.colorspace_settings.name != "sRGB":
                continue
            px = np.zeros(4 * im.size[0] * im.size[1], np.float32)
            im.pixels.foreach_get(px)
            q = px.reshape(im.size[1], im.size[0], 4).astype(float)
            lin = np.where(q[..., :3] <= .04045, q[..., :3] / 12.92, ((q[..., :3] + .055) / 1.055) ** 2.4)
            q[..., :3] = lin
            q = iris(q, tuple(im.size), eyes[0][1] * 1000, 11.5, want["iris"], p)
            q[..., :3] = np.where(q[..., :3] <= .0031308, q[..., :3] * 12.92, 1.055 * q[..., :3] ** (1 / 2.4) - .055)
            im.pixels.foreach_set(q.astype(np.float32).ravel())
            im.update()
            im.pack()
            info["iris"] = im.name
    info["hair_mm"] = {}
    for part in ("facial-hair", "hair"):
        o = obj.get(part)
        if not o or not o.data.shape_keys:
            continue
        kh = o.data.shape_keys.key_blocks
        m = len(o.data.vertices)
        P = co(kh[0].data, m)
        bound = a3["bind"](P, base, tris)
        was = a3["pose"](bound, base, tris)
        shift = a3["pose"](bound, base + add, tris) - was
        shift[np.linalg.norm(shift, axis=1) < 2e-5] = 0
        moves = {k.name: co(k.data, m) - P for k in kh[1:]}
        for k, d in new.items():
            q = a3["pose"](bound, base + d, tris) - was
            q[np.linalg.norm(q, axis=1) < 2e-5] = 0
            if q.any() or k in kh:
                moves[k] = q
        for k, q in moves.items():
            put(o, k, P + shift + q)
        kh[0].data.foreach_set("co", (P + shift).ravel())
        o.data.vertices.foreach_set("co", (P + shift).ravel())
        o.data.update()
        info["hair_mm"][part] = round(float(np.linalg.norm(shift, axis=1).max() * 1000), 2)
    for k, d in {**old, **new}.items():
        put(head, k, base + add + d)
    kb[0].data.foreach_set("co", (base + add).ravel())
    me.vertices.foreach_set("co", (base + add).ravel())
    me["eye_keys"] = 1
    me.update()
    info["rest_mm"] = round(float(np.linalg.norm(add, axis=1).max() * 1000), 2)
    info["keys"] = len(me.shape_keys.key_blocks) - 1
    return info


if "ASSET" in globals():
    result = _run(globals()["SHARE"], globals()["ASSET"], globals().get("REST", {}), globals().get("EYE_KEYS", {}))
