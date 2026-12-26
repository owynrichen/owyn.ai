"""Synthetic self-test of realism.py (no photos): `python tools/likeness/realism_test.py` in the realism env."""
import os, tempfile
import cv2
import numpy as np
import realism as R

rng = np.random.default_rng(1)
MM, N = 0.089, 900


def strands(n, angle, length=70, bg=150, spread=.25):
    im = np.full((N, N), bg, np.uint8)
    for x, y, a, c in zip(rng.integers(0, N, n), rng.integers(0, N, n), rng.normal(angle, spread, n), rng.integers(40, 140, n)):
        cv2.line(im, (int(x), int(y)), (int(x + length * np.cos(a)), int(y + length * np.sin(a))), int(c), 2, cv2.LINE_AA)
    return cv2.cvtColor(im, cv2.COLOR_GRAY2RGB)


def test_coherence():
    m = np.ones((N, N), bool)
    L = lambda im: R.lab(R.to_lin(im))[..., 0]
    speck = np.repeat(np.repeat(rng.integers(60, 140, (N // 3, N // 3), dtype=np.uint8), 3, 0), 3, 1)
    s, d = R.coherence(L(strands(9000, 1.2)), m, MM), R.coherence(L(cv2.cvtColor(speck, cv2.COLOR_GRAY2RGB)), m, MM)
    print("coherence strands", round(s, 2), "speckle", round(d, 2))
    assert s > .6 and d < .35


def test_edge():
    yy, xx = np.mgrid[0:N, 0:N]
    p = np.clip((yy * MM - 30) / 8, 0, 1)                       # 8 mm ramp
    cell = lambda k: np.repeat(np.repeat(rng.random((N // k + 1, N // k + 1)), k, 0), k, 1)[:N, :N]
    dither = cell(2) < p
    strand = np.zeros((N, N), np.uint8)
    for x, y in zip(rng.integers(0, N, 40000), rng.integers(-60, N, 40000)):
        if rng.random() < p[max(y, 0), x]:
            cv2.line(strand, (int(x), int(y)), (int(x + 12), int(y + 60)), 1, 2)
    teeth = yy * MM > 30 + 4 * np.abs(((xx * MM) % 12) / 6 - 1)
    v = {"mmPx": MM}
    a, b, c = R.edge_quality(dither, v), R.edge_quality(strand > 0, v), R.edge_quality(teeth, v)
    print("edge dither", a, "\n     strands", b, "\n     teeth", c)
    assert a["edgeSpecks"] > 3 * max(b["edgeSpecks"], 1) and c["edgeJagMm"] > .6 > a["edgeJagMm"] and 4 < a["edgeWidthMm"] < 9
    # the step from the moustache down to the cheek edge at the mouth corner is no tooth; teeth on the cheek still are
    lm = [None] * 292
    lm[61] = [int(.3 * N), N // 2]
    step = yy * MM > np.where(xx < .32 * N, 15, 30)
    s0, s1 = R.edge_quality(step, v)["edgeJagMm"], R.edge_quality(step, {**v, "lm": lm})["edgeJagMm"]
    assert s0 > 1.5 > .2 > s1, (s0, s1)
    assert R.edge_quality(teeth, {**v, "lm": lm})["edgeJagMm"] > .6


def test_parallax():
    d = tempfile.mkdtemp()
    f = lambda n, im: (cv2.imwrite(os.path.join(d, n), im), os.path.join(d, n))[1]
    tex = cv2.GaussianBlur(strands(9000, 1.2), (0, 0), 1)
    bald = f("bald.png", np.full((N, N, 3), 235, np.uint8))
    for h in (0.0, 4.0):
        unit = 1.17                                           # px per mm of height at 6 deg
        P = {"x": {"mmPx": MM, "a": {"clayhair": f("a.png", tex), "claybald": bald}, "b": {"clayhair": f(f"b{h}.png", cv2.warpAffine(tex, np.float32([[1, 0, 5 + unit * h], [0, 1, 0]]), (N, N), borderMode=cv2.BORDER_REPLICATE))},
                   "points": [[[x, y], [x + 5, y], [x, y], [x + 5 + unit, y]] for x in range(100, 801, 100) for y in range(100, 801, 100)]}}
        r = R.measure_parallax(P)
        print("parallax true", h, "->", r)
        assert abs(r["parallax.heightMm"] - h) < .9


def test_bands():
    m = np.ones((N, N), bool)
    n = rng.normal(0, 1, (N, N)).astype(np.float32)
    lo = cv2.GaussianBlur(n, (0, 0), 1.0 / MM)
    a, b = R.bands(50 + 5 * n, m, MM), R.bands(50 + 5 * lo, m, MM)
    print("bands white", a, "\n      blurred 1 mm", b)
    assert b["fine"] / a["fine"] < .1 < b["blotch"] / a["blotch"]


def test_patches():
    """Skin-like noise passes; flat patches, 2.3 mm chroma blocks and skin colour on the lips are each caught."""
    d = tempfile.mkdtemp()
    ring = lambda ids, cx, cy, rx, ry: {i: (cx + rx * np.cos(a), cy + ry * np.sin(a)) for i, a in zip(ids, np.linspace(np.pi, 3 * np.pi, len(ids), False))}

    def view(name, mm, pts, damage, border=None):
        lm = [None] * 478
        for i, (x, y) in pts.items():
            lm[i] = [float(x / mm + N / 2), float(y / mm + N / 2)]
        yy, xx = np.mgrid[0:N, 0:N]
        n = lambda sig, amp: (lambda g: amp * g / g.std())(cv2.GaussianBlur(rng.normal(size=(N, N)).astype(np.float32), (0, 0), sig / mm))
        im = np.array([188, 142, 122]) + n(.25, 5)[..., None] + np.stack([n(.25, .7) for _ in range(3)], -1)
        if name == "mouth" and damage != "bare" and not border:
            lip = cv2.fillPoly(np.zeros((N, N), np.uint8), [np.round([lm[i] for i in R.LIPS_OUT]).astype(np.int32)], 1) > 0
            im[lip] += [-25, -40, -25]
        cell = (yy * mm // 2.3).astype(int), (xx * mm // 2.3).astype(int)
        if damage == "flat":
            im[(cell[0] // 3 + cell[1] // 3) % 2 == 0] = [188, 142, 122]
        if damage == "chroma":
            r = rng.normal(0, 7, (80, 80, 1)) * [1, -.6, .5]
            im += r[cell]
        f = lambda k, a: (cv2.imwrite(os.path.join(d, f"{name}-{k}.png"), np.clip(a, 0, 255).astype(np.uint8)[..., ::-1]), os.path.join(d, f"{name}-{k}.png"))[1]
        if border:
            over = 3.5 if damage == "strip" else 0                                # beard over the lower lip's edge
            low = cv2.fillPoly(np.zeros((N, N), np.uint8), [np.round([[x / mm + N / 2, y / mm + N / 2] for x, y in border.values()]).astype(np.int32)], 1)
            im = np.array([188, 142, 122]) + n(.25, 5)[..., None]
            im[(low > 0) & ~((yy - N / 2) * mm > 8 - over)] += [-25, -40, -25]
            return {"mmPx": mm, "lm": lm, "lipBorder": {str(i): [float(x / mm + N / 2), float(y / mm + N / 2)] for i, (x, y) in border.items()},
                    "files": {"albedo": f("a", im), "normal": f("n", np.full((N, N, 3), 250.0))}}
        return {"mmPx": mm, "lm": lm, "files": {"albedo": f("a", im), "normal": f("n", np.full((N, N, 3), 250.0))}}
    eyes = {**ring(R.EYE["R"], -32, 0, 15, 6), **ring(R.EYE["L"], 32, 0, 15, 6), 50: (-35, 38), 280: (35, 38)}
    for ids, x in zip(R.BROWS, (-32, 32)):
        eyes |= ring(ids, x, -20, 18, 3)
    mouth = {**ring(R.LIPS_OUT, 0, 0, 24, 8), **ring(R.LIPS_IN, 0, 0, 20, .5), 2: (0, -20)}
    r = {k: R.measure_patches(view("eyes", .144, eyes, k), view("mouth", .1, mouth, k)) for k in ("clean", "flat", "chroma", "bare")}
    for k, v in r.items():
        print("patches", k, {q: round(v[q], 2) for q in v if q.split(".")[1] in ("block", "chroma", "outlier", "bare")})
    for q in ("periocular", "perioral"):
        assert r["clean"][f"{q}.block"] < .02 and r["clean"][f"{q}.outlier"] < .02 and r["flat"][f"{q}.block"] > .1
        assert r["chroma"][f"{q}.chroma"] > 2 * r["clean"][f"{q}.chroma"]
    assert r["clean"]["lips.bare"] < .05 and r["bare"]["lips.bare"] > .8
    # landmarks 3 mm too low: the head's own border finds the lips clean, and still sees beard over their edge
    low = {**mouth, **{i: (x, y + 3 * (y > 0)) for i, (x, y) in ring(R.LIPS_OUT, 0, 0, 24, 8).items()}}
    border = ring(R.LIPS_OUT, 0, 0, 24, 8)
    e = view("eyes", .144, eyes, "clean")
    off, strip = (R.measure_patches(e, view("mouth", .1, low, k, border))["lips.bare"] for k in ("clean", "strip"))
    print("lips by their own border: clean %.3f, beard over the edge %.3f" % (off, strip))
    assert off < .02 and strip > .1


def test_detail():
    """Folds and spots on a skin against the same strength spread evenly, and against other folds."""
    n, mm = 700, R.DETAIL_MM
    yy, xx = np.mgrid[0:n, 0:n]
    G = lambda x, s: cv2.GaussianBlur(x.astype(np.float32), (0, 0), s / mm)
    unit = lambda x: x / x.std()
    grain = lambda: .02 * unit(G(rng.normal(size=(n, n)), .3))

    def folds():
        a = np.zeros((n, n), np.float32)
        for x, y, t in zip(rng.uniform(80, n - 80, 45), rng.uniform(80, 420, 45), rng.uniform(-.5, .5, 45)):
            cv2.line(a, (int(x), int(y)), (int(x + 70 * np.cos(t)), int(y + 70 * np.sin(t))), -1, 4, cv2.LINE_AA)
        return .5 * G(a, .3)
    reg = {"eye": (yy > 80) & (yy < 420) & (xx > 80) & (xx < n - 80), "cheek": yy > 500}
    lines = folds()
    skin = lines + grain()
    again = np.roll(lines, (4, -5), (0, 1)) + grain()
    even = np.where(yy < 450, 2.5, 1) * grain()
    a, b = R.skin_detail(skin, reg)["eye"], R.skin_detail(even, reg)["eye"]
    m = {k: R.same_structure(skin, v, reg)["eye"] for k, v in {"moved": again, "other": folds() + grain(), "even": even}.items()}
    print("detail folds", {k: round(v, 2) for k, v in a.items()}, "\n       even", {k: round(v, 2) for k, v in b.items()}, "\n       match", {k: round(v, 2) for k, v in m.items()})
    assert a["spread"] > 1.4 * b["spread"] and b["pore"] > 2 and m["moved"] > .7 > .45 > max(m["other"], m["even"])


def test_photo_profile():
    """A Display P3 photo comes out in sRGB: the same colour, so larger numbers for a saturated red."""
    import os, tempfile
    from PIL import Image
    from photo import open_rgb
    icc = "/System/Library/ColorSync/Profiles/Display P3.icc"
    d = tempfile.mkdtemp()
    im = Image.new("RGB", (4, 4), (180, 120, 100))
    im.save(f"{d}/plain.png")
    assert open_rgb(f"{d}/plain.png").getpixel((1, 1)) == (180, 120, 100)
    if not os.path.exists(icc):
        return print("no Display P3 profile here: skipped")
    im.save(f"{d}/p3.png", icc_profile=open(icc, "rb").read())
    out = open_rgb(f"{d}/p3.png")
    r, g, b = out.getpixel((1, 1))
    print("P3 180,120,100 ->", r, g, b)
    assert r > 184 and g < 120 and b < 99 and "icc_profile" not in out.info


def test_pose_outliers():
    """A few landmarks on the wrong surface don't tilt the head."""
    import mp
    rng = np.random.default_rng(3)
    O = np.c_[rng.uniform(-.07, .07, 32), rng.uniform(-.08, .08, 32), rng.uniform(.03, .1, 32)]
    K = np.array([[1500., 0, 384], [0, 1500, 384], [0, 0, 1]])
    rv, tv = np.array([3.0, .1, -.2]), np.array([.01, .02, .5])
    I = cv2.projectPoints(O, rv, tv, K, None)[0].reshape(-1, 2) + rng.normal(0, .5, (32, 2))
    bad = O.copy()
    bad[:5] += rng.uniform(.02, .05, (5, 3))
    turn = lambda r: np.degrees(np.linalg.norm(cv2.Rodrigues(cv2.Rodrigues(r)[0].T @ cv2.Rodrigues(rv)[0])[0]))
    plain = cv2.solvePnP(bad, I, K, None, flags=cv2.SOLVEPNP_ITERATIVE)[1]
    robust, _, _, w = mp.solve_pose(bad, I, K)
    print("pose with 5 of 32 points wrong: plain", round(turn(plain), 2), "deg off, robust", round(turn(robust), 2))
    assert turn(robust) < .3 < turn(plain) and w[:5].max() < .1 < w[5:].min()


def test_far_side():
    """A render whose eye corners fall just on the other side of the 25 deg rule still shows its photo's cheek."""
    lm = np.full((478, 2), 200.0)
    lm[168], lm[33], lm[263] = (200, 150), (160, 150), (225.5, 150)
    near = lm.copy()
    near[263] = (224.5, 150)
    assert R.far_side(lm) is None and R.far_side(near) == 1
    lm[50], lm[280] = (150, 220), (206, 220)   # the far cheek almost in line with the nose
    both, one = (int(R.masks(lm, (400, 400), far=f)["cheek"].sum()) for f in (None, 1))
    assert both > 1.8 * one > 0
    assert R.masks(lm, (400, 400), far=-1)["nose"].any()   # the middle of the face has no far side


if __name__ == "__main__":
    for k, t in list(globals().items()):
        if k.startswith("test_"):
            t()
    print("ok")
