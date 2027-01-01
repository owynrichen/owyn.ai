"""Is the skin on the new shape where his photos have it? Moves the skin image so that it is (owyn-9ah.179). Mac, numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/gnm/skin.py <share root> <head id> [measure]

Draws the head's skin through the cameras of the GNM fit (wrap.py's marks-in.npz), finds by local matching how far each photo has every mark
of it from there, averages that over the photos that look squarely at a place, and warps the skin image by it: source/<head id>/skin-lines.png, for
head_g1_build.py. `measure` writes nothing. Bare skin only: under the beard and on lips and lids' edges the image stays with the mesh.
PRIVACY: reads his photos, writes his skin to the share. Never view either.
"""
import io, json, os, sys
import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE] + [os.path.join(HERE, d) for d in ('../realism', '../likeness', '../blender', '../mirror')]
import facemap as fm  # noqa: E402
import texture as tx  # noqa: E402

MM, EYES = .2, 57.601                                     # working pixel, mm
AREAS = {'forehead': (0, 45, 26, 50), 'brow': (8, 45, 8, 24), 'nose': (0, 10, -46, 4), 'round the eyes': (12, 48, -20, 8), 'cheeks': (18, 55, -46, -20)}


def load(share, head):
    j, B = tx.split(open(f'{share}/export/models/{head}.raw.glb', 'rb').read())
    m = next(m for m in j['meshes'] if m['name'].endswith('-head'))['primitives'][0]
    e = np.array([next(n['translation'] for n in j['nodes'] if n.get('name', '').endswith(k)) for k in ('eye-L', 'eye-R')])
    P = (tx.accessor(j, B, m['attributes']['POSITION']).astype(float) - e.mean(0)) / np.linalg.norm(e[0] - e[1]) * EYES
    v = j['bufferViews'][tx.skin_view(j)]
    im = np.asarray(Image.open(io.BytesIO(B[v['byteOffset']:v['byteOffset'] + v['byteLength']])).convert('RGB'))
    return P, tx.accessor(j, B, m['attributes']['TEXCOORD_0']).astype(float), tx.accessor(j, B, m['indices']).reshape(-1, 3).astype(int), im, (e[0] + e[1]) / 2


def draw(P, uv, F, M, K, org, scale, n):
    """(n, n, 6): uv, place on the face, how squarely it is seen; 0 where there is no face"""
    c = P @ M[:, :3].T + M[:, 3]
    q = np.c_[c[:, 0] / c[:, 2] * K[0, 0] + K[0, 2], c[:, 1] / c[:, 2] * K[1, 1] + K[1, 2]]
    q = (q - org) / scale
    fn = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
    N = np.zeros_like(P)
    for i in range(3):
        np.add.at(N, F[:, i], fn)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    eye = -np.linalg.inv(M[:, :3]) @ M[:, 3]
    cos = (N * (eye - P)).sum(1) / np.linalg.norm(eye - P, axis=1)
    A = np.c_[uv, P, cos]
    out, D = np.zeros((n, n, 6), np.float32), np.full((n, n), np.inf)
    for t in F:
        a, b, d = q[t]
        x0, y0 = np.maximum(np.ceil(q[t].min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.floor(q[t].max(0)).astype(int), n - 1)
        den = (b[1] - d[1]) * (a[0] - d[0]) + (d[0] - b[0]) * (a[1] - d[1])
        if x1 < x0 or y1 < y0 or abs(den) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l1 = ((b[1] - d[1]) * (xs - d[0]) + (d[0] - b[0]) * (ys - d[1])) / den
        l2 = ((d[1] - a[1]) * (xs - d[0]) + (a[0] - d[0]) * (ys - d[1])) / den
        w = np.stack([l1, l2, 1 - l1 - l2], -1)
        z = w @ c[t, 2]
        ok = (w >= -1e-6).all(-1) & (z < D[ys, xs])
        D[ys[ok], xs[ok]] = z[ok]
        out[ys[ok], xs[ok]] = w[ok] @ A[t]
    return out, np.isfinite(D)


def corr(a, b, m):
    g = lambda x: cv2.GaussianBlur(x, (0, 0), .8 / MM) - cv2.GaussianBlur(x, (0, 0), 3 / MM)
    return float(np.corrcoef(g(a)[m], g(b)[m])[0, 1]) if m.sum() > 500 else np.nan


def main(share, head, only=''):
    P, uv, F, _, _ = load(share, head)
    skin = load(share, 'head-owyn-b20')[3]                     # always from b20's, so a second run doesn't shift twice
    i = np.load(f'{share}/source/head-owyn-g1/marks-in.npz')
    job = json.load(open(f'{share}/source/gnm/jobs/{i["fit"]}.json'))
    S = len(skin)
    light = fm.log_lum(skin.astype(np.float32))
    tot, wt = np.zeros((S // 4, S // 4, 3)), np.zeros((S // 4, S // 4))
    rows, xyz = {a: [] for a in AREAS}, None
    from photo import open_rgb
    for name, path, M, K in zip(job['names'], job['images'], i['cams_all'], i['lens_all']):
        im = np.asarray(open_rgb(f'{share}/Head/jpg/' + path.split('/')[-1]))
        c = M[:, :3] @ np.array([0, -15, 15.]) + M[:, 3]
        sc = np.cbrt(np.linalg.det(M[:, :3]))
        scale = K[0, 0] * sc / c[2] * MM                     # photo px per working px
        n = int(150 / MM)
        org = (c[:2] / c[2] * K[0, 0] + K[:2, 2]) - n / 2 * scale
        A, hit = draw(P, uv, F, M, K, org, scale, n)
        look = cv2.remap(light, A[..., 0] * S - .5, A[..., 1] * S - .5, cv2.INTER_LINEAR)
        look[~hit] = np.median(look[hit])
        g = np.mgrid[0:n, 0:n].astype(np.float32)
        at = np.stack([g[1] * scale + org[0], g[0] * scale + org[1]], -1).astype(np.float32)
        ph = fm.log_lum(fm.pull(im, at, scale))
        d = fm.align(look, ph, MM)
        p, cos = A[..., 2:5], A[..., 5]
        bare = hit & (cos > .55) & (p[..., 1] > -46) & (p[..., 1] < 52) & (p[..., 2] > -30)
        bare = cv2.erode(bare.astype(np.uint8), np.ones((15, 15), np.uint8)) > 0
        after = fm.shift(ph, d)
        # the mark drawn at x is at x + d in the photo: as a movement on the face
        gx, gy = np.gradient(p, axis=1), np.gradient(p, axis=0)
        mv = gx * d[..., :1] + gy * d[..., 1:]
        line = f'{name:10s} {scale / MM / 1:5.2f} px/mm, match {corr(look, ph, bare):.2f} -> {corr(look, after, bare):.2f};'
        for a, (x0, x1, y0, y1) in AREAS.items():
            k = bare & (np.abs(p[..., 0]) >= x0) & (np.abs(p[..., 0]) <= x1) & (p[..., 1] >= y0) & (p[..., 1] <= y1)
            if k.sum() > 400:
                v = np.median(mv[k], 0)
                rows[a].append(v)
                line += f' {a} {v[0]:+.1f} {v[1]:+.1f}'
        print(line, flush=True)
        # onto the skin image
        w = np.where(bare, np.clip(cos - .5, 0, 1) ** 2, 0)
        px = np.round(A[..., :2] * (S // 4) - .5).astype(int).clip(0, S // 4 - 1)
        k = w > 0
        for q in range(3):
            np.add.at(tot[..., q], (px[k][:, 1], px[k][:, 0]), (mv[..., q] * w)[k])
        np.add.at(wt, (px[k][:, 1], px[k][:, 0]), w[k])
    print('all photos, median (spread) to his left, up:', {a: f'{np.median(v, 0)[0]:+.1f} {np.median(v, 0)[1]:+.1f} ({np.std(v, 0)[0]:.1f} {np.std(v, 0)[1]:.1f})' for a, v in rows.items() if v})
    if only == 'measure':
        return

    # ---- the same as a shift of the image, smooth, none near lids, lips, beard, or the edge of the face's piece of it
    m = S // 4
    pos, cov = tx.raster(uv, F, P.astype(np.float32), m)
    mm = float(np.median(np.linalg.norm(np.diff(pos, axis=1), axis=-1)[cov[:, 1:] & cov[:, :-1]]))
    g = lambda x, r: cv2.GaussianBlur(x, (0, 0), r / mm)
    thin = g(wt, 4.)
    D = np.stack([g(tot[..., q], 4.) for q in range(3)], -1) / np.maximum(thin, 1e-6)[..., None]
    gap = np.min([np.linalg.norm(pos - c, axis=-1) for c in i_eyes(share, head)], 0) - 12.7
    near = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1)
    k = near(.0, np.quantile(thin[wt > 0], .2), thin) * near(1.5, 5, gap) * near(-50, -42, pos[..., 1])
    jump = cov[:, 1:] & cov[:, :-1] & (np.linalg.norm(np.diff(pos, axis=1), axis=-1) < 4 * mm)
    inner = cov.copy()
    inner[:, 1:] &= jump
    inner[:, :-1] &= jump
    inner[[0, -1]] = inner[:, [0, -1]] = False
    k = k * near(2, 8, cv2.distanceTransform(inner.astype(np.uint8), cv2.DIST_L2, 5) * mm)
    D = np.clip(D, -2, 2) * g(k.astype(np.float32), 1.)[..., None]
    ju, jv = np.gradient(pos, axis=1), np.gradient(pos, axis=0)
    a, b, c = (ju * ju).sum(-1), (ju * jv).sum(-1), (jv * jv).sum(-1)
    e, f, det = (ju * D).sum(-1), (jv * D).sum(-1), np.maximum(a * c - b * b, 1e-12)
    du = np.stack([(c * e - b * f) / det, (a * f - b * e) / det], -1) * (np.linalg.norm(D, axis=-1) > .02)[..., None]
    du = np.clip(du, -2.5 / mm, 2.5 / mm).astype(np.float32)
    size = np.linalg.norm(D, axis=-1)[inner]
    print(f'skin image moved by {np.median(size[size > .05]):.2f} mm (median of {100 * (size > .05).mean():.0f} % of it), most {size.max():.2f}')
    out = f'{share}/source/{head}'
    os.makedirs(out, exist_ok=True)
    normal = np.asarray(Image.open(f'{share}/source/head-owyn-b15/normal.png').convert('RGB'))
    for name, im in (('skin-lines', skin), ('normal', normal)):
        z = len(im)
        q = cv2.resize(du, (z, z), interpolation=cv2.INTER_CUBIC) * z / m
        y, x = np.mgrid[0:z, 0:z].astype(np.float32)
        new = cv2.remap(im, x - q[..., 0], y - q[..., 1], cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)
        new = np.where((np.abs(q).max(-1) < .02)[..., None], im, new)
        if name == 'skin-lines':
            new = folds(new, P, uv, F, i_eyes(share, head))
        Image.fromarray(new).save(f'{out}/{name}.png')


def folds(im, P, uv, F, eyes):
    """the painted shadow in the folds of the lids, which these lids show more of: what is far darker than the skin round it goes, up to the lids' edge"""
    n = len(im)
    pos, hit = tx.raster(uv, F, P.astype(np.float32), n)
    r = np.min([np.linalg.norm(pos - c, axis=-1) for c in eyes], 0)
    mm = float(np.median(np.linalg.norm(np.diff(pos, axis=1), axis=-1)[hit[:, 1:] & (pos[:, 1:, 2] > 15) & (r[:, 1:] < 24)]))
    near = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1)
    at = (hit * near(4, 9, pos[..., 2]) * near(13.2, 14.5, r) * near(27, 20, r)).astype(np.float32)
    at = np.minimum(at, cv2.GaussianBlur(at, (0, 0), .4 / mm))
    x = np.log(np.maximum(tx.to_lin(im.astype(np.float32) / 255), 1e-4)).astype(np.float32)
    y, m = x @ tx.LUM.astype(np.float32), (at > 0).astype(np.float32)
    g = lambda v, s: cv2.GaussianBlur(v, (0, 0), s / mm)
    low = g(y * m, .5) / np.maximum(g(m, .5), 1e-3)
    ref = float(np.median(low[at > .5]))
    up = at * .85 * np.clip(ref - low - .18, 0, .6)
    fine = .4 * at * (g(y, .15) - g(y * m, 1.4) / np.maximum(g(m, 1.4), 1e-3))  # an even fold reads as smooth: its fine lines a little stronger
    print(f'folds of the lids: {100 * (up > .05).sum() / (at > .5).sum():.0f} % of the skin round the eyes lighter, most {np.exp(up.max()):.2f} times')
    return np.where((at > 1e-3)[..., None], np.round(tx.to_srgb(np.exp(x + (up + fine)[..., None])) * 255).clip(0, 255), im).astype(np.uint8)


def i_eyes(share, head):
    w = np.load(f'{share}/source/head-owyn-g1/wrap.npz')
    at = w['old_eyes'] + w[f'{head.replace("head-owyn-", "")}_eyes']
    return at - at.mean(0)


if __name__ == '__main__':
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    main(*sys.argv[1:])
