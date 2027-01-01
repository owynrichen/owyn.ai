"""The movement in a GNM fit beside his real movement (phone depth) and what our keys make (docs/art/research-google-gnm.md). Numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/gnm/moves.py held <share root> <depth folder> <head.raw.glb> <fit>
  ... moves.py clip <share root> <fit> [<word or second> ...]                  lips, corners, chin, brows per moment, mm from his quiet frames
  ... moves.py --self-test

depth folder: tools/mirror/depth_fit.py run, with the same head. `held`: per item, how much of his movement GNM's single front view found
(100 % = all of it, as depth_fit.py score), and how far lips, cheeks and chin come forward. Face mm, in the head's own place.
"""
import json, os, sys
import numpy as np
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, '../mirror')]
from compare import Face, frame, onto, part  # noqa: E402

# where things are on our face at rest (face mm: x, y); mirrored pairs are averaged
SPOTS = {'upper lip': [(0, -62)], 'lower lip': [(0, -72)], 'corners': [(25, -67), (-25, -67)], 'chin': [(0, -98)], 'cheeks': [(38, -45), (-38, -45)], 'inner brows': [(12, 15), (-12, 15)]}


def ties(V, skin, H, ok):
    """for each vertex of H (where ok): the vertices of V round it and their weights"""
    at = np.flatnonzero(skin)
    d, j = cKDTree(V[at]).query(H, 4)
    w = 1 / (d + .3)
    w[~ok] = 0
    return at[j], w / np.maximum(w.sum(1, keepdims=True), 1e-9), d[:, 0]


def movement(d, model, head, rest, like):
    """(n fits, head's vertices, 3): the fits' movement from the `rest` ones, on our head. like: the fit whose relaxed face says which of GNM's
    points lies where on our head, the same for every clip"""
    still = np.median(d['unposed'][rest], 0)
    g = part(np.load(like)['still'].astype(float), model)
    m, s, _ = onto(g, head)
    f = lambda V: V * (60 / np.linalg.norm(eyes_of(still, model)[0] - eyes_of(still, model)[1])) * s
    skin = model['group_skin'] > .5
    j, w, far = ties(m.V, skin, head.V, np.ones(len(head.V), bool))
    # the head held still by forehead, temples and the root of the nose: GNM shares a nod between pose and face
    calm = skin & (m.V[:, 2] > -45) & (np.abs(m.V[:, 0]) < 70) & ((m.V[:, 1] > 26) & (m.V[:, 1] < 60) | (np.abs(m.V[:, 0]) < 9) & (m.V[:, 1] > -20) & (m.V[:, 1] < 4))
    U = f(np.array([settled(v, still, calm) for v in d['unposed'].astype(float)]) - still)
    return np.einsum('vk,nvkc->nvc', w, U[:, j]), far


def settled(V, still, calm):
    """V turned and shifted so that its `calm` points lie on those of `still`"""
    a, b = V[calm].mean(0), still[calm].mean(0)
    u, _, v = np.linalg.svd((V[calm] - a).T @ (still[calm] - b))
    R = (u * [1, 1, np.sign(np.linalg.det(u @ v))]) @ v
    return (V - a) @ R + b


def eyes_of(V, model):
    from compare import ball
    return [ball(V[model[f'group_{s}_eye'] > .5]) for s in ('left', 'right')]


def spot(head, name, U):
    """mean movement (x outward, y up, z forward) of the front skin within 4 mm of a spot"""
    out = []
    for x, y in SPOTS[name]:
        near = np.hypot(head.V[:, 0] - x, head.V[:, 1] - y) < 4
        near &= head.V[:, 2] > head.V[near, 2].max() - 6
        v = U[..., near, :].mean(-2)
        out.append(v * [np.sign(x) or 1, 1, 1])
    return np.mean(out, 0)


def explained(true, got, w):
    """% of the movement's energy"""
    return 100 * (1 - (w * ((true - got) ** 2).sum(1)).sum() / (w * (true ** 2).sum(1)).sum())


def no_turn(P, E, w):
    """E with the small rigid motion that best explains it taken out"""
    A = np.concatenate([np.stack([np.cross(e, P / 60) for e in np.eye(3)], -1), np.tile(np.eye(3), (len(P), 1, 1))], -1)
    s = np.sqrt(w)[:, None]
    x = np.linalg.lstsq((A * s[..., None]).reshape(-1, 6), (E * s).ravel(), rcond=None)[0]
    return E - A @ x


def held(share, folder, glb, name):
    import depth_fit as D
    out = f'{share}/source/gnm/out'
    model, d, j = np.load(f'{out}/model.npz'), np.load(f'{out}/{name}.npz'), json.load(open(f'{share}/source/gnm/jobs/{name}.json'))
    h, U = D.Head.load(glb), np.load(f'{folder}/fields.npz')
    head = Face(h.V, h.T)
    items = np.array(j['items'])
    G, far = movement(d, model, head, items == 'neutral', f'{out}/{LIKE}.npz')
    w = (h.lower_face() & (far < 8)).astype(float)
    w *= h.N[:, 2] > .1
    rows = {}
    print(f'{"":13s}moves   GNM   b-keys    forward, mm: his / GNM   ' + '   '.join(SPOTS))
    for i, n in enumerate(items):
        if n == 'neutral' or n not in U:
            continue
        true = U[n]
        seen = np.isfinite(true).all(1) & (w > 0)
        T, W = np.where(seen[:, None], true, 0), w * seen
        moved = no_turn(h.V, T, W)
        pc = explained(moved, moved - no_turn(h.V, T - G[i], W), W)
        _, all_, left = D.fit(h, true, D.pick(h), h.K)
        k = 100 * (1 - (left / all_) ** 2)
        rows[n] = (pc, k)
        size = np.sqrt((W * (moved ** 2).sum(1)).sum() / W.sum())
        line = '   '.join(f'{spot(head, s, T)[2]:+5.1f}/{spot(head, s, G[i])[2]:+5.1f}' for s in SPOTS)
        print(f'{n:13s}{size:4.1f}  {pc:5.0f} %  {k:5.0f} %   {line}')
    v = np.array(list(rows.values()))
    print(f'mean {v[:, 0].mean():.0f} % / {v[:, 1].mean():.0f} %; median {np.median(v[:, 0]):.0f} % / {np.median(v[:, 1]):.0f} %')


LIKE = 'photos-known'
# the same places among MediaPipe's landmarks, his left first
MARKS = {'upper lip': [0], 'lower lip': [17], 'corners': [291, 61], 'chin': [152], 'inner brows': [285, 55]}


def seen_from_front(clip, frames, rest):
    """{spot: (n, 2)} how far he moved outward and up by MediaPipe, mm, his head's pose taken out (tools/overlay/shape.py, lift)"""
    sys.path.insert(0, os.path.join(HERE, '../overlay'))
    from shape import KEEP, lift
    head = f'{KEEP}/{clip}/head-owyn-b17'
    t, s = json.load(open(f'{KEEP}/{clip}/track.json')), json.load(open(head + '-solve.json'))
    z = np.array([p[2] if p else 0 for p in json.load(open(head + '-model3d.json'))])
    at = np.array(t['t'])
    src = np.array([np.abs(at - k / 30).argmin() for k in range(len(s['poses']))])
    P = np.array([lift(np.array(t['lm'][f]), s['poses'][int(np.abs(src - f).argmin())], s['fy'], t['w'], t['h'], z) for f in frames])
    U = P - np.median(P[rest], 0)
    return {k: np.mean([U[:, i] * [1 if n == 0 or len(m) == 1 else -1, 1] for n, i in enumerate(m)], 0) for k, m in MARKS.items()}


def clip(share, name, *when):
    from scans import read_glb
    out = f'{share}/source/gnm/out'
    model, d, j = np.load(f'{out}/model.npz'), np.load(f'{out}/{name}.npz'), json.load(open(f'{share}/source/gnm/jobs/{name}.json'))
    g = read_glb(f'{share}/export/models/head-owyn-b19.raw.glb')
    e = np.array([g[k][0].mean(0) for k in ('eye-L', 'eye-R')])
    head = Face(g['head'][0], g['head'][1], e).moved(frame(e))
    t = np.array(j['times'])
    x = np.linalg.norm(d['expression'] - np.median(d['expression'], 0), axis=1)
    rest = np.argsort(x)[:max(5, len(x) // 8)]
    G, _ = movement(d, model, head, rest, f'{out}/{LIKE}.npz')
    his = seen_from_front(j['clip'], j['frames'], rest)
    print('GNM beside MediaPipe over the whole clip, outward / up: r, and GNM / MediaPipe in size')
    for k, h in his.items():
        g = np.array([spot(head, k, q) for q in G])
        print(f'  {k:12s}' + '   '.join(f'r {np.corrcoef(h[:, c], g[:, c])[0, 1]:+.2f} x {g[:, c].std() / h[:, c].std():.2f}' for c in (0, 1)))
    words = json.load(open(os.path.expanduser('~/.cache/owyn-ai/fit/script.json')))['tiers']['words']['entries'] if j['clip'] == 'reading' else []
    print('mm from rest: outward up forward'.ljust(24) + ''.join(f'{s:>20s}' for s in SPOTS))
    for q in when or [w for *_, w in words]:
        span = [(a, b) for a, b, w in words if w == q and t[0] <= a <= t[-1]] or ([(float(q) - .12, float(q) + .12)] if q.replace('.', '').isdigit() else [])
        for a, b in span:
            k = (t >= a - .05) & (t <= b + .05)
            if k.any():
                print(f'{q:12s}{a:6.2f} s ({k.sum()})'.ljust(24) + ''.join('{:>20s}'.format('%+.1f %+.1f %+.1f' % tuple(np.median(spot(head, s, G[k]), 0))) for s in SPOTS))
                print('  his, from the front'.ljust(24) + ''.join('{:>20s}'.format('%+.1f %+.1f     ' % tuple(np.median(his[s][k], 0)) if s in his else '') for s in SPOTS))


def self_test():
    rng = np.random.default_rng(2)
    P = rng.normal(size=(500, 3)) * 40
    w = np.ones(500)
    E = np.cross([.02, .01, -.03], P) + [1, 2, 3]
    assert np.abs(no_turn(P, E, w)).max() < 1e-6
    R = np.linalg.qr(rng.normal(size=(3, 3)))[0]
    R *= np.sign(np.linalg.det(R))
    assert np.abs(settled(P @ R + [4, 5, 6], P, np.arange(500) < 90) - P).max() < 1e-9
    T = rng.normal(size=(500, 3))
    assert abs(explained(T, .5 * T, w) - 75) < 1e-6
    j, k, d = ties(P, np.ones(500, bool), P, np.ones(500, bool))
    assert (j[:, 0] == np.arange(500)).all() and d.max() < 1e-9 and np.allclose(k.sum(1), 1)
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif len(a) == 5 and a[0] == 'held':
        held(*a[1:])
    elif len(a) > 2 and a[0] == 'clip':
        clip(*a[1:])
    else:
        sys.exit(__doc__)
