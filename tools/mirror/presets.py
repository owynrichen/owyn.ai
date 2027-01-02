"""The debug presets of a take without an ARKit CSV (src/owynpresets.json, owyn-1z8): key weights for each held item.

  python presets.py <take.json> <depth_fit run folder> <landmarks.json> <head.raw.glb> <out.json> [<item,item>]      only these items; the others stay as <out.json> has them

Mouth, cheeks, jaw and nose: the weights of a few keys, named per item below, that come closest to his measured movement (depth_fit.py).
Eyes and brows: MediaPipe's values in the video, median over the hold minus those of the neutral frames. Winks and the squint: how far his lids close by the
landmarks instead, since MediaPipe's blink value reads 0.3 for an eye he has shut. Only weights and times leave the take.
Python as depth_fit.py.
"""
import json, os, sys
import numpy as np
from scipy.spatial import cKDTree
from depth_fit import Head, calm_near, fit

NOISE = .08                     # weights below this are dropped
FROM_VIDEO = ('brow', 'eyeBlink', 'eyeSquint', 'eyeWide')


def lr(*k):
    return [f'{n}{s}' for n in k for s in ('Left', 'Right')]


SMILE = lr('mouthSmile', 'mouthDimple', 'mouthSmirk', 'cheekSquint')
# not mouthStretch: with the upper lip up it folds the mouth's corners, and the smirks' corners are nearer to his (77 % of the movement against 66)
WIDE = lr('mouthSmirk', 'mouthUpperUp', 'cheekSquint') + ['jawOpen']
SNEER = lr('noseSneer') + ['browDownLeft', 'browDownRight']
# id -> (label, keys the depth may use)
ITEMS = {
    'smirk-left': ('left smirk', SMILE), 'smirk-right': ('right smirk', SMILE),
    'smile': ('smile', SMILE), 'wide-smile': ('wide smile', WIDE),
    'brow-left': ('left brow', []), 'brow-right': ('right brow', []), 'brows': ('both brows', []), 'frown': ('frown', []),
    'wink-right': ('right wink', ['cheekSquintRight']), 'wink-left': ('left wink', ['cheekSquintLeft']), 'squint': ('squint', lr('cheekSquint')),
    'nostrils': ('nostril flare', lr('noseFlare')),
    'sneer-right': ('right sneer', lr('noseSneer', 'mouthUpperUp')), 'sneer-left': ('left sneer', lr('noseSneer', 'mouthUpperUp')),
    'lip-bite': ('lip bite', ['lipBite', 'mouthRollLower', 'jawOpen']),
    'upper-curl': ('upper lip curl', lr('mouthUpperUp') + ['lipCurlUpper', 'mouthShrugUpper', 'jawOpen']),
    'lower-curl': ('lower lip curl', ['lipLowerDown', 'mouthFunnel', 'jawOpen']),
    'lips-in': ('lips rolled in', ['mouthRollLower', 'mouthRollUpper', 'lipRollUpper'] + lr('mouthPress')),
    'cheek-puff': ('cheek puff', ['cheekPuff', 'mouthPucker']),
    'fish': ('fish face', lr('cheekSuck') + ['mouthPucker', 'mouthFunnel', 'jawOpen']),
    'pucker': ('pucker', ['mouthPucker', 'mouthFunnel']), 'kiss': ('kiss', ['mouthPucker', 'mouthFunnel']),
    'mouth-left': ('mouth to the left', ['mouthLeft', 'mouthRight']), 'mouth-right': ('mouth to the right', ['mouthLeft', 'mouthRight']),
    'jaw-left': ('jaw left', ['jawLeft', 'mouthLeft', 'jawOpen']), 'jaw-right': ('jaw right', ['jawRight', 'mouthRight', 'jawOpen']),
    'jaw-forward': ('jaw forward', ['jawForward', 'jawOpen']),
}


# lid landmarks of each eye, upper and lower; a shut eye still reads this share of the open one, and eyeSquint at 1 leaves a quarter of the eye open
LIDS = {'Left': ((386, 374), (385, 380), (387, 373)), 'Right': ((159, 145), (158, 153), (160, 144))}
SHUT, SQUINT = .33, .74


def closed(lm, take, hold):
    """how far each eye is shut in the hold, 0-1, against the neutral frames near it"""
    t, out = np.array(lm['t']), {}
    for side, pairs in LIDS.items():
        o = np.array([np.nan if q is None or not len(q) else np.mean([np.hypot(q[a][0] - q[b][0], q[a][1] - q[b][1]) for a, b in pairs]) / np.hypot(q[468][0] - q[473][0], q[468][1] - q[473][1]) for q in lm['lm']])
        calm = np.any([(t >= a) & (t <= b) for a, b in take['neutral']], 0) & (np.abs(t - sum(hold) / 2) < 8)
        here = o[(t >= hold[0]) & (t <= hold[1])]
        out[side] = float(np.clip((1 - np.nanquantile(here, .25) / np.nanmedian(o[calm])) / (1 - SHUT), 0, 1))
    return out


def eyes(name, w, c):
    """the lids of a wink or the squint as measured"""
    if name == 'squint':
        return {**{k: v for k, v in w.items() if not k.startswith('eyeBlink')}, **{f'eyeSquint{s}': min(.85, v / SQUINT) for s, v in c.items()}}   # heads before g3 meet in the middle at 1
    side = name.split('-')[1].capitalize()
    w = {k: v for k, v in w.items() if k.endswith(side)}         # the other eye stays open
    return {**w, 'eyeBlink' + side: 1. if c[side] > .85 else c[side]}


def from_video(lm, take, hold):
    """MediaPipe's eye and brow values in the hold, what it reads at rest taken off"""
    t = lm['t']
    inside = [i for i, s in enumerate(t) if hold[0] <= s <= hold[1] and lm['bs'][i]]

    class Times:
        pass
    D = Times()
    D.t = t
    calm = [i for i in calm_near(D, take, *hold) if lm['bs'][i]]
    assert inside and calm, f'no frames for {hold}'
    med = lambda ids, k: float(np.median([lm['bs'][i][k] for i in ids]))
    # ARKit's left and right are the person's own, and so are MediaPipe's on a camera picture
    return {k: med(inside, k) - med(calm, k) for k in lm['bs'][inside[0]] if k.startswith(FROM_VIDEO)}


def main(take_file, folder, landmarks, glb, out, only=''):
    take, lm, head = json.load(open(take_file)), json.load(open(landmarks)), Head.load(glb)
    U, V = np.load(os.path.join(folder, 'fields.npz')), np.load(os.path.join(folder, 'own.npz'))['V']
    at = cKDTree(V).query(head.V)[1]
    only, had = only.split(',') if only else [], {}
    if only:
        had = {p['id']: p for p in json.load(open(out))['presets']}
    presets = []
    for s in take['segments']:
        if s.get('quick'):
            continue
        if only and s['id'] not in only:
            presets.append(had[s['id']])
            continue
        label, keys = ITEMS[s['id']]
        w = {k: v for k, v in from_video(lm, take, s['hold']).items()}
        if keys:
            have = [k for k in keys if k in head.K]
            got, moved, left = fit(head, U[s['id']][at], have, head.K)
            # the depth's answer replaces the video's where both have one
            w.update(got)
            print(f"{s['id']:14s} {moved:4.1f} mm, {100 * (1 - (left / moved) ** 2):3.0f} % made", end='  ')
        if s['id'] in ('squint', 'wink-left', 'wink-right'):
            w = eyes(s['id'], w, closed(lm, take, s['hold']))
        w = {k: round(float(min(1, v)), 2) for k, v in sorted(w.items(), key=lambda kv: -kv[1]) if v >= NOISE}
        print(s['id'] if not keys else '', w)
        presets.append({'id': s['id'], 'label': label, 'weights': w})
    seq = [[s['id'], *s['hold']] for s in take['segments']]
    note = ('Debug presets from the 2026-12-29 take (docs/art/mirror-capture.md), written by tools/mirror/presets.py: '
            'fitted from depth and video, not recorded ARKit values. take: [id, hold from, hold to] in seconds.')
    rows = lambda a: ',\n'.join('    ' + json.dumps(x) for x in a)
    open(out, 'w').write(f'{{\n  "note": {json.dumps(note)},\n  "presets": [\n{rows(presets)}\n  ],\n  "take": [\n{rows(seq)}\n  ]\n}}\n')


if __name__ == '__main__':
    main(*sys.argv[1:])
