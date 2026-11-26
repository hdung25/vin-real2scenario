"""Auto-label sampled frames from the Vietnam clips with a large teacher model (YOLO11l),
producing a YOLO dataset to fine-tune a small, fast student model on these exact scenes."""
import glob
import os
import random

import cv2
from ultralytics import YOLO

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data", "raw")
OUT = os.path.join(ROOT, "data", "vn_traffic")
STEP = 12          # sample one frame every N frames
VAL_TAIL = 0.15    # last 15% of each clip -> validation (temporal split, no leakage)

# COCO id -> our class id
COCO_MAP = {0: 0, 1: 1, 2: 2, 3: 3, 5: 4, 7: 5, 9: 6, 11: 7}
NAMES = ["person", "bicycle", "car", "motorcycle", "bus", "truck", "traffic light", "stop sign"]


def main():
    teacher = YOLO(os.path.join(ROOT, "models", "yolo11l.pt"))
    for split in ("train", "val"):
        os.makedirs(os.path.join(OUT, "images", split), exist_ok=True)
        os.makedirs(os.path.join(OUT, "labels", split), exist_ok=True)

    total = 0
    for path in sorted(glob.glob(os.path.join(RAW, "*.mp4"))):
        name = os.path.splitext(os.path.basename(path))[0]
        cap = cv2.VideoCapture(path)
        n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        step = STEP * 2 if cap.get(cv2.CAP_PROP_FPS) > 45 else STEP
        val_start = int(n * (1 - VAL_TAIL))
        for idx in range(0, n, step):
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok:
                break
            split = "val" if idx >= val_start else "train"
            r = teacher.predict(frame, imgsz=960, conf=0.35, iou=0.6, verbose=False)[0]
            h, w = frame.shape[:2]
            lines = []
            for (x1, y1, x2, y2), c in zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist()):
                c = int(c)
                if c not in COCO_MAP:
                    continue
                bw, bh = x2 - x1, y2 - y1
                if bw * bh < 120:  # drop tiny noise
                    continue
                lines.append(f"{COCO_MAP[c]} {(x1 + bw / 2) / w:.6f} {(y1 + bh / 2) / h:.6f} {bw / w:.6f} {bh / h:.6f}")
            stem = f"{name}_{idx:05d}"
            cv2.imwrite(os.path.join(OUT, "images", split, stem + ".jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
            with open(os.path.join(OUT, "labels", split, stem + ".txt"), "w") as f:
                f.write("\n".join(lines))
            total += 1
            if total % 25 == 0:
                print(f"{total} frames labelled ({name} @ {idx}/{n})", flush=True)
        cap.release()

    with open(os.path.join(OUT, "data.yaml"), "w", encoding="utf-8") as f:
        f.write(f"path: {OUT.replace(os.sep, '/')}\ntrain: images/train\nval: images/val\n")
        f.write("names:\n" + "".join(f"  {i}: {n}\n" for i, n in enumerate(NAMES)))
    print("done", total)


if __name__ == "__main__":
    random.seed(0)
    main()
