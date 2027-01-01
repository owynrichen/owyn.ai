"""Face landmarks of a folder of photos, offline (MediaPipe Face Landmarker; run with ~/.cache/owyn-ai/likeness-py).

  python landmarks.py <folder of jpg> <out.json> [<face_landmarker.task>]

Pixels of the full picture, 478 per photo; photos without a face are left out. Private: write only to the share or a private folder.
"""
import json, os, sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'likeness'))
from mp import detect, detector


def main(folder, out, task='~/.cache/owyn-ai/face_landmarker.task'):
    det, res = detector(os.path.expanduser(task)), {}
    for f in sorted(os.listdir(folder)):
        if f.lower().endswith(('.jpg', '.jpeg')):
            im = Image.open(os.path.join(folder, f)).convert('RGB')
            w, h = im.size
            box = (0, (h - w) // 2, w, (h - w) // 2 + w)      # the detector wants the face large
            lm, _ = detect(det, im.crop(box).resize((1280, 1280), Image.LANCZOS))
            if lm:
                res[f] = (np.array(lm) * w / 1280 + [0, box[1]]).round(2).tolist()
    json.dump(res, open(out, 'w'))
    print(len(res), 'faces')


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
