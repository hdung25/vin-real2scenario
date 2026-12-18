"""Per-scene voiceover: gentle Vietnamese female voice, English terms read by an English voice.

In script.json "tts", text in [brackets] is an English term (OpenSCENARIO, three-D, YOLO eleven ...).
Each sentence is split into Vietnamese / English pieces, every piece is synthesised with edge-tts,
trimmed, loudness-matched, and joined with short joins inside a sentence and a calm pause between
sentences. The English voice is pitch-shifted towards the Vietnamese voice so terms blend in.

Usage: python scripts/gen_voice.py [--lang en] [scene_id ...]   (no ids = all scenes)
  --lang en reads script/script.en.json (one English voice, no [brackets]) and writes public/audio_en/.
"""
import asyncio
import hashlib
import json
import pathlib
import re
import subprocess
import sys

import edge_tts

root = pathlib.Path(__file__).resolve().parents[1]
args = sys.argv[1:]
LANG = 'en' if '--lang' in args and args[args.index('--lang') + 1] == 'en' else 'vi'
args = [a for i, a in enumerate(args) if a != '--lang' and (i == 0 or args[i - 1] != '--lang')]
SUFFIX = '_en' if LANG == 'en' else ''
script = json.loads((root / f"script/script{'.en' if LANG == 'en' else ''}.json").read_text(encoding='utf-8'))
only = set(args)
VI, EN = script['voice'], script.get('voice_en', 'en-US-AvaNeural')
RATE, EN_RATE, EN_PITCH = script.get('rate', '-2%'), script.get('rate_en', '-8%'), script.get('pitch_en', '+0Hz')
SR = 24000
JOIN, COMMA, SENT = 0.07, 0.0, 0.42  # seconds of silence between pieces / after a sentence
tmp = root / f'.voice{SUFFIX}'


def run(*a):
    subprocess.run(a, check=True, capture_output=True)


def duration(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                         capture_output=True, text=True).stdout.strip()
    return float(out or 0)


async def synth(text, voice, rate, pitch, out):
    for attempt in range(16):
        try:
            part = out.with_suffix('.part.mp3')
            await edge_tts.Communicate(text, voice, rate=rate, pitch=pitch).save(str(part))
            if duration(part) > 0.25:
                part.replace(out)
                return
        except Exception as exc:  # noqa: BLE001 - the service drops connections now and then
            print(f'    retry {attempt + 1}: {type(exc).__name__}', flush=True)
        await asyncio.sleep(min(30, 2 + attempt * 3))
    raise RuntimeError(f'TTS failed: {text}')


def clean(src, dst):
    """Trim edge silence, mono 24 kHz, loudness -19 LUFS."""
    run('ffmpeg', '-y', '-loglevel', 'error', '-i', str(src), '-af',
        'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,areverse,'
        'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.04,areverse,'
        'loudnorm=I=-19:TP=-2:LRA=7', '-ar', str(SR), '-ac', '1', str(dst))


def pieces(sentence):
    out = []
    for m in re.finditer(r'\[([^\]]+)\]|([^\[]+)', sentence):
        if m.group(1):
            out.append(('en', m.group(1).strip()))
        elif re.search(r'\w', m.group(2)):
            out.append(('vi', m.group(2).strip()))
    return out


async def scene_audio(scene):
    sid = scene['id']
    d = tmp / sid
    d.mkdir(parents=True, exist_ok=True)
    sentences = [s.strip() for s in re.split(r'(?<=[.?!:])\s+(?![^\[]*\])', scene['tts']) if s.strip()]
    parts = []
    for si, sent in enumerate(sentences):
        ps = pieces(sent)
        for pi, (lang, text) in enumerate(ps):
            key = hashlib.md5(f'{lang}|{text}|{VI}|{RATE}|{EN_RATE}|{EN_PITCH}'.encode()).hexdigest()[:10]
            raw = d / f'{si:02d}_{pi:02d}_{lang}_{key}.mp3'
            if raw.exists():
                pass
            elif lang == 'en':
                # Trailing punctuation of the sentence belongs to the Vietnamese voice's rhythm.
                await synth(text, EN, EN_RATE, EN_PITCH, raw)
            else:
                await synth(text, VI, RATE, '+0Hz', raw)
            wav = raw.with_suffix('.wav')
            clean(raw, wav)
            last = pi == len(ps) - 1
            gap = SENT if last else (COMMA + 0.16 if text.endswith(',') else JOIN)
            parts.append((wav, gap))
    lst = d / 'list.txt'
    lines = []
    for i, (wav, gap) in enumerate(parts):
        lines.append(f"file '{wav.as_posix()}'")
        if i < len(parts) - 1:
            sil = d / f'sil_{int(gap * 1000)}.wav'
            if not sil.exists():
                run('ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', f'anullsrc=r={SR}:cl=mono', '-t', f'{gap:.3f}', str(sil))
            lines.append(f"file '{sil.as_posix()}'")
    lst.write_text('\n'.join(lines), encoding='utf-8')
    out = root / f'public/audio{SUFFIX}' / f'{sid}.mp3'
    run('ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', str(lst),
        '-af', 'afade=t=in:d=0.02', '-ar', '44100', '-ac', '2', '-b:a', '192k', str(out))
    return duration(out)


async def main():
    (root / f'public/audio{SUFFIX}').mkdir(parents=True, exist_ok=True)
    total = 0
    for s in script['scenes']:
        if only and s['id'] not in only:
            continue
        dur = await scene_audio(s)
        total += dur
        print(s['id'], f'{dur:.2f}', flush=True)
    print('voice total', round(total, 1))


asyncio.run(main())
