"""Write out/vin-real2scenario-demo.srt with the same timing as the Remotion composition (src/data.ts)."""
import json, math, pathlib
root = pathlib.Path(__file__).resolve().parents[1]
subs = json.loads((root / 'public/subs.json').read_text(encoding='utf-8'))
script = json.loads((root / 'script/script.json').read_text(encoding='utf-8'))
FPS, LEAD = 30, 6
def ts(sec):
    ms = int(round(sec * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
    return f'{h:02}:{m:02}:{s:02},{ms:03}'
out, n, frm = [], 1, 0
for sc in script['scenes']:
    d = subs[sc['id']]
    base = (frm + LEAD) / FPS
    for c in d['chunks']:
        out.append(f"{n}\n{ts(base + c['start'])} --> {ts(base + c['end'])}\n{c['text']}\n"); n += 1
    frm += math.ceil((d['duration'] + 0.55) * FPS) + LEAD + (75 if sc['id'] == 's13_outro' else 0)
(root / 'out/vin-real2scenario-demo.srt').write_text('\n'.join(out), encoding='utf-8')
print(n - 1, 'cues, total', frm / FPS, 's')
