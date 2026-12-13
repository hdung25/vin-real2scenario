# Kiến trúc Hệ thống theo chuẩn C4 Model — Vin-Real2Scenario

Tài liệu này mô tả kiến trúc phần mềm của **Vin-Real2Scenario** theo chuẩn **[C4 Model](https://c4model.com/)** (Simon Brown) ở đầy đủ 3 cấp độ: **Level 1 (System Context)**, **Level 2 (Container)** và **Level 3 (Component)**, giúp người đọc nắm bắt từ bức tranh tổng thể đến chi tiết từng module mã nguồn và luồng dữ liệu.

---

## 1. Sơ đồ Thành phần C4 Model (Level 3 — Component Diagram)

![Vin-Real2Scenario C4 Component Diagram](assets/architecture.png)

> Bản vector độ nét cao: [`assets/architecture.svg`](assets/architecture.svg) · Chuẩn trực quan theo [c4model.com/diagrams/component](https://c4model.com/diagrams/component).

---

## 2. C4 Level 1 — System Context Diagram

Mối quan hệ giữa người dùng, hệ thống **Vin-Real2Scenario** và các hệ thống/công cụ bên ngoài (nuScenes-mini, ASAM XSD + esmini, Google Gemini API, Rerun Web Viewer).

```mermaid
C4Context
    title System Context Diagram — Vin-Real2Scenario (N3-09B)

    Person(adas_eng, "Kỹ sư ADAS / QA Dữ liệu", "Xem tái dựng 3D đồng bộ video, duyệt nhãn QA L2, đối chiếu Rerun và kiểm định kịch bản.")
    Person(scen_des, "Người thiết kế Kịch bản", "Nhập mô tả tiếng Việt/Anh, điều phối LLM sinh biến thể nguy hiểm và tải .xosc/.xodr.")

    System(vin_r2s, "Vin-Real2Scenario", "Nền tảng Real2Sim & Text-to-Scenario chuyển video dashcam VN, dữ liệu nuScenes và ngôn ngữ tự nhiên thành kịch bản ASAM OpenSCENARIO 1.2 + OpenDRIVE 1.6 đã kiểm định.")

    System_Ext(nuscenes, "nuScenes-mini Pipeline", "10/10 cảnh chuẩn quốc tế, phát lại esmini ADE ≈ 1 cm và kiểm thử vòng kín IDM-ACC/FCW/AEB.")
    System_Ext(esmini, "esmini 3.12.1 & ASAM XSD", "Kiểm định lược đồ XSD chuẩn công nghiệp và chạy mô phỏng headless đo ADE/FDE, TTC, phanh cần.")
    System_Ext(gemini, "Google Gemini API", "Cung cấp kế hoạch biến thể dạng Structured JSON (Gemini 3.5 Flash / Flash-Lite).")
    System_Ext(rerun, "Rerun Web Viewer 0.28", "Trình xem đa dòng thời gian đối chiếu quỹ đạo thật, esmini phát lại và biến thể nguy hiểm.")

    Rel(adas_eng, vin_r2s, "Xem 3D, duyệt nhãn QA, xuất kịch bản", "HTTPS / Browser")
    Rel(scen_des, vin_r2s, "Tạo kịch bản NL & sinh biến thể LLM", "HTTPS / Browser")
    Rel(vin_r2s, nuscenes, "Đồng bộ chuẩn kịch bản & benchmark", "OpenSCENARIO / JSON")
    Rel(vin_r2s, esmini, "Kiểm định XSD & mô phỏng headless", "CLI / CSV / XML")
    Rel(vin_r2s, gemini, "Lập kế hoạch biến thể có biên", "HTTPS / JSON")
    Rel(vin_r2s, rerun, "Phát bản ghi recording.rrd & compare.rrd", "HTTPS / CORS")
```

---

## 3. C4 Level 2 — Container Diagram

Phân tách hệ thống thành các Container triển khai độc lập: **Web Studio (Frontend tĩnh Zero-Server trên Vercel)**, **Real2Sim Engine & API (Backend cục bộ Python/FastAPI)** và **Kho Dữ liệu Cảnh & Kịch bản Thống nhất**.

```mermaid
C4Container
    title Container Diagram — Vin-Real2Scenario

    Person(user, "Kỹ sư ADAS / Người thiết kế Kịch bản", "Tương tác trực tiếp qua trình duyệt máy tính hoặc điện thoại.")

    Container_Boundary(sys, "Vin-Real2Scenario") {
        Container(web, "Web Studio (Frontend)", "HTML/CSS/JS · Three.js r160 · Vercel", "Tái dựng 3D 60 Hz đồng bộ video, Camera 2D QA, Studio Ngôn ngữ Tự nhiên và trình xem .xosc 3D chạy trực tiếp trên trình duyệt.")
        Container(api, "Real2Sim Engine & API (Backend)", "Python 3.11 · FastAPI · PyTorch · YOLO11", "Nhận diện & theo dõi video VN, xuất OpenSCENARIO/OpenDRIVE, điều phối LLM đạo diễn, chạy kiểm định XSD/esmini và xuất Rerun.")
        ContainerDb(store, "Kho Dữ liệu Cảnh & Kịch bản", "JSON · .xosc · .xodr · .rrd · MP4", "Single Source of Truth: frames.json, scene_labels.json (v3), đường OpenDRIVE, kịch bản OpenSCENARIO và bản ghi Rerun.")
    }

    System_Ext(esmini, "esmini 3.12.1 & ASAM XSD", "Kiểm định XSD và phát lại headless")
    System_Ext(gemini, "Google Gemini API", "Kế hoạch biến thể JSON")
    System_Ext(rerun, "Rerun Web Viewer 0.28", "Đối chiếu trực quan .rrd")

    Rel(user, web, "Sử dụng giao diện mô phỏng & tạo kịch bản", "HTTPS")
    Rel(web, store, "Đọc/xuất nhãn 3D, video, báo cáo & .xosc", "HTTPS / Local FS")
    Rel(web, api, "Upload video, gọi LLM, kiểm định trực tiếp (bản local)", "REST / JSON")
    Rel(api, store, "Ghi frames.json, .xosc/.xodr, .rrd", "File I/O")
    Rel(api, esmini, "Chạy XSD & esmini headless", "Subprocess CLI")
    Rel(api, gemini, "Gửi chỉ số cảnh & nhận kế hoạch JSON", "HTTPS")
    Rel(web, rerun, "Nhúng iframe xem .rrd", "HTTPS / CORS")
```

---

## 4. C4 Level 3 — Component Diagram (Chi tiết Thành phần)

```mermaid
C4Component
    title Component Diagram — Web Studio & Real2Sim Engine

    Container_Boundary(fe, "Web Studio (Frontend · HTML/JS · Three.js r160)") {
        Component(c_studio, "Studio 3D & Camera 2D QA", "app.js · world3d.js", "Phát lại 60 Hz đồng bộ video, 4 góc camera, lọc làn, BEV và QA nhãn 2D.")
        Component(c_motion, "Lõi Chuyển động 3D v3", "motion.js", "Tự hiệu chỉnh camera (Hoiem IRLS), Kalman/RTS Frenet, ràng buộc tia camera (MAP), tách chồng lấn.")
        Component(c_nl, "Studio Ngôn ngữ Tự nhiên", "scenario-core.js · osc-studio.js", "Phân tích tiếng Việt/Anh → 3D tối giản → xuất .xosc/.xodr/.json trên trình duyệt.")
        Component(c_sview, "Trình xem Kịch bản & Rerun", "scenario-view.js · rerun-view.js", "Hiển thị KPI ADE/TTC, biến thể 3 bậc nguy hiểm và nhúng Rerun Web Viewer.")
    }

    Container_Boundary(be, "Real2Sim Engine & API (Backend · Python 3.11 · FastAPI)") {
        Component(c_api, "API Server & Static Builder", "server.py · build_static.py", "REST API quản lý video/upload, kiểm định kịch bản và đóng gói bản tĩnh Vercel.")
        Component(c_proc, "Nhận diện & Theo dõi VN", "processor.py · YOLO11s/11l + ByteTrack", "Ensemble WBF 7 lớp giao thông VN, ByteTrack giữ ID, Optical Flow, tính tầm & TTC.")
        Component(c_osc, "Real2OSC & Sinh Biến thể", "real2osc.py · scenario_variants.py", "Xuất OpenDRIVE 1.6 + OpenSCENARIO 1.2 (SED ≤ 5 cm), 4 họ biến thể và cổng lọc vật lý.")
        Component(c_llm, "LLM Scenario Director", "scenario_llm.py · scenario_agent.py", "Lập kế hoạch biến thể JSON có biên (≤ 3 vòng phản hồi số đo thật), fallback model tự động.")
        Component(c_qa, "Xuất Rerun & QA Tự động", "export_rerun.py · qa-motion.cjs · reproject.py", "Tạo recording.rrd, compare.rrd, đo hợp lý 60 Hz và chiếu ngược 3D lên video gốc.")
    }

    ContainerDb(store, "Kho Dữ liệu Cảnh & Kịch bản", "frames.json · scene_labels.json · .xosc/.xodr · .rrd")
    System_Ext(esmini, "esmini 3.12.1 & ASAM XSD", "Kiểm định XSD & mô phỏng headless")
    System_Ext(gemini, "Google Gemini API", "Gemini 3.5 Flash / Flash-Lite")

    Rel(c_motion, c_studio, "Cung cấp pose mượt 60 Hz", "JS Module")
    Rel(c_motion, store, "Đọc/Ghi scene_labels.json", "JSON")
    Rel(c_nl, store, "Xuất .xosc / .xodr / .json", "Blob / XML")
    Rel(c_sview, store, "Đọc báo cáo kịch bản & .rrd", "HTTPS")
    Rel(c_studio, c_api, "Upload video & gọi kiểm định (local)", "REST HTTP")
    Rel(c_proc, store, "Ghi frames.json & world3d.json", "JSON")
    Rel(store, c_osc, "Đọc scene_labels.json", "JSON")
    Rel(c_osc, c_llm, "Gửi chỉ số cảnh & phản hồi vòng lặp", "Python")
    Rel(c_llm, c_osc, "Trả kế hoạch biến thể JSON", "JSON Schema")
    Rel(c_osc, esmini, "Kiểm định XSD & chạy headless", "CLI")
    Rel(c_llm, gemini, "Yêu cầu Structured JSON", "HTTPS")
    Rel(c_qa, store, "Ghi recording.rrd & compare.rrd", "RRD")
```

---

## 5. Bảng Chi tiết Các Thành phần (Components Inventory)

| Container | Thành phần | Tệp mã nguồn chính | Công nghệ | Trách nhiệm chính |
|---|---|---|---|---|
| **Frontend** | Studio 3D & Camera 2D QA | `frontend/app.js`, `world3d.js`, `index.html` | JS thuần, Three.js r160, Canvas 2D | Dựng cảnh 3D 60 Hz neo theo `requestVideoFrameCallback`, 4 góc camera (kể cả buồng lái khớp camera thật), lọc làn, BEV, bước `±1f` và xuất nhãn QA L2. |
| **Frontend / Shared** | Lõi Chuyển động 3D v3 | `frontend/motion.js` | JS đẳng cấu (Browser & Node.js) | Tự hiệu chỉnh camera (Hoiem IRLS), hợp nhất 4 tín hiệu đo tầm, vệ sinh track, lọc Kalman + làm mượt RTS trong hệ toạ độ Frenet, ràng buộc theo tia camera (MAP), tách chồng lấn, mờ dần và nội suy Hermite C1. |
| **Frontend** | Studio Ngôn ngữ Tự nhiên | `frontend/scenario-core.js`, `osc-studio.js`, `scenario-studio.js` | JS thuần, Three.js | Phân tích câu tiếng Việt (có/không dấu) & tiếng Anh → kịch bản tham số → xem trước 3D tối giản → sinh `.xosc`/`.xodr`/`.json` trực tiếp trên trình duyệt. |
| **Frontend** | Trình xem Kịch bản & Rerun | `frontend/scenario-view.js`, `rerun-view.js` | JS thuần, Rerun Web 0.28 | Hiển thị benchmark ADE/FDE/TTC, thang 3 bậc nguy hiểm của biến thể LLM, tải `.xosc` và nhúng Rerun Web Viewer. |
| **Backend** | API Server & Static Builder | `backend/server.py`, `build_static.py` | FastAPI, Uvicorn | Cung cấp REST API thư viện, upload chunk ≤ 500 MB (chống path traversal), kiểm định kịch bản, gọi LLM và đồng bộ gói tĩnh `deploy/` cho Vercel. |
| **Backend** | Nhận diện & Theo dõi VN | `backend/processor.py`, `tracker_vn.yaml`, `training/*` | PyTorch, YOLO11s/11l, ByteTrack, OpenCV | Tinh chỉnh YOLO11s cho 7 lớp giao thông VN, kết hợp ensemble YOLO11l (WBF mỗi 3 khung), ByteTrack giữ ID, Optical Flow ước lượng chuyển động ego, tính tầm, TTC và cờ tạt đầu. |
| **Backend** | Real2OSC & Sinh Biến thể | `backend/real2osc.py`, `scenario_variants.py`, `scenario_engine.py` | Python, `lxml`, `esmini` | Dựng tuyến OpenDRIVE 1.6 theo quỹ đạo ego, đơn giản hóa quỹ đạo SED ≤ 5 cm thành OpenSCENARIO 1.2, sinh 4 họ biến thể (`speed_gap`, `cut_in`, `lead_brake`, `pedestrian_cross`) qua cổng lọc vật lý & XSD. |
| **Backend** | LLM Scenario Director | `backend/scenario_llm.py`, `scenario_agent.py` | Google GenAI SDK (Gemini 3.5) | Chọn tác nhân nguy hiểm nhất, lập kế hoạch biến thể bằng Structured JSON, chạy tối đa 3 vòng tự sửa dựa trên số đo esmini thật, tự động chuyển chuỗi model dự phòng. |
| **Backend / Tools** | Xuất Rerun & QA Tự động | `backend/export_rerun.py`, `scenario_rerun.py`, `tools/qa-motion.cjs`, `tools/reproject.py` | Rerun SDK 0.28, Node.js, OpenCV | Tạo `recording.rrd` và `compare.rrd` (nhãn thật / esmini / biến thể); kiểm định hợp lý 60 Hz và đo sai số chiếu ngược 3D lên video gốc. |

---

## 6. Định dạng Dữ liệu & Hợp đồng Giao tiếp (Data Contracts)

| Tệp / Artifact | Sinh bởi | Tiêu thụ bởi | Cấu trúc & Vai trò |
|---|---|---|---|
| `frames.json` | `processor.py` | `motion.js`, Camera 2D QA | Mảng phát hiện theo từng khung hình: `[id, lớp, conf, x1, y1, x2, y2, tầm, rủi ro, người lái, đèn, tốc độ áp sát, làn, vx, tạt đầu]` (toạ độ chuẩn hóa 0–1). |
| `world3d.json` | `processor.py` | `motion.js` | Tư thế xe chủ (Visual Odometry) và hình học tuyến đường theo khung. |
| `meta.json` | `processor.py` | Web Studio, `motion.js` | Thông số video (fps, độ phân giải), danh sách sự kiện và thống kê hiệu chỉnh. |
| `scene_labels.json` | `export-scene.cjs` (`motion.js` v3) | Web Studio 3D, Rerun, `real2osc.py` | **Single Source of Truth (schema v3):** `camera` (FOV, điểm tụ, chiều cao), `road` + `road_origin`, `ego.station/speed`, `segments[]` (ID, lớp, kích thước ổn định, vùng, mẫu theo khung). |
| `.xodr` / `.xosc` | `real2osc.py`, `scenario-core.js` | `esmini 3.12.1`, trình xem `.xosc` 3D | Chuẩn công nghiệp **ASAM OpenDRIVE 1.6** và **ASAM OpenSCENARIO 1.2**, 100% vượt qua kiểm định XSD. |
| `recording.rrd`, `compare.rrd` | `export_rerun.py`, `scenario_rerun.py` | Rerun Web Viewer 0.28 | Bản ghi đa dòng thời gian (`video_time`) đặt chồng quỹ đạo thật, phát lại esmini và biến thể nguy hiểm. |

---

## 7. Kiến trúc Triển khai (Deployment Topology)

- **Bản trực tuyến (Vercel Zero-Server — https://vin-real2scenario.vercel.app):**
  Đóng gói tĩnh từ `backend/build_static.py --ui-only` vào `deploy/`. Phục vụ tức thì 3 video giao thông Hà Nội kèm nhãn 3D v3, báo cáo biến thể LLM và bản ghi Rerun tính sẵn; toàn bộ mô phỏng 3D 60 Hz, phân tích ngôn ngữ tự nhiên và xuất `.xosc`/`.xodr`/`.json` chạy **100% trực tiếp trên trình duyệt** (hỗ trợ cả máy tính và điện thoại).
- **Bản cục bộ đầy đủ (Local Full-Stack — `uvicorn server:app :8000`):**
  Mở rộng đầy đủ năng lực xử lý video mới (upload MP4 ≤ 500 MB chạy PyTorch/YOLO11 trên GPU), gọi trực tiếp **Gemini API** cho LLM đạo diễn và kiểm định trực tiếp bằng **`esmini.exe 3.12.1` + ASAM XSD**.
- **Lưu ý tài nguyên dung lượng lớn:** Các tệp nhị phân `video.mp4` và `.rrd` được loại khỏi Git để giữ repo nhẹ; checklist trước khi triển khai Vercel luôn xác minh đủ tài nguyên trong `deploy/media/<id>/` và kiểm tra HTTP `200/206` sau khi deploy.

---

## 8. 5 Nguyên tắc Thiết kế Cốt lõi

1. **Một nguồn sự thật thống nhất (Single Source of Truth):** `scene_labels.json` (schema v3) dùng chung cho Web Studio 3D, Rerun và bộ xuất OpenSCENARIO; dữ liệu 2D được đồng bộ lại theo cảnh 3D (`harmonizeFrames`) để không bao giờ mâu thuẫn.
2. **Khớp video trước, mượt sau (Video-First Geometry):** Mọi ràng buộc hợp lý (giữ làn, sau dải phân cách) chỉ hiệu chỉnh độ sâu dọc theo tia camera (MAP), bảo đảm hộp 3D chiếu ngược luôn khớp hộp 2D trên video gốc (sai số trung vị 4–12 px).
3. **LLM không viết XML (Deterministic Code Generation):** LLM chỉ trả kế hoạch JSON có ràng buộc biên; toàn bộ XML OpenSCENARIO/OpenDRIVE do code xác định sinh ra rồi đi qua cổng kiểm định ASAM XSD và `esmini`.
4. **Mọi chỉ số đều đo thật (Zero Synthetic Metrics):** ADE/FDE và TTC đo trực tiếp từ `esmini` headless; độ hợp lý cảnh 3D đo bằng `qa-motion.cjs` ở đúng tần số 60 Hz; độ khớp video đo bằng chiếu ngược (`reproject.py`).
5. **Tối ưu phần cứng phổ thông & chạy không cần server:** Lõi `motion.js` và `scenario-core.js` viết bằng JavaScript thuần, chạy mượt trên mọi trình duyệt và toàn bộ pipeline huấn luyện/suy luận vận hành gọn nhẹ ngay trên laptop GPU phổ thông.
