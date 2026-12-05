# Vin-Real2Scenario · Scenario Studio

Giao diện tông sáng phát lại 3 video camera hành trình cùng cảnh đường 3D, xe có thân cong, kính nghiêng, bánh và mâm xe. Bản đồ vệ tinh đã được bỏ; bên phải là video gốc lớn để đối chiếu với mô phỏng.

Mặc định tập trung làn hiện tại, giữ xe gần/nguy cơ tạt đầu và người đi bộ; có thể tắt bộ lọc. Nhịp vẽ 3D độc lập với nhịp video, nội suy chuyển động theo thời gian và xử lý lại track khi tua. Xe dùng vật liệu xám trung tính; ô tô dùng mesh GLB. Kích thước, vị trí và hướng là ước lượng từ nhãn camera đơn, chưa phải tái dựng chính xác từng xe.
Có thể tải video mới lên để hệ thống tự nhận diện.

## Chạy

```powershell
D:\detected\.venv\Scripts\python.exe -m uvicorn server:app --app-dir D:\detected\backend --port 8000
```

Mở http://localhost:8000

## Bản demo trực tuyến (Vercel)

https://vin-real2scenario.vercel.app – bản tĩnh: 3 video mẫu với kết quả nhận diện tính sẵn, không có chức năng tải lên
(Vercel không chạy được PyTorch/GPU). Cập nhật sau khi sửa giao diện hoặc xử lý lại video:

```powershell
.venv/Scripts/python.exe backend/build_static.py --ui-only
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

## Phạm vi cập nhật giao diện

Áp dụng chung cho `hanoi_street`, `hanoi_city`, `ring_road`. Không huấn luyện lại model trong đợt này.

Giảm tải bằng cách bỏ MapLibre/ảnh vệ tinh, gom vạch đường thành InstancedMesh, giới hạn 18 đối tượng 3D, giới hạn DPR 1.5 và dùng chung geometry/material của asset. Khi tạm dừng và cảnh đã ổn định, dừng vẽ lại cho đến tương tác tiếp theo. Three.js r160 được lưu cục bộ trong frontend để không phụ thuộc CDN lúc mở cảnh.

Kiểm tra trình duyệt: cả 3 video phát/tạm dừng/tua về trước và sau, 4 góc camera, Camera 2D, lọc làn, các trang điều hướng và bố cục điện thoại 390×844. Không có lỗi JavaScript hoặc yêu cầu tải bản đồ trong lần kiểm tra.

Chạy lại kiểm tra với Playwright đã cài ở môi trường kiểm tra và Chrome:

```powershell
$env:VIN_QA_URL = "http://localhost:8000"
node tests/browser-smoke.cjs
```

Có thể đặt `VIN_PLAYWRIGHT_MODULE` thành đường dẫn module Playwright nếu cài ngoài dự án. Ảnh kiểm tra và kết quả lưu trong `artifacts/ui-review/` (không đưa vào Git).

## Nhãn trước mô phỏng và Rerun

Logo VinFast do người dùng cung cấp; ô tô dùng mesh GLB màu trung tính. Tất cả 3 video có scene_labels.json và bản ghi Rerun thật. Xem [phương pháp dựng cảnh, nội suy, kiểm tra nhãn và cách chạy Rerun](docs/visualization.md).

Đã bỏ saigon_rush (TP.HCM – Giờ cao điểm) khỏi danh mục demo và gói triển khai theo yêu cầu; dữ liệu nguồn phục vụ lịch sử huấn luyện được giữ cục bộ.

## Xuất kịch bản OpenSCENARIO (N3-09B)

Trang **Kịch bản OSC** (`#/scenario/<id>`): cảnh thật → `.xosc` OpenSCENARIO 1.2 + `.xodr` OpenDRIVE 1.6, kiểm XSD ASAM và phát lại headless trong esmini để đo sai số quỹ đạo; sinh biến thể (đổi tốc độ, tạt đầu, xe trước phanh gấp, người đi bộ băng ngang) có kiểm hợp lệ. LLM (Gemini) chỉ lập kế hoạch JSON, XML do code sinh.

```powershell
.venv\Scripts\python.exe backend\export_scenarios.py
.venv\Scripts\python.exe -m unittest tests\test_real2osc.py -v
```

Cài công cụ, định nghĩa chỉ số, kết quả và giới hạn: [docs/scenarios.md](docs/scenarios.md).
