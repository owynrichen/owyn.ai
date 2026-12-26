import json, sys, numpy as np, soundfile as sf, librosa, torch
from scipy.signal import resample_poly
from silero_vad import load_silero_vad, get_speech_timestamps
from transformers import ASTForAudioClassification, AutoFeatureExtractor
from speechbrain.inference.speaker import EncoderClassifier
from common import V, CACHE

vad = load_silero_vad()
astn = 'MIT/ast-finetuned-audioset-10-10-0.4593'
fe = AutoFeatureExtractor.from_pretrained(astn); ast = ASTForAudioClassification.from_pretrained(astn).eval()
ecapa = EncoderClassifier.from_hparams('speechbrain/spkrec-ecapa-voxceleb', savedir=CACHE + '/ecapa')
db = lambda x: 20*np.log10(x + 1e-12)

def rt60(x, sr, segs):
    # slope of the energy decay right after speech offsets: 10 ms frames, fit -5 to -25 dB, median
    h = sr//100; e = db(np.sqrt(np.convolve(x**2, np.ones(h*2)/(h*2), 'same')[::h]))
    out = []
    for s in segs:
        i = s['end']//h; t = e[max(0,i-30):i+60]
        if len(t) < 30: continue
        p = int(np.argmax(t[20:40])) + 20
        d = t[p:]; peak = d[0]
        a = np.argmax(d < peak-5); b = np.argmax(d < peak-25)
        if b <= a+3: continue
        y = d[a:b+1]; k = np.arange(len(y))*0.01
        slope = np.polyfit(k, y, 1)[0]
        if slope < -10: out.append(-60/slope)
    return (float(np.median(out)), float(np.percentile(out,25)), float(np.percentile(out,75)), len(out)) if out else None

for name in ['owyn-lip-sync-reading', 'owyn-facial-expressions']:
    x, sr = sf.read(f'{V}/{name}.wav', dtype='float32')
    x16 = librosa.resample(x, orig_sr=sr, target_sr=16000)
    segs = get_speech_timestamps(torch.from_numpy(x16), vad, sampling_rate=16000, speech_pad_ms=30)
    mask = np.zeros(len(x16), bool)
    for s in segs: mask[s['start']:s['end']] = True
    fr = 320; n = len(x16)//fr
    rms = np.sqrt((x16[:n*fr].reshape(n, fr)**2).mean(1)); m = mask[:n*fr].reshape(n, fr).mean(1)
    sp = rms[m > 0.9]; no = rms[m < 0.1]
    noise = float(np.percentile(no, 20)) if len(no) else 0; speech = float(np.sqrt((sp**2).mean())) if len(sp) else 0
    peak = float(np.abs(x).max()); clip = int((np.abs(x) > 0.999).sum())
    S = np.abs(librosa.stft(x16, n_fft=1024))**2
    nf = S[:, librosa.time_to_frames(0, sr=16000, hop_length=256):]
    hum = None
    tags = []
    for i in range(0, max(1, len(x16)-16000), 5*16000):
        w = x16[i:i+10*16000]
        with torch.no_grad():
            p = torch.sigmoid(ast(**fe(w, sampling_rate=16000, return_tensors='pt')).logits)[0]
        top = p.topk(4)
        music = float(p[137]); 
        tags.append([i//16000, [(ast.config.id2label[int(j)], round(float(v),2)) for v, j in zip(top.values, top.indices)], round(music,3)])
    embs = []
    for s in segs:
        if s['end']-s['start'] < 24000: continue
        e = ecapa.encode_batch(torch.from_numpy(x16[s['start']:s['end']])[None])[0,0]
        embs.append((s['start']/16000, torch.nn.functional.normalize(e, dim=0)))
    sim = []
    if embs:
        M = torch.stack([e for _, e in embs]); c = torch.nn.functional.normalize(M.mean(0), dim=0)
        sim = [[round(t,1), round(float(e@c),2)] for t, e in embs]
    r = dict(sr=sr, seconds=round(len(x)/sr,2), speech_s=round(mask.sum()/16000,2), speech_share=round(float(mask.mean()),3),
             speech_dbfs=round(float(db(speech)),1), noise_floor_dbfs=round(float(db(noise)),1), snr_db=round(float(db(speech)-db(noise)),1),
             peak_dbfs=round(float(db(peak)),2), clipped_samples=clip, rt60_est=rt60(x16, 16000, segs),
             segments=[[round(s['start']/16000,2), round(s['end']/16000,2)] for s in segs], speaker_consistency=sim, tags=tags)
    json.dump(r, open(f'{V}/{name}.analysis.json','w'), indent=1)
    print(name, json.dumps({k:v for k,v in r.items() if k not in ('words',)}))
