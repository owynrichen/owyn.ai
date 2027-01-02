"""head-owyn-g2's shape: head-owyn-g1-full with what his photos and videos still had against it (owyn-9ah.187; docs/art/pipeline.md, head-owyn-g2). Mac, numbers only.

  ~/.cache/owyn-ai/capture-py/bin/python tools/gnm/tidy.py <share root>      writes source/head-owyn-g2/wrap.npz for head_g1_build.py
  ... tidy.py --self-test

Each change is a smooth movement of the space round a part, so what nobody sees goes along and nothing folds; the keys are turned with it and the ones that
end on something still do (wrap.py, keys). Sizes are P: face mm, x to his left, y up from between the eyeballs, z forward.
- jaw    the fit took the beard for skin (both scans show its surface at the same width), and the client grows a beard on top: mouth, jaw and chin narrower
- mouth  up with the chin, its corners more; both lips thinner, the line between them keeps its shape
- eyes   each by itself: the lids nearer the nose over an eyeball that stays, the upper lid lower
- shut   the rims of a shut upper lid had kinks, and from below it left a sliver of the eye open: they run evenly now and it closes a little further
- brows  his left one higher than his right
- jaw key  the chin goes further for the same opening of the lips: in the reading his jaw does more of the work than ours (docs/architecture/lipsync-spec.md 5.9)
- beard  where it starts on cheek and sideburn: the line along which his photos get their hair texture, 10-13 mm in front of ours beside the ear
         and 8 mm lower beside the mouth; it comes in over a centimetre, and the sideburns stay thinner than the chin
PRIVACY: reads and writes his shape. Share only.
"""
import os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, '../mirror')]
from depth_fit import Head, smooth  # noqa: E402
import wrap as W  # noqa: E402

P = {'NARROW': ((-46, 0), (-60, .065), (-70, .095), (-80, .112), (-95, .115), (-112, .085), (-130, 0)),          # height: share of the width that goes
     'RISE': ((14, .6), (5.5, 1.5), (0, 3.6), (-7.5, 4.9), (-40, 5.)),                                       # over the lips' line: mm up
     'TEETH': 2.25, 'JAW': .18, 'CORNER': 1.3, 'IN': (.25, .35), 'LID': (.062, .042), 'SHUT': .7, 'EVEN': 12, 'BROW': (1.9, -.5),                                  # his left, his right
     'EDGE': ((-10, -39), (-22, -35), (-30, -32), (-38, -28), (-46, -20), (-54, -10), (-58, 1), (-61, 13), (-65, 25)),      # height: how far forward his beard comes
     'FADE': (-4.5, 8.), 'SIDEBURN': .75, 'LENGTH': .0055}
SIDES = (('Left', 1), ('Right', -1))


def along(table, x):
    t = np.array(sorted(table))
    return np.interp(x, t[:, 0], t[:, 1])


def soft(table, x, r):
    """the table with its bends rounded over r mm"""
    return np.mean([along(table, x + d) for d in np.linspace(-r, r, 7)], 0)


def lips(h):
    """the line where the lips meet: height by distance from the middle, and its half width"""
    jaw = -h.K['jawOpen'][:, 1]
    low = smooth(.12, .5, jaw / jaw.max())
    on = np.linalg.norm(h.K['lipClosed'], axis=1) > .2
    up, lo = np.flatnonzero(on & (low < .35)), np.flatnonzero(on & (low >= .35))
    d = np.linalg.norm(h.V[up][:, None] - h.V[lo][None], axis=2)
    s = h.V[np.r_[up[d.min(1) < 1.3], lo[d.min(0) < 1.3]]]
    s = s[s[:, 2] > np.quantile(s[:, 2], .1)]
    half = float(np.abs(s[:, 0]).max())
    return np.polyfit(s[:, 0], s[:, 1], 4), half


def move(h, eyes, p=P):
    """where every vertex goes, and the share of its blink each upper lid already makes at rest"""
    V = h.V.copy()
    X, Y, Z = h.V.T
    line, half = lips(h)
    u = Y - np.polyval(line, np.clip(X, -half, half))
    front = smooth(-58, -18, Z)
    low = smooth(-136, -114, Y)
    V[:, 1] += soft(p['RISE'], u, 1.5) * front * low * (1 - smooth(12, 22, u)) * (1 - smooth(36, 62, np.abs(X)))
    V[:, 1] += p['CORNER'] * np.exp(-((np.abs(X) - half) / 7) ** 2 - (u / 7) ** 2) * front
    V[:, 0] *= 1 - soft(p['NARROW'], Y, 5) * smooth(-88, -58, Z)
    for (_, s), (c, r), much, up in zip(SIDES, eyes, p['IN'], p['BROW']):
        w = h.V - c
        V[:, 0] -= s * much * (1 - smooth(15, 32, np.hypot(w[:, 0], w[:, 1] * 1.2))) * smooth(-16, 0, w[:, 2]) * smooth(3, 12, X * s)
        V[:, 1] += up * np.exp(-((w[:, 0] * s + 1) / 19) ** 4 - ((w[:, 1] - 17) / 9.5) ** 2) * smooth(6, 11, w[:, 1]) * smooth(-30, -8, Z)
    return V


def clear(V, V0, eyes, least=.45):
    """no lid nearer to its eyeball than before, or than `least`"""
    for c, r in eyes:
        d0 = np.linalg.norm(V0 - c, axis=1)
        for _ in range(3):
            w = V - c
            d = np.linalg.norm(w, axis=1)
            bad = (d < np.minimum(d0, r + least)) & (d0 < r + 6) & (V0[:, 2] > c[2] - 2)
            V[bad] += w[bad] * (np.minimum(d0, r + least)[bad] / d[bad] - 1)[:, None]
    return V


def shut(V, b, T, c, r, p=P):
    """the blink b with its end put right: in the shut eye the two rims of the upper lid (skin to edge, edge to lining) run without kinks, and it closes
    `SHUT` mm further, so nothing of the eye shows from below"""
    O, S = V - c, V + b - c
    f = np.cross(O[T[:, 1]] - O[T[:, 0]], O[T[:, 2]] - O[T[:, 0]])
    f /= np.maximum(np.linalg.norm(f, axis=1, keepdims=True), 1e-9)   # of the open eye
    kind = np.where((f[:, 1] < -.6) & (f[:, 2] < .6), 1, np.where(f[:, 2] > .3, 0, 2))      # skin, edge, lining
    R = np.linalg.norm(S, axis=1)
    lid = (b[:, 1] < -.3) & (np.linalg.norm(O, axis=1) < r + 6)
    E = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1)
    own = np.tile(np.arange(len(T)), 3)
    o = np.lexsort(E.T[::-1])
    i = np.flatnonzero((E[o][1:] == E[o][:-1]).all(1))
    e, k0, k1 = E[o[i]], kind[own[o[i]]], kind[own[o[i + 1]]]
    off, seen = np.zeros_like(S), np.zeros(len(V), bool)
    for other in (0, 2):
        rim = e[((k0 == 1) & (k1 == other) | (k1 == 1) & (k0 == other)) & lid[e].all(1)]
        q = S.copy()
        for turn in range(2 * p['EVEN']):                         # out and back again: kinks go, the curve stays
            total, count = np.zeros_like(S), np.zeros(len(V))
            for a, z in ((0, 1), (1, 0)):
                np.add.at(total, rim[:, a], q[rim[:, z]])
                np.add.at(count, rim[:, a], 1)
            on = count == 2
            q[on] += (.5 if turn % 2 == 0 else -.52) * (total[on] / 2 - q[on])
        new = on & ~seen
        off[new], seen = (q - S)[new], seen | on
    off[:, 0] = 0
    off *= np.minimum(1, .9 / np.maximum(np.linalg.norm(off, axis=1), 1e-9))[:, None]    # at the corners the rims really turn
    edge = np.flatnonzero(seen)
    d = np.linalg.norm(S[:, None] - S[edge][None], axis=2)
    g = np.exp(-(d / 1.5) ** 2)
    share = (g @ off[edge]) / np.maximum(g.sum(1), 1e-9)[:, None] * np.exp(-(d.min(1) / 2.5) ** 2)[:, None]
    share[edge] = off[edge]
    moves = smooth(-.3, -2, b[:, 1])
    N = S + share * moves[:, None]
    R = np.linalg.norm(N, axis=1)
    N[:, 1] -= p['SHUT'] * smooth(9, 1, d.min(1)) * smooth(-1, -5, b[:, 1])
    N *= (R / np.maximum(np.linalg.norm(N, axis=1), 1e-9))[:, None]
    return N + c - V, (len(edge), float(np.linalg.norm(off, axis=1).max()))


def compute(h, eyes, p=P):
    V0 = h.V
    V = clear(move(h, eyes, p), V0, eyes)
    K = W.keys(h, V0, V, np.ones(h.n), eyes, eyes, True)
    for (nm, _), share in zip(SIDES, p['LID']):                   # the lid a little way down its own path; the blink has that much less to do
        b = K['eyeBlink' + nm].copy()
        upper = smooth(.05, .6, -b[:, 1])[:, None]
        d = b * share * upper
        V = V + d
        K['eyeBlink' + nm] = b - d
    for (nm, _), (c, r) in zip(SIDES, eyes):
        K['eyeBlink' + nm], most = shut(V, K['eyeBlink' + nm], h.T, c, r)
        print(f'shut {nm}: {most[0]} points along the rims of the upper lid, moved by up to {most[1]:.2f} mm')
    line, half = lips(h)
    u = V0[:, 1] - np.polyval(line, np.clip(V0[:, 0], -half, half))
    K['jawOpen'] = K['jawOpen'] * (1 + p['JAW'] * smooth(-9, -24, u))[:, None]
    return V, K


def beard(V, old, length, scalp, p=P):
    """density and length (m) per vertex; on scalp, moustache, chin and neck they stay"""
    X, Y, Z = V.T
    behind = soft(p['EDGE'], Y, 2) - Z
    most = p['SIDEBURN'] + (1 - p['SIDEBURN']) * smooth(-44, -60, Y)
    new = np.maximum(smooth(*p['FADE'], behind) * most, np.where(behind > 12, old, 0))
    k = smooth(23, 28, np.abs(X)) * smooth(-3, -12, Y) * smooth(-80, -72, Y) * smooth(-56, -50, Z) * (scalp < .5)
    d = old + (new - old) * k
    d[d < .02] = 0
    return d, np.where((d > 0) & (length <= 0), p['LENGTH'] * (.5 + .5 * d), length)


def on_vertices(path, V, names):
    """attributes of a raw GLB's head, for vertices V at the same places (face mm round any middle)"""
    from scipy.spatial import cKDTree
    sys.path.insert(0, os.path.join(HERE, '../realism'))
    import texture as tx
    j, B = tx.split(open(path, 'rb').read())
    a = next(m for m in j['meshes'] if m['name'].endswith('-head'))['primitives'][0]['attributes']
    e = np.array([next(n['translation'] for n in j['nodes'] if n.get('name', '').endswith(k)) for k in ('eye-L', 'eye-R')])
    Q = (tx.accessor(j, B, a['POSITION']) - e.mean(0)) / np.linalg.norm(e[0] - e[1]) * W.EYES
    d, i = cKDTree(Q).query(V)
    assert d.max() < .02, f'not this head ({d.max():.3f} mm)'
    return [tx.accessor(j, B, a[k])[i, 0].astype(float) for k in names]


def main(share):
    w = np.load(f'{share}/source/head-owyn-g1/wrap.npz')
    full, names = w['g1-full'], w['names'].tolist()
    h = Head(full, w['T'], {k: v.astype(float) for k, v in zip(names, w['g1-full_K'])})
    assert h.n == len(full), 'two vertices at one place'
    g = W.ours(share, 'head-owyn-g1-full')
    eyes = [(g[k]['P'].mean(0), float(np.linalg.norm(g[k]['P'] - g[k]['P'].mean(0), axis=1).mean())) for k in ('eye-L', 'eye-R')]
    mid = (w['old_eyes'] + w['g1-full_eyes']).mean(0)
    eyes = [(c - (eyes[0][0] + eyes[1][0]) / 2 + mid, r) for c, r in eyes]
    V, K = compute(h, eyes)
    old = on_vertices(f'{share}/export/models/head-owyn-g1-full.raw.glb', h.V - mid, ('_BEARD', '_BEARDLEN', '_SHELLSCALP'))
    d, length = beard(V, *old)
    line, half = lips(h)
    rise = np.array([0, P['TEETH'], 0])
    back = lambda a: (lambda o: (o.__setitem__(h.first, a), o)[1])(np.zeros_like(a))
    n0, n1 = (np.cross(q[h.T[:, 1]] - q[h.T[:, 0]], q[h.T[:, 2]] - q[h.T[:, 0]]) for q in (h.V, V))
    f = (n0 * n1).sum(1) < 0
    print(f'moved: most {np.linalg.norm(V - h.V, axis=1).max():.2f} mm; triangles turned over {f.sum()}, in sight {h.front[h.T[f]].all(1).sum()}; lips {2 * half:.1f} wide, teeth up {rise[1]:.2f}; beard thicker on {(d > old[0] + .1).sum()} vertices, thinner on {(d < old[0] - .1).sum()}')
    os.makedirs(f'{share}/source/head-owyn-g2', exist_ok=True)
    np.savez_compressed(f'{share}/source/head-owyn-g2/wrap.npz', rest=w['rest'], T=w['T'], old_eyes=w['old_eyes'], names=w['names'], g2=back(V), beard=back(d), beardlen=back(length), g2_eyes=w['g1-full_eyes'],
                        g2_teeth=w['g1-full_teeth'] + rise, g2_K=np.stack([back(K[k]) for k in names]).astype(np.float32))


def self_test():
    a = np.linspace(-20, 20, 41)
    assert np.allclose(along(((10, 1.), (-10, 0.)), np.array([-30, 0, 30])), [0, .5, 1])
    assert np.abs(np.diff(soft(P['NARROW'], a * 3 - 80, 5))).max() < .02 and soft(P['NARROW'], np.array([0.]), 5)[0] == 0
    c, r = np.zeros(3), 12.
    v0 = np.array([[0, 0, 13.], [0, 0, 20.], [0, 12.2, 1.]])
    v = clear(v0 * .9, v0, [(c, r)])
    assert abs(np.linalg.norm(v[0]) - 12.45) < 1e-9 and np.allclose(v[1], v0[1] * .9) and abs(np.linalg.norm(v[2]) - np.linalg.norm(v0[2])) < 1e-9
    v = np.array([[60., -30, -20], [60, -30, -45], [30, -50, 8], [10, -90, 10]])
    d, n = beard(v, np.array([0, 0, .8, 1.]), np.array([0, 0, .008, .008]), np.zeros(4))
    assert d[0] == 0 and d[1] == P['SIDEBURN'] and d[2] < .1 and d[3] == 1 and n[1] > .004 and n[3] == .008, (d, n)
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif len(a) == 1:
        main(a[0])
    else:
        sys.exit(__doc__)
