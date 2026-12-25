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

    def view(name, mm, pts, damage):
        lm = [None] * 478
        for i, (x, y) in pts.items():
            lm[i] = [float(x / mm + N / 2), float(y / mm + N / 2)]
        yy, xx = np.mgrid[0:N, 0:N]
        n = lambda sig, amp: (lambda g: amp * g / g.std())(cv2.GaussianBlur(rng.normal(size=(N, N)).astype(np.float32), (0, 0), sig / mm))
        im = np.array([188, 142, 122]) + n(.25, 5)[..., None] + np.stack([n(.25, .7) for _ in range(3)], -1)
        if name == "mouth" and damage != "bare":
            lip = cv2.fillPoly(np.zeros((N, N), np.uint8), [np.round([lm[i] for i in R.LIPS_OUT]).astype(np.int32)], 1) > 0
            im[lip] += [-25, -40, -25]
        cell = (yy * mm // 2.3).astype(int), (xx * mm // 2.3).astype(int)
        if damage == "flat":
            im[(cell[0] // 3 + cell[1] // 3) % 2 == 0] = [188, 142, 122]
        if damage == "chroma":
            r = rng.normal(0, 7, (80, 80, 1)) * [1, -.6, .5]
            im += r[cell]
        f = lambda k, a: (cv2.imwrite(os.path.join(d, f"{name}-{k}.png"), np.clip(a, 0, 255).astype(np.uint8)[..., ::-1]), os.path.join(d, f"{name}-{k}.png"))[1]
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


if __name__ == "__main__":
    for k, t in list(globals().items()):
        if k.startswith("test_"):
            t()
    print("ok")
