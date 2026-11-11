# 006 · Audit build và kế hoạch "Scene v2"

Trạng thái: BẢN NHÁP chờ OWNER chọn hướng (mục 4). Chưa có gì trong file này được triển khai.
Người viết: Claude Fable 5.2, ngày 2026-11-10. Người tiếp quản: Claude Sonnet (điều phối).
Căn cứ: `runs/art-005/concept/hero_concept.jpg` (concept OWNER đã duyệt), `runs/review-seat/seat6.png` (build tại `9d8f864`), `visual-office/src/layout.ts`, `specs/003`, `specs/005`, `runs/checkpoint-2026-11-10.md`.

## 1. Kết luận ngắn

Build bị kẹt ở 5/10 không phải vì thiếu đạo cụ, mà vì **bố cục gốc khác concept**. Chúng ta đang thay từng sprite trên một cái sân vuông 13×13 trống, trong khi concept là một căn phòng có vách, bục, thảm lớn và cụm bàn dày. Thay thêm sprite sẽ không qua được mốc 6 đến 7. Ngoài ra văn phòng "chán" còn vì nó chạy dữ liệu demo tĩnh: không có gì thật xảy ra trong cảnh.

Hai việc đáng làm, theo thứ tự:
1. Đổi cách dựng cảnh (mục 4, tôi đề xuất hướng A: nền vẽ liền một tấm).
2. Làm spec 005 (văn phòng chỉ xem, dữ liệu phiên thật), vì đó là thứ làm cảnh sống.

## 2. Build chưa đạt ở đâu (so với concept)

| # | Concept | Build hiện tại | Nguyên nhân gốc |
|---|---|---|---|
| 1 | Cảnh chiếm gần hết khung hình, nền tối làm phòng nổi lên | Cảnh chỉ chiếm khoảng 40% màn hình 1440×900, zoom khoảng 0,5, nền xanh nhạt | Ba panel UI (đội ngũ, nhật ký, giao việc) chiếm chỗ; chi tiết pixel bị thu nhỏ mất |
| 2 | Vách ngăn tạo 3 khu và phòng điều phối có bục, bậc thang | Một sân vuông phẳng, chỉ có 2 tường sau | `layout.ts` không có khái niệm vách hay cao độ; vách trang trí thử ở `art-009` không có chỗ đặt hợp lệ |
| 3 | Thảm lớn 4×3 đến 5×4 ô, chồng mép nhau, định hình khu | Thảm 3×2 ô, nhỏ hơn cả cụm bàn | Thảm được ép vừa cụm bàn cũ (PRESET-1) |
| 4 | Khoảng 30 vật thể, bàn đặt thành cụm 2 đến 3 | 17 vật trên 169 ô, bàn đứng lẻ | `furniture` là danh sách ô đơn; mỗi lần thêm vật phải sửa `walkableGrid` và test |
| 5 | Nắng chiếu qua cửa sổ thành vệt trên sàn, bóng rõ | Ánh sáng alpha ≤ 0,2, gần như không thấy ở zoom 0,5 | Hằng số trong `lighting.ts` bị test khoá ở mức thấp |
| 6 | Mọi nhân vật đang làm việc đều ngồi; người rảnh ngồi sofa, quầy cà phê | Chỉ 5 bàn có bản ngồi; DeepSeek và Sol rảnh đứng giữa sàn | Chưa có tư thế ngồi sofa/quầy; 3 nhân vật dùng bản ngồi tạm |
| 7 | Không có chữ nổi trong cảnh | Nhãn tên + trạng thái to, 3 biển phòng, biển điều phối | Nhãn thiết kế cho zoom lớn hơn |
| 8 | Một phong cách, một nguồn sáng | Ít nhất 4 phong cách: sàn vẽ bằng script, đạo cụ agy, bàn laptop trắng cũ (3 cái), cây thông vector, chibi đi bộ cũ | Tài sản làm theo từng đợt, mỗi đợt một nguồn |
| 9 | Có chuyện đang xảy ra | Dữ liệu demo cố định | Spec 005 chưa làm |

Ghi chú về điểm số: bản chấm 5/10 của `agy` nói "không có thảm, không có bóng" trong khi cả hai đều có. Người chấm nhìn ảnh chụp cả giao diện nên cảnh quá nhỏ. Điểm vẫn dùng được để so tương đối, nhưng từ nay phải chấm bằng **ảnh cắt riêng cảnh**, cùng khung, cùng bảng tiêu chí (mục 7).

## 3. Vấn đề của repo và quy trình

| # | Vấn đề | Hậu quả đã thấy | Cách sửa |
|---|---|---|---|
| R1 | Test khoá hằng số trình bày (tỉ lệ 1,3, bán kính 4, alpha ≤ 0,2, toạ độ nhãn) | Mỗi lần chỉnh mắt nhìn là vỡ test, phải sửa test theo; 442 dòng `layout.test.mjs` | Test chỉ giữ bất biến: đường đi liên thông, không đè vật, tài sản tồn tại, thứ tự lớp. Hằng số trình bày chuyển vào một file cấu hình, test đọc từ đó |
| R2 | Cổng "cây sạch, nếu khác thì STOP" trong hợp đồng Sol | 2 lượt Sol dừng ngay (khoảng 24.000 token mỗi lượt) | Điều phối chạy `git status --short` và dán nguyên kết quả vào hợp đồng làm trạng thái mong đợi |
| R3 | Sol không chạy được test bridge trong sandbox | Lần nào cũng báo 10 lỗi giả, tôi phải chạy lại | Hợp đồng ghi rõ lệnh test loại trừ `deepseek-bridge`, `cli`, `background-runner`; điều phối chạy đủ bộ bên ngoài |
| R4 | Server chạy bản sao ở `runs/phase3a-lab/app`, phải `cp` tay | Chụp ảnh nhầm bản cũ 1 lần | Một script `visual-office/tools/shot.sh`: đồng bộ, chụp, cắt riêng cảnh, 0 token model |
| R5 | Giao Sol cả việc đổi 1 hằng số | Mỗi lượt Sol khoảng 74.000 token | Thay đổi dưới khoảng 20 dòng, 1 file, không có logic: điều phối sửa trực tiếp. Sol chỉ nhận việc nhiều file hoặc có logic |
| R6 | Prompt `agy` kiểu "ảnh tham chiếu hai nửa, thay nhân vật" | 8 trên 10 lượt ra 0 ảnh (gọi `invoke_subagent`) | Chỉ dùng hai mẫu đã chạy tốt: vật đơn lẻ có 1 ảnh phong cách (14/15 lượt đạt), và "vẽ lại đúng ảnh này, chỉ đổi X" (3/4 lượt đạt) |
| R7 | Trạng thái nằm trong `runs/` (bị git bỏ qua) và bộ nhớ riêng của Claude | Phiên mới phải đọc checkpoint dài; agent khác không thấy | Trạng thái sống nằm trong `specs/006-scene-v2/` (có git). `runs/` chỉ giữ bằng chứng |
| R8 | Tài liệu lệch thực tế: AGENTS.md đòi ngân sách `agy` bằng số; spec 003 còn T003 đến T009 mở; `.specify/feature.json` trỏ 001 | Sonnet đọc luật sẽ hiểu sai | Một lượt dọn tài liệu (mục 6, bước 0) |
| R9 | Vách và bục được vẽ trước khi biết có chỗ đặt | 2 lượt `agy` + 2 lượt Sol không dùng được | Quy tắc: kiểm tra chỗ đặt bằng script trước, vẽ sau |

### 3b. Audit build (đo ngày 2026-11-10 tại `9d8f864`)

Đã chạy, kết quả thật:
- `python -B -m unittest discover -s tests`: 58 test, OK.
- `node --test --test-isolation=none visual-office/tests/*.test.mjs`: 92/92 đạt (ngoài sandbox).
- `vite build`: thành công, gói chính 347 kB (111 kB gzip).
- Console trình duyệt khi tải trang: không có lỗi. FPS chưa đo được (khung trình duyệt bị ẩn nên không chạy khung hình).

| # | Phát hiện | Mức | Việc nên làm |
|---|---|---|---|
| B1 | Không có `tsconfig.json`, không có bước kiểm kiểu. Vite chỉ gỡ kiểu, nên lỗi TypeScript của Sol không ai bắt | Cao | Thêm `tsc --noEmit` vào bước kiểm (cần OWNER duyệt cài `typescript`) |
| B2 | `main.ts` 748 dòng, khoảng hai phần ba là giao việc, mở CLI, chạy DeepSeek trong app. Spec 005 xoá toàn bộ phần này | Cao | Làm bước xoá của 005 trước khi đụng giao diện, để không sửa mã sắp bỏ |
| B3 | Cảnh còn vẽ bằng mã 3 loại vật cũ: `workstation()` (bàn laptop trắng), `studioProp()` (ô `swatches`), `plant()` (cây thông) | Trung bình | Hướng A bỏ hết; hướng C thay bằng sprite |
| B4 | `public/static/sprites/agents/` (212 kB) không được mã nào tải | Thấp | Xoá ở bước 7 |
| B5 | Server dev không sống qua các lượt: hôm nay tắt 2 lần mà không ai biết, có lúc chụp ảnh từ bản cũ | Trung bình | `shot.sh` tự kiểm cổng 4173, tự khởi động, tự đồng bộ rồi mới chụp |
| B6 | 20 nhánh cục bộ đã merge còn nằm đó; 1 worktree cũ ở `~/.codex/worktrees/living-office-motion` (nhánh `codex/visual-rebuild-concepts`) | Thấp | OWNER quyết định dọn; không tự xoá |
| B7 | Nhánh `codex/visual-pass-2` đi trước `origin/main` 5 commit, chưa push | Thông tin | Push và PR khi OWNER nói |
| B8 | Mã cảnh nằm trong `src/vendor/office-ai/renderer/` nhưng đã sửa nặng (OfficeScene 663 dòng). Tên "vendor" gây hiểu nhầm là mã ngoài không được đụng | Thấp | Ghi chú trong `docs/architecture.md`; không đổi tên lúc này |
| B9 | 21 chỗ tạo `Graphics`/`Sprite`/`Text` trong OfficeScene, đều lúc dựng cảnh; chưa thấy cấp phát theo khung hình | Tốt | Giữ quy tắc này trong hợp đồng Sol |

## 4. Ba hướng dựng cảnh

### Hướng A (đề xuất): nền vẽ liền một tấm + lớp động phủ lên

Dùng **một ảnh phòng trống** theo đúng concept làm nền (sàn, tường, vách, bục, thảm, nội thất tĩnh). Mã chỉ vẽ phần động lên trên: nhân vật ngồi, nhân vật đi, hơi cà phê, màn hình nhấp nháy, vệt nắng.

- Vì sao tốt: nền chính là concept, nên các dòng 2, 3, 4, 5, 8 ở bảng mục 2 được giải quyết cùng lúc. Số lượt `agy` giảm từ hàng chục xuống khoảng 2 đến 4. Mã đơn giản hơn: bỏ được `furniture`, thảm ghép ô, tường vẽ bằng mã.
- Cái phải làm thêm: đường đi dùng **đồ thị điểm mốc** đặt tay trên các lối đi của ảnh (khoảng 25 đến 35 điểm), thay cho lưới 13×13. Che khuất dùng **danh sách mảnh che** (cắt từ chính ảnh nền những vật đứng trước lối đi, vẽ đè lên nhân vật theo toạ độ y).
- Rủi ro: (1) cần ảnh phòng không có nhân vật; `agy` có thể không xoá sạch. Phương án dự phòng: OWNER dán vào Gemini web, hoặc giữ nhân vật tĩnh ở vài chỗ làm "khách". (2) Ảnh concept nghiêng khoảng 22°, không phải 2:1 chuẩn, nên không dùng lại được `isoToScreen`; đồ thị điểm mốc tránh được việc này. (3) Ảnh 1376×768 phóng to sẽ vỡ: cố định zoom tối đa quanh 1,0 đến 1,25 và bật `image-rendering: pixelated`.
- Chi phí ước tính: 2 đến 4 lượt `agy`, 3 lượt Sol, không đo được chính xác trước khi chạy pilot.

### Hướng B: giữ lưới ô, làm lại bố cục v2

Giữ cách hiện tại, viết lại `layout.ts` theo concept: lưới to hơn, thảm lớn, cụm bàn, thêm vách và bục như vật thể.
- Ưu: giữ nguyên đường đi theo ô và phần lớn mã. Nhược: cần khoảng 10 đến 15 tài sản mới (vách, bục, bàn cụm, bảng ghim, máy ATM, bàn trà), mỗi cái là một lượt `agy` và có lệch phong cách; mỗi thay đổi bố cục chạm test. Tôi ước lượng trần khoảng 6,5 đến 7 điểm, và tốn Sol nhiều nhất trong ba hướng.

### Hướng C: dừng đầu tư hình, làm 005 trước

Giữ hình như hiện tại, chỉ dọn 3 thứ rẻ (bỏ cây thông, nhãn nhỏ lại, cảnh to hơn), rồi làm 005.
- Ưu: rẻ nhất, cảnh có sự sống thật sớm nhất. Nhược: hình vẫn ở mức 5 đến 6.

### So sánh

| | A nền liền | B lưới v2 | C làm 005 trước |
|---|---|---|---|
| Khả năng vượt 8 điểm | Cao nhất | Thấp | Không |
| Lượt `agy` | 2 đến 4 | 10 đến 15 | 0 đến 1 |
| Lượt Sol | khoảng 3 | khoảng 6 đến 8 | khoảng 3 (cho 005) |
| Rủi ro chính | ảnh phòng trống, che khuất | lệch phong cách, test | hình không khá hơn |
| Mã bị bỏ | `furniture`, thảm, tường mã, nhiều test bố cục | ít | không |

Đề xuất: **A, có cổng pilot**. Nếu pilot ảnh phòng trống hỏng sau 2 cách (agy, Gemini web) thì lùi về C, không sang B.

## 5. Kiến trúc đích (hướng A)

```mermaid
flowchart TB
  subgraph Stage["Cảnh (PixiJS)"]
    BG["1 Nền: room_empty.png"]
    FX["2 Hiệu ứng nền: vệt nắng, đèn (additive)"]
    ACT["3 Lớp nhân vật: ngồi, đi (sắp theo y)"]
    OCC["4 Mảnh che: vật đứng trước lối đi"]
    AMB["5 Động nhỏ: hơi cà phê, màn hình, arcade"]
    LBL["6 Nhãn: chỉ hiện khi rê chuột hoặc chọn"]
  end
  CFG["scene.json: ghế ngồi, điểm mốc, cạnh nối, mảnh che, điểm nghỉ"] --> ACT
  CFG --> OCC
  WATCH["005: /__izu/watch đọc phiên Claude, Codex (chỉ đọc)"] --> STATE["Trạng thái: ai làm gì, ở phòng nào"]
  STATE --> ACT
  BG --> FX --> ACT --> OCC --> AMB --> LBL
```

`scene.json` là nguồn sự thật duy nhất cho vị trí. Test chỉ kiểm: mọi ghế tới được từ mọi điểm nghỉ, điểm mốc nằm trong ảnh, mỗi nhân vật có đúng một ghế.

## 6. Kế hoạch theo bước (mỗi bước một cổng duyệt)

| Bước | Việc | Ai làm | Cổng xong |
|---|---|---|---|
| 0 | Dọn tài liệu: ghi miễn ngân sách `agy` vào AGENTS.md và PRODUCT-SCOPE; đóng spec 003 (ghi rõ được 006 thay); trỏ `.specify/feature.json` sang 006; thêm `shot.sh` | Điều phối (sửa trực tiếp) | `git diff` chỉ có tài liệu và 1 script |
| 1 | Pilot ảnh phòng trống: 1 lượt `agy` kiểu "vẽ lại đúng ảnh này, bỏ hết nhân vật, giữ nguyên mọi thứ khác". Hỏng thì đổi 1 điều kiện, thử 1 lần; vẫn hỏng thì OWNER dán Gemini web | `agy`, rồi OWNER duyệt bằng mắt | OWNER nói đạt hoặc dừng hướng A |
| 2 | Điều phối đánh dấu `scene.json` trên ảnh: ghế, điểm mốc, mảnh che. Xuất ảnh kiểm tra có chấm và đường nối | Điều phối, script cục bộ, 0 token model | OWNER xem ảnh chấm, sửa chỗ sai |
| 3 | Sol: lớp nền + đồ thị điểm mốc + mảnh che, sau một cờ `?scene=v2` để bản cũ vẫn chạy | Sol (1 lượt) | Test bất biến đạt; ảnh chụp v2 |
| 4 | Nhân vật: 3 bản ngồi còn thiếu theo mẫu "chỉ đổi X" từ `ws_sol.png`; tư thế ngồi sofa và quầy cà phê | `agy` (mỗi tư thế 1 lượt), cắt nền cục bộ | Bảng ảnh cho OWNER duyệt |
| 5 | Sol: gắn nhân vật, nhãn chỉ hiện khi rê chuột, cảnh chiếm toàn khung, nền tối | Sol (1 lượt) | Chấm lại bằng ảnh cắt cảnh, mục tiêu ≥ 8 |
| 6 | Spec 005 theo dàn ý sẵn có (3 lượt Sol), gắn vào cảnh v2 | Sol, điều phối kiểm A7 | Tiêu chí A1 đến A7 của 005 |
| 7 | Xoá mã v1 (lưới, `furniture`, tường mã) và test cũ | Sol (1 lượt) | Bộ test còn lại đạt; PR |

Bước 6 có thể đổi lên trước bước 4 nếu OWNER muốn "sống" trước "đẹp".

## 7. Sổ tay điều phối (Codex Sol 6.1 điều phối từ 2026-11-11)

Phân vai chính thức nằm ở `AGENTS.md`. Mục này là cách làm rút ra từ thực tế; nó được viết lúc Claude còn điều phối và đã đổi tên vai cho khớp.

### Ai làm gì

```mermaid
flowchart LR
  O["OWNER: duyệt từng cổng, dán Gemini web khi agy hỏng"]
  C["Codex Sol 6.1: điều phối, lập kế hoạch, tích hợp, sửa nhỏ, script cục bộ"]
  S["Claude Sonnet: viết mã chính, test. KHÔNG vẽ"]
  F["Claude Fable 5.2: kiểm toán cuối, chỉ khi được gọi"]
  A["Antigravity Image / Vision, ComfyUI cục bộ: MỌI hình vẽ và chấm hình"]
  D["DeepSeek Flash / Pro: hiện chỉ đọc; viết mã khi OWNER cấp quyền"]
  O --> C
  C -->|hợp đồng tiếng Anh| S
  C -->|prompt + 1 ảnh tham chiếu| A
  C -->|file + câu hỏi| D
  S -->|báo cáo, chưa commit| C
  C -->|diff gọn + bằng chứng test| F
  F -->|kết luận kiểm toán| C
  A -->|ảnh JPEG nền hồng| C
  C -->|ảnh chụp, câu hỏi 1 dòng| O
```

### Quy tắc chọn người (đọc từ trên xuống, dừng ở dòng đầu khớp)
1. Là hình vẽ hoặc chấm hình: Antigravity hoặc ComfyUI cục bộ. Không bao giờ giao người viết mã vẽ.
2. Sửa dưới 20 dòng, 1 file, không logic (hằng số, chuỗi, toạ độ): điều phối tự sửa.
3. Tách nền, cắt, ghép bảng ảnh, đo, chụp màn hình: script cục bộ, 0 token.
4. Mã nhiều file hoặc có logic: Claude Sonnet, 1 lượt, 1 mục tiêu. Xong mã và test thì gọi Fable kiểm toán với diff gọn và bằng chứng; không gọi Fable cho thay đổi chỉ là dữ liệu hay tài liệu.
5. Đọc log dài, so tài liệu, rà soát văn bản: DeepSeek.
6. Không rõ: hỏi OWNER một câu.

### Trước mỗi lượt giao việc viết mã
- Chạy `git status --short`, dán nguyên kết quả vào `CURRENT_STATE` làm trạng thái mong đợi.
- Ghi `CODE ONLY, NO DRAWING`, danh sách file được sửa, lệnh test (loại trừ test bridge).
- Kiểm tra chỗ đặt, kích thước, toạ độ bằng script trước; không để người viết mã đoán.
- Sau lượt: kiểm tra không còn tiến trình worker treo, chạy đủ bộ test ngoài sandbox, chụp ảnh, rồi mới báo OWNER.

### Trước mỗi lượt agy
- Chạy từ thư mục ngoài repo, chỉ có 1 ảnh `ref.jpg`. Prompt mở đầu bằng câu cấm shell, cấm subagent.
- Chỉ hai mẫu prompt: (a) vật đơn lẻ, (b) "vẽ lại đúng ref.jpg, chỉ đổi X". Nền `#FF00FF`, 1024×1024, đúng 1 ảnh.
- Ra 0 ảnh: không gọi lại y nguyên. Đổi 1 điều kiện, thử 1 lần, rồi chuyển Gemini web.
- Ghi vào sổ: lệnh, conversation id, token, số ảnh.

### Chấm điểm
- Ảnh cắt riêng cảnh, cùng kích thước với concept, đặt cạnh nhau trong 1 file.
- Bảng tiêu chí cố định: bố cục và phòng, mật độ, ánh sáng và bóng, nhân vật, đồng nhất phong cách, sức sống. Mỗi mục 1 đến 10, kèm 3 điểm yếu nhất.
- Chỉ chấm sau khi xong một bước trong mục 6, không chấm sau từng chỉnh nhỏ.

### Báo cáo cho OWNER
- Tiếng Việt, ngắn, kết luận trước. Mỗi lượt chỉ hỏi một quyết định.
- Commit, push, merge chỉ khi OWNER nói rõ.

## 8. Việc còn mở, chưa xác minh

- ĐÃ XÁC MINH (2026-11-10, pilot bước 1): `agy` xoá sạch nhân vật và giữ nguyên phòng ngay ở lượt đầu. Ảnh: `runs/art-012/empty_raw_1.jpg` (1376×768), prompt và events cùng thư mục. Chờ OWNER duyệt bằng mắt. Lưu ý: lượt này có gọi `invoke_subagent` 2 lần nhưng vẫn ra ảnh, nên `invoke_subagent` không phải là dấu hiệu hỏng chắc chắn.
- Chưa xác minh: định dạng bản ghi phiên Claude Code cho lệnh Bash (điều kiện của spec 005).
- Chưa đo: chi phí token thật của từng hướng; các con số ở mục 4 là ước lượng theo các lượt đã chạy hôm nay.
- Kỹ năng "Archify" và hệ thống "ECC" không được cài trên máy này (`~/.claude/skills` chỉ có `add-community-extension`, `code-review`, `impeccable`; plugin chỉ có `cloudflare`). Sơ đồ trong file này vẽ bằng Mermaid. Spec Kit có sẵn (`.specify/`), sẽ dùng để sinh `spec.md`, `plan.md`, `tasks.md` cho 006 sau khi OWNER chọn hướng.
- Tài sản chưa commit: `props/plant_small.png`, `props/dais.png`. Hướng A không cần hai file này; hướng B và C có dùng cây nhỏ.

## 9. Nhật ký tiến độ
- 2026-11-10 bước 1 ĐẠT: ảnh phòng trống `visual-office/public/static/scene/room_empty.jpg` (OWNER duyệt).
- 2026-11-10 bước 2 ĐẠT: `scene.json` (8 ghế, 9 chỗ nghỉ, 23 điểm mốc; OWNER duyệt). Mảnh che còn trống.
- 2026-11-10 bước 3 XONG, chưa commit: Sol thêm `src/scene-v2.ts`, `BackdropScene.ts`, cờ `?scene=v2`; test 103/103 ngoài sandbox; chạy được trong trình duyệt thật (`runs/scene-v2/v2_step3.jpg`). Biết trước: chụp headless swiftshader ra khung đen với v2 (v1 vẫn chụp được), nên ảnh v2 phải chụp qua khung trình duyệt; nhân vật còn là chibi đứng cũ, hơi to so với bàn; chưa có mảnh che.
- 2026-11-10 bước 4 (bản 0 token): KHÔNG gọi agy. Concept và ảnh phòng trống khớp từng điểm ảnh, nên `visual-office/tools/extract_actors.py` lấy hiệu hai ảnh và cắt ra 11 nhân vật đúng vị trí, đúng phong cách (`public/static/scene/actors/*.png`, toạ độ ghi trong `scene.json` trường `overlay`). Xem `runs/art-013/preview_working.jpg` và `preview_idle.jpg`. Hệ quả: mỗi hình gắn với MỘT chỗ (ghế hoặc chỗ nghỉ), không phải với nhân vật đi lại. Sol Auto chuyển sang ghế bàn giữa (chỗ concept vẽ kỹ sư đeo kính). Chưa có hình nghỉ cho Claude và DeepSeek. Chờ OWNER duyệt và chọn cách chuyển chỗ (mờ dần hay đi bộ bằng chibi cũ).
- 2026-11-10 pilot đi bộ ĐẠT (1 lượt agy, 49.937 token, 163 s): dải 4 khung của Sol hướng trước-phải, `runs/art-014/walk_sol_raw_1.jpg`; `visual-office/tools/slice_walk.py` tách nền, cắt 4 khung, căn chân, xuất `walk_sol_se.png` (ô 65×112) và GIF. Ghép lên cảnh khớp phong cách và cỡ (`runs/art-014/walk_on_scene.jpg`). Mẫu prompt dùng lại được: 1 hàng 4 khung, nền hồng, 16:9, tham chiếu là hình nhân vật cắt từ concept. Chưa làm: dải nhìn từ sau; các loại nhân vật khác; OWNER nêu đội hình mới 18 nhân vật, 4 dự án (chưa chốt cách xếp ghế).
- 2026-11-10 kiểm tra phân giải (OWNER dùng màn 2K): nền `room_empty.jpg` chỉ 1376×768; mọi ảnh agy trả về hôm nay đều 1376×768 hoặc 1024×1024. Cảnh toàn khung trên 2560×1440 cần phóng khoảng 1,6 đến 1,8 lần. Ảnh không phải pixel art lưới thật (đa số vệt màu dài 1 px, có khử răng cưa), nên phóng nearest bị răng cưa, phóng mượt thì mềm nhưng không vỡ (`runs/res-check/upscale_1.6x.png`). Dải đi bộ gốc có nhân vật cao khoảng 560 px nên đủ cho 2K: lưu sprite ở cỡ 2x (220 px) thay vì 110. Hình ngồi cắt từ concept (57 đến 133 px) chịu chung giới hạn với nền. CHƯA giải quyết: nguồn nền 2K (thử agy vẽ lại cỡ lớn, hoặc bộ phóng ảnh AI cục bộ).
- 2026-11-10 phóng ảnh 2K: OWNER duyệt tải `RealESRGAN_x4plus_anime_6B.pth` (17.938.799 byte, sha256 f872d837…99da, từ bản phát hành v0.2.2.4 của xinntao/Real-ESRGAN) vào `G:/AI-Workstation/Projects/LoRA/models/upscale_models/`. Chạy bằng python nhúng của ComfyUI + spandrel trên RTX 5070 Ti: `runs/res-check/room_4x.png` (5504×3072), `room_2x.png` (2752×1536), và bản concept `hero_4x/2x`. So sánh: `runs/res-check/compare_esrgan.png`. Nét hơn rõ, mất nhiễu JPEG, nhưng viền hơi "vẽ tay" hơn là pixel. CHƯA thay nền trong repo, chờ OWNER duyệt bằng mắt.
- 2026-11-10 NGUYÊN NHÂN GỐC lỗi agy 0 ảnh: ở chế độ `-p`, tác tử gọi `invoke_subagent` (bộ vẽ chạy không đồng bộ) rồi lượt kết thúc, tiến trình thoát trước khi ảnh về. Ảnh không về muộn (đã kiểm thư mục brain). Danh sách công cụ của nó có `generate_image` gọi trực tiếp. Sửa đang thử: prompt nêu đích danh `generate_image` và cấm `invoke_subagent`/`schedule`/`manage_*`. Lô đi bộ: Sol trước ĐẠT, Claude trước ĐẠT, DeepSeek trước ĐẠT; Sol sau hỏng 2 lần; Antigravity, Terra, Luna hỏng lần 1, đang thử lại với prompt mới.
- 2026-11-10 thử sửa agy bằng cách ép gọi `generate_image` trực tiếp: HỎNG cả 3 (Antigravity, Terra, Luna). Tác tử chỉ đọc ảnh rồi trả lời bằng chữ, không gọi công cụ vẽ nào; có vẻ tác tử chính không tự vẽ được mà phải qua tác vụ con. Kết luận: ở chế độ `-p`, agy vẽ được hay không phụ thuộc tác vụ con có kịp xong trước khi lượt kết thúc; không sửa được bằng prompt. Tổng lô đi bộ: 3 đạt (Sol, Claude, DeepSeek nhìn từ trước), 8 lượt hỏng. DỪNG gọi agy cho dải đi bộ. Hướng thay thế cần OWNER chọn: ComfyUI cục bộ (img2img từ dải đã duyệt, SDXL Illustrious + IP-Adapter có sẵn) hoặc OWNER dán Gemini web.
- 2026-11-10 pilot ComfyUI cục bộ ĐẠT (OWNER duyệt thử): img2img từ dải Sol đã duyệt, checkpoint waiIllustriousSDXL_v170, 1344x768, 26 bước, cfg 5.5, euler_ancestral; khoảng 6 giây mỗi ảnh trên RTX 5070 Ti, 0 token. Khử nhiễu 0.5 giữ nguyên Sol; 0.75 ra Luna đội mũ trăng, nhịp chân rõ; 0.85 ra Luna trùm mũ hoodie, nhịp chân yếu hơn. Ảnh: runs/art-015/luna_compare.jpg và luna_compare2.jpg. Script: scratchpad comfy_i2i.py (cần chép vào visual-office/tools nếu dùng tiếp). ComfyUI khởi động bằng 02_start_comfyui.ps1 của dự án LoRA (phải gọi từ PowerShell, gọi qua Git Bash thoát mã 4), tắt bằng 07_stop_comfyui.ps1; kết quả lấy qua PreviewImage nên không để lại file trong thư mục output của LoRA.
- 2026-11-10 lô nhân vật bằng ComfyUI cục bộ: 27 ảnh (5 nhân vật x 3 seed x 1-2 mức khử nhiễu), khoảng 6 giây mỗi ảnh, 0 token. Bản chọn: antigravity d0.75_s22, terra d0.85_s11, luna d0.75_s11, deepseek d0.85_s33 (còn sót chút bóng dưới chân), sol_back d0.8_s33 (góc nhìn từ sau LÀM ĐƯỢC). Sprite cắt ở cỡ 2x (cao 220 px) trong runs/art-015/final/, bảng cả đội runs/art-015/team_sheet.png. slice_walk.py đổi sang tách nền bằng loang từ viền (nền hồng hoặc tím đều được, không ăn vào áo tím) và có cờ --no-shadow. comfy_i2i.py đã chép vào visual-office/tools/. Chưa làm: góc nhìn từ sau cho 5 nhân vật còn lại, DeepSeek bản Pro (đổi màu), trang phục theo dự án, gắn vào cảnh.
- 2026-11-10 bước 5 XONG, chưa commit: Sol thêm `WalkerSprite.ts`, viết lại `BackdropScene.ts` dùng hình ngồi cắt từ concept + dải đi bộ, khôi phục `AgentSprite.ts` về HEAD; test 113/113 ngoài sandbox. Trình duyệt thật: cảnh v2 hiện đúng 7 nhân vật ở ghế, console sạch (`runs/scene-v2/v2_step5_working.jpg`); cho Sol Hốc List và Gemini nghỉ thì cả hai chuyển sang hình ngồi sofa, ghế cũ trống (`v2_step5_rest.png`). CHƯA xem được hoạt ảnh đi bộ bằng mắt (khung trình duyệt bị ẩn nên không chạy khung hình). Còn lại: mảnh che, nền 2K (ESRGAN chờ duyệt), cảnh toàn khung, đội hình 18 + dự án thứ tư, spec 005, dọn mã v1, commit.
- 2026-11-10 nền 2K + toàn khung XONG, chưa commit (OWNER chọn "Nền 2K + toàn khung"): `room_empty_2x.jpg` (2752×1536, ESRGAN) và 11 hình ngồi `_2x.png` cắt lại từ concept đã phóng; `scene.json` giữ toạ độ logic 1376×768, thêm `image.pixelScale: 2`; mã vẽ hình ngồi theo cỡ logic, trần zoom 2 (toàn cảnh) và 2,5 (phòng). CSS `body.scene-v2`: cảnh chiếm cả cửa sổ trên nền #363d4f, hai panel nổi gập sát mép và hiện ra khi rê chuột, ẩn khung giao việc. Sửa trực tiếp (không qua Sol): 2 dòng BackdropScene, 1 dòng scene-v2.ts, 2 dòng main.ts, 16 dòng CSS, 3 dòng test. Test 113/113. Ảnh: `runs/scene-v2/v2_fullbleed.jpg`. Lưu ý R1 lặp lại: một test khoá nguyên văn dòng `const Scene = ...` trong main.ts. Chưa làm: mảnh che; xem trên màn 2K thật.
- 2026-11-10 mảnh che XONG, chưa commit: 6 mảnh trong `scene.json` (sofa, bàn trà, đèn chia 3 phần: chụp, cột, đế; máy arcade), mỗi mảnh là một đa giác + `baseY`; nhân vật có chân cao hơn `baseY` thì bị mảnh vẽ đè. Sofa đặt `baseY` 585, thấp hơn hai chỗ ngồi sofa (590, 620), để hình người ngồi sofa không bị che; điểm mốc w15 dời sang (760,598). Ảnh kiểm tra đa giác: `runs/scene-v2/occluders_check.jpg`. Test 113/113; trình duyệt: không thấy lỗi ghép, người ngồi sofa hiện đúng. CHƯA thấy tận mắt nhân vật đi sau đèn/arcade/bàn trà. Chưa che: bàn làm việc, vách, cây (đường đi hiện không vòng sau các vật này).
- 2026-11-11 OWNER xem trên màn thật: bản ESRGAN "xấu" và có nhân vật "tàng hình". (1) LỖI tàng hình: mảnh che dùng mask là con của sprite nền; khi nền vẽ ở 2x thì sprite bị thu 0,5 và mask co theo, nên các mảnh che rơi vào nửa toạ độ (mảnh sofa đè đúng chỗ Sol LoRA). Sửa: mask nằm ở không gian world (`BackdropScene.ts`). (2) Trả nền và hình ngồi về bản gốc 1x (`scene.json` pixelScale 1); file `_2x` vẫn trong repo nhưng không dùng. Test 113/113, trình duyệt: Sol LoRA hiện đủ. CHƯA commit; main (a7c687f) vẫn mang lỗi này.
- Thử "pixel thật" bằng thu nhỏ + giảm màu + phóng nearest (PIL): xấu hơn, mất viền và màu (`runs/res-check/pixel_compare.png`). Ảnh không nằm trên lưới pixel thật nên cách này không hợp.
- agy tra cứu web (90.514 token, 16 lượt tìm; CHƯA tự kiểm chứng các repo): de-fake: Astropulse/pixeldetector, ComfyUI-PixelArt-Detector, PixelOE; model phóng riêng cho pixel: 4x_NMKD-PixelArt, PixelPerfectV4 (OpenModelDB); phía hiển thị: shader sharp-bilinear cho tỉ lệ không nguyên. Chờ OWNER chọn hướng thử.
