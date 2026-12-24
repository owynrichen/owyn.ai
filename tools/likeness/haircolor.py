"""Hair and beard colour per region, and where the grey is (owyn-9ah.80; docs/art/likeness-tests.md § Hair colour).
Offline (MediaPipe Face Landmarker + Selfie Multiclass segmenter). Prints and writes numbers only, never an image.

  python haircolor.py <run dir> <out.json> <face_landmarker.task> <selfie_multiclass.tflite> <group>=<path>[,<path>...] ...

<run dir>: a likeness run (tools/likeness/run.ts); its work/pnp-in.json has the head's 3D landmarks. Each group (photos,
one video, renders of our head) is a folder glob, an image or a video (sampled at even steps).

Every image is warped by its landmarks onto the head unrolled around its vertical axis (the coordinates src/hairlook.ts
uses: u = azimuth x 75 mm, v = height above the eyes), in 2 mm cells. Light is taken out by dividing each cell by the
bare cheek and forehead skin of the same image and multiplying with SKIN, so photos, videos and renders compare.
Per region: `rgb` linear reflectance of the hair (the darker half of its pixels), `sat` 1 - blue/red (falls with grey
hair), `L` of the mean, `cover` the share of pixels clearly darker or greyer than skin.
"""
import glob, json, os, sys
import numpy as np
import cv2

SKIN = np.array([0.50, 0.29, 0.205])   # linear, fair skin; only a common scale
R, CELL, U, V0, V1 = 75.0, 2.0, 124, 90, -130   # mm
# u is signed: + = Owyn's left. Mirrored regions are measured per side.
REGIONS = {
    "temple": (60, 86, 2, 34), "sideburn": (74, 96, -34, -6), "cheek": (50, 76, -78, -52), "jaw": (36, 66, -100, -78),
    "moustache": (5, 24, -62, -53), "goatee": (16, 30, -96, -70), "chin": (0, 13, -108, -92),
}


def lin(a):
    c = a.astype(np.float32) / 255
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)


def Lstar(y):
    y = np.asarray(y, float)
    return np.where(y > .008856, 116 * np.cbrt(np.maximum(y, 1e-9)) - 16, 903.3 * y)


def clean(M, photos):
    """Drops model landmarks that were found on the wrong part of the head (3/4 renders: the far jaw): compared with the
    photos' own landmarks, left and right averaged, after a 2D similarity fit. Dropped jaw points come from their mirror."""
    M = [m and list(m) for m in M]
    ph = max((p for p in photos.values()), key=lambda p: -abs(np.hypot(*np.subtract(p["lm"][234], p["lm"][1])) - np.hypot(*np.subtract(p["lm"][454], p["lm"][1]))))
    Q = np.array(ph["lm"][:468], float) * [1, -1]
    ok = np.array([i for i in range(468) if M[i]])
    P = np.array([M[i][:2] for i in ok])
    keep = np.ones(len(ok), bool)
    for _ in range(6):
        A = np.c_[Q[ok], np.ones(len(ok))]
        T = np.linalg.lstsq(A[keep], P[keep], rcond=None)[0]
        r = np.linalg.norm(A @ T - P, axis=1)
        keep = r < max(.007, 2 * np.median(r))
    bad = {int(i) for i in ok[~keep]}
    pairs = [(172, 397), (132, 361), (58, 288), (93, 323), (234, 454), (136, 365), (150, 379), (149, 378), (176, 400), (148, 377), (127, 356)]
    for a, b in [*pairs, *[(b, a) for a, b in pairs]]:
        if (a in bad or not M[a]) and M[b] and b not in bad:
            M[a] = [-M[b][0], M[b][1], M[b][2]]
            bad.discard(a)
    for i in bad:
        M[i] = None
    print(f"landmarks: {len(ok)} on the head, {len(bad)} dropped")
    return M


LUM = np.array([.2126, .7152, .0722])


class Rig:
    def __init__(self, run, task, seg):
        from hair import models
        J = json.load(open(os.path.join(run, "work/pnp-in.json")))
        M = clean(J["model"], J["photos"])
        ok = [i for i in range(468) if M[i]]
        P = np.array([M[i] for i in ok]) * 1000
        E = P[[ok.index(i) for i in (33, 133, 362, 263)]]
        self.eyeY = float(E[:, 1].mean())
        self.z0 = float(E[:, 2].mean()) - 69   # the head's axis: 69 mm behind the eyes' corners
        uv = np.stack([R * np.arctan2(P[:, 0], P[:, 2] - self.z0), P[:, 1] - self.eyeY], -1)
        self.ok, self.uv = ok, uv
        self.lm = {i: uv[k] for k, i in enumerate(ok)}
        self.det, self.sg = models(task, seg)
        self.W, self.H = int(2 * U / CELL), int((V0 - V1) / CELL)
        self.px = 4   # samples per cell and axis
        s = self.px / CELL
        self.dst = np.stack([(uv[:, 0] + U) * s, (V0 - uv[:, 1]) * s], -1).astype(np.float32)
        w, h = self.W * self.px, self.H * self.px
        sub = cv2.Subdiv2D((-10, -10, w + 20, h + 20))
        idx = {}
        for k, p in enumerate(self.dst):
            if -9 < p[0] < w + 9 and -9 < p[1] < h + 9:
                sub.insert((float(p[0]), float(p[1])))
                idx[(round(float(p[0]), 2), round(float(p[1]), 2))] = k
        self.tris = []
        for t in sub.getTriangleList():
            k = [idx.get((round(float(t[2 * i]), 2), round(float(t[2 * i + 1]), 2))) for i in range(3)]
            if None not in k:
                self.tris.append(k)
        self.w, self.h = w, h

    def warp(self, rgb):
        """linear RGB on the unrolled head + validity; None without a face."""
        import mediapipe as mp
        a = np.ascontiguousarray(rgb)
        r = self.det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=a))
        if not r.face_landmarks:
            return None
        h, w = a.shape[:2]
        F = r.face_landmarks[0]
        Q = np.array([[F[i].x * w, F[i].y * h, F[i].z * w] for i in self.ok])
        jaw_open = abs(F[13].y - F[14].y) * h / (np.linalg.norm([(F[263].x - F[33].x) * w, (F[263].y - F[33].y) * h]) + 1e-6)
        mx, my = np.full((self.h, self.w), -1, np.float32), np.full((self.h, self.w), -1, np.float32)
        for t in self.tris:
            q = Q[t]
            n = np.cross(q[1] - q[0], q[2] - q[0])
            d = self.dst[t]
            o = np.cross(np.append(d[1] - d[0], 0), np.append(d[2] - d[0], 0))[2]
            # facing the camera by 30 deg or more, and not folded over
            if np.sign(n[2]) != np.sign(o) or abs(n[2]) < .5 * np.linalg.norm(n):
                continue
            A = cv2.getAffineTransform(d.astype(np.float32), q[:, :2].astype(np.float32))
            x0, y0 = np.maximum(np.floor(d.min(0)).astype(int), 0)
            x1, y1 = np.minimum(np.ceil(d.max(0)).astype(int) + 1, [self.w, self.h])
            if x1 <= x0 or y1 <= y0:
                continue
            m = np.zeros((y1 - y0, x1 - x0), np.uint8)
            cv2.fillConvexPoly(m, np.round(d - [x0, y0]).astype(np.int32), 1)
            yy, xx = np.mgrid[y0:y1, x0:x1]
            sx, sy = A[0, 0] * xx + A[0, 1] * yy + A[0, 2], A[1, 0] * xx + A[1, 1] * yy + A[1, 2]
            mm = m > 0
            mx[y0:y1, x0:x1][mm] = sx[mm]
            my[y0:y1, x0:x1][mm] = sy[mm]
        ok = (mx >= 0) & (my >= 0) & (mx < w - 1) & (my < h - 1)
        # average down to the grid's resolution first (photos have several px per sample)
        iod = float(np.linalg.norm(Q[self.ok.index(263), :2] - Q[self.ok.index(33), :2]))
        step = iod / (np.linalg.norm(self.lm[263] - self.lm[33]) * self.px / CELL)
        L = lin(a)
        if step > 1.3:
            L = cv2.GaussianBlur(L, (0, 0), .4 * step)
        out = cv2.remap(L, mx, my, cv2.INTER_LINEAR)
        hair = self.scalp_hair(a, F, w, h)
        return out, ok, hair, jaw_open

    def scalp_hair(self, a, F, w, h):
        """linear RGB of confident head-hair pixels, above the brows: {top, sideL, sideR}"""
        import mediapipe as mp
        P = np.array([[p.x * w, p.y * h] for p in F])
        (x0, y0), (x1, y1) = P.min(0), P.max(0)
        half = .95 * max(x1 - x0, y1 - y0)
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 - .25 * (y1 - y0)
        k = 384 / half
        A = np.array([[1 / k, 0, cx - half], [0, 1 / k, cy - half]], np.float32)
        c = cv2.warpAffine(a, A, (768, 768), flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP)
        res = self.sg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(c)))
        m = res.confidence_masks[1].numpy_view() > .85
        o, ex = P[[33, 133, 362, 263]].mean(0), P[263] - P[33]
        iod = np.linalg.norm(ex)
        ex /= iod
        yy, xx = np.mgrid[0:768, 0:768]
        X, Y = xx / k + cx - half - o[0], yy / k + cy - half - o[1]
        fx, fy = (X * ex[0] + Y * ex[1]) / iod, (X * ex[1] - Y * ex[0]) / iod
        C = lin(c)
        out = {}
        for n, q in (("top", (fy > .9) & (np.abs(fx) < .5)), ("sideL", (fx > .7) & (fy > .1) & (fy < .8)), ("sideR", (fx < -.7) & (fy > .1) & (fy < .8))):
            px = C[m & q]
            if len(px) > 300:
                out[n] = px
        return out


def images(spec, frames=36):
    from PIL import Image, ImageOps
    for p in [q for s in spec.split(",") for q in sorted(glob.glob(s))]:
        if p.lower().endswith((".mp4", ".mov")):
            v = cv2.VideoCapture(p)
            n = int(v.get(cv2.CAP_PROP_FRAME_COUNT))
            for i in np.linspace(.03 * n, .97 * n, frames).astype(int):
                v.set(cv2.CAP_PROP_POS_FRAMES, int(i))
                ok, f = v.read()
                if ok:
                    yield cv2.cvtColor(f, cv2.COLOR_BGR2RGB)
        else:
            im = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
            im.thumbnail((3000, 3000))
            yield np.asarray(im)


def stats(px):
    """reflectance pixels (n x 3) -> numbers"""
    y = px @ LUM
    dark = px[y <= np.median(y)].mean(0)
    m = px.mean(0)
    return dict(rgb=dark, mean=m, sat=1 - m[2] / m[0], satDark=1 - dark[2] / dark[0], L=float(Lstar(m @ LUM)), Ldark=float(Lstar(dark @ LUM)),
                cover=float((y < .55 * (SKIN @ LUM)).mean()), spread=float(np.std(Lstar(y))))


def measure(rig, spec):
    rows, maps = [], []
    yy, xx = np.mgrid[0:rig.h, 0:rig.w]
    u, v = xx / rig.px * CELL - U, V0 - yy / rig.px * CELL
    skin = ((np.abs(u) < 25) & (v > 30) & (v < 48)) | ((np.abs(u) > 28) & (np.abs(u) < 48) & (v < -22) & (v > -40))
    for im in images(spec):
        w = rig.warp(im)
        if w is None:
            continue
        C, ok, hair, open_ = w
        if open_ > .12 or (skin & ok).sum() < 400:   # an open mouth moves the chin's cells
            continue
        # the light: a smooth left-right ramp fitted on bare skin, so a one-sided light doesn't tint one side
        light = {}
        for s, q in (("L", u > 8), ("R", u < -8), ("", np.ones_like(u, bool))):
            px = C[skin & ok & q]
            light[s] = np.median(px, 0) if len(px) > 200 else None
        base = light[""]
        ramp = np.repeat(base[None, None], rig.h, 0).repeat(rig.w, 1).astype(np.float32)
        if light["L"] is not None and light["R"] is not None:
            t = np.clip((u + 45) / 90, 0, 1)[..., None]
            ramp = light["R"] * (1 - t) + light["L"] * t
        A = C / np.maximum(ramp, 1e-4) * SKIN
        row = {}
        for n, (a, b, c, d) in REGIONS.items():
            for s, sg in (("L", 1), ("R", -1)) if n != "chin" else (("", 0),):
                q = (np.abs(u) < b if sg == 0 else (u * sg > a) & (u * sg < b)) & (v > c) & (v < d)
                if (q & ok).sum() > .6 * q.sum():
                    row[n + s] = stats(A[q & ok])
        for n, px in hair.items():
            s = {"sideL": "L", "sideR": "R"}.get(n, "")
            b = light[s] if light[s] is not None else base
            row["scalp " + n] = stats(px / np.maximum(b, 1e-4) * SKIN)
        rows.append(row)
        g = np.where(ok[..., None], A, np.nan).reshape(rig.H, rig.px, rig.W, rig.px, 3)
        with np.errstate(all="ignore"):
            maps.append(np.nanmean(g, (1, 3)))
    return rows, maps


def agg(rows):
    out = {}
    for k in sorted({k for r in rows for k in r}):
        v = [r[k] for r in rows if k in r]
        out[k] = {"n": len(v)}
        for f in v[0]:
            x = np.array([w[f] for w in v])
            out[k][f] = np.round(np.median(x, 0), 3).tolist()
        out[k]["satIqr"] = np.round(np.percentile([w["sat"] for w in v], [25, 75]), 3).tolist()
    return out


def chin(A):
    """The chin close up: saturation x 100 per 4 mm"""
    print("  chin sat " + "".join(f"{u:4d}" for u in range(-48, 49, 4)))
    for v in range(-76, -109, -4):
        r, line = int((V0 - v) / CELL), ""
        for u in range(-48, 49, 4):
            c = int((u + U) / CELL)
            with np.errstate(all="ignore"):
                p = np.nanmean(A[r - 1:r + 1, c - 1:c + 1], (0, 1))
            line += "   ." if np.isnan(p).any() else f"{100 * (1 - p[2] / p[0]):4.0f}"
        print(f"  {v:8d}{line}")


def show(rig, A, step=8):
    """median saturation x 100 / L* on a coarse grid (rows: mm above the eyes; columns: mm around the head)"""
    k = int(step / CELL)
    us = range(-96, 97, step)
    for name, f in (("sat x100", lambda c: 100 * (1 - c[2] / c[0])), ("L*", lambda c: Lstar(c @ LUM))):
        print(f"  {name:9s}" + "".join(f"{u:4d}" for u in us))
        for v in range(-24, -116, -step):
            r, line = int((V0 - v) / CELL), ""
            for u in us:
                c = int((u + U) / CELL)
                with np.errstate(all="ignore"):
                    p = np.nanmean(A[r - k // 2:r + k // 2, c - k // 2:c + k // 2], (0, 1))
                line += "   ." if np.isnan(p).any() else f"{f(p):4.0f}"
            print(f"  {v:9d}{line}")


def main():
    run, out, task, seg = sys.argv[1:5]
    rig = Rig(run, task, seg)
    res = {"landmarks": {str(i): np.round(rig.lm[i], 1).tolist() for i in (1, 2, 0, 17, 61, 291, 152, 172, 397, 234, 454, 127, 356, 10) if i in rig.lm}}
    print(res["landmarks"])
    for g in sys.argv[5:]:
        name, spec = g.split("=", 1)
        rows, maps = measure(rig, spec)
        if not rows:
            print(name, "no usable images")
            continue
        with np.errstate(all="ignore"):
            A = np.nanmedian(np.where(np.isfinite(maps), maps, np.nan), 0)
        res[name] = {"images": len(rows), "regions": agg(rows)}
        print(f"\n== {name}: {len(rows)} images")
        for k, r in res[name]["regions"].items():
            print(f"  {k:12s} n {r['n']:3d}  sat {r['sat']:.2f} {r['satIqr']}  satDark {r['satDark']:.2f}  L {r['L']:5.1f}  Ldark {r['Ldark']:5.1f}  cover {r['cover']:.2f}  spread {r['spread']:4.1f}  rgb {r['rgb']}")
        show(rig, A)
        chin(A)
        res[name]["map"] = {"u0": -U, "v0": V0, "cell": CELL, "rgb": np.round(A, 4).tolist()}
    json.dump(res, open(out, "w"), allow_nan=True)


if __name__ == "__main__":
    main()
