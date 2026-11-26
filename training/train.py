"""Fine-tune YOLO11s on the auto-labelled Vietnam traffic frames."""
import os
import shutil

import torch
from ultralytics import YOLO

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if __name__ == "__main__":
    device = 0 if torch.cuda.is_available() else "cpu"
    model = YOLO(os.path.join(ROOT, "models", "yolo11s.pt"))
    model.train(
        data=os.path.join(ROOT, "data", "vn_traffic", "data.yaml"),
        epochs=int(os.environ.get("EPOCHS", 40)),
        imgsz=800,
        batch=8,
        device=device,
        workers=2,
        project=os.path.join(ROOT, "training", "runs"),
        name="vn_yolo11s",
        exist_ok=True,
        patience=15,
        cos_lr=True,
        close_mosaic=8,
        fliplr=0.5,
        hsv_v=0.5,
        plots=True,
        verbose=False,
    )
    best = os.path.join(ROOT, "training", "runs", "vn_yolo11s", "weights", "best.pt")
    shutil.copy(best, os.path.join(ROOT, "models", "vn_traffic_yolo11s.pt"))
    metrics = YOLO(best).val(data=os.path.join(ROOT, "data", "vn_traffic", "data.yaml"), imgsz=800, device=device, verbose=True)
    print("mAP50", metrics.box.map50, "mAP50-95", metrics.box.map)
