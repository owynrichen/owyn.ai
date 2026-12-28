"""Models N563VW, a 1968 Piper PA-32-260 Cherokee Six, for the hangar room (owyn-wkk.24; docs/art/plane.md).

Run on the art PC with SHARE in globals (`npm run art:paths`); SAVE=True writes source/plane-pa32-scene.blend (this scene only), and
export/models/pa32.raw.glb is always written. Everything is built from published dimensions; no third-party model
or drawing is used. The livery is N563VW's as photographed in May 2026 (white over navy, gold lines with a red pinstripe, gold registration edged in
red, navy fin top and wing tips, no wheel fairings), drawn here from scratch: no photo pixels.
Fuselage frame: u = metres aft of the spinner tip, x = lateral (+ = the plane's left),
w = metres above the thrust line. Blender: nose toward -Y (glTF +Z), origin on the floor under the main wheels.
"""
import math

import bmesh
import bpy
import numpy as np

ASSET = "plane-pa32"
REG = "N563VW"

# published: span 32.8 ft, length 27.7 ft, height 7.9 ft, area 174.5 sq ft, tread 10.6 ft, wheelbase 7.8 ft,
# prop 82 in, stabilator 154.5 in; 14 CFR 45.29 marks at least 12 in high, 2/3 as wide, strokes and gaps 1/6
SPAN, LENGTH = 32.75 * 0.3048, 27.7 * 0.3048
CHORD, DIHEDRAL = 63 * 0.0254, math.radians(7)
U_WING = 2.66
U_NOSE, U_MAIN = 1.12, 3.50
TREAD = 126.9 * 0.0254
STAB_HALF = 154.5 * 0.0254 / 2
PROP_R = 82 * 0.0254 / 2
PITCH = math.radians(5.8)  # sits nose up on its gear, as the published three-view
R_MAIN, R_NOSE = 0.22, 0.185

# u, half width, top, bottom, superellipse exponent
FUSELAGE = [
    (0.42, 0.34, 0.17, -0.22, 2.2), (0.50, 0.43, 0.21, -0.29, 2.4), (0.70, 0.51, 0.23, -0.38, 2.7),
    (1.10, 0.56, 0.26, -0.49, 3.0), (1.65, 0.60, 0.31, -0.53, 3.2), (2.12, 0.63, 0.39, -0.54, 3.3),
    (2.40, 0.65, 0.54, -0.54, 3.3), (2.75, 0.67, 0.70, -0.54, 3.3), (3.10, 0.68, 0.79, -0.54, 3.4),
    (3.60, 0.68, 0.81, -0.54, 3.5), (4.25, 0.67, 0.78, -0.52, 3.4), (4.90, 0.61, 0.74, -0.47, 3.0),
    (5.60, 0.50, 0.68, -0.37, 2.7), (6.30, 0.38, 0.63, -0.26, 2.5), (7.05, 0.25, 0.57, -0.13, 2.3),
    (7.70, 0.14, 0.50, -0.01, 2.2), (8.10, 0.07, 0.44, 0.09, 2.1), (8.25, 0.03, 0.40, 0.17, 2.0),
]


def scene():
    """its own scene: Blender on the art PC is shared, so nothing else in the open file is touched"""
    return bpy.data.scenes.get(ASSET) or bpy.data.scenes.new(ASSET)


def col_reset():
    old = bpy.data.collections.get(ASSET)
    if old:
        meshes = [o.data for o in old.objects if o.type == "MESH"]
        mats = {m for me in meshes for m in me.materials if m}
        images = {n.image for m in mats if m.use_nodes for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image}
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(old)
        for data, items in ((bpy.data.meshes, meshes), (bpy.data.materials, mats), (bpy.data.images, images)):
            for x in items:
                if x.users == 0:
                    data.remove(x)
    c = bpy.data.collections.new(ASSET)
    scene().collection.children.link(c)
    return c


def material(name, rgb, rough, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    lin = [((c / 255) / 12.92) if c / 255 <= 0.04045 else (((c / 255) + 0.055) / 1.055) ** 2.4 for c in rgb]
    b.inputs["Base Color"].default_value = (*lin, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    m.diffuse_color = (*lin, 1)
    return m


# ---- collecting geometry: one bmesh per material ----

parts = {}


def bm_of(mat):
    if mat not in parts:
        parts[mat] = bmesh.new()
    return parts[mat]


def pos(u, x, w):
    return (x, u - U_MAIN, w)


def grid(mat, rows, close=False, flip=False, smooth=True):
    """rows: list of equal-length lists of Blender points; quads between neighbours"""
    bm = bm_of(mat)
    vs = [[bm.verts.new(p) for p in r] for r in rows]
    n = len(rows[0])
    for i in range(len(rows) - 1):
        for j in range(n if close else n - 1):
            q = [vs[i][j], vs[i + 1][j], vs[i + 1][(j + 1) % n], vs[i][(j + 1) % n]]
            if flip:
                q.reverse()
            f = bm.faces.new(q)
            f.smooth = smooth
    return vs


def fan(mat, ring, centre, flip=False):
    bm = bm_of(mat)
    c = bm.verts.new(centre)
    vs = [bm.verts.new(p) for p in ring]
    for i in range(len(vs)):
        t = [vs[i], vs[(i + 1) % len(vs)], c]
        if flip:
            t.reverse()
        bm.faces.new(t)


def catmull(table, u):
    us = [r[0] for r in table]
    u = min(max(u, us[0]), us[-1])
    i = max(0, min(len(us) - 2, next((k for k in range(len(us) - 1) if u <= us[k + 1]), len(us) - 2)))
    t = (u - us[i]) / (us[i + 1] - us[i])
    out = []
    for c in range(1, len(table[0])):
        p0, p1, p2, p3 = (table[max(0, min(len(us) - 1, i + d))][c] for d in (-1, 0, 1, 2))
        h = us[i + 1] - us[i]
        m1 = (p2 - p0) / (us[i + 1] - us[max(0, i - 1)]) * h
        m2 = (p3 - p1) / (us[min(len(us) - 1, i + 2)] - us[i]) * h
        t2, t3 = t * t, t * t * t
        out.append((2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2)
    return out


def section(u):
    a, top, bot, n = catmull(FUSELAGE, u)
    return a, (top + bot) / 2, (top - bot) / 2, n


def ring_point(u, th, out=0.0):
    a, zc, b, n = section(u)
    c, s = math.cos(th), math.sin(th)
    x = math.copysign(abs(c) ** (2 / n), c)
    z = math.copysign(abs(s) ** (2 / n), s)
    return pos(u, (a + out) * x, zc + (b + out) * z)


def side_point(u, w, side, out):
    a, zc, b, n = section(u)
    s = max(-0.995, min(0.995, (w - zc) / b))
    return pos(u, side * (a * (1 - abs(s) ** n) ** (1 / n) + out), w + out * s * abs(s))


# u, height of the line between the white top and the navy belly
WATERLINE = [(0.42, -0.02), (1.5, 0.0), (3.0, 0.04), (4.5, 0.08), (6.3, 0.12), (7.7, 0.16), (8.25, 0.22)]


def waterline(u):
    u = min(max(u, WATERLINE[0][0]), WATERLINE[-1][0])
    for (a, p), (b, q) in zip(WATERLINE, WATERLINE[1:]):
        if u <= b:
            return p + (q - p) * (u - a) / (b - a)


def theta_at(u, w):
    _, zc, b, n = section(u)
    s = max(-0.985, min(0.985, (w - zc) / b))
    return math.asin(math.copysign(abs(s) ** (n / 2), s))


def fuselage():
    us = []
    for i in range(len(FUSELAGE) - 1):
        a, b = FUSELAGE[i][0], FUSELAGE[i + 1][0]
        k = max(1, round((b - a) / 0.14))
        us += [a + (b - a) * j / k for j in range(k)]
    us.append(FUSELAGE[-1][0])
    N = 28
    upper, lower = [], []
    for u in us:
        t = theta_at(u, waterline(u))
        upper.append([ring_point(u, t + (math.pi - 2 * t) * j / N) for j in range(N + 1)])
        lower.append([ring_point(u, math.pi - t + (math.pi + 2 * t) * j / N) for j in range(N + 1)])
    grid("paint", upper, flip=True)
    grid("navy", lower, flip=True)
    ths = [2 * math.pi * j / (2 * N) for j in range(2 * N)]
    for u, flip in ((us[0], True), (us[-1], False)):
        _, zc, _, _ = section(u)
        fan("paint", [ring_point(u, t) for t in ths], pos(u, 0, zc), flip)


def patch(mat, side, corners, nu=14, nw=6, out=0.006, round_=0.0):
    """a decal on the fuselage side: corners (u, w) going front-top, back-top, back-bottom, front-bottom"""
    ft, bt, bb, fb = corners
    rows = []
    for i in range(nu + 1):
        s = i / nu * 2 - 1
        row = []
        for j in range(nw + 1):
            t = j / nw * 2 - 1
            s2, t2 = s * (1 - round_ * abs(t) ** 6), t * (1 - round_ * abs(s) ** 6)
            p, q = (s2 + 1) / 2, (t2 + 1) / 2
            u = (ft[0] * (1 - p) + bt[0] * p) * (1 - q) + (fb[0] * (1 - p) + bb[0] * p) * q
            w = (ft[1] * (1 - p) + bt[1] * p) * (1 - q) + (fb[1] * (1 - p) + bb[1] * p) * q
            row.append(side_point(u, w, side, out))
        rows.append(row)
    grid(mat, rows, flip=side < 0)


def band(mat, side, u0, u1, lo, hi, out=0.005):
    n = max(8, int((u1 - u0) / 0.09))
    rows = []
    for i in range(n + 1):
        u = u0 + (u1 - u0) * i / n
        rows.append([side_point(u, hi(u) + (lo(u) - hi(u)) * j / 3, side, out) for j in range(4)])
    grid(mat, rows, flip=side < 0)


def windows_and_doors():
    for side in (1, -1):
        patch("trim", side, [(2.83, 0.63), (3.39, 0.63), (3.37, 0.25), (2.57, 0.25)], out=0.004, round_=0.08)
        patch("glass", side, [(2.86, 0.60), (3.35, 0.60), (3.33, 0.28), (2.66, 0.28)], out=0.008, round_=0.1)
        patch("trim", side, [(3.42, 0.62), (4.01, 0.60), (3.99, 0.23), (3.43, 0.23)], out=0.004, round_=0.08)
        patch("glass", side, [(3.45, 0.59), (3.98, 0.57), (3.96, 0.26), (3.46, 0.26)], out=0.008, round_=0.1)
        patch("trim", side, [(4.15, 0.57), (4.74, 0.55), (4.74, 0.23), (4.15, 0.23)], out=0.004, round_=0.12)
        patch("glass", side, [(4.18, 0.54), (4.71, 0.52), (4.71, 0.26), (4.18, 0.26)], out=0.008, round_=0.14)

    def line(side, a, b, t=0.012):
        du, dw = b[0] - a[0], b[1] - a[1]
        d = math.hypot(du, dw)
        nu, nw = -dw / d * t / 2, du / d * t / 2
        patch("trim", side, [(a[0] + nu, a[1] + nw), (b[0] + nu, b[1] + nw), (b[0] - nu, b[1] - nw), (a[0] - nu, a[1] - nw)],
              nu=max(2, int(d / 0.08)), nw=1, out=0.007)

    def outline(side, pts):
        for i in range(len(pts)):
            line(side, pts[i], pts[(i + 1) % len(pts)])

    outline(1, [(4.08, 0.66), (4.86, 0.61), (4.86, -0.38), (4.04, -0.38)])  # the big rear door, left
    # front door, right, over the wing: its front edge runs up the pillar
    outline(-1, [(pillar_u(0.66) + 0.05, 0.68), (3.40, 0.66), (3.40, -0.20), (2.50, -0.18), (pillar_u(0.25) + 0.05, 0.25)])
    for side in (1, -1):
        outline(side, [(1.42, 0.20), (1.95, 0.26), (1.95, -0.10), (1.42, -0.12)])  # nose baggage / cowl access
        line(side, (0.55, -0.02), (2.10, 0.02), 0.008)  # cowl split
        line(side, (1.22, 0.29), (1.22, -0.50), 0.008)


def pillar_u(w):
    """the windshield's aft edge: parallel to the front side window's slanted front, a painted pillar ahead of it"""
    return 2.47 + (w - 0.25) * 0.68


def windshield():
    """two panes over the top with a centre post, from the cowl back to the roof; each side ends at its A-pillar.
    As a PA-32's: the side glass reaches down to the side windows' sill, the lower edge runs low along the side before it
    sweeps up over the cowl, and the corners at the pillar are rounded."""
    n, end = 24, math.pi / 2 - 0.035
    low, high = 0.26, 0.68  # the pillar's foot and head
    foot_r, head_r = 0.24, 0.32  # the rounding of the pillar's corners, as parts of the pillar and of the way in

    def side(s):
        w = low + (high - low) * s
        u = pillar_u(w)
        return u, theta_at(u, w)

    foot, head = side(0), side(1)

    def base(t):  # along the cowl, sweeping forward to the middle; it rises late, so it is curved from the side
        return 2.13 + (foot[0] - 2.13) * (1 - t) ** 2, foot[1] + (end - foot[1]) * t ** 1.7

    def header(t):  # along the roof
        return 2.93 - (2.93 - head[0]) * (1 - t) ** 2, head[1] + (end - head[1]) * t

    def corner(s):
        """how far in from the pillar the glass starts at height s: a quarter ellipse at each end"""
        for r, d in ((foot_r, s), (head_r, 1 - s)):
            if d < r:
                return r * 0.8 * (1 - math.sqrt(1 - (1 - d / r) ** 2))
        return 0.0

    def at(s, t, half, out):
        t = corner(s) + (1 - corner(s)) * t
        b, h, e = base(t), header(t), side(s)
        u, th = (b[k] * (1 - s) + h[k] * s + (1 - t) * (e[k] - foot[k] * (1 - s) - head[k] * s) for k in (0, 1))
        return ring_point(u, th if half > 0 else math.pi - th, out)

    def even(i):  # closer together at both ends, where the corners turn
        return (1 - math.cos(math.pi * i / n)) / 2

    for half in (1, -1):
        grid("glass", [[at(even(i), j / n, half, 0.009) for j in range(n + 1)] for i in range(n + 1)], flip=half > 0)
        # the rubber seal round each pane
        edge = 0.035
        for strip in (lambda i, d: (i, d), lambda i, d: (i, 1 - d), lambda i, d: (d, i), lambda i, d: (1 - d, i)):
            grid("trim", [[at(*strip(even(i), d), half, 0.011) for d in (0, edge)] for i in range(n + 1)], flip=half > 0, smooth=False)


def stripes():
    for side in (1, -1):
        band("accent", side, 0.50, 8.05, lambda u: waterline(u) + 0.018, lambda u: waterline(u) + 0.030)
        # five fine gold lines, stepped at the nose (the lowest reaches furthest forward)
        for k in range(5):
            lo = 0.048 + k * 0.027
            band("gold", side, 0.55 + k * 0.17, 8.0, lambda u: waterline(u) + lo, lambda u: waterline(u) + lo + 0.021)


def glyph(ch, w, h, s):
    """quads (metres) for one character of width w, height h, stroke s"""
    r = lambda x0, y0, x1, y1: [(x0, y1), (x1, y1), (x1, y0), (x0, y0)]
    d = lambda xt, xb, yt, yb: [(xt, yt), (xt + s, yt), (xb + s, yb), (xb, yb)]
    bar = {"top": r(0, h - s, w, h), "mid": r(0, (h - s) / 2, w, (h + s) / 2), "bot": r(0, 0, w, s),
           "lu": r(0, (h - s) / 2, s, h), "ll": r(0, 0, s, (h + s) / 2),
           "ru": r(w - s, (h - s) / 2, w, h), "rl": r(w - s, 0, w, (h + s) / 2)}
    if ch == "N":
        return [r(0, 0, s, h), r(w - s, 0, w, h), d(0, w - s, h, 0)]
    if ch == "V":
        return [d(0, (w - s) / 2, h, 0), d(w - s, (w - s) / 2, h, 0)]
    if ch == "W":
        q = (w - s) / 4
        return [d(0, q, h, 0), d(2 * q, q, h * 0.8, 0), d(2 * q, 3 * q, h * 0.8, 0), d(4 * q, 3 * q, h, 0)]
    keys = {"3": ["top", "mid", "bot", "ru", "rl"], "5": ["top", "lu", "mid", "rl", "bot"],
            "6": ["top", "lu", "ll", "mid", "rl", "bot"]}[ch]
    return [bar[k] for k in keys]


def registration(u0=4.62, w0=-0.265, lean=0.22):
    h = 0.36  # over the 12 in minimum, as painted
    s = h / 6
    widths = [h if c in "MW" else h * 2 / 3 for c in REG]
    total = sum(widths) + s * (len(REG) - 1)
    for side in (1, -1):
        x = 0.0
        for ch, cw in zip(REG, widths):
            for q in glyph(ch, cw, h, s):
                mx, my = sum(p[0] for p in q) / 4, sum(p[1] for p in q) / 4
                edge = [(px + math.copysign(0.013, px - mx), py + math.copysign(0.013, py - my)) for px, py in q]
                for mat, shape, out in (("accent", edge, 0.007), ("gold", q, 0.010)):
                    # slanted, read left to right from outside: from the nose on the left side, from the tail on the right
                    pts = []
                    for px, py in shape:
                        a = x + px + lean * py
                        u = u0 + a if side > 0 else u0 + total + lean * h - a
                        pts.append((u, w0 + py + 0.035 * (u - u0)))
                    if side < 0:
                        pts = [pts[1], pts[0], pts[3], pts[2]]
                    patch(mat, side, pts, nu=4, nw=8, out=out)
            x += cw + s
    return total


# ---- flying surfaces ----

def airfoil(t, camber, n=22):
    """closed loop of (chordwise 0..1, up) from the trailing edge over the top and back underneath"""
    xs = [(1 - math.cos(math.pi * i / n)) / 2 for i in range(n + 1)]

    def half(x):
        return 5 * t * (0.2969 * math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4)

    def cam(x):
        return camber / 0.16 * (0.8 * x - x * x) if x < 0.4 else camber / 0.36 * (0.2 + 0.8 * x - x * x)

    return [(x, cam(x) + half(x)) for x in reversed(xs)] + [(x, cam(x) - half(x)) for x in xs[1:-1]]


def loft(mat, stations, to_point, t_camber, mirror=True, caps=True):
    """stations: (span position, leading edge, chord, height, thickness, incidence)"""
    for sign in (1, -1) if mirror else (1,):
        rows = []
        for span, le, chord, z, t, inc in stations:
            row = []
            for x, y in airfoil(t, t_camber):
                row.append(to_point(sign * span, le + x * chord, z + y * chord - (x - 0.25) * chord * math.sin(inc)))
            rows.append(row)
        grid(mat, rows, close=True, flip=sign < 0)
        if caps:
            for r, fl in ((rows[0], sign > 0), (rows[-1], sign < 0)):
                c = tuple(sum(p[k] for p in r) / len(r) for k in range(3))
                fan(mat, r, c, fl)


def wing_z(x):
    return -0.43 + (abs(x) - 0.62) * math.tan(DIHEDRAL)


def wings():
    inc = math.radians(2)
    half = SPAN / 2
    tips = half - 0.58  # navy from here out
    st = [(x, U_WING, CHORD, wing_z(x), 0.15, inc) for x in (0.45, 0.62, 1.4, 2.2, 3.0, 3.8, tips)]
    loft("paint", st, lambda x, u, z: pos(u, x, z), 0.02, caps=False)
    # tip tanks: a fuller, rounded end
    tip = [(tips, 0.0, 1.0, 0.15), (half - 0.36, 0.0, 1.0, 0.15), (half - 0.30, -0.08, 1.07, 0.172), (half - 0.18, -0.09, 1.08, 0.175),
           (half - 0.07, -0.04, 1.03, 0.15), (half - 0.02, 0.05, 0.93, 0.11), (half, 0.14, 0.78, 0.035)]
    loft("navy", [(x, U_WING + dle * CHORD, k * CHORD, wing_z(x), t, inc) for x, dle, k, t in tip],
         lambda x, u, z: pos(u, x, z), 0.02)
    # the root's leading edge fillet
    for sign in (1, -1):
        rows = []
        for i in range(7):
            x = 0.55 + (1.42 - 0.55) * i / 6
            le = 2.33 + (U_WING + 0.02 - 2.33) * min(1, (x - 0.62) / 0.8) if x > 0.62 else 2.33
            z = wing_z(x) + 0.012
            rows.append([pos(U_WING + 0.14, sign * x, z + 0.075), pos(le + 0.04, sign * x, z + 0.02), pos(le, sign * x, z),
                         pos(le + 0.04, sign * x, z - 0.02), pos(U_WING + 0.14, sign * x, z - 0.04)])
        grid("paint", rows, flip=sign > 0)
    # flap and aileron gaps, on top
    def on_top(x, frac, lift=0.004):
        y = 0.02 / 0.36 * (0.2 + 0.8 * frac - frac * frac)
        y += 5 * 0.15 * (0.2969 * math.sqrt(frac) - 0.126 * frac - 0.3516 * frac ** 2 + 0.2843 * frac ** 3 - 0.1015 * frac ** 4)
        return pos(U_WING + frac * CHORD, x, wing_z(x) + y * CHORD - (frac - 0.25) * CHORD * math.sin(inc) + lift)

    for sign in (1, -1):  # a gold line inside the navy tip
        grid("gold", [[on_top(sign * (SPAN / 2 - 0.64 + d), max(0.004, i / 16), 0.003) for d in (0, 0.035)] for i in range(17)], flip=sign < 0)
    for sign in (1, -1):
        for a, b, hinge in ((0.68, 2.88, 0.76), (2.92, 4.54, 0.78)):
            grid("trim", [[on_top(sign * (a + (b - a) * i / 10), hinge + d) for d in (0, 0.006)] for i in range(11)], flip=sign > 0, smooth=False)
            for x in (a, b):
                grid("trim", [[on_top(sign * (x + d), hinge + (0.99 - hinge) * i / 5) for d in (0, 0.01)] for i in range(6)], flip=False, smooth=False)


def tail():
    u0, chord = 7.70, 0.76
    zs = 0.35
    st = [(x, u0, chord, zs, 0.10, 0) for x in (0.02, 0.7, STAB_HALF - 0.22)]
    st += [(STAB_HALF - 0.10, u0 + 0.02, chord - 0.05, zs, 0.10, 0), (STAB_HALF - 0.025, u0 + 0.08, chord - 0.16, zs, 0.085, 0),
           (STAB_HALF, u0 + 0.18, chord - 0.36, zs, 0.03, 0)]
    loft("paint", st, lambda x, u, z: pos(u, x, z), 0.0)
    for sign in (1, -1):  # anti-servo tab line
        grid("trim", [[pos(u0 + chord * 0.74 + d, sign * (0.1 + 1.55 * i / 8), zs + 0.037) for d in (0, 0.012)] for i in range(9)], flip=sign > 0, smooth=False)

    # fin and rudder, lofted upwards: (w, u of leading edge, u of trailing edge, thickness)
    fin = [(0.42, 6.93, 8.27, 0.08), (0.62, 7.12, 8.28, 0.085), (0.90, 7.33, 8.32, 0.09), (1.45, 7.73, 8.39, 0.09),
           (1.78, 7.98, 8.43, 0.09), (1.84, 8.04, 8.44, 0.075), (1.87, 8.14, 8.40, 0.04)]
    cut = 1.30  # white below, navy above
    low = [r for r in fin if r[0] < cut] + [(cut, *catmull(fin, cut))]
    high = [low[-1]] + [r for r in fin if r[0] > cut]
    for mat, part, end, fl in (("paint", low, 0, False), ("navy", high, -1, True)):
        rows = [[pos(le + x * (te - le), y * (te - le), w) for x, y in airfoil(t, 0)] for w, le, te, t in part]
        grid(mat, rows, close=True, flip=True)
        fan(mat, rows[end], tuple(sum(p[k] for p in rows[end]) / len(rows[end]) for k in range(3)), fl)
    # dorsal fairing ahead of the fin
    dorsal = [(6.35, 0.625), (6.75, 0.70), (7.05, 0.80), (7.42, 1.00)]
    for sign in (1, -1):
        grid("paint", [[pos(u, sign * (0.004 + 0.03 * (u - 6.35)), 0.50), pos(u + 0.02, sign * 0.004, top)] for u, top in dorsal], flip=sign < 0)
    # fin stripe and rudder hinge
    def fin_surface(w, frac, sign, out=0.006):
        le, te, t = catmull(fin, w)
        y = 5 * t * (0.2969 * math.sqrt(frac) - 0.126 * frac - 0.3516 * frac ** 2 + 0.2843 * frac ** 3 - 0.1015 * frac ** 4)
        return pos(le + frac * (te - le), sign * (y * (te - le) + out), w)

    def fin_line(mat, sign, w, height, start, out=0.006):
        grid(mat, [[fin_surface(w + height * j, start + (0.998 - start) * i / 12, sign, out) for j in (0, 1)] for i in range(13)], flip=sign > 0)

    for sign in (1, -1):
        fin_line("accent", sign, 1.272, 0.012, 0.002)
        for k in range(4):  # stepped at the front, the top line the longest
            fin_line("gold", sign, 1.228 - k * 0.028, 0.022, 0.03 + 0.14 * k)
        for k in range(5):  # the skin's stiffening ribs
            fin_line("rib", sign, 0.66 + k * 0.095, 0.012, 0.08, 0.004)
        grid("trim", [[fin_surface(0.55 + 1.25 * i / 10, 0.66 + d, sign, 0.004) for d in (0, 0.012)] for i in range(11)], flip=sign > 0, smooth=False)


# ---- round things ----

def lathe(mat, axis_point, axis, profile, n=24, flip=False):
    """profile: (along, radius); axis 'x' or 'y' (Blender)"""
    rows = []
    for along, r in profile:
        row = []
        for j in range(n):
            a = 2 * math.pi * j / n
            c, s = r * math.cos(a), r * math.sin(a)
            x, y, z = axis_point
            row.append((x + along, y + c, z + s) if axis == "x" else (x + c, y + along, z + s))
        rows.append(row)
    grid(mat, rows, close=True, flip=flip)


def rod(mat, a, b, r, n=10):
    from mathutils import Vector

    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    s = d.orthogonal().normalized()
    t = d.cross(s)
    rows = [[tuple(p + (s * math.cos(2 * math.pi * j / n) + t * math.sin(2 * math.pi * j / n)) * r) for j in range(n)] for p in (a, b)]
    grid(mat, rows, close=True, flip=True)


def spinner_and_prop():
    lathe("paint", pos(0, 0, 0), "y", [(0.0, 0.004), (0.02, 0.05), (0.07, 0.10), (0.16, 0.15), (0.28, 0.185), (0.40, 0.19), (0.43, 0.185)], 32, flip=True)
    lathe("trim", pos(0, 0, 0), "y", [(0.42, 0.20), (0.50, 0.02)], 32, flip=True)
    hub = 0.27
    for k, a0 in enumerate((math.radians(28), math.radians(208))):
        sections = [(0.14, 0.08, 0.030, 55), (0.24, 0.11, 0.022, 47), (0.42, 0.165, 0.016, 36), (0.65, 0.16, 0.012, 26),
                    (0.85, 0.135, 0.009, 20), (PROP_R - 0.11, 0.115, 0.008, 18), (PROP_R - 0.11, 0.115, 0.008, 18),
                    (PROP_R - 0.03, 0.085, 0.006, 17), (PROP_R, 0.03, 0.003, 17)]
        rows = []
        for r, c, th, pitch in sections:
            p = math.radians(pitch)
            row = []
            for j in range(12):
                q = 2 * math.pi * j / 12
                along, thick = math.cos(q) * c / 2, math.sin(q) * th
                # chord lies in the disc, turned by the blade angle toward the flight direction (-Y)
                tang = along * math.cos(p) - thick * math.sin(p)
                fwd = along * math.sin(p) + thick * math.cos(p)
                rad = (math.cos(a0), math.sin(a0))
                tan = (-math.sin(a0), math.cos(a0))
                row.append(pos(hub - fwd, rad[0] * r + tan[0] * tang, rad[1] * r + tan[1] * tang))
            rows.append(row)
        grid("blade", rows, close=True)
        fan("blade", rows[-1], pos(hub, math.cos(a0) * PROP_R, math.sin(a0) * PROP_R))


def cowl_details():
    def disc(mat, x, w, rx, rz, u=0.415, n=24):
        ring = [pos(u + 0.004, x + rx * math.cos(2 * math.pi * j / n), w + rz * math.sin(2 * math.pi * j / n)) for j in range(n)]
        fan(mat, ring, pos(u - 0.004, x, w))

    for s in (1, -1):
        disc("metal", s * 0.215, 0.01, 0.105, 0.078, 0.416)
        disc("dark", s * 0.215, 0.01, 0.092, 0.064, 0.408)
    disc("dark", 0, -0.17, 0.085, 0.035, 0.41)
    rod("metal", pos(0.92, -0.20, -0.45), pos(1.05, -0.20, -0.60), 0.035)  # exhaust
    rod("dark", pos(0.45, 0, -0.29), pos(0.52, 0, -0.29), 0.04)  # landing light
    # beacon on the fin, antennas
    lathe("red", pos(8.22, 0, 1.885), "y", [(-0.04, 0.004), (0.0, 0.035), (0.04, 0.004)], 12, flip=True)
    for u, w, length in ((4.6, 0.75, 0.40), (5.6, 0.67, 0.40), (6.45, 0.60, 0.30)):
        rod("paint", pos(u, 0, w), pos(u + length * 0.66, 0, w + length * 0.75), 0.007, 6)
    rod("metal", pos(8.40, 0, 1.82), pos(8.68, 0, 1.80), 0.004, 5)
    for s, mat in ((1, "red"), (-1, "green")):  # position lights on the tips
        lathe(mat, pos(U_WING + 0.25, s * (SPAN / 2 - 0.015), wing_z(SPAN / 2)), "y", [(-0.06, 0.003), (-0.02, 0.028), (0.06, 0.004)], 10, flip=True)


# ---- gear: built after the airframe is pitched, so the wheels stand on the floor ----

def pitched(u, x, w):
    """where a fuselage-frame point ends up once the airframe is pitched and put on its main wheels"""
    y, z = u - U_MAIN, w - AXLE_W
    c, s = math.cos(PITCH), math.sin(PITCH)
    return (x, y * c + z * s, z * c - y * s + R_MAIN)


AXLE_W = -0.80


def wheel(x, y, z, r, width):
    hw = width / 2
    tyre = [(-hw * 0.6, r * 0.55), (-hw, r * 0.72), (-hw * 0.95, r * 0.9), (-hw * 0.55, r), (hw * 0.55, r), (hw * 0.95, r * 0.9), (hw, r * 0.72), (hw * 0.6, r * 0.55)]
    lathe("rubber", (x, y, z), "x", tyre, 28)
    lathe("metal", (x, y, z), "x", [(-hw * 0.65, 0.005), (-hw * 0.7, r * 0.3), (-hw * 0.5, r * 0.58), (hw * 0.5, r * 0.58), (hw * 0.7, r * 0.3), (hw * 0.65, 0.005)], 20)


def gear():
    for s in (1, -1):
        x = s * TREAD / 2
        wheel(x, 0, R_MAIN, R_MAIN, 0.17)
        top = pitched(U_MAIN, s * TREAD / 2, wing_z(TREAD / 2) - 0.04)
        mid = (x - s * 0.02, top[1], R_MAIN + 0.30)
        rod("paint", top, mid, 0.062)
        rod("metal", mid, (x - s * 0.12, 0, R_MAIN + 0.10), 0.032)
        rod("metal", (x - s * 0.12, 0, R_MAIN + 0.10), (x - s * 0.06, 0, R_MAIN), 0.028)
    top = pitched(1.02, 0, -0.44)
    yn = pitched(U_NOSE, 0, AXLE_W)[1]
    wheel(0, yn, R_NOSE, R_NOSE, 0.13)
    rod("paint", top, (0, yn - 0.05, R_NOSE + 0.34), 0.05)
    rod("metal", (0, yn - 0.05, R_NOSE + 0.34), (0, yn, R_NOSE + 0.16), 0.034)
    for s in (1, -1):
        rod("metal", (s * 0.085, yn - 0.03, R_NOSE + 0.20), (s * 0.085, yn, R_NOSE), 0.016, 8)


def pitch_airframe():
    c, s = math.cos(PITCH), math.sin(PITCH)
    for bm in parts.values():
        for v in bm.verts:
            y, z = v.co.y, v.co.z - AXLE_W
            v.co.y, v.co.z = y * c + z * s, z * c - y * s + R_MAIN


def shadow(col):
    """a soft contact shadow on the floor, drawn from the plan view"""
    res = 256
    sx, sy = 11.0, 10.0
    cy = 0.6
    X, Y = np.meshgrid((np.arange(res) + 0.5) / res * sx - sx / 2, (np.arange(res) + 0.5) / res * sy - sy / 2 + cy)

    def soft(x0, y0, rx, ry, k, p=2.0):
        d = (np.abs((X - x0) / rx) ** p + np.abs((Y - y0) / ry) ** p) ** (1 / p)
        return k * np.clip((1.45 - d) / 0.9, 0, 1)

    a = soft(0, -0.1, 0.62, 2.9, 0.50)
    a = np.maximum(a, soft(0, 2.9, 0.3, 1.6, 0.35))
    a = np.maximum(a, soft(0, -0.05, 4.9, 0.78, 0.32, 6))
    a = np.maximum(a, soft(0, 4.6, 1.9, 0.40, 0.22, 6))
    for x, y in ((TREAD / 2, 0), (-TREAD / 2, 0), (0, pitched(U_NOSE, 0, AXLE_W)[1])):
        a = np.maximum(a, soft(x, y + 0.02, 0.17, 0.32, 0.85))
    img = bpy.data.images.new("plane-shadow", res, res, alpha=True)
    px = np.zeros((res, res, 4), np.float32)
    px[..., 3] = a
    img.pixels.foreach_set(px.ravel())
    img.file_format = "PNG"
    img.pack()
    m = bpy.data.materials.new("shadow")
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Roughness"].default_value = 1
    nt.links.new(t.outputs["Alpha"], b.inputs["Alpha"])
    m.surface_render_method = "BLENDED"
    me = bpy.data.meshes.new("shadow")
    v = [(-sx / 2, cy - sy / 2, 0.004), (sx / 2, cy - sy / 2, 0.004), (sx / 2, cy + sy / 2, 0.004), (-sx / 2, cy + sy / 2, 0.004)]
    me.from_pydata(v, [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for i, c in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        uv.data[i].uv = c
    me.materials.append(m)
    col.objects.link(bpy.data.objects.new("shadow", me))


def build():
    col = col_reset()
    mats = {
        "paint": material("paint", (232, 232, 230), 0.3),
        "navy": material("navy", (22, 40, 74), 0.25),
        "gold": material("gold", (166, 124, 66), 0.35, 0.35),
        "accent": material("accent", (176, 36, 34), 0.3),
        "rib": material("rib", (178, 180, 182), 0.4),
        "glass": material("glass", (22, 30, 38), 0.06, 0.45),
        "trim": material("trim", (96, 100, 108), 0.55),
        "dark": material("dark", (14, 14, 14), 0.8),
        "blade": material("blade", (150, 152, 156), 0.35, 0.8),
        "metal": material("metal", (190, 192, 196), 0.28, 0.9),
        "rubber": material("rubber", (20, 20, 21), 0.85),
        "red": material("red", (170, 24, 20), 0.25),
        "green": material("green", (20, 140, 70), 0.25),
    }
    parts.clear()
    fuselage()
    windows_and_doors()
    windshield()
    stripes()
    reg = registration()
    wings()
    tail()
    spinner_and_prop()
    cowl_details()
    pitch_airframe()
    gear()
    for name, bm in parts.items():
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mats[name])
        me.set_sharp_from_angle(angle=math.radians(40))
        col.objects.link(bpy.data.objects.new(f"plane-{name}", me))
    parts.clear()
    shadow(col)
    return col, reg


def stats(col):
    lo, hi, tris = [1e9] * 3, [-1e9] * 3, 0
    for o in col.objects:
        if o.name == "shadow":
            continue
        tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
        for v in o.data.vertices:
            for k in range(3):
                lo[k], hi[k] = min(lo[k], v.co[k]), max(hi[k], v.co[k])
    return {"tris": tris, "span": round(hi[0] - lo[0], 3), "length": round(hi[1] - lo[1], 3), "height": round(hi[2] - lo[2], 3), "floor": round(lo[2], 3)}


col, reg_len = build()
result = {**stats(col), "registration_m": round(reg_len, 3)}
if globals().get("SHARE"):
    sc = scene()
    layer = sc.view_layers[0]
    out = f"{SHARE}/export/models/pa32.raw.glb"  # noqa: F821
    with bpy.context.temp_override(scene=sc, view_layer=layer):
        layer.update()
        for o in sc.objects:
            o.select_set(o.name in col.objects, view_layer=layer)
        bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, use_active_scene=True, export_apply=True,
                                  export_yup=True, export_animations=False)
    if globals().get("SAVE"):  # this scene only; the open file is left as it is
        bpy.data.libraries.write(f"{SHARE}/source/{ASSET}-scene.blend", {sc})  # noqa: F821
