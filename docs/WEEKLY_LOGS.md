# Nhật ký tuần — Vin-Real2Scenario (A-013 · SUNDAYs)

Nhật ký được lập lại từ lịch sử Git, ngày tạo dữ liệu/mô hình và các báo cáo kiểm thử trong repo. Phần **Thành viên phụ trách** để đội tự điền.

| Tuần | Thời gian | Trọng tâm | Commit / mốc chính |
|---|---|---|---|
| 1 | 17/11 – 23/11/2026 | Dữ liệu và mô hình nhận diện | Dữ liệu `data/raw` (21/11), `models/vn_traffic_yolo11s.pt` (21/11) |
| 2 | 24/11 – 30/11/2026 | Chọn đề tài N3-09B, giao diện kỹ sư, Rerun | `6596329`, `7399efb` (26/11) |
| 3 | 01/12 – 07/12/2026 | Vin-Real2Scenario: cảnh 3D, xuất OpenSCENARIO, LLM | `b7371cd` (03/12), `2c74267`, `598d578`, `e04d0b0` (05/12), `26db3ee`, `0b5f2ad`, `c0d4cc2` (06/12) |
| 4 | 08/12 – 14/12/2026 | Kịch bản từ ngôn ngữ tự nhiên, lõi chuyển động v3, hồ sơ nộp bài | `66bfe53` (09/12), lõi v3 + tài liệu (12/12) |

---

## Tuần 1 · 17/11 – 23/11/2026 — Dữ liệu và nhận diện

**Mục tiêu:** có bộ nhận diện chạy được trên video giao thông Việt Nam.

**Đã làm**
- Thu thập 4 đoạn video camera hành trình 60 giây (Hà Nội ×3, TP.HCM ×1).
- Trích 602 khung hình, tự gán nhãn bằng YOLO11l (teacher, 960 px), tách train/val theo thời gian (530 / 72).
- Tinh chỉnh YOLO11s 26 epoch ở 800 px: mAP50 **73,6%**, mAP50-95 53,0%, precision 75,5%, recall 51,6%. AP50 theo lớp: người 0,93, xe đạp 0,99, ô tô 0,91, xe máy 0,83, xe buýt 0,83, xe tải 0,28, đèn giao thông 0,37.
- `processor.py`: ensemble YOLO11s + YOLO11l mỗi 3 khung, ByteTrack, tầm, TTC, cờ tạt đầu.

**Khó khăn:** nhãn do mô hình sinh nên mAP chỉ đo mức khớp với teacher; lớp xe tải và đèn giao thông yếu vì ít mẫu.

**Kế hoạch tuần sau:** chọn đề tài chính thức, dựng giao diện xem kết quả.

**Thành viên phụ trách:** _(điền)_

---

## Tuần 2 · 24/11 – 30/11/2026 — Chọn đề tài và giao diện kỹ sư

**Mục tiêu:** chốt đề tài và có giao diện phục vụ kiểm tra nhãn.

**Đã làm**
- 26/11: chọn đề tài **N3-09B “Xuất cảnh thật thành kịch bản mô phỏng”**: tính ứng dụng cao cho kiểm thử ADAS, độ khó cao, demo trực quan.
- Chụp mốc baseline của dự án (`6596329`).
- Giao diện HMI tối, bản đồ vệ tinh, chế độ kỹ sư với Rerun, xuất nhãn QA mức L2 (`7399efb`).

**Rủi ro đã xác định:** không có bản đồ OpenDRIVE cho video thật, nên phải tự sinh `.xodr` từ quỹ đạo ego.

**Kế hoạch tuần sau:** dựng cảnh 3D từ nhãn, xuất OpenSCENARIO.

**Thành viên phụ trách:** _(điền)_

---

## Tuần 3 · 01/12 – 07/12/2026 — Cảnh 3D, OpenSCENARIO và LLM

**Mục tiêu:** chuỗi đầu-cuối video → 3D → `.xosc` đã kiểm định.

**Đã làm**
- 02/12: đổi tên sản phẩm thành **Vin-Real2Scenario**, dự án Vercel `vin-real2scenario`.
- 03/12: studio 3D mượt, tập trung làn ego + làn phải, giao diện sáng màu cobalt (`b7371cd`).
- 05/12: bộ xuất `real2osc.py` (OpenDRIVE 1.6 + OpenSCENARIO 1.2), LLM đạo diễn biến thể chỉ trả JSON, kiểm XSD + esmini (`2c74267`); viết lại trang Mô hình và Kiến trúc (`598d578`); trình xem `.xosc` 3D kéo thả (`e04d0b0`).
- Kết quả đo: ADE phát lại 21,5–33,5 cm → **1,8–2,2 cm**; kịch bản hợp lệ 39% → **85%** (350/413); 55 tình huống Suýt va chạm hợp lệ do LLM đạo diễn.
- 06/12: sửa lỗi từ báo cáo kiểm thử demo: dựng 3D, bố cục điện thoại, HUD và phát lại (`26db3ee`, `0b5f2ad`, `c0d4cc2`).

**Sự cố và bài học:** 06/12 một lần triển khai Vercel từ thư mục thiếu `video.mp4` (tệp bị `.gitignore`) làm site mất video; đã khôi phục bằng `vercel promote` bản trước. Từ đó, trước mỗi lần triển khai đều kiểm tra video có trong `deploy/media` và sau triển khai kiểm tra `video.mp4` trả 200/206.

**Kế hoạch tuần sau:** tạo kịch bản từ ngôn ngữ tự nhiên; nâng độ hợp lý của cảnh 3D.

**Thành viên phụ trách:** _(điền)_

---

## Tuần 4 · 08/12 – 14/12/2026 — Ngôn ngữ tự nhiên, lõi chuyển động v3, nộp bài

**Mục tiêu:** hoàn thiện demo đối chiếu được với video và hồ sơ nộp bài.

**Đã làm**
- 09/12: studio tạo kịch bản từ ngôn ngữ tự nhiên (tiếng Việt có/không dấu, tiếng Anh) → 3D → `.xosc/.xodr/.json` + XSD + esmini; đồng hồ phát lại 60 Hz neo theo `requestVideoFrameCallback`; sửa lỗi QA; báo cáo kỹ thuật (`66bfe53`).
- 12/12: video demo 2:36 có lồng tiếng và phụ đề.
- 12/12: viết lại **lõi chuyển động v3** sau góp ý về xe vô lý, giật, lệch video:
  - tự hiệu chỉnh camera, Kalman/RTS trong toạ độ Frenet, ràng buộc theo tia camera, tách chồng lấn, mờ dần;
  - Vành đai 2: dải phân cách bê tông, làn xe máy riêng, không còn “người đi bộ”;
  - hanoi_city: sửa cấu hình làn và vị trí ngã tư.
  - Kết quả: chồng xe 18–27% → **≤ 0,25%** thời gian, xe hiện đột ngột 27–39 → **0**, p99 gia tốc 428–1 272 → **~14 m/s²**, sai số chiếu lên video 35–103 px → **4–12 px**.
- Bộ kiểm thử mới: kiểm hợp lý 60 Hz (`tools/qa-motion.cjs`), kiểm khớp video bằng chiếu ngược; cả 4 bộ kiểm thử đạt.
- Tài liệu nộp bài: README, kiến trúc, đặc tả & thiết kế, kiểm thử, nhật ký tuần, slides, thumbnail.

**Kế hoạch tiếp theo:** tập kiểm định nhận diện do người gán (200–300 khung, CVAT); adapter nuScenes; chạy vòng kín với CARLA.

**Thành viên phụ trách:** _(điền)_
