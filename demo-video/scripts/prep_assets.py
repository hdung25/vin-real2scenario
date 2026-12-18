"""Synthesize the music bed and SFX (no third-party audio), and write public/meta.json
with clip and voice durations for the Remotion composition."""
import json, pathlib, subprocess, wave
import numpy as np
from scipy.signal import butter, sosfilt

root = pathlib.Path(__file__).resolve().parents[1]
SR = 44100
rng = np.random.default_rng(7)

def save(path, x):
    x = np.clip(x, -1, 1)
    st = np.stack([x, x], 1) if x.ndim == 1 else x
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((st * 32767).astype('<i2').tobytes())

def dur(p):
    return float(subprocess.run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(p)],capture_output=True,text=True).stdout.strip())

def hz(m): return 440 * 2 ** ((m - 69) / 12)

# ---- music: 100 bpm, Am - F - C - G, pad + pluck arpeggio + soft kick/hat after the intro
BPM, LEN = 100, 184.0
beat = 60 / BPM; bar = 4 * beat
n = int(LEN * SR); t = np.arange(n) / SR
mix = np.zeros((n, 2))
chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]   # Am F C G
lp = butter(2, 1800, 'low', fs=SR, output='sos')
bars = int(LEN / bar) + 1
for b in range(bars):
    ch = chords[(b // 2) % 4]
    s0 = int(b * bar * SR); s1 = min(n, int((b + 1) * bar * SR) + int(0.4 * SR))
    if s0 >= n: break
    tt = np.arange(s1 - s0) / SR
    env = np.minimum(1, tt / 0.6) * np.minimum(1, np.maximum(0, (bar + 0.4 - tt) / 0.6))
    pad = np.zeros(len(tt))
    for m in ch:
        for det in (-0.08, 0.08):
            f = hz(m - 12) * 2 ** (det / 12)
            pad += np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt) + 0.12 * np.sin(6 * np.pi * f * tt)
    pad = sosfilt(lp, pad * env) * 0.035
    mix[s0:s1, 0] += pad; mix[s0:s1, 1] += pad
    # pluck arpeggio, 8th notes
    arp = ch + [ch[1] + 12, ch[2] + 12, ch[1] + 12, ch[0] + 12, ch[2]]
    for k in range(8):
        p0 = s0 + int(k * beat / 2 * SR)
        L = int(0.7 * SR)
        if p0 + L > n: continue
        tk = np.arange(L) / SR
        f = hz(arp[k % len(arp)] + 12)
        note = (np.sin(2 * np.pi * f * tk) + 0.25 * np.sin(4 * np.pi * f * tk)) * np.exp(-tk * 6) * 0.05
        pan = 0.5 + 0.35 * np.sin(k * 1.3)
        mix[p0:p0 + L, 0] += note * (1 - pan); mix[p0:p0 + L, 1] += note * pan
# drums from 9.6 s on
hp = butter(2, 7000, 'high', fs=SR, output='sos')
for i in range(int(LEN / beat)):
    s = int(i * beat * SR); tb = i * beat
    if tb < 9.6 or tb > LEN - 6: continue
    if i % 2 == 0:
        L = int(0.35 * SR); tk = np.arange(L) / SR
        kick = np.sin(2 * np.pi * (48 + 90 * np.exp(-tk * 30)) * tk) * np.exp(-tk * 9) * 0.22
        mix[s:s + L] += kick[:, None]
    h0 = s + int(beat / 2 * SR); L = int(0.06 * SR)
    if h0 + L < n:
        hat = sosfilt(hp, rng.standard_normal(L)) * np.exp(-np.arange(L) / SR * 60) * 0.035
        mix[h0:h0 + L] += hat[:, None]
mix[:int(2 * SR)] *= np.linspace(0, 1, int(2 * SR))[:, None]
mix /= np.abs(mix).max() / 0.8
save(root / 'public/sfx/music.wav', mix)

# ---- whoosh: swept band-pass noise
L = int(0.7 * SR); x = rng.standard_normal(L); out = np.zeros(L); hop = 512
for i in range(0, L, hop):
    c = 300 + 3500 * (i / L) ** 1.5
    sos = butter(2, [c * 0.6, c * 1.4], 'band', fs=SR, output='sos')
    out[i:i + hop] = sosfilt(sos, x[max(0, i - 2048):i + hop])[-len(out[i:i + hop]):]
env = np.sin(np.pi * np.arange(L) / L) ** 2
save(root / 'public/sfx/whoosh.wav', out * env / np.abs(out * env).max() * 0.6)
# ---- pop (counter / card in)
L = int(0.18 * SR); tk = np.arange(L) / SR
pop = np.sin(2 * np.pi * (900 - 500 * tk / 0.18) * tk) * np.exp(-tk * 28) * 0.5
save(root / 'public/sfx/pop.wav', pop)
# ---- impact (hero / outro)
L = int(1.4 * SR); tk = np.arange(L) / SR
imp = (np.sin(2 * np.pi * (40 + 60 * np.exp(-tk * 8)) * tk) * np.exp(-tk * 3) * 0.7
       + sosfilt(butter(2, 2500, 'low', fs=SR, output='sos'), rng.standard_normal(L)) * np.exp(-tk * 7) * 0.25)
save(root / 'public/sfx/impact.wav', imp / np.abs(imp).max() * 0.8)

meta = {'clips': {p.stem: round(dur(p), 3) for p in sorted((root / 'public/clips').glob('*.mp4'))},
        'clips_en': {p.stem: round(dur(p), 3) for p in sorted((root / 'public/clips_en').glob('*.mp4'))},
        'footage': {p.stem: round(dur(p), 3) for p in sorted((root / 'public/footage').glob('*.mp4'))}}
(root / 'public/meta.json').write_text(json.dumps(meta, indent=1))
print(meta)
