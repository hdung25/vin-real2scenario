# VN AutoDrive Vision – demo giám sát nhận diện xe tự hành

Dashboard tông sáng: phát lại video camera hành trình kèm khung nhận diện, ID theo dõi, khoảng cách ước lượng,
TTC, vùng làn đường, cảnh báo va chạm, dòng thời gian sự kiện, ảnh chụp sự kiện, bản đồ nhìn từ trên và mật độ giao thông.
Có thể tải video mới lên để hệ thống tự nhận diện.

## Chạy

```powershell
D:\detected\.venv\Scripts\python.exe -m uvicorn server:app --app-dir D:\detected\backend --port 8000
```

Mở http://localhost:8000

## Bản demo trực tuyến (Vercel)

https://detecteoto.vercel.app – bản tĩnh: 4 video mẫu với kết quả nhận diện tính sẵn, không có chức năng tải lên
(Vercel không chạy được PyTorch/GPU). Cập nhật sau khi sửa giao diện hoặc xử lý lại video:

```powershell
cd D:\detected\backend; ..\.venv\Scripts\python build_static.py
cd D:\detected\deploy; npx vercel deploy --prod --yes --scope ha-huy-dungs-projects
```

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `data/raw/` | 4 đoạn video 60 giây (Hà Nội ×3, TP.HCM ×1) tải từ YouTube |
| `data/vn_traffic/` | Bộ dữ liệu YOLO tự gán nhãn (train/val tách theo thời gian) |
| `training/` | `autolabel.py` → `train.py` → `summarize.py` |
| `models/` | `vn_traffic_yolo11s.pt` (mô hình đã fine-tune), `training_summary.json` |
| `backend/` | `processor.py` (nhận diện + ByteTrack + khoảng cách/TTC + sự kiện), `server.py` (FastAPI), `build_library.py` |
| `frontend/` | Giao diện (HTML/CSS/JS thuần) |
| `storage/videos/` | Video đã xử lý + kết quả (`frames.json`, `meta.json`, `thumbs/`) |

## Huấn luyện lại

```powershell
cd D:\detected
.venv\Scripts\python training\autolabel.py
.venv\Scripts\python training\train.py
.venv\Scripts\python training\summarize.py
.venv\Scripts\python backend\build_library.py
```

## Giới hạn

- Nhãn huấn luyện do mô hình lớn YOLO11l sinh tự động (không phải người gán), nên mAP đo mức khớp với "teacher".
- Khoảng cách được ước lượng từ chiều cao/rộng hộp bao và kích thước thực trung bình, không có LiDAR/Radar.
- Lớp "Biển báo" kế thừa từ COCO (stop sign), nên hầu như không nhận được biển báo Việt Nam khác.
