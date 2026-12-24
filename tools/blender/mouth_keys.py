"""Mouth shape keys for lip-sync (owyn-vwb.11): lips-only, jaw-only and tongue-only channels, on any head built from the
template (a2 topology: a9 and the Track B wraps b1/b2).

g = {"SHARE": ..., "ASSET": "head-owyn-a10"}; exec(open(f"{SHARE}/scripts/mouth_keys.py").read(), g)
A build step of head_a7_build.py (MOUTH_KEYS), after head_a3_eyes and before head_a4_hair, so the beard, moustache and
mouth bag pick the new keys up from the head like every other key. Runs once per head (it reads the original keys).

Everything is derived from the head's own keys and landmarks (seam vertices, corner width, incisor edge), nothing from
fixed coordinates. Units: metres, face toward -Y.
- fit: the upper teeth come down so the incisor edge sits at the lip line (the template's were 7 mm above it, so upper
  teeth never showed and F/V had nothing to touch); the tongue is narrowed and pulled back inside the arches.
- jawOpen (redefined): only what the jaw carries (lower lip, chin, jaw line, lower teeth, tongue); upper lip, nose and
  the mouth's roof stay; the condyle slides forward JAW_SLIDE so the chin drops more than it retreats.
- mouthPucker / mouthFunnel (redefined): pucker = narrow, forward, nearly closed; funnel = forward, open square. They add
  up to a round O at 0.5/0.5 and stay readable at 1/1.
- new keys (NEW): lip* move the lips only (teeth and tongue: zero), tongue* the tongue only (head: zero).
  lipSeal is a corrective on top of lipClosed: lips stay sealed while lipSeal = jawOpen / SEAL_JAW (jaw up to 0.4).
- viseme_* are re-derived from these (VIS); they still contain their jaw share, for clients that only know visemes.
compute() is plain numpy, so the shapes can be checked without Blender.
"""
import heapq
import numpy as np

NEW = ("lipRound lipSpread lipClosed lipSeal lipTuck lipFlare lipUpperUp lipLowerDown "
       "tongueTipUp tongueTipForward tongueBack").split()
SEAL_JAW = 0.4                                             # jawOpen that lipSeal 1 cancels at the lips
TUCK_JAW = 0.1                                             # jawOpen that lipTuck is made for (src/mouth.ts)
VIS = {
    "viseme_sil": {},
    "viseme_PP": {"lipClosed": 1.0},
    "viseme_FF": {"lipTuck": 1.0, "jawOpen": TUCK_JAW},
    "viseme_TH": {"tongueTipForward": 1.0, "jawOpen": 0.17, "lipUpperUp": 0.3, "lipLowerDown": 0.2},
    "viseme_DD": {"tongueTipUp": 1.0, "jawOpen": 0.12, "lipSpread": 0.15, "lipUpperUp": 0.3, "lipLowerDown": 0.3},
    "viseme_kk": {"tongueBack": 1.0, "jawOpen": 0.2, "lipSpread": 0.15, "lipUpperUp": 0.3, "lipLowerDown": 0.2},
    "viseme_CH": {"lipFlare": 1.0, "jawOpen": 0.03, "tongueTipUp": 0.4},
    "viseme_SS": {"lipSpread": 0.5, "jawOpen": 0.03, "lipUpperUp": 0.45, "lipLowerDown": 0.55},
    "viseme_nn": {"tongueTipUp": 1.0, "jawOpen": 0.14, "lipSpread": 0.1, "lipUpperUp": 0.3, "lipLowerDown": 0.2},
    "viseme_RR": {"lipRound": 0.45, "lipFlare": 0.3, "jawOpen": 0.1, "tongueBack": 0.3},
    "viseme_aa": {"jawOpen": 0.55, "lipUpperUp": 0.5, "lipLowerDown": 0.35},
    "viseme_E": {"jawOpen": 0.28, "lipSpread": 0.5, "lipUpperUp": 0.5, "lipLowerDown": 0.3},
    "viseme_I": {"jawOpen": 0.12, "lipSpread": 0.9, "lipUpperUp": 0.45, "lipLowerDown": 0.45},
    "viseme_O": {"jawOpen": 0.25, "lipRound": 1.0},
    "viseme_U": {"jawOpen": 0.08, "mouthPucker": 1.0, "lipSeal": 0.08},
}
P0 = {"JAW_SLIDE": 0.005, "EDGE": -0.0003, "BACK_DROP": 0.75, "TONGUE_X": 0.84, "TONGUE_BACK": 0.003,
      "TONGUE_DOWN": 0.002,
      "TUCK_ROLL": 42, "TUCK_BEHIND": 0.0006, "TUCK_ABOVE": 0.0008, "TUCK_NEAR": 0.007, "TUCK_REACH": 0.024,
      "TUCK_SHOW": 0.0048,
      "FLARE_SQUARE": 3, "FLARE_REACH": 0.017, "FLARE_IN": 0.85, "FLARE_PK": 0.6, "FLARE_FWD": 0.0018,
      "FLARE_UP": 0.0062, "FLARE_DOWN": 0.0002}


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _edges(tris):
    e = np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), 1)
    return np.unique(e, axis=0)


def _relax(x, e, n, it, a=0.5):
    """Laplacian smoothing of a per-vertex field over the mesh edges."""
    cnt = np.maximum(np.bincount(e.ravel(), minlength=n), 1).reshape((-1,) + (1,) * (x.ndim - 1))
    for _ in range(it):
        s = np.zeros_like(x)
        np.add.at(s, e[:, 0], x[e[:, 1]])
        np.add.at(s, e[:, 1], x[e[:, 0]])
        x = (1 - a) * x + a * s / cnt
    return x


def _geodesic(B, e, seeds, limit=0.06):
    nb = [[] for _ in range(len(B))]
    for (i, j), d in zip(e, np.linalg.norm(B[e[:, 0]] - B[e[:, 1]], axis=1)):
        nb[i].append((j, d))
        nb[j].append((i, d))
    dist = np.full(len(B), limit)
    h = [(0.0, int(s)) for s in seeds]
    dist[seeds] = 0
    while h:
        d, i = heapq.heappop(h)
        if d > dist[i]:
            continue
        for j, l in nb[i]:
            if d + l < dist[j]:
                dist[j] = d + l
                heapq.heappush(h, (d + l, j))
    return dist


def _rigid(A, C):
    ca, cc = A.mean(0), C.mean(0)
    U, _, Vt = np.linalg.svd((A - ca).T @ (C - cc))
    R = Vt.T @ np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))]) @ U.T
    return R, cc - R @ ca


def compute(M, params=None):
    """M: {part: {"B": basis Nx3, "K": {key: delta Nx3}, "tris": Mx3}} for head (plus "lips" mask), teeth-upper,
    teeth-lower, tongue. Returns ({part: {"B": new basis, "K": all keys, changed and new}}, info)."""
    p = {**P0, **(params or {})}
    B, K, tris = M["head"]["B"], M["head"]["K"], M["head"]["tris"]
    n = len(B)
    e = _edges(tris)
    X, Y, Z = B[:, 0], B[:, 1], B[:, 2]
    ex, ey, ez = np.eye(3)

    # ------------------------------------------------------------ jaw: how much each vertex follows the rigid jaw
    TL, TLK = M["teeth-lower"]["B"], M["teeth-lower"]["K"]
    R, t = _rigid(TL, TL + TLK["jawOpen"])
    rigid = lambda P: P @ R.T + t - P
    RJ = rigid(B)
    J = K["jawOpen"]
    w = (J * RJ).sum(1) / ((RJ ** 2).sum(1) + 0.002 ** 2)
    keep = _relax(smooth((w - 0.15) / 0.27), e, n, 2)
    slide = np.array([0, -p["JAW_SLIDE"], 0])
    # the lower lip and chin ride rigidly with the teeth (a wrap's rotated deltas drew the chin in behind them)
    ride = _relax(smooth((w - 0.6) / 0.3), e, n, 2)[:, None]
    jaw = keep[:, None] * (J + ride * (_relax(w, e, n, 3)[:, None] * RJ - J) + np.clip(w, 0, 1)[:, None] * slide)
    U = 1 - smooth((w - 0.3) / 0.35)                      # 1 upper lip .. 0 lower lip, ~0.5 at the corners

    # ------------------------------------------------------------ lip frame
    lip = np.where(M["head"]["lips"])[0]
    up, lo = lip[w[lip] < 0.35], lip[w[lip] >= 0.35]
    dd = np.linalg.norm(B[up][:, None] - B[lo][None], axis=2)
    s_up, s_lo = up[dd.min(1) < 0.0013], lo[dd.min(0) < 0.0013]
    seeds = np.unique(np.r_[s_up, s_lo])
    xc = float(np.abs(X[seeds]).max()) + 0.003            # corner half-width
    dist = _geodesic(B, e, seeds)
    # the seam (stomion) as a curve over x: height, and the front lower-lip edge
    bx = np.linspace(-xc, xc, 25)
    seam = np.array([[np.average(v[seeds], weights=np.exp(-((X[seeds] - x) / 0.003) ** 2)) for v in (Y, Z)] for x in bx])
    zs = np.interp(X, bx, seam[:, 1])
    stom = float(np.interp(0, bx, seam[:, 1]))
    mid = np.abs(X) < 0.008
    a = np.clip(np.abs(X) / xc, 0, 1.3)
    bow = np.clip(1 - a ** 2.4, 0, 1)                     # full in the middle, 0 at the corners
    fall = lambda d0, d1: 1 - smooth((dist - d0) / (d1 - d0))
    LO = 1 - U
    # an open mouth is a rounded U, not a box: toward the corners the lower lip follows the jaw less and comes in
    corner = LO * fall(0.004, 0.02) * smooth((a - 0.25) / 0.75)
    jaw = jaw * (1 - 0.45 * corner)[:, None]
    jaw[:, 0] -= np.sign(X) * 0.0025 * _relax(fall(0.004, 0.022) * smooth((a - 0.3) / 0.5), e, n, 2)
    jaw = _relax(jaw, e, n, 1)
    skin = lambda f, v: (f[:, None] * np.asarray(v)[None])

    # ------------------------------------------------------------ teeth and tongue fit
    TU = M["teeth-upper"]["B"].copy()
    yf, yb = TU[:, 1].min(), TU[:, 1].max()
    drop = TU[np.abs(TU[:, 0]) < 0.008, 2].min() - (stom + p["EDGE"])
    back = (TU[:, 1] - yf) / (yb - yf)
    TU[:, 2] -= drop * (1 - (1 - p["BACK_DROP"]) * back)
    TG = M["tongue"]["B"].copy()
    TG[:, 0] = TG[:, 0].mean() + (TG[:, 0] - TG[:, 0].mean()) * p["TONGUE_X"]
    TG[:, 1] += p["TONGUE_BACK"]
    TG[:, 2] -= p["TONGUE_DOWN"]

    # ------------------------------------------------------------ lips
    pk = _relax(K["mouthPucker"], e, n, 3)
    fn = _relax(K["mouthFunnel"], e, n, 3)
    ax = lambda D, s: D * np.asarray(s)[None]
    # the template's funnel drops the lower lip twice as far as it lifts the upper: halve that side
    fn2 = np.c_[fn[:, 0], fn[:, 1], fn[:, 2] * (0.8 * U + 0.5 * LO)]
    H = {"jawOpen": jaw,
         "mouthPucker": ax(pk, (1.15, 0.85, 0.8)),
         "mouthFunnel": ax(fn2, (1, 0.7, 1)) + ax(pk, (0.3, 0.15, 0.1))}
    st = _relax(K["mouthStretchLeft"] + K["mouthStretchRight"], e, n, 1)
    sm = _relax(K["mouthSmileLeft"] + K["mouthSmileRight"], e, n, 1)
    H["lipRound"] = ax(pk, (0.8, 0.5, 0.4)) + np.c_[fn2[:, 0], 0.25 * fn2[:, 1], fn2[:, 2] * (0.7 * U + 0.35 * LO)]
    H["lipSpread"] = 0.75 * st + 0.2 * sm
    # CH/SH: not a small O. The corners come in only a little and the lips turn out all along their width (a flat, nearly
    # square opening), so that the closed teeth show between them.
    square = np.clip(1 - np.clip(a, 0, 1) ** p["FLARE_SQUARE"], 0, 1)
    out_ = fall(0.002, p["FLARE_REACH"]) * square
    H["lipFlare"] = (ax(pk, (p["FLARE_IN"], p["FLARE_PK"], 0.1))
                     + skin(U * out_, (0, -p["FLARE_FWD"], p["FLARE_UP"]))
                     + skin(LO * out_, (0, -p["FLARE_FWD"], -p["FLARE_DOWN"])))
    # bilabial: both lips meet on the seam, slightly flattened and rolled in
    near = fall(0.003, 0.014)
    dz = np.clip(zs - Z, -0.012, 0.012)
    H["lipClosed"] = (skin(near * bow, (0, 0.0012, 0)) + (near * 0.22 * dz)[:, None] * ez
                      + (fall(0.0, 0.006) * bow * (0.0006 * LO - 0.0004 * U))[:, None] * ez)
    # corrective for an open jaw: the lower lip gives back 72 % of the jaw drop, the upper follows the rest
    lj = np.array([[np.average(jaw[s_lo, c], weights=np.exp(-((X[s_lo] - x) / 0.003) ** 2)) for c in range(3)] for x in bx])
    uj = np.array([[np.average(jaw[s_up, c], weights=np.exp(-((X[s_up] - x) / 0.003) ** 2)) for c in range(3)] for x in bx])
    lj, uj = [np.stack([np.interp(X, bx, q[:, c]) for c in range(3)], 1) for q in (lj, uj)]
    meet = uj + 0.28 * (lj - uj)
    H["lipSeal"] = SEAL_JAW * fall(0.004, 0.026)[:, None] * (U[:, None] * (meet - uj) + LO[:, None] * (meet - lj))
    # F/V: the lower lip rolls in (its red turns up and back) until its wet line sits just behind and above the upper
    # incisors' edge, which then rests on the lip; the upper lip lifts clear of the teeth. The shape is made for the
    # jaw at TUCK_JAW (room for the lip between the incisors), so it already contains the lift that takes.
    front_t = (TU[:, 1] < yf + 0.012)
    arch = []
    for x in bx:
        near_x = np.where(front_t & (np.abs(TU[:, 0] - x) < 0.003))[0]
        if len(near_x):
            ze = TU[near_x, 2].min()
            arch.append((x, TU[near_x[TU[near_x, 2] < ze + 0.001], 1].min(), ze))
    arch = np.array(arch)
    ce = [np.interp(X, arch[:, 0], arch[:, c]) for c in (1, 2)]  # the edge in front of each vertex: y, z
    wet = np.array([np.average(Y[s_lo], weights=np.exp(-((X[s_lo] - x) / 0.003) ** 2)) for x in bx])
    f0, h0 = np.interp(X, bx, wet) - Y, Z - zs               # in front of / above the wet line
    c, q = np.cos(np.radians(p["TUCK_ROLL"])), np.sin(np.radians(p["TUCK_ROLL"]))
    goal = np.c_[X, ce[0] + p["TUCK_BEHIND"] - (f0 * c - h0 * q), ce[1] + p["TUCK_ABOVE"] + h0 * c + f0 * q]
    tb = np.clip(1 - np.clip(np.abs(X) / (xc * 0.95), 0, 1) ** 4, 0, 1)
    H["lipTuck"] = ((LO * tb * fall(p["TUCK_NEAR"], p["TUCK_REACH"]))[:, None] * (goal - B - TUCK_JAW * jaw)
                    + skin(U * np.clip(1 - a ** 2.2, 0, 1) * fall(0.007, 0.024), (0, -0.0006, p["TUCK_SHOW"])))
    H["lipUpperUp"] = skin(U * np.clip(1 - a ** 2, 0, 1) * fall(0.007, 0.024), (0, -0.0004, 0.0045))
    H["lipLowerDown"] = skin(LO * bow * fall(0.007, 0.024), (0, -0.0004, -0.005))
    for k in ("lipClosed", "lipTuck", "lipFlare", "lipUpperUp", "lipLowerDown"):
        H[k] = _relax(H[k], e, n, 2 if k != "lipClosed" else 1)

    # ------------------------------------------------------------ tongue
    tip = float(TG[:, 1].min())
    s = TG[:, 1] - tip                                     # distance behind the tip
    zc = np.interp(s, *(lambda q: (q, [TG[np.abs(s - v) < 0.004, 2].mean() for v in q]))(np.linspace(0, s.max(), 20)))
    front = 1 - smooth(s / 0.03)
    T = {}
    d = np.zeros_like(TG)
    d[:, 2] = 0.0085 * front - 0.35 * front * (TG[:, 2] - zc)
    d[:, 1] = -0.0005 * front
    T["tongueTipUp"] = d
    d = np.zeros_like(TG)
    reach = tip - (yf - 0.0025)
    d[:, 1] = -reach * (1 - smooth(s / 0.05))
    d[:, 2] = (0.0031 * front - 0.65 * (1 - smooth(s / 0.02)) * (TG[:, 2] - zc))
    T["tongueTipForward"] = d
    d = np.zeros_like(TG)
    hump = np.exp(-((s - 0.042) / 0.018) ** 2)
    d[:, 2] = 0.009 * hump * smooth((TG[:, 2] - zc + 0.006) / 0.006)
    d[:, 1] = 0.003 * (1 - smooth(s / 0.045))
    T["tongueBack"] = d

    # ------------------------------------------------------------ all parts, all keys
    out = {"head": {"B": B, "K": dict(K)}, "teeth-upper": {"B": TU, "K": dict(M["teeth-upper"].get("K", {}))},
           "teeth-lower": {"B": TL, "K": dict(TLK)}, "tongue": {"B": TG, "K": dict(M["tongue"]["K"])}}
    zero = {q: np.zeros_like(out[q]["B"]) for q in out}
    h = out["head"]["K"]
    h.update(H)
    h["tongueOut"] = 0.32 * jaw                            # needs room between the incisors
    for q in ("teeth-lower", "tongue"):
        kk = out[q]["K"]
        old = kk["jawOpen"]
        kk["jawOpen"] = rigid(out[q]["B"]) + slide
        if q == "tongue":                                  # it also settles into the floor of an open mouth
            kk["jawOpen"][:, 2] -= 0.004 * (1 - smooth((TG[:, 1] - TG[:, 1].min() - 0.03) / 0.03))
        kk["tongueOut"] = kk["tongueOut"] - 0.25 * old + 0.32 * kk["jawOpen"]
        for k in NEW:
            kk[k] = zero[q]
    out["tongue"]["K"].update(T)
    out["tongue"]["K"]["tongueOut"][:, 2] += (0.0035 - 0.5 * (TG[:, 2] - zc)) * (1 - smooth(s / 0.035))
    for k in NEW:
        h.setdefault(k, zero["head"])
    for q in ("head", "teeth-lower", "tongue"):
        kk = out[q]["K"]
        for v, mix in VIS.items():
            kk[v] = sum((m * kk[k] for k, m in mix.items()), zero[q])
    info = {"mouth_half_width_mm": round(xc * 1000, 1), "stomion_z_mm": round(stom * 1000, 1),
            "upper_teeth_drop_mm": round(drop * 1000, 1), "seam_verts": int(len(seeds)),
            "tuck_back_mm": round(float(H["lipTuck"][s_lo, 1].max()) * 1000, 1), "tongue_reach_mm": round(reach * 1000, 1)}
    return out, info


def _signed(P, V, F):
    """Distance of points to a mesh, negative inside (generalised winding number, so open tooth roots are fine)."""
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    ab, ac, bc = b - a, c - a, c - b
    N = np.cross(ab, ac)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-15
    A_, B_, C_ = a[None] - P[:, None], b[None] - P[:, None], c[None] - P[:, None]
    la, lb, lc = [np.linalg.norm(q, axis=2) + 1e-15 for q in (A_, B_, C_)]
    dot = lambda p, q: (p * q).sum(2)
    num = dot(A_, np.cross(B_, C_))
    wind = 2 * np.arctan2(num, la * lb * lc + dot(A_, B_) * lc + dot(B_, C_) * la + dot(C_, A_) * lb)
    inside = np.abs(wind.sum(1)) / (4 * np.pi) > 0.5
    seg = lambda o, d: np.linalg.norm(o + np.clip(-(o * d).sum(2) / ((d * d).sum(1) + 1e-20), 0, 1)[..., None] * d, axis=2)
    best = np.minimum(np.minimum(seg(A_, ab), seg(A_, ac)), seg(B_, bc))
    h = -(A_ * N).sum(2)                                   # height over the triangle's plane
    q = -A_ - h[..., None] * N
    d00, d01, d11 = (ab * ab).sum(1), (ab * ac).sum(1), (ac * ac).sum(1)
    d20, d21 = (q * ab).sum(2), (q * ac).sum(2)
    den = d00 * d11 - d01 ** 2 + 1e-24
    v, w = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
    best = np.where((v >= 0) & (w >= 0) & (v + w <= 1), np.minimum(best, np.abs(h)), best).min(1)
    return np.where(inside, -best, best)


def measure(out, lips, tris, mix):
    """Mouth numbers (mm) for a mix {key: weight}: used by the build report and to tune the shapes."""
    pose = {}
    for q, r in out.items():
        P = r["B"].copy()
        for k, m in mix.items():
            if k in r["K"]:
                P = P + m * r["K"][k]
        pose[q] = P
    B, P = out["head"]["B"], pose["head"]
    jw = out["head"]["K"]["jawOpen"][:, 2]
    L = np.where(lips)[0]
    x = np.abs(B[L, 0]) < 0.006
    up, lo = L[x & (jw[L] > -0.004)], L[x & (jw[L] < -0.015)]
    ub, lt = P[up, 2].min(), P[lo, 2].max()
    c = L[np.abs(B[L, 0]) > np.percentile(np.abs(B[L, 0]), 85)]
    span = lambda Q: Q[c, 0].max() - Q[c, 0].min()
    f = L[x & (B[L, 1] < np.percentile(B[L[x], 1], 40))]
    tm = np.abs(pose["teeth-upper"][:, 0]) < 0.008
    uz = pose["teeth-upper"][tm, 2].min()
    tl = np.abs(pose["teeth-lower"][:, 0]) < 0.008
    tf = pose["tongue"]
    near = L[np.abs(B[L, 0]) < 0.018]
    s = lambda pts, q: _signed(pts, pose[q], tris[q]).min()
    r = {"gap": ub - lt, "width": span(P) - span(B), "protr": -(P[f, 1] - B[f, 1]).mean(),
         "upper": P[up, 2].min() - B[up, 2].min(), "lower": P[lo, 2].max() - B[lo, 2].max(),
         "upperTeethShow": max(0.0, ub - max(uz, lt)), "lowerTeethShow": max(0.0, min(pose["teeth-lower"][tl, 2].max(), ub) - lt),
         "teethGap": uz - pose["teeth-lower"][tl, 2].max(),
         "lipTeeth": min(s(P[near], "teeth-upper"), s(P[near], "teeth-lower")),
         "tongueUpper": s(tf, "teeth-upper"), "tongueLower": s(tf, "teeth-lower")}
    return {k: round(float(v) * 1000, 1) for k, v in r.items()}


def _run(SHARE, ASSET, params):
    import bpy
    col = bpy.data.collections[ASSET]
    obj = {o.name.split(".")[0]: o for o in col.objects if o.type == "MESH"}
    assert not obj["head"].data.get("mouth_keys"), "mouth_keys already applied to this head"
    M = {}
    for q in ("head", "teeth-upper", "teeth-lower", "tongue"):
        me = obj[q].data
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
    gi = obj["head"].vertex_groups["lips"].index
    M["head"]["lips"] = np.array([any(g.group == gi and g.weight > 0.5 for g in v.groups) for v in obj["head"].data.vertices])
    out, info = compute(M, params)
    for q, r in out.items():
        o, me = obj[q], obj[q].data
        me.vertices.foreach_set("co", r["B"].ravel())
        if r["K"]:
            me.shape_keys.key_blocks[0].data.foreach_set("co", r["B"].ravel())
            for k, d in r["K"].items():
                sk = me.shape_keys.key_blocks.get(k) or o.shape_key_add(name=k, from_mix=False)
                sk.data.foreach_set("co", (r["B"] + d).ravel())
                sk.value = 0.0
        me.update()
    obj["head"].data["mouth_keys"] = 1
    tr = {q: M[q]["tris"] for q in M}
    info["measure_mm"] = {k: measure(out, M["head"]["lips"], tr, {k: 1.0} if k != "rest" else {})
                          for k in ["rest", "jawOpen", *NEW, *list(VIS)[1:]]}
    info["keys"] = {q: len(r["K"]) for q, r in out.items()}
    return info


if "ASSET" in globals():
    result = _run(globals().get("SHARE", "Y:/owyn.ai-assets"), globals()["ASSET"], globals().get("MOUTH_KEYS", {}))
