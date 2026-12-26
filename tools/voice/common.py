# Shared paths and sentences. Everything derived from Owyn's voice is written to the share, never the repo.
import json, os, subprocess, sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CACHE = os.path.expanduser('~/.cache/owyn-voice')  # venv and public models only
SHARE = json.loads(subprocess.check_output(['node', 'tools/art-share.mjs', 'paths'], cwd=REPO))['dev']['review']
SHARE = os.path.dirname(SHARE.rstrip('/'))
V = SHARE + '/voice'
REVIEW = SHARE + '/review/voice-clone'
OUT = V + '/samples'
os.makedirs(OUT, exist_ok=True)
# "Owen" spelling so every engine says the name the same way
SENTENCES = [
    "Hi, I'm Owen. Thanks for coming by.",
    "That's a good question. Let me think about it for a second.",
    "I spend most of my time building things, mostly software, and sometimes art.",
    "Honestly, I'd rather hear what you think first.",
    "It looks clear this evening, with a light breeze from the west and about forty degrees.",
]
def save_stats(engine, stats):
    json.dump(stats, open(f'{OUT}/{engine}.timing.json', 'w'), indent=1)
    print(engine, json.dumps(stats))
