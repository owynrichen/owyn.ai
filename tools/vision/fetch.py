# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow"]
# ///
"""Fetches the evaluation pictures for face covering (docs/architecture/vision-spec.md, "Miss rate").

    uv run tools/vision/fetch.py <folder>

Two sets, never committed:
- mste: Monk Skin Tone Examples (Google / TONL): 19 people who consented, labelled by skin tone, pose, light and mask.
  Evaluation only: its terms allow research and annotator training, never training a model. Delete the folder afterwards.
- sfhq: SFHQ-T2I (MIT): generated people who don't exist; a fixed random sample, labelled from their prompts.
Pictures are shrunk to 1600 px. Writes index.json. Both archives are read piecemeal, so ~4 GB pass by but ~700 MB stay.
"""
import csv, io, json, random, re, sys, threading, time, urllib.error, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

MSTE = "https://storage.googleapis.com/mste/mst-e_data.zip"
SFHQ = "https://www.kaggle.com/api/v1/datasets/download/selfishgene/sfhq-t2i-synthetic-faces-from-text-2-image-models"
SFHQ_COUNT = 1600
SEED = 20261226


def get(url, headers=None):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=90) as r:
                return r.read()
        except Exception as err:
            if attempt == 4 or getattr(err, "code", None) == 404:
                raise
            time.sleep(float(err.headers.get("retry-after") or 60) if getattr(err, "code", None) == 429 else 2 * (attempt + 1))


class Remote(io.RawIOBase):
    """A remote file read by byte ranges, so single pictures come out of a large zip."""

    def __init__(self, url):
        self.url, self.pos = url, 0
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=60) as r:
            self.size = int(r.headers["content-length"])

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, offset, whence=0):
        self.pos = [0, self.pos, self.size][whence] + offset
        return self.pos

    def readinto(self, buf):
        if self.pos >= self.size:
            return 0
        end = min(self.pos + len(buf), self.size) - 1
        data = get(self.url, {"Range": f"bytes={self.pos}-{end}"})
        buf[: len(data)] = data
        self.pos += len(data)
        return len(data)


def save(data, path):
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    im.thumbnail((1600, 1600), Image.LANCZOS)
    im.save(path, quality=92)


def mste(out):
    local = threading.local()

    def archive():
        if not hasattr(local, "zip"):
            local.zip = zipfile.ZipFile(io.BufferedReader(Remote(MSTE), 1 << 20))
        return local.zip

    members = {n.rsplit("/", 1)[1]: n for n in archive().namelist() if n.lower().endswith(".jpg") and "__MACOSX" not in n}
    rows = [r for r in csv.DictReader(io.StringIO(archive().read("mst-e_data/mst-e_image_details.csv").decode())) if r["image_ID"] in members]

    def one(r):
        path = out / "mste" / r["image_ID"]
        if not path.exists():
            save(archive().read(members[r["image_ID"]]), path)
        return {"set": "mste", "file": f"mste/{path.name}", "person": r["subject_name"], "mst": int(r["MST"]), "pose": r["pose"], "light": r["lighting"], "mask": r["mask"] == "1"}

    with ThreadPoolExecutor(12) as pool:
        return list(pool.map(one, rows))


REGIONS = {
    "africa": r"african|nigerian|ghanaian|kenyan|ethiopian|somali|sudanese|congolese|zulu|senegalese|ugandan|rwandan|angolan|malian|namibian|black\b|afro",
    "east-asia": r"chinese|japanese|korean|mongol|taiwanese|east asian|tibetan|vietnamese|thai|filipin|indonesian|malay|cambodian|southeast asian|burmese|laotian",
    "south-asia": r"south asian|indian|pakistani|bangladeshi|sri lankan|nepal|punjabi|tamil|bengali",
    "middle-east": r"middle eastern|arab|iranian|persian|turkish|iraqi|syrian|lebanese|saudi|egyptian|moroccan|algerian|kurdish|bahraini|yemeni|libyan|tunisian|israeli|afghan|jordanian|kuwaiti|omani|qatari|berber",
    "pacific": r"polynesian|melanesian|micronesian|papuan|samoan|tongan|maori|hawaiian|fijian|guamanian|aboriginal",
    "americas": r"hispanic|latin|mexican|brazilian|peruvian|colombian|native american|puerto rican|cuban|indigenous|inuit|andean|amazonian|bolivian|chilean|guatemalan",
    "europe": r"european|caucasian|scandinavian|german|french|italian|spanish|irish|british|russian|polish|greek|swedish|norwegian|dutch|slavic|white\b|ukrainian|nordic|mediterranean|arctic",
}


def labels(prompt):
    p = prompt.lower()
    age = re.search(r"(\d+)[ -](year|month)", p)
    years = None if not age else int(age[1]) if age[2] == "year" else 1
    return {
        "region": next((k for k, v in REGIONS.items() if re.search(rf"\b(?:{v})", p)), "other"),
        "age": "unknown" if years is None else "child" if years < 13 else "teen" if years < 18 else "adult" if years < 65 else "older",
        "sex": "female" if re.search(r"\b(woman|girl|lady|female|sister|mother|grandmother|she|her)\b", p) else "male" if re.search(r"\b(man|boy|guy|male|brother|father|grandfather|gentleman|he|his)\b", p) else "unknown",
        "headwear": bool(re.search(r"hijab|headscarf|turban|head ?wrap|niqab|veil|\bhat\b|\bcap\b|beanie|helmet|beret|fedora|hood|bandana|crown", p)),
        "glasses": bool(re.search(r"glasses|spectacles|goggles", p)),
        "profile": bool(re.search(r"profile|three-quarter|over (?:the |their )?(?:right |left )?shoulder", p)),
    }


def sfhq(out):
    data = zipfile.ZipFile(io.BytesIO(get(f"{SFHQ}?fileName=SFHQ_T2I_dataset.csv")))
    rows = list(csv.DictReader(io.TextIOWrapper(data.open(data.namelist()[0]), "utf8")))
    rows = random.Random(SEED).sample(rows, SFHQ_COUNT)

    def one(r):
        name = r["image_filename"]
        path = out / "sfhq" / name
        if not path.exists():
            try:
                save(get(f"{SFHQ}/images%2Fimages%2F{name}"), path)
            except urllib.error.HTTPError as err:
                if err.code != 404:
                    raise
                return None  # a few names in the list have no file
        return {"set": "sfhq", "file": f"sfhq/{name}", "person": name, **labels(r["text_prompt"])}

    with ThreadPoolExecutor(3) as pool:  # Kaggle limits how fast files may be fetched
        return [r for r in pool.map(one, rows) if r]


if __name__ == "__main__":
    out = Path(sys.argv[1])
    for name in ("mste", "sfhq"):
        (out / name).mkdir(parents=True, exist_ok=True)
    index = mste(out) + sfhq(out)
    (out / "index.json").write_text(json.dumps(index, indent=0))
    print(f"{len(index)} pictures in {out}")
