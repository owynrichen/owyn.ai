import glob, json, subprocess, tempfile, numpy as np, soundfile as sf, librosa, torch
from speechbrain.inference.speaker import EncoderClassifier
from transformers import Wav2Vec2FeatureExtractor, WavLMForXVector
from common import *
torch.set_num_threads(6)
# impostor floor: another voice, made on the spot with macOS `say`
TMP = tempfile.mkdtemp()
for i in range(1, 6):
    subprocess.run(['say', '-v', 'Daniel', '-o', f'{TMP}/other-{i}.wav', '--data-format=LEI16@24000', f'This is a different speaker, sentence {i} of a baseline.'], check=True)
ecapa = EncoderClassifier.from_hparams('speechbrain/spkrec-ecapa-voxceleb', savedir=CACHE + '/ecapa')
fe = Wav2Vec2FeatureExtractor.from_pretrained('microsoft/wavlm-base-plus-sv'); wl = WavLMForXVector.from_pretrained('microsoft/wavlm-base-plus-sv').eval()
def load(p): x, _ = librosa.load(p, sr=16000); return x
def emb(x):
    with torch.no_grad():
        a = ecapa.encode_batch(torch.from_numpy(x)[None])[0, 0]
        b = wl(**fe(x, sampling_rate=16000, return_tensors='pt')).embeddings[0]
    return [torch.nn.functional.normalize(v, dim=0) for v in (a, b)]
held = {n: emb(load(f'{V}/heldout-{n}.wav')) for n in ['reading', 'expressions']}
res = {}
def score(name, files):
    es = [emb(load(f)) for f in files]
    r = {}
    for k, i in (('ecapa', 0), ('wavlm', 1)):
        for n in held:
            s = [float(e[i] @ held[n][i]) for e in es]
            r[f'{k}_{n}'] = round(float(np.mean(s)), 3)
        r[f'{k}_mean'] = round((r[f'{k}_reading'] + r[f'{k}_expressions'])/2, 3)
    res[name] = r
    print(name, r)
for n in ['elevenlabs', 'chatterbox', 'turbo'] + sorted({Path(p).name.rsplit('-', 1)[0] for p in glob.glob(f'{OUT}/pocket*.wav')}):
    score(n, [f'{OUT}/{n}-{i}.wav' for i in range(1, 6)])
score('real: reference clip', [f'{V}/ref-23s.wav'])
score('floor: other speaker (macOS Daniel)', [f'{TMP}/other-{i}.wav' for i in range(1, 6)])
r = {k: round(float(held['reading'][i] @ held['expressions'][i]), 3) for k, i in (('ecapa', 0), ('wavlm', 1))}
res['real vs real: held-out reading vs expressions'] = r; print(r)
json.dump(res, open(f'{OUT}/similarity.json', 'w'), indent=1)
