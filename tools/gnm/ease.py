"""head-owyn-g3's keys: head-owyn-g2 with what Owyn saw in his debug presets put right (owyn-9ah.190; docs/art/pipeline.md, head-owyn-g3). Mac, numbers only.

  ~/.cache/owyn-ai/capture-py/bin/python tools/gnm/ease.py <share root>      writes source/head-owyn-g3/wrap.npz for head_g1_build.py
  ... ease.py --self-test

The face at rest is g2's, so skin, beard, glasses and hats stay. Measured against his depth take (tools/mirror/depth_fit.py run). Sizes are P: face mm.
- jawLeft, jawRight, jawForward   the whole throat slid along with the chin. Now the chin goes as far as before, the cheeks follow by half (his: 0.6) and
                                  the throat fades out under the jaw (his moves 1 mm beside the windpipe while the chin moves 9)
- eyeSquint*                      the lids met in the middle and stayed 2-3 mm open at the corners: now an even slit
- mouthSmile*, mouthStretch*, mouthUpperUp*, mouthSmirk*, corrSmileJaw*   neighbours at the mouth's corner moved by very different amounts, which
                                  creased and turned the skin there: their movement runs evenly round the corner
PRIVACY: reads and writes his shape. Share only.
"""
import os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, '../mirror')]
from depth_fit import Head, smooth  # noqa: E402

P = {'SIDE': .45, 'THROAT': (-26., -2.), 'JAWLINE': (-108., -94.),
     'SQUINT_MID': .76, 'SQUINT_CORNER': (1.8, 1.35), 'LID': .4,
     'CORNER': (5., 18.), 'STRETCH': (3., 15.), 'TURNS': 10}
SIDES = (('Left', 1), ('Right', -1))
JAW = ('jawLeft', 'jawRight', 'jawForward')
CORNER = tuple(k + s for k in ('mouthSmile', 'mouthStretch', 'mouthUpperUp', 'mouthSmirk', 'corrSmileJaw') for s in ('Left', 'Right'))


def jaw_share(V, p=P):
    """0-1: how much of the jaw's own sideways or forward movement the skin makes"""
    X, Y, Z = np.abs(V[:, 0]), V[:, 1], V[:, 2]
    line = p['JAWLINE'][0] + (p['JAWLINE'][1] - p['JAWLINE'][0]) * smooth(10, 40, X)
    back = np.maximum(smooth(24, 46, X), smooth(-8, -45, Z))
    return smooth(line + p['THROAT'][0], line + p['THROAT'][1], Y) * (1 - p['SIDE'] * back)


def corner(h):
    """the mouth's corners: half its width, height and depth"""
    jaw = -h.K['jawOpen'][:, 1]
    low = smooth(.12, .5, jaw / jaw.max())
    on = np.linalg.norm(h.K['lipClosed'], axis=1) > .2
    up, lo = np.flatnonzero(on & (low < .35)), np.flatnonzero(on & (low >= .35))
    d = np.linalg.norm(h.V[up][:, None] - h.V[lo][None], axis=2)
    s = h.V[np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]]]
    half = float(np.abs(s[:, 0]).max())
    return np.r_[half, s[np.abs(s[:, 0]) > half - 2][:, 1:].mean(0)]


def squint(h, k, much, c, r, p=P):
    """an even slit: less in the middle, more towards the corners"""
    w = h.V - c
    lid = (1 - smooth(4, 10, np.linalg.norm(w, axis=1) - r)) * (w[:, 2] > 0)
    dx = np.abs(w[:, 0])
    f = p['SQUINT_MID'] + (much - p['SQUINT_MID']) * smooth(5, 11, dx) * (1 - smooth(13, 17, dx))
    q = h.relax(k * (1 + lid * (f - 1))[:, None], 1) * lid[:, None] + k * (1 - lid)[:, None]
    for _ in range(3):                                            # never into the eyeball, nor nearer than it was at rest
        u = h.V + q - c
        d = np.linalg.norm(u, axis=1)
        least = np.minimum(r + p['LID'], np.linalg.norm(w, axis=1))
        bad = (d < least) & (np.abs(q).sum(1) > 0)
        q[bad] += u[bad] * (least[bad] / d[bad] - 1)[:, None]
    return q


def compute(h, eyes, p=P):
    """{key: movement} of the keys that change"""
    out, share = {}, jaw_share(h.V, p)[:, None]
    for k in JAW:
        out[k] = h.K[k] * share
    for (nm, _), much, (c, r) in zip(SIDES, p['SQUINT_CORNER'], eyes):
        out['eyeSquint' + nm] = squint(h, h.K['eyeSquint' + nm], much, c, r, p)
    at = corner(h)
    away = np.stack([np.linalg.norm((h.V - at * [s, 1, 1]) * [1, 1, .6], axis=1) for s in (1, -1)])
    for k in CORNER:
        near = (1 - smooth(*p['STRETCH' if 'Stretch' in k else 'CORNER'], away)).sum(0)[:, None]
        end = away[0 if k.endswith('Left') else 1] < 4
        q = h.relax(h.K[k], p['TURNS'])                           # the corner still goes as far as it did
        q *= min(1.2, np.linalg.norm(h.K[k][end].mean(0)) / max(np.linalg.norm(q[end].mean(0)), 1e-9))
        out[k] = near * q + (1 - near) * h.K[k]
    for k, q in out.items():
        q[np.linalg.norm(q, axis=1) < .03] = 0
    return out


def main(share):
    w = dict(np.load(f'{share}/source/head-owyn-g2/wrap.npz'))
    names = w['names'].tolist()
    h = Head(w['g2'], w['T'], {k: v.astype(float) for k, v in zip(names, w['g2_K'])})
    assert h.n == len(w['g2']), 'two vertices at one place'
    import wrap as W
    g = W.ours(share, 'head-owyn-g2')
    eyes = [(g[k]['P'].mean(0), float(np.linalg.norm(g[k]['P'] - g[k]['P'].mean(0), axis=1).mean())) for k in ('eye-L', 'eye-R')]
    mid = (w['old_eyes'] + w['g2_eyes']).mean(0)
    eyes = [(c - (eyes[0][0] + eyes[1][0]) / 2 + mid, r) for c, r in eyes]
    new, K = compute(h, eyes), w['g2_K'].copy()
    for k, q in new.items():
        full = np.zeros_like(w['g2'])
        full[h.first] = q
        print(f'{k:18s} most {np.linalg.norm(q, axis=1).max():5.2f} mm (was {np.linalg.norm(h.K[k], axis=1).max():5.2f}), changed by up to {np.linalg.norm(q - h.K[k], axis=1).max():.2f}')
        K[names.index(k)] = full
    os.makedirs(f'{share}/source/head-owyn-g3', exist_ok=True)
    np.savez_compressed(f'{share}/source/head-owyn-g3/wrap.npz', **{k.replace('g2', 'g3'): v for k, v in w.items() if k != 'g2_K'}, g3_K=K)


def self_test():
    v = np.array([[0, -95., 12], [0, -138, -25], [45, -85, -20], [36, -118, -20], [0, -122, -22]])
    s = jaw_share(v)
    assert s[0] > .98 and s[1] == 0 and .5 < s[2] < .75 and s[3] < .15 and .2 < s[4] < .7, s
    assert set(JAW) & set(CORNER) == set()
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif len(a) == 1:
        main(a[0])
    else:
        sys.exit(__doc__)
