"""Evaluate the fine-tuned model and the COCO baseline on the val split; write models/training_summary.json."""
import json
import os

import torch
from ultralytics import YOLO

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "vn_traffic", "data.yaml")
RUN = os.path.join(ROOT, "training", "runs", "vn_yolo11s")
KEYS = ["person", "bicycle", "car", "motorcycle", "bus", "truck", "traffic_light", "stop_sign"]

def main():
    device = 0 if torch.cuda.is_available() else "cpu"
    m = YOLO(os.path.join(ROOT, "models", "vn_traffic_yolo11s.pt")).val(
        data=DATA, imgsz=800, device=device, project=os.path.join(ROOT, "training", "runs"), name="val_final",
        exist_ok=True, verbose=False, workers=0)

    n_train = len(os.listdir(os.path.join(ROOT, "data", "vn_traffic", "images", "train")))
    n_val = len(os.listdir(os.path.join(ROOT, "data", "vn_traffic", "images", "val")))
    epochs = sum(1 for _ in open(os.path.join(RUN, "results.csv"))) - 1
    per_class = []
    for i, k in enumerate(KEYS):
        if i in list(m.box.ap_class_index):
            j = list(m.box.ap_class_index).index(i)
            per_class.append({"key": k, "ap50": float(m.box.ap50[j])})

    plots = []
    for fn, cap in [("results.png", "Đường cong huấn luyện (loss, mAP theo epoch)"),
                    ("confusion_matrix_normalized.png", "Ma trận nhầm lẫn (chuẩn hoá)"),
                    ("val_batch0_pred.jpg", "Dự đoán trên ảnh kiểm định"),
                    ("BoxPR_curve.png", "Đường cong Precision–Recall")]:
        for base in (RUN, os.path.join(ROOT, "training", "runs", "val_final")):
            if os.path.exists(os.path.join(base, fn)):
                rel = os.path.relpath(os.path.join(base, fn), os.path.join(ROOT, "training")).replace(os.sep, "/")
                plots.append({"src": "/training/" + rel, "caption": cap})
                break

    summary = {
        "model": "YOLO11s (fine-tuned)", "base": "yolo11s.pt (COCO)", "teacher": "YOLO11l @ 960px",
        "epochs": epochs, "imgsz": 800, "images_train": n_train, "images_val": n_val,
        "map50": float(m.box.map50), "map5095": float(m.box.map), "precision": float(m.box.mp), "recall": float(m.box.mr),
        "per_class": per_class, "plots": plots,
        "note": (f"Huấn luyện {epochs} epoch trên {n_train} khung hình trích từ 4 video giao thông Việt Nam "
                 f"(nhãn do YOLO11l sinh tự động). Tập kiểm định là 15% cuối mỗi video, tách theo thời gian, nên không trùng khung với tập huấn luyện. "
                 "Chỉ số đo mức khớp với nhãn của mô hình teacher, chưa phải nhãn do người gán."),
    }
    with open(os.path.join(ROOT, "models", "training_summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in summary.items() if k not in ("plots",)}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
