"""How far a GNM fit (fit.py) is from a known face, or from his scans and our heads (docs/art/research-google-gnm.md). Numbers only.

  ~/.cache/owyn-ai/realism-py/bin/python tools/gnm/compare.py clay <share root> <fit> [<fit> ...]        against the made-up clay
  ... compare.py his <share root> <fit> [<fit> ...]                                                        against both scans and b19
  ... compare.py each <share root> <fit> <fit> [...]     fits of one person from other pictures, against the first
  ... compare.py prior <share root>                     GNM's shapes alone as a guide for a faulty or partly hidden scan, on the clay
  ... compare.py --self-test

Each face is placed on the reference by its bare skin (forehead, brows, nose, cheeks), scale included: `scans.icp`. Face mm: origin between the
eyes, 60 between the reference's eyeballs, x to his left, y up, z forward.
"""
import json, os, sys
import numpy as np
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, '../likeness'), os.path.join(HERE, '../blender')]
from scans import icp, rigid_face, sample  # noqa: E402

# |x| from, to, y from, to; the lids and lips apart from what surrounds them
AREAS = {'forehead': (0, 40, 26, 46), 'brow': (12, 45, 10, 20), 'nose: root': (0, 6, -8, 6), 'nose: bridge': (0, 7, -26, -8), 'nose: tip': (0, 9, -44, -28), 'nose: wings': (9, 19, -46, -30),
         'eyes: lids': (16, 44, -9, 9), 'eyes: sockets': (14, 46, -22, -9), 'cheeks': (24, 50, -46, -26), 'lips': (0, 25, -78, -58), 'chin': (0, 18, -106, -84), 'jaw': (30, 62, -96, -66)}
RIDGE = np.arange(4, -47, -3.)


class Face:
    """one surface: vertices (face mm), triangles, eyeball middles if it has them"""
    def __init__(self, V, F, eyes=None):
        self.V, self.F, self.eyes = np.asarray(V, float), np.asarray(F), eyes

    def moved(self, M):
        m = lambda p: p @ M[:3, :3].T + M[:3, 3]
        return Face(m(self.V), self.F, None if self.eyes is None else m(self.eyes))

    def skin(self, n=300000):
        c = self.V[self.F].mean(1)
        f = self.F[(np.abs(c) < [95, 130, 90]).all(1)]
        return sample(trimesh.Trimesh(self.V, f, process=False), n)


def frame(eyes, up=(0, 1, 0), ahead=(0, 0, 1)):
    """4x4 to face mm from two eyeball middles (his left, his right)"""
    L, R = eyes
    s = 60 / np.linalg.norm(L - R)
    M = np.eye(4) * s
    M[3, 3] = 1
    M[:3, 3] = -s * (L + R) / 2
    return M


def gnm(out, name, model, which='still'):
    """a fit as a Face; which: its relaxed shape, or `held`: the shape with the faces it was seen making averaged in"""
    d = np.load(f'{out}/{name}.npz') if isinstance(name, str) else name
    V = {'still': lambda: d['still'], 'held': lambda: np.median(d['unposed'], 0)}[which]()
    return part(V, model)


def apart(V, model):
    """between the eyeballs, mm by GNM's own idea of his size"""
    return 1000 * np.linalg.norm(ball(V[model['group_left_eye'] > .5]) - ball(V[model['group_right_eye'] > .5]))


def part(V, model):
    skin = model['group_skin'] > .5
    eye = lambda s: V[model[f'group_{s}_eye'] > .5]
    eyes = np.array([ball(eye(s)) for s in ('left', 'right')])
    f = model['faces'][skin[model['faces']].all(1)]
    return Face(V, f, eyes).moved(frame(eyes))


def ball(p):
    """middle of the sphere most of these points lie on"""
    k = np.ones(len(p), bool)
    for _ in range(6):
        x = np.linalg.lstsq(np.c_[2 * p[k], np.ones(k.sum())], (p[k] ** 2).sum(1), rcond=None)[0]
        r = np.sqrt(max(x[3] + x[:3] @ x[:3], 0))
        e = np.abs(np.linalg.norm(p - x[:3], axis=1) - r)
        k = e <= max(np.median(e) * 2, 1e-9)
    return x[:3]


def onto(a, b, cap=None):
    """a placed on b; its scale, rms"""
    p, _ = a.skin(60000)
    p = p[rigid_face(p) & (p[:, 2] > -40)]
    if cap is not None:
        p = p[p[:, 1] < cap]
    P, N = b.skin()
    M, rms = icp(p[::max(1, len(p) // 6000)], (P, N), np.eye(4), 80, scale=True)
    return a.moved(M), float(np.cbrt(np.linalg.det(M[:3, :3]))), rms


def gaps(ref, other):
    """(places on ref, how far `other` stands in front (+) of it there, mm)"""
    from scipy.spatial import cKDTree
    p, n = ref.skin(120000)
    ok = (n[:, 2] > .1) & (p[:, 2] > -45)
    p, n = p[ok], n[ok]
    c = np.round((p[:, :2] + 200) / 2).astype(int)               # the outermost skin only: not the lids' insides or the mouth
    top = np.full((220, 220), -np.inf)
    np.maximum.at(top, (c[:, 0], c[:, 1]), p[:, 2])
    ok = p[:, 2] > top[c[:, 0], c[:, 1]] - 5
    p, n = p[ok], n[ok]
    q, m = other.skin(900000)
    d, j = cKDTree(q).query(p, 12, distance_upper_bound=15)
    j = np.where(np.isfinite(d), j, 0)
    good = np.isfinite(d) & ((m[j] * n[:, None]).sum(-1) > .5)
    k = np.argmax(good, 1)
    i = np.arange(len(p))
    return p, np.where(good.any(1), d[i, k] * np.sign(((q[j[i, k]] - p) * n).sum(1)), np.nan)


def area(p, a):
    x0, x1, y0, y1 = AREAS[a]
    x = np.abs(p[:, 0])
    return (x >= x0) & (x <= x1) & (p[:, 1] >= y0) & (p[:, 1] <= y1) & (p[:, 2] > (-30 if 'jaw' in a else -25))


def profile(f):
    """how far forward the middle line stands at each height of RIDGE"""
    p, n = f.skin(600000)
    m = (np.abs(p[:, 0]) < 1.2) & (n[:, 2] > 0)
    return np.array([np.quantile(p[m & (np.abs(p[:, 1] - y) < .8), 2], .9) if (m & (np.abs(p[:, 1] - y) < .8)).any() else np.nan for y in RIDGE])


def report(ref, others, cap=None, signed=False):
    """{name: Face} against ref: per area, median and 90th percentile of the distance (or mean with its sign)"""
    rows, put = {}, {}
    for k, f in others.items():
        g, s, rms = onto(f, ref, cap)
        put[k] = g
        p, d = gaps(ref, g)
        rows[k] = {a: (np.nanmedian(np.abs(d[area(p, a)])), np.nanpercentile(np.abs(d[area(p, a)]), 90), np.nanmean(d[area(p, a)])) for a in AREAS}
        face = (np.abs(p[:, 0]) < 62) & (p[:, 1] > -106) & (p[:, 1] < (cap or 46)) & np.isfinite(d)
        rows[k]['whole face'] = (np.median(np.abs(d[face])), np.percentile(np.abs(d[face]), 90), d[face].mean())
        rows[k]['size'], rows[k]['eyes'] = s, None if g.eyes is None else np.linalg.norm(g.eyes[0] - g.eyes[1])
    w = max(12, *(len(k) + 1 for k in others))
    print(f'{"":14s}' + ''.join(f'{k:>{w}s}' for k in others))
    for a in [*AREAS, 'whole face']:
        print(f'{a:14s}' + ''.join(f'{"%.1f/%.1f %+.1f" % rows[k][a]:>{w}s}' for k in others))
    print(f'{"eyeballs apart":14s}' + ''.join(f'{rows[k]["eyes"]:{w}.1f}' if rows[k]['eyes'] else ' ' * (w - 1) + '-' for k in others) + (f'   (reference {np.linalg.norm(ref.eyes[0] - ref.eyes[1]):.1f})' if ref.eyes is not None else ''))
    r = profile(ref)
    print('middle line, in front (+) of the reference, by height under the eyes: ' + ' '.join(f'{y:.0f}' for y in RIDGE))
    for k in others:
        print(f'  {k:{w}s}' + ' '.join(f'{v:+.1f}' for v in profile(put[k]) - r))
    return rows, put


def best(model, basis, ref, cap=None, loose=.3, rounds=12, hide=None, bend=None):
    """the closest GNM's own shapes come to ref when they see all of its front: the floor under any fit. loose: mm of misfit that is worth
    one standard deviation of shape, over a tenth of the points (neighbours aren't separate evidence); hide: places it may not look at (points -> mask); bend: an error added to what it sees (points -> mm along the skin's normal)"""
    from scipy.spatial import cKDTree
    P, N = ref.skin(400000)
    if hide is not None:
        k = ~hide(P)
        P, N = P[k], N[k]
    if bend is not None:
        P = P + N * bend(P)[:, None]
    tree = cKDTree(P)
    a = np.zeros(len(basis))
    skin = model['group_skin_exterior'] > .5
    for _ in range(rounds):
        V = model['mean'] + np.tensordot(a, basis, 1)
        g = part(V, model)
        m, _, _ = onto(g, ref, cap)
        # part() and onto() are one similarity: read it back from the points
        A = np.linalg.lstsq(np.c_[V, np.ones(len(V))], m.V, rcond=None)[0][:3]
        use = np.flatnonzero(skin & (np.abs(m.V[:, 0]) < 66) & (m.V[:, 1] > -110) & (m.V[:, 1] < (cap or 46)) & (m.V[:, 2] > -45))
        q = m.V[use]
        d, j = tree.query(q)
        n = trimesh.Trimesh(m.V, m.F, process=False).vertex_normals[use]
        ok = (d < 12) & ((n * N[j]).sum(1) > .5)
        if hide is not None:
            ok &= ~hide(q)
        use, q, n, j = use[ok], q[ok], N[j[ok]], j[ok]
        r = ((P[j] - q) * n).sum(1)
        J = np.einsum('kvc,cd,vd->vk', basis[:, use], A, n)
        J = np.c_[J, np.cross(q, n), n, (q * n).sum(1)]
        w = np.sqrt(.1) / loose / np.sqrt(1 + (r / 1.5) ** 2)
        R = np.diag(np.r_[np.ones(len(a)), np.full(7, 1e-4)])
        x = np.linalg.lstsq(np.r_[J * w[:, None], R], np.r_[r * w, -a, np.zeros(7)], rcond=None)[0]
        a = a + x[:len(a)]
    return part(model['mean'] + np.tensordot(a, basis, 1), model), float(np.sqrt((a ** 2).mean()))


def prior(share):
    """what GNM's shapes are worth as a guide for a scan: the made-up clay seen with a scan's errors, or without what a beard covers"""
    D, out = f'{share}/source/head-v2-dryrun', f'{share}/source/gnm/out'
    T, model, B = np.load(f'{D}/truth.npz'), np.load(f'{out}/model.npz'), basis_of(out)
    beard = lambda p: (p[:, 1] < -50) & (np.abs(p[:, 0]) < 90) | (p[:, 1] < -35) & (np.abs(p[:, 0]) > 45)
    for src, g, cap in (('template', lambda n: T[f'{n}_P'], None), ('cap-a', lambda n: T[f'rest/{n}'], 40)):
        ref = Face(g('head'), T['head_F'], np.array([ball(g('eye-L')), ball(g('eye-R'))]))
        ref = ref.moved(frame(ref.eyes))
        print(f'\n{src}: how far from the truth, mm')
        o = {'sees all': best(model, B, ref, cap)[0]}
        for mm, wide in ((1, 6), (2, 6), (2, 15)):
            rng = np.random.default_rng(3)
            k, ph = rng.normal(size=(60, 3)) / wide, rng.uniform(0, 2 * np.pi, 60)
            wave = lambda p: mm * np.sqrt(2 / 60) * np.cos(p @ k.T + ph).sum(1)
            o[f'{mm} mm wrong, {wide} wide'] = best(model, B, ref, cap, loose=mm, bend=wave)[0]
        o['no beard area'] = best(model, B, ref, cap, hide=beard)[0]
        o['average GNM'] = part(model['mean'], model)
        report(ref, o, cap)


def basis_of(out):
    f = f'{out}/basis.npy'
    return np.load(f).astype(float) if os.path.exists(f) else None


def clay(share, *fits):
    D, out = f'{share}/source/head-v2-dryrun', f'{share}/source/gnm/out'
    T, model = np.load(f'{D}/truth.npz'), np.load(f'{out}/model.npz')
    def truth(shape):
        g = (lambda n: T[f'{n}_P']) if shape == 'template' else (lambda n: T[f'{shape}/{n}'])
        return Face(g('head'), T['head_F'], np.array([ball(g('eye-L')), ball(g('eye-R'))]))
    for src, shape in (('template', 'template'), ('cap-a', 'rest')):
        mine = [f for f in fits if f.startswith(src)]
        if not mine:
            continue
        ref = truth(shape)
        m = frame(ref.eyes)
        ref = ref.moved(m)
        print(f'\n{src}: median/90th %, mean in front (+); face mm (x {1 / m[0, 0]:.3f} for true mm)')
        o = {'average GNM': part(model['mean'], model)}
        if shape != 'template':
            o['b19 as is'] = truth('template').moved(frame(truth('template').eyes))
        if (B := basis_of(out)) is not None:
            o['GNM at best'], z = best(model, B, ref, 40 if src == 'cap-a' else None)
            print(f'GNM at best: shape {z:.2f} rms')
        for f in mine:
            o[f] = gnm(out, f, model)
            o[f + ' held'] = gnm(out, f, model, 'held')
        report(ref, o, 40 if src == 'cap-a' else None)
        for f in mine:
            d = np.load(f'{out}/{f}.npz')
            print(f'  {f}: landmarks {np.median(d["off"]):.1f} px off, lens {np.round(d["K"][:, 0, 0]).astype(int).tolist()}, {d["seconds"]:.0f} s; size against the truth {apart(d["still"], model) / 60 * m[0, 0]:.3f}')


def his(share, *fits):
    from scans import read_glb
    out = f'{share}/source/gnm/out'
    model, s = np.load(f'{out}/model.npz'), np.load(f'{share}/source/head-owyn-b13/scans-placed.npz')
    def head(n):
        g = read_glb(f'{share}/export/models/{n}.raw.glb')
        e = np.array([g[k][0].mean(0) for k in ('eye-L', 'eye-R')])
        return Face(g['head'][0], g['head'][1], e).moved(frame(e))
    b19 = head('head-owyn-b19')
    o = {'average GNM': part(model['mean'], model), **{f: gnm(out, f, model) for f in fits}}
    print('between the eyeballs by its own scale, mm: ' + ', '.join(f'{f} {apart(np.load(f"{out}/{f}.npz")["still"], model):.1f}' for f in fits))
    for name, ref in (('scan 1', Face(s['a'], s['af'])), ('scan 2', Face(s['b'], s['bf'])), ('b19', b19)):
        print(f'\nagainst {name}')
        top = {} if (B := basis_of(out)) is None else {'GNM at best': best(model, B, ref)[0]}
        report(ref, {**top, **({'b19': b19} if name != 'b19' else {}), **({'scan 2': Face(s['b'], s['bf'])} if name == 'scan 1' else {}), **o})


def each(share, ref, *fits):
    """fits of the same person from other pictures, against one of them: their disagreement is the error bar"""
    out = f'{share}/source/gnm/out'
    model = np.load(f'{out}/model.npz')
    print(f'against {ref}; same person, other pictures')
    report(gnm(out, ref, model), {f: gnm(out, f, model) for f in fits})


def self_test():
    rng = np.random.default_rng(1)
    d = rng.normal(size=(400, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    assert np.allclose(ball(np.r_[d * 12 + [30, 1, 2], rng.normal(size=(40, 3)) + [30, 1, 14]]), [30, 1, 2], atol=.05)
    M = frame(np.array([[.05, 1, 0], [-.01, 1, 0]]))
    assert np.allclose(np.array([.02, 1, 0]) @ M[:3, :3].T + M[:3, 3], 0) and np.isclose(M[0, 0], 1000)
    gx, gy = np.meshgrid(np.arange(-80, 81, 2.), np.arange(-120, 61, 2.))
    z = -.003 * (gx ** 2 + .6 * gy ** 2) + 22 * np.exp(-(gx / 9) ** 2 - ((gy + 30) / 16) ** 2) - 6 * np.exp(-((np.abs(gx) - 30) / 9) ** 2 - (gy / 8) ** 2)
    n, m = gx.shape
    i = (np.arange(n - 1)[:, None] * m + np.arange(m - 1)).ravel()
    F = np.r_[np.c_[i, i + 1, i + m], np.c_[i + 1, i + m + 1, i + m]]
    V = np.stack([gx, gy, z], -1).reshape(-1, 3)
    a = Face(V, F)
    N = np.eye(4)
    N[:3, :3] *= .95
    N[:3, 3] = [1, 2, -3]
    b, s, rms = onto(a.moved(N), a)
    assert abs(s - 1 / .95) < .003 and rms < .1, (s, rms)
    lump = V + np.c_[0 * gx.ravel(), 0 * gx.ravel(), 2 * np.exp(-(gx ** 2 + (gy + 95) ** 2) / 150).ravel()]
    p, g = gaps(a, Face(lump, F))
    assert .6 < np.nanmean(g[area(p, 'chin')]) < 1.2 and abs(np.nanmean(g[area(p, 'brow')])) < .05
    print('ok')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a == ['--self-test']:
        self_test()
    elif len(a) == 2 and a[0] == 'prior':
        prior(a[1])
    elif len(a) > 2 and a[0] in ('clay', 'his', 'each'):
        {'clay': clay, 'his': his, 'each': each}[a[0]](*a[1:])
    else:
        sys.exit(__doc__)
