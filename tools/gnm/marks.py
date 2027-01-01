"""The same face landmarks on our head and on a GNM fit, as places on each surface, for wrap.py (docs/art/research-google-gnm.md).

  ~/.cache/owyn-ai/likeness-py/bin/python tools/gnm/marks.py <in.npz> <out.npz>
  ... marks.py him <in.npz> <out.npz> [<surface> ...]

in.npz: for each surface s in `names`: <s>_V (face mm), <s>_F, <s>_C (0-1 grey per triangle). Both are drawn in the same clay from the same cameras and read
by the same detector, so what it gets wrong it gets wrong on both. out.npz: <s> (468 x 3, nan where too few views agree) and <s>_off (px).
him: the same through the photos' own cameras (in.npz: cams, lens, his: his landmarks there): where his landmarks meet in space, and where each
surface's do when it is drawn at those places. Their difference is his shape against that surface, the detector's habits taken out.
"""
import os, sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, d) for d in ('../overlay', '../capture', '.')]
from states import clay  # noqa: E402

VIEWS = [(y, p) for p in (-14, 0, 14) for y in (-32, -16, 0, 16, 32)]
SIZE, FAR, LENS = 900, 600., 2100.


def camera(yaw, pitch):
    a, b = np.radians([yaw, pitch])
    eye = np.array([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)]) * FAR + [0, -28, 0]
    z = np.array([0, -28, 0]) - eye
    z /= np.linalg.norm(z)
    x = np.cross(z, [0, 1, 0])
    x /= np.linalg.norm(x)
    R = np.stack([x, np.cross(z, x), z])
    return np.column_stack([R, -R @ eye])


def solve(rows, K, least=5, within=4.):
    """where lines of sight meet; views that disagree are dropped one at a time"""
    rows = list(rows)
    while len(rows) >= least:
        A = np.concatenate([[u[0] * M[2] - M[0], u[1] * M[2] - M[1]] for u, M in ((np.linalg.solve(K, [*p, 1])[:2], M) for p, M in rows)])
        X = np.linalg.svd(A)[2][-1]
        X = X[:3] / X[3]
        e = [np.linalg.norm((lambda q: q[:2] / q[2])(K @ (M[:, :3] @ X + M[:, 3])) - p) for p, M in rows]
        if max(e) <= within:
            return X, float(np.mean(e))
        rows.pop(int(np.argmax(e)))
    return np.full(3, np.nan), np.nan


def near(rows, soft=10.):
    """the place nearest to all lines of sight, px; views that are far off count less and less. The detector draws a turned face's far side
    centimetres off, so no view is trusted alone"""
    X = solve(rows[:0], None)[0]
    if len(rows) < 4:
        return X
    w = np.ones(len(rows))
    for _ in range(25):
        A = np.concatenate([v * np.stack([u[0] * M[2] - M[0], u[1] * M[2] - M[1]]) for v, (u, M) in zip(w, ((np.linalg.solve(K, [*p, 1])[:2], M) for p, M, K in rows))])
        X = np.linalg.svd(A)[2][-1]
        X = X[:3] / X[3]
        e = np.array([np.linalg.norm((lambda q: q[:2] / q[2])(K @ (M[:, :3] @ X + M[:, 3])) - p) for p, M, K in rows])
        w = np.sqrt(1 / (1 + (e / max(soft, 1e-6)) ** 2))
    return X


def main(src, out):
    import face
    d, det, res = np.load(src), face.detector(), {}
    K = np.array([[LENS, 0, SIZE / 2], [0, LENS, SIZE / 2], [0, 0, 1.]])
    for s in d['names']:
        V, F, C = d[f'{s}_V'], d[f'{s}_F'], d[f'{s}_C']
        parts = [(F[C == c], (c * .72 / .7, c, c * .97)) for c in np.unique(C)]
        seen = [[] for _ in range(468)]
        found = 0
        for v in VIEWS:
            M = camera(*v)
            im = clay(V, parts, np.r_[M, [[0, 0, 0, 1]]], K, (0, 0, SIZE), (SIZE, SIZE), over=1)
            a = im[..., 3:] / 255
            q, _ = face.detect(det, (im[..., 2::-1] * a + 70 * (1 - a)).astype(np.uint8))
            if q is not None:
                found += 1
                for i in range(468):
                    seen[i].append((q[i], M))
        X = [solve(r, K) for r in seen]
        res[str(s)], res[f'{s}_off'] = np.array([x[0] for x in X]), np.array([x[1] for x in X])
        print(f'{s}: face in {found} of {len(VIEWS)} views, {np.isfinite(res[str(s)][:, 0]).sum()} landmarks, {np.nanmedian(res[f"{s}_off"]):.2f} px')
    np.savez(out, **res)


def him(src, out, *only):
    import face
    from states import crop_of
    d, det, res = np.load(src), face.detector(), {}
    his, cams, lens = d['his'], d['cams'], d['lens']
    meet = lambda P: np.array([near([(p[i], M, K) for p, M, K in zip(P, cams, lens) if p is not None]) for i in range(468)])
    res['him'] = meet(his)
    for s in only or d['names']:
        V, F, C = d[f'{s}_V'], d[f'{s}_F'], d[f'{s}_C']
        parts = [(F[C == c], (c * .72 / .7, c, c * .97)) for c in np.unique(C)]
        P = []
        for lm, M, K in zip(his, cams, lens):
            crop, size = crop_of(lm)
            im = clay(V, parts, np.r_[M, [[0, 0, 0, 1]]], K, crop, size, over=1)
            a = im[..., 3:] / 255
            q, _ = face.detect(det, (im[..., 2::-1] * a + 70 * (1 - a)).astype(np.uint8))
            P.append(None if q is None else q * crop[2] / size[0] + crop[:2])
        res[str(s)] = meet(P)
        res[f'{s}_px'] = np.array([np.full((478, 2), np.nan) if p is None else p for p in P])
        print(f'{s}: face in {sum(p is not None for p in P)} of {len(P)} photos\' places')
    np.savez(out, **res)


if __name__ == '__main__':
    a = sys.argv[1:]
    if len(a) >= 3 and a[0] == 'him':
        him(*a[1:])
    elif len(a) == 2:
        main(*a)
    else:
        sys.exit(__doc__)
