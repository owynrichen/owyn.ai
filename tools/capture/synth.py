"""A person made up for testing the head v2 pipeline (docs/art/head-v2-dryrun.md): head-owyn-b19's clay, bent into someone else by known
amounts, with a cap, printed markers, dots and skin-like speckle. Every later step is measured against it. No photo, texture or scan is read.

  python synth.py <head.raw.glb> <out folder>      writes truth.npz (shapes per expression), keys.npz, jobs.json (cameras), markers/*.png

Face mm: x to his left, y up, z forward, origin between the eyes. Run with ~/.cache/owyn-ai/realism-py.
"""
import json, os, sys
import cv2
import numpy as np
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, '..', 'mirror')]
from depth_fit import Head, load_glb

SCALE = 1.04                                     # he is 4 % bigger than the head we start from
# who he is: centre, reach, shift (mm). Mirrored where x isn't 0.
SHAPE = [((0, -6, 12), 9, (0, 0, -2.5)), ((0, -36, 32), 10, (0, -1, 2.2)), ((30, 0, 5), 13, (1.5, 0, -.8)), ((48, -35, -5), 20, (2, 0, -2.2)), ((0, -66, 24), 13, (0, 1.2, -2)),
         ((58, -75, -30), 24, (3, 0, 0)), ((0, -105, 18), 18, (0, -2.5, 2)), ((22, 20, 15), 12, (0, 0, 1.6)), ((0, 48, 10), 24, (0, 0, -1.5))]
# held expressions: amounts of b19's keys, then his own way of doing it (centre, reach, shift)
EXPR = {
    'rest': ({}, []),
    'jaw': ({'jawOpen': .5}, [((0, -100, 15), 16, (0, -1.5, -1))]),
    'grin': ({'mouthSmileLeft': .8, 'mouthSmileRight': .7, 'cheekSquintLeft': .5, 'cheekSquintRight': .5, 'mouthUpperUpLeft': .35, 'mouthUpperUpRight': .35}, [((36, -38, 10), 11, (.8, .6, 1.5))]),
    'oo': ({'mouthPucker': .8, 'jawOpen': .08}, [((0, -66, 26), 11, (0, 0, 1.5))]),
    'brows': ({'browInnerUp': .8, 'browOuterUpLeft': .7, 'browOuterUpRight': .7, 'eyeWideLeft': .4, 'eyeWideRight': .4}, [((0, 40, 14), 12, (0, 1, .6))]),
}
DOTS = [(0, 30), (-24, 38), (24, 38), (-55, 18), (55, 18), (-46, -22), (46, -22), (-34, -48), (34, -48), (-12, -24), (12, -24), (0, -98)]
CAP = [(0, 88), (40, 80), (-40, 80), (80, 50), (-80, 50), (115, 48), (-115, 48), (150, 25), (-150, 25), (180, 40), (20, 62), (-20, 62)]   # azimuth, elevation (degrees) from the skull's middle
MARKER, PAPER = 20.0, 28.0
MID = np.array([0, 5, -80.])                     # of the skull


def bend(P, bumps):
    d = np.zeros_like(P)
    for c, s, v in bumps:
        for side in ((1, -1) if c[0] else (1,)):
            m = np.array([side, 1, 1])
            d += np.exp(-((P - np.array(c) * m) ** 2).sum(1) / (2 * s * s))[:, None] * (np.array(v) * m)
    return d


def person(P):
    return (P + bend(P, SHAPE)) * SCALE


def own_way(P):
    """he moves a quarter more here and a quarter less there than the head's keys say"""
    return 1 + .25 * np.sin(P[:, 0] / 19 + .7) * np.cos(P[:, 1] / 23)


def pose(parts, name, more=None):
    """{part: vertices} of the made-up person in expression `name`, plus `more` {key: amount}"""
    keys, bumps = EXPR[name]
    keys = {**keys, **{k: keys.get(k, 0) + v for k, v in (more or {}).items()}}
    out = {}
    for n, (P, K) in parts.items():
        d = sum((w * K[k] for k, w in keys.items() if k in K), np.zeros_like(P))
        if n == 'head':
            front = np.clip((P[:, 2] + 60) / 40, 0, 1)[:, None]
            d = d * own_way(P)[:, None] + bend(P, bumps) * front
        at = P.mean(0, keepdims=True)
        out[n] = (P + bend(np.repeat(at, len(P), 0), SHAPE)) * SCALE + d if n != 'head' else person(P) + d
    return out


def patch(mesh, at, up, size, curved=True, n=9):
    """a piece of paper `size` mm wide, laid on the surface around the hit of a ray from `at` outwards: grid of points"""
    o, d = at
    hit, _, tri = mesh.ray.intersects_location([o + d * 400], [-d])
    i = np.argmax(hit @ d)
    p, N = hit[i], mesh.face_normals[tri[i]]
    x = np.cross(up, N)
    x /= np.linalg.norm(x)
    y = np.cross(N, x)
    t = np.linspace(-size / 2, size / 2, n)
    G = p + t[None, :, None] * x + t[::-1][:, None, None] * y
    if curved:                                     # paper doesn't stretch: along each axis its arc keeps its length
        def sag(e):
            q = mesh.ray.intersects_location([p + e * 10 + N * 30, p - e * 10 + N * 30], [-N, -N], multiple_hits=False)[0]
            s = np.mean((p - q) @ N)
            return 100 / (2 * max(s, .05))
        rx, ry = sag(x), sag(y)
        u, v = rx * np.sin(t / rx), ry * np.sin(t / ry)
        G = p + u[None, :, None] * x + v[::-1][:, None, None] * y - N * ((rx - np.sqrt(rx ** 2 - u ** 2))[None, :, None] + (ry - np.sqrt(ry ** 2 - v ** 2))[:, None, None])
    if curved:                                     # and never under the skin
        q = G.reshape(-1, 3)
        hit, ray, _ = mesh.ray.intersects_location(q + N * 30, np.repeat(-N[None], len(q), 0), multiple_hits=False)
        q[ray] += np.maximum((hit - q[ray]) @ N, 0)[:, None] * N
    return G + N * .3


def look(eye, at, roll=0.):
    """world to camera (x right, y down, z forward)"""
    z = (at - eye) / np.linalg.norm(at - eye)
    x = np.cross(z, [0, 1, 0])
    x /= np.linalg.norm(x)
    y = np.cross(z, x)
    c, s = np.cos(roll), np.sin(roll)
    R = np.stack([c * x + s * y, -s * x + c * y, z])
    return np.column_stack([R, -R @ eye])


def orbit(az, el, r, at):
    a, e = np.radians(az), np.radians(el)
    return at + r * np.array([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)])


def main(glb, out):
    os.makedirs(os.path.join(out, 'markers'), exist_ok=True)
    g = load_glb(glb)
    h = Head(g['head']['P'], g['head']['F'], g['head']['K'])
    parts = {'head': (h.V, h.K), **{n: (g[n]['P'], g[n]['K']) for n in ('eye-L', 'eye-R', 'teeth-upper', 'teeth-lower', 'tongue')}}
    save = {'head_F': h.T, 'head_P': h.V, **{f'{n}_F': g[n]['F'] for n in parts if n != 'head'}, **{f'{n}_P': g[n]['P'] for n in parts if n != 'head'}}
    rng = np.random.default_rng(164)
    for e in EXPR:
        for n, V in pose(parts, e).items():
            save[f'{e}/{n}'] = V
    # a man who can't hold perfectly still: what his face adds, per photo, in the second pass
    walk = np.cumsum(rng.normal(size=(80, 4)), 0)
    walk = (walk - walk.mean(0)) / walk.std(0)
    save['wobble'] = walk * [.02, .05, .05, .06]
    save['wobble_jaw'], save['wobble_smile'] = h.K['jawOpen'], h.K['mouthSmileLeft'] + h.K['mouthSmileRight']
    save['wobble_press'], save['wobble_brow'] = h.K['mouthPucker'], h.K['browInnerUp']
    # cap: above a line from the hairline over the ears to the neck
    y, z = h.V[:, 1], h.V[:, 2]
    save['cap'] = (y > np.interp(z, [-190, -150, -95, -40, 10], [-25, -10, 36, 46, 60])).astype(float)
    body = trimesh.Trimesh(h.V, h.T, process=False)
    front, _, ti = body.ray.intersects_location([[x_, y_, 200] for x_, y_ in DOTS], [[0, 0, -1]] * len(DOTS), multiple_hits=False)
    save['dots'] = front[np.argsort(_)]
    real = trimesh.Trimesh(save['rest/head'], h.T, process=False)
    d = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_100)
    ids = list(range(40, 52)) + [60, 61]
    for i in ids:
        im = np.full((560, 560), 255, np.uint8)
        im[80:480, 80:480] = cv2.aruco.generateImageMarker(d, i, 400)
        cv2.imwrite(os.path.join(out, 'markers', f'{i}.png'), im)
    sheets = []
    for (az, el) in CAP:
        sheets.append(patch(real, (MID, orbit(az, el, 1, np.zeros(3))), np.array([0, 1., 0]) if el < 80 else np.array([0, 0, -1.]), PAPER))
    for s in (1, -1):                              # ruler cards on stiff board, on the stool's back
        x, N = np.array([.8, 0, -.6 * s]), np.array([.6 * s, 0, .8])
        t = np.linspace(-PAPER / 2, PAPER / 2, 9)
        sheets.append(np.array([s * 105, -128, -45.]) + t[None, :, None] * x + t[::-1][:, None, None] * np.array([0, 1., 0]))
    save['sheets'], save['ids'] = np.array(sheets), np.array(ids)
    np.savez_compressed(os.path.join(out, 'truth.npz'), **save)

    np.savez_compressed(os.path.join(out, 'keys.npz'), **{k: v.astype(np.float32) for k, v in h.K.items()})

    mid = np.array([0, -20, -45.])
    def ring(n, el, r, a0=0):
        return [(a0 + 360 * i / n, el, r) for i in range(n)]
    def cams(where, seed, at=mid, hand=1.):
        r = np.random.default_rng(seed)
        return [look(orbit(a + hand * r.normal(0, 1.5), e + hand * r.normal(0, 1.5), d_ + hand * r.normal(0, 12), at), at + hand * r.normal(0, 6, 3), hand * r.normal(0, .03)).tolist() for a, e, d_ in where]
    rest = ring(24, 0, 640) + ring(20, 30, 640, 7) + ring(20, -30, 640, 3)
    near = [(a, e, 330) for a, e in ((-50, 0), (-25, 10), (0, 0), (25, 10), (50, 0), (0, -30), (-30, -25), (30, -25))]
    nose = np.array([0, -25, 12.])
    photo, video = dict(size=[3024, 4032], lens=6.86, sensor=4.9, fstop=1.78), dict(size=[2160, 3840], lens=6.86, sensor=4.9, fstop=1.78)
    sweep = [(-95 + 190 * i / 47, -25 + 55 * i / 47 + 6 * np.sin(i / 4), 620) for i in range(48)]
    jobs = {'cap-a': dict(photo, shape='rest', cams=cams(rest, 1) + cams(near, 2, nose), samples=32, quality=95),
            'cap-b': dict(photo, shape='rest', wobble=True, cams=cams(rest, 3) + cams(near, 4, nose), samples=32, quality=95),
            # the same photos of a smoother skin: a third of the speckle
            'cap-soft': dict(photo, shape='rest', speckle=.33, cams=cams(rest, 1) + cams(near, 2, nose), samples=32, quality=95),
            **{f'sweep-{e}': dict(video, shape=e, cams=cams(sweep, 10 + i, hand=.6), samples=16, quality=80) for i, e in enumerate(EXPR)},
            # the head we start from, bare: where the face detector finds its landmarks on our own mesh
            'template': dict(size=[1200, 1600], lens=6.86, sensor=4.9, fstop=0, shape='template', cams=cams([(a, e, 640) for a in (-40, -20, 0, 20, 40) for e in (-12, 12)], 5, hand=0), samples=32, quality=95)}
    json.dump(jobs, open(os.path.join(out, 'jobs.json'), 'w'))
    for e in EXPR:
        m = np.linalg.norm(save[f'{e}/head'] - save['rest/head'], axis=1)
        print(f'{e:6s} moves up to {m.max():.1f} mm')
    s = np.linalg.norm(person(h.V) / SCALE - h.V, axis=1)
    print(f'shape differs by up to {s.max():.1f} mm and {(SCALE - 1) * 100:.0f} % in size; {len(h.V)} vertices; photos', {k: len(v['cams']) for k, v in jobs.items()})


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
