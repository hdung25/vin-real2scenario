# Tài liệu kiểm thử — Vin-Real2Scenario

**Ngày chạy gần nhất:** 12/12/2026 · Môi trường: Windows 11, Node.js, Python 3.11 (`.venv`), esmini 3.12.1, Chrome.
Đặc tả các chỉ tiêu: [SPEC.md §4](SPEC.md#4-yêu-cầu-phi-chức-năng-có-chỉ-tiêu-đo-được).

## 1. Chiến lược

| Tầng | Mục tiêu | Công cụ |
|---|---|---|
| Đơn vị / hồi quy lõi | Thuật toán chuyển động, phân tích ngôn ngữ, bộ xuất OpenSCENARIO cho kết quả đúng và ổn định | `node tests/*.test.cjs`, `unittest` |
| Tích hợp backend | API, chống path traversal, XSD + esmini thật | `tests/backend_scenario.py` (FastAPI TestClient) |
| Chất lượng cảnh 3D | Hợp lý, mượt, khớp video, đo bằng số | `tools/qa-motion.cjs`, phép chiếu ngược (`tools/reproject.py`, kiểm trong `motion.test.cjs`) |
| Giao diện (E2E) | Phát/tạm dừng/tua, 4 góc camera, Camera 2D, bộ lọc làn, bố cục điện thoại, không lỗi JavaScript | `tests/browser-smoke.cjs` (Playwright + Chrome), kiểm tra thủ công trên bản Vercel |
| Kịch bản | ADE phát lại, tỉ lệ hợp lệ, bậc nguy hiểm, đo trong esmini | `backend/export_scenarios.py`, [scenarios.md](scenarios.md) |

Nguyên tắc: **mọi con số là đo thật**. Bộ kiểm cảnh 3D lấy mẫu đúng như trình xem (60 Hz trên đồng hồ video), không lấy theo khung nhãn.

## 2. Cách chạy

```powershell
node tests/motion.test.cjs                 # lõi chuyển động + chỉ tiêu hợp lý / khớp video
node tests/scenario.test.cjs               # ngôn ngữ tự nhiên → kịch bản → XOSC/XODR
.venv\Scripts\python.exe -m unittest tests\test_real2osc.py -v      # 17 kiểm thử bộ xuất OpenSCENARIO
$env:PYTHONIOENCODING="utf-8"; .venv\Scripts\python.exe tests\backend_scenario.py   # API + XSD + esmini
node tools/qa-motion.cjs                   # bảng chỉ số hợp lý (chế độ tập trung); thêm --all, --examples, --json out.json
.venv\Scripts\python.exe tools\reproject.py ring_road 12 34   # ảnh chiếu hộp 3D lên video → artifacts/reproject/
$env:VIN_QA_URL = "http://localhost:8000"; node tests/browser-smoke.cjs   # cần Playwright + server
```

`backend_scenario.py` cần esmini và XSD trong `tools/sim` (tìm theo `VIN_SIM_DIR` → `<repo>/tools/sim` → `D:/detected/tools/sim`, xem [scenarios.md](scenarios.md#cài-công-cụ-một-lần-ngoài-git)).

## 3. Kết quả lần chạy 12/12/2026

| Bộ kiểm thử | Kết quả |
|---|---|
| `tests/motion.test.cjs` | **Đạt** (toàn bộ khẳng định, gồm ngưỡng hợp lý và khớp video cho cả 3 video) |
| `tests/scenario.test.cjs` | **Đạt** (NL, mô phỏng, sự kiện thật, XOSC/XODR) |
| `tests/test_real2osc.py` | **Đạt 17/17** (6,7 s) |
| `tests/backend_scenario.py` | **Đạt** (XSD OpenDRIVE + OpenSCENARIO hợp lệ, esmini `returncode 0`, 322 bước, 176 ms) |
| Trình duyệt (bản Vercel) | Video tải 206 Partial Content cho cả 3 video, nhãn schema v3, không có lỗi console |

## 4. Ca kiểm thử chính

### 4.1. Lõi chuyển động (`tests/motion.test.cjs`)

| Mã | Ca kiểm thử | Kỳ vọng |
|---|---|---|
| TC-M01 | Bố cục làn: hanoi_street ego sát lề trái; Vành đai 2 ego làn phải, có gờ phân cách | Các vạch chia làn nằm đúng phía; có `barrier` |
| TC-M02 | Ô tô nhìn ngang (tổng hợp) | Được nhận là cắt ngang (độ tin cậy > 0,55), hướng lệch > 60° so với ego |
| TC-M03 | Tầm của xe nhìn ngang | Lệch < 20% so với hình học tiếp đất của camera đã hiệu chỉnh |
| TC-M04 | Truy cập ngẫu nhiên theo thời gian | Cùng thời điểm cho cùng kết quả (tất định) |
| TC-M05 | Kích thước xe | Không “thở” giữa các khung |
| TC-M06 | Góc hướng qua ±π | Nội suy theo cung ngắn |
| TC-M07 | Mất phát hiện ngắn (0,5 s) | Xe vẫn trên màn hình, như trong video |
| TC-M08 | Mất phát hiện dài (1,5 s) | Không nối quỹ đạo bịa; không bao giờ hiện 2 bản; giữa khoảng trống xe đã mờ (độ mờ < 0,5) |
| TC-M09 | Dải mặt đường | Tâm nằm trên đường cong thật, mép nằm trong lòng đường |
| TC-M10 | Hướng xe đã rà soát (#273 hanoi_street) | Đúng −90° so với đường (sai < 0,02 rad) |
| TC-M11 | Xe dẫn đầu khung 780 (hanoi_street) | Nằm (ít nhất một phần) trong làn ego, như video |
| TC-M12 | SUV bị cắt mép phải (#3, khung 240–390) | Không xoay như đang cắt ngang; độ gián đoạn bậc hai < 0,04 m |
| TC-M13 | Ngã tư hanoi_street | Đúng 1 ngã tư phía trái, lề đường mở ở miệng ngã tư |
| TC-M14 | Mỗi ID tracker | Tối đa 1 đối tượng 3D tại mọi thời điểm (cả 3 video) |
| TC-M15 | Người đi bộ | Không chạy > 3,6 m/s |
| TC-M16 | Khớp video | Trung vị sai số chiếu hộp ô tô < 10 px ngang, < 12 px dọc (mỗi video > 200 mẫu) |
| TC-M17 | Xe cắt ngang ở ngã tư (#100 hanoi_city) | Hướng lệch > 60°, được giữ hiển thị khi đang tiến vào đường của ego |
| TC-M18 | Hai xe #415 và #544 (hanoi_city) | Không chồng nhau |
| TC-M19 | “Người đi bộ” chạy nhanh #349 (Vành đai 2) | Được gán lại thành xe máy |
| TC-M20 | Lưu → đọc lại nhãn | Kết quả phát lại trùng khớp tuyệt đối |
| TC-M21 | Bộ kiểm hợp lý 60 Hz | Chồng xe < 0,5% thời gian; 0 xe hiện đột ngột; ≤ 2 xe biến mất đột ngột; p99 gia tốc < 20 m/s²; 0 người đi bộ chạy nhanh |

### 4.2. Kịch bản và backend

| Mã | Ca kiểm thử | Bộ |
|---|---|---|
| TC-S01 | 5 kịch bản mẫu giao thông VN + câu tự do (có/không dấu, đa tác nhân, tiếng Anh) phân tích đúng | `scenario.test.cjs` |
| TC-S02 | `.xosc`/`.xodr` sinh từ trình duyệt hợp lệ cú pháp | `scenario.test.cjs` |
| TC-S03 | Sai số phát lại esmini, cổng hợp lệ, thang 3 bậc, provenance LLM | `test_real2osc.py` (17 ca) |
| TC-B01 | `/api/videos` không còn `saigon_rush`, có `hanoi_street` | `backend_scenario.py` |
| TC-B02 | `vid` độc hại (`..`, ký tự lạ) trả 404 | `backend_scenario.py` |
| TC-B03 | `/api/scenario/capabilities` thấy esmini + XSD | `backend_scenario.py` |
| TC-B04 | `/api/scenario/validate`: XSD hợp lệ cả hai tệp, esmini chạy > 100 bước | `backend_scenario.py` |

## 5. Chỉ số chất lượng cảnh 3D: trước và sau lõi chuyển động v3

Đo bằng `tools/qa-motion.cjs` ở 60 Hz, chế độ tập trung (đúng những gì người xem thấy mặc định). “Trước” là nhãn của commit `66bfe53` (lưu ở `artifacts/old/`), “sau” là nhãn hiện tại.

| Chỉ số | hanoi_street trước → sau | hanoi_city trước → sau | Vành đai 2 trước → sau |
|---|---|---|---|
| Thời gian có xe chồng nhau | 0,44% → **0%** | 26,76% → **0,06%** | 18,31% → **0,25%** |
| Xe hiện ra đột ngột (gần, còn rõ) | 3 → **0** | 39 → **0** | 27 → **0** |
| Đoạn hiển thị < 1 s (nhấp nháy) | 6 → **0** | 22 → **4** | 51 → **1** |
| p99 gia tốc 60 Hz (m/s², độ giật) | 42,6 → **14,2** | 1 271,6 → **13,4** | 428,3 → **13,9** |
| Bước nhảy > 1 m giữa 2 mẫu | 0 → **0** | 13 → **0** | 3 → **0** |
| “Người đi bộ” chạy > 3 m/s (lượt mẫu) | 0 → **0** | 479 → **0** | 529 → **0** |
| Xe vượt 120 km/h | 0 → **0** | 0 → **0** | 38 → **0** |

Khớp với video: chiếu tâm hộp 3D của ô tô nhìn từ phía sau (4–45 m) lên khung hình bằng cùng một camera đã hiệu chỉnh, so với hộp 2D của bộ nhận diện (trung vị, pixel trên ảnh 1280×720):

| Video | Ngang trước → sau | Dọc trước → sau | Số mẫu (sau) |
|---|---|---|---|
| hanoi_street | 35,2 → **10,3** | 6,1 → **3,2** | 4 944 |
| hanoi_city | 64,4 → **11,9** | 19,6 → **4,4** | 3 610 |
| Vành đai 2 | 103,0 → **3,7** | 23,2 → **2,8** | 2 582 |

(Ngưỡng trong `motion.test.cjs` dùng cách chiếu cả 4 góc thân xe nên khắt khe hơn: 8,0 / 7,6 / 4,1 px ngang.)

## 6. Lỗi đã phát hiện qua kiểm thử và đã sửa

| Lỗi | Nguyên nhân | Cách sửa |
|---|---|---|
| Xe máy hiện là “Người đi bộ · 49 km/h” | Giao diện dùng lớp của từng khung thay vì lớp của track | Bỏ phiếu lớp theo track, luật đường, đổi lớp theo tốc độ |
| Lag khi phát | Dựng lại mô hình mỗi khi lớp đổi | Mẫu mô hình theo lớp, nhân bản, vật liệu riêng từng xe |
| Xe lệch khỏi video tới 100 px | Hiệu chỉnh camera sai (Vành đai 2: điểm tụ thật ~(0,57; 0,655)) | Tự hiệu chỉnh từ bề rộng xe và hướng chuyển động |
| Xe máy sau dải phân cách dồn về một chỗ | Không mô hình phần bị gờ che | Mô hình hộp bị che + ràng buộc theo tia camera |
| Xe dẫn đầu hanoi_city lệch 1 m | Cấu hình làn sai (ego ở làn 2, không phải làn trái) | Sửa `road-profiles.json` sau khi chiếu ngược ảnh 2 s và 50 s |
| Ngã tư vẽ sớm 40 m | Mốc trạm của ngã tư không cộng đoạn đường dẫn trước | `opening()`/`junctionGeometry()` cộng `path.origin`; lưu `road_origin` trong nhãn |
| Một xe hiện thành 2 bản (#245) | Hai đoạn track được nối mang chung ID nhưng chưa chia khoảng trống | So sánh theo tập ID đã nối |
| Trường bằng 0 thành `undefined` sau khi đọc lại nhãn | `serialize()` bỏ số 0 | `hydrate()` khôi phục mặc định 0 |
| Test backend hỏng ngoài thư mục gốc | `scenario_engine.py` chỉ tìm esmini trong repo hiện tại; đọc stdout bằng cp1252 | Cùng thứ tự tìm như `real2osc.py`; đọc UTF-8 |

## 7. Độ phủ kiểm thử & Mở rộng đánh giá

- **Kiểm thử đa tầng khép kín:** Kết hợp kiểm thử đơn vị (Node.js & Python `unittest`), kiểm thử tích hợp API + ASAM XSD + `esmini` headless, kiểm thử định lượng 60 Hz (`qa-motion.cjs`), kiểm thử đối chiếu chiếu ngược (`reproject.py`) và kiểm thử giao diện E2E trên cả máy tính lẫn điện thoại.
- **Định hướng mở rộng:** Bổ sung đánh giá độ sâu tầm xa khi tích hợp Depth-Anything-V2 và chạy kiểm thử tự động vòng kín đa kịch bản trên môi trường CARLA / Autoware.
