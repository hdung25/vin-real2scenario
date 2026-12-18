# Vin-Real2Scenario · Real2Sim & Text-to-Scenario Studio

![Vin-Real2Scenario](docs/assets/thumbnail.png)

> **Biến video camera hành trình giao thông Việt Nam, dữ liệu chuẩn quốc tế nuScenes-mini, hoặc một câu mô tả bằng tiếng Việt/tiếng Anh thành kịch bản mô phỏng chuẩn công nghiệp ASAM OpenSCENARIO 1.2 + OpenDRIVE 1.6 đã được kiểm định tự động.**

**Đề tài:** `N3-09B` — Xuất cảnh thật thành kịch bản mô phỏng (Real2Sim & Text-to-Scenario) · **Đội:** `A-013 · SUNDAYs` · **AI20K Build Phase · Cohort 5**

| Hạng mục | Liên kết |
|---|---|
| **Sản phẩm trực tuyến (Live MVP)** | https://vin-real2scenario.vercel.app |
| **Mã nguồn (GitHub — Repo đội)** | https://github.com/AI20K-Build-Phase-Cohort-5/A-013/tree/main/source-tool/vin-real2scenario |
| **Mã nguồn (GitHub — Repo phát triển)** | https://github.com/hdung25/vin-real2scenario |
| **Pipeline nuScenes-mini → OpenSCENARIO** | https://github.com/hdung25/vin-real2scenario-pipeline |
| **Video Demo (2:39 · có thuyết minh & phụ đề)** | https://vin-real2scenario.vercel.app/submission/demo.mp4 |
| **Video Demo tiếng Anh (2:55 · thuyết minh & phụ đề tiếng Anh)** | https://vin-real2scenario.vercel.app/submission/demo-en.mp4 |
| **Slides Thuyết trình (PDF · 13 trang)** | https://vin-real2scenario.vercel.app/submission/slides.pdf |
| **Slides RIVF 2026 (tiếng Anh · 12 trang)** | https://vin-real2scenario.vercel.app/submission/rivf2026-slides.html · [PDF](https://vin-real2scenario.vercel.app/submission/rivf2026-slides.pdf) |
| **Ảnh Thumbnail** | https://vin-real2scenario.vercel.app/submission/thumbnail.png · [`docs/assets/thumbnail.png`](docs/assets/thumbnail.png) |

---

## Mục lục

1. [Bài toán & Động lực](#1-bài-toán--động-lực)
2. [Giải pháp Tổng thể & Kiến trúc Đa nguồn](#2-giải-pháp-tổng-thể--kiến-trúc-đa-nguồn)
3. [Kiến trúc Hệ thống (C4 Model)](#3-kiến-trúc-hệ-thống-c4-model)
4. [Kết quả Định lượng (Baseline → Pilot)](#4-kết-quả-định-lượng-baseline--pilot)
5. [Các Phân hệ trên Web Studio](#5-các-phân-hệ-trên-web-studio)
6. [Công nghệ Sử dụng (Tech Stack)](#6-công-nghệ-sử-dụng-tech-stack)
7. [Hướng dẫn Cài đặt, Chạy cục bộ & Kiểm thử](#7-hướng-dẫn-cài-đặt-chạy-cục-bộ--kiểm-thử)
8. [Triển khai Vercel (Bản tĩnh Zero-Server)](#8-triển-khai-vercel-bản-tĩnh-zero-server)
9. [Cấu trúc Repository & Hệ thống Tài liệu](#9-cấu-trúc-repository--hệ-thống-tài-liệu)
10. [Cấu hình Thực nghiệm, Tối ưu & Định hướng Mở rộng](#10-cấu-hình-thực-nghiệm-tối-ưu--định-hướng-mở-rộng)

---

## 1. Bài toán & Động lực

Để kiểm thử và đánh giá độ an toàn của hệ thống hỗ trợ lái nâng cao (**ADAS**) và xe tự hành, kỹ sư cần một kho lớn các **kịch bản tình huống nguy hiểm hiếm gặp (long-tail edge cases)** như xe máy tạt đầu gấp, xe phía trước phanh đột ngột hay người đi bộ băng ngang đường. Tuy nhiên, thực tế triển khai đối mặt với ba thách thức lớn:

- **Chi phí thu thập dữ liệu ngoài đời cực cao:** Phải lái hàng nghìn km và ghi hàng trăm giờ video mới bắt gặp được một vài khoảnh khắc suýt va chạm thực sự.
- **Khoảng cách miền dữ liệu tại Việt Nam:** Các bộ dữ liệu công khai phương Tây không phản ánh mật độ xe máy dày đặc, làn hỗn hợp, vòng xuyến phức tạp và dải phân cách cứng đặc trưng của giao thông đô thị Việt Nam.
- **Viết kịch bản mô phỏng thủ công dễ sai sót:** Soạn thảo tệp chuẩn công nghiệp **ASAM OpenSCENARIO (`.xosc`)** và **OpenDRIVE (`.xodr`)** bằng tay tốn nhiều công sức, dễ vi phạm lược đồ XSD hoặc sinh ra quỹ đạo phi vật lý.

**Vin-Real2Scenario** giải quyết trọn vẹn bài toán này bằng một nền tảng **Real2Sim & Text-to-Scenario** đầu-cuối, tự động hóa từ đầu vào (dữ liệu chuẩn quốc tế nuScenes, video camera hành trình Việt Nam hoặc mô tả ngôn ngữ tự nhiên) cho tới đầu ra là kịch bản `.xosc`/`.xodr` đã qua kiểm định XSD và mô phỏng headless trên `esmini`.

---

## 2. Giải pháp Tổng thể & Kiến trúc Đa nguồn

Hệ thống được thiết kế theo kiến trúc **5 lớp khép kín**, đáp ứng trọn vẹn yêu cầu đề tài **N3-09B** trên cả chuẩn quốc tế lẫn thực tiễn Việt Nam:

1. **Chuẩn quốc tế (nuScenes-mini → OpenSCENARIO + Kiểm thử vòng kín):**
   Trích quỹ đạo ego và toàn bộ tác nhân trên **10/10 cảnh nuScenes-mini** theo `instance_token`, nội suy spline bậc 3 lên 10 Hz, xuất OpenSCENARIO + OpenDRIVE, phát lại headless trên `esmini` đạt **ADE ≈ 1,0 cm**, sinh lưới biến thể 5×5 đạt **125/175 (71%) hợp lệ**, và kiểm thử vòng kín với SUT tham chiếu **IDM-ACC + FCW + AEB** đạt **0 va chạm do SUT** ([`vin-real2scenario-pipeline`](https://github.com/hdung25/vin-real2scenario-pipeline)).
2. **Nhận diện & Theo dõi giao thông Việt Nam (`backend/processor.py`):**
   Tinh chỉnh **YOLO11s** cho 7 lớp phương tiện đặc thù Việt Nam kết hợp ensemble **YOLO11l** (WBF mỗi 3 khung) và **ByteTrack** giữ ID ổn định, đi kèm Optical Flow ước lượng chuyển động xe chủ, tính khoảng cách, TTC và cờ tạt đầu.
3. **Lõi Tái dựng Chuyển động 3D v3 (`frontend/motion.js`):**
   Tự hiệu chỉnh camera từ bề rộng xe và đường chân trời (**Hoiem IRLS**), hợp nhất 4 tín hiệu đo tầm, bỏ phiếu lớp theo track, làm mượt **Kalman + Rauch–Tung–Striebel (RTS)** trong hệ tọa độ **Frenet**, ràng buộc hình học theo tia camera (**MAP**), tách chồng lấn ổn định trục và phát lại mượt 60 Hz bằng nội suy Hermite C1.
4. **Xuất OpenSCENARIO 1.2 + LLM Đạo diễn Biến thể (`real2osc.py` & `scenario_llm.py`):**
   Đơn giản hóa quỹ đạo (**SED ≤ 5 cm**) sang **ASAM OpenSCENARIO 1.2** + **OpenDRIVE 1.6**; sinh 4 họ biến thể (`speed_gap`, `cut_in`, `lead_brake`, `pedestrian_cross`) theo thang **An toàn → Nguy hiểm nhẹ → Suýt va chạm**. LLM (**Gemini 3.5 Flash / Flash-Lite**) chỉ trả **Structured JSON** có biên tham số (tối đa 3 vòng phản hồi số đo thật), toàn bộ XML do code xác định sinh ra.
5. **Kiểm định Tự động & Studio Ngôn ngữ Tự nhiên (`#/nl-scenario`):**
   100% tệp xuất ra đi qua cổng kiểm định **ASAM XSD** (`OpenSCENARIOv1.2.xsd` + `opendrive_16_core.xsd`) và chạy headless trên **`esmini 3.12.1`**. Ngoài ra, người dùng có thể nhập trực tiếp tiếng Việt (có/không dấu) hoặc tiếng Anh (vd: *"xe máy tạt đầu ở 40 km/h"*) → xem mô phỏng 3D tối giản → xuất `.xosc`/`.xodr`/`.json` ngay trên trình duyệt.

---

## 3. Kiến trúc Hệ thống (C4 Model)

Kiến trúc hệ thống được thiết kế và biểu diễn theo chuẩn **[C4 Model — Component Diagram (Level 3)](https://c4model.com/diagrams/component)**, tách biệt rõ ràng giữa **Người dùng (Person)**, **Web Studio (Frontend Container)**, **Real2Sim Engine & API (Backend Container)**, **Kho Dữ liệu Thống nhất (Single Source of Truth)** và các **Hệ thống Ngoài (External Systems)**:

![Sơ đồ Kiến trúc Thành phần C4 Model — Vin-Real2Scenario](docs/assets/architecture.png)

> Bản vector SVG: [`docs/assets/architecture.svg`](docs/assets/architecture.svg) · Xem đầy đủ 3 cấp độ C4 (**Level 1 System Context**, **Level 2 Container**, **Level 3 Component** kèm Mermaid tương tác và hợp đồng dữ liệu) tại **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)**.

### Tóm tắt các Thành phần Chính (C4 Components)

| Container | Thành phần | Tệp chính | Vai trò cốt lõi |
|---|---|---|---|
| **Web Studio (Frontend)** | Studio 3D & Camera 2D QA | `app.js`, `world3d.js` | Phát lại 3D 60 Hz đồng bộ 1:1 với video gốc, 4 góc camera (kể cả buồng lái), lọc làn, BEV và QA nhãn 2D. |
| **Web Studio / Shared** | Lõi Chuyển động 3D v3 | `motion.js` | Thư viện JS đẳng cấu (Browser & Node): tự hiệu chỉnh camera, Kalman/RTS Frenet, ràng buộc tia camera (MAP), tách chồng lấn. |
| **Web Studio (Frontend)** | Studio Ngôn ngữ Tự nhiên | `scenario-core.js`, `osc-studio.js` | Phân tích câu VI/EN → mô phỏng 3D tối giản → sinh `.xosc`/`.xodr`/`.json` 100% trên trình duyệt. |
| **Web Studio (Frontend)** | Trình xem Kịch bản & Rerun | `scenario-view.js`, `rerun-view.js` | Xem KPI ADE/TTC, duyệt biến thể 3 bậc nguy hiểm và nhúng trình xem Rerun `.rrd`. |
| **Real2Sim Engine (Backend)** | API Server & Static Builder | `server.py`, `build_static.py` | REST API thư viện, upload video ≤ 500 MB, kiểm định kịch bản và đóng gói bản tĩnh Vercel. |
| **Real2Sim Engine (Backend)** | Nhận diện & Theo dõi VN | `processor.py`, `training/*` | YOLO11s + YOLO11l (WBF) + ByteTrack + Optical Flow → `frames.json`, `world3d.json`, `meta.json`. |
| **Real2Sim Engine (Backend)** | Real2OSC & Sinh Biến thể | `real2osc.py`, `scenario_variants.py` | Xuất OpenDRIVE 1.6 + OpenSCENARIO 1.2 (SED ≤ 5 cm), 4 họ biến thể và cổng kiểm định XSD + esmini. |
| **Real2Sim Engine (Backend)** | LLM Scenario Director | `scenario_llm.py`, `scenario_agent.py` | Lập kế hoạch JSON có biên tham số (≤ 3 vòng phản hồi số đo thật), chuỗi fallback model tự động. |
| **Real2Sim Engine (Backend)** | Xuất Rerun & QA Tự động | `export_rerun.py`, `qa-motion.cjs`, `reproject.py` | Xuất `recording.rrd`, `compare.rrd`, đo chất lượng 60 Hz và sai số chiếu ngược lên video. |

---

## 4. Kết quả Định lượng (Baseline → Pilot)

Mọi chỉ số dưới đây đều được **đo thực nghiệm trực tiếp** bằng `esmini 3.12.1` headless, bộ kiểm định 60 Hz `tools/qa-motion.cjs` và phép chiếu ngược `tools/reproject.py` (chi tiết phương pháp đo xem tại [`docs/TESTING.md`](docs/TESTING.md) và [`docs/scenarios.md`](docs/scenarios.md)):

### 4.1. Chuyển đổi Real2Sim & Biến thể LLM

| Chỉ số đánh giá | Baseline | Pilot (Vin-Real2Scenario) | Cải thiện / Ghi chú |
|---|---:|---:|---|
| **Sai số phát lại nuScenes-mini (esmini ADE)** | — | **≈ 1,0 cm** | 10/10 cảnh · 125/175 biến thể hợp lệ (71%) · 0 va chạm SUT vòng kín |
| **Sai số phát lại video VN (esmini ADE)** | 21,5 – 33,5 cm | **1,8 – 2,2 cm** | Giảm **> 12×** (quỹ đạo 30 Hz, SED ≤ 5 cm) |
| **Tỉ lệ kịch bản hợp lệ (XSD + vật lý + esmini)** | 39% (162/413) | **85% (350/413)** | Tăng **+46 điểm %** trên cùng một cổng kiểm định |
| **Tình huống Suýt va chạm hợp lệ** (`0,5 ≤ TTC < 1,5 s`) | 11 (ngẫu nhiên) | **55** (LLM đạo diễn) | Gấp **5×**, không va chạm tại `t = 0`, tránh được (`≤ 8 m/s²`) |
| **Ngôn ngữ tự nhiên → `.xosc`/`.xodr`** | — | **100% Pass XSD & esmini** | 5/5 mẫu giao thông VN + câu tự do VI/EN, chạy ~170–500 ms/kịch bản |

### 4.2. Chất lượng Tái dựng 3D (`motion.js` v3 · đo ở 60 Hz trên 3 video Hà Nội)

| Chỉ số chất lượng cảnh 3D | Trước v3 | Sau lõi v3 (Hiện tại) | Ý nghĩa |
|---|---:|---:|---|
| **Thời gian có xe chồng nhau** | 18,3 – 26,8% | **0 – 0,25%** | Tách chồng lấn ổn định trục |
| **Xe hiện ra đột ngột trong 30 m** | 27 – 39 / video | **0** | Ngoại suy + mờ dần 0,5 s mượt mà |
| **Độ giật chuyển động (p99 gia tốc 60 Hz)** | 428 – 1 272 m/s² | **13,4 – 14,2 m/s²** | Làm mượt Kalman/RTS trong hệ Frenet |
| **Sai số chiếu ngược 3D lên video (trung vị)** | 35,2 – 103,0 px | **3,7 – 11,9 px** | Khớp hộp 2D nhờ tự hiệu chỉnh camera & MAP |
| **Nhận diện giao thông VN (mAP@0.5 · 7 lớp)** | — | **73,6%** | Người 93%, ô tô 91%, xe máy 83%, xe buýt 83% |

---

## 5. Các Phân hệ trên Web Studio

Trải nghiệm trực tiếp tại **https://vin-real2scenario.vercel.app** (tương thích cả máy tính và điện thoại):

| Nhóm điều hướng | Đường dẫn | Chức năng nổi bật |
|---|---|---|
| **Mô phỏng** | `#/driver/<id>` | Cảnh 3D 60 Hz đồng bộ 1:1 cạnh video gốc, 4 góc camera (`Phối cảnh`, `360°`, `Từ trên`, `Buồng lái`), chế độ Camera 2D, bộ lọc làn tập trung và HUD cảnh báo. |
| **Nhãn & Rerun** | `#/engineer` · `#/rerun` | Duyệt nhãn 2D QA L2 (`conf ≥ 0,55`), bước từng khung `-1f / +1f`, góc nhìn BEV, biểu đồ telemetry & Optical Flow, xuất YOLO/CVAT/JSON và nhúng Rerun `.rrd`. |
| **Kịch bản** | `#/scenario` · `#/osc3d` · `#/nl-scenario` | Xem benchmark phát lại & biến thể 3 bậc LLM + Rerun `compare.rrd`; kéo-thả xem `.xosc` 3D; tạo kịch bản mới từ câu tiếng Việt/Anh → xem 3D → tải `.xosc`/`.xodr`. |
| **Dữ liệu** | `#/library` · `#/model` · `#/pipeline` | Quản lý thư viện video & upload mới (bản local), chỉ số huấn luyện & LLM đạo diễn, sơ đồ kiến trúc hệ thống. |

---

## 6. Công nghệ Sử dụng (Tech Stack)

| Nhóm | Công nghệ & Thư viện |
|---|---|
| **Thị giác máy tính & AI** | PyTorch, Ultralytics YOLO11s / YOLO11l (WBF Ensemble), ByteTrack, OpenCV (Optical Flow), NumPy, SciPy |
| **Tái dựng 3D & Trực quan hóa** | Three.js r160 (GLTF/GLB), HTML5 Canvas 2D, Rerun SDK & Web Viewer 0.28.2, Kalman/RTS Frenet (`motion.js` v3) |
| **Mô phỏng & Chuẩn công nghiệp** | ASAM OpenSCENARIO 1.2 (`.xosc`), ASAM OpenDRIVE 1.6 (`.xodr`), ASAM XSD (`lxml`), `esmini 3.12.1`, `nuScenes-devkit`, `scenariogeneration` |
| **LLM & Backend** | Google Gemini 3.5 Flash / Flash-Lite (Structured JSON Output), FastAPI, Uvicorn |
| **Kiểm thử, Video & Triển khai** | Node.js Test Runner, Python `unittest`, FastAPI `TestClient`, Playwright, Remotion (dựng video demo), Vercel |

---

## 7. Hướng dẫn Cài đặt, Chạy cục bộ & Kiểm thử

### 7.1. Cài đặt và khởi chạy máy chủ cục bộ (đầy đủ Upload, LLM, kiểm định esmini)

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt

# (Tuỳ chọn) Bật LLM đạo diễn với Gemini API
$env:GEMINI_API_KEY = "<your-gemini-api-key>"

# Khởi chạy FastAPI server
.venv\Scripts\python.exe -m uvicorn server:app --app-dir backend --port 8000
```

Mở trình duyệt tại **http://localhost:8000**. Hướng dẫn cài đặt `esmini 3.12.1` + lược đồ ASAM XSD (1 lần ngoài Git) xem tại [`docs/scenarios.md`](docs/scenarios.md#cài-công-cụ-một-lần-ngoài-git).

### 7.2. Tái xuất nhãn 3D & đo chỉ số hợp lý 60 Hz

```powershell
node tools/export-scene.cjs                              # sinh scene_labels.json (v3) cho deploy/media và storage/videos
node tools/qa-motion.cjs                                 # bảng chỉ số hợp lý 60 Hz (chồng xe, pop-in, p99 gia tốc)
.venv\Scripts\python.exe tools\reproject.py ring_road 12 34   # chiếu hộp 3D ngược lên video để kiểm tra trực quan
```

### 7.3. Chạy toàn bộ 4 bộ kiểm thử tự động

```powershell
node tests/motion.test.cjs                                                       # lõi chuyển động v3 + ngưỡng hợp lý & chiếu ngược
node tests/scenario.test.cjs                                                     # phân tích ngôn ngữ tự nhiên → XOSC/XODR
.venv\Scripts\python.exe -m unittest tests\test_real2osc.py -v                   # 17/17 kiểm thử OpenSCENARIO, biến thể & esmini
$env:PYTHONIOENCODING="utf-8"; .venv\Scripts\python.exe tests\backend_scenario.py # kiểm thử API, bảo mật & XSD + esmini thật
```

---

## 8. Triển khai Vercel (Bản tĩnh Zero-Server)

```powershell
.venv\Scripts\python.exe backend\build_static.py --ui-only
cd deploy; npx vercel deploy --prod --yes --scope ha-huy-dungs-projects
```

> **Checklist triển khai:** Xác minh đủ `video.mp4` và `.rrd` trong `deploy/media/<id>/` trước khi deploy (các tệp lớn này không lưu trong Git) và kiểm tra HTTP `200/206` cho luồng video sau khi deploy xong.

---

## 9. Cấu trúc Repository & Hệ thống Tài liệu

```text
vin-real2scenario/
├── backend/       # processor.py (YOLO11+ByteTrack), server.py (FastAPI), real2osc.py, scenario_*.py, export_rerun.py, build_static.py
├── frontend/      # Web Studio (Three.js r160), motion.js (lõi 3D v3), scenario-core.js (NL→OSC), osc-studio.js
├── tools/         # export-scene.cjs, qa-motion.cjs, reproject.py, prepare-assets.cjs
├── data/          # road-profiles.json, scene-reviews.json, preview/
├── training/      # autolabel.py, train.py, summarize.py, biểu đồ huấn luyện runs/
├── models/        # trọng số YOLO11s tinh chỉnh & training_summary.json
├── tests/         # motion.test.cjs, scenario.test.cjs, test_real2osc.py, backend_scenario.py, browser-smoke.cjs
├── demo-video/    # mã nguồn Remotion dựng video demo 2:39 có giọng đọc & phụ đề
├── deploy/        # bản build tĩnh triển khai trực tiếp lên Vercel
└── docs/          # bộ tài liệu kỹ thuật & sơ đồ C4 Model
```

| Tài liệu | Nội dung chi tiết |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Sơ đồ **C4 Model** (Level 1 Context, Level 2 Container, Level 3 Component), thành phần, hợp đồng dữ liệu và triển khai |
| [`docs/SPEC.md`](docs/SPEC.md) | Đặc tả yêu cầu chức năng/phi chức năng (FR/NFR), thiết kế thuật toán `motion.js` v3, giao diện và REST API |
| [`docs/TESTING.md`](docs/TESTING.md) | Chiến lược kiểm thử đa tầng, danh sách ca kiểm thử (`TC-M`, `TC-S`, `TC-B`), bảng chỉ số trước/sau v3 |
| [`docs/REPORT.md`](docs/REPORT.md) | Báo cáo kỹ thuật tổng hợp & lịch sử hoàn thiện sản phẩm |
| [`docs/WEEKLY_LOGS.md`](docs/WEEKLY_LOGS.md) | Nhật ký tiến độ theo tuần & phân công thành viên đội A-013 |
| [`docs/scenarios.md`](docs/scenarios.md) | Chi tiết xuất OpenSCENARIO 1.2, định nghĩa chỉ số ADE/TTC và LLM đạo diễn |
| [`docs/visualization.md`](docs/visualization.md) | Thiết kế trực quan 3D, nội suy PCHIP và tích hợp Rerun |

---

## 10. Cấu hình Thực nghiệm, Tối ưu & Định hướng Mở rộng

### Điểm mạnh kỹ thuật & Tối ưu thực tiễn

- **Hiệu năng tối ưu trên phần cứng phổ thông & Web Studio zero-server:** Toàn bộ quá trình huấn luyện, suy luận, tái dựng 3D và kiểm định esmini đều vận hành trọn vẹn trên một laptop phổ thông **ASUS TUF F15 (RTX 3050 Laptop 4 GB VRAM, Core i7-12700H, RAM 16 GB)**; khi triển khai trên GPU mạnh hơn có thể dễ dàng nâng cấp sang các mô hình lớn và chính xác hơn nữa. Đồng thời, bản Web Studio tĩnh trên Vercel chạy mượt 60 Hz trực tiếp trên trình duyệt (máy tính & điện thoại) không cần server.
- **Tái dựng 3D chính xác chỉ từ camera đơn:** Kết hợp tự hiệu chỉnh camera (Hoiem IRLS), bộ lọc Kalman/RTS trong hệ toạ độ Frenet, ràng buộc theo tia camera (MAP) và đối chiếu chiếu ngược lên video gốc (sai số trung vị chỉ 4–12 px).
- **Sinh kịch bản an toàn & kiểm định khép kín:** LLM chỉ trả kế hoạch JSON có cấu trúc; XML OpenSCENARIO/OpenDRIVE luôn do code xác định sinh ra, đi qua cổng ASAM XSD + kiểm tra động học + chạy headless esmini, tích hợp cơ chế tự động chuyển đổi chuỗi model dự phòng.

### Định hướng mở rộng (Roadmap)

- Tích hợp mô hình ước lượng độ sâu học sâu (**Depth-Anything-V2**) nhằm nâng cao hơn nữa độ chính xác khoảng cách ở tầm xa cho camera đơn.
- Mở rộng mô phỏng vòng kín (closed-loop) với **CARLA / Autoware Universe** có bộ điều khiển ego phản ứng đa chiều (dọc & ngang).
- Bổ sung thêm các bộ biến thể tình huống đặc thù giao thông Việt Nam (xe máy đi ngược chiều, len giữa hai làn ô tô, quay đầu đột ngột) và mở rộng tập kiểm định chuẩn hóa trên CVAT.
