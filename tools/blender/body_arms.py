"""The arms and hands of body_build.py (docs/art/body-spec.md, section 16): their bones, the hands as meshes of their own with one
level of detail per quality tier, and what makes a hand read as a hand: nails and knuckle creases, as small shifts of the surface and
a `_TINT` multiplier on his skin colour. All from the generic body's shape and joints; nothing of Owyn is read.
"""
import numpy as np

FINGERS = ("thumb", "index", "middle", "ring", "pinky")     # MPFB finger1..finger5


def bones():
    """(name, parent, MPFB bone whose head is the joint), appended to body_build.BONES"""
    out = []
    for s in "LR":
        out += [(f"forearm.{s}", f"upperarm.{s}", f"lowerarm01.{s}"), (f"twist.{s}", f"forearm.{s}", f"lowerarm02.{s}"),
                (f"hand.{s}", f"forearm.{s}", f"wrist.{s}")]
        for k, f in enumerate(FINGERS):
            out += [(f"{f}{i}.{s}", f"{f}{i - 1}.{s}" if i > 1 else f"hand.{s}", f"finger{k + 1}-{i}.{s}") for i in (1, 2, 3)]
    return out


def of():
    """MPFB bone -> ours"""
    out = {}
    for s in "LR":
        out.update({f"lowerarm01.{s}": f"forearm.{s}", f"lowerarm02.{s}": f"twist.{s}", f"wrist.{s}": f"hand.{s}"})
        out.update({f"metacarpal{k}.{s}": f"hand.{s}" for k in (1, 2, 3, 4)})
        out.update({f"finger{k + 1}-{i}.{s}": f"{f}{i}.{s}" for k, f in enumerate(FINGERS) for i in (1, 2, 3)})
    return out


def weight(W, names, parts, side="LR"):
    """each point's weight on the bones starting with `parts`"""
    return W[:, [i for i, n in enumerate(names) if n.startswith(tuple(parts)) and n[-1] in side]].sum(1)


LIMB = ("upperarm", "forearm", "twist", "hand") + FINGERS
BARE = ("forearm", "twist", "hand") + FINGERS


def hand_region(P, F, W, names, J):
    """the triangles of each arm from half way down the forearm: the hands' meshes"""
    pick = np.zeros(len(F), bool)
    for s in "LR":
        a, b = J[f"forearm.{s}"], J[f"hand.{s}"]
        t = ((P - a) @ (b - a)) / ((b - a) @ (b - a))
        mine = weight(W, names, ("twist", "hand") + FINGERS, s) + weight(W, names, ("forearm",), s) > .5
        pick |= (mine & (t > .62))[F].all(1)
    return pick


def dorsal(J, tails, s):
    """the back of the hand's direction, and the hand's axis: from the knuckles, signed by the way the fingers curl"""
    wrist = J[f"hand.{s}"]
    n = np.cross(J[f"index1.{s}"] - wrist, J[f"pinky1.{s}"] - wrist)
    n /= np.linalg.norm(n)
    bend = sum((tails[f"{f}3.{s}"] - J[f"{f}3.{s}"]) / np.linalg.norm(tails[f"{f}3.{s}"] - J[f"{f}3.{s}"])
               - (J[f"{f}2.{s}"] - J[f"{f}1.{s}"]) / np.linalg.norm(J[f"{f}2.{s}"] - J[f"{f}1.{s}"]) for f in FINGERS[1:])
    return -n if bend @ n > 0 else n


def marks(P, N, W, names, J, tails):
    """per point of a hand mesh: a shift along the normal (face mm) and an RGB multiplier on the skin colour"""
    shift, tint = np.zeros(len(P)), np.ones((len(P), 3))
    paint = lambda k, c: tint.__imul__(1 + k[:, None] * (np.array(c) - 1))
    bump = lambda x, at, wide: np.exp(-((x - at) / wide) ** 2)
    for s in "LR":
        side = weight(W, names, ("hand",) + FINGERS, s)
        back = dorsal(J, tails, s)
        # the palm a little pinker and paler than the back
        paint(np.clip(-(N @ back) * 1.4, 0, 1) * np.clip(side * 2, 0, 1), (1.06, 1.0, .98))
        for f in FINGERS:
            chain = [J[f"{f}1.{s}"], J[f"{f}2.{s}"], J[f"{f}3.{s}"], tails[f"{f}3.{s}"]]
            own = weight(W, names, (f"{f}1", f"{f}2", f"{f}3"), s)
            # the thumb's back faces outward rather than with the hand's
            up = back if f != "thumb" else back * .4 + (chain[2] - J[f"index2.{s}"]) / np.linalg.norm(chain[2] - J[f"index2.{s}"]) * .9
            for k in range(3):
                a, b = chain[k], chain[k + 1]
                axis = (b - a) / np.linalg.norm(b - a)
                long = np.linalg.norm(b - a)
                u = up - axis * (up @ axis)
                u /= np.linalg.norm(u)
                along = (P - a) @ axis
                face = N @ u
                mine = np.clip(own * 1.5, 0, 1) * (along > -.4 * long) * (along < 1.4 * long)
                # creases across the joint: two folds behind, one line on the palm's side
                if k:
                    fold = (bump(along, -1.3, .9) + bump(along, 1.5, .9)) * mine * np.clip(face * 2 - .6, 0, 1)
                    shift -= .45 * fold
                    paint(np.clip(fold, 0, 1), (.86, .74, .72))
                    paint(bump(along, 0, 5) * mine * np.clip(face * 2 - .4, 0, 1), (1.0, .9, .88))
                line = bump(along, 0 if k else 3, .9) * mine * np.clip(-face * 2 - .5, 0, 1)
                shift -= .35 * line
                paint(line, (.88, .78, .76))
            # the nail on the last bone's back: a plate a little raised, in a groove, pale at the root and at the free edge
            a, b = chain[2], chain[3]
            axis = (b - a) / np.linalg.norm(b - a)
            long = np.linalg.norm(b - a)
            u = up - axis * (up @ axis)
            u /= np.linalg.norm(u)
            along = (P - a) @ axis / long
            off = (P - a) - np.outer((P - a) @ axis, axis)
            round_ = (off @ u) / np.maximum(np.linalg.norm(off, axis=1), 1e-6)
            inside = np.clip((own - .3) * 4, 0, 1) * np.clip((round_ - .55) * 6, 0, 1) * np.clip((along - .38) * 8, 0, 1)
            shift += .55 * inside
            paint(inside, (1.08, .88, .9))
            paint(inside * bump(along, .46, .1), (1.1, 1.14, 1.12))
            paint(inside * np.clip((along - .9) * 8, 0, 1), (1.12, 1.16, 1.14))
            rim = np.clip((own - .3) * 4, 0, 1) * bump(round_, .55, .12) * (along > .38)
            shift -= .3 * rim
            paint(rim, (.9, .82, .8))
            # warmer tips
            paint(np.clip(own, 0, 1) * np.clip(along, 0, 1) * (1 - inside), (1.04, .94, .93))
        # the knuckles where the fingers leave the hand
        for f in FINGERS[1:]:
            d = np.linalg.norm(P - J[f"{f}1.{s}"], axis=1)
            paint(bump(d, 0, 9) * np.clip((N @ back) * 2 - .5, 0, 1) * np.clip(side * 2, 0, 1), (1.02, .89, .87))
    return shift, tint


def decimate(P, F, hold, want):
    """half-edge collapses, shortest and flattest first, until `want` triangles; points in `hold` stay. Returns F over the same points."""
    F = [list(t) for t in F]
    faces = [set() for _ in P]
    for i, t in enumerate(F):
        for v in t:
            faces[v].add(i)
    normal = lambda t: np.cross(P[t[1]] - P[t[0]], P[t[2]] - P[t[0]])
    count = len(F)

    def cost(a, b):
        ns = [normal(F[i]) for i in faces[a]]
        n = sum(ns)
        n = n / (np.linalg.norm(n) + 1e-12)
        d = P[b] - P[a]
        return (d @ d) * (.05 + max(1 - (m @ n) / (np.linalg.norm(m) + 1e-12) for m in ns)) + abs(d @ n) ** 2

    import heapq
    near = lambda a: {v for i in faces[a] for v in F[i]} - {a}
    heap = [(cost(a, b), a, b) for a in range(len(P)) if not hold[a] for b in near(a)]
    heapq.heapify(heap)
    while count > want and heap:
        c, a, b = heapq.heappop(heap)
        both = faces[a] & faces[b]
        if not faces[a] or not faces[b] or len(both) != 2 or len(near(a) & near(b)) != 2:
            continue
        now = cost(a, b)
        if now > c * 1.5 + 1e-9:
            heapq.heappush(heap, (now, a, b))
            continue
        moved = faces[a] - both
        flip = False
        for i in moved:
            t = [b if v == a else v for v in F[i]]
            if normal(t) @ normal(F[i]) <= .2 * np.linalg.norm(normal(t)) * np.linalg.norm(normal(F[i])):
                flip = True
        if flip:
            continue
        for i in both:
            for v in F[i]:
                if v != a:
                    faces[v].discard(i)
            F[i] = None
        for i in moved:
            F[i] = [b if v == a else v for v in F[i]]
            faces[b].add(i)
        faces[a] = set()
        count -= 2
        for x in near(b):
            for p, q in ((x, b), (b, x)):
                if not hold[p] and faces[p]:
                    heapq.heappush(heap, (cost(p, q), p, q))
    return np.array([t for t in F if t is not None])


def meshes(P, F, W, names, J, tails, normals, split, loops, colour):
    """hands (high), hands-mid, hands-low as entries for body_build.write; F: the hands' triangles over the body's points"""
    used = np.unique(F)
    m = np.full(len(P), -1)
    m[used] = np.arange(len(used))
    P, F, W = P[used], m[F], W[used]
    out = {}
    for name, want in (("hands", None), ("hands-mid", .52), ("hands-low", .24)):
        Q, G, V = P, F, W
        hold = np.zeros(len(P), bool)
        for l in loops(F):
            hold[l] = True
        if want is None:
            # finer only where nails and creases are: round each finger joint and the last bone
            at = [J[f"{f}{i}.{s}"] for s in "LR" for f in FINGERS for i in (2, 3)] + [(J[f"{f}3.{s}"] + tails[f"{f}3.{s}"]) / 2 for s in "LR" for f in FINGERS]
            middle = P[F].mean(1)
            near = (np.min([np.linalg.norm(middle - p, axis=1) for p in at], axis=0) < 7) & (normals(P, F)[F].mean(1) @ dorsal(J, tails, "L") > -.2)
            near &= ~hold[F].any(1)
            Q, G, V = split(P, F, W, near)
        else:
            G = decimate(P, F, hold, int(len(F) * want))
            keep = np.unique(G)
            k = np.full(len(P), -1)
            k[keep] = np.arange(len(keep))
            Q, G, V = P[keep], k[G], W[keep]
        N = normals(Q, G)
        shift, tint = marks(Q, N, V, names, J, tails)
        edge = np.zeros(len(Q), bool)
        for l in loops(G):
            edge[l] = True
        Q = Q + N * np.where(edge, 0, shift)[:, None]
        out[name] = (Q, normals(Q, G), G, V, {"_TINT": tint}, colour)
    return out
