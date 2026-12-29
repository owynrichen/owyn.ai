"""body-owyn step 2: fits the generic body (body_base.py) to a head's lower edge, dresses it in a plain T-shirt and writes a GLB with
its bones (docs/art/body-spec.md, phase 1). Runs on the Mac, no Blender; numbers and shape only, no texture is read.

  ~/.cache/owyn-ai/realism-py/bin/python tools/blender/body_build.py <share root> [--head head-owyn-b14] [--asset body-owyn-a4]
  ... body_build.py --self-test

- Everything is worked out in face mm (origin between the eyes, eyes 60 mm apart) and written in the head's metres.
- The body is moved and scaled onto the head's 54-point ring but kept upright; what is left at the ring fades out over FADE mm.
- Shoulders: widened so that the shirt has the two scans' widths (WIDTHS). The scans show a hoodie, so this is an upper limit.
- `_band` is 1 on the shirt's neck band.
- `body` (neck, arms) has no skin under the shirt. `_ring` numbers the ring's points in order; `_still` is 1 where the skin stays with
  the chest when the head moves. The client works out the shares in between (src/body.ts).
"""
import json, struct, sys
from collections import defaultdict
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree
sys.path.insert(0, str(Path(__file__).parent))
from head_b11_relief import read_glb
import body_arms as arms

FADE = 70.
WIDTHS = {-270: 430, -320: 470}                # face mm across the shirt: the scans' hoodie less its bulk (body-spec.md, section 15)
# The generic body, fitted to the head by its neck edge alone, stands far too high at the shoulders (above the chin). So they are
# brought down to a man's: (mm beside the neck's middle, height of the shoulder's top there), and the upper back's hump with them.
SHOULDER = ((60, -112), (78, -163), (100, -183), (185, -216), (210, -232), (240, -270), (300, -360))
NAPE = (-168., -128., 1.25)                    # behind z, no higher than y, falling by this much per mm further back
NECK_HALF = (82., 76.)                         # the neck's half width, and its reach forward of its axis, below the ring
CLOTH = 7.                                     # mm between skin and shirt
STILL = (1.0, 1.25)                            # `collar` value where the skin starts and stops following the head
SINK = 6.                                      # mm
BAND = 112                                     # points round the neck band
HAND = .92                                     # the generic hand scaled about the wrist: length 0.106 of the height (section 18)
HEM, SLEEVE = -680., .62                       # lower edge; how far down the upper arm the sleeve goes
# (name, parent, MPFB bone at the joint). "hips" and the legs come from legs_build.py. NAMES: what the file calls them, as Mixamo does.
BONES = [("hips", None, None), ("root", "hips", "spine04"), ("spine", "root", "spine02"), ("chest", "spine", "spine01"), ("neck", "chest", "neck01"), ("head", "neck", "neck02"),
         ("clavicle.L", "chest", "clavicle.L"), ("upperarm.L", "clavicle.L", "upperarm01.L"), ("upperarmhelp.L", "clavicle.L", "upperarm01.L"),
         ("clavicle.R", "chest", "clavicle.R"), ("upperarm.R", "clavicle.R", "upperarm01.R"), ("upperarmhelp.R", "clavicle.R", "upperarm01.R")] + arms.bones()
LEGS = [(f"{n}.{s}", f"{p}.{s}" if p else "hips", None) for s in "LR" for n, p in (("thigh", None), ("shin", "thigh"), ("foot", "shin"), ("toe", "foot"))]
BONES = BONES + LEGS


def names_as_mixamo():
    out = {"hips": "Hips", "root": "Spine", "spine": "Spine1", "chest": "Spine2", "neck": "Neck", "head": "Head"}
    for s, side in (("L", "Left"), ("R", "Right")):
        for ours, theirs in (("clavicle", "Shoulder"), ("upperarm", "Arm"), ("upperarmhelp", "ArmHelper"), ("forearm", "ForeArm"), ("twist", "ForeArmTwist"), ("hand", "Hand"),
                             ("thigh", "UpLeg"), ("shin", "Leg"), ("foot", "Foot"), ("toe", "ToeBase")):
            out[f"{ours}.{s}"] = side + theirs
        for f in arms.FINGERS:
            out.update({f"{f}{i}.{s}": f"{side}Hand{f.title()}{i}" for i in (1, 2, 3)})
    return {k: f"mixamorig:{v}" for k, v in out.items()}


NAMES = names_as_mixamo()
OF = {"spine02": "spine", "spine03": "spine", "spine04": "root", "spine05": "root", "root": "root",
      # the hips' own flesh goes with the lowest bone here: left to the default it would swing with the chest
      **{f"{a}.{s}": "root" for s in "LR" for a in ("pelvis", "upperleg01", "upperleg02")},
      **{f"{a}.{s}": f"{b}.{s}" for s in "LR" for a, b in (
    ("clavicle", "clavicle"), ("shoulder01", "clavicle"), ("upperarm01", "upperarm"), ("upperarm02", "upperarm"))}, **arms.of()}

smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(x, float) - a) / (b - a), 0, 1))


def weld(P, F):
    _, first, inv = np.unique(np.round(P * 50).astype(int), axis=0, return_index=True, return_inverse=True)
    F = inv.ravel()[F]
    return P[first], F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 2] != F[:, 0])]


def loops(F):
    """open edges as ordered loops of points"""
    n = defaultdict(int)
    for f in F:
        for a, b in zip(f, np.roll(f, -1)):
            n[(min(a, b), max(a, b))] += 1
    adj = defaultdict(list)
    for (a, b), k in n.items():
        if k == 1:
            adj[a].append(b)
            adj[b].append(a)
    out, seen = [], set()
    for s in adj:
        if s in seen:
            continue
        l = [s]
        seen.add(s)
        while True:
            nx = [k for k in adj[l[-1]] if k not in seen]
            if not nx:
                break
            l.append(nx[0])
            seen.add(nx[0])
        out.append(l)
    return out


def match(a, b):
    """b's points reordered so that b[i] belongs to a[i] (two loops of the same mesh cut), without a turn"""
    best = (np.inf, None)
    for d in (1, -1):
        for s in range(len(b)):
            i = np.roll(np.arange(len(b))[::d], s)
            y = b[i]
            e = (((y - y.mean(0)) - (a - a.mean(0))) ** 2).sum()
            if e < best[0]:
                best = (e, i)
    return best[1]


def edges(F):
    e = np.unique(np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), axis=1), axis=0)
    return e


def relax(P, F, it, k=.5, hold=None):
    e, P = edges(F), P.copy()
    n = np.zeros(len(P))
    np.add.at(n, e.ravel(), 1)
    move = np.ones(len(P)) if hold is None else 1 - hold
    for _ in range(it):
        s = np.zeros_like(P)
        np.add.at(s, e[:, 0], P[e[:, 1]])
        np.add.at(s, e[:, 1], P[e[:, 0]])
        P += (k * move)[:, None] * (s / np.maximum(n, 1)[:, None] - P)
    return P


def normals(P, F):
    n = np.zeros_like(P)
    f = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
    for i in range(3):
        np.add.at(n, F[:, i], f)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def collar(p, c):
    """< 1 inside the neck hole of a crew-neck shirt, > 1 on the shirt: an ellipsoid, lower in front than at the back"""
    d = p - c
    low = 68 + 10 * smooth(-45, 45, d[:, 2])
    return np.sqrt((d[:, 0] / 98) ** 2 + (np.minimum(d[:, 1], 0) / low) ** 2 + (d[:, 2] / 122) ** 2)


def shoulders(p, cx):
    """the points brought under the shoulder line: untouched well below it, never above it"""
    p = p.copy()
    dx = p[:, 0] - cx
    # the neck: a column a little wider than the ring, not the generic body's cone
    lowish = smooth(-135, -165, p[:, 1]) * (1 - smooth(-200, -235, p[:, 1]))
    wide = np.clip(np.abs(dx) - NECK_HALF[0], 0, None) * (1 - smooth(95, 150, np.abs(dx)))
    p[:, 0] -= np.sign(dx) * wide * .8 * lowish
    fore = np.clip(p[:, 2] - (-105 + NECK_HALF[1]), 0, None) * (np.abs(dx) < 110)
    p[:, 2] -= fore * .8 * lowish
    top = np.interp(np.abs(dx), *zip(*SHOULDER))
    behind = NAPE[1] - np.clip(NAPE[0] - p[:, 2], 0, None) * NAPE[2]
    top = np.minimum(top, np.where(p[:, 2] < NAPE[0], behind, 1e3))
    top = np.minimum(top, 0.)
    half = 45.
    over = p[:, 1] - (top - 2 * half)
    p[:, 1] = np.where(over > half, top - 2 * half + half + half * np.tanh((over - half) / half), p[:, 1])
    return p


def clip(P, F, W, f, level):
    """the part of the mesh where f > level, cut along the level line; returns points, triangles, weights, and which points lie on the cut"""
    P, W, f, new, out, cut = list(P), list(W), list(f), {}, [], set()

    def at(a, b):
        k = (min(a, b), max(a, b))
        if k not in new:
            t = (level - f[a]) / (f[b] - f[a])
            new[k] = len(P)
            P.append(P[a] + t * (P[b] - P[a]))
            W.append(W[a] + t * (W[b] - W[a]))
            f.append(level)
            cut.add(new[k])
        return new[k]
    for t in F:
        up = [f[i] > level for i in t]
        poly = []
        for i in range(3):
            a, b = t[i], t[(i + 1) % 3]
            if up[i]:
                poly.append(a)
            if up[i] != up[(i + 1) % 3]:
                poly.append(at(a, b))
        out += [(poly[0], poly[i], poly[i + 1]) for i in range(1, len(poly) - 1)]
    P, W, F = np.array(P), np.array(W), np.array(out)
    used = np.unique(F)
    to = np.full(len(P), -1)
    to[used] = np.arange(len(used))
    on = np.zeros(len(P), bool)
    on[list(cut)] = True
    return P[used], to[F], W[used], on[used]


def split(P, F, W, where):
    """one midpoint subdivision of the triangles in `where`, their neighbours split to fit"""
    marked = np.unique(np.sort(np.concatenate([F[where][:, [0, 1]], F[where][:, [1, 2]], F[where][:, [2, 0]]]), axis=1), axis=0)
    mid = {tuple(e): len(P) + i for i, e in enumerate(marked)}
    P = np.r_[P, (P[marked[:, 0]] + P[marked[:, 1]]) / 2]
    W = np.r_[W, (W[marked[:, 0]] + W[marked[:, 1]]) / 2]
    out = []
    for a, b, c in F:
        m = [mid.get((min(i, j), max(i, j))) for i, j in ((a, b), (b, c), (c, a))]
        k = sum(x is not None for x in m)
        if k == 0:
            out.append((a, b, c))
            continue
        while (k == 1 and m[0] is None) or (k == 2 and m[2] is not None):
            a, b, c, m = b, c, a, m[1:] + m[:1]
        if k == 1:
            out += [(a, m[0], c), (m[0], b, c)]
        elif k == 2:
            out += [(m[0], b, m[1]), (a, m[0], m[1]), (a, m[1], c)]
        else:
            out += [(a, m[0], m[2]), (m[0], b, m[1]), (m[2], m[1], c), (m[0], m[1], m[2])]
    return P, np.array(out), W


def write(path, meshes, joints, unit, mid):
    """meshes: name -> (points mm, normals, triangles, weights per bone, extra attributes, colour)"""
    blob, views, acc = b"", [], []

    def put(a, kind, target=None, box=False):
        nonlocal blob
        a = np.ascontiguousarray(a)
        blob += b"\0" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, **({"target": target} if target else {})})
        blob += a.tobytes()
        t = {"f": 5126, "I": 5125, "B": 5121}[a.dtype.char]
        acc.append({"bufferView": len(views) - 1, "componentType": t, "count": len(a), "type": kind,
                    **({"min": a.min(0).tolist(), "max": a.max(0).tolist()} if box else {})})
        return len(acc) - 1
    names = [b[0] for b in BONES]
    world = np.array([joints[n] for n in names]) * unit + mid
    nodes = []
    for i, (n, parent, _) in enumerate(BONES):
        at = world[i] - (world[names.index(parent)] if parent else 0)
        kids = [k for k, b in enumerate(BONES) if b[1] == n]
        nodes.append({"name": NAMES[n], "translation": at.tolist(), **({"children": kids} if kids else {})})
    ibm = np.tile(np.eye(4, dtype=np.float32), (len(names), 1, 1))
    ibm[:, 3, :3] = -world
    skin = {"joints": list(range(len(names))), "skeleton": 0, "inverseBindMatrices": put(ibm.reshape(-1, 16), "MAT4")}
    out, mats = [], []
    for name, (P, N, F, W, extra, colour) in meshes.items():
        top = np.argsort(-W, axis=1)[:, :4]
        w = np.take_along_axis(W, top, 1)
        w = (w / w.sum(1, keepdims=True)).astype(np.float32)
        at = {"POSITION": put((P * unit + mid).astype(np.float32), "VEC3", 34962, True), "NORMAL": put(N.astype(np.float32), "VEC3", 34962),
              "JOINTS_0": put(np.where(w > 0, top, 0).astype(np.uint8), "VEC4", 34962), "WEIGHTS_0": put(w, "VEC4", 34962)}
        for k, v in extra.items():
            at[k] = put(v.astype(np.float32), "VEC3" if v.ndim > 1 else "SCALAR", 34962)
        mats.append({"name": name, "pbrMetallicRoughness": {"baseColorFactor": [*colour, 1], "metallicFactor": 0, "roughnessFactor": .9 if name == "shirt" else .55}})
        out.append({"name": name, "primitives": [{"attributes": at, "indices": put(F.astype(np.uint32).ravel(), "SCALAR", 34963), "material": len(mats) - 1}]})
        nodes.append({"name": name, "mesh": len(out) - 1, "skin": 0})
    j = {"asset": {"version": "2.0", "generator": "body_build.py"}, "scene": 0, "scenes": [{"nodes": [0, *range(len(names), len(nodes))]}], "nodes": nodes,
         "meshes": out, "materials": mats, "skins": [skin], "accessors": acc, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    t = json.dumps(j).encode()
    t += b" " * (-len(t) % 4)
    blob += b"\0" * (-len(blob) % 4)
    Path(path).write_bytes(struct.pack("<4sIIII", b"glTF", 2, 28 + len(t) + len(blob), len(t), 0x4E4F534A) + t + struct.pack("<II", len(blob), 0x4E4942) + blob)


def fitted(share, head_id):
    """the head, and how the generic body is placed on it: what legs_build.py shares with this build"""
    h = read_glb(f"{share}/export/models/{head_id}.raw.glb")
    eyes = [h[k][0].mean(0) for k in ("eye-L", "eye-R")]
    mid, unit = (eyes[0] + eyes[1]) / 2, np.linalg.norm(eyes[0] - eyes[1]) / 60
    H, HF = weld((h["head"][0] - mid) / unit, h["head"][1])
    ring = H[max((l for l in loops(HF) if H[l][:, 1].max() < -100), key=len)]
    b = np.load(f"{share}/source/body-owyn-base2.npz")
    axes = lambda p: np.c_[p[:, 0], p[:, 2], -p[:, 1]]
    P, q, tri = axes(b["P"]), b["quads"], b["tris"]
    F = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]], tri])
    on = set(b["ring"].tolist())
    mine = next(l for l in loops(F) if set(l) <= on)
    assert len(mine) == len(ring) == 54, (len(mine), len(ring))
    to = ring[match(P[mine] * 1000, ring)]
    x, y = P[mine] - P[mine].mean(0), to - to.mean(0)
    k = (x * y).sum() / (x * x).sum()
    from_, onto = P[mine].mean(0), to.mean(0)
    place = lambda p: (p - from_) * k + onto
    J = {n: place(axes(b["joints"][b["bones"].tolist().index(src)][None, :3]))[0] for n, _, src in BONES if src}
    W = np.zeros((len(P), len(BONES)))
    names = [n for n, *_ in BONES]
    for i, n in enumerate(b["bones"]):
        W[:, names.index(OF.get(n, "chest"))] += b["W"][:, i]
    W /= W.sum(1, keepdims=True)
    P = place(P)
    gap = to - P[mine]

    # ---- shoulder width, by height: none at the neck
    cx = J["chest"][0]
    ys = sorted(WIDTHS)
    now = [np.ptp(P[np.abs(P[:, 1] - y) < 8][:, 0]) + 2 * CLOTH for y in ys]
    wide = np.interp(np.arange(-500, 0), ys, [WIDTHS[y] / n for y, n in zip(ys, now)])
    grow = lambda p: cx + (p[:, 0] - cx) * (1 + (np.interp(p[:, 1], np.arange(-500, 0), wide) - 1) * smooth(80, 190, np.abs(p[:, 0] - cx)))
    # widths and shoulders shape the trunk and the upper arm; from below them the arms are only carried out, not reshaped
    names = [n for n, *_ in BONES]
    bare = P.copy()
    P[:, 0] = grow(P)
    for s, side in (("L", 1), ("R", -1)):
        at = np.array([[J[f"upperarm.{s}"][0] + side * 30, ys[0] - 50, 0.]])
        dx = grow(at)[0] - at[0, 0]
        low = arms.weight(W, names, arms.LIMB, s) * smooth(60, 160, ys[-1] + 40 - bare[:, 1])
        P[:, 0] += low * (bare[:, 0] + dx - P[:, 0])
        for n in J:
            if n.endswith(f".{s}") and n.startswith(arms.BARE):
                J[n] = J[n] + [dx, 0, 0]
    for n in J:
        if not n.startswith(arms.BARE):
            J[n][0] = grow(J[n][None])[0]
    return h, mid, unit, H, HF, ring, b, P, F, W, J, mine, to, gap, k, place, grow, cx, ys, axes


def build(share, head_id, asset):
    h, mid, unit, H, HF, ring, b, P, F, W, J, mine, to, gap, k, place, grow, cx, ys, axes = fitted(share, head_id)
    tails = {f"{f}3.{s}": place(axes(b["joints"][b["bones"].tolist().index(f"finger{k + 1}-3.{s}")][None, 3:]))[0] + (J[f"{f}3.{s}"] - place(axes(b["joints"][b["bones"].tolist().index(f"finger{k + 1}-3.{s}")][None, :3]))[0])
             for s in "LR" for k, f in enumerate(arms.FINGERS)}

    # ---- the hands, scaled about the wrist: all of the hand and fingers, the forearm's end going with them
    for s in "LR":
        wrist, elbow = J[f"hand.{s}"].copy(), J[f"forearm.{s}"]
        t = ((P - elbow) @ (wrist - elbow)) / ((wrist - elbow) @ (wrist - elbow))
        limb = arms.weight(W, [n for n, *_ in BONES], ("forearm", "twist", "hand") + arms.FINGERS, s)
        by = np.maximum(arms.weight(W, [n for n, *_ in BONES], ("hand",) + arms.FINGERS, s), smooth(.75, 1., t) * (limb > .5))
        P = P + (by * (HAND - 1))[:, None] * (P - wrist)
        for at in (J, tails):
            for n in at:
                if n.endswith(f".{s}") and n.startswith(arms.FINGERS):
                    at[n] = wrist + HAND * (at[n] - wrist)
    # the hips and legs, where legs_build.py stands them
    import legs_build
    lower = legs_build.stood(share, place, grow, axes)[3]
    J.update(lower)

    # ---- the shoulders down, the neck in (the ring is put back below)
    P = shoulders(P, cx)
    for n in J:
        if n.startswith(("clavicle", "upperarm")):
            J[n] = shoulders(J[n][None], cx)[0]

    # ---- onto the ring
    d, i = cKDTree(P[mine]).query(P, 6)
    w = 1 / np.maximum(d, 1e-6) ** 2
    P = P + (w[..., None] * (to - P[mine])[i]).sum(1) / w.sum(1, keepdims=True) * (1 - smooth(0, FADE, d[:, 0]))[:, None]
    P[mine] = to

    # ---- one surface of head and body round the neck, for the shirt
    low = HF[(H[HF][:, :, 1] < -88).all(1) & (H[HF][:, :, 2].mean(1) > -230)]
    used = np.unique(low)
    m = np.full(len(H), -1)
    dist, near = cKDTree(P[mine]).query(H[used])
    m[used] = np.where(dist < .05, np.array(mine)[near], len(P) + np.cumsum(dist >= .05) - 1)
    extra = used[dist >= .05]
    names = [n for n, *_ in BONES]
    chest = np.eye(len(BONES))[names.index("chest")]
    U, UW = np.r_[P, H[extra]], np.r_[W, np.tile(chest, (len(extra), 1))]
    UF = np.concatenate([F, m[low]])
    c = np.array([cx, -122., -106.])

    # how far along the upper arm: 0 at the shoulder, 1 at the elbow
    joints = dict(zip(b["bones"], place(axes(b["joints"][:, :3]))))
    along = np.full(len(U), -1.)
    for s in "LR":
        a, e = joints[f"upperarm01.{s}"], joints[f"lowerarm01.{s}"]   # (unshaped, as the sleeve was always cut)
        arm = arms.weight(UW, names, arms.LIMB, s) > .5
        along[arm] = ((U[arm] - a) @ (e - a)) / ((e - a) @ (e - a))
    lower = arms.weight(UW, names, arms.BARE) > .5
    along[lower] = np.maximum(along[lower], 1.)
    trunk = lambda lo, sl: np.minimum(np.minimum(U[:, 1] - lo, 1e3), (sl - along) * 200)

    # ---- shirt: the surface moved out, evened out, never closer to the skin than half the cloth's distance
    f = np.minimum(trunk(HEM, SLEEVE), (collar(U, c) - 1) * 60)
    S, SF, SW, edge = clip(U, UF, UW, f, 0.)
    near_neck = collar(S, c)[SF].mean(1) < 1.35
    S, SF, SW = split(S, SF, SW, near_neck)
    edge = np.zeros(len(S), bool)
    for l in loops(SF):
        edge[l] = True
    n = normals(relax(S, SF, 6), SF)
    S = relax(S, SF, 3, hold=edge.astype(float)) + n * CLOTH
    # (the hands hang by the hips: the trunk's cloth has nothing to do with them)
    body = np.flatnonzero(~lower)
    skin = cKDTree(U[body])
    un = normals(U, UF)
    for _ in range(12):
        S = relax(S, SF, 1, hold=edge.astype(float))
        dd, i = skin.query(S, 4)
        i = body[i]
        out = ((S[:, None] - U[i]) * un[i]).sum(-1).min(1)
        S += n * np.clip(CLOTH * .9 - out, 0, 4)[:, None]
    # the neck hole: an even loop, then a knitted band of its own: over the edge, down the outside, and in to the skin so nothing
    # shows between them
    neck = np.array(max((l for l in loops(SF) if S[l][:, 1].mean() > -230 and np.ptp(S[l][:, 0]) < 220), key=len))
    for _ in range(25):
        S[neck] += .5 * ((S[np.roll(neck, 1)] + S[np.roll(neck, -1)]) / 2 - S[neck])
    S = relax(S, SF, 2, hold=np.maximum(edge.astype(float), smooth(8, 16, cKDTree(S[neck]).query(S)[0])))
    step = np.r_[0, np.cumsum(np.linalg.norm(np.roll(S[neck], -1, 0) - S[neck], axis=1))]
    t = np.linspace(0, step[-1], BAND, endpoint=False)
    hole = np.stack([np.interp(t, step, np.r_[S[neck], S[neck[:1]]][:, i]) for i in range(3)], 1)
    N, tree = normals(S, SF), cKDTree(S)

    def surface(p):
        """p moved onto the shirt (planes of the nearest points), and the normal there"""
        d, i = tree.query(p, 5)
        w = 1 / np.maximum(d, .3) ** 2
        n = (w[..., None] * N[i]).sum(1)
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        off = (w * ((p[:, None] - S[i]) * N[i]).sum(-1)).sum(1) / w.sum(1)
        return p - n * off[:, None], n
    _, n0 = surface(hole)
    down = np.cross(np.roll(hole, -1, 0) - np.roll(hole, 1, 0), n0)
    down /= np.linalg.norm(down, axis=1, keepdims=True)
    down *= np.sign(((hole - hole.mean(0)) * down).sum(1).mean())
    rows = []
    for far, out in ((-2.5, -CLOTH - 3), (-3, -1.5), (-2.4, 1.2), (0, 2.2), (6, 2.4), (13, 2.2), (15.5, 1.3), (16.5, -1.)):
        p, n = (hole + down * far, n0) if far <= 0 else surface(hole + down * far)
        rows.append(p + n * out)
    ids = np.arange(BAND)
    nx = np.roll(ids, -1)
    strip = np.concatenate([np.concatenate([np.c_[a, b, b[nx]], np.c_[a, b[nx], a[nx]]]) for r in range(len(rows) - 1) for a, b in [(len(S) + r * BAND + ids, len(S) + (r + 1) * BAND + ids)]])
    R = np.concatenate(rows)
    SW = np.r_[SW, SW[tree.query(R)[1]]]
    band = np.r_[np.zeros(len(S)), np.ones(len(R))]
    L = len(S) + 3 * BAND + ids
    S = np.r_[S, R]
    mid_row = strip[4 * 2 * BAND]
    if np.cross(S[mid_row[1]] - S[mid_row[0]], S[mid_row[2]] - S[mid_row[0]]) @ n0[0] < 0:
        strip = strip[:, ::-1]
    SF = np.concatenate([SF, strip])

    # ---- skin: from the ring to a little under the collar, and the arms from a little inside the sleeve
    e = collar(P, c)
    along = along[:len(P)]
    keep = (e < 1.52) | (along > SLEEVE - .12)
    hands = arms.hand_region(P, F, W, names, J)
    K = F[keep[F].all(1) & ~hands]
    used = np.unique(K)
    m = np.full(len(P), -1)
    m[used] = np.arange(len(used))
    order = np.zeros(len(P))
    order[mine] = np.arange(1, 55)
    B, BF, BW = P[used], m[K], W[used]
    still = smooth(STILL[0], STILL[1], e[used])
    # under the shirt the skin sinks a little, so a turned neck has room before it touches the cloth
    B = B - normals(P, F)[used] * (SINK * smooth(1.04, 1.2, e[used]) * (order[used] == 0) * (1 - smooth(SLEEVE - .1, SLEEVE + .05, along[used])))[:, None]
    meshes = {"body": (B, normals(P, F)[used], BF, BW, {"_RING": order[used], "_STILL": still}, (.62, .47, .4)),
              "shirt": (S, normals(S, SF), SF, SW, {"_BAND": band}, (.012, .024, .075))}
    meshes.update(arms.meshes(P, F[hands], W, names, J, tails, normals, split, loops, (.62, .47, .4)))
    path = f"{share}/export/models/{asset}.raw.glb"
    write(path, meshes, J, unit, mid)
    wid = {y: round(float(np.ptp(S[np.abs(S[:, 1] - y) < 8][:, 0]))) for y in ys}
    print(json.dumps({"scale": round(float(k), 1), "ring gap before the fit, mm": round(float(np.linalg.norm(gap, axis=1).max()), 1), "shirt width": wid, "wanted": WIDTHS,
                      "triangles": {n: len(v[2]) for n, v in meshes.items()}, "points": {n: len(v[0]) for n, v in meshes.items()},
                      "collar": {"front": S[L][np.argmax(S[L][:, 2])].round(1).tolist(), "back": S[L][np.argmin(S[L][:, 2])].round(1).tolist(),
                                 "sides": [round(float(v)) for v in (S[L][:, 0].min(), S[L][:, 0].max())]}, "file": path}))


def self_test():
    g = np.arange(5.)
    P = np.array([[x, y, 0] for y in g for x in g])
    F = np.array([t for y in range(4) for x in range(4) for i in [5 * y + x] for t in ((i, i + 1, i + 6), (i, i + 6, i + 5))])
    area = lambda P, F: np.linalg.norm(np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]), axis=1).sum() / 2
    assert [len(l) for l in loops(F)] == [16]
    Q, G, _, on = clip(P, F, np.ones((25, 1)), P[:, 0], 1.5)
    assert abs(area(Q, G) - 10) < 1e-9 and np.allclose(Q[on][:, 0], 1.5)
    Q, G, _ = split(P, F, np.ones((25, 1)), np.arange(len(F)) < 6)
    assert abs(area(Q, G) - 16) < 1e-9 and [len(l) for l in loops(G)] and all((normals(Q, G)[:, 2] > .99))
    a = np.array([[np.cos(t), np.sin(t) * .5, 0] for t in np.linspace(0, 2 * np.pi, 54, endpoint=False)])
    i = match(a, np.roll(a[::-1], 7, 0) + 3)
    assert np.allclose((np.roll(a[::-1], 7, 0) + 3)[i], a + 3)
    print("ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        sys.exit(self_test())
    opt = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
    build(sys.argv[1], opt("--head", "head-owyn-b14"), opt("--asset", "body-owyn-a4"))
