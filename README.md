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

Vin-Real2Scenario triển khai kiến trúc **đa nguồn** đáp ứng trọn vẹn đề tài **N3-09B (Real2Sim & Text-to-Scenario)** trên cả chuẩn quốc tế **nuScenes** lẫn dữ liệu thực tế **giao thông Việt Nam**:

1. **Tái dựng chuẩn quốc tế (nuScenes-mini → OpenSCENARIO + Vòng kín):** Trích quỹ đạo ego & agent 10/10 cảnh nuScenes-mini, nội suy spline bậc 3 lên 10 Hz, xuất OpenSCENARIO + OpenDRIVE, phát lại headless trên esmini đạt **ADE ≈ 1 cm**, sinh lưới biến thể đạt **125/175 (71%) hợp lệ**, kiểm thử vòng kín IDM-ACC + FCW + AEB đạt **0 va chạm do SUT** ([`vin-real2scenario-pipeline`](https://github.com/hdung25/vin-real2scenario-pipeline)).
2. **Nhận diện giao thông Việt Nam:** YOLO11s tinh chỉnh cho 7 lớp phương tiện VN kết hợp ensemble YOLO11l (WBF) + ByteTrack giữ ID ổn định, kèm ước lượng khoảng cách, TTC và cờ tạt đầu.
3. **Tái dựng 3D đồng bộ video (lõi `motion.js` v3):** Camera tự hiệu chỉnh, làm mượt Kalman/RTS trong toạ độ Frenet, ràng buộc hình học theo tia camera (không chồng xe, không hiện/biến mất đột ngột, đúng làn, dải phân cách và vòng xuyến), hỗ trợ 4 góc nhìn kể cả góc buồng lái khớp camera thật.
4. **Xuất kịch bản & LLM đạo diễn:** Xuất OpenDRIVE 1.6 + OpenSCENARIO 1.2 từ cảnh thật; sinh biến thể có kiểm soát theo thang **An toàn → Nguy hiểm nhẹ → Suýt va chạm**. LLM chỉ lập kế hoạch JSON có ràng buộc biên, toàn bộ XML do code xác định sinh ra.
5. **Kiểm định tự động & Ngôn ngữ tự nhiên:** Kiểm định lược đồ **ASAM XSD** + chạy headless trong **esmini 3.12.1** để đo ADE/FDE và TTC thật; hỗ trợ gõ mô tả tiếng Việt/tiếng Anh (vd: *"xe máy tạt đầu ở 40 km/h"*) → xem mô phỏng 3D → tải `.xosc/.xodr`.

## Kết quả nổi bật

| Chỉ số | Kết quả |
|---|---|
| Sai số phát lại quỹ đạo nuScenes-mini (esmini ADE) | **≈ 1,0 cm** (10/10 cảnh · 125/175 biến thể hợp lệ · 0 va chạm SUT vòng kín) |
| Sai số phát lại quỹ đạo video VN trong esmini (ADE) | 21,5–33,5 cm → **1,8–2,2 cm** (cải thiện > 12×) |
| Kịch bản hợp lệ (XSD + vật lý + esmini) | 39% → **85%** (350/413) |
| Tình huống Suýt va chạm hợp lệ | 11 → **55** (gấp 5× nhờ LLM đạo diễn) |
| Thời gian có xe chồng nhau trong cảnh 3D | 18–27% → **≤ 0,25%** |
| Xe hiện ra đột ngột trong cảnh 3D | 27–39 mỗi video → **0** |
| Độ mượt chuyển động (p99 gia tốc mẫu 60 Hz) | 428–1 272 → **~14 m/s²** |
| Độ khớp chiếu ngược cảnh 3D lên video gốc | 35–103 px → **4–12 px** |
| Nhận diện giao thông VN (mAP@0.5, 7 lớp) | **73,6%** (người 93%, ô tô 91%, xe máy 83%, xe buýt 83%) |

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

## Điểm mạnh kỹ thuật & Tối ưu thực tiễn

- **Hiệu năng tối ưu trên phần cứng phổ thông & Web Studio zero-server:** Toàn bộ quá trình huấn luyện, suy luận, tái dựng 3D và kiểm định esmini đều vận hành trọn vẹn trên một laptop phổ thông **ASUS TUF F15 (RTX 3050 Laptop 4 GB VRAM, Core i7-12700H, RAM 16 GB)**; khi triển khai trên GPU mạnh hơn có thể dễ dàng nâng cấp sang các mô hình lớn và chính xác hơn nữa. Đồng thời, bản Web Studio tĩnh trên Vercel chạy mượt 60 Hz trực tiếp trên trình duyệt (máy tính & điện thoại) không cần server.
- **Tái dựng 3D chính xác chỉ từ camera đơn:** Kết hợp tự hiệu chỉnh camera (Hoiem IRLS), bộ lọc Kalman/RTS trong hệ toạ độ Frenet, ràng buộc theo tia camera (MAP) và đối chiếu chiếu ngược lên video gốc (sai số trung vị chỉ 4–12 px).
- **Sinh kịch bản an toàn & kiểm định khép kín:** LLM chỉ trả kế hoạch JSON có cấu trúc; XML OpenSCENARIO/OpenDRIVE luôn do code xác định sinh ra, đi qua cổng ASAM XSD + kiểm tra động học + chạy headless esmini, tích hợp cơ chế tự động chuyển đổi chuỗi model dự phòng.

## Định hướng mở rộng (Roadmap)

- Tích hợp mô hình ước lượng độ sâu học sâu (**Depth-Anything-V2**) nhằm nâng cao hơn nữa độ chính xác khoảng cách ở tầm xa cho camera đơn.
- Mở rộng mô phỏng vòng kín (closed-loop) với **CARLA / Autoware Universe** có bộ điều khiển ego phản ứng đa chiều (dọc & ngang).
- Bổ sung thêm các bộ biến thể tình huống đặc thù giao thông Việt Nam (xe máy đi ngược chiều, len giữa hai làn ô tô, quay đầu đột ngột) và mở rộng tập kiểm định chuẩn hóa trên CVAT.
