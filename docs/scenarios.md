# Xuất cảnh thật thành kịch bản OpenSCENARIO (N3-09B)

Nhãn Rerun (`world3d.json`) → quỹ đạo → `.xosc` (OpenSCENARIO 1.2) + `.xodr` (OpenDRIVE 1.6) → kiểm XSD ASAM → phát lại headless trong esmini → đo sai số thật. LLM (Gemini) chỉ lập **kế hoạch biến thể dạng JSON** trong một vòng lặp tự sửa; XML luôn do code sinh. Kết quả được đặt chồng trong Rerun.

## Cài công cụ (một lần, ngoài Git)

```
tools/sim/esmini/esmini/bin/esmini.exe     esmini v3.12.1, esmini-bin_Windows.zip (github.com/esmini/esmini/releases)
tools/sim/xsd/OpenSCENARIOv1.2.xsd         ASAM OpenSCENARIO 1.2 schema
tools/sim/xsd/OpenDRIVE_1.6/*.xsd          ASAM OpenDRIVE 1.6 schema (opendrive_16_core.xsd + includes)
```

Code tìm công cụ theo thứ tự `VIN_SIM_DIR`, `<repo>/tools/sim`, `D:/detected/tools/sim`. Python cần `lxml` và `google-genai` trong `.venv`.
Bản ghi so sánh Rerun cần môi trường riêng (không đụng `.venv`): `py -3.11 -m venv .rerun-venv` rồi `.rerun-venv\Scripts\python -m pip install -r backend\requirements-rerun.txt` (rerun-sdk 0.28.2). Không có môi trường này thì vẫn ghi `compare.json`, chỉ bỏ qua `compare.rrd`.
Khoá Gemini: biến môi trường `GEMINI_API_KEY` hoặc file `~/.vin-real2scenario/gemini.env` (`GEMINI_API_KEY=...`). Không lưu khoá trong repo. Không có khoá thì planner dự phòng theo luật chạy với cùng schema JSON và ghi rõ lý do trong báo cáo.
Gói miễn phí giới hạn **20 yêu cầu/ngày/model**. Chuỗi model mặc định `gemini-3.5-flash → gemini-3.5-flash-lite` (`VIN_GEMINI_MODELS`): hết quota ngày thì chuyển ngay model kế tiếp, mỗi vòng ghi lại model thật đã chạy. Khi xuất hàng loạt nên đặt `VIN_GEMINI_MODELS=gemini-3.5-flash-lite` để dành quota `flash` cho demo trực tiếp.

## Chạy

```powershell
$env:VIN_GEMINI_MODELS='gemini-3.5-flash-lite'; .venv\Scripts\python.exe backend\export_scenarios.py   # cả 3 video, có Gemini
.venv\Scripts\python.exe backend\export_scenarios.py hanoi_street --no-llm
.venv\Scripts\python.exe -m unittest tests\test_real2osc.py -v      # 17 kiểm thử hồi quy
tools\sim\esmini\esmini\bin\esmini.exe --window 60 60 1280 720 --osc storage\videos\hanoi_street\scenarios\replay.xosc
```

Kết quả ở `storage/videos/<id>/scenarios/` (bản sao ở `deploy/media/<id>/scenarios/`), xem trên trang **Kịch bản OSC** (`#/scenario/<id>`). Khi chạy server, thẻ **Đạo diễn tình huống hiếm** gửi `POST /api/videos/<id>/scenarios/llm` (`{request}` hoặc `{preset}`) để chạy vòng lặp trực tiếp và sinh file `live*` (không đưa vào bản tĩnh).

| File | Nội dung |
|---|---|
| `<id>.xodr` | Đường một tuyến theo quỹ đạo ego, lane ego ở giữa + làn phải |
| `replay.xosc` | Phát lại cảnh thật: đỉnh Polyline giản lược SED ≤ 5 cm (pilot) |
| `replay_baseline_1hz.xosc` | Baseline: khung khoá đều 1 Hz |
| `variant_NN_<họ>.xosc` | 2 biến thể hợp lệ nguy hiểm nhất mỗi họ |
| `speedgap_template.xosc` + `speedgap_distribution.xosc` | Họ speed_gap dạng tham số (`$SpeedScale`, `$TimeOffset`) + ParameterValueDistribution các bộ đã kiểm |
| `agent_<preset>_<n>_<bậc>_<họ>.xosc` | Thang mức độ (An toàn → Nguy hiểm nhẹ → Suýt va chạm) từ vòng lặp LLM cho 4 preset |
| `compare.json` / `compare.rrd` | Rerun: nhãn (xanh dương) vs esmini phát lại (xanh lá) vs biến thể (cam/đỏ) + chuỗi sai số và TTC |
| `report.json` | Toàn bộ chỉ số, định nghĩa, kế hoạch LLM thô và provenance |

## 4 hướng phát triển

**A. Đạo diễn tình huống hiếm (LLM Scenario Mutator)** — `backend/scenario_agent.py`. Gõ lệnh tự nhiên hoặc chọn preset *Tự động · Critical Actor / Cut-in gắt / Phanh gấp bất ngờ / Người đi bộ băng qua muộn*. Critical Actor được xếp hạng bằng số đo trên cảnh gốc (0,5·min(1, 3/TTC) + 0,3·min(1, 1/THW) + 0,2·min(1, 5/khoảng cách)) và đưa cho LLM. Kết quả là một họ kịch bản theo thang **An toàn → Nguy hiểm nhẹ → Suýt va chạm**; mỗi bậc là một file `.xosc` (XSD + esmini) kèm lời giải thích do code viết từ số đo.

**B. Chỉ số độ hiếm & tính hợp lệ.** Ngoài ADE, có FDE và Max; cổng hợp lệ hiển thị từng kiểm tra (XSD, ngữ nghĩa, không chạm tại t = 0, động học, trên đường, có thể tránh, nạp được trong esmini) cho baseline và pilot. Chỉ số an toàn: TTC/khoảng cách/THW nhỏ nhất trước → sau cho từng bậc. Chỉ số 3: số tình huống **Suýt va chạm** hợp lệ (0,5 ≤ TTC < 1,5 s, không chạm) và tỉ lệ trúng trên số lần thử.

**C. Real → Sim → Rerun.** `export_scenarios.build_compare` ghi `compare.json`; `backend/scenario_rerun.py` (chạy trong `.rerun-venv`) dựng `compare.rrd`: 3D chồng quỹ đạo nhãn (xanh dương), esmini phát lại (xanh lá), biến thể (cam/đỏ theo bậc); biểu đồ sai số phát lại theo thời gian (pilot vs 1 Hz) và TTC của vật thể bị biến đổi (biến thể vs gốc) với vạch 1,5 s và 3 s. Bộ xuất `recording.rrd` không bị sửa.

**D. Vòng lặp tự sửa (≤ 3 vòng).** Mỗi vòng: LLM trả JSON → code sinh và kiểm → bộ đánh giá gửi lại phân bố bậc, lý do bị loại và **ranh giới tham số** đo được (cặp biến thể gần nhất nằm hai phía bậc còn thiếu + điểm 1/3, 2/3). Từ vòng 2 bộ đánh giá cũng tự thử các điểm ranh giới đó trên họ của vòng trước; chúng được ghi riêng là *điểm dò* (không tính là công của LLM). Dừng khi đủ thang hoặc hết 3 vòng; thiếu bậc nào thì báo thiếu, không bịa.

## Kiến trúc chống 3 bẫy

1. **LLM không viết XML.** Gemini trả `PlanSet` (pydantic, structured output): họ biến thể, seed, danh sách tham số, lý do hiếm. Code cắt tham số vào miền cho phép (ghi lại mọi điều chỉnh), dựng quỹ đạo, ghi `.xosc`.
2. **Chỉ số đo thật.** Mọi file được kiểm XSD ASAM, phát lại `esmini --headless --fixed_timestep 1/30 --csv_logger`, rồi so từng khung nhãn. Kiểm thử có đối chứng âm (lệch 1 s → ADE > 0,6 m) để chứng minh thước đo không “luôn nhỏ”. Mẫu tham số được kiểm bằng `--param_dist/--param_permutation` và so với bản cụ thể.
3. **Phạm vi gọn.** Không sửa bộ xuất Rerun; mô-đun mới chỉ đọc `world3d.json`.

## Định nghĩa

- **Sai số phát lại (ADE/FDE/P95/max):** khoảng cách giữa vị trí esmini phát lại và vị trí nhãn từng khung (30 Hz), trung bình theo thực thể. Đo **độ trung thực xuất + phát lại**, không đo độ đúng của nhãn so với thực tế.
- **Hợp lệ:** XSD + kiểm ngữ nghĩa + không chồng lấn ban đầu + động học vật thể trong giới hạn lớp (gia tốc, giật, tốc độ quay, không chạy lùi so với hướng) + nằm trên đường + tránh được (phanh cần ≤ 8 m/s²).
- **Phanh cần:** gia tốc hãm hằng nhỏ nhất ego phải dùng, bắt đầu 0,5 s sau khi TTC lần đầu < 3 s, để luôn giữ khoảng hở dương với vật thể đang đi theo quỹ đạo tương lai của nó (tìm bằng chia đôi; kiểm thử khớp nghiệm giải tích).
- **Mức:** *Nguy hiểm* nếu phanh cần ≥ 4 m/s² hoặc va chạm không có cảnh báo TTC; *Cao* nếu ≥ 2 m/s², va chạm open-loop tránh được, hoặc TTC < 1,5 s; còn lại *Thường*.
- **Hiếm mới:** hợp lệ, mức Nguy hiểm với vật thể bị biến đổi, và cảnh gốc không Nguy hiểm với vật thể đó.
- **Bậc (thang mức độ):** đo open-loop trên vật thể bị biến đổi: *Suýt va chạm* = 0,5 s ≤ TTC nhỏ nhất < 1,5 s và không chạm; *Nguy hiểm nhẹ* = 1,5–3 s; *An toàn* = ≥ 3 s hoặc không xung đột; *Quá mức* = chạm hoặc TTC < 0,5 s.
- **Xe trước phanh gấp:** tham số `brake_decel`, `time_offset_s`, `speed_drop` (tỉ lệ tốc độ bị mất; 1,0 = phanh tới dừng).
- **Baseline sinh:** ghép seed/họ ngẫu nhiên, tham số rộng gấp đôi miền, không lọc seed. **Pilot:** seed qua cổng chất lượng nhãn, lưới tham số trong miền.

## Kết quả hiện tại (baseline → pilot)

| Video | ADE phát lại | P95 | Kích thước | Hợp lệ | Suýt va chạm hợp lệ (số / lần thử) |
|---|---|---|---|---|---|
| hanoi_street | 21,5 cm → **1,8 cm** | 49,9 → 4,0 cm | 689 đỉnh, 191 KB (30 Hz đầy đủ: 0,05 cm, 1,5 MB) | 39/89 → **81/89** | 1/89 (1,1%) → **6**/478 (1,3%) |
| hanoi_city | 33,4 cm → **2,2 cm** | 94,4 → 4,7 cm | 1 556 đỉnh, 523 KB | 27/78 → **73/78** | 4/78 (5,1%) → **14**/182 (7,7%) |
| ring_road | 33,5 cm → **2,1 cm** | 94,4 → 4,3 cm | 1 894 đỉnh, 549 KB | 96/246 → **196/246** | 6/246 (2,4%) → **35**/462 (7,6%) |

Vòng lặp LLM (12 lượt = 3 video × 4 preset, 32 vòng gọi Gemini `gemini-3.5-flash-lite` thật, 2–5 s/vòng): **9/12** lượt có bậc Suýt va chạm, **4/12** đủ cả 3 bậc. Trong 27 bậc đã xuất, 12 đến từ giá trị LLM, 15 từ điểm dò của bộ đánh giá. Bậc còn thiếu chủ yếu là *Nguy hiểm nhẹ* của người đi bộ và *Suýt va chạm* của cut-in: hình học làm TTC nhảy thẳng từ an toàn sang chạm, nên được báo thiếu.
Mọi file đã xuất (18 + 18 + 19) đều qua XSD và chạy được trong esmini. Mẫu tham số speed_gap: 25 bộ, esmini chạy permutation khớp bản cụ thể với ADE 1,7–2,6 cm.

## Checklist hoàn thành

- [x] A · lệnh tự nhiên + 4 preset; Critical Actor xếp hạng bằng số đo; thang 3 bậc kèm lời giải thích; mỗi bậc là `.xosc` qua XSD + esmini
- [x] B · ADE/FDE/Max; cổng hợp lệ từng kiểm tra (baseline vs pilot) + nạp esmini; TTC/khoảng cách/THW trước → sau; chỉ số Suýt va chạm + tỉ lệ trúng
- [x] C · `compare.rrd`: nhãn / esmini / biến thể trên cùng khung 3D + biểu đồ sai số và TTC có vạch ngưỡng; nhúng trên trang
- [x] D · vòng lặp ≤ 3 vòng với phản hồi đo được; điểm dò tách riêng; provenance từng vòng (model, độ trễ, model bị bỏ qua vì quota)
- [x] 3 bẫy: LLM không viết XML; mọi số do code đo (có đối chứng âm); không sửa bộ xuất Rerun gốc
- [x] 17 kiểm thử hồi quy; chạy trực tiếp qua server; deploy Vercel

## Giới hạn (nói rõ khi trình bày)

- Vị trí/kích thước/hướng là ước lượng từ camera đơn, chưa có ground truth. Một số nhãn bị cờ `label_qa` “đi ngược hướng nhãn”; chúng giữ nguyên trong phép đo (max ở hanoi_city 1,40 m đến từ đó), và bị loại khỏi làm seed.
- Đánh giá nguy hiểm là open-loop: ego phát lại quỹ đạo đã ghi; “phanh cần” là ước lượng phản ứng giả định, không phải mô phỏng có điều khiển.
- Trong các cửa sổ có tương tác, tốc độ tương đối thường thấp (giao thông đô thị đông) nên đa số biến thể vẫn tránh được bằng phanh êm; số “hiếm mới” vì vậy nhỏ và là con số thật.
- Đường OpenDRIVE là một tuyến dựng theo quỹ đạo ego, không phải bản đồ HD.
- Thang mức độ đo open-loop: "Suýt va chạm" nghĩa là vật thể đi qua đường đi của ego với TTC 0,5–1,5 s mà không chạm khi ego giữ quỹ đạo thật; không phải mô phỏng ego có phản ứng.
- Rerun nhúng (app.rerun.io) không tải được file từ `localhost` do trình duyệt chặn trang công khai gọi mạng nội bộ; trên bản Vercel thì tải được. Ở máy cục bộ có thể mở `compare.rrd` bằng `rerun compare.rrd`.
- Chưa có adapter nuScenes và chưa chạy CARLA; chỉ esmini. Không tuyên bố các phần này.
