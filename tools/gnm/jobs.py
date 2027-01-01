"""Writes the jobs fit.py reads (docs/art/research-google-gnm.md): made-up clay with known cameras, his photos, his videos. Numbers only.

  ~/.cache/owyn-ai/capture-py/bin/python tools/gnm/jobs.py clay <share root> <pictures folder on the art PC>
  ... jobs.py photos|videos <share root> <share root as the art PC sees it>

Clay: truth.npz and jobs.json of tools/capture/synth.py. Photos and videos: his landmarks as `npm run overlay` and overlay:states --measure left them.
"""
import json, os, sys
import numpy as np

PAGE = 'head-owyn-b19-states'                 # the States page whose moments are fitted too
KEEP = os.path.expanduser('~/.cache/owyn-ai/overlay')


def box(p):
    lo, hi = np.min(p, 0), np.max(p, 0)
    return [float(v) for v in (*lo, *hi)]


def save(share, name, **j):
    d = f'{share}/source/gnm/jobs'
    os.makedirs(d, exist_ok=True)
    json.dump(j, open(f'{d}/{name}.json', 'w'))
    print(name, len(j['boxes']), 'pictures')


def clay(share, pics):
    D = f'{share}/source/head-v2-dryrun'
    T, J = np.load(f'{D}/truth.npz'), json.load(open(f'{D}/jobs.json'))
    for src, shape in (('template', 'template'), ('cap-a', 'rest')):
        j = J[src]
        P = T['head_P'] if shape == 'template' else T[f'{shape}/head']
        face = P[(P[:, 2] > -35) & (P[:, 1] < 62) & (P[:, 1] > -112)]
        f = j['lens'] / j['sensor'] * j['size'][1]
        C = np.array(j['cams'])
        eye = np.stack([-c[:, :3].T @ c[:, 3] for c in C])
        yaw, high = np.degrees(np.arctan2(eye[:, 0], eye[:, 2])), np.degrees(np.arcsin(eye[:, 1] / np.linalg.norm(eye, axis=1)))
        far = np.linalg.norm(eye, axis=1) > 450
        sets = {'': np.flatnonzero((np.abs(yaw) < 62) & far)}
        if src == 'cap-a':                         # as few and as level as his own photos
            level = np.flatnonzero((np.abs(high) < 10) & far)
            sets['-nine'] = np.array([level[np.argmin(np.abs(yaw[level] - a))] for a in (-52, -36, -14, -2, 2, 14, 40, 47, 55)])
            sets['-nine'] = np.unique(sets['-nine'])
        for tag, ids in sets.items():
            q = face @ C[ids][:, :, :3].transpose(0, 2, 1) + C[ids][:, None, :, 3]
            px = q[..., :2] / q[..., 2:] * f + np.array(j['size']) / 2
            common = dict(images=[f'{pics}/{src}/{i:03d}.jpg' for i in ids], boxes=[box(p) for p in px], focal=[f] * len(ids), long=1600)
            M = C[ids].copy()
            M[:, :, 3] /= 1000
            for lens in ('known', 'free'):
                save(share, f'{src}{tag}-{lens}', kind='photos', lens=lens, **common)
            save(share, f'{src}{tag}-rig', kind='rig', lens='known', cams=M.tolist(), **common)


def photos(share, there):
    sys.path[:0] = [os.path.join(os.path.dirname(os.path.abspath(__file__)), d) for d in ('../overlay', '../likeness')]
    from nose import files
    seen = {p['source']: p for p in json.load(open(f'{KEEP}/eyes.json')) if p['source'].startswith('photo')}
    fs = files(share)
    settled = json.load(open(f'{KEEP}/nose-poses.json'))
    ids = sorted(seen, key=lambda s: int(s.split('-')[1]))
    ps = [seen[i] for i in ids]
    at = [f'{there}/Head/jpg/' + os.path.basename(fs[int(i.split('-')[1])]) for i in ids]
    common = dict(images=at, names=ids, boxes=[box(p['his']) for p in ps], focal=[p['fy'] for p in ps], long=2016)
    for lens in ('known', 'free'):
        save(share, f'photos-{lens}', kind='photos', lens=lens, **common)
    # the answer without the turned photos, and without the frontal ones: how much it moves is its error bar
    yaw = np.array([np.degrees(np.arctan2(np.array(p['pose']['R'])[0, 2], -np.array(p['pose']['R'])[2, 2])) for p in ps])
    for tag, k in (('front', np.abs(yaw) < 20), ('turned', np.abs(yaw) > 20), ('odd', np.arange(len(ps)) % 2 == 1), ('even', np.arange(len(ps)) % 2 == 0)):
        save(share, f'photos-{tag}', kind='photos', lens='known', **{a: [v for v, o in zip(b, k) if o] if isinstance(b, list) else b for a, b in common.items()})


def videos(share, there):
    """the stretches the overlay is judged by, ten times a second, and every held face of the phone capture, whose depth is known"""
    take = json.load(open(f'{share}/Capture/mirror/2026-12-29/phone.take.json'))
    held = [(s['id'], sum(s['hold']) / 2) for s in take['segments'] if not s.get('quick')]
    still = [('neutral', (a + b) / 2) for a, b in take['neutral'] if b - a > .9][:8]
    page = open(f'{share}/review/{PAGE}/states/states.js').read()
    shown = {}
    for s in json.loads(page[page.index('{'):].rstrip().rstrip(';'))['states']:
        for x in s['shots']:
            if x.get('clip'):
                shown.setdefault(x['clip'], {})[x['t']] = ('shown', x['t'])
    phone, faces, text = 'Capture/mirror/2026-12-29/' + take['video'], 'videos/owyn-facial-expressions.mp4', 'videos/owyn-lip-sync-reading.mp4'
    for clip, file, name, want in (('capture', phone, 'capture-held', sorted(held + still + list(shown['capture'].values()), key=lambda v: v[1])),
                                   ('expressions', faces, 'expressions-shown', sorted(shown['expressions'].values())), ('reading', text, 'reading-shown', sorted(shown['reading'].values())),
                                   ('expressions', faces, 'expressions', [(1., 20.5)]), ('reading', text, 'reading', [(22.9, 26.5), (33.8, 38.3), (39.5, 41.)])):
        t = json.load(open(f'{KEEP}/{clip}/track.json'))
        fy = json.load(open(f'{KEEP}/{clip}/head-owyn-b17-solve.json'))['fy']
        at, lm = np.array(t['t']), [None if p is None else np.array(p) for p in t['lm']]
        single = type(want[0][0]) is str
        if single:
            k, names = [int(np.abs(at - v).argmin()) for _, v in want], [n for n, _ in want]
        else:
            k = [int(np.abs(at - v).argmin()) for a, b in want for v in np.arange(a, b, .1)]
            names = [clip] * len(k)
        k, names = zip(*[(i, n) for i, n in zip(k, names) if lm[i] is not None])
        lo, hi = np.min([lm[i].min(0) for i in k], 0), np.max([lm[i].max(0) for i in k], 0)
        m = .25 * (hi[1] - lo[1])
        x0, y0 = int(max(0, lo[0] - m)), int(max(0, lo[1] - m))
        crop = [x0, y0, int(min(t['w'], hi[0] + m)) - x0, int(min(t['h'], hi[1] + m)) - y0]
        save(share, name, kind='photos' if single else 'video', clip=clip, lens='known', video=f'{there}/{file}', frames=list(k), items=list(names), times=[float(at[i]) for i in k], boxes=[box(lm[i]) for i in k],
             focal=[fy] * len(k), size=[t['w'], t['h']], crop=crop, long=max(crop[2:]), **({'steps': 1000} if single else {'refine': 1, 'guess_every': 15, 'steps': 800}))


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    {'clay': clay, 'photos': photos, 'videos': videos}[sys.argv[1]](*sys.argv[2:])
