# Pocket TTS clone of Owyn, run in the service's own image (deploy/pocket-tts) with the gated weights mounted
# (pocket_fetch.py). `export <ref>` makes the voice file; `run <image> <voice> <cpus> [name]` serves it, times the five
# sentences and, with a name, keeps the audio. The voice file is derived from his voice: it lives on the share, and only
# a temporary copy is mounted into the container.
import io, json, shutil, subprocess, sys, tempfile, time, urllib.parse, urllib.request
import numpy as np, soundfile as sf
from common import *

VOICES = V + '/pocket'
MODELS = CACHE + '/pocket-models'
os.makedirs(VOICES, exist_ok=True)
IMAGE = 'localhost/owyn-pocket-tts'

def export(ref):
    with tempfile.TemporaryDirectory() as tmp:
        os.chmod(tmp, 0o777)
        shutil.copyfile(f'{V}/{ref}.wav', f'{tmp}/ref.wav')
        subprocess.run(['podman', 'run', '--rm', '--user', '0', '-v', f'{MODELS}:/models:ro', '-v', f'{tmp}:/voice', IMAGE,
                        'export-voice', '/voice/ref.wav', '/voice/voice.safetensors'], check=True)
        shutil.copyfile(f'{tmp}/voice.safetensors', f'{VOICES}/{ref}.safetensors')
    print('exported', ref, os.path.getsize(f'{VOICES}/{ref}.safetensors'), 'bytes')

def tts(text):
    data = urllib.parse.urlencode({'text': text}).encode()
    t0 = time.time()
    first = audible = None
    buf = b''
    with urllib.request.urlopen('http://127.0.0.1:8765/tts', data=data, timeout=300) as r:
        while chunk := r.read1(65536):
            buf += chunk
            if len(buf) <= 44:
                continue
            first = first or time.time() - t0
            if not audible and np.abs(np.frombuffer(buf[44:44 + (len(buf) - 44) // 2 * 2], '<i2')).max() > 327:  # -40 dBFS
                audible = time.time() - t0
    a = np.frombuffer(buf[44:44 + (len(buf) - 44) // 2 * 2], '<i2')
    return a, first, audible, time.time() - t0

def run(image, voice, cpus, name=None):
    with tempfile.TemporaryDirectory() as tmp:
        os.chmod(tmp, 0o755)
        if voice != 'george':  # george: the stock voice in the image, as a control for the machine's load
            shutil.copyfile(f'{VOICES}/{voice}.safetensors', f'{tmp}/voice.safetensors')
            os.chmod(f'{tmp}/voice.safetensors', 0o644)
        cid = subprocess.check_output(['podman', 'run', '-d', '--rm', '--read-only', '--cpus', cpus, '-e', f'RAYON_NUM_THREADS={cpus}',
                                       '-p', '127.0.0.1:8765:8000', '-v', f'{MODELS}:/models:ro', '-v', f'{tmp}:/voice:ro', image,
                                       'serve', '--host', '0.0.0.0', '--port', '8000', '--default-voice',
                                       'george' if voice == 'george' else '/voice/voice.safetensors'], text=True).strip()
        try:
            for _ in range(120):
                try:
                    tts('Warm up.')
                    break
                except OSError:
                    time.sleep(1)
            runs = []
            for i, s in enumerate(SENTENCES):
                a, first, audible, total = tts(s)
                if name:
                    sf.write(f'{OUT}/{name}-{i+1}.wav', a, 24000, subtype='PCM_16')
                runs.append(dict(gen_s=round(total, 2), audio_s=round(len(a) / 24000, 2), first_audio_s=round(first, 3), first_audible_s=round(audible, 3)))
        finally:
            subprocess.run(['podman', 'stop', '-t', '2', cid], stdout=subprocess.DEVNULL)
    r = dict(image=image, voice=voice, cpus=int(cpus), load_1m=round(os.getloadavg()[0], 1),
             realtime=round(sum(x['audio_s'] for x in runs) / sum(x['gen_s'] for x in runs), 2),
             first_audio_s=round(float(np.median([x['first_audio_s'] for x in runs])), 2),
             first_audible_s=round(float(np.median([x['first_audible_s'] for x in runs])), 2), runs=runs)
    json.dump(r, open(f'{VOICES}/timing-{image.split("/")[-1]}-{voice}-{cpus}.json', 'w'), indent=1)
    print(json.dumps({k: v for k, v in r.items() if k != 'runs'}))

if __name__ == '__main__':
    {'export': export, 'run': run}[sys.argv[1]](*sys.argv[2:])
