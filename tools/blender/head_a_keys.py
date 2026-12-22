"""Shape keys for head-owyn-a: ARKit 52 + Oculus 15 visemes on head, teeth-lower and tongue.

g = {"SHARE": ..., "ASSET": "head-owyn-a"}; exec(open(f"{SHARE}/scripts/head_a_keys.py").read(), g)
Run after head_a_parts.py (origin already at the neck base). Head keys are built from the MPFB
expression units (u_* keys from build_head_a.py; MakeHuman "left" = +X = the character's left), split
left/right with a soft midline mask where ARKit wants sides, plus procedural moves (jaw sideways/forward,
mouth sideways, cheek puff). teeth-lower and tongue follow a rigid jaw transform per key. Every deforming
mesh gets the same 67 names; u_* keys are removed at the end. Stand-in quality: tune by eye later.
"""
import math
import bpy
import numpy as np
from mathutils import Matrix, Vector

ASSET = globals().get("ASSET", "head-owyn-a")
col = bpy.data.collections[ASSET]
objs = {o.name.split(".")[0]: o for o in col.objects if o.type == "MESH"}
head = objs["head"]

ARKIT = """browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft
cheekSquintRight eyeBlinkLeft eyeBlinkRight eyeLookDownLeft eyeLookDownRight eyeLookInLeft eyeLookInRight
eyeLookOutLeft eyeLookOutRight eyeLookUpLeft eyeLookUpRight eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight
jawForward jawLeft jawOpen jawRight mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight
mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight mouthPressLeft mouthPressRight mouthPucker mouthRight
mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper mouthSmileLeft mouthSmileRight mouthStretchLeft
mouthStretchRight mouthUpperUpLeft mouthUpperUpRight noseSneerLeft noseSneerRight tongueOut""".split()
VIS = {
    "viseme_sil": {},
    "viseme_PP": {"mouthClose": .6, "mouthPressLeft": .4, "mouthPressRight": .4, "mouthRollLower": .2},
    "viseme_FF": {"mouthRollLower": .6, "mouthUpperUpLeft": .2, "mouthUpperUpRight": .2, "jawOpen": .1},
    "viseme_TH": {"jawOpen": .2, "tongueOut": .4, "mouthStretchLeft": .1, "mouthStretchRight": .1},
    "viseme_DD": {"jawOpen": .25, "mouthStretchLeft": .2, "mouthStretchRight": .2},
    "viseme_kk": {"jawOpen": .3, "mouthStretchLeft": .25, "mouthStretchRight": .25},
    "viseme_CH": {"mouthFunnel": .5, "mouthPucker": .2, "jawOpen": .2},
    "viseme_SS": {"mouthStretchLeft": .4, "mouthStretchRight": .4, "jawOpen": .1, "mouthSmileLeft": .1, "mouthSmileRight": .1},
    "viseme_nn": {"jawOpen": .2, "mouthStretchLeft": .15, "mouthStretchRight": .15},
    "viseme_RR": {"mouthFunnel": .3, "mouthPucker": .3, "jawOpen": .15},
    "viseme_aa": {"jawOpen": .7, "mouthLowerDownLeft": .2, "mouthLowerDownRight": .2},
    "viseme_E": {"jawOpen": .35, "mouthStretchLeft": .4, "mouthStretchRight": .4, "mouthSmileLeft": .15, "mouthSmileRight": .15},
    "viseme_I": {"jawOpen": .2, "mouthSmileLeft": .4, "mouthSmileRight": .4, "mouthStretchLeft": .2, "mouthStretchRight": .2},
    "viseme_O": {"jawOpen": .45, "mouthFunnel": .5, "mouthPucker": .2},
    "viseme_U": {"jawOpen": .15, "mouthPucker": .7, "mouthFunnel": .3},
}

kb = head.data.shape_keys.key_blocks
B = np.array([d.co[:] for d in kb["Basis"].data])
N = np.array([v.normal[:] for v in head.data.vertices])
X, Y, Z = B[:, 0], B[:, 1], B[:, 2]
U = {k.name[2:]: np.array([d.co[:] for d in k.data]) - B for k in kb if k.name.startswith("u_")}

def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)

gi = head.vertex_groups["lips"].index
lips = np.array([v.co[:] for v in head.data.vertices if any(g.group == gi and g.weight > .5 for g in v.groups)])
MZ, MY = float(lips[:, 2].mean()), float(lips[:, 1].min())
L = smooth((X + .004) / .008)[:, None]          # character's left (+X)
R = 1 - L
UP = smooth((Z - MZ + .002) / .004)[:, None]    # above the lip line
LO = 1 - UP
front = smooth((-(Y) - (-MY) + .06) / .03)       # front of the face (Y more negative = front)
mouth_reg = (smooth(1 - np.sqrt((X / .045) ** 2 + ((Z - MZ) / .035) ** 2)) * front)[:, None]
lowerface = (smooth((MZ + .005 - Z) / .03) * smooth((-Y + .01) / .03))[:, None]   # below lips, front half
cheek = lambda s: (smooth(1 - np.sqrt(((X - s * .045) / .025) ** 2 + ((Z - MZ - .02) / .025) ** 2)) * front)[:, None]
u = lambda n: U[n]
zero = np.zeros_like(B)

# jaw pivot (approx. TMJ, in front of the ear canal)
ge = head.vertex_groups["ears"].index
ears = np.array([v.co[:] for v in head.data.vertices if any(g.group == ge and g.weight > .5 for g in v.groups)])
PIV = np.array([0.0, float(ears[:, 1].mean()) - .01, float(ears[:, 2].mean()) - .012])
# jaw-open angle matching u_mouth-open at the chin
chin = (np.abs(X) < .01) & (Z < MZ - .02) & (Y < MY + .02)
d = U["mouth-open"][chin].mean(0)
r = B[chin].mean(0) - PIV
JAW_OPEN = math.atan2(d[2] * r[1] - d[1] * r[2], r[1] ** 2 + r[2] ** 2) if chin.any() else math.radians(18)

H = {
    "eyeBlinkLeft": u("eye-left-closure"), "eyeBlinkRight": u("eye-right-closure"),
    "eyeWideLeft": u("eye-left-opened-up"), "eyeWideRight": u("eye-right-opened-up"),
    "eyeSquintLeft": .7 * u("eye-left-slit"), "eyeSquintRight": .7 * u("eye-right-slit"),
    "browDownLeft": u("eyebrows-left-down"), "browDownRight": u("eyebrows-right-down"),
    "browOuterUpLeft": u("eyebrows-left-extern-up"), "browOuterUpRight": u("eyebrows-right-extern-up"),
    "browInnerUp": u("eyebrows-left-inner-up") + u("eyebrows-right-inner-up"),
    "eyeLookUpLeft": .25 * u("eye-left-opened-up"), "eyeLookUpRight": .25 * u("eye-right-opened-up"),
    "eyeLookDownLeft": .3 * u("eye-left-closure"), "eyeLookDownRight": .3 * u("eye-right-closure"),
    "eyeLookInLeft": zero, "eyeLookInRight": zero, "eyeLookOutLeft": zero, "eyeLookOutRight": zero,
    "cheekSquintLeft": .4 * u("eye-left-slit") * LO + .3 * u("mouth-corner-puller") * L * cheek(1),
    "cheekSquintRight": .4 * u("eye-right-slit") * LO + .3 * u("mouth-corner-puller") * R * cheek(-1),
    "cheekPuff": .004 * N * (cheek(1) + cheek(-1)),
    "noseSneerLeft": u("nose-left-elevation"), "noseSneerRight": u("nose-right-elevation"),
    "jawOpen": u("mouth-open"),
    "mouthClose": .6 * u("mouth-compression") * mouth_reg,
    "mouthSmileLeft": u("mouth-corner-puller") * L, "mouthSmileRight": u("mouth-corner-puller") * R,
    "mouthFrownLeft": u("mouth-depression") * L, "mouthFrownRight": u("mouth-depression") * R,
    "mouthStretchLeft": u("mouth-retraction") * L, "mouthStretchRight": u("mouth-retraction") * R,
    "mouthDimpleLeft": .5 * u("mouth-retraction") * L, "mouthDimpleRight": .5 * u("mouth-retraction") * R,
    "mouthPressLeft": u("mouth-compression") * L, "mouthPressRight": u("mouth-compression") * R,
    "mouthPucker": u("mouth-pursing"),
    "mouthFunnel": u("mouth-protusion") + .3 * u("mouth-parling"),
    "mouthRollLower": .8 * u("mouth-compression") * LO, "mouthRollUpper": .8 * u("mouth-compression") * UP,
    "mouthShrugLower": u("mouth-elevation") * LO, "mouthShrugUpper": .5 * u("mouth-elevation") * UP,
    "mouthUpperUpLeft": u("mouth-upward-retraction") * UP * L, "mouthUpperUpRight": u("mouth-upward-retraction") * UP * R,
    "mouthLowerDownLeft": u("mouth-depression-retraction") * LO * L,
    "mouthLowerDownRight": u("mouth-depression-retraction") * LO * R,
    "mouthLeft": np.array([.006, 0, 0]) * mouth_reg, "mouthRight": np.array([-.006, 0, 0]) * mouth_reg,
    "jawLeft": np.array([.007, 0, 0]) * lowerface, "jawRight": np.array([-.007, 0, 0]) * lowerface,
    "jawForward": np.array([0, -.006, 0]) * lowerface,
    "tongueOut": .25 * u("mouth-open"),
}

def jaw_mat(rot=0.0, tr=(0, 0, 0)):
    p = Vector(PIV.tolist())
    return Matrix.Translation(Vector(tr)) @ Matrix.Translation(p) @ Matrix.Rotation(rot, 4, "X") @ Matrix.Translation(-p)

JAW = {"jawOpen": jaw_mat(JAW_OPEN), "jawLeft": jaw_mat(0, (.007, 0, 0)), "jawRight": jaw_mat(0, (-.007, 0, 0)),
       "jawForward": jaw_mat(0, (0, -.006, 0)), "tongueOut": jaw_mat(.25 * JAW_OPEN)}
TONGUE_EXTRA = {"tongueOut": np.array([0, -.03, -.004])}

def part_delta(P, name):
    m = JAW.get(name)
    if m is None:
        return np.zeros_like(P)
    Q = np.array([(m @ Vector(p.tolist()))[:] for p in P])
    return Q - P

def set_keys(o, deltas):
    if o.data.shape_keys is None:
        o.shape_key_add(name="Basis", from_mix=False)
    keys = o.data.shape_keys.key_blocks
    base = np.array([d.co[:] for d in keys["Basis"].data])
    for name in ARKIT + list(VIS):
        k = keys.get(name) or o.shape_key_add(name=name, from_mix=False)
        k.data.foreach_set("co", (base + deltas[name]).ravel())
        k.value = 0.0

def with_visemes(D):
    for v, mix in VIS.items():
        D[v] = sum((w * D[n] for n, w in mix.items()), np.zeros_like(D["jawOpen"]))
    return D

set_keys(head, with_visemes(dict(H)))
for k in [k for k in head.data.shape_keys.key_blocks if k.name.startswith("u_")]:
    head.shape_key_remove(k)
for part in ("teeth-lower", "tongue"):
    o = objs[part]
    P = np.array([v.co[:] for v in o.data.vertices])
    D = {n: part_delta(P, n) for n in ARKIT}
    if part == "tongue":
        D["tongueOut"] = D["tongueOut"] + TONGUE_EXTRA["tongueOut"] * smooth((P[:, 1].max() - P[:, 1]) / .03)[:, None]
    set_keys(o, with_visemes(D))

result = {"jaw_open_deg": round(math.degrees(JAW_OPEN), 1), "pivot": PIV.round(3).tolist(),
          "keys": {o.name: len(o.data.shape_keys.key_blocks) - 1 for o in col.objects if o.type == "MESH" and o.data.shape_keys}}
