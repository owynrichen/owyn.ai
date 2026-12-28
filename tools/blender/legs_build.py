"""The hips, legs and feet under the body (docs/art/body-spec.md, section 17): the generic body below the chest (body_base.py with
PART="legs"), placed on the head exactly as body_build.py places the trunk, as the form the wardrobe's trousers and shoes are drafted
on (tools/wardrobe/legs.ts). It is never shown: every outfit has trousers and shoes. Runs on the Mac, no Blender.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/legs_build.py <share root> [--head head-owyn-b14] [--out tools/wardrobe/legs-form.glb]
"""
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).parent))
import body_build as body

BONES = [("hips", None), ("thigh.L", "hips"), ("shin.L", "thigh.L"), ("foot.L", "shin.L"), ("toe.L", "foot.L"),
         ("thigh.R", "hips"), ("shin.R", "thigh.R"), ("foot.R", "shin.R"), ("toe.R", "foot.R")]
OF = {"upperleg01": "thigh", "upperleg02": "thigh", "lowerleg01": "shin", "lowerleg02": "shin", "foot": "foot"}
TOES = [f"toe{i}-1" for i in range(1, 6)]     # the ball of the foot is where these start
JOINT = {"thigh": "upperleg01", "shin": "lowerleg01", "foot": "foot"}
APART = 128.                  # face mm from the middle to each ankle, standing at ease
TOE_OUT = np.radians(6)
FADE = (-700., -950.)          # the trunk's widening (body_build.WIDTHS) is whole above the first height and gone below the second


def turned(p, about, angle, a, b):
    """points turned by `angle` (a number or one each) about `about`, in the plane of axes a and b"""
    q = p - about
    c, s = np.cos(angle), np.sin(angle)
    out = p.copy()
    out[..., a] = about[a] + c * q[..., a] - s * q[..., b]
    out[..., b] = about[b] + s * q[..., a] + c * q[..., b]
    return out


def stand(P, W, names, joints):
    """the generic body's legs are apart: each is swung in at the hip so the ankles are APART from the middle, the feet kept flat and
    turned out a little"""
    cx = joints["hips"][0]
    P, J = P.copy(), dict(joints)
    for s, side in (("L", 1), ("R", -1)):
        hip, ankle = joints[f"thigh.{s}"], joints[f"foot.{s}"]
        angle = -side * np.arctan2(abs(ankle[0] - cx) - APART, hip[1] - ankle[1])
        w = sum(W[:, names.index(f"{n}.{s}")] for n in ("thigh", "shin", "foot", "toe"))
        foot = W[:, names.index(f"foot.{s}")] + W[:, names.index(f"toe.{s}")]
        P = P + w[:, None] * (turned(P, hip, angle, 0, 1) - P)
        for n in ("shin", "foot", "toe"):
            J[f"{n}.{s}"] = turned(joints[f"{n}.{s}"][None], hip, angle, 0, 1)[0]
        P = P + foot[:, None] * (turned(P, J[f"foot.{s}"], -angle, 0, 1) - P)
        P = P + foot[:, None] * (turned(P, J[f"foot.{s}"], -side * TOE_OUT, 0, 2) - P)
        J[f"toe.{s}"] = turned(J[f"toe.{s}"][None], J[f"foot.{s}"], -side * TOE_OUT, 0, 2)[0]
    return P, J


def stood(share, place, grow, axes):
    """the legs placed on the head and stood: points, triangles, weights per bone of BONES, joints"""
    b = np.load(f"{share}/source/body-owyn-legs.npz")
    q, tri = b["quads"], b["tris"].reshape(-1, 3)
    F = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]], tri]).astype(int)
    P = place(axes(b["P"]))
    wide = lambda p: p + (grow(p) - p[:, 0])[:, None] * np.array([1., 0, 0]) * body.smooth(FADE[1], FADE[0], p[:, 1])[:, None]
    P = wide(P)
    bones = b["bones"].tolist()
    names = [n for n, _ in BONES]
    weights = np.zeros((len(P), len(BONES)))
    for i, n in enumerate(bones):
        stem, _, side = n.partition(".")
        ours = OF.get(stem) or ("toe" if stem.startswith("toe") else None)
        weights[:, names.index(f"{ours}.{side}" if ours else "hips")] += b["W"][:, i]
    weights /= np.maximum(weights.sum(1, keepdims=True), 1e-9)
    at = lambda n: wide(place(axes(b["joints"][bones.index(n)][None, :3])))[0]
    joints = {f"{n}.{s}": at(f"{src}.{s}") for s in "LR" for n, src in JOINT.items()}
    joints.update({f"toe.{s}": np.mean([at(f"{t}.{s}") for t in TOES], axis=0) for s in "LR"})
    joints["hips"] = (joints["thigh.L"] + joints["thigh.R"]) / 2
    P, joints = stand(P, weights, names, joints)
    return P, F, weights, joints


def build(share, head_id, out):
    h, mid, unit, H, HF, ring, b, P, F, W, J, mine, to, gap, k, place, grow, cx, ys, axes = body.fitted(share, head_id)
    P, F, weights, joints = stood(share, place, grow, axes)
    floor = float(P[:, 1].min())
    # body_build's writer, with these bones
    body.BONES = [(n, p, None) for n, p in BONES]
    body.write(out, {"legs": (P, body.normals(P, F), F, weights, {}, (.62, .47, .4))}, joints, unit, mid)
    print({"scale": round(float(k), 1), "floor, face mm": round(floor), "top": round(float(P[:, 1].max())), "points": len(P),
           "joints": {n: [round(float(v)) for v in p] for n, p in joints.items()}})


if __name__ == "__main__":
    opt = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
    build(sys.argv[1], opt("--head", "head-owyn-b14"), opt("--out", "tools/wardrobe/legs-form.glb"))
