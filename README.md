# Vin-Real2Scenario

![Vin-Real2Scenario](docs/assets/thumbnail.png)

**Biến video camera hành trình giao thông Việt Nam, hoặc một câu mô tả, thành kịch bản mô phỏng chuẩn ASAM OpenSCENARIO 1.2 đã được kiểm định.**

Đề tài **N3-09B — Xuất cảnh thật thành kịch bản mô phỏng** · Đội **A-013 · SUNDAYs** · AI20K Build Phase · Cohort 5

| | |
|---|---|
| **Sản phẩm live (MVP)** | https://vin-real2scenario.vercel.app |
| **Mã nguồn (GitHub)** | https://github.com/AI20K-Build-Phase-Cohort-5/A-013/tree/main/source-tool/vin-real2scenario (repo đội) · https://github.com/hdung25/vin-real2scenario (repo phát triển) |
| **Video demo (2:39)** | https://vin-real2scenario.vercel.app/submission/demo.mp4 |
| **Slides thuyết trình (PDF, 13 trang)** | https://vin-real2scenario.vercel.app/submission/slides.pdf |
| **Thumbnail** | https://vin-real2scenario.vercel.app/submission/thumbnail.png · [docs/assets/thumbnail.png](docs/assets/thumbnail.png) |

## Bài toán

Để kiểm thử hệ thống hỗ trợ lái và xe tự lái, kỹ sư cần những kịch bản nguy hiểm như tạt đầu, phanh gấp hay người băng ngang. Ghi được chúng ngoài đời phải lái hàng nghìn km, và giao thông Việt Nam với xe máy dày đặc lại khác xa các bộ dữ liệu nước ngoài.

## Giải pháp

1. **Nhận diện:** YOLO11 tinh chỉnh cho giao thông Việt Nam + ByteTrack cho ID ổn định, kèm tầm, TTC và cờ tạt đầu.
2. **Tái dựng 3D đồng bộ video:** camera tự hiệu chỉnh, làm mượt Kalman/RTS trong toạ độ đường, ràng buộc hợp lý (không chồng xe, không hiện/biến mất đột ngột, đúng làn và dải phân cách), xem được từ 4 góc kể cả góc buồng lái khớp camera thật.
3. **Xuất kịch bản:** OpenDRIVE 1.6 + OpenSCENARIO 1.2 từ cảnh thật; sinh biến thể theo thang An toàn → Nguy hiểm nhẹ → Suýt va chạm. LLM chỉ lập kế hoạch JSON, còn XML do code sinh ra.
4. **Kiểm định tự động:** lược đồ ASAM XSD và chạy headless trong esmini, đo sai số phát lại và TTC.
5. **Từ ngôn ngữ tự nhiên:** gõ “xe máy tạt đầu ở 40 km/h” bằng tiếng Việt hoặc tiếng Anh → xem 3D → tải `.xosc`.

## Kết quả nổi bật

| Chỉ số | Kết quả |
|---|---|
| Sai số phát lại quỹ đạo trong esmini (ADE) | 21,5–33,5 cm → **1,8–2,2 cm** |
| Kịch bản hợp lệ (XSD + vật lý + esmini) | 39% → **85%** (350/413) |
| Tình huống Suýt va chạm hợp lệ | 11 → **55** (LLM đạo diễn) |
| Thời gian có xe chồng nhau trong cảnh 3D | 18–27% → **≤ 0,25%** |
| Xe hiện ra đột ngột | 27–39 mỗi video → **0** |
| Độ giật (p99 gia tốc mẫu 60 Hz) | 428–1 272 → **~14 m/s²** |
| Sai số chiếu cảnh 3D lên video | 35–103 px → **4–12 px** |
| Nhận diện (mAP50, 7 lớp) | **73,6%** |

Chi tiết và cách đo: [docs/TESTING.md](docs/TESTING.md), [docs/scenarios.md](docs/scenarios.md).

## Kiến trúc

![Kiến trúc](docs/assets/architecture.png)

Video → `processor.py` (YOLO11 + ByteTrack) → `frames.json` → `motion.js` v3 → `scene_labels.json` → Web Studio 3D · Rerun · `real2osc.py` → XSD + esmini. Xem [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Sơ đồ kiến trúc, thành phần, định dạng dữ liệu, triển khai |
| [docs/SPEC.md](docs/SPEC.md) | Đặc tả yêu cầu, thiết kế thuật toán, giao diện, API |
| [docs/TESTING.md](docs/TESTING.md) | Chiến lược, ca kiểm thử, kết quả, chỉ số trước/sau |
| [docs/WEEKLY_LOGS.md](docs/WEEKLY_LOGS.md) | Nhật ký 4 tuần |
| [docs/REPORT.md](docs/REPORT.md) | Báo cáo kỹ thuật |
| [docs/scenarios.md](docs/scenarios.md) | Xuất OpenSCENARIO, định nghĩa chỉ số, LLM |
| [docs/visualization.md](docs/visualization.md) | Nhãn, nội suy, Rerun |

## Các trang trong Web Studio

| Nhóm | Đường dẫn | Chức năng |
|---|---|---|
| Mô phỏng | `#/driver/<id>` | Cảnh 3D cạnh video gốc, 4 góc camera, Camera 2D, lọc làn |
| Nhãn & Rerun | `#/engineer`, `#/rerun` | QA nhãn 2D, BEV, telemetry, xuất YOLO/CVAT, trình xem `.rrd` |
| Kịch bản | `#/scenario`, `#/osc3d`, `#/nl-scenario` | Biến thể LLM, xem `.xosc` 3D, tạo kịch bản từ ngôn ngữ tự nhiên |
| Dữ liệu | `#/library`, `#/model`, `#/pipeline` | Thư viện và upload video, chỉ số mô hình, kiến trúc |

## Chạy cục bộ

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m uvicorn server:app --app-dir backend --port 8000
```

Mở http://localhost:8000. Bản cục bộ có thêm upload video, LLM (`$env:GEMINI_API_KEY`) và kiểm định esmini trực tiếp. Cài esmini + XSD theo [docs/scenarios.md](docs/scenarios.md#cài-công-cụ-một-lần-ngoài-git).

Dựng lại nhãn 3D sau khi đổi cấu hình đường hoặc lõi chuyển động:

```powershell
node tools/export-scene.cjs        # ghi scene_labels.json cho deploy/media và storage/videos
node tools/qa-motion.cjs           # bảng chỉ số hợp lý
```

## Kiểm thử

```powershell
node tests/motion.test.cjs
node tests/scenario.test.cjs
.venv\Scripts\python.exe -m unittest tests\test_real2osc.py -v
$env:PYTHONIOENCODING="utf-8"; .venv\Scripts\python.exe tests\backend_scenario.py
```

## Triển khai Vercel (bản tĩnh)

```powershell
.venv\Scripts\python.exe backend\build_static.py --ui-only
cd deploy; npx vercel deploy --prod --yes --scope ha-huy-dungs-projects
```

`video.mp4` và `.rrd` không nằm trong Git: kiểm tra chúng có trong `deploy/media/<id>/` trước khi triển khai, và sau đó kiểm tra `video.mp4` trả 200/206.

## Cấu trúc repo

| Thư mục | Nội dung |
|---|---|
| `backend/` | `processor.py` (nhận diện), `server.py` (FastAPI), `real2osc.py` + `scenario_*.py` (kịch bản, LLM, kiểm định), `export_rerun.py`, `build_static.py` |
| `frontend/` | Web Studio (HTML/CSS/JS thuần, Three.js r160 cục bộ), `motion.js` (lõi chuyển động), `scenario-core.js` (ngôn ngữ tự nhiên) |
| `tools/` | `export-scene.cjs`, `qa-motion.cjs`, `reproject.py` |
| `data/` | `road-profiles.json`, `scene-reviews.json`, chỉ mục dữ liệu |
| `training/`, `models/` | Tự gán nhãn, huấn luyện, mô hình YOLO11s đã tinh chỉnh |
| `tests/` | Kiểm thử lõi, kịch bản, backend, trình duyệt |
| `deploy/` | Bản tĩnh cho Vercel |
| `docs/` | Tài liệu dự án |

## Giới hạn

- Camera đơn, không có LiDAR/Radar: vị trí và kích thước 3D là ước lượng hình học, đã kiểm bằng chiếu ngược lên video nhưng chưa có ground truth.
- mAP nhận diện đo mức khớp với mô hình teacher YOLO11l, chưa có tập kiểm định do người gán.
- Đánh giá mức nguy hiểm là open-loop. Đường OpenDRIVE dựng theo quỹ đạo ego, không phải bản đồ HD.
- Chưa có adapter nuScenes và chưa chạy CARLA.

## Hướng phát triển

- Tập kiểm định nhận diện 200–300 khung do người gán trên CVAT.
- Adapter nuScenes để đo với ground truth 3D.
- Mô phỏng vòng kín với CARLA / Autoware, ego có phản ứng.
- Thêm loại biến thể đặc thù Việt Nam: xe máy đi ngược chiều, len giữa hai làn ô tô, quay đầu.
