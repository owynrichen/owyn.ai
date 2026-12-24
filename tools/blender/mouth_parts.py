"""Teeth, gums and tongue for any head built from the template (owyn-9ah.57): replaces the template's one-band teeth and
smooth tongue inside the existing `teeth-upper`, `teeth-lower` and `tongue` objects.

g = {"SHARE": ..., "ASSET": "head-owyn-a11"}; exec(open(f"{SHARE}/scripts/mouth_parts.py").read(), g)
Run after mouth_keys.py (it needs the fitted teeth and their keys): as a step of head_mouthkeys_build.py for a new head,
or on a finished one with head_mouthparts_build.py (a11, b4). All procedural, nothing comes from photos.

Everything is placed from the old parts, so it fits every wrap of the template:
- arch: smooth symmetric curves through the old teeth (facial radius and edge height over the angle round the arch).
  The upper edge stays where the F/V keys put the lip (UPPER_LIFT: a thin edge sinks deeper than the old thick one); the lower arch moves OVERJET back and OVERBITE up, so the lower
  incisors close behind the upper ones.
- teeth: 14 per jaw (2 incisors, canine, 2 premolars, 2 molars a side), each a closed crown lofted from sections
  (width, thickness, facial profile over the height), with a rounded incisal edge or cusps, and a small fixed
  irregularity (turn, tip, offset, length).
- gums: a strip on each side of the arch, scalloped round the necks with papillae between the teeth.
- tongue: a new surface through the old one's outline, with a tip and a central groove.
- keys: teeth-lower's are rigid, so they transfer exactly (affine fit); the tongue's are read off the old surface.
Vertex data for the client's materials (src/oral.ts):
- colour: albedo (linear);
- `_mouth` teeth: x = gum 0 .. margin 0.5 .. incisal edge 1, y = thickness / 8 mm, z = per-tooth random;
- `_mouth` tongue: x across, y tip 0 .. root 1, z underside 0 .. top 1.
compute() is plain numpy. Works in (x, forward, up); units: metres outside, millimetres inside.
"""
import numpy as np

P0 = {"UPPER_LIFT": 0.35, "UPPER_JET": 0.0, "OVERJET": 1.9, "OVERBITE": 0.6, "SEED": 7, "IRREGULAR": 1.0}
# width, crown height, neck thickness, kind; from the midline back
UPPER = [(8.6, 10.4, 6.6, "I"), (6.7, 9.2, 5.8, "I"), (7.7, 10.2, 7.4, "C"), (7.0, 8.4, 8.8, "P"), (6.8, 7.8, 8.8, "P"),
         (10.0, 7.2, 10.6, "M"), (9.4, 6.8, 10.4, "M")]
LOWER = [(5.3, 8.6, 5.4, "I"), (5.9, 8.9, 5.7, "I"), (6.9, 10.2, 7.0, "C"), (7.0, 8.4, 7.6, "P"), (7.1, 7.8, 8.0, "P"),
         (10.8, 7.2, 10.0, "M"), (10.3, 6.8, 9.8, "M")]
IVORY = np.array([0.85, 0.765, 0.625])
NECK = np.array([0.8, 0.68, 0.51])
GUM = np.array([0.62, 0.31, 0.285])
GUM_DEEP = np.array([0.48, 0.17, 0.155])
TONGUE = np.array([0.65, 0.335, 0.325])
TONGUE_COAT = np.array([0.73, 0.5, 0.465])


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


class Arch:
    """The old band as smooth curves over the angle round the arch: facial radius, edge height, arc length."""

    def __init__(self, V, up, jet=0.0, bite=0.0):
        self.up = up                                       # +1: upper (gum above the edge), -1: lower
        self.xc = (V[:, 0].max() + V[:, 0].min()) / 2
        self.fc = V[:, 1].max() - 39
        th = np.arctan2(V[:, 0] - self.xc, V[:, 1] - self.fc)
        r = np.hypot(V[:, 0] - self.xc, V[:, 1] - self.fc)
        bins, rr, zz = np.radians(np.arange(0, 106, 7.5)), [], []
        for b in bins:
            m = np.abs(np.abs(th) - b) < np.radians(7)
            rr.append(r[m].max())
            zz.append((V[m, 2] * up).min() * up)
        basis = lambda t: np.stack([np.ones_like(t), t ** 2, t ** 4, t ** 6], -1)
        self.basis = basis
        self.cr = np.linalg.lstsq(basis(bins), np.array(rr), rcond=None)[0]
        self.cz = np.linalg.lstsq(basis(bins), np.array(zz), rcond=None)[0]
        self.jet, self.bite = jet, bite
        self.t = np.linspace(0, np.radians(112), 400)
        p = self.at_angle(self.t)
        self.s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[:, :2], axis=0), axis=1))]

    def at_angle(self, t):
        r = self.basis(np.abs(t)) @ self.cr - self.jet
        return np.stack([self.xc + r * np.sin(t), self.fc + r * np.cos(t), self.basis(np.abs(t)) @ self.cz + self.bite], -1)

    def frame(self, s):
        """position on the facial curve at arc length s (signed), unit tangent (towards +s) and outward normal"""
        s = np.atleast_1d(np.asarray(s, float))
        at = lambda q: self.at_angle(np.sign(q) * np.interp(np.abs(q), self.s, self.t))
        p, d = at(s), at(s + 0.5)[:, :2] - at(s - 0.5)[:, :2]
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        return p, d, np.stack([-d[:, 1], d[:, 0]], -1)


def profile(kind, up):
    """(t, width, thickness, facial offset mm) down the crown; t: 0 gum line .. 1 edge"""
    lean = 1.5 if up > 0 else 0.7                          # how far the edge sits behind the belly of the crown
    if kind == "I":
        return np.array([[-0.16, .66, .92, -1.0], [0.04, .75, 1, -.45], [.2, .84, .93, -.1], [.42, .93, .66, 0],
                         [.64, .99, .43, -.25 * lean], [.82, 1, .29, -.62 * lean], [.945, .97, .2, -.88 * lean], [1, .86, .1, -1.05 * lean]])
    if kind == "C":
        return np.array([[-0.16, .68, .92, -1.0], [0.04, .78, 1, -.4], [.2, .88, .96, 0], [.42, .97, .78, .1],
                         [.64, 1, .56, -.2 * lean], [.82, .93, .38, -.6 * lean], [.945, .78, .25, -.95 * lean], [1, .6, .12, -1.15 * lean]])
    if kind == "M":                                        # barely seen: one section fewer
        return np.array([[-0.16, .82, .88, -.9], [.3, .97, 1, 0], [.72, 1, .94, -.3], [.95, .9, .76, -1.0]])
    return np.array([[-0.16, .8, .86, -1.0], [.05, .86, .92, -.5], [.4, .98, 1, 0], [.75, 1, .93, -.35], [.95, .9, .74, -1.0]])


def tooth(w, h, thick, kind, up, side, rnd):
    """One crown in local coordinates (along the arch, outward, away from the edge towards the gum), its faces and data."""
    pr = profile(kind, up)
    M = (16 if up > 0 else 14) if kind in "IC" else 12 if kind == "P" else 14
    phi = np.linspace(0, 2 * np.pi, M, endpoint=False) + (np.pi / M if kind in "PM" else 0)
    c, s = np.cos(phi), np.sin(phi)
    spow = lambda v, e: np.sign(v) * np.abs(v) ** e
    pw, pt = (0.8, 0.62) if kind == "I" else (0.9, 0.8) if kind == "C" else (0.72, 0.72)
    V, A = [], []
    distal = c * side > 0                                  # the side of the tooth away from the midline
    for t, fw, ft, lab in pr:
        T = thick * ft
        nc = lab - 0.45 * T
        a = w / 2 * fw * spow(c, pw)
        n = nc + np.where(s > 0, 0.45, 0.55) * T * spow(s, pt)
        q = np.abs(a) / (w / 2)
        e = np.full(M, h * (1 - t))                        # height above the edge line
        near = smooth((t - 0.5) / 0.5)
        if kind == "I":                                    # rounded corners, the distal one more; faint mamelons
            e += near * (np.where(distal, 1.25, 0.55) * q ** 4 + 0.07 * np.cos(3 * np.pi * q))
            # two shallow developmental grooves down the face
            n -= np.where(s > 0.3, 0.13 * np.exp(-((q - 0.36) / 0.13) ** 2) * smooth((t - 0.3) / 0.4), 0)
        elif kind == "C":                                  # one cusp, a little mesial of the middle; a labial ridge
            e += near * (np.where(distal, 2.5, 1.9) * q ** 1.25 - 0.45)
            n += np.where(s > 0.3, 0.3 * np.exp(-(q / 0.3) ** 2) * smooth(t / 0.4), 0)
        else:
            cusp = -0.55 * np.cos(2 * phi) - 0.45 if kind == "P" else -0.5 * np.cos(4 * phi) - 0.4
            inner = 0.9 if kind == "P" and up < 0 else 0.35  # the tongue-side cusp is lower
            e += near * (0.6 + cusp * 0.8 + np.where(s < 0, inner, 0))
        # the neck follows the scalloped gum line
        e -= (1 - smooth(t / 0.45)) * 1.3 * q ** 2
        V.append(np.stack([a, n, e], 1))
        A.append(np.stack([np.full(M, 0.5 + 0.5 * np.clip(t, 0, 1)), np.full(M, min(1, T / 8)), np.full(M, rnd)], 1))
    ring = V[-1]
    mid = ring.mean(0)
    if kind in "PM":                                       # the chewing surface dips between the cusps
        V.append(mid + (ring - mid) * [0.5, 0.45, 0.6] + [0, 0, 0.7])
        A.append(A[-1])
        V.append((mid + [0, 0, 1.3])[None])
    else:
        V.append((mid - [0, 0, 0.06])[None])
    A.append(A[-1][:1])
    rows = len(V) - 1
    F = [[i * M + j, i * M + (j + 1) % M, (i + 1) * M + (j + 1) % M, (i + 1) * M + j] for i in range(rows - 1) for j in range(M)]
    F += [[(rows - 1) * M + j, (rows - 1) * M + (j + 1) % M, rows * M] for j in range(M)]
    return np.vstack(V), F, np.vstack(A)


def section_depth(w, thick, kind, up, a, t):
    """facial and tongue-side offsets of a crown's surface at a along the arch, at height t (for the gum to lie on)"""
    pr = profile(kind, up)
    fw, ft, lab = [np.interp(t, pr[:, 0], pr[:, k]) for k in (1, 2, 3)]
    q = np.clip(np.abs(a) / (w / 2 * fw), 0, 1)
    pw, pt = (0.8, 0.62) if kind == "I" else (0.9, 0.8) if kind == "C" else (0.72, 0.72)
    si = np.sqrt(np.clip(1 - q ** (2 / pw), 0, 1)) ** pt
    T = thick * ft
    return lab - 0.45 * T * (1 - si), lab - 0.45 * T - 0.55 * T * si


def orient(V, F):
    """flip a closed surface that is inside out"""
    vol = 0
    for f in F:
        for k in range(1, len(f) - 1):
            vol += np.dot(V[f[0]], np.cross(V[f[k]], V[f[k + 1]]))
    return F if vol > 0 else [f[::-1] for f in F]


def jaw(old, up, p, rng):
    table = UPPER if up > 0 else LOWER
    arch = Arch(old, up, *((p["UPPER_JET"], p["UPPER_LIFT"]) if up > 0 else (p["OVERJET"], p["OVERBITE"])))
    room = arch.s[-1] - 1
    k = min(1.0, room / sum(t[0] for t in table))
    Vs, Fs, As, Cs, n0 = [], [], [], [], 0
    spans = []
    for side in (-1, 1):
        s = 0.0
        for i, (w, h, thick, kind) in enumerate(table):
            w = w * k
            c = side * (s + w / 2)
            s += w
            j = p["IRREGULAR"] * rng.normal(0, 1, 5).clip(-1.6, 1.6)
            rnd = float(rng.random())
            pos, d, nrm = [q[0] for q in arch.frame(c)]
            ew = w * 1.035                                 # neighbours touch
            V, F, A = tooth(ew, h, thick, kind, up, side, rnd)
            turn, tip = np.radians(2.6 * j[0]), np.radians(1.5 * j[1])
            a, n, e = V[:, 0], V[:, 1] + 2.0, V[:, 2]
            a, n = a * np.cos(turn) - n * np.sin(turn), a * np.sin(turn) + n * np.cos(turn)
            a = a + (e - h / 2) * np.sin(tip)
            n = n - 2.0 + 0.16 * j[2] - (0.1 if i else 0)
            step = {0: 0.0, 1: 0.55, 2: -0.05}.get(i, 0.25)  # the lateral incisors are a little shorter
            if up < 0:
                step = {0: 0.0, 1: 0.1, 2: -0.25}.get(i, 0.55)
            e = e + step + 0.13 * j[3]
            W = np.stack([pos[0] + a * d[0] + n * nrm[0], pos[1] + a * d[1] + n * nrm[1], pos[2] + up * e], 1)
            t = (A[:, 0] - 0.5) * 2
            shade = 1 + 0.035 * j[4] - (0.05 if kind == "C" else 0)
            col = IVORY + (NECK - IVORY) * (0.75 * (1 - smooth(t / 0.55)) + (0.22 if kind == "C" else 0.0))[:, None]
            Vs.append(W)
            Fs += [[q + n0 for q in f] for f in orient(W, F)]
            As.append(A)
            Cs.append(col * shade)
            n0 += len(W)
            spans.append((c, w, h + step, thick, kind))
    # ------------------------------------------------------------ gums
    spans.sort()
    S = []
    for c, w, h, thick, kind in spans:
        S += [c + w * q for q in ((-0.5, -0.36, -0.12, 0.12, 0.36) if kind in "IC" else (-0.5, -0.2, 0.2))]
    S.append(spans[-1][0] + spans[-1][1] / 2)
    S = np.array(S)
    pos, d, nrm = arch.frame(S)
    rows = {q: [] for q in ("in0", "in1", "in2", "out0", "out1", "out2", "out3")}
    for i, s in enumerate(S):
        near = [q for q in spans if abs(s - q[0]) <= q[1] / 2 + 1e-6]
        a = min(1.0, min(abs(s - q[0]) / (q[1] / 2) for q in near))
        h = np.mean([q[2] for q in near])
        front = np.mean([q[4] in "IC" for q in near])
        papilla = (2.9 * front + 1.7 * (1 - front)) * a ** 3   # the gum climbs between the teeth
        g = h - 0.15 - papilla
        dep = [section_depth(q[1] * 1.035, q[3], q[4], up, min(abs(s - q[0]), q[1] * 0.44), papilla / q[2]) for q in near]
        lab, ling = np.mean([q[0] for q in dep]), np.mean([q[1] for q in dep])
        put = lambda n, e: np.array([pos[i, 0] + n * nrm[i, 0], pos[i, 1] + n * nrm[i, 1], pos[i, 2] + up * e])
        root = -0.35 - 0.35 * a                            # the roots show as soft ridges
        rows["out0"].append(put(lab - 0.35, g - 0.05))
        rows["out1"].append(put(lab + 0.28, g + 0.35))
        rows["out2"].append(put(max(lab, root) + 0.35, g + 1.7))
        rows["out3"].append(put(root - 0.5, h + 5.0))
        rows["in0"].append(put(ling + 0.3, g + 0.1))
        rows["in1"].append(put(ling - 0.4, g + 0.8))
        rows["in2"].append(put(-0.5 * np.mean([q[3] for q in near]) - 4.2 * (1 if up > 0 else 0.75), h + 5.5))
    val = {"out0": .5, "out1": .43, "out2": .3, "out3": 0, "in0": .5, "in1": .4, "in2": 0}
    for strip, sign in ((("out0", "out1", "out2", "out3"), 1), (("in0", "in1", "in2"), -1)):
        G = np.array([rows[r] for r in strip])
        R, N = G.shape[:2]
        for r in range(R - 1):
            for i in range(N - 1):
                f = [r * N + i, r * N + i + 1, (r + 1) * N + i + 1, (r + 1) * N + i]
                q = G.reshape(-1, 3)[f]
                nn = np.cross(q[1] - q[0], q[3] - q[0])
                Fs.append([v + n0 for v in (f if nn[:2] @ nrm[i] * sign > 0 else f[::-1])])
        v = np.repeat([val[r] for r in strip], N)
        Vs.append(G.reshape(-1, 3))
        As.append(np.stack([v, np.ones(R * N), np.tile(0.5 + 0.5 * np.sin(S * 1.7), R)], 1))
        Cs.append(GUM + (GUM_DEEP - GUM) * (1 - smooth(v / 0.4))[:, None])
        n0 += R * N
    return np.vstack(Vs), Fs, np.vstack(As), np.vstack(Cs), {"teeth": len(spans), "scale": round(k, 3)}


def closest(P, V, F):
    """nearest point on triangles: triangle index and barycentric weights for each P"""
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    ab, ac = b - a, c - a
    idx, W = np.zeros(len(P), int), np.zeros((len(P), 3))
    d00, d01, d11 = (ab * ab).sum(1), (ab * ac).sum(1), (ac * ac).sum(1)
    den = d00 * d11 - d01 ** 2 + 1e-12
    for i, p in enumerate(P):
        q = p - a
        d20, d21 = (q * ab).sum(1), (q * ac).sum(1)
        v, w = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
        u = np.stack([1 - v - w, v, w], 1).clip(0, 1)      # clamped: good enough on a fine, smooth surface
        u /= u.sum(1, keepdims=True)
        d = np.linalg.norm(u[:, :1] * a + u[:, 1:2] * b + u[:, 2:] * c - p, axis=1)
        idx[i] = d.argmin()
        W[i] = u[idx[i]]
    return idx, W


def tongue(old, tris, keys, NS=25, NA=24):
    x0 = (old[:, 0].max() + old[:, 0].min()) / 2
    tip, root = old[:, 1].max() - 0.2, old[:, 1].min() + 1
    L = tip - root
    # outline of the old tongue over its length
    q = np.linspace(root + 2, tip - 4, 14)
    meas = []
    for f in q:
        m = np.abs(old[:, 1] - f) < 3.5
        c = m & (np.abs(old[:, 0] - x0) < 5)
        c = c if c.sum() > 2 else m
        meas.append((np.abs(old[m, 0] - x0).max(), old[c, 2].max(), old[m, 2].min()))
    meas = np.array(meas)
    cf = [np.polyfit(q - tip, meas[:, k], 4) for k in range(3)]
    s = L * np.linspace(0, 1, NS) ** 1.35                  # rows, denser at the tip
    V, A = [], []
    phi = np.linspace(0, 2 * np.pi, NA, endpoint=False)
    c, sn = np.cos(phi), np.sin(phi)
    for i, d in enumerate(s):
        # the tip: a rounded, fairly thin blade
        close = np.sqrt(np.clip(1 - (1 - min(1, (d + 0.05) / 13)) ** 2, 0, 1))
        thin = 0.4 + 0.6 * smooth(d / 24)
        at = -max(d, 3.0)
        hw, top, bot = [np.polyval(k, at) for k in cf]
        hw = (hw + 0.6) * close * (0.8 + 0.2 * smooth(d / 26))
        mid = bot + (top - bot) * 0.55
        up_, dn = (top - mid) * thin * min(1, close * 1.25), (mid - bot) * thin * min(1, close * 1.25)
        x = hw * np.sign(c) * np.abs(c) ** 0.85
        z = mid + np.where(sn > 0, up_, dn) * np.sign(sn) * np.abs(sn) ** 0.8
        body = smooth((d - 3) / 9) * (1 - 0.6 * smooth((d - 40) / 15))
        topside = smooth((sn - 0.1) / 0.5)
        z = z - topside * body * (2.2 * np.exp(-(x / 2.4) ** 2) - 0.5 * np.exp(-((np.abs(x) - 6) / 3) ** 2))
        z = z + topside * 0.18 * body * np.sin(d * 0.9 + 0.25 * x) * smooth(np.abs(x) / 6)   # faint cross furrows
        V.append(np.stack([x0 + x, np.full(NA, tip - d), z], 1))
        A.append(np.stack([0.5 + x / 40, np.full(NA, d / L), smooth(0.5 + 0.9 * sn)], 1))
    V, A = np.vstack(V), np.vstack(A)
    F = [[i * NA + j, i * NA + (j + 1) % NA, (i + 1) * NA + (j + 1) % NA, (i + 1) * NA + j] for i in range(NS - 1) for j in range(NA)]
    for r in (0, NS - 1):                                  # caps
        ring = np.arange(NA) + r * NA
        F += [[int(ring[j]), int(ring[(j + 1) % NA]), len(V)] if r else [int(ring[(j + 1) % NA]), int(ring[j]), len(V)] for j in range(NA)]
        V = np.vstack([V, V[ring].mean(0) + [0, 0 if r else 0.12, 0]])
        A = np.vstack([A, A[ring].mean(0)])
    F = orient(V, F)
    coat = A[:, 2] * smooth((A[:, 1] - 0.06) / 0.35) * (1 - 0.7 * np.exp(-((A[:, 0] - 0.5) * 40 / 1.6) ** 2))
    C = TONGUE + (TONGUE_COAT - TONGUE) * (0.75 * coat)[:, None]
    idx, W = closest(V, old, tris)
    e = np.unique(np.sort([[f[k], f[(k + 1) % len(f)]] for f in F for k in range(len(f))], axis=1), axis=0)
    cnt = np.bincount(e.ravel(), minlength=len(V))[:, None]
    K = {}
    for name, D in keys.items():
        n = (D[tris[idx]] * W[..., None]).sum(1)
        for _ in range(3 if np.abs(D).max() > 0 else 0):
            acc = np.zeros_like(n)
            np.add.at(acc, e[:, 0], n[e[:, 1]])
            np.add.at(acc, e[:, 1], n[e[:, 0]])
            n = 0.5 * n + 0.5 * acc / cnt
        K[name] = n
    return V, F, A, C, K


def compute(M, params=None):
    """M: {part: {"B": Nx3, "K": {key: Nx3}, "tris": Mx3}} (metres, face toward -Y) for teeth-upper, teeth-lower and
    tongue. Returns {part: {"B", "F", "K", "mouth", "color"}} and numbers."""
    p = {**P0, **(params or {})}
    rng = np.random.default_rng(p["SEED"])
    mm = lambda v: v * [1000, -1000, 1000]
    back = lambda v: v * [0.001, -0.001, 0.001]
    out, info = {}, {}
    for part, up in (("teeth-upper", 1), ("teeth-lower", -1)):
        V, F, A, C, info[part] = jaw(mm(M[part]["B"]), up, p, rng)
        out[part] = {"B": back(V), "F": [f[::-1] for f in F], "mouth": A, "color": C, "K": {}}
        B = np.c_[M[part]["B"], np.ones(len(M[part]["B"]))]
        for k, D in M[part].get("K", {}).items():
            fit = np.linalg.lstsq(B, D, rcond=None)[0]
            assert np.abs(B @ fit - D).max() < 1e-4, f"{part} {k} isn't rigid"
            out[part]["K"][k] = np.c_[out[part]["B"], np.ones(len(V))] @ fit
    t = M["tongue"]
    V, F, A, C, K = tongue(mm(t["B"]), t["tris"], {k: mm(d) for k, d in t["K"].items()})
    out["tongue"] = {"B": back(V), "F": [f[::-1] for f in F], "mouth": A, "color": C, "K": {k: back(d) for k, d in K.items()}}
    for q, r in out.items():                               # (the mirrored axis flips the winding back)
        r["B"] = r["B"].astype(float)
        info[q] = {**info.get(q, {}), "verts": len(r["B"]), "tris": sum(len(f) - 2 for f in r["F"])}
    return out, info


def _run(SHARE, ASSET, params):
    import bpy
    col = bpy.data.collections[ASSET]
    obj = {o.name.split(".")[0]: o for o in col.objects if o.type == "MESH"}
    M = {}
    for q in ("teeth-upper", "teeth-lower", "tongue"):
        me = obj[q].data
        assert not me.get("mouth_parts"), q + " already replaced"
        assert np.abs(np.array(obj[q].matrix_world) - np.eye(4)).max() < 1e-6, q + " has a transform"
        me.calc_loop_triangles()
        tr = np.zeros(len(me.loop_triangles) * 3, dtype=np.int64)
        me.loop_triangles.foreach_get("vertices", tr)

        def co(data):
            c = np.zeros(len(me.vertices) * 3)
            data.foreach_get("co", c)
            return c.reshape(-1, 3)
        kb = me.shape_keys.key_blocks if me.shape_keys else None
        base = co(kb[0].data) if kb else co(me.vertices)
        M[q] = {"B": base, "K": {k.name: co(k.data) - base for k in kb[1:]} if kb else {}, "tris": tr.reshape(-1, 3)}
    out, info = compute(M, params)
    for q, r in out.items():
        o, old = obj[q], obj[q].data
        name = old.name
        old.name = name + "-old"
        me = bpy.data.meshes.new(name)
        mat = bpy.data.materials.new(f"{ASSET}-{q}-oral")
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        at = nt.nodes.new("ShaderNodeVertexColor")
        at.layer_name = "Color"
        nt.links.new(at.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.4 if q == "tongue" else 0.25
        me.materials.append(mat)
        me.from_pydata(r["B"].tolist(), [], r["F"])
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        ca = me.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        ca.data.foreach_set("color", np.c_[r["color"].clip(0, 1), np.ones(len(r["B"]))].astype(np.float32).ravel())
        me.color_attributes.active_color = ca
        at = me.attributes.new("_mouth", "FLOAT_VECTOR", "POINT")
        at.data.foreach_set("vector", r["mouth"].clip(0, 1).astype(np.float32).ravel())
        me["mouth_parts"] = 1
        me.update()
        o.data = me
        if r["K"]:
            o.shape_key_add(name="Basis", from_mix=False)
            for k, d in r["K"].items():
                sk = o.shape_key_add(name=k, from_mix=False)
                sk.data.foreach_set("co", (r["B"] + d).ravel())
                sk.value = 0.0
        bpy.data.meshes.remove(old)
    return info


if "ASSET" in globals():
    result = _run(globals().get("SHARE", "Y:/owyn.ai-assets"), globals()["ASSET"], globals().get("MOUTH_PARTS", {}))
