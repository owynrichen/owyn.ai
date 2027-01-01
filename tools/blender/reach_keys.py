"""Keys that reach as far as his again, after the lips got thinner in head-owyn-b19 (owyn-9ah.155). head_b20_build.py runs it, last, on a finished
head that has rest_face.py's changes. The face at rest, skin image and every key not named here stay as they are.

- mouthPucker           narrower, and it lifts the mouth less: his goes down
- lipCurlUpper          the upper lip rises off the lower one: it hardly parted them
- eyeWide*              the upper lid further up
- lipFlare, viseme_CH   the upper lip a little higher, so that ch/sh shows the teeth
compute() is plain numpy in face mm (x to his left, y up, z forward, 60 mm between the eyes), like expr_keys.py. Sizes are P0.
"""
import os
import numpy as np

P0 = {"PUCKER_IN": 1.45, "PUCKER_RISE": .5, "CURL_LIFT": 3.6, "WIDE_UP": 1.3, "WIDE_LOW": 1.0, "FLARE_UP": .6}

k0 = {}
if "SHARE" in globals():
    k0["SHARE"] = globals()["SHARE"]
    exec(open(f"{k0['SHARE']}/scripts/eye_keys.py").read(), k0)
else:
    k0["__file__"] = os.path.join(os.path.dirname(os.path.abspath(__file__)), "eye_keys.py")
    exec(open(k0["__file__"]).read(), k0)
h, smooth = k0["h"], k0["smooth"]


def compute(M, eyes, params=None):
    """{key: delta}. M: {"B", "K", "tris"} as in expr_keys.py, eyes as in eye_keys.lids()"""
    p = {**P0, **(params or {})}
    B, K, t, inv = k0["_weld"](M)
    n, e = len(B), h["_edges"](t)
    low, _, _, dist, xc, _ = k0["_lips"](B, K, e)
    bow = np.clip(1 - (np.abs(B[:, 0]) / xc) ** 2.6, 0, 1)
    y = lambda f: np.asarray(f)[:, None] * np.array([0., 1, 0])
    out = {}
    q = K["mouthPucker"].copy()
    q[:, 0] *= p["PUCKER_IN"]
    q[:, 1] = np.where(q[:, 1] > 0, q[:, 1] * p["PUCKER_RISE"], q[:, 1])
    out["mouthPucker"] = q
    out["lipCurlUpper"] = K["lipCurlUpper"] + h["_relax"](y(p["CURL_LIFT"] * (1 - low) * bow * (1 - smooth(5, 20, dist))), e, n, 2)
    for k in ("lipFlare", "viseme_CH"):
        out[k] = K[k] + h["_relax"](y(p["FLARE_UP"] * (1 - low) * bow ** .5 * (1 - smooth(4, 14, dist))), e, n, 1)
    out = {k: v[inv] for k, v in out.items()}
    lids = k0["lids"](M, eyes, {"SQUINT_UP": 1, "SQUINT_LOW": 1, "SMILE_LID": 1, "CHEEK_LID": 1, "WIDE_UP": p["WIDE_UP"], "WIDE_LOW": p["WIDE_LOW"]})
    out.update({k: v for k, v in lids.items() if k.startswith("eyeWide")})
    for v in out.values():
        v[np.linalg.norm(v, axis=1) < .02] = 0
    return out


def _run(SHARE, ASSET, params):
    import bpy
    bpy.context.view_layer.update()
    obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
    head, me = obj["head"], obj["head"].data
    assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
    assert me.get("rest_face") and not me.get("reach_keys"), "needs rest_face.py's changes, and runs once"
    a3 = {}
    exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), a3)
    co, put, kb, n = h["_co"], h["_set"], me.shape_keys.key_blocks, len(me.vertices)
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
    M = {"B": face(base - mid), "K": {k.name: face(co(k.data, n) - base) for k in kb[1:]}, "tris": tris}
    new = compute(M, [(face((c - mid)[None])[0], r / mm) for c, r in eyes], params)
    info = {"max_mm": {k: round(float(np.linalg.norm(v, axis=1).max()), 1) for k, v in new.items()}, "hair_mm": {}}
    for part in ("facial-hair", "hair"):
        o = obj.get(part)
        if not o or not o.data.shape_keys:
            continue
        kh = o.data.shape_keys.key_blocks
        P = co(kh[0].data, len(o.data.vertices))
        bound = a3["bind"](P, base, tris)
        for k, d in new.items():
            # only what the key gained: bound afresh, a lash can land on the other lid
            q = a3["pose"](bound, base + back(d), tris) - a3["pose"](bound, base + back(M["K"][k]), tris)
            q[np.linalg.norm(q, axis=1) < 2e-5] = 0
            if k in kh:
                q += co(kh[k].data, len(P)) - P
            if q.any():
                put(o, k, P + q)
                info["hair_mm"][f"{part} {k}"] = round(float(np.linalg.norm(q, axis=1).max() * 1000), 1)
        o.data.update()
    for k, d in new.items():
        put(head, k, base + back(d))
    me["reach_keys"] = 1
    me.update()
    info["keys"] = len(kb) - 1
    return info


if "ASSET" in globals():
    result = _run(globals()["SHARE"], globals()["ASSET"], globals().get("REACH_KEYS", {}))
