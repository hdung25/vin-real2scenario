# Tài liệu đặc tả & thiết kế — Vin-Real2Scenario

**Đề tài:** N3-09B — Xuất cảnh thật thành kịch bản mô phỏng · **Đội:** A-013 · SUNDAYs (AI20K Build Phase · Cohort 5)
**Phiên bản tài liệu:** 12/12/2026 · Kiến trúc tổng thể: [ARCHITECTURE.md](ARCHITECTURE.md) · Kiểm thử: [TESTING.md](TESTING.md)

## 1. Bài toán

Để kiểm thử hệ thống hỗ trợ lái (ADAS) và xe tự lái, kỹ sư cần các **kịch bản tình huống nguy hiểm** (tạt đầu, phanh gấp, người đi bộ băng ngang). Ghi lại tình huống đó ngoài đời thật rất tốn kém: phải lái hàng nghìn km và quay hàng trăm giờ video mới gặp được vài khoảnh khắc. Thêm vào đó, giao thông Việt Nam (xe máy dày đặc, làn hỗn hợp) khác xa các bộ dữ liệu nước ngoài.

**Mục tiêu:** từ **một video camera hành trình** (hoặc **một câu mô tả**), tự động tạo ra:
1. Cảnh 3D tái dựng, đồng bộ và đối chiếu được với video gốc.
2. Kịch bản chuẩn **ASAM OpenSCENARIO 1.2** (`.xosc`) và đường **OpenDRIVE 1.6** (`.xodr`) chạy được trong trình mô phỏng.
3. Các **biến thể** có kiểm soát mức nguy hiểm (An toàn → Nguy hiểm nhẹ → Suýt va chạm), đã được kiểm định tự động.

## 2. Người dùng và tình huống sử dụng

| Người dùng | Tình huống | Trang |
|---|---|---|
| Kỹ sư kiểm thử ADAS | Xem lại video, đối chiếu cảnh 3D, xuất `.xosc` của đúng tình huống đã xảy ra | Mô phỏng `#/driver`, Kịch bản `#/scenario` |
| Kỹ sư kịch bản | Sinh biến thể nguy hiểm hơn từ một cảnh thật, có bằng chứng đo được | Kịch bản & LLM `#/scenario` |
| Người không chuyên | Gõ “xe máy tạt đầu ở 40 km/h” → xem mô phỏng 3D → tải `.xosc` | Tạo từ ngôn ngữ `#/nl-scenario` |
| Người gán nhãn / QA dữ liệu | Duyệt nhãn 2D, bước từng khung, xuất YOLO/CVAT, mở Rerun | Nhãn & Rerun `#/engineer`, `#/rerun` |
| Người dùng cục bộ | Tải video mới lên để nhận diện và dựng cảnh | Dữ liệu `#/library` |

## 3. Yêu cầu chức năng

| Mã | Yêu cầu | Trạng thái |
|---|---|---|
| FR-01 | Nhận diện 7 lớp đối tượng giao thông VN (người, xe đạp, ô tô, xe máy, xe buýt, xe tải, đèn giao thông) và giữ ID qua các khung | Đã có |
| FR-02 | Ước lượng tầm, tốc độ, TTC, cờ tạt đầu và làn cho từng đối tượng | Đã có |
| FR-03 | Dựng cảnh 3D đồng bộ với video: vị trí, hướng, kích thước, làn đường, dải phân cách, ngã tư | Đã có (lõi v3) |
| FR-04 | 4 góc camera 3D: phối cảnh, 360°, từ trên, buồng lái (khớp camera thật) và chế độ Camera 2D | Đã có |
| FR-05 | Bộ lọc tập trung: làn ego + làn bên phải (hoặc làn xe máy sau dải phân cách), giữ xe có nguy cơ tạt đầu | Đã có |
| FR-06 | Xuất `.xodr` + `.xosc` từ cảnh thật; sinh biến thể đổi tốc độ, tạt đầu, xe trước phanh gấp, người đi bộ | Đã có |
| FR-07 | LLM đạo diễn chọn tác nhân và tham số theo thang 3 bậc, có phản hồi đo được | Đã có |
| FR-08 | Tạo kịch bản từ câu tiếng Việt (có/không dấu) và tiếng Anh, chỉnh tham số, xem 3D, xuất `.xosc/.xodr/.json` | Đã có |
| FR-09 | Kiểm định XSD ASAM và chạy headless esmini, báo ADE/FDE, TTC, phanh cần | Đã có (bản cục bộ) |
| FR-10 | Xuất Rerun `.rrd` và `compare.rrd` (nhãn / esmini / biến thể) | Đã có |
| FR-11 | Duyệt nhãn 2D, bước ±1 khung, BEV, xuất YOLO/CVAT/JSON | Đã có |
| FR-12 | Tải video mới lên (≤ 500 MB) và dựng cảnh 3D tự động | Đã có (bản cục bộ) |

## 4. Yêu cầu phi chức năng (có chỉ tiêu đo được)

| Mã | Yêu cầu | Chỉ tiêu | Kết quả hiện tại |
|---|---|---|---|
| NFR-01 | Khớp với video | Trung vị sai số chiếu hộp ô tô < 10 px ngang, < 12 px dọc | 4–8 px ngang, 3–5 px dọc |
| NFR-02 | Không chồng xe | Thời gian có cặp xe chồng nhau > 0,15 m: < 0,5% | 0–0,25% |
| NFR-03 | Không hiện/biến mất đột ngột | 0 xe xuất hiện hoặc biến mất khi còn rõ (độ mờ > 0,5) trong 30 m | 0 |
| NFR-04 | Mượt | p99 gia tốc mẫu 60 Hz < 20 m/s² | 13–14 m/s² |
| NFR-05 | Hợp lý về lớp | 0 “người đi bộ” chạy > 3 m/s; Vành đai 2 không có người đi bộ | 0 |
| NFR-06 | Hiệu năng | Cập nhật 3D < 4 ms/khung, ≤ 26 đối tượng vẽ | ~1,8 ms/khung |
| NFR-07 | Trung thực phát lại kịch bản | ADE esmini ≤ 5 cm | 1,8–2,2 cm |
| NFR-08 | Hợp lệ | 100% tệp xuất qua XSD và chạy được esmini | 100% |
| NFR-09 | Khả dụng | Bản tĩnh chạy không cần máy chủ, mở trên điện thoại 390×844 | Đạt |
| NFR-10 | An toàn | Kiểm `vid` chống path traversal; upload theo chunk ≤ 500 MB; không lộ API key ra trình duyệt | Đạt |

## 5. Thiết kế thuật toán tái dựng 3D (`motion.js` v3)

Camera đơn không đo được chiều sâu trực tiếp, nên mỗi bước đều dựa trên ràng buộc hình học có thể kiểm chứng lại bằng cách chiếu ngược lên video.

### 5.1. Tự hiệu chỉnh camera
- **Đường chân trời và chiều cao camera:** với ô tô nhìn từ phía sau, bề rộng ảnh tỉ lệ với khoảng cách từ đáy hộp tới đường chân trời: `w_px = a·(v − v_h)`. Hồi quy bền vững (IRLS Tukey) cho `v_h` và `h = 1,82 / a` (bề rộng ô tô trung bình 1,82 m). Phương pháp theo Hoiem và cộng sự, *Putting Objects in Perspective*.
- **Cột điểm tụ:** mỗi track đi thẳng vạch một đường `u = u₀ + k·(v − v_h)`; trung vị `u₀` của các track là cột điểm tụ.
- **Tiêu cự:** HFOV 72°, `f = W / (2·tan 36°)`.
- Có thể ghi đè bằng giá trị đã rà soát trong `road-profiles.json` (ví dụ Vành đai 2: điểm tụ (0,57; 0,655), cao 1,25 m).

### 5.2. Đo tầm
Hợp nhất bốn tín hiệu bằng nghịch đảo phương sai: điểm tiếp đất, nóc hộp, bề rộng và chiều cao theo kích thước mẫu từng lớp. Có mô hình riêng cho người lái xe máy (hộp gồm cả người) và cho xe bị dải phân cách che phần dưới.

### 5.3. Vệ sinh track
- Lớp của track lấy theo **bỏ phiếu có trọng số** độ tin cậy × diện tích, không đổi lớp theo từng khung.
- **Luật đường:** trên tuyến không có người đi bộ (Vành đai 2), “người” được gán lại thành người lái xe máy.
- Bỏ hộp người lái nằm trong hộp xe máy, bỏ hộp trùng (IoU / chứa nhau), nối các track bị đứt, lọc track ma, đổi lớp theo tốc độ (người đi bộ không chạy 49 km/h).

### 5.4. Làm mượt
Bộ lọc Kalman + làm mượt **Rauch–Tung–Striebel** trong toạ độ **Frenet** của tuyến đường: theo dọc đường dùng mô hình gia tốc hằng, theo ngang dùng vận tốc hằng. Nhiễu quá trình riêng cho từng lớp. Khi đo lệch quá xa (khoảng cách Mahalanobis² > 9), tăng phương sai đo thay vì bị kéo lệch. Vận tốc ban đầu lấy bằng tốc độ ego. Kết thúc bằng một lượt RTS đánh bóng động học.

### 5.5. Ràng buộc hợp lý
- **Vùng của track** (quyết định một lần cho cả track): trên đường / làn xe máy sau dải phân cách / ngoài đường. Track cắt ngang đường hoặc đi qua miệng ngã tư không bị ghim vào làn.
- **Ràng buộc theo tia camera (MAP):** khi vật thể rơi ra ngoài làn hợp lệ, chỉ đổi tầm dọc theo tia camera `Z' = (Z/σZ² + μk/σp²)/(1/σZ² + k²/σp²)`, nên vật thể vẫn chiếu đúng lên hộp trong video. Xe đỗ lấn vỉa hè được phép thò ra mép đường tối đa 40% bề rộng.
- **Tách chồng lấn:** mỗi cặp xe giữ cố định trục tách (dọc hay ngang) và thứ tự trước/sau, tính từ trung bình cả đoạn chung. Hiệu chỉnh được làm mượt Gauss rồi lặp tới khi chồng < 2 cm. Xe ego là vật cản cố định.
- **Ngoại suy và mờ dần:** track được kéo dài 2 s trước và 1,5 s sau bằng vận tốc trung vị (không chạy lùi trên đường một chiều), mờ dần trong 0,5 s, cắt bỏ nếu va vào xe khác. Hai đoạn cùng ID chia đôi khoảng trống nên không bao giờ hiện hai bản cùng lúc.

### 5.6. Phát lại
Nội suy Hermite bậc ba với tiếp tuyến Catmull–Rom (liên tục C1) trên mẫu dày theo khung; đồng hồ 60 Hz neo theo `requestVideoFrameCallback`. Mô hình xe được nhân bản từ mẫu dùng chung theo lớp, mỗi xe có vật liệu riêng để mờ dần. Camera buồng lái dùng đúng chiều cao, góc lệch và góc ngẩng đã hiệu chỉnh.

## 6. Thiết kế kịch bản OpenSCENARIO

Tóm tắt; chi tiết định nghĩa chỉ số ở [scenarios.md](scenarios.md).
- **Đường:** một tuyến OpenDRIVE dựng theo quỹ đạo ego, số làn và độ rộng theo profile.
- **Tác nhân:** mỗi track hợp lệ thành một `Entity`, quỹ đạo `FollowTrajectoryAction` lấy mẫu 30 Hz (sai số phát lại ≤ 5 cm).
- **Biến thể:** `speed_gap`, `cut_in`, `lead_brake` (`brake_decel`, `time_offset_s`, `speed_drop`), `pedestrian_cross`. Bậc mức độ theo TTC nhỏ nhất đo open-loop: Suýt va chạm 0,5–1,5 s; Nguy hiểm nhẹ 1,5–3 s; An toàn ≥ 3 s.
- **Cổng hợp lệ:** XSD → ngữ nghĩa → không chồng lấn ban đầu → động học trong giới hạn lớp → nằm trên đường → tránh được (phanh cần ≤ 8 m/s²) → esmini chạy không lỗi.
- **LLM:** nhận số đo của cảnh (tác nhân then chốt xếp hạng theo TTC/khoảng cách), trả JSON kế hoạch. Code kiểm tra, đo lại và phản hồi tối đa 3 vòng; ghi provenance (model, độ trễ).

## 7. Thiết kế giao diện

| Nhóm | Thành phần chính |
|---|---|
| Mô phỏng | Khung 3D + video gốc cạnh nhau; HUD tốc độ và cảnh báo; 4 góc camera; lớp hiển thị (mặt đường, quỹ đạo, vector, nhãn ±m, video gốc); thanh thời gian có mốc sự kiện |
| Nhãn & Rerun | Hộp 2D có nhãn khoảng cách, bảng telemetry, BEV, bước ±1 khung, trình xem Rerun nhúng |
| Kịch bản | Bảng benchmark phát lại, thang 3 bậc của biến thể, xem `.xosc` 3D (kéo thả tệp), studio ngôn ngữ tự nhiên 2 cột |
| Dữ liệu | Thư viện video, upload, thẻ chỉ số mô hình, trang kiến trúc |

Tông sáng, màu nhấn cobalt, logo VinFast; bố cục điện thoại riêng cho trang Mô phỏng và Camera 2D.

## 8. API (bản cục bộ)

| Phương thức | Đường dẫn | Chức năng |
|---|---|---|
| GET | `/api/videos` | Danh sách video |
| GET | `/api/videos/{vid}` · `/frames` · `/world3d` | Siêu dữ liệu, kết quả theo khung, dữ liệu 3D |
| POST | `/api/upload` | Tải video lên và xử lý |
| DELETE | `/api/videos/{vid}` | Xoá video người dùng |
| GET | `/api/scenario/capabilities` | esmini/XSD/LLM có sẵn không |
| POST | `/api/scenario/generate` | Sinh kịch bản từ ngôn ngữ tự nhiên |
| POST | `/api/scenario/validate` | Kiểm định XSD + esmini |
| POST | `/api/videos/{vid}/scenarios/llm` | Vòng LLM đạo diễn biến thể |
| GET | `/api/model` | Chỉ số mô hình nhận diện |

## 9. Cấu hình đường (`data/road-profiles.json`)

| Trường | Ý nghĩa |
|---|---|
| `lane_count`, `ego_lane_index`, `lane_width_m`, `left_clearance_m` | Hình học làn; làn ego đếm từ trái sang |
| `camera.vp_x`, `camera.horizon`, `camera.height_m`, `camera.lateral_offset_m` | Ghi đè hiệu chỉnh camera đã rà soát |
| `barrier`, `bike_lane`, `median_railing` | Dải phân cách cứng, làn xe máy, lan can giữa |
| `pedestrians`, `crossings` | Tuyến có người đi bộ / có xe cắt ngang không |
| `junctions[]` | Ngã tư: `station_m` (tính từ tư thế VO đầu tiên), `sides`, `width_m` |

Cấu hình hiện tại: **hanoi_street** (ego làn trái sát dải cây), **hanoi_city** (4 làn, ego làn thứ 2, ngã tư ở 16 s), **ring_road / Vành đai 2** (3 làn ô tô, ego làn phải sát gờ bê tông, làn xe máy riêng có lan can, không có người đi bộ).

## 10. Tối ưu triển khai & Khả năng mở rộng

- **Độ phủ đa nguồn (nuScenes & Dashcam VN):** Hỗ trợ song song pipeline trích xuất quỹ đạo từ bộ chuẩn **nuScenes-mini** (kèm kiểm thử vòng kín IDM-ACC/FCW/AEB) và pipeline **camera hành trình giao thông Việt Nam** (tự hiệu chỉnh hình học + đối chiếu chiếu ngược 4–12 px).
- **Vận hành linh hoạt (Online & Local):** Bản tĩnh trên Vercel chạy 100% trên trình duyệt cho trải nghiệm tức thì (mô phỏng 3D 60 Hz, tạo kịch bản ngôn ngữ tự nhiên, xuất `.xosc/.xodr`); bản cục bộ mở rộng thêm upload video YOLO11, LLM API và kiểm định esmini trực tiếp.
- **Định hướng nâng cấp:** Tích hợp **Depth-Anything-V2** cho ước lượng độ sâu tầm xa, kết nối co-simulation vòng kín với **CARLA / Autoware Universe**, và mở rộng bộ biến thể đặc thù giao thông đô thị Việt Nam.
