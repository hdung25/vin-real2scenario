# Kiến trúc hệ thống — Vin-Real2Scenario

![Sơ đồ kiến trúc Vin-Real2Scenario](assets/architecture.png)

Bản vector: [assets/architecture.svg](assets/architecture.svg).

## 1. Tổng quan luồng dữ liệu

```mermaid
flowchart LR
    subgraph IN[1 · Đầu vào]
      V[Video dashcam<br/>MP4 30 fps]
      NL[Mô tả ngôn ngữ tự nhiên<br/>VI / EN]
      RP[road-profiles.json<br/>scene-reviews.json]
    end
    subgraph PER[2 · Nhận diện · Python]
      P[processor.py<br/>YOLO11s + YOLO11l + ByteTrack<br/>optical flow, TTC, tạt đầu]
      F[(frames.json<br/>world3d.json<br/>meta.json)]
    end
    subgraph REC[3 · Tái dựng 3D · motion.js v3]
      M[Tự hiệu chỉnh camera → đo tầm →<br/>vệ sinh track → Kalman/RTS Frenet →<br/>ràng buộc hợp lý → mờ dần]
      L[(scene_labels.json<br/>schema v3)]
      Q[qa-motion.cjs · reproject.py]
    end
    subgraph OUT[4 · Kịch bản, kiểm định, giao diện]
      R2O[real2osc.py<br/>.xodr + .xosc + biến thể]
      LLM[LLM đạo diễn<br/>chỉ trả JSON]
      NSC[scenario-core.js<br/>scenario_engine.py]
      VAL[ASAM XSD + esmini 3.12.1]
      UI[Web Studio<br/>Three.js r160]
      RR[Rerun .rrd]
    end
    V --> P --> F --> M --> L
    RP --> M
    L --> Q
    L --> UI
    L --> RR
    L --> R2O --> VAL
    R2O <--> LLM
    NL --> NSC --> VAL
    VAL --> UI
```

## 2. Các thành phần

| Lớp | Thành phần | Tệp chính | Vai trò |
|---|---|---|---|
| Nhận diện | Bộ xử lý video | `backend/processor.py`, `backend/tracker_vn.yaml` | YOLO11s tinh chỉnh cho giao thông Việt Nam, YOLO11l chạy mỗi 3 khung để ensemble, ByteTrack giữ ID, optical flow ước lượng chuyển động ego; tính tầm, TTC, cờ tạt đầu, làn; ghi `frames.json`, `world3d.json`, `meta.json`. |
| Nhận diện | Huấn luyện | `training/autolabel.py`, `train.py`, `summarize.py` | Tự gán nhãn bằng YOLO11l (teacher) → tinh chỉnh YOLO11s (26 epoch, 530 ảnh train / 72 ảnh val). |
| Tái dựng | Lõi chuyển động v3 | `frontend/motion.js` | Thư viện dùng chung cho trình duyệt và công cụ Node: hiệu chỉnh camera, đo tầm, làm mượt RTS, ràng buộc hợp lý, lấy mẫu Hermite. Chi tiết thuật toán ở [SPEC.md §5](SPEC.md#5-thiết-kế-thuật-toán-tái-dựng-3d-motionjs-v3). |
| Tái dựng | Bộ xuất nhãn | `tools/export-scene.cjs` | Chạy `motion.build()` với profile đường + rà soát, ghi `scene_labels.json` cho `deploy/media` và `storage/videos`. |
| Tái dựng | Kiểm tra chất lượng | `tools/qa-motion.cjs`, `tools/reproject.py` | Đo chồng xe, hiện/biến mất đột ngột, độ giật 60 Hz, xe lệch đường; chiếu hộp 3D ngược lên video để đo độ khớp. |
| Kịch bản | Bộ chuyển đổi | `backend/real2osc.py`, `scenario_variants.py`, `scenario_agent.py` | Tuyến ego → OpenDRIVE 1.6; quỹ đạo → OpenSCENARIO 1.2; sinh biến thể (đổi tốc độ, tạt đầu, xe trước phanh gấp, người đi bộ) và phân bậc nguy hiểm. |
| Kịch bản | LLM đạo diễn | `backend/scenario_llm.py` | Gemini chỉ trả kế hoạch JSON có cấu trúc, tối đa 3 vòng có phản hồi đo được; XML luôn do code xác định sinh ra. |
| Kịch bản | Ngôn ngữ tự nhiên | `frontend/scenario-core.js`, `backend/scenario_engine.py` | Phân tích câu tiếng Việt/Anh → kịch bản → `.xosc`/`.xodr`/`.json`; chạy hoàn toàn trên trình duyệt ở bản tĩnh. |
| Kiểm định | Cổng hợp lệ | `real2osc.py`, `/api/scenario/validate` | XSD ASAM → ngữ nghĩa và động học → esmini headless → ADE/FDE, TTC, phanh cần. |
| Giao diện | Web Studio | `frontend/index.html`, `app.js`, `world3d.js`, `scenario-*.js`, `osc-studio.js` | 4 nhóm trang: Mô phỏng, Nhãn & Rerun, Kịch bản, Dữ liệu. |
| Giao diện | Rerun | `backend/export_rerun.py`, `scenario_rerun.py` | `recording.rrd` cho từng video và `compare.rrd` (nhãn / esmini / biến thể). |
| Máy chủ | API | `backend/server.py` (FastAPI) | Thư viện video, upload, sinh/kiểm định kịch bản, vòng LLM. |
| Triển khai | Bản tĩnh | `backend/build_static.py`, `deploy/` | Gói Vercel không cần backend: 3 video mẫu với kết quả tính sẵn. |

## 3. Định dạng dữ liệu giữa các lớp

| Tệp | Sinh bởi | Dùng bởi | Nội dung |
|---|---|---|---|
| `frames.json` | `processor.py` | `motion.js`, giao diện 2D | Mỗi khung một mảng `d`; mỗi phần tử là `[id, lớp, độ tin cậy, x1, y1, x2, y2, tầm, rủi ro, người lái, đèn, tốc độ áp sát, làn, vx, tạt đầu]` (toạ độ chuẩn hoá 0–1). |
| `world3d.json` | `processor.py` | `motion.js` | Tư thế ego theo khung (visual odometry) và tuyến đường. |
| `meta.json` | `processor.py` | giao diện, `motion.js` | fps, kích thước, sự kiện, thống kê hiệu chỉnh của bộ xử lý. |
| `scene_labels.json` | `export-scene.cjs` (`motion.serialize`) | Web Studio, Rerun, `real2osc.py` | Schema v3: `camera` (FOV, điểm tụ, chiều cao, nguồn hiệu chỉnh), `road` + `road_origin`, `ego.station/speed`, `segments[]` (ID, lớp, kích thước, vùng, mẫu theo khung: station, lateral, yaw, alpha, visibleDefault, phát hiện gốc `d`). |
| `.xodr` / `.xosc` | `real2osc.py`, `scenario-core.js` | esmini, trình xem `.xosc` 3D | ASAM OpenDRIVE 1.6, OpenSCENARIO 1.2. |
| `recording.rrd`, `compare.rrd` | `export_rerun.py`, `scenario_rerun.py` | Rerun Viewer | Bản ghi đối chiếu. |

## 4. Triển khai

```mermaid
flowchart TB
    subgraph LOCAL[Máy cục bộ · đầy đủ chức năng]
      U[uvicorn server:app :8000] --> GPU[PyTorch + YOLO11 · GPU]
      U --> ES[esmini 3.12.1 + ASAM XSD]
      U --> G[Gemini API · tuỳ chọn]
      U --> FE1[frontend/]
    end
    subgraph VERCEL[Vercel · bản tĩnh]
      FE2[deploy/ · HTML/JS] --> MEDIA[media/&lt;id&gt;/ video.mp4, frames.json,<br/>scene_labels.json, recording.rrd, scenarios/]
    end
    LOCAL -- build_static.py --ui-only --> VERCEL
```

- **Bản trực tuyến** https://vin-real2scenario.vercel.app: kiến trúc không cần server (zero-server) phục vụ tức thì 3 video Hà Nội với kết quả nhận diện, nhãn 3D và kịch bản tính sẵn; mô phỏng 3D 60 Hz, phân tích ngôn ngữ tự nhiên và xuất `.xosc/.xodr/.json` chạy 100% trực tiếp trên trình duyệt (cả máy tính và điện thoại).
- **Bản cục bộ**: mở rộng đầy đủ chức năng upload video mới chạy PyTorch/GPU, LLM đạo diễn qua API key và kiểm định `esmini.exe` trực tiếp.
- `video.mp4` và `.rrd` không nằm trong Git (dung lượng lớn); phải có trong thư mục `deploy/media/<id>/` trước khi triển khai.

## 5. Nguyên tắc thiết kế

1. **Một nguồn sự thật cho cảnh 3D.** `scene_labels.json` được dùng chung cho mô phỏng, Rerun và bộ xuất OpenSCENARIO. Số liệu 2D trên giao diện được đồng bộ lại theo cảnh 3D (`harmonizeFrames`), nên nhãn 2D và 3D không mâu thuẫn.
2. **Khớp video trước, đẹp sau.** Mọi ràng buộc hợp lý (giữ trong làn, sau dải phân cách) chỉ dịch vật thể dọc theo tia camera, nên hộp 3D vẫn chiếu đúng lên hộp 2D của video.
3. **LLM không viết XML.** LLM chỉ trả kế hoạch JSON; XML do code xác định sinh ra rồi qua XSD và esmini.
4. **Mọi chỉ số đều đo thật.** Không có số liệu nhập tay: ADE/FDE đo bằng esmini, độ hợp lý đo bằng `qa-motion.cjs` ở 60 Hz, độ khớp video đo bằng phép chiếu ngược.
5. **Chạy được cả khi không có máy chủ.** Phần lõi (motion.js, scenario-core.js) là JavaScript thuần chạy trong trình duyệt.
