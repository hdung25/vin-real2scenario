# Báo cáo Kỹ thuật — Vin-Real2Scenario · Scenario Studio (N3-09B)

**Đội:** A-013 · SUNDAYs (AI20K Build Phase · Cohort 5)  
**Đề tài:** N3-09B — Xuất cảnh thật thành kịch bản mô phỏng (Real2Sim & Text-to-Scenario)  
**Bản demo trực tuyến:** https://vin-real2scenario.vercel.app (alias: https://vin-detect.vercel.app)  
**Mã nguồn:** https://github.com/AI20K-Build-Phase-Cohort-5/A-013/tree/main/source-tool/vin-real2scenario (repo đội) · https://github.com/hdung25/vin-real2scenario  
**Video demo:** https://vin-real2scenario.vercel.app/submission/demo.mp4 · **Slides:** https://vin-real2scenario.vercel.app/submission/slides.pdf  
**Ngày cập nhật:** 13/12/2026

---

## 1. Mục tiêu bài toán

Xây dựng công cụ đầu-cuối (end-to-end) chuyển đổi **video camera hành trình giao thông Việt Nam** và **mô tả bằng ngôn ngữ tự nhiên** thành **kịch bản mô phỏng chuẩn công nghiệp ASAM OpenSCENARIO 1.2 (`.xosc`) + OpenDRIVE 1.6 (`.xodr`)**, có thể:
1. Tái hiện trực quan 3D đồng bộ với video gốc và đối chiếu trong **Rerun (`.rrd`)**.
2. Tự động tạo biến thể tình huống nguy hiểm (An toàn → Nguy hiểm nhẹ → Suýt va chạm) bằng **LLM đạo diễn** và sinh kịch bản mới từ **ngôn ngữ tự nhiên (Tiếng Việt / Tiếng Anh)**.
3. Kiểm định tự động bằng lược đồ **ASAM XSD** và mô phỏng headless thật trong **esmini 3.12.1** (không bịa số đo).

---

## 2. Kiến trúc hệ thống

```mermaid
flowchart LR
    V[Video Dashcam VN] --> P[YOLO11 Ensemble + ByteTrack + Optical Flow]
    P --> M[motion.js · PCHIP + Scene Labels]
    M --> W3D[Mô phỏng 3D Three.js + Rerun .rrd]
    M --> R2O[real2osc.py · OpenDRIVE 1.6 & OpenSCENARIO 1.2]
    R2O --> LLM[LLM Scenario Director · Gemini / Local]
    NL[Ngôn ngữ tự nhiên VI/EN] --> NSC[scenario-core.js + scenario_engine.py]
    NSC --> W3D2[Studio Tạo Kịch Bản 3D Tối Giản]
    LLM --> VAL[Kiểm định ASAM XSD + esmini 3.12.1]
    NSC --> VAL
    VAL --> EXP[Xuất .xosc / .xodr / .json / compare.rrd]
```

### Nguyên tắc kỹ thuật cốt lõi
- **LLM không viết XML trực tiếp:** LLM chỉ trả kế hoạch JSON có cấu trúc; toàn bộ tệp `.xosc` và `.xodr` được sinh bằng code xác định để bảo đảm cú pháp và ngữ nghĩa.
- **Mọi chỉ số đều đo thật:** Kịch bản xuất ra phải qua lược đồ `OpenSCENARIOv1.2.xsd` + `opendrive_16_core.xsd` và chạy headless trên `esmini.exe --fixed_timestep --collision --csv_logger`.
- **Chạy mượt cả Online (Vercel tĩnh) và Local (FastAPI + GPU + esmini):** Phần phân tích ngôn ngữ tự nhiên, mô phỏng 3D và xuất `.xosc/.xodr/.json` chạy 100% trên trình duyệt khi ở bản tĩnh; khi chạy local mở rộng thêm Upload video YOLO11, LLM API (`GEMINI_API_KEY` / `OPENAI_API_KEY`), và kiểm định trực tiếp `esmini.exe`.

---

## 3. Các phân hệ trên Web Studio

| Nhóm điều hướng | Đường dẫn | Chức năng chính |
|---|---|---|
| **Mô phỏng** | `#/driver` | Dựng cảnh 3D đồng bộ 1:1 với video gốc, nội suy Hermite đơn điệu (PCHIP), 4 góc camera (`Phối cảnh`, `360°`, `Từ trên`, `Buồng lái`), bộ lọc làn hiện tại + làn phải, bánh xe quay theo quãng đường. |
| **Nhãn & Rerun** | `#/engineer` · `#/rerun` | Kiểm duyệt nhãn 2D L2 QA (lọc `conf < 0.55`), bước từng frame `-1f/+1f`, BEV nhìn từ trên, chuỗi thời gian telemetry, quỹ đạo Optical Flow, xuất YOLO/CVAT/JSON, nút chuyển tình huống sang `.xosc`, và nhúng trình xem Rerun `.rrd`. |
| **Kịch bản** | `#/scenario` · `#/osc3d` · `#/nl-scenario` | **(1) Kịch bản & LLM:** xem benchmark phát lại, tạo biến thể 3 bậc nguy hiểm và đối chiếu Rerun.<br>**(2) Xem `.xosc` 3D:** mở/kéo thả tệp `.xosc` để xem 3D trực tiếp.<br>**(3) Tạo từ ngôn ngữ (mới):** nhập tiếng Việt/Anh → xem mô phỏng 3D tối giản → tinh chỉnh thông số → xuất `.xosc`/`.xodr`/`.json` + kiểm định XSD & `esmini`. |
| **Dữ liệu** | `#/library` · `#/model` · `#/pipeline` | Quản lý thư viện video & upload video mới, báo cáo chỉ số mô hình minh bạch (Teacher agreement), và tài liệu kiến trúc hệ thống. |

---

## 4. Kết quả kiểm thử & định lượng

### 4.1. Chuyển đổi Video thật → OpenSCENARIO & Biến thể LLM (3 video Hà Nội)
Số liệu đo trực tiếp trên `esmini 3.12.1` (chi tiết trong [docs/scenarios.md](scenarios.md)):

| Chỉ số đánh giá | Baseline | Pilot (Vin-Real2Scenario) | Ghi chú |
|---|---:|---:|---|
| **Sai số phát lại quỹ đạo (ADE)** | 21,5 – 33,5 cm (1 Hz) | **1,8 – 2,2 cm** (30 Hz, SED ≤ 5 cm) | Đo đối chiếu từng khung trong `esmini` |
| **Tỉ lệ kịch bản hợp lệ (XSD + vật lý + esmini)** | 162 / 413 (**39%**) | **350 / 413 (85%)** | Cùng một cổng kiểm định |
| **Tình huống Suýt va chạm hợp lệ** (`0,5 ≤ TTC < 1,5 s`) | 11 (ngẫu nhiên) | **55** (LLM đạo diễn) | Không trùng va chạm tại `t = 0`, có thể tránh (`≤ 8 m/s²`) |

### 4.2. Phân hệ Tạo kịch bản từ Ngôn ngữ tự nhiên (`#/nl-scenario`)
Kiểm thử tự động qua `tests/scenario.test.cjs` và `tests/backend_scenario.py`:
- **Phân tích ngôn ngữ tự nhiên:** Pass **5/5 kịch bản mẫu giao thông VN** + các câu lệnh tự do tiếng Việt (có/không dấu, đa tác nhân) và tiếng Anh (`tạt đầu`, `cắt ngang`, `phanh gấp`, `băng qua đường`, `vượt xe`, `đỗ ven đường`, thời tiết & thời điểm).
- **Kiểm định XSD & `esmini.exe`:** Pass **100%** lược đồ `OpenDRIVE 1.6` (`opendrive_16_core.xsd`), **100%** `OpenSCENARIO 1.2` (`OpenSCENARIOv1.2.xsd`), và chạy headless `esmini.exe` (`returncode = 0`, 322 bước tại `Δt = 0.05 s`, thời gian kiểm định ~170–500 ms/kịch bản).
- **Chuyển đổi tình huống thật → `.xosc`:** Hỗ trợ trích trực tiếp sự kiện tạt đầu/va chạm từ video thực tế sang kịch bản OpenSCENARIO có thể chỉnh sửa và mô phỏng lại.

---

## 5. Các lỗi đã rà soát & khắc phục trong đợt hoàn thiện

1. **Khắc phục hiện tượng phát video & 3D bị khựng + lỗi `AbortError`:**
   - Gỡ `hidden` (`display: none`) khỏi `<video>` (vốn khiến Edge/Chrome hạ ưu tiên giải mã phần cứng và làm `currentTime` nhảy giật), đổi sang `.video-decoder` + `preload="auto"`.
   - Xây dựng đồng hồ mượt 60Hz (`getSmoothMediaTime`) neo theo `requestVideoFrameCallback` (`metadata.mediaTime`).
   - Nội suy mượt toàn bộ 4 góc camera 3D theo `egoX, egoZ, smoothYaw`, loại bỏ `computeBoundingSphere()` dư thừa mỗi frame, tối ưu canvas PiP `{ alpha: false }` và bọc `safePlay()` xử lý triệt để `AbortError`.
2. **Sửa lỗi chức năng tại tab `Nhãn 2D · QA` & `Upload`:**
   - Sửa lỗi canvas **BEV** luôn bị trống (do dính điều kiện `#sourceBoxes` từ tab 3D).
   - Sửa lỗi biểu đồ **Quỹ đạo Optical Flow (`#w3MiniMap`)** không cập nhật khi chuyển sang tab Engineer.
   - Bổ sung tự sinh `scene_labels.json` ở backend và fallback `VinMotion.build()` ở frontend để **video người dùng tự tải lên dựng được cảnh 3D ngay**.
   - Tối ưu `draw2DScene()` (đưa `VinMotion.at()` ra ngoài vòng lặp bbox) và thêm nút nhảy từng khung hình `-1f / +1f`.
3. **Đồng bộ giao diện Light Theme & tối giản hóa Studio 3D:**
   - Khắc phục các lỗi tương phản sót từ Dark Theme cũ (khung upload `.drop`, `.tabs`, nút hover, lưới/playhead canvas, HUD `● SYNC`, badge QA).
   - Tinh gọn tab **Tạo từ ngôn ngữ**: bố cục 2 cột đồng nhất với `Mô phỏng 3D`, loại bỏ cây cối/vật thể thừa và khối đèn đuôi xe trên 3D để giữ đúng phong cách FSD sạch sẽ; thu gọn form chỉnh sâu và khối mã XML/JSON vào mục mở rộng.
4. **An toàn & bảo mật Backend (`server.py`):**
   - Kiểm tra hợp lệ `vid` bằng regex chống path traversal và giới hạn kích thước tệp upload 500 MB theo chunk.
   - Dọn bỏ thư mục `deploy/media/saigon_rush` thừa khi đồng bộ gói triển khai.

---

## 6. Điểm mạnh kỹ thuật & Định hướng mở rộng

- **Độ phủ dữ liệu đa nguồn:** Đã chứng minh pipeline hoạt động chuẩn xác trên cả bộ chuẩn quốc tế **nuScenes-mini** (10/10 cảnh, ADE ≈ 1 cm, 125/175 biến thể hợp lệ, kiểm thử vòng kín IDM-ACC + FCW + AEB đạt 0 va chạm do SUT) lẫn dữ liệu thực tế **camera hành trình giao thông Việt Nam** (ADE 1,8–2,2 cm, 85% hợp lệ, 55 tình huống Suýt va chạm).
- **Tối ưu cho camera đơn (monocular):** Tái dựng 3D đạt sai số chiếu ngược chỉ 4–12 px và 0 xe hiện đột ngột nhờ tự hiệu chỉnh camera, Kalman/RTS Frenet và ràng buộc theo tia camera. Bước nâng cấp tiếp theo là tích hợp **Depth-Anything-V2** để tăng cường độ chính xác ở tầm xa.
- **Mở rộng mô phỏng vòng kín & kiểm định:** Kế thừa nền tảng kiểm thử vòng kín và AEB theo TTC trong `.xosc`, định hướng tiếp theo là kết nối co-simulation toàn phần với **CARLA / Autoware Universe** và mở rộng bộ kịch bản đặc thù giao thông Việt Nam.

---

## 7. Hướng dẫn chạy & kiểm thử

```powershell
# 1. Chạy máy chủ cục bộ (đủ Upload, LLM, kiểm định esmini)
D:\detected\.venv\Scripts\python.exe -m uvicorn server:app --app-dir D:\detected\backend --port 8000

# (Tùy chọn) Bật LLM sinh kịch bản từ ngôn ngữ tự nhiên
$env:GEMINI_API_KEY = "<your-key>"

# 2. Chạy bộ kiểm thử tự động
node tests/motion.test.cjs
node tests/scenario.test.cjs
D:\detected\.venv\Scripts\python.exe tests/backend_scenario.py

# 3. Đồng bộ bản tĩnh & triển khai Vercel
D:\detected\.venv\Scripts\python.exe backend/build_static.py --ui-only
cd D:\detected\deploy; npx vercel deploy --prod --yes --scope ha-huy-dungs-projects
```
