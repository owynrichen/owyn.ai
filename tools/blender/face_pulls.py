"""Bakes "Face pulls" (the scene editor's Copy face pulls) into a head's shape keys (owyn-vwb.31).

g = {"SHARE": ..., "SRC": "head-owyn-b8", "ASSET": "head-owyn-b9", "PULLS": "<the pasted JSON, or a path to it>"}
exec(open(f"{SHARE}/scripts/face_pulls.py").read(), g)
Optional "SKIN": "head-owyn-b8": take the skin image from that head's source/<SKIN>.blend instead of SRC's.
Run in an empty Blender file. Changes the pulled keys on the head (with lipSeal, lipTuck and lipFlare when the jaw changed),
changes the hair cards' copies with them, exports and saves source/<ASSET>.blend; load an empty file afterwards (the skin image is
Owyn's face). Everything else is SRC's. Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> check (owyn-export),
and `npx tsx tools/lipsync/pulls.ts compare <SRC.glb> <pulls.json> <ASSET.glb>`: must be a few hundredths of a mm.

remap() and what it uses are src/facepulls.ts in numpy: change both together. Face mm: 60 between the eyes, from between
the eyes, x to his left, y up, z forward.
"""
import json
import numpy as np

NO_PULL = {"up": 0.0, "out": 0.0, "turn": 0.0, "strength": 1.0, "reach": 1.0}
PARTS_LIPS = ("jawOpen", "mouthUpperUp", "mouthLowerDown")
ON_JAW = {"lipSeal": 0.4, "lipTuck": 0.1, "lipFlare": 0.03}
EYE_GAP = 0.4
X0, Y0, STEP, W, H, SIGMA = -99, -129, 3, 67, 77, 9


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def norm(a):
    return np.linalg.norm(a, axis=-1)


def surface(p, tris):
    a, b, c = p[tris[:, 0]], p[tris[:, 1]], p[tris[:, 2]]
    n, m = np.cross(b - a, c - a), (a + b + c) / 3
    i, j = np.floor((m[:, 0] - X0) / STEP).astype(int), np.floor((m[:, 1] - Y0) / STEP).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < W) & (j < H) & (n[:, 2] > 0)
    n, z, cell = n[ok], m[ok, 2], (j * W + i)[ok]
    top = np.full(W * H, -np.inf)
    np.maximum.at(top, cell, z)
    keep = z >= top[cell] - 6
    n, z, cell = n[keep], z[keep], cell[keep]
    area = norm(n)
    s = np.zeros((W * H, 5))
    np.add.at(s, cell, np.c_[n, z * area, area])
    s = s.reshape(H, W, 5)
    r = int(np.ceil(3 * SIGMA / STEP))
    k = np.exp(-((np.arange(-r, r + 1) * STEP) ** 2) / (2 * SIGMA ** 2))
    for axis in (1, 0):
        s = np.apply_along_axis(lambda v: np.convolve(v, k)[r:-r], axis, s)
    s[..., 2] += 1e-6
    return np.concatenate([s[..., :3] / norm(s[..., :3])[..., None], s[..., 3:4] / (s[..., 4:5] + 1e-9)], -1)


def at(S, x, y):
    u, v = np.clip((np.asarray(x, float) - X0) / STEP - 0.5, 0, W - 1.001), np.clip((np.asarray(y, float) - Y0) / STEP - 0.5, 0, H - 1.001)
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    a, b = (u - i)[..., None], (v - j)[..., None]
    o = (1 - a) * (1 - b) * S[j, i] + a * (1 - b) * S[j, i + 1] + (1 - a) * b * S[j + 1, i] + a * b * S[j + 1, i + 1]
    return o[..., :3] / norm(o[..., :3])[..., None], o[..., 3]


def tangents(S, x, y, side):
    n, _ = at(S, x, y)
    up = np.array([0, n[2], -n[1]]) / np.hypot(n[2], n[1])
    return up, (-1 if side < 0 else 1) * np.cross(up, n)


def handle(key, p, d):
    side = 1 if key.endswith("Left") else -1 if key.endswith("Right") else 0
    m = norm(d)
    on = m > 1e-3
    q, w = p[on].copy(), m[on] ** 2
    if side == 0:
        q[:, 0] = np.abs(q[:, 0])
    c = (w[:, None] * q).sum(0) / w.sum()
    return dict(side=side, at=c, mm=m.max(), sigma=np.sqrt((w * ((q - c) ** 2).sum(1)).sum() / w.sum() / 2))


def warp(p, d, h, e, S):
    c, to = h["at"], h["at"]
    if e["up"] or e["out"]:
        up, out = tangents(S, c[0], c[1], h["side"])
        x, y = (c + e["out"] * out + e["up"] * up)[:2]
        to = np.array([x, y, c[2] + at(S, x, y)[1] - at(S, c[0], c[1])[1]])
    q = p.copy()
    if h["side"] == 0:
        q[:, 0] = np.abs(q[:, 0])
    w = (1 + ((q - c) ** 2).sum(1) / (2 * h["sigma"] ** 2)) / (1 + ((q - to) ** 2).sum(1) / (2 * (h["sigma"] * e["reach"]) ** 2))
    w = w[:, None]
    if e["turn"]:
        n, _ = at(S, p[:, 0], p[:, 1])
        t = np.radians(e["turn"]) * (h["side"] or np.sign(p[:, 0]) * smooth(0, 8, q[:, 0]))
        t = np.broadcast_to(t, len(p))[:, None]
        d = d * np.cos(t) + np.cross(n, d) * np.sin(t) + n * (n * d).sum(1, keepdims=True) * (1 - np.cos(t))
    return w * d


class Face:
    def __init__(self, p, tris, eyes, jaw):
        self.p, self.S, self.eyes = p, surface(p, tris), eyes
        self.lower = smooth(0.08, 0.45, -jaw[:, 1] / norm(jaw).max())
        near = (p[:, 1] < -45) & (np.abs(p[:, 0]) < 40)
        U, L = np.where((self.lower < 0.05) & near)[0], np.where((self.lower >= 0.95) & near)[0]
        r = norm(p[L][:, None] - p[U][None])
        ok = r.min(1) < 2.5
        self.pairs = np.c_[U[r.argmin(1)][ok], L[ok]]
        self.seam = norm(p[:, None] - p[self.pairs[:, 1]][None]).min(1)


def remap(key, F, d, h, e):
    """(changed deltas, the factor warp() of another mesh needs to match)"""
    p = F.p
    out = warp(p, d, h, e, F.S)
    gain = e["strength"] * h["mm"] / norm(out).max()
    out = out * gain
    if not key.startswith(PARTS_LIPS):
        u, l = F.pairs.T
        err = out[u] - out[l] - d[u] + d[l]
        near = np.exp(-((F.seam / 5) ** 2))
        i = np.where(near >= 0.01)[0]
        g = np.exp(-(((p[l, 0][None] - p[i, 0][:, None]) / 2) ** 2))
        out[i] += ((F.lower[i] - 0.5) * near[i])[:, None] * (g @ err) / (g.sum(1, keepdims=True) + 1e-9)
    for c, r in F.eyes:
        v = p + out - c
        dist = norm(v)
        least = np.minimum(np.minimum(r + EYE_GAP, norm(p - c)), norm(p + d - c))
        bad = (dist < least) & (dist > 1e-6)
        out[bad] += v[bad] * (least / np.maximum(dist, 1e-9) - 1)[bad, None]
    return out, gain


def _run(SHARE, SRC, ASSET, PULLS, SKIN=None):
    import bpy
    text = PULLS if PULLS.lstrip().startswith("{") else open(PULLS).read()
    file = json.loads(text)
    assert file["v"] == 1, "not a face pulls file"
    assert not bpy.data.objects, "run in an empty Blender file"
    with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
        dst.collections = [SRC]
    bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
    for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
        for d in getattr(bpy.data, kind):
            if d.name.startswith(SRC):
                d.name = ASSET + d.name[len(SRC):]
    bpy.context.view_layer.update()
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head = obj["head"]
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    c3 = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), c3)

    def co(data, n):
        a = np.zeros(n * 3)
        data.foreach_get("co", a)
        return a.reshape(-1, 3)

    kb = head.data.shape_keys.key_blocks
    n = len(head.data.vertices)
    base = co(kb[0].data, n)
    _, tris = c3["tri_data"](head.data, base)
    # as the client: the eyes' own origins, and their mean radius
    origin = [np.array(obj[k].matrix_world.translation) for k in ("eye-L", "eye-R")]
    mid, mm = (origin[0] + origin[1]) / 2, np.linalg.norm(origin[0] - origin[1]) / 60
    turn = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]])            # Blender's axes -> the face's
    face = lambda v: (v - mid) @ turn.T / mm
    vec = lambda v: v @ turn.T / mm
    back = lambda v: v @ turn * mm
    eyes = []
    for k, c in zip(("eye-L", "eye-R"), origin):
        o = obj[k]
        v = co(o.data.vertices, len(o.data.vertices)) @ np.array(o.matrix_world)[:3, :3].T + c
        eyes.append((face(c), float(norm(face(v) - face(c)).mean())))
    delta = lambda k: vec(co(kb[k].data, n) - base)
    F = Face(face(base), tris, eyes, delta("jawOpen"))
    new, how = {}, {}
    for key, pull in file["pulls"].items():
        assert key in kb and set(pull) <= set(NO_PULL), key
        e = {**NO_PULL, **pull}
        d = delta(key)
        h = handle(key, F.p, d)
        new[key], gain = remap(key, F, d, h, e)
        how[key] = h, e, gain
        if key == "jawOpen":
            take = (d - new[key]) * (1 - smooth(12, 24, F.seam))[:, None]
            for k, jaw in ON_JAW.items():
                if k in kb:
                    new[k] = delta(k) + jaw * take
            for part in ("teeth-lower", "tongue"):                 # these ride on the jaw whole
                k2 = obj[part].data.shape_keys.key_blocks
                q = co(k2[0].data, len(obj[part].data.vertices))
                k2[key].data.foreach_set("co", (q + e["strength"] * (co(k2[key].data, len(q)) - q)).ravel())
    info = {"mm": {k: round(float(norm(d - delta(k)).max()), 2) for k, d in new.items()}, "hair": []}
    for part in ("facial-hair", "hair"):                           # the cards' own keys change as the skin's do
        o = obj.get(part)
        if not o or not o.data.shape_keys:
            continue
        kh = o.data.shape_keys.key_blocks
        P = co(kh[0].data, len(o.data.vertices))
        for k, (h, e, gain) in how.items():
            if k in kh:
                kh[k].data.foreach_set("co", (P + back(gain * warp(face(P), vec(co(kh[k].data, len(P)) - P), h, e, F.S))).ravel())
                info["hair"].append(f"{part}/{k}")
        o.data.update()
    for k, d in new.items():
        kb[k].data.foreach_set("co", (base + back(d)).ravel())
        kb[k].value = 0.0
    head.data["face_pulls"] = text
    if SKIN:
        with bpy.data.libraries.load(f"{SHARE}/source/{SKIN}.blend", link=False) as (src, dst):
            dst.images = [i for i in src.images if i == f"{SKIN}-skin"]
        img, = dst.images
        node = [n for n in head.active_material.node_tree.nodes if n.type == "TEX_IMAGE" and n.image][0]
        old = node.image
        assert img.packed_file and tuple(img.size) == tuple(old.size)
        node.image = img
        bpy.data.images.remove(old)
        img.name = f"{ASSET}-skin"
        info["skin"] = SKIN
    head.data.update()
    x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
    exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
    return {**info, "export": x["result"]}


if "ASSET" in globals():
    result = _run(globals().get("SHARE", "Y:/owyn.ai-assets"), globals()["SRC"], globals()["ASSET"], globals()["PULLS"], globals().get("SKIN"))
