# Hướng dẫn brief Antigravity cho văn phòng phong cách mới

Trạng thái: OWNER đã duyệt nội dung 2026-11-10; bốn quyết định ở mục 6 vẫn chờ OWNER. Không gọi Antigravity trong tài liệu này (0 lượt gọi trả phí). Chỉ dùng khi bản xem 005 đã xong và OWNER duyệt ngân sách lượt gọi bằng chữ.
Nguồn bằng chứng: `specs/003-visual-rebuild/handoff.md` (T003 FAIL, hotfix Concept A/B), `visual-brief.md`, kích thước thật của tileset/sprite hiện có.

## 1. Bài học đã đo được (không đoán)
- Đầu ra của image-generator là **JPEG phẳng, không có kênh alpha** (RGB). Cần nền đơn sắc để tách nền cục bộ; không thể xin PNG trong suốt.
- Ở lượt T003, subagent gọi `generate_image` **hai lần** dù yêu cầu một lần. Trần cứng số lượt gọi nội bộ vẫn UNKNOWN, nên ngân sách chỉ kiểm soát được theo **số lần chạy ngoài (parent call)**, không theo số ảnh.
- Bảng sprite lần đó lệch hướng trong `walk_down` và có đạo cụ thừa (bàn phím rời). Lưới 8×4 đúng hình học nhưng nhất quán giữa các khung thì sai.
- Kích thước đích hiện có: tileset 768×768 RGBA, bảng sprite nhân vật 1024×256 RGBA, ô nhân vật 96×96 (neo chân giữa-đáy), lưới đẳng cự 2:1. Các animation cần: `idle_stand, idle_sit, walk_down, walk_up, walk_side, typing, thinking, celebrating, frustrated, drinking, coffee, phone`. UNKNOWN: ô hiện có có trùng 96×96 thật không; đọc lại từ file json trước khi viết brief cuối.
- Khung nền 1376×768 chỉ là tham chiếu bố cục. Không dùng ảnh phẳng làm nền cảnh.

## 2. Khung brief chuẩn (mỗi ảnh một brief, tiếng Anh cho Antigravity)
Mỗi brief có đủ các trường sau, theo đúng thứ tự, ngắn và không mâu thuẫn:

```
ASSET: <one deliverable only, e.g. "floor and rug tile sheet for room LoRA">
STYLE LOCK: Cozy Chibi Office, warm oak, cream daylight, rounded furniture,
  palette: cream #FFF4DE, oak #B8734D, sage #A8C39F, lavender #AB91CF, coral #ED986E, slate #374357.
  Light from top-left, soft shadow baked OFF (shadows are separate layers).
PROJECTION: 2:1 isometric, consistent camera, no perspective distortion.
CANVAS: <W>x<H> px, flat solid background #FF00FF (magenta). No gradient, no floor shadow on background.
CONTENT: <numbered list of exact items, each with its grid footprint or cell>
LAYOUT: <exact grid, e.g. 8 columns x 4 rows, equal cells, one item per cell, centered, feet at bottom-center>
CONSISTENCY: Match the attached reference image(s) for palette, line weight and proportions. Do not restyle.
NEGATIVE: no text, no lettering, no logos, no UI, no keyboard or loose props unless listed,
  no watermark, no characters in environment sheets, no scene backdrop, no extra variations.
OUTPUT: exactly ONE image. Do not refine, retry or generate alternatives.
```

Quy tắc viết:
- **Một sản phẩm, một brief.** Không gộp tường, sàn và nhân vật trong một ảnh.
- **Không chữ trong ảnh.** Nhãn tiếng Việt do app vẽ (theo `visual-brief.md`).
- **Nền magenta #FF00FF** không nằm trong bảng màu, để tách nền bằng script cục bộ. Kiểm tra viền (fringe) sau khi tách.
- Đính kèm ảnh tham chiếu đã duyệt (Concept A gốc, rồi từng ảnh đã chấp nhận) để giữ nhất quán thay vì mô tả lại bằng chữ.
- Dòng `OUTPUT: exactly ONE image` luôn có, nhưng không coi là bảo đảm (xem mục 1).

## 3. Ba loại brief mẫu
1. **Môi trường (tile/sàn/thảm/tường/vách thấp):** lưới ô đẳng cự, mỗi phòng một thảm hoặc vách thấp khác nhau (LoRA tím, Hốc List xanh lục, Auto cam), lối đi giữa bàn điều phối, băng ghế worker, quầy cà phê, sofa, máy chơi game vẫn thông.
2. **Đạo cụ (bàn, ghế, laptop, tủ, cây, quầy cà phê, sofa, máy arcade, bảng review):** mỗi đạo cụ một ô, kèm hình chiếu chân (footprint) để làm va chạm.
3. **Nhân vật (5 bảng):** Claude đồng và vàng, Sol cobalt kính bảo hộ, DeepSeek-01 xanh teal và sổ tay, DeepSeek-02 xanh trời và tai nghe, Gemini tím mận và headset. Mỗi bảng 12 animation ở khung đã nêu, chiều cao và neo chân không đổi giữa các khung, **hướng nhìn cố định theo từng hàng** (sửa lỗi `walk_down` của T003).

## 4. Kiểm tra cục bộ sau mỗi ảnh (0 token model)
Script Python/Pillow có sẵn trong môi trường: kích thước đúng; tách nền magenta; viền; lưới đúng số ô; vùng rỗng giữa ô; chân nằm cùng một hàng pixel; không có chữ (so sánh diện tích chi tiết nhỏ thấp bất thường là gợi ý, không phải bằng chứng); tạo bản xem trước GIF để OWNER duyệt bằng mắt. Chỉ ảnh qua kiểm tra mới được đưa vào bước làm lại.

## 5. Hai agent Antigravity chạy song song (kế hoạch, chờ duyệt)
Chạy hai agent giúp rút ngắn **thời gian chờ**, không giảm quota. Mỗi lượt vẫn tính phí; nhà cung cấp có thể giới hạn tốc độ nên mức tăng tốc UNKNOWN, đo bằng lượt thí điểm (so thời gian hai lượt song song với một lượt).

| | Agent A · Môi trường | Agent B · Nhân vật |
|---|---|---|
| Phạm vi | sàn/thảm, tường/vách, đạo cụ, tiện ích phòng giải lao | 5 bảng nhân vật |
| Đầu vào | Concept A gốc, STYLE LOCK, tileset hiện có | Concept A gốc, STYLE LOCK, sprite hiện có |
| Thư mục ra | `runs/art-005/env/` | `runs/art-005/chars/` |
| Điều kiện chung | cùng STYLE LOCK đóng băng và cùng ảnh tham chiếu; không ghi chung thư mục; không đọc kết quả của nhau trong lúc chạy | |

Quy trình tối ưu quota:
1. **Thí điểm bắt buộc:** mỗi agent đúng 1 lượt (A: một bảng thảm/sàn của LoRA, B: bảng của Sol). Kiểm tra cục bộ, OWNER xem GIF. Không đạt thì dừng, ghi tiêu chí hỏng cụ thể, sửa brief (không thử mù).
2. **Chỉ khi thí điểm đạt** mới chạy phần còn lại, theo lô nhỏ, mỗi lô một brief, kiểm tra cục bộ giữa các lô.
3. **Tối đa một lần làm lại cho mỗi loại sản phẩm,** sau khi đổi một điều kiện liên quan (ví dụ ảnh tham chiếu hoặc dòng NEGATIVE). Không lặp tự động, không hạ model âm thầm.
4. Không chạy cả Inspector và Designer trừ khi quy trình cần cả hai; phân tích ảnh không thay cho tạo ảnh.
5. Claude (tôi) viết brief, chạy kiểm tra cục bộ, ghi bằng chứng và nguồn gốc từng ảnh (băm SHA256, lệnh gọi, số lượt gọi thực tế). Tôi không tự đánh giá thẩm mỹ thay OWNER.

Ước tính ngân sách chỉ để OWNER cân nhắc, không phải cam kết: môi trường khoảng 6 lượt chạy ngoài (sàn và thảm, tường và vách, bàn và ghế, quầy cà phê và sofa, máy arcade và bảng review, cây và đạo cụ nhỏ), nhân vật 5 lượt, cộng khoảng 30% làm lại, tức khoảng 14 lượt. Chi phí mỗi lượt và số ảnh nội bộ mỗi lượt đều UNKNOWN cho đến khi đo.

## 6. Quyết định cần OWNER (không giả định)
1. **Ngân sách bằng số:** tổng số lượt chạy ngoài được duyệt và trần cho thí điểm.
2. **Đường chạy:** AGENTS.md ghi việc Gemini đi qua Sol. Với tạo ảnh, Sol chỉ làm trung gian sẽ tốn thêm quota Codex mà không có lý do kỹ thuật. Đề xuất: cho phép Claude gọi `agy` trực tiếp bằng mẫu lệnh cố định, cần OWNER sửa AGENTS.md rõ ràng. Hiện chưa áp dụng.
3. **Thứ tự:** làm xong bản xem 005 trước, rồi mới tạo ảnh. Nếu muốn đảo thứ tự, nói rõ.
4. **Liên hệ spec 003:** các việc T004/T005 (sản xuất và tích hợp tài sản) sẽ dùng quy trình này; T003 vẫn FAIL cho đến khi thí điểm mới đạt.
