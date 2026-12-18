"""Align the on-screen subtitle text of each scene to its voiceover with faster-whisper.

The display text ("sub") is written for reading and differs from the spoken text ("tts",
phonetic brand names), so whisper's word timestamps give the speech timeline and the
display text is mapped onto it by character progress. Output: public/subs.json
(--lang en: script/script.en.json + public/audio_en -> public/subs_en.json)
"""
import json
import pathlib
import re
import subprocess
import sys

from faster_whisper import WhisperModel

root = pathlib.Path(__file__).resolve().parents[1]
LANG = 'en' if sys.argv[1:3] == ['--lang', 'en'] else 'vi'
SUFFIX = '_en' if LANG == 'en' else ''
script = json.loads((root / f"script/script{'.en' if LANG == 'en' else ''}.json").read_text(encoding='utf-8'))
MAX_CHARS = 64


def duration(path):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                                capture_output=True, text=True).stdout.strip())


def phrases(text):
    """Split into readable chunks at punctuation, then by length."""
    parts = [p.strip() for p in re.split(r'(?<=[.,:;?!—])\s+', text) if p.strip()]
    out = []
    for p in parts:
        words, cur = p.split(), ''
        for w in words:
            if cur and len(cur) + 1 + len(w) > MAX_CHARS:
                out.append(cur)
                cur = w
            else:
                cur = f'{cur} {w}'.strip()
        if cur:
            out.append(cur)
    # merge very short pieces into the previous chunk, but never across the end of a sentence;
    # a short piece that starts a sentence ("Next,", "No filming.") joins the following chunk instead
    merged = []
    for p in out:
        if merged and len(p) < 14 and not merged[-1].endswith(('.', '?', '!')) and len(merged[-1]) + len(p) + 1 <= MAX_CHARS + 12:
            merged[-1] += ' ' + p
        else:
            merged.append(p)
    final = []
    for p in merged:
        if final and len(final[-1]) < 14 and len(final[-1]) + len(p) + 1 <= MAX_CHARS + 12 and \
                (len(final) == 1 or final[-2].endswith(('.', '?', '!', ':'))):
            final[-1] += ' ' + p
        else:
            final.append(p)
    return final


# CPU int8: this machine's CUDA runtime lacks cuBLAS 12, and ~2.5 min of audio is quick on CPU.
model = WhisperModel('small', device='cpu', compute_type='int8')

result = {}
for s in script['scenes']:
    audio = root / f'public/audio{SUFFIX}' / f"{s['id']}.mp3"
    dur = duration(audio)
    segs, _ = model.transcribe(str(audio), language=LANG, word_timestamps=True, vad_filter=False)
    words = [w for seg in segs for w in seg.words]
    # speech timeline as (cumulative spoken chars, time)
    total = sum(len(w.word.strip()) for w in words) or 1
    timeline, acc = [(0.0, words[0].start if words else 0.0)], 0
    for w in words:
        acc += len(w.word.strip())
        timeline.append((acc / total, w.end))
    def at(r):
        for (r0, t0), (r1, t1) in zip(timeline, timeline[1:]):
            if r <= r1:
                return t0 + (t1 - t0) * ((r - r0) / (r1 - r0) if r1 > r0 else 0)
        return timeline[-1][1]
    chunks, disp = phrases(s['sub']), None
    n = sum(len(c) for c in chunks)
    cum, out = 0, []
    for c in chunks:
        start = at(cum / n)
        cum += len(c)
        end = at(cum / n)
        out.append({'text': c, 'start': round(start, 2), 'end': round(end + 0.15, 2)})
    for a, b in zip(out, out[1:]):      # no overlaps, no flicker gaps
        a['end'] = b['start']
    result[s['id']] = {'duration': round(dur, 2), 'heard': ' '.join(w.word.strip() for w in words), 'chunks': out}
    print(s['id'], f'{dur:.2f}s', len(out), 'chunks |', result[s['id']]['heard'][:70], flush=True)

(root / f'public/subs{SUFFIX}.json').write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding='utf-8')
