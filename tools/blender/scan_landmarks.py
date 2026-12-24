"""Mac side of the head-owyn-b1 scan alignment: MediaPipe Face Landmarker on the clay views of a mesh.

Usage: python scan_landmarks.py <share root> <views.json (relative to the share)> <out.json> <face_landmarker.task>
views.json comes from head_b1_scan.py (scan) or head_b1_wrap.py (wrapped head): per view an ortho camera (loc,
right, up, fwd, ortho, res) and a clay PNG. For each view and landmark this writes a world-space ray (origin on the
camera plane, direction fwd); Blender ray casts them onto the mesh (head_b1_wrap.py) and combines the views.
Mode "fit2" (5th argument) writes the front view as a fit2.json ({res, ortho, cam, centers}) for
head_a3_common.landmarks3d, so the hair/skin/mouth steps place regions on the wrapped head's own features.
Clay renders only (no texture), so nothing here carries Owyn's colour.
"""
import json, sys
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
from PIL import Image


def main(root, views_path, out, task, mode="rays"):
    det = vision.FaceLandmarker.create_from_options(
        vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=task), num_faces=1))
    vj = json.load(open(f"{root}/{views_path}"))
    res = {"views": {}}
    for name, v in vj["views"].items():
        im = Image.open(f"{root}/{v['png']}").convert("RGB")
        r = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im))))
        if not r.face_landmarks:
            print(name, "no face")
            continue
        w, h = im.size
        px = np.array([[p.x * w, p.y * h] for p in r.face_landmarks[0][:468]])
        k = v["ortho"] / v["res"]
        loc, right, up = np.array(v["loc"]), np.array(v["right"]), np.array(v["up"])
        org = loc + ((px[:, :1] - w / 2) * k) * right - ((px[:, 1:] - h / 2) * k) * up
        res["views"][name] = {"px": px.round(2).tolist(), "origin": org.tolist(), "dir": v["fwd"], "yaw": v["yaw"]}
        print(name, "ok", len(px))
    if mode == "fit2":   # head_a3_common.landmarks3d format (front view of a mesh in the template frame)
        v, f = vj["views"]["front"], res["views"]["front"]
        loc = v["loc"]
        res = {"res": v["res"], "ortho": v["ortho"], "cam": [loc[0], loc[1], loc[2]], "centers": f["px"]}
    json.dump(res, open(f"{root}/{out}", "w"))


if __name__ == "__main__":
    main(*sys.argv[1:6])
