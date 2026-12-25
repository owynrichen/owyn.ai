"""Where a smile pulls: MediaPipe's landmarks on Owyn's video against clay renders of our heads (offline; prints numbers only).

  python smile.py <owyn-facial-expressions.mp4> <render dir>...

<render dir>: tools/lipsync/exprs.ts read (~/.cache/owyn-ai/fit/expr-<head>-hair: rest, then every expression of
src/expressions.json at full measured strength). Every face is laid on the first render's rest by what a smile doesn't
move (forehead, nose bridge, eye corners), so the video and the clay share one frame. Per side, from the resting face:
  out / up   mm at 60 mm between the pupils; angle: above the horizontal
PRIVACY: video landmarks stay in memory; his median movement is kept in ~/.cache/owyn-ai/fit/smile-owyn.json (delete it to
measure again) and only the numbers below are printed. Always give the same render dir first: it is the frame.
"""
import glob, json, os, sys
import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

KEEP = os.path.expanduser('~/.cache/owyn-ai/fit/smile-owyn.json')
MODEL = os.path.expanduser('~/.cache/owyn-ai/face_landmarker.task')
RIGID = [168, 6, 197, 195, 5, 33, 133, 362, 263, 127, 356, 10]
# his left, his right
POINTS = {'corner': (291, 61), 'fold beside the corner': (436, 216), 'fold at the nostril': (423, 203), 'cheek apple': (280, 50), 'lower lid': (374, 145)}
# seconds in the video (tools/lipsync/expressions.ts)
TAKES = {'warm': (2.4, 5.7), 'polite': (7.2, 10), 'amused': (12.6, 15.4), 'grin': (16.8, 19.5), 'proud': (52.5, 55.8), 'agree': (77.3, 78.8)}
IDS = [e['id'] for e in json.load(open(os.path.join(os.path.dirname(__file__), '../../src/expressions.json')))['expressions']]


def landmarks(det, f):
    h, w = f.shape[:2]
    r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(f, cv2.COLOR_BGR2RGB)))
    if not r.face_landmarks:
        return None, 0
    b = {c.category_name: c.score for c in r.face_blendshapes[0]}
    return np.array([[q.x * w, -q.y * h, -q.z * w] for q in r.face_landmarks[0]]), b['mouthSmileLeft'] + b['mouthSmileRight']


def onto(p, ref):
    a, b = p[RIGID], ref[RIGID]
    ca, cb = a.mean(0), b.mean(0)
    u, s, vt = np.linalg.svd((a - ca).T @ (b - cb))
    d = np.diag([1, 1, np.sign(np.linalg.det(u @ vt))])
    k = (s * np.diag(d)).sum() / ((a - ca) ** 2).sum()
    return k * (p - ca) @ (u @ d @ vt) + cb


def main(video, *dirs):
    det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=MODEL), num_faces=1, output_face_blendshapes=True))
    faces = {}
    for d in dirs:
        faces[os.path.basename(d.rstrip('/'))] = [landmarks(det, cv2.imread(p))[0] for p in sorted(glob.glob(os.path.join(d, '*.jpg')))]
    ref = next(iter(faces.values()))[0]
    ref = (ref - ref.mean(0)) * 60 / np.linalg.norm(ref[468, :2] - ref[473, :2])
    moved = {}
    for name, f in faces.items():
        rest = onto(f[0], ref)
        moved[name.replace('expr-', '').replace('-hair', '')] = {k: onto(f[1 + IDS.index(k)], ref) - rest for k in TAKES}
    if os.path.exists(KEEP):
        moved = {'owyn': {k: np.array(v) for k, v in json.load(open(KEEP)).items()}, **moved}
        return report(moved)
    cap, rows = cv2.VideoCapture(video), []
    while True:
        ok, f = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
        if t < 27 or any(a <= t <= b for a, b in TAKES.values()):
            p, s = landmarks(det, f)
            if p is not None:
                rows.append((t, s, onto(p, ref)))
    smile = np.array([r[1] for r in rows])
    rest = np.median([r[2] for r, s in zip(rows, smile) if s <= np.quantile(smile, 0.2)], 0)
    moved = {'owyn': {}, **moved}
    for k, (a, b) in TAKES.items():
        take = [r for r in rows if a <= r[0] <= b]
        top = np.quantile([r[1] for r in take], 0.8)
        moved['owyn'][k] = np.median([r[2] for r in take if r[1] >= top], 0) - rest
    json.dump({k: v.tolist() for k, v in moved['owyn'].items()}, open(KEEP, 'w'))
    report(moved)


def report(moved):
    for point, (l, r) in POINTS.items():
        print(point)
        for k in TAKES:
            line = []
            for name, m in moved.items():
                out, up = (m[k][l, 0] - m[k][r, 0]) / 2, (m[k][l, 1] + m[k][r, 1]) / 2
                line.append(f'{name} {out:5.1f} out {up:5.1f} up {np.degrees(np.arctan2(up, out)):4.0f} deg')
            print(f'  {k:8}', ' | '.join(line))


main(*sys.argv[1:])
