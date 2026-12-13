# Vin-Real2Scenario: label trước, dựng mô phỏng sau

Pipeline đang chạy: `frames.json` (hộp/ID nhận diện) → `motion.js` (gán nhãn hình học và quỹ đạo) → `scene_labels.json` (nhãn lưu lại) → Studio 3D và bản ghi Rerun. Renderer đọc nhãn đã lưu; không tự ép mọi xe quay cùng hướng ego. Model YOLO gốc chưa thay đổi.

## Nguồn hình học

Xe con và xe chủ dùng GLB có hình học chi tiết, không dùng thân xe tạo từ hộp hoặc loft thủ công. Asset “2024 Tesla Model 3”, tác giả **RBLXSupercars**, CC BY 4.0, được lấy qua [DashSplat](https://github.com/R44VC0RP/dashsplat). Revision, nguồn gốc và SHA256 nằm trong `frontend/models/provenance.json`; ghi công cũng hiển thị ở `credits.html`. Thay đổi: giải nén, dequantize, giản lược thành hai LOD, bỏ texture, dùng vật liệu trung tính và đổi hệ trục. Đây là mesh đại diện lớp ô tô, không suy ra xe thật thuộc hãng Tesla.

[Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) đọc GLB. Asset được tải một lần, các xe dùng chung geometry/material. Xe máy, người đi bộ và xe buýt/tải ở Studio vẫn là hình học giản lược. Trong Rerun, các lớp ngoài ô tô dùng điểm có ID để kiểm tra dữ liệu.

## Nhãn 2D và hiệu chỉnh

Đầu vào giữ nguyên hộp 2D, class, confidence, ID, lane và cut-in của bộ nhận diện. Mỗi đoạn track có kích thước W/H/L ổn định, suy từ trung vị kích thước ảnh và prior từng lớp, kết hợp tự hiệu chỉnh camera (Hoiem IRLS) và HFOV 72° trong lõi chuyển động v3.

Các hộp đủ lớn và có silhouette nhìn ngang được dùng để tránh lỗi lấy chiều dài xe làm chiều rộng trong ước lượng độ sâu. Các hộp quá nhỏ không được dùng để quyết định hướng ngang. Không clamp xe vào tâm làn và không cộng thêm chiều dài ego vào mọi khoảng cách.

Hướng xe kết hợp silhouette và vận tốc ngang của track trong hệ tọa độ thế giới. Xe đứng yên hoặc video không cung cấp đủ tín hiệu có thể không xác định được hướng thật. Các ca đã xem hình gốc có thể sửa bằng `data/scene-reviews.json`, gồm video, ID, khoảng frame và góc tương đối với ego. File này được áp dụng trước khi xuất nhãn và RRD, vì vậy sửa nhãn chỉ có một nguồn.

Đã kiểm tra trực quan có mục tiêu trên các ca tiêu biểu: xe đỏ #100 ở `hanoi_city`, frame 491 / 16,37 s, cắt ngang từ trái sang phải; xe trắng #273 ở `hanoi_street`, mốc 19,17 s và các khung lân cận, quay đầu về phía phải ảnh (đã lưu hiệu chỉnh hướng). Toàn bộ cảnh 3D được đối chiếu tự động bằng phép chiếu ngược lên video gốc (sai số trung vị 4–12 px).

## Nội suy

Tách đoạn nếu mất ID quá 0,35 s. Trong mỗi đoạn, lọc trung vị 5 mẫu rồi fit tuyến tính có trọng số trên cửa sổ đối xứng khoảng 0,4 s để giảm nhiễu. Nội suy Hermite đơn điệu (PCHIP) giữa các timestamp, lấy tangent trung bình điều hòa khi hai secant cùng dấu; đổi dấu thì tangent bằng 0. Giá trị nội suy bị chặn trong khoảng hai endpoint để tránh overshoot. Góc yaw đi theo cung ngắn nhất.

Mọi vị trí được lấy theo `video.currentTime × fps`, không phụ thuộc số lần requestAnimationFrame và không có độ trễ tích lũy từ lerp qua từng lần render. Tua đi rồi quay về cùng timestamp phải cho cùng kết quả. Không kéo dài quỹ đạo qua khoảng mất nhận diện dài.

## Làn và bộ lọc

Làn hiện tại dùng vạch đứt rõ hơn và đường biên có độ rộng thật. Hình học đường vẫn là hành lang tham chiếu dựng từ odometry, **chưa phải lane segmentation hoặc bản đồ giao lộ đo đạc**. Bộ lọc mặc định bỏ xe chạy song song ngoài làn, giữ vật cản trong hành lang và xe nhìn ngang đang tiếp cận/cắt qua hành lang. Có thể tắt lọc để QA toàn cảnh.

## Chạy lại và kiểm tra Rerun

[Rerun](https://github.com/rerun-io/rerun) chứa video H.264, hộp/ID 2D, mesh ô tô với pose/scale, vạch đường và telemetry trên timeline `video_time`. Mặc định Rerun hiển thị theo hệ tọa độ ego để xe chủ luôn nằm trong góc nhìn; dữ liệu gốc vẫn lưu pose thế giới. Studio và Rerun dùng cùng nhãn; Rerun có thanh phát riêng. Tính năng cũ “Rerun JSON” chỉ là snapshot debug; tab Rerun mới đọc bản ghi `.rrd` thật. Viewer và SDK được pin 0.28.2.

```powershell
python -m venv .rerun-venv
.rerun-venv/Scripts/python.exe -m pip install -r backend/requirements-rerun.txt
.rerun-venv/Scripts/python.exe backend/export_rerun.py
.venv/Scripts/python.exe backend/build_static.py --ui-only
.rerun-venv/Scripts/rerun.exe --serve-web --web-viewer-port 9090 --port 9876 --bind 127.0.0.1 deploy/media/hanoi_city/recording.rrd
```

Mở `http://127.0.0.1:9090/?url=rerun%2Bhttp%3A%2F%2F127.0.0.1%3A9876%2Fproxy`. Tab Rerun trên bản Vercel dùng [Viewer nhúng](https://rerun.io/docs/viewer/integrations/embed-web) đọc file RRD có CORS. Vercel không chạy Python; cần sinh các bản ghi trước khi deploy.

Để tái tạo mesh: `npm install --prefix tools`, rồi `node tools/prepare-assets.cjs`. Script tải đúng revision và kiểm SHA256; không chạy toàn bộ pipeline DashSplat.

```powershell
node tests/motion.test.cjs
# Cần Playwright/Chrome và server ứng dụng để chạy browser-smoke.cjs.
```

Môi trường kiểm tra hiện tại bị lỗi surface ở bản Rerun native (Vulkan/OpenGL). Rerun Web Viewer chạy được qua trình duyệt, đã đọc bản ghi và hiển thị video/mesh/telemetry. Không nên coi lỗi driver native là kết quả kiểm định của dữ liệu.

## Phạm vi & Chuẩn kỹ thuật

Phong cách hiển thị tham khảo giao diện xe tự lái hiện đại; toàn bộ mã nguồn triển khai mở bằng **Three.js**, **glTF/GLB** và **Rerun**. Kết hợp cùng lõi chuyển động v3 (tự hiệu chỉnh camera, Kalman/RTS Frenet, ràng buộc theo tia camera) và hệ thống kiểm định **ASAM OpenSCENARIO 1.2 + esmini**, toàn bộ luồng từ nhãn 2D → cảnh 3D → bản ghi Rerun → kịch bản mô phỏng vận hành đồng bộ từ một nguồn dữ liệu thống nhất (`scene_labels.json`).

## Điều chỉnh bố cục và vị trí làn

Live Telemetry đã được thay bằng khung video gốc lớn, có nút phóng toàn màn hình và tùy chọn nhãn 2D. Favicon dùng ảnh VinFast do người dùng cung cấp. `data/road-profiles.json` xác định số làn/vị trí ego theo từng demo; `hanoi_street` có lề trái cách tâm ego khoảng 1,6 m và các làn còn lại nằm bên phải. Đây là hiệu chỉnh theo quan sát, không phải hình học đường đã đo. Cả Studio và Rerun dùng cùng profile.

Đối với xe bên phải bị cắt ở mép ảnh, không dùng hộp đó để suy silhouette nhìn ngang. Ổn định trạng thái hiển thị theo thời gian video và không giữ một bản mesh đứng yên sau khi track biến mất. Ca SUV #3 ở hanoi_street, frame 240–390: bước sai phân bậc hai lớn nhất của tọa độ tương đối giảm từ khoảng 0,0712 m xuống 0,0308 m sau xử lý. Chỉ số này đo độ giật của quỹ đạo hiển thị, không xác nhận độ chính xác vị trí thật.

## Đồng bộ xe, làn và giao lộ

Hiệu chỉnh 19 giây áp vào đúng track #273 (xe trắng trong ảnh), thay cho bản hiệu chỉnh nhầm track #302 trước đó. Xe trong làn được fit có giới hạn theo bề rộng làn và kích thước xe, không dồn mọi xe về tim đường. Vị trí dọc/ngang được dựng theo hệ Frenet của cùng tuyến đường, dùng hành lang ảnh động để ước lượng độ lệch ngang. Heading xe đi cùng chiều bám tiếp tuyến đường tại vị trí xe; xe #273 có nhãn hướng đã xem video gốc.

Studio và Rerun dùng chung một hàm đổi hệ trục cho cả ego và road; tránh việc đường bị phản chiếu khác hướng xe. Dải trước xe lấy mẫu trực tiếp trên tim làn của road path, có bề rộng nằm trong làn và giới hạn chiều dài theo vật cản phía trước, thay cho uốn riêng bằng góc đánh lái. Kiểm tra đường cong và mép dải được chạy xuyên suốt cả 3 video đang hoạt động.

Có nhánh đường tham chiếu tại giao lộ đã xem trong hanoi_street (~19 giây) và hanoi_city (~16 giây). Biên đường được mở tại miệng nhánh, có vạch phân hướng nhánh. Vị trí, bề rộng và hình học giao lộ là hiệu chỉnh minh họa theo video, chưa phải bản đồ HD đo thực. Biển báo/cột tín hiệu tổng hợp đã bỏ khỏi cảnh 3D.

saigon_rush đã bị loại khỏi danh mục, API chọn video và gói triển khai vì nguồn quay không phù hợp camera ô tô; các dữ liệu nguồn cục bộ phục vụ lịch sử huấn luyện không bị xóa.
