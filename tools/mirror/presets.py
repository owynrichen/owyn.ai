"""The debug presets of a take without an ARKit CSV (src/owynpresets.json, owyn-1z8): key weights for each held item.

  python presets.py <take.json> <depth_fit run folder> <landmarks.json> <head.raw.glb> <out.json>

Mouth, cheeks, jaw and nose: the weights of a few keys, named per item below, that come closest to his measured movement (depth_fit.py).
Eyes and brows: MediaPipe's values in the video, median over the hold minus those of the neutral frames. Only weights and times leave the take.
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
WIDE = lr('mouthSmile', 'mouthUpperUp', 'cheekSquint', 'mouthStretch') + ['jawOpen']
SNEER = lr('noseSneer') + ['browDownLeft', 'browDownRight']
# id -> (label, keys the depth may use)
ITEMS = {
    'smirk-left': ('left smirk', SMILE), 'smirk-right': ('right smirk', SMILE),
    'smile': ('smile', SMILE), 'wide-smile': ('wide smile', WIDE),
    'brow-left': ('left brow', []), 'brow-right': ('right brow', []), 'brows': ('both brows', []), 'frown': ('frown', []),
    'wink-right': ('right wink', []), 'wink-left': ('left wink', []), 'squint': ('squint', lr('cheekSquint')),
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
    'jaw-left': ('jaw left', ['jawLeft', 'jawRight', 'jawOpen']), 'jaw-right': ('jaw right', ['jawLeft', 'jawRight', 'jawOpen']),
    'jaw-forward': ('jaw forward', ['jawForward', 'jawOpen']),
}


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


def main(take_file, folder, landmarks, glb, out):
    take, lm, head = json.load(open(take_file)), json.load(open(landmarks)), Head.load(glb)
    U, V = np.load(os.path.join(folder, 'fields.npz')), np.load(os.path.join(folder, 'own.npz'))['V']
    at = cKDTree(V).query(head.V)[1]
    presets = []
    for s in take['segments']:
        if s.get('quick'):
            continue
        label, keys = ITEMS[s['id']]
        w = {k: v for k, v in from_video(lm, take, s['hold']).items()}
        if keys:
            have = [k for k in keys if k in head.K]
            got, moved, left = fit(head, U[s['id']][at], have, head.K)
            # the depth's answer replaces the video's where both have one
            w.update(got)
            print(f"{s['id']:14s} {moved:4.1f} mm, {100 * (1 - (left / moved) ** 2):3.0f} % made", end='  ')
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
