"""Import the demo clips in data/raw into the video library and analyse them."""
import json
import os
import sys
import time

import processor

DEMOS = {
    "hanoi_street": ("Hà Nội – Đường dẫn cao tốc", "Hà Nội", "YouTube Q6OnGSzf8zg (02:00–03:00)"),
    "hanoi_city": ("Hà Nội – Khu đô thị", "Hà Nội", "YouTube l-cQOa5K2X0 (02:00–03:00)"),
    "ring_road": ("Hà Nội – Vành đai 2", "Hà Nội", "YouTube 1ido2C-snmo (02:00–03:00)"),
    "saigon_rush": ("TP.HCM – Giờ cao điểm", "TP. Hồ Chí Minh", "YouTube hcM06dTcAng (03:00–04:00)"),
}

if __name__ == "__main__":
    only = sys.argv[1:]
    for i, (key, (title, loc, src)) in enumerate(DEMOS.items()):
        if only and key not in only:
            continue
        d = os.path.join(processor.STORAGE, key)
        os.makedirs(d, exist_ok=True)
        dst = os.path.join(d, "video.mp4")
        if not os.path.exists(dst):
            processor.normalize_video(os.path.join(processor.ROOT, "data", "raw", key + ".mp4"), dst)
        with open(os.path.join(d, "meta.json"), "w", encoding="utf-8") as f:
            json.dump({"id": key, "title": title, "location": loc, "source": src, "status": "processing",
                       "created": time.time() + i, "builtin": True}, f, ensure_ascii=False)
        t = time.time()
        m = processor.analyze(d, lambda p, msg="": print(f"\r[{key}] {msg}", end="", flush=True))
        print(f"\n[{key}] done in {time.time() - t:.0f}s · events={len(m['events'])} · unique={m['unique']}")
