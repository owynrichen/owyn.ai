"""Post-processing of a finished head's skin image for the realism loop (owyn-9ah.72): knobs in, a new GLB out, no Blender.

  ~/.cache/owyn-ai/realism-py/bin/python tools/realism/texture.py <head.glb> <head.raw.glb> <out.glb> [knob=value ...]
  ... texture.py --self-test

Takes the lossless skin image and the geometry from the raw GLB, changes the front of the face and writes the image back into
the optimised GLB; every other byte stream stays as it is. With no knobs the image is only encoded again: that is the loop's
starting point, so the encoder isn't mistaken for a knob. Privacy: input and output are Owyn's skin. Keep them on the share,
never view them; this prints numbers only.
"""
import io
import json
import os
import struct
import sys

import cv2
import numpy as np

KNOBS = {"detail": 1.0, "relief": 1.0, "mottle": 1.0, "chroma": 1.0, "even": 0.0, "delight": 0.0, "eyes": 1.0, "lips": 1.0, "lidShade": 0.0}
LUM = np.array([.2126, .7152, .0722], np.float32)
QUALITY, NORMAL_QUALITY = 90, 95   # webp


def to_lin(s):
    return np.where(s <= .04045, s / 12.92, ((s + .055) / 1.055) ** 2.4)


def to_srgb(c):
    return np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 0, 1) ** (1 / 2.4) - .055)


def split(b):
    n = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20:20 + n]), b[28 + n:]


def join(j, B):
    t = json.dumps(j, separators=(",", ":")).encode()
    t += b" " * (-len(t) % 4)
    B += b"\0" * (-len(B) % 4)
    return b"glTF" + struct.pack("<III", 2, 28 + len(t) + len(B), len(t)) + b"JSON" + t + struct.pack("<I", len(B)) + b"BIN\0" + B


def skin_view(j):
    """Index of the buffer view that holds the skin image."""
    m = next(m for m in j["materials"] if m["name"].endswith("-skin") or m["name"] == "skin")
    t = j["textures"][m["pbrMetallicRoughness"]["baseColorTexture"]["index"]]
    return j["images"][t["source"] if "source" in t else t["extensions"]["EXT_texture_webp"]["source"]]["bufferView"]


def normal_view(j):
    """Index of the buffer view that holds the skin's normal map, or None (heads before head-owyn-b13)."""
    m = next(m for m in j["materials"] if m["name"].endswith("-skin") or m["name"] == "skin")
    if "normalTexture" not in m:
        return None
    t = j["textures"][m["normalTexture"]["index"]]
    return j["images"][t["source"] if "source" in t else t["extensions"]["EXT_texture_webp"]["source"]]["bufferView"]


def replace_view(j, B, i, new):
    """The GLB with buffer view i's bytes replaced; everything behind it moves up or down (4-byte aligned)."""
    v = j["bufferViews"][i]
    a, old = v.get("byteOffset", 0), v["byteLength"]
    spans = [s for w in j["bufferViews"] for s in ([w] if w["buffer"] == 0 else []) + list(w.get("extensions", {}).values()) if s.get("buffer", 0) == 0]
    after = [s.get("byteOffset", 0) for s in spans if s.get("byteOffset", 0) >= a + old]
    end = min(after, default=len(B))
    new_end = a + len(new) + (-(a + len(new)) % 8) if after else a + len(new)
    for s in spans:
        if s.get("byteOffset", 0) >= end:
            s["byteOffset"] += new_end - end
    v["byteLength"] = len(new)
    out = B[:a] + new + b"\0" * (new_end - a - len(new)) + B[end:]
    j["buffers"][0]["byteLength"] = len(out)
    return j, out


def accessor(j, B, i):
    a = j["accessors"][i]
    v = j["bufferViews"][a["bufferView"]]
    dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[a["componentType"]]
    k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
    return np.frombuffer(B, dt, a["count"] * k, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, k)


def raster(uv, tri, attrs, n):
    """Attributes per texel (n, n, k) and the texels covered; uv has its origin at the top left (glTF)."""
    out, hit = np.zeros((n, n, attrs.shape[1]), np.float32), np.zeros((n, n), bool)
    P = uv * n - .5
    for t in tri:
        p = P[t]
        x0, y0 = np.maximum(np.floor(p.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(p.max(0)).astype(int), n - 1)
        M = np.array([p[1] - p[0], p[2] - p[0]]).T
        if x1 < x0 or y1 < y0 or abs(np.linalg.det(M)) < 1e-9:
            continue
        yy, xx = np.mgrid[y0:y1 + 1, x0:x1 + 1]
        b = np.einsum("ij,jkl->ikl", np.linalg.inv(M), np.stack([xx - p[0, 0], yy - p[0, 1]]))
        w = np.stack([1 - b[0] - b[1], b[0], b[1]], -1)
        ok = (w > -.02).all(-1)
        out[yy[ok], xx[ok]] = w[ok] @ attrs[t]
        hit[yy[ok], xx[ok]] = True
    return out, hit


def round_eyes(q):
    """Where the `eyes` knob works, 0..1 (q: from between the eyes, in eye distances): the skin round each eye out to the
    crow's feet. It fades out before the cheek, which the detail is measured against."""
    r = np.hypot((np.abs(q[..., 0]) - .5) / .5, (q[..., 1] + .02) / .24)
    t = np.clip((1.35 - r) / .35, 0, 1)
    return (t * t * (3 - 2 * t)).astype(np.float32)


def lip_mask(n, mm):
    """0..1: the red of the lips, by its border in the skin image (data/art/lip-border.json), fading over a millimetre"""
    uv = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../data/art/lip-border.json")))["uv"]
    ring = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
    m = cv2.fillPoly(np.zeros((n, n), np.uint8), [np.round(np.array([uv[str(i)] for i in ring]) * n).astype(np.int32)], 1)
    return cv2.GaussianBlur(m.astype(np.float32), (0, 0), .7 / mm)


def edit(rgb, pos, nrm, hit, eyes, k):
    """rgb (0..1 sRGB), positions (m) and normals per texel, eye centres (left, right). Returns the edited image."""
    ipd = np.linalg.norm(eyes[0] - eyes[1])
    mid = eyes.mean(0)
    # texel size from neighbouring positions; the front of the face is the island seen squarely from the front
    step = np.linalg.norm(np.diff(pos, axis=1, append=pos[:, -1:]), axis=-1) * 1000
    q = (pos - mid) / ipd
    front = hit & (nrm[..., 2] > .25) & (np.abs(q[..., 0]) < 1.1) & (q[..., 1] > -2.2) & (q[..., 1] < 1.5)
    mm = float(np.median(step[front]))
    front &= (step > .5 * mm) & (step < 2 * mm)
    front = cv2.morphologyEx(front.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    front[[0, -1]] = front[:, [0, -1]] = 0   # the image's edge is a border too
    d = cv2.distanceTransform(front, cv2.DIST_L2, 5) * mm
    w = np.clip((d - .5) / 4, 0, 1)
    w = (w * w * (3 - 2 * w))[..., None].astype(np.float32)   # nothing changes at the border, so no seam
    # the lids end in a border of their own (the lash line), so the eyes' knob works closer to it
    wn = np.clip((d - .3) / 1.2, 0, 1)
    wn = (wn * wn * (3 - 2 * wn)).astype(np.float32)
    m = front.astype(np.float32)
    x = np.log(np.maximum(to_lin(rgb), 1e-4)).astype(np.float32)

    def blur(a, s):
        g = lambda v: cv2.GaussianBlur(v, (0, 0), s / mm)
        den = np.maximum(g(m), 1e-3)
        return g(a * (m[..., None] if a.ndim == 3 else m)) / (den[..., None] if a.ndim == 3 else den)
    y = x @ LUM
    c = x - y[..., None]   # colour apart from lightness
    dy = (k["detail"] - 1) * (blur(y, .3) - blur(y, 1.4)) + (k["relief"] - 1) * (blur(y, 1.4) - blur(y, 5.6))
    dc = (k["mottle"] - 1) * (blur(c, 1.4) - blur(c, 5.6)) + (k["chroma"] - 1) * c
    dn = np.zeros_like(y)
    if k["eyes"] != 1:
        # his folds are strong between smooth skin: what stands out from its surroundings gains the whole factor and the skin
        # between loses a little, or the detail would only get louder and stay as even as before (skin.eyes.even)
        fine = blur(y, .3) - blur(y, 2.8)
        e = np.sqrt(np.maximum(blur(fine * fine, .8), 1e-10))
        rank = np.clip(e / np.maximum(blur(e, 5.0), 1e-6) - .5, 0, 1)
        dn = (k["eyes"] - 1) * round_eyes(q) * (1.5 * rank - .5) * fine
        # a line that is already dark (or a highlight already light) isn't pushed on to an odd colour (skin.periocular.outlier)
        dev = blur(y, .3) - blur(y, 8.0)
        dn *= np.where(dn * dev > 0, np.clip((.34 - np.abs(dev)) / .2, 0, 1), 1)
    lip = np.zeros_like(y)
    if k["lips"] != 1:
        # the mouth's lining shares these texels, so `front` may not have them: straight on the image
        g = lambda s: cv2.GaussianBlur(y, (0, 0), s / mm)
        lip = (k["lips"] - 1) * lip_mask(len(y), mm) * (g(.2) - g(2.8))
    if k["lidShade"]:
        # skin round the eyes much darker than the rest of it: that much of the excess goes
        at = round_eyes(q)
        low = blur(y, .5)
        dn = dn + k["lidShade"] * at * np.clip(np.median(low[(at > .5) & front.astype(bool)]) - low - .35, 0, .5)
    r = np.stack([np.hypot(*(pos - e)[..., :2].transpose(2, 0, 1)) for e in eyes], -1).min(-1) / ipd
    bare = (m > 0) & (r > .42) & (q[..., 1] > -.75) & ~((q[..., 1] > .15) & (q[..., 1] < .6))
    if k["even"]:
        low = blur(c, 8.0)
        dc -= k["even"] * (low - np.median(low[bare], 0))
    if k["delight"]:
        nx, ny, nz = np.moveaxis(nrm, -1, 0)
        B = np.stack([np.ones_like(nx), nx, ny, nz, nx * ny, ny * nz, nx * nz, nx * nx - ny * ny, 3 * nz * nz - 1], -1)
        fit = B @ np.linalg.lstsq(B[bare], y[bare], rcond=None)[0]
        lo, hi = np.percentile(fit[bare], [1, 99])
        dy -= k["delight"] * (np.clip(fit, lo, hi) - np.median(fit[bare]))
    out = to_srgb(np.exp(x + w * (dy[..., None] + dc) + (wn * dn + lip)[..., None]))
    return np.where((w > 0) | ((wn > 0) | (lip != 0))[..., None], out, rgb), mm


def main(src, raw, out, args):
    from PIL import Image
    k = dict(KNOBS)
    extras = {}
    for a in args:
        n, v = a.split("=")
        if n in ("strandSeed", "eyeLines", "eyesMm"):   # not knobs: which draw of beard and fringe strands the client grows (src/strands.ts);
            extras[n] = float(v) if n == "eyesMm" else int(v)   # 1 = the normal map has the lines round the eyes (src/wrinkles.ts)
            continue
        if n not in k:
            sys.exit(f"unknown knob {n}: {', '.join(k)}")
        k[n] = float(v)
    jr, Br = j, B = split(open(raw, "rb").read())
    v = j["bufferViews"][skin_view(j)]
    im = np.asarray(Image.open(io.BytesIO(B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB"))
    if k != KNOBS:
        mesh = next(m for m in j["meshes"] if m["name"].endswith("-head") or m["name"] == "head")["primitives"][0]
        at = {n: accessor(j, B, i) for n, i in mesh["attributes"].items() if n in ("POSITION", "NORMAL", "TEXCOORD_0")}
        eyes = np.array([next(n["translation"] for n in j["nodes"] if n.get("name", "").endswith(e)) for e in ("eye-L", "eye-R")])
        geo, hit = raster(at["TEXCOORD_0"], accessor(j, B, mesh["indices"]).reshape(-1, 3).astype(int), np.c_[at["POSITION"], at["NORMAL"]], im.shape[0])
        new, mm = edit(im / 255.0, geo[..., :3], geo[..., 3:], hit, eyes, k)
        im = np.round(np.clip(new, 0, 1) * 255).astype(np.uint8)
        print(f"{mm:.3f} mm per texel on the front of the face")
    if out.endswith(".png"):   # full quality, for a build in Blender (head_b12_build.py)
        return Image.fromarray(im).save(out)
    f = io.BytesIO()
    Image.fromarray(im).save(f, "WEBP", quality=QUALITY, method=6)
    j, B = split(open(src, "rb").read())
    j, B = replace_view(j, B, skin_view(j), f.getvalue())
    if normal_view(j) is not None:   # `gltf-transform optimize` squeezes the pores out of it
        v = jr["bufferViews"][normal_view(jr)]
        g = io.BytesIO()
        Image.open(io.BytesIO(Br[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB").save(g, "WEBP", quality=NORMAL_QUALITY, method=6)
        j, B = replace_view(j, B, normal_view(j), g.getvalue())
    if extras:
        next(m for m in j["meshes"] if m["name"].endswith("-head") or m["name"] == "head").setdefault("extras", {}).update(extras)
    b = join(j, B)
    open(out, "wb").write(b)
    print(json.dumps({"bytes": len(b), "imageBytes": len(f.getvalue()), "knobs": {n: v for n, v in k.items() if v != KNOBS[n]}}))


def self_test():
    """Synthetic skin on a bulging square: each knob moves its own measure and leaves the rest."""
    n = 512
    yy, xx = np.mgrid[0:n, 0:n]
    u, v = xx / n - .5, .5 - yy / n
    pos = np.stack([u * .12, v * .12 - .02, .05 - .3 * (u * u + v * v) * .12], -1).astype(np.float32)
    nrm = np.stack([u * .8, v * .8, np.ones_like(u)], -1)
    nrm = (nrm / np.linalg.norm(nrm, axis=-1, keepdims=True)).astype(np.float32)
    eyes = np.array([[.03, 0, .04], [-.03, 0, .04]])
    r = np.random.default_rng(1)
    g = lambda s: (lambda a: a / a.std())(cv2.GaussianBlur(r.normal(size=(n, n)), (0, 0), s))
    lum = .05 * g(2) + .05 * g(10) + .2 * nrm[..., 0]
    red = .03 * g(10)
    img = to_srgb(np.exp(np.log(np.array([.45, .25, .18])) + lum[..., None] + red[..., None] * [1, -.3, -.3]))
    hit = np.ones((n, n), bool)
    c = slice(150, 400), slice(100, 400)
    log = lambda a: np.log(np.maximum(to_lin(a), 1e-4))
    band = lambda a, s0, s1: (cv2.GaussianBlur(a, (0, 0), s0) - cv2.GaussianBlur(a, (0, 0), s1))[c].std()

    def run(**k):
        x = log(edit(img, pos, nrm, hit, eyes, {**KNOBS, **k})[0])
        y = x @ LUM
        return band(y, 1.3, 6), band(x[..., 0] - y, 6, 24), abs(np.polyfit(nrm[..., 0][c].ravel(), y[c].ravel(), 1)[0]), (x[..., 0] - x[..., 2])[c].mean(), y
    base = run()
    near = lambda a, b, tol=.08: abs(a / b - 1) < tol
    d = run(detail=1.5)
    assert d[0] > 1.25 * base[0] and near(d[1], base[1]) and near(d[3], base[3]), d[:4]
    t = run(mottle=1.8)
    assert t[1] > 1.3 * base[1] and near(t[0], base[0]), t[:4]
    s = run(chroma=.8)
    assert near(s[3], .8 * base[3]) and near(s[0], base[0]), s[:4]
    e = run(delight=1.0)
    assert e[2] < .35 * base[2] and near(e[0], base[0]), e[:4]
    m, o = round_eyes((pos - eyes.mean(0)) / .06), run(eyes=1.8)[4] - base[4]
    assert np.abs(o[m > .9]).mean() > .003 and np.abs(o[m == 0]).max() < 1e-4
    assert np.abs(run(relief=1.4)[4] - base[4])[:2].max() < 1e-3   # nothing at the border
    m, o = lip_mask(n, .24), run(lips=1.6)[4] - base[4]
    assert m.max() > .9 and np.abs(o[m > .9]).mean() > .003 and np.abs(o[m == 0]).max() < 1e-4
    dark = img.copy()
    dark[165:190, 90:115] *= .5                                   # beside the right eye
    a, b = (log(edit(dark, pos, nrm, hit, eyes, {**KNOBS, "lidShade": x})[0]) @ LUM for x in (0, .6))
    at = np.unravel_index(np.argmax(b - a), a.shape)
    assert (b - a).min() > -2e-3 and (b - a).max() > .01, (at, (b - a).max())   # only ever lighter
    # replacing a view moves the ones behind it, compressed ones too
    B = b"aaaa" + b"IMGIMG00" + b"zzzz1234"
    j = {"buffers": [{"byteLength": len(B)}, {"byteLength": 99}], "bufferViews": [{"buffer": 0, "byteLength": 4}, {"buffer": 0, "byteOffset": 4, "byteLength": 6},
         {"buffer": 1, "byteOffset": 0, "byteLength": 99, "extensions": {"EXT_meshopt_compression": {"buffer": 0, "byteOffset": 12, "byteLength": 8}}}]}
    for new in (b"x" * 21, b"y"):
        q, b = replace_view(json.loads(json.dumps(j)), B, 1, new)
        q, b = split(join(q, b))
        o = q["bufferViews"][2]["extensions"]["EXT_meshopt_compression"]["byteOffset"]
        assert b[o:o + 8] == b"zzzz1234" and b[4:4 + len(new)] == new and o % 8 == 0 and q["bufferViews"][2]["byteOffset"] == 0
    print("ok")


if __name__ == "__main__":
    self_test() if sys.argv[1:] == ["--self-test"] else main(*sys.argv[1:4], sys.argv[4:])
