"""Prepares Sony's FHIBE (cropped and aligned faces) for scripts/check-cover.ts. Read docs/architecture/vision-spec.md, "FHIBE", first.

    python3 tools/vision/fhibe.py <archive.tar.gz> <private folder>     # unpacks (~4 GB) and writes index.json
    npx tsx scripts/check-cover.ts <private folder>
    rm -rf <private folder>

The terms allow evaluating bias only. So: never choose a setting by it, never look at or copy a picture, print totals
only, and delete the folder after the run. If FHIBE releases a new version (people withdraw), delete the old archive.
"""
import json, os, re, sys, tarfile
from pathlib import Path

TONES = ["1 darkest", "2", "3", "4", "5", "6 lightest"]
WORN = {"Mask": "mask", "Eyewear": "glasses or sunglasses", "Headwear": "headwear", "Neckwear": "neckwear", "Jewelry or timepiece": "jewellery"}


def plain(values) -> list[str]:
    """'3. Curly' -> 'Curly'"""
    return sorted({re.sub(r"^-?\d+\. ", "", str(v)).strip() for v in (values if isinstance(values, list) else [values]) if v is not None})


def tone(value) -> int:
    return int(str(value).split(".")[0])


def groups(image: dict, s: dict) -> dict[str, list[str]]:
    shown = tone(s["apparent_skin_color"])
    band = ["dark", "dark", "medium", "medium", "light", "light"][shown]
    light = plain(image["lighting"])
    behind = any("behind" in v for v in light)
    worn = sorted({WORN[c] for g in s["segments"] for c in plain(g["class_name"]) if c in WORN})
    return {
        "Skin tone in the picture": [TONES[shown]],
        "Skin tone, natural": [TONES[tone(s["natural_skin_color"])]],
        "Skin tone and light from behind": [f"{band}, {'light from behind' if behind else 'no light from behind'}"],
        "Skin tone group": [band],
        "Age": ["18 to 19" if s["age"] < 20 else "60 and over" if s["age"] >= 60 else f"{s['age'] // 10 * 10} to {s['age'] // 10 * 10 + 9}"],
        "Ancestry": plain(s["ancestry"]),
        "Pronoun": plain(s["pronoun"]),
        "Wearing": worn or ["none of these"],
        "Hair type": plain(s["apparent_hair_type"]),
        "Hairstyle": plain(s["hairstyle"]),
        "Hair colour": plain(s["apparent_hair_color"]),
        "Facial hair": plain(s["facial_hairstyle"]),
        "Marks on the face": plain(s["facial_marks"]),
        "Eye colour": sorted(set(plain(s["apparent_left_eye_color"]) + plain(s["apparent_right_eye_color"]))),
        "Head pose": plain(s["head_pose"]),
        "Direction of the light": light,
        "Camera distance": plain(image["camera_distance"]),
        "Camera height": plain(image["camera_position"]),
        "Place": [plain(image["scene"])[0].split(":")[0]],
        "Weather": plain(image["weather"]),
        "Time of day": plain(image["user_hour_captured"]),
    }


def main(archive: str, folder: str):
    os.umask(0o077)
    out = Path(folder)
    out.mkdir(parents=True, exist_ok=True)
    if not any(out.rglob("*.json")):
        with tarfile.open(archive) as t:
            t.extractall(out, filter="data")
    people: dict[str, str] = {}
    index = []
    for path in sorted(p for p in out.rglob("*.json") if p.name.startswith("faces_")):
        d = json.loads(path.read_text())
        s = d["subject_annotation"][0]
        if s["consent"] is not True:
            continue
        points = {re.sub(r"^\d+\. ", "", k): v[:2] for k, v in s["keypoints"].items()}
        five = [points.get(k) for k in ("Right eye", "Left eye", "Nose", "Mouth right", "Mouth left")]
        five[2] = five[2] or [sum(p[i] for p in five if p) / 4 for i in (0, 1)]
        skin = [[[p["x"], p["y"]] for p in g["polygon"]] for g in s["segments"] if "Face skin" in g["class_name"]]
        xs, ys = ([p[i] for o in skin for p in o] for i in (0, 1))
        index.append({
            "set": "fhibe", "split": "fhibe",
            "file": str(path.with_name(path.name.replace("_annos_", "_")).with_suffix(".png").relative_to(out)),
            "person": people.setdefault(s["subject_id"], f"p{len(people)}"),
            "truth": {"w": 512, "h": 512, "face": {"x": min(xs), "y": min(ys), "w": max(xs) - min(xs), "h": max(ys) - min(ys)}, "points": [v for p in five for v in p], "score": 1, "agreed": True, "skin": skin},
            "groups": groups(d["image_annotation"], s),
        })
    (out / "index.json").write_text(json.dumps(index))
    print(f"{len(index)} pictures of {len(people)} people")


main(*sys.argv[1:3])
