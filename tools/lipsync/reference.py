"""MediaPipe Face Landmarker measurements of a face, for fitting the lip-sync to Owyn's reference video (offline).

  python reference.py <video.mp4 | dir of face renders> <out.json>

Per frame: lip distances in units of the distance between the inner eye corners, the mouth corners' and brows' motion,
the head's rotation and the ARKit blendshapes. PRIVACY: the per-frame output of Owyn's video is personal data: it stays
in ~/.cache/owyn-ai/fit, never in the repo or an API; only aggregates leave it (fit.ts). No frame is saved or shown.

IMAGE mode on purpose: VIDEO mode's landmark filter delays the curves by 15-25 ms and lowers the peaks by 8 %.
"""
import glob, json, os, sys
import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

MODEL = os.path.expanduser('~/.cache/owyn-ai/face_landmarker.task')
# forehead, nose bridge, eye corners: what speech doesn't move
RIGID = [168, 6, 197, 195, 5, 4, 33, 133, 362, 263, 127, 356]


def frames(src):
    if os.path.isdir(src):
        for i, p in enumerate(sorted(glob.glob(os.path.join(src, '*.jpg')))):
            yield i / 30, cv2.imread(p)
        return
    cap = cv2.VideoCapture(src)
    while True:
        ok, f = cap.read()
        if not ok:
            return
        yield cap.get(cv2.CAP_PROP_POS_MSEC) / 1000, f


def euler(m):
    r = np.array(m)[:3, :3]
    return [float(np.degrees(x)) for x in (np.arctan2(-r[2, 0], np.hypot(r[2, 1], r[2, 2])), np.arctan2(r[2, 1], r[2, 2]), np.arctan2(r[1, 0], r[0, 0]))]


def main(src, out):
    det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=MODEL), num_faces=1, output_face_blendshapes=True,
        output_facial_transformation_matrixes=True))
    rows, ref = [], None
    for t, f in frames(src):
        h, w = f.shape[:2]
        r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(f, cv2.COLOR_BGR2RGB)))
        if not r.face_landmarks:
            rows.append(None)
            continue
        p = np.array([[q.x * w, q.y * h, q.z * w] for q in r.face_landmarks[0]])
        d = lambda a, b: float(np.linalg.norm(p[a] - p[b]))
        io = d(133, 362)
        # corners and brows in the head's own frame (aligned on the rigid points to the first frame)
        q = (p - p[RIGID].mean(0)) / io
        if ref is None:
            ref = q[RIGID]
        u, _, vt = np.linalg.svd(q[RIGID].T @ ref)
        q = q @ (u @ np.diag([1, 1, np.sign(np.linalg.det(u @ vt))]) @ vt)
        rows.append(dict(
            t=round(t, 4), gap=d(13, 14) / io, width=d(61, 291) / io, outer=d(0, 17) / io, up=d(2, 13) / io, chin=d(2, 152) / io,
            cornerL=q[291, :2].tolist(), cornerR=q[61, :2].tolist(), corner=float(-(q[291, 1] + q[61, 1]) / 2), upper=float(-q[0, 1]), lower=float(-q[17, 1]), browL=float(-q[334, 1]), browR=float(-q[105, 1]), browIn=float(-(q[107, 1] + q[336, 1]) / 2),
            rot=euler(r.facial_transformation_matrixes[0]), pos=[float(x) for x in np.array(r.facial_transformation_matrixes[0])[:3, 3]],
            bs={c.category_name: round(c.score, 4) for c in r.face_blendshapes[0] if c.category_name != '_neutral'}))
    json.dump(rows, open(out, 'w'))
    print(f'{out}: {len(rows)} frames, face in {sum(x is not None for x in rows)}')


main(*sys.argv[1:3])
