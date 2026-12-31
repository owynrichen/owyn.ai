"""The line of his nose in the photos where he is turned, beside a head's (offline; owyn-9ah.153). Numbers only.

  ~/.cache/owyn-ai/likeness-py/bin/python tools/likeness/nose.py <share root> <head id> [<head id> ...]
  ... nose.py --self-test

First: npm run overlay:states -- --heads <first head> --measure, for his landmarks, lens and pose in each photo.
Turned 35-55 degrees, the bridge hides part of the far cheek: that outline is his bridge's true profile, seen at a slant. For each photo:
1. the pose again, from everything but the nose, with what the detector gets wrong on our clay at the same pose taken out;
2. the head's outline from the root to the tip, by depth, as that lens saw it;
3. the strongest edge of the photo within REACH mm of it, across the outline and even along it (`trace`).
Printed (and the poses kept for the States view, where at least ENOUGH heights of the far side show; with fewer they drift): how far his outline stands out from the head's, mm, by height under the eye line. Every head is measured against the same edge.
The finder is checked on the head's own skin picture of the States view, if given with --check <states folder>: it should read 0.
PRIVACY: reads his photos and prints distances. Never writes or shows a picture.
"""
import json
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, '../overlay'), os.path.join(HERE, '../realism'), HERE]
import texture as tx  # noqa: E402

SEGMENTER = os.path.expanduser('~/.cache/owyn-ai/selfie_multiclass_256x256.tflite')
POSES = os.path.expanduser('~/.cache/owyn-ai/overlay/nose-poses.json')
KEEP = os.path.expanduser('~/.cache/owyn-ai/overlay/eyes.json')
PX = .2                                           # mm per pixel of the working picture
REACH = 6.                                        # mm to either side of the head's outline
AT = np.arange(4, -43, -1.)                       # heights under the eye line, face mm
RIM = np.r_[np.arange(42, 7, -1.), np.arange(-14, -41, -1.)]     # the same for the far forehead, brow and cheek: bare skin that every scan puts where the head has it
ENOUGH = 40
OFF = np.arange(-14, 14.01, .1)
# what the pose rests on: forehead, temples, eye corners, sides of the face. No nose: it is what is measured
STILL = [10, 151, 9, 109, 338, 67, 297, 33, 133, 362, 263, 234, 454, 127, 356]


def load_head(share, name):
    j, B = tx.split(open(f'{share}/export/models/{name}.raw.glb', 'rb').read())
    m = next(m for m in j['meshes'] if m['name'].endswith('-head'))['primitives'][0]
    e = np.array([next(n['translation'] for n in j['nodes'] if n.get('name', '').endswith(k)) for k in ('eye-L', 'eye-R')])
    f = tx.accessor(j, B, m['indices']).reshape(-1, 3).astype(int)
    return tx.accessor(j, B, m['attributes']['POSITION']).astype(float), f, e.mean(0), np.linalg.norm(e[0] - e[1]) / 60


def pose(p, model, name):
    """(R, t) with the detector's own error at this pose, seen on our clay, taken out of his landmarks"""
    R, t = np.array(p['pose']['R']), np.array(p['pose']['t'])
    K = np.array([[p['fy'], 0, p['w'] / 2], [0, p['fy'], p['h'] / 2], [0, 0, 1.]])
    ids = [i for i in STILL if model[i] is not None]
    O = np.array([model[i] for i in ids], float)
    q = O @ R.T + t
    here = q[:, :2] / q[:, 2:] * p['fy'] + [p['w'] / 2, p['h'] / 2]
    want = here + np.array(p['his'])[ids] - np.array(p['ours'][name])[ids]
    r, tt = cv2.Rodrigues(R)[0], t.reshape(3, 1).copy()
    for _ in range(4):                            # points far off (hair, the hidden side) count less
        e = np.linalg.norm(cv2.projectPoints(O, r, tt, K, None)[0].reshape(-1, 2) - want, axis=1)
        keep = e <= max(np.quantile(e, .8), 1e-6)
        _, r, tt = cv2.solvePnP(O[keep], want[keep], K, None, r, tt, useExtrinsicGuess=True, flags=cv2.SOLVEPNP_ITERATIVE)
    e = np.linalg.norm(cv2.projectPoints(O[keep], r, tt, K, None)[0].reshape(-1, 2) - want[keep], axis=1)
    return cv2.Rodrigues(r)[0], tt.ravel(), float(np.sqrt((e ** 2).mean()))


def yaw(R):
    return float(np.degrees(np.arctan2(R[0, 2], -R[2, 2])))


def person(photo, lm):
    """255 where he is, his hair included; 0 behind him"""
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    lo, hi = lm.min(0), lm.max(0)
    r = int((hi - lo).max() * .8)
    x, y = np.maximum(((lo + hi) / 2 - r).astype(int), 0)
    c = photo[y:y + 2 * r, x:x + 2 * r]
    o = vision.ImageSegmenterOptions(base_options=BaseOptions(model_asset_path=SEGMENTER), output_category_mask=True)
    with vision.ImageSegmenter.create_from_options(o) as s:
        m = s.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(c, cv2.COLOR_BGR2RGB))).category_mask.numpy_view().squeeze()
    out = np.zeros(photo.shape, np.uint8)
    out[y:y + c.shape[0], x:x + c.shape[1]] = ((m > 0) * 255).astype(np.uint8)[..., None]
    return out


def ends(mask, pts, n):
    """mm from each point outward to where he ends"""
    q = np.nan_to_num(pts[:, None] + n[:, None] * (OFF / PX)[None, :, None], nan=-99).astype(np.float32)
    m = cv2.remap(mask[..., 0], q[..., 0], q[..., 1], cv2.INTER_LINEAR, borderValue=255) < 128
    inside = np.maximum.accumulate((~m)[:, ::-1], 1)[:, ::-1]          # the last place that is him
    k = inside.sum(1)
    return np.where((k > 5) & (k < len(OFF)) & np.isfinite(pts[:, 0]), OFF[np.minimum(k, len(OFF) - 1)], np.nan)


def settle(p, model, name, head, photo, mask, side):
    """the pose once more, now with the outline of the far forehead, brow and cheek as well: landmarks alone put it up to 10 mm off"""
    from scipy.optimize import least_squares
    R, t, _ = pose(p, model, name)
    v, f, mid, mm = head
    ids = np.array([i for i in STILL if model[i] is not None])
    O = np.array([model[i] for i in ids], float)
    c = np.array([p['w'] / 2, p['h'] / 2])
    flat = lambda q: q[:, :2] / q[:, 2:] * p['fy'] + c
    R0, t0 = np.array(p['pose']['R']), np.array(p['pose']['t'])
    want = flat(O @ R0.T + t0) + np.array(p['his'])[ids] - np.array(p['ours'][name])[ids]
    zoom = 0.
    for _ in range(8):
        cam = Camera(p, R, t, mid, mm, 460)
        D, X = depth_map(cam, v, f, mid, mm)
        pts, at = outline(D, X, side, RIM, rim=True)
        n = across(pts, side)
        g = ends(cut(mask, cam), pts, n)
        off, sure = trace(cut(photo, cam), pts, n, reach=14, guide=g)
        ok = np.isfinite(off) & (sure > .5) & np.isfinite(g)
        P, see = at[ok] * mm + mid, (pts + n * (off / PX)[:, None])[ok] * cam.scale + cam.org
        px = cam.scale / PX                       # photo px per mm

        def left(q, P=P, see=see, n=n[ok], px=px, R=R, t=t):
            T = cv2.Rodrigues(q[:3])[0] @ R
            flat = lambda v: (lambda w: w[:, :2] / w[:, 2:] * p['fy'] * np.exp(q[6]) + c)((v - mid) @ T.T + R @ mid + t + q[3:6] * mm)
            a = ((flat(P) - see) * n).sum(1) / px / .5 * np.sqrt(20 / max(len(P), 1))
            b = (flat(O) - want).ravel() / px / 2.5
            return np.r_[a, b, (q[6] + zoom) / .04]
        q = least_squares(left, np.zeros(7), loss='soft_l1', x_scale=[.02, .02, .02, 1, 1, 5, .02]).x
        T = cv2.Rodrigues(q[:3])[0] @ R
        t = R @ mid + t + q[3:6] * mm - T @ mid
        R, zoom = T, zoom + q[6]
        p = {**p, 'fy': p['fy'] * np.exp(q[6])}
    return R, t, float(np.sqrt(np.nanmean(off[ok] ** 2))), int(ok.sum()), p


class Camera:
    """the photo's lens at a pose, cut to the nose (or `half` working px round it) and scaled to PX"""
    def __init__(self, p, R, t, mid, mm, half=230):
        self.R, self.t, self.fy, self.c = R, t, p['fy'], np.array([p['w'] / 2, p['h'] / 2])
        z = (R @ (mid + np.array([0, -20, 15]) * mm) + t)[2]
        self.scale = p['fy'] * mm / z * PX         # photo px per working px
        self.org = self.px(mid + np.array([[0, -20, 15]]) * mm)[0] - half * self.scale
        self.n = 2 * half

    def px(self, v):
        q = v @ self.R.T + self.t
        return q[:, :2] / q[:, 2:] * self.fy + self.c

    def work(self, v):
        return (self.px(v) - self.org) / self.scale


def depth_map(cam, v, f, mid, mm):
    """nearest surface per working pixel: distance (face mm) and where on the head it is"""
    q, d = cam.work(v), (v @ cam.R.T + cam.t)[:, 2] / mm
    face = (v - mid) / mm
    keep = ((q[f] > -5) & (q[f] < cam.n + 5)).all((1, 2)) & (face[f][:, :, 2] > -30).all(1)
    D, X = np.full(cam.n * cam.n, np.inf), np.zeros((cam.n * cam.n, 3))
    t = f[keep]
    long_ = np.linalg.norm(q[t] - q[np.roll(t, 1, 1)], axis=2).max(1)
    k = 2 ** np.ceil(np.log2(np.maximum(long_ * 1.5, 1))).astype(int)
    for m in np.unique(k):
        i, j = (g.ravel() for g in np.mgrid[0:m + 1, 0:m + 1])
        w = np.stack([i, j, m - i - j], -1)[i + j <= m] / m
        for part in np.array_split(t[k == m], max(1, (k == m).sum() * len(w) // 2000000)):
            at = np.round(np.einsum('sc,tcd->tsd', w, q[part]).reshape(-1, 2)).astype(int)
            z = np.einsum('sc,tc->ts', w, d[part]).ravel()
            x = np.einsum('sc,tcd->tsd', w, face[part]).reshape(-1, 3)
            ok = np.flatnonzero((at >= 0).all(1) & (at < cam.n).all(1))
            at = at[ok, 1] * cam.n + at[ok, 0]
            o = np.lexsort((-z[ok], at))
            last = o[np.append(np.diff(at[o]) > 0, True)] if len(o) else o
            new = last[z[ok][last] < D[at[last]]]
            D[at[new]], X[at[new]] = z[ok][new], x[ok][new]
    return D.reshape(cam.n, cam.n), X.reshape(cam.n, cam.n, 3)


def outline(D, X, side, at=AT, jump=1.5, rim=False):
    """working px of the outline of the ridge (rim: of the far side of the face) at each height `at`, and where on the head that is;
    nan where there is no step in depth. side: which way in the picture is off the nose"""
    pts, on = np.full((len(at), 2), np.nan), np.full((len(at), 3), np.nan)
    gap = 4                                       # px: the step is looked for across this much
    far = np.roll(D, -side * gap, 1)
    near = np.where(np.isfinite(D), D, 0)
    step = (far - near > (15 if rim else jump)) & np.isfinite(D) & ((np.abs(X[..., 0]) > 18) | (X[..., 1] > 7) if rim else (np.abs(X[..., 0]) < 16) & (X[..., 2] > 2))
    yy, xx = np.nonzero(step)
    h = X[yy, xx, 1]
    for i, y in enumerate(at):
        m = np.abs(h - y) < .5
        if m.sum() < 3:
            continue
        k = xx[m] * side
        top = k >= np.quantile(k, .9)
        pts[i], on[i] = [side * k[top].mean(), yy[m][top].mean()], X[yy[m][top], xx[m][top]].mean(0)
    ok = np.isfinite(pts[:, 0])
    if ok.sum() > 8:                              # even along itself
        g = np.exp(-np.arange(-3, 4) ** 2 / 4.5)
        for a in (0, 1):
            v = np.convolve(np.pad(np.interp(np.arange(len(at)), np.flatnonzero(ok), pts[ok, a]), 3, mode='reflect', reflect_type='odd'), g / g.sum(), 'valid')
            pts[ok, a] = v[ok]
    return pts, on


def across(pts, side):
    """unit vectors off the nose, in the picture"""
    t = np.gradient(pts, axis=0)
    n = np.stack([t[:, 1], -t[:, 0]], 1)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    return n * np.sign(n[:, :1] * side)


def trace(im, pts, n, stiff=2., reach=REACH, guide=None):
    """mm from each outline point to the picture's edge there: strongest, and even along the outline (dynamic programming).
    reach: how far to look, per point; guide: where the person ends in the picture (mm, nan = unknown), which the edge may miss by about 1.5"""
    ok = np.flatnonzero(np.isfinite(pts[:, 0]) & np.isfinite(n[:, 0]))
    lab = cv2.GaussianBlur(cv2.cvtColor(im.astype(np.float32) / 255, cv2.COLOR_BGR2LAB), (0, 0), .35 / PX)
    q = pts[ok][:, None] + n[ok][:, None] * (OFF / PX)[None, :, None]
    S = cv2.remap(lab, q[..., 0].astype(np.float32), q[..., 1].astype(np.float32), cv2.INTER_LINEAR)
    S = cv2.GaussianBlur(S, (0, 0), sigmaX=1.5, sigmaY=.8)
    G = np.linalg.norm(np.gradient(S, axis=1), axis=2)
    G = G / np.maximum(np.quantile(G, .985, axis=1, keepdims=True), 1e-3)
    E = -np.minimum(G, 3) + .012 * np.abs(OFF)[None]
    far = np.broadcast_to(np.asarray(reach, float), len(pts))[ok][:, None]
    E = E + np.where((OFF[None] > far) | (OFF[None] < -REACH if guide is None else False), 50, 0)
    if guide is not None:
        g = guide[ok][:, None]
        E = E + np.where(np.isfinite(g), np.clip(np.abs(OFF[None] - g) - 1.5, 0, 5), 3)
    cost, back = E[0].copy(), []
    move = stiff * (OFF[:, None] - OFF[None]) ** 2
    for e in E[1:]:
        c = cost[None] + move
        back.append(c.argmin(1))
        cost = c.min(1) + e
    k = [int(cost.argmin())]
    for b in back[::-1]:
        k.append(int(b[k[-1]]))
    k = np.array(k[::-1])
    out, sure = np.full(len(pts), np.nan), np.full(len(pts), np.nan)
    out[ok], sure[ok] = OFF[k], G[np.arange(len(ok)), k]
    return out, sure


def reach(D, pts, n):
    """how far off the head's outline an edge can still be the nose's: nan where the far cheek ends close behind it, so the two can't be told apart"""
    q = np.nan_to_num(pts[:, None] + n[:, None] * (OFF / PX)[None, :, None], nan=-99).astype(np.float32)
    d = cv2.remap(np.where(np.isfinite(D), 0, 1).astype(np.float32), q[..., 0], q[..., 1], cv2.INTER_NEAREST, borderValue=0)
    out = np.where(OFF[None] > .3, d, 0) > .5
    rim = np.where(out.any(1), OFF[out.argmax(1)], 99)
    return np.where(rim < 1, REACH, np.where(rim > 5, np.minimum(rim - 2.5, REACH), np.nan)), rim < 1


def cut(photo, cam):
    M = np.float32([[1 / cam.scale, 0, -cam.org[0] / cam.scale], [0, 1 / cam.scale, -cam.org[1] / cam.scale]])
    if cam.scale > 1.2:
        photo = cv2.GaussianBlur(photo, (0, 0), .4 * cam.scale)
    return cv2.warpAffine(photo, M, (cam.n, cam.n), flags=cv2.INTER_LINEAR)


def files(share):
    """photo-<i> of the States view: the photos with a face, by name"""
    import face
    det, out = face.detector(), []
    import glob
    for f in sorted(glob.glob(f'{share}/Head/jpg/*.jpg')):
        if face.detect(det, cv2.imread(f))[0] is not None:
            out.append(f)
    return out


def own_picture(folder, name, p, i):
    """the head's skin picture at the photo's first pose (States view, close up), back in the photo's pixels"""
    f = os.path.join(folder, 'states', f'eyes-{p["source"]}-0-{name}-skin.webp')
    if not os.path.exists(f):
        return None
    im = cv2.imread(f, cv2.IMREAD_UNCHANGED).astype(np.float32)
    im = im[..., :3] * (im[..., 3:] / 255) + 90 * (1 - im[..., 3:] / 255) if im.shape[2] == 4 else im
    L = np.array(p['his'])
    tall = np.ptp(L[:, 1])
    w = .92 * tall
    s = im.shape[1] / w
    c = (L[33] + L[263]) / 2 - [0, .02 * tall]
    o = c - [w / 2, w * im.shape[0] / im.shape[1] / 2]
    return cv2.warpAffine(im, np.float32([[1 / s, 0, o[0]], [0, 1 / s, o[1]]]), (p['w'], p['h'])).astype(np.uint8)


def main(share, names, check=None):
    pairs = [p for p in json.load(open(KEEP)) if p['source'].startswith('photo')]
    first = names[0]
    assert all(first in p['ours'] for p in pairs), f'run overlay:states --measure with {first}'
    model = json.load(open(os.path.expanduser('~/.cache/owyn-ai/overlay/reading/head-owyn-b17-model3d.json')))
    H = {n: load_head(share, n) for n in names}
    v, f, mid, mm = H[first]
    scans = f'{share}/source/head-owyn-b13/scans-placed.npz'
    if os.path.exists(scans):                     # placed on the head's face by scans.py
        s = np.load(scans)
        for n, a, b in (('scan 1', 'a', 'af'), ('scan 2', 'b', 'bf')):
            H[n] = (s[a] * mm + mid, s[b].astype(int), mid, mm)
    list_ = files(share)
    rows, kept = [], {}
    for p in sorted(pairs, key=lambda p: yaw(np.array(p['pose']['R']))):
        i = int(p['source'].split('-')[1])
        if abs(yaw(np.array(p['pose']['R']))) < 30:
            continue
        v, f, mid, mm = H[first]
        cam = Camera(p, np.array(p['pose']['R']), np.array(p['pose']['t']), mid, mm)
        photo = cv2.imread(list_[i])
        side = 1 if cam.work(mid[None] + [[0, 0, 30 * mm]])[0, 0] > cam.work(mid[None])[0, 0] else -1
        mask = person(photo, np.array(p['his']))
        R, t, rms, seen, q = settle(p, model, first, H[first], photo, mask, side)
        if seen >= ENOUGH:
            kept[os.path.basename(list_[i])] = {'R': R.tolist(), 't': t.tolist(), 'fy': q['fy']}
        a, cam = yaw(R), Camera(q, R, t, mid, mm)
        im = cut(photo, cam)
        got = {}
        for n, (v, f, mid, mm) in H.items():
            D, X = depth_map(cam, v, f, mid, mm)
            pts, _ = outline(D, X, side)
            if n == first:
                base, nrm = pts, across(pts, side)
                far, bare = reach(D, pts, nrm)
                base = np.where(np.isfinite(far)[:, None], pts, np.nan)
                g = ends(cut(mask, cam), pts, nrm)
                edge, sure = trace(im, base, nrm, reach=far, guide=np.where(bare, g, 0) if bare.sum() > 12 else None)
                got[n] = edge
            else:
                got[n] = edge - ((pts - base) * nrm).sum(1) * PX
        zero = None
        own = check and own_picture(check, first, p, i)
        if own is not None and own is not False:
            R0, t0 = np.array(p['pose']['R']), np.array(p['pose']['t'])
            v, f, mid, mm = H[first]
            c0 = Camera(p, R0, t0, mid, mm)
            b0, _ = outline(*depth_map(c0, v, f, mid, mm), side)
            zero, _ = trace(cut(own, c0), b0, across(b0, side), reach=3)
        rows.append((p['source'], a, got, sure, zero))
        print(f'{p["source"]}: turned {a:.0f} deg (first pose {yaw(np.array(p["pose"]["R"])):.0f}), far forehead, brow and cheek left {rms:.1f} mm off at {seen} heights, lens x {q["fy"] / p["fy"]:.2f}, {PX / cam.scale:.2f} mm per photo px')
    json.dump(kept, open(POSES, 'w'))
    for n in H:
        print(f'\n{n}: his outline outside (+) the head\'s, mm')
        print('  under the eyes ' + ' '.join(f'{r[0][6:]:>2s}/{r[1]:+3.0f}' for r in rows) + '   median')
        for k in range(1, len(AT), 3):
            q = [np.nanmean(r[2][n][k - 1:k + 2]) if np.isfinite(r[2][n][k - 1:k + 2]).any() else np.nan for r in rows]
            print(f'  {AT[k]:+6.0f}         ' + ' '.join(f'{x:+6.1f}' for x in q) + f'   {np.nanmedian(q):+5.1f}')
    if any(r[4] is not None for r in rows):
        print(f'\nfinder on {first}\'s own picture (should be 0)')
        for k in range(1, len(AT), 3):
            print(f'  {AT[k]:+6.0f}         ' + ' '.join(f'{np.nanmean(r[4][k - 1:k + 2]) if r[4] is not None else np.nan:+6.1f}' for r in rows))
    return rows


def self_test():
    # an edge 2 mm outside a slanted outline is found there
    pts = np.stack([200 + .3 * np.arange(len(AT)) * 5, 100 + 5. * np.arange(len(AT))], 1)
    n = across(pts, 1)
    yy, xx = np.mgrid[0:460, 0:460]
    d = ((np.dstack([xx, yy]) - pts[0]) @ n[5]) * PX
    im = np.where((d < 2)[..., None], [120, 150, 200], [60, 90, 130]).astype(np.uint8)
    got, _ = trace(im, pts, n)
    assert np.nanmax(np.abs(got - 2)) < .3, got
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif len(a) > 1:
        c = a[a.index('--check') + 1] if '--check' in a else None
        main(a[0], [x for x in a[1:] if x not in ('--check', c)], c)
    else:
        sys.exit(__doc__)
