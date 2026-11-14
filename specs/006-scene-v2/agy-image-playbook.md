# Playbook tạo ảnh bằng Antigravity `agy` cho Izu Office

Ngày: 2026-11-13. Bản đối soát (Sonnet, người chỉnh tài liệu) sau khi 4 phiên con của phiên nghiên cứu báo xong. Tài liệu này chỉ là ghi chép nghiên cứu: không có mục nào là quy trình đã được OWNER duyệt hay đã được triển khai.

## Nhãn dùng trong tài liệu

- **MEASURED**: đo/đọc từ file cục bộ (có đường dẫn) trong phiên nghiên cứu.
- **UNVERIFIED**: suy luận, nguồn yếu hoặc chưa đo.
- **ĐỀ XUẤT**: quy tắc, ngưỡng, ngân sách hay phép kiểm do các phiên nghiên cứu nêu. Chưa OWNER duyệt, chưa triển khai, chưa kiểm chứng bằng lượt chạy thật.
- **CHÍNH SÁCH OWNER**: chỉ các luật đang ghi trong `AGENTS.md` (mục "Gemini visual/design work"). Tài liệu này không thêm, sửa hay nới luật nào.

Về phạm vi "0 token / 0 lượt trả phí": phiên nghiên cứu được giao chỉ đọc và phân tích cục bộ, nhưng chính mục 10 ghi rằng các phiên con đã chạy lượt mô hình (xem mục 10.0). Vì vậy KHÔNG khẳng định cả đợt nghiên cứu tốn 0 token hay 0 lượt trả phí. Chỉ các script phân tích cục bộ (ví dụ ở mục 4) tự nó không gọi mô hình.

## Chính sách OWNER đang hiệu lực (nguyên văn ý từ `AGENTS.md`, để các mục "đề xuất" bên dưới không bị nhầm là luật)

1. OWNER nêu NGÂN SÁCH bằng số các lượt gọi `agy` ngoài cho mỗi task, bằng chữ trong chat, TRƯỚC lượt trả phí đầu tiên. Luật không tự đặt số.
2. Thí điểm một lượt cho mỗi agent, được rà trước khi chạy hàng loạt.
3. Một lượt gọi ngoài ra đúng MỘT sản phẩm.
4. Không tự động hay mù thử lại; tối đa một lần làm lại cho mỗi loại tài sản, sau khi đổi một điều kiện liên quan.
5. Không âm thầm đổi model; tối đa hai agent `agy` chạy song song, mỗi agent có thư mục ra riêng dưới `runs/`, không ghi chung.
6. Ghi sổ mỗi lượt: lệnh chính xác, session id, SHA256 từng ảnh ra, số lần gọi nội bộ quan sát được, thời gian trôi qua. Số lần gọi nội bộ `generate_image` trong một lượt ngoài không bị giới hạn (hạn cứng UNKNOWN), nên ngân sách đếm theo lượt ngoài và báo số thật.
7. Phân tích ảnh không thay thế việc tạo ảnh. Duyệt thẩm mỹ cuối là của OWNER (checkpoint mục 7). ComfyUI cục bộ chỉ là đường dự phòng khi `agy` hỏng và cần OWNER OK.

## 0. Kết luận (đọc trước)

1. **Phần lớn lượt không ra ảnh đi kèm thông báo HTTP 429 `RESOURCE_EXHAUSTED` trên `gemini-3.1-flash-image`.** MEASURED: trong 38 lượt có `events.jsonl` ở `runs/art-0*`, 16 lượt `ok`, 16 lượt 429, 3 lượt agent từ chối vì cấm subagent, 2 lượt ra nhiều ảnh, 1 lượt kết ở "Awaiting" thật sự không ảnh. Như vậy 16 trong 20 lượt không ảnh có thông báo 429. Mọi lượt 429 đều không ảnh. Nguyên nhân gốc của 429 (hết quota riêng của mình hay nghẽn dung lượng chung của dịch vụ) là UNVERIFIED. Việc phân loại này do phiên nghiên cứu kiểm lại bằng script độc lập; Sol (codex, đọc-chỉ) xác nhận 38/16/3. Người chỉnh tài liệu này và Codex Master chưa tự kiểm lại các con số đó.
2. **`agy` vẫn trả `status: SUCCESS` và thoát bình thường ở lượt 429**, nên mã thoát và `status` không cho biết có ảnh hay không. Phải đếm file ảnh (và xem mục 4 về ảnh đến muộn/cũ).
3. **Ba lượt `art-014/*_front2` có câu "FORBIDDEN to use invoke_subagent" đều từ chối** (agent xin phép thay vì vẽ). MEASURED: `init` của cả 3 lượt vẫn liệt kê `generate_image`; việc "không có công cụ trực tiếp" là lời agent tự nói, không chứng minh công cụ không dùng được. Quan hệ nhân quả với câu cấm chỉ là tương quan (mục 10.5), chưa có thí nghiệm đối chứng.
4. **Ra nhiều ảnh là sai lệch so với "1 lượt = 1 sản phẩm", không phải thành công.** MEASURED: `art-016` ra 2 file (`gen1_a.jpg` có 2 nhân vật; `gen1_b.jpg` có 1 nhân vật nhưng cốc/đĩa/hơi nước tách rời khỏi người) và `art-008/pilot_sol` có 2 JPG trong thư mục brain.
5. **Một quan sát duy nhất (`art-016`), không phải bằng chứng rằng brief giảm lệch tỷ lệ hay tư thế.** MEASURED: ở một lượt dùng 1 ảnh tham chiếu cắt từ cảnh + "vẽ lại đúng ref, chỉ đổi X", nhân vật gen cao ~446 px so với ~438 px ở ref, trên cùng khung 1376×768. Không có lượt đối chứng, nên không biết brief hay yếu tố khác gây ra con số này; điểm chấm lần 1 và 2 của chính lượt đó cho scale 7 và seating 7 rồi 6 (mục 2). UNVERIFIED cho mọi kết luận tổng quát.
6. **Không có bảo đảm "không bao giờ lỗi".** Các quy tắc vận hành ở mục 3, 4, 6 và 10.6 (một lượt một lúc, dừng sau 429, đếm file) đều là **ĐỀ XUẤT**, chưa được OWNER duyệt, chưa kiểm chứng bằng lượt chạy thật. Riêng sổ ghi mỗi lượt (lệnh, session id, SHA256, số lần gọi nội bộ, thời gian) KHÔNG phải đề xuất: đó là luật đã có trong `AGENTS.md`. Ngân sách, ngưỡng điểm và đường dự phòng cũng là ĐỀ XUẤT. Cần OWNER nêu số lượt ngoài bằng chữ trước lượt trả phí đầu.

## 1. Phân loại lỗi (câu hỏi 1)

Nguồn: `runs/art-0*/**/events.jsonl` (trường `result.response`), `runs/art-014/ledger.log`, `runs/art-016/agy/ledger.log` và `events.jsonl`.
Phạm vi đếm: 38 lượt có sự kiện `result`; không phải mọi lượt `agy` từng chạy (một số thư mục art không có events). Bảng dưới thay cho ước lượng "khoảng một nửa" trong ghi chú cũ. Tổng: 16 + 16 + 3 + 2 + 1 = 38.

| Nhóm | Số lượt (MEASURED) | Ví dụ | Dấu hiệu | Điều kiện đổi kết quả |
|---|---|---|---|---|
| 0. Ra đúng 1 ảnh (`ok`) | 16/38 | `art-012`, `art-014/{claude_front,deepseek_front}`... | Đúng 1 ảnh | Không phân tích thêm |
| A. 429 hết hạn mức/nghẽn dịch vụ | 16/38 | `art-008/*` (10 lượt, trừ `pilot_sol`), `art-014/{sol_back,sol_back2,antigravity_front,terra_front,luna_front}`, `art-006/laneB/wall_window_right` | Phản hồi có `429 RESOURCE_EXHAUSTED ... gemini-3.1-flash-image` và thông báo reset; không file ảnh; `status: SUCCESS` | **Không có ngưỡng theo số lượt** và không chứng minh được "giãn lượt thì thành công" (mục 10.5). Các lượt 429 gom vào hai mốc reset, và phần lớn là gọi tiếp khi đã bị chặn (phụ thuộc nhau) |
| B. Từ chối vì cấm `invoke_subagent` | 3/38 | `art-014/{luna,antigravity,terra}_front2` | "cannot generate … please confirm to invoke image-generator" | Tương quan: cùng ref, bản không cấm cứng (`claude_front`, `deepseek_front`) có ra ảnh. Chưa có thí nghiệm đối chứng một biến |
| C. Dừng ở "Awaiting …" thật sự không ảnh | 1/38 | `art-006/laneB_redo/wall_window_right` | Phản hồi kết bằng "Awaiting/Waiting for the image generation"; chỉ có `invoke_subagent` rồi kết thúc; 0 ảnh | Nguyên nhân UNVERIFIED (có thể 429 không hiện lên). Xử lý như A: đếm file |
| D. Ra 2 ảnh | 2/38 | `art-016` (`gen1_a.jpg`, `gen1_b.jpg`); `art-008/pilot_sol` (2 JPG; trước đây bị xếp nhầm "Awaiting") | MEASURED: 2 file ảnh. `art-016` `ledger.log` ghi `images=2 (invoke_subagent x2)`; "x2" chỉ là ghi chú của sổ, còn luồng ngoài `events.jsonl` chỉ có 1 lần gọi ở step 4. Hai file không chứng minh hai lần gọi; số lần gọi nội bộ UNVERIFIED. `gen1_a` có 2 nhân vật | Chưa có điều kiện ngăn; `OUTPUT: exactly ONE image` không bảo đảm (brief-guide mục 1). "Awaiting" của `pilot_sol` không chứng minh 0 ảnh |
| E. `invoke_subagent` | Hầu hết lượt thành công đều gọi | `art-016`, `art-014`, `art-012` | KHÔNG phải dấu hiệu hỏng | `audit-and-plan.md` mục 8 cũng ghi vậy. Đường đúng: `read_file` → `invoke_subagent(image-generator)` |
| F. Sandbox/timeout | 0 lượt ghi nhận | | Mọi lượt có events kết thúc 59–252 s, dưới `--print-timeout 5m`; `permission_mode` = `request-review` | Chưa thấy lỗi sandbox/timeout (UNVERIFIED cho lượt không có events) |

Ghi chú (MEASURED): một lượt tạo ~77–250 s; ~40–70 k token/lượt (`art-016`: 55 890; `art-014` walk_sol: 49 937); lượt Vision chấm ~50 s.

Tài liệu công khai (UNVERIFIED: diễn đàn/blog, không có tài liệu Google chính thức): hạn mức Gemini image tính theo dự án (RPM/IPM/RPD); nhiều ảnh tham chiếu làm nặng hơn; mẹo: ít tham chiếu, tách việc phức tạp, tôn trọng thời gian chờ server báo. Nguồn: https://discuss.ai.google.dev/t/persistent-429-rate-limit-exceeded-when-using-generate-image-with-gemini-3-1-flash-image-in-google-antigravity-2-11-0/179942 và https://discuss.ai.google.dev/t/gemini-2-5-flash-image-frequent-429-resource-exhausted-during-sequential-image-generation-seeking-clarity-on-rate-limits/118691 . Chưa tìm thấy tài liệu chính thức về nhất quán ảnh tham chiếu.

## 2. Vì sao lệch tỷ lệ/tư thế, và cái gì giảm lệch (câu hỏi 2)

Bằng chứng lệch (MEASURED):
- PR #22: thu nhỏ người đi bộ theo người NGỒI (72 px) thay vì ĐỨNG (112 px) → "Claude mini" (`CHECKPOINT-2026-11-13.md` mục 8.1; sửa ở #27). Lỗi tham chiếu của người, không phải của model.
- `restSpotFor` từng đặt người đứng lên ghế đẩu chưa vẽ (mục 8.3, PR #28). Lỗi dữ liệu cảnh, không phải ảnh.
- `art-016`: chấm lần 1 = 33/50 (style 7, scale 7, seating 7, identity 9, clean 3); lần 2 = 36/50 (8, 7, 6, 9, 6) (`ledger.log`). Điểm yếu: **clean** và **seating**. `scene_compare.jpg`: người ngồi đúng ghế đẩu, nhưng cốc, đĩa và hơi nước tách rời khỏi người. Bản lọc cuối của `claude_stool.png` chưa được chấm lại (checkpoint mục 9).
- Nền gen không phẳng: `gen1_a/b.jpg` cách `#FF00FF` ở viền tối đa 78–111 (tổng |ΔRGB|), trung vị 18–34; ref ≈1. Ngưỡng tách 150 chạy đúng trên hai ảnh này (hai mẫu).

Yếu tố brief có mặt trong lượt `art-016` đã dùng được (MEASURED qua `art-016` + checkpoint mục 5, 7; một quan sát, KHÔNG phải thí nghiệm đối chứng, nên không chứng minh yếu tố nào giảm lệch tỷ lệ hay tư thế):
1. **Đúng 1 ảnh tham chiếu cắt từ cảnh** (`ref.jpg` 1376×768): cao gen ≈446 px / ref 438 px ≈ 1,02 (một con số, một lượt).
2. **"Redraw exactly ref, change only X"**: identity 9/10 ở cả hai lần chấm; scale 7/10 và seating 7 rồi 6/10, nên tư thế và tỷ lệ vẫn là điểm yếu đo được.
3. **Khung cố định** (cùng cỡ ref): ảnh ra đúng 1376×768.
4. **Nền `#FF00FF`** + "NO floor, NO shadow": tách nền cục bộ được.
5. **Câu mở đầu cấm shell, chỉ đọc đúng `ref.jpg`**: `events.jsonl` `art-016` chỉ có 1 `read_file` rồi `invoke_subagent`.

Chưa đủ: phụ kiện vẫn tách rời; nhân vật thứ hai trong ref bị chép sang (mục 3).

## 3. Quy tắc brief rút ra (ĐỀ XUẤT; hiệu quả UNVERIFIED cho tới khi thí điểm)

1. **Ref chỉ chứa đúng một nhân vật/tư thế cần giữ.** `ref.jpg` của `art-016` có 2 sprite (người ngồi + Claude) → `gen1_a` ra 2 nhân vật (MEASURED). Ref mới: khung cắt sát một sprite, nền `#FF00FF` phẳng, cùng tỉ lệ pixel như trong cảnh.
2. **Không mâu thuẫn trong prompt.** Bản `_front2` vừa cấm subagent vừa yêu cầu gọi công cụ mà agent nói là không có → từ chối (nhóm B, tương quan). Dùng một chỉ dẫn: "Không dùng shell. Dùng công cụ tạo ảnh có sẵn (image-generator là được)". Không cấm `invoke_subagent`.
3. **Phụ kiện dính người:** "mug held in the hand, touching the body; no floating objects; no steam" (UNVERIFIED; bỏ hơi nước vì tách rời ở cả hai ảnh).
4. **Một cỡ cố định theo loại** (người ngồi: 1376×768 cùng ref; vật đơn: 1024×1024 theo sổ tay mục 7) và ghi ở CANVAS.
5. **Lề trống đều quanh nhân vật** để tách và cắt dễ.
6. Giữ `OUTPUT: exactly ONE image` (đã là dòng chuẩn của brief-guide) nhưng không coi là bảo đảm: sau chạy phải đếm file, và ra nhiều ảnh là sai lệch phải ghi lại (mục 4).

## 4. Kiểm trước và kiểm sau (câu hỏi 3). TOÀN BỘ là ĐỀ XUẤT: chưa triển khai, chưa kiểm chứng

Trạng thái: chưa có script nghiệm thu nào trong repo. Các ngưỡng bên dưới là giá trị tạm, chưa kiểm chứng; chúng chưa được dùng làm cổng nghiệm thu. Các giới hạn đã biết (Sol, mục 10.1) được nêu ngay trong từng mục.

### Kiểm trước (không gọi model)
- [ ] `ref.jpg` đúng cỡ, nền phẳng `#FF00FF` (nhiễu ≤ 2). **Đúng 1 nhân vật**: không đếm được bằng thành phần liên thông (hai người chạm nhau bị gộp, tay rời bị tách); kiểm bằng mắt trước khi chạy hoặc bằng cách đo khác chưa định nghĩa.
- [ ] Thư mục chạy (làm việc của agy) nằm NGOÀI repo, chỉ có `ref.jpg` và `prompt.txt` (như `art-016`). Đây là thư mục làm việc tạm, KHÁC với thư mục kết quả và bằng chứng: chính sách OWNER yêu cầu mỗi agent một thư mục đầu ra riêng dưới `runs/` (không dùng chung, không ghi chồng), nơi chép ảnh cuối, `ledger.log` và `events.jsonl`.
- [ ] Prompt có `OUTPUT: exactly ONE image`; không có cặp lệnh mâu thuẫn (mục 3.2); ghi "same size as ref".
- [ ] Ghi sẵn vào sổ: lệnh, giờ bắt đầu UTC, model (và đủ trường của CHÍNH SÁCH OWNER mục 6 ở đầu tài liệu).
- [ ] **Chụp danh sách thư mục `brain/<conversation_id>/` (hoặc toàn `brain/`) trước khi chạy**, để phân biệt ảnh mới với ảnh cũ sau chạy.
- [ ] **Cổng sau 429 (ĐỀ XUẤT, không phải luật):** nếu lượt gần nhất báo 429 thì dừng, không gọi lại ngay, và hỏi OWNER; chỉ một lượt đang chạy mỗi lúc. KHÔNG có ngưỡng theo số lượt/15 phút nào được bằng chứng ủng hộ (mục 10.5); giãn lượt cũng không bảo đảm thành công.

### Kiểm sau (ngay khi `agy` thoát)
1. **Đếm ảnh MỚI** trong thư mục brain (so với danh sách chụp trước chạy; kiểm mtime sau giờ bắt đầu; loại ảnh cũ/dở). Chỉ đếm một thư mục chưa đủ: `pilot_sol` cho thấy thư mục có thể chứa ảnh dù phản hồi chỉ ghi "Awaiting". **Làm HAI kiểm tra độc lập trên MỌI lượt, kể cả khi lượt có ảnh:** (a) đếm ảnh mới như trên; (b) tìm `429` (và `503`) trong `result.response`. Kết quả của (a) không quyết định có chạy (b) và ngược lại, vì `status` vẫn là SUCCESS ở lượt 429 và có báo cáo 503 mà ảnh vẫn được tạo (mục 9). Ghi cả hai kết quả vào sổ. Nếu (a) = 0 ảnh thì ghi nguyên nhân (429 hay khác) và DỪNG. Nếu có 429 mà vẫn có ảnh, ghi cả hai, không tự dùng ảnh. Ảnh nằm ngoài dự kiến hoặc đến muộn → ghi lại, không tự dùng.
   - **Ra 2 ảnh trở lên là sai lệch so với "1 lượt = 1 sản phẩm"**, không phải một lựa chọn thành công. Ghi "ra N" vào sổ, KHÔNG tự chọn một ảnh làm kết quả; việc dùng được ảnh nào (nếu có) là quyết định của OWNER. Lượt đó vẫn tính vào ngân sách đã duyệt.
2. **Kích thước** đúng cỡ khai (ví dụ 1376×768).
3. **Nền và viền:** khoảng cách tới `#FF00FF`, ngưỡng tách 150 (chỉ kiểm chứng trên 2 ảnh); viền ảnh không chứa pixel tiền cảnh (hoặc ≤ 0,1 %). Giới hạn đã biết: chưa phát hiện magenta lẫn trong người, lỗ thủng, quầng; script mẫu chỉ in số, chưa ép ngưỡng.
4. **Số nhân vật:** thành phần liên thông KHÔNG đáng tin để đếm người. Hướng thay thế cần thiết kế và kiểm chứng: so khung hình với ref (bbox, silhouette), kèm người duyệt bằng mắt. Quy tắc "phụ kiện rời < 15 % tiền cảnh và cách người ≤ 40 px" trong bản đầu mâu thuẫn với giới hạn trên và coi như bị rút lại.
5. **Cao so với ref:** `H_gen / H_ref` trong [0,95; 1,05] (ngưỡng tạm, chưa kiểm chứng).
6. **Ghép vào cảnh:** cần định nghĩa rõ phép co từ ảnh gen (~445 px) về cỡ cảnh, hộp tham chiếu theo tư thế và điểm neo (ghế/sàn); các thứ này CHƯA được xác định. Kỳ vọng tham khảo từ checkpoint mục 6: **người đứng ≈111 px, ngồi ≈72 px**; ngưỡng ±6 % là tạm, chưa kiểm chứng. Mông/chân chạm mặt ghế, không lơ lửng, không chìm.
7. **Dư thừa:** không chữ, không nội thất (gợi ý bằng mật độ chi tiết nhỏ, không phải bằng chứng).
8. **SHA256 đầy đủ của mọi ảnh vào ra và của ẢNH CUỐI sau mọi bước lọc/dọn.** Điểm Vision và việc OWNER duyệt phải gắn với đúng SHA256 của ảnh cuối (bài học `art-016`: bản lọc cuối chưa được chấm).

Script chạy thử cục bộ trên `art-016` là phân tích thăm dò, không phải nghiệm thu. MEASURED: ref có 4 thành phần, cao 438; `gen1_a` 3 thành phần (thấy 2 nhân vật); `gen1_b` 2 thành phần (người + cốc/đĩa tách), cao 446; nền trung bình cách `#FF00FF` 8–13. Chính các số này cho thấy đếm thành phần không tương ứng đếm người (ref 4 thành phần cho 2 sprite).
Bản chạy nằm ở thư mục tạm của phiên nghiên cứu: `C:\Users\admin\AppData\Local\Temp\claude\eb62f474e21d65b3\9fc4fae1-5de7-48a8-9e6a-ea9467327faa\scratchpad\postflight.py` (chưa vào repo; xem mục 7, quyết định 4). Khung mã (chưa chạy được như nghiệm thu, chỉ minh hoạ hướng):

```python
import sys, numpy as np
from PIL import Image
def check(p, want=(1376,768)):
    a = np.asarray(Image.open(p).convert('RGB')).astype(int)
    d = np.abs(a - np.array([255,0,255])).sum(2)       # khoang cach toi #FF00FF
    fg = d > 150                                       # tien canh
    border = np.concatenate([d[0], d[-1], d[:,0], d[:,-1]])
    # dem thanh phan lien thong 8-ke (BFS thuan numpy, scipy khong co san) -> so thanh phan (KHONG phai so nguoi)
    # ys,xs = np.where(fg); cao = ys.max()-ys.min()+1; so voi ref
    # ghep len room_empty.jpg o toa do ghe de so cao 111 / 72 px (can dinh nghia phep co va diem neo)
```

## 5. Bảng chấm Vision cố định và ngưỡng nhận (câu hỏi 4)

Quy trình hiện có (MEASURED, checkpoint mục 5): ảnh vào là ảnh cắt cảnh "trước/sau" cùng khung, chấm bằng `agy` Vision. Mỗi lượt chấm cũng là một lượt gọi `agy` ngoài và phải đếm vào ngân sách đã duyệt.

Bảng (ĐỀ XUẤT, dựa trên bảng đang dùng ở `art-016`): mỗi mục 1–10, kèm đúng 3 điểm yếu; tổng /50:

| Mục | Câu hỏi |
|---|---|
| style | cùng nét pixel-art, viền, bảng màu, ánh sáng trên-trái với cảnh |
| scale | cao/rộng khớp người và đồ vật xung quanh (đứng ≈111 px, ngồi ≈72 px) |
| seating/pose | tư thế đúng loại, mông-chân chạm đúng vật, không lơ lửng |
| identity | đúng nhân vật (tóc, vương miện, áo choàng) |
| cleanliness | viền sạch, không quầng magenta, không vật thừa, không chữ |

Ngưỡng nhận **ĐỀ XUẤT, chưa OWNER duyệt, chưa kiểm chứng**: tổng ≥ 40/50 và không mục nào < 6. Lý do: bản PR #29 đạt 36/50 với clean 6 và seating 6; ngưỡng 40 đòi hơn mức đó; chặn từng mục để mục yếu (clean 3 ở lượt đầu) không bị trung bình che. Điểm Vision chỉ để sàng lọc; **OWNER duyệt bằng mắt là quyết định cuối** (checkpoint mục 7).
Chỉ chấm ảnh đã qua kiểm sau (ĐỀ XUẤT). Cố định prompt chấm và cùng khung ghép. Độ lặp lại của điểm Vision chưa đo (UNVERIFIED; mới có hai mẫu).

## 6. Ngân sách và thí điểm (câu hỏi 5). TOÀN BỘ là ĐỀ XUẤT; không có số nào được duyệt

Luật hiện hành là CHÍNH SÁCH OWNER ở đầu tài liệu: OWNER nêu số bằng chữ trước lượt trả phí đầu; 1 lượt ngoài = 1 sản phẩm; tối đa 1 lần làm lại cho mỗi loại tài sản sau khi đổi 1 điều kiện; không thử mù; tối đa 2 agent song song. Phần dưới chỉ là gợi ý để OWNER chọn số; không phải phê duyệt và không tạo ngân sách.

Gợi ý cho **một tài sản** (chưa duyệt):
| Lượt | Mục đích |
|---|---|
| 1 | Tạo |
| 2 | Chấm Vision (ảnh đã qua kiểm sau) |
| 3 | Làm lại, chỉ khi lượt 2 dưới ngưỡng, hoặc sau lỗi nhóm B/D mà OWNER đã được hỏi và đồng ý; đổi ĐÚNG 1 điều kiện (ref hoặc 1 dòng NEGATIVE) |
| 4 | Chấm lại |
Trần đề xuất: 4 lượt ngoài/tài sản (`art-016` dùng 3 và không còn ngân sách chấm lại bản dọn cuối).
**Nhánh lỗi (ĐỀ XUẤT, khớp mục 4 và 10.4):** lượt không có ảnh được chấp nhận (nhóm A, B, C) thì KHÔNG chạy lượt 2 (không có gì để chấm); lượt ra nhiều ảnh (nhóm D) thì dừng và hỏi OWNER trước bất kỳ lượt nào tiếp theo. Chỉ một lần làm lại cho mỗi loại tài sản, theo chính sách OWNER.

**Mọi lượt ngoài đều tính vào ngân sách đã duyệt**, kể cả lượt 429 không ảnh, lượt ra nhiều ảnh và lượt chấm. Lượt 429 không được miễn trừ khỏi trần làm lại (nhận xét của Sol; chưa có quyết định nào của OWNER cho miễn trừ). Việc lượt 429 có bị tính phí hay không là UNVERIFIED và là câu hỏi riêng (không ảnh hưởng việc đếm lượt). Sau 429: dừng, hỏi OWNER trước khi chạy lại (ĐỀ XUẤT).
**Song song:** chính sách OWNER cho tối đa 2 agent. Đề xuất vận hành thận trọng hơn: một agent mỗi lúc cho tới khi thí điểm đo xong; hai agent chung quota nên có thể gây 429 sớm hơn (UNVERIFIED, mới là nhất quán với `art-008` chạy 2 lane).

**Thí điểm (ĐỀ XUẤT):** 1 lượt tạo (Claude ngồi, ref sạch một sprite) + kiểm sau + 1 lượt chấm = 2 lượt ngoài. Đạt khi: đúng 1 ảnh, qua 8 mục kiểm sau (khi chúng đã được triển khai và kiểm chứng), Vision ≥ ngưỡng. Không đạt: ghi tiêu chí hỏng, sửa brief, không chạy tiếp.
Gợi ý cho đợt thí điểm một tài sản: 4 lượt ngoài (tạo, chấm, làm lại MỘT lần, chấm lại). Nếu OWNER muốn thêm lượt dự phòng, đó là lượt cho một tài sản hoặc loại khác hoặc cho lượt không ra ảnh; dự phòng KHÔNG mở rộng giới hạn một lần làm lại mỗi loại tài sản. OWNER quyết số; chưa có số được duyệt thì không lượt trả phí nào được chạy.

## 7. Việc cần OWNER quyết (câu hỏi 6), mỗi mục một quyết định

1. **Số lượt ngoài được duyệt** (đề xuất tham khảo: thí điểm 2; cả đợt 6). Chưa có số này thì không lượt trả phí nào được chạy.
2. **Ngưỡng nhận:** ≥ 40/50 và mục thấp nhất ≥ 6?
3. **Khi gặp 429:** dừng và chờ (đề xuất), chuyển Gemini web (OWNER tự dán), hay ComfyUI (cần OWNER OK riêng)? Không có đường dự phòng nào tự được dùng.
4. **Thêm script postflight vào repo?** Phiên nghiên cứu chưa thêm; script ở thư mục tạm; và cần thiết kế lại các phép kiểm có giới hạn ở mục 4.
5. **Cỡ ảnh chuẩn:** 1376×768 cho người ngồi, 1024×1024 cho vật đơn?
6. **Song song:** một agent (đề xuất thận trọng) hay tối đa 2 như luật, sau khi thí điểm đo hạn mức?
7. **Ra nhiều ảnh:** coi là sai lệch phải dừng và hỏi OWNER (như mục 4), hay quy tắc khác?

## 8. Chưa xác minh

- Hạn mức thật của `gemini-3.1-flash-image` qua `agy` (theo dự án hay tài khoản; lượt/phút); lượt 429 có bị tính phí không; 429 là hết quota riêng hay nghẽn chung.
- Vì sao `art-016` vẫn ra ảnh dù prompt cấm "delegate to subagents". `ledger.log` ghi `invoke_subagent x2`, còn luồng ngoài `events.jsonl` chỉ có 1 lần gọi (step 4); số lần gọi nội bộ UNVERIFIED.
- Nguyên nhân thật nhóm C ("Awaiting…" không ảnh).
- Độ lặp lại điểm Vision; hiệu quả thật của quy tắc brief mục 3 (chưa chạy lượt nào).
- Điều kiện ra đúng 1 ảnh (ngoài việc giảm ref về một nhân vật).
- Nguồn gốc câu reset: là lời model chứ không phải header API (xem 10.5).
- Runtime của lượt DeepSeek Flash dùng để phân tích (variant `#max`, model hiệu lực): UNVERIFIED (xem 10.5).
- Việc từng lượt model do các phiên con chạy trong đợt nghiên cứu có được OWNER duyệt riêng hay không, và token/chi phí thật: chưa ghi nhận (xem 10.0).

## 9. Bổ sung từ tìm kiếm web (2026-11-13; toàn bộ UNVERIFIED: về nguyên nhân và hạn mức 429 chỉ có diễn đàn/blog, không có tài liệu Google chính thức xác nhận; các liên kết Google/Runware về cách viết prompt là hướng dẫn của nhà cung cấp, chưa kiểm bằng lượt chạy của repo)

Không có cách bảo đảm "không bao giờ lỗi". Chỉ có thể giảm lỗi do mình gây, và biến lỗi phía dịch vụ thành lỗi phát hiện sớm, rẻ.

Tìm thấy:
- 429 `RESOURCE_EXHAUSTED` trên `gemini-3.1-flash-image` qua `generate_image` của Antigravity bị nhiều người báo, kể cả gói Google AI Pro và quota hiển thị còn; model chữ cùng máy vẫn chạy. Có giả thuyết hạn mức ảnh riêng (có thể 0 IPM) hoặc nghẽn dung lượng chung, không phải hết quota của mình. Thời gian reset báo rất khác nhau (vài giây đến nhiều ngày). Google chưa xác nhận.
  https://discuss.ai.google.dev/t/bug-continuous-429-resource-exhausted-on-gemini-3-1-flash-image-for-google-ai-pro-plan/179459
  https://discuss.ai.google.dev/t/persistent-429-rate-limit-exceeded-when-using-generate-image-with-gemini-3-1-flash-image-in-google-antigravity-2-11-0/179942
- Có báo cáo `generate_image` trả 503 nhưng ảnh VẪN được tạo và lưu (và tốn quota). Vì vậy kiểm sau phải đếm file trong thư mục `brain/<conversation_id>/` bất kể thông báo lỗi.
  https://discuss.ai.google.dev/t/generate-image-returns-503-error-but-image-generates-successfully-in-ui-consumes-quota/121899
- `agy -p` (headless) là tính năng được hỗ trợ cho script/CI.
  https://discuss.ai.google.dev/t/is-it-allowed-for-an-open-source-tool-to-call-the-official-agy-cli-in-headless-mode/183429
- Hướng dẫn kiểm tra quota: xem % còn lại và giờ reset trong bộ chọn model hoặc `/usage`; 429 cũng có thể là nghẽn dung lượng chung, và credits không bảo đảm có dung lượng. https://agentpedia.codes/blog/antigravity-model-capacity-exhausted-fix . Chưa xác minh `agy -p "/usage"` có tốn token hay không: KHÔNG chạy trước khi OWNER cho phép.
- Nhất quán nhân vật (Google, Runware): ảnh tham chiếu nói "giữ cái gì", prompt nói "đổi cái gì"; liệt kê rõ đặc điểm nhận dạng (tóc, mũ, áo); ảnh tham chiếu trung tính; cần kiểm bằng mắt, không có bảo đảm. Sprite: tối đa khoảng 9 đối tượng mỗi yêu cầu, giữ nguyên phong cách/tỉ lệ/bảng màu, tạo dải từ một khung neo.
  https://blog.google/products/gemini/image-generation-prompting-tips/
  https://runware.ai/docs/models/google-nano-banana-2/guides/character-consistency
- Không tìm thấy nguồn nào về nền magenta/chroma key cho Gemini: đó vẫn là kinh nghiệm riêng của repo (MEASURED ở `art-016` là tách được).

Hệ quả cho quy trình (ĐỀ XUẤT):
1. **Phân biệt lỗi mình gây và lỗi dịch vụ.** Lỗi mình gây (ref 2 nhân vật, prompt mâu thuẫn, phụ kiện rời) có thể giảm bằng mục 3. Lỗi 429/503 phía dịch vụ không sửa được bằng prompt: chỉ có thể dừng sớm.
2. **Không thử lại 429 theo vòng lặp**, kể cả "thử lại một lần" ngay (khớp luật OWNER: không thử mù). Việc chờ tới giờ reset ghi trong thông báo là gợi ý, không phải bảo đảm (mục 10.5).
3. **Thêm vào kiểm sau:** đếm file ảnh trước, mới đọc thông báo lỗi (trường hợp 503 mà vẫn có ảnh).
4. **Một lượt gọi nhỏ, một sản phẩm, ít tham chiếu (1 ảnh)** khớp với khuyến nghị công khai về tải token/ảnh tham chiếu.
5. **Điều cần đo bằng thí điểm (chưa biết):** hạn mức ảnh thật của tài khoản này. Ngưỡng "90 phút / 6 lượt trong 15 phút" ở bản đầu là đoán và đã bị bỏ; sổ cũ cũng không cho phép suy ra ngưỡng nào (mục 10.5). Thí điểm nên ghi giờ UTC và kết quả mỗi lượt.
6. **Đường dự phòng khi dịch vụ lỗi kéo dài (cần OWNER quyết, không tự dùng):** Gemini web (OWNER dán) hoặc ComfyUI (cần OWNER OK riêng).

## 10. Kết quả 4 phiên nghiên cứu (2026-11-13) và đối soát playbook

Nguồn: ghi chú trong `side-session-notes/local_f57dce4a-.../` (`sol-review.md`, `agy-quota.md`, `agy-brief.md`, `ds-ledger.md`). Người chỉnh tài liệu này chưa đọc lại các ghi chú đó; các số dưới đây theo báo cáo của phiên nghiên cứu.

### 10.0 Phạm vi và trạng thái của chính đợt nghiên cứu
- Phiên nghiên cứu được giao chỉ đọc, 0 lượt `agy`/trả phí. Nhưng ghi chú mục 10 cho thấy các phiên con đã chạy lượt mô hình: mỗi phiên `agy` (A: hạn mức, B: brief) chạy đúng 1 lượt `agy` (không 429, 0 ảnh); Sol chạy `codex exec` (read-only, 264 s, exit 0); DeepSeek Flash chạy nền (trần 15 phút), ít nhất một lượt. Do đó KHÔNG được ghi là "0 token/0 lượt trả phí" cho cả đợt.
- Chưa ghi nhận trong tài liệu: OWNER có duyệt từng lượt ấy hay không, số lượt ngoài và token/chi phí thật. Các lượt này cũng không nằm trong bất kỳ ngân sách nào ở mục 6.
- Phiên DeepSeek: model/variant hiệu lực và `#max` KHÔNG được xác nhận trong lượt này (thiếu bằng chứng runtime theo yêu cầu "ghi nhận model/variant, session, exit, timeout, tool"). Coi lượt phân tích đó là UNVERIFIED về runtime; con số của nó chỉ đáng tin vì phiên nghiên cứu kiểm lại bằng script độc lập. `#max` đã được xác minh trước đó ở lần chạy riêng (một worker, ngày 2026-11-12) không đại diện cho lượt này.

### 10.1 Sol (codex, read-only, 264 s, exit 0) xác nhận và chỉ ra lỗ hổng
- Xác nhận MEASURED: 38 lượt / 16 lượt 429 / 3 từ chối. Chấm 33/50 và 36/50, ảnh 1376×768 đúng.
- Đã đưa vào mục 0–4 ở trên: (a) "Awaiting" không chứng minh 0 ảnh (`pilot_sol` có 2 JPG); (b) `art-016` chỉ 1 lần `invoke_subagent` ở luồng ngoài; (c) giờ reset từ thông báo không phải bằng chứng cứng (mục 10.5); (d) ngày thành công của `art-012` là 11-10, không phải 11-12 (đã bỏ chi tiết ngày khỏi bảng); (e) `generate_image` có trong danh sách công cụ của lượt bị từ chối.
- Hạn chế của phép kiểm sau (đã phản ánh ở mục 4 là CHƯA giải quyết, cần làm trước khi dùng làm cổng nghiệm thu):
  1. Đếm thành phần liên thông không đếm được người; mâu thuẫn quy tắc phụ kiện 2–15 %. Cần cách đo khác (ví dụ so khung hình với ref).
  2. Kiểm nền/viền không phát hiện magenta lẫn trong người, lỗ thủng, quầng; script chỉ in số, chưa ép ngưỡng.
  3. Chưa nêu phép co từ ảnh gen (~445 px) về cỡ cảnh (~72/111 px), hộp tham chiếu theo tư thế và điểm neo.
  4. Phải bảo vệ khỏi ảnh đến muộn/cũ/dở; chỉ đếm một thư mục chưa đủ (`pilot_sol`).
  5. Chấm điểm và OWNER duyệt phải gắn với SHA256 của đúng ảnh cuối (`art-016` bản lọc cuối chưa được chấm).
- Lệch so với CHÍNH SÁCH OWNER: "ra 2 ảnh rồi chọn" yếu hơn "1 lượt = 1 sản phẩm"; lượt 429 không được miễn trừ khỏi trần làm lại; phải ghi đủ lệnh, session id, SHA256 đầy đủ, số lần gọi nội bộ, thời gian cho MỌI lượt (kể cả chấm). Ledger `art-016` hiện cắt SHA và thiếu lệnh/lần gọi nội bộ của hai lượt chấm.

### 10.2 agy A (hạn mức): toàn bộ do agy tự gán nhãn, CHƯA kiểm URL
- Claim: `/usage` (alias `/quota`) trong TUI xem quota 5 giờ cuốn chiếu và trần tuần; `agy -p "/usage"` không in sạch và có thể tốn một yêu cầu model. Có công cụ cộng đồng `agy-quota` (github tingyi365/agy-quota) đọc token OAuth cục bộ để hỏi backend quota không cần chạy model: **rủi ro bảo mật (đọc token), không dùng khi chưa OWNER duyệt**.
- Claim: ảnh `gemini-3.1-flash-image` bị giới hạn nhiều chiều (RPM, IPM, TPM, RPD) và chi tiêu cuốn chiếu 10 phút; credits (`useG1Credits`) giúp khi hết quota nền nhưng KHÔNG giúp giới hạn tốc độ/burst hay 503; headless chạy ở tốc độ máy nên dễ dính burst. Quota theo tài khoản khi dùng OAuth. Các điểm "free tier không có hạn mức ảnh", công thức backoff, "10-15 s giữa lượt", "$10/10 phút", lệnh `/credits` là suy diễn của agy: UNVERIFIED và KHÔNG được dùng làm quy tắc.
- Hệ quả (ĐỀ XUẤT): kiểm tra quota bằng cách OWNER tự mở `/usage` trong TUI (chưa xác minh có tốn token; do OWNER quyết và làm), thay vì script. Chưa có số giãn lượt nào được ủng hộ bằng bằng chứng.

### 10.3 agy B (brief): nguồn yếu (chỉ 3 URL sâu thật: cloud.google.com image-generation-best-practices, ai.google.dev prompting-strategies, ai.google.dev image-generation)
- Ref chỉ một nhân vật và ghi "chỉ giữ X, bỏ mọi hình khác"; dùng động từ tiếp xúc cho phụ kiện ("gripped in both hands"); "same camera angle, silhouette, posture"; thuật ngữ isometric chính xác. Phù hợp mục 3, vẫn UNVERIFIED về hiệu quả.
- Magenta ít lem hơn xanh lá: chỉ là kinh nghiệm cộng đồng, không có nguồn chính thức. Việc `candidate_count>1` gây lỗi 400: chưa xác minh, và `agy -p` có thể không cho chỉnh tham số này.

### 10.4 Thay đổi đề xuất cho quy trình (ĐỀ XUẤT, chờ OWNER duyệt; không phải chính sách)
1. Một agent mỗi lúc và dừng sau 429. KHÔNG có số khoảng giãn lượt nào được bằng chứng ủng hộ (phân tích 38 lượt không cho ra ngưỡng, mục 10.5); giãn lượt không bảo đảm tránh 429.
2. Ra nhiều ảnh là sai lệch phải ghi và hỏi OWNER, không phải đường đạt; lượt đó vẫn tính vào ngân sách (khớp mục 4).
3. Kiểm sau: đo bằng so khung hình với ref thay vì đếm thành phần; kiểm magenta bên trong người; ghi phép co và điểm neo; kiểm mtime ảnh sau lượt.
4. Sổ ghi mỗi lượt (kể cả chấm) là BẮT BUỘC theo `AGENTS.md`, không phải đề xuất. Chỉ phần thêm này là đề xuất: SHA256 đầy đủ (không cắt), và gắn điểm chấm cùng bản duyệt với hash của ảnh cuối.

### 10.5 DeepSeek Flash (phân tích sổ 38 lượt; `ds-ledger.md`). Số liệu được phiên nghiên cứu kiểm lại bằng script độc lập
- Cảnh báo: DeepSeek không xác nhận được variant `#max` có hiệu lực thật (runtime UNVERIFIED, mục 10.0); `events.jsonl` KHÔNG có timestamp, giờ bắt đầu chỉ là suy ra từ mtime trừ thời lượng (xấp xỉ). Phân loại và đếm dưới đây do phiên nghiên cứu kiểm lại bằng script độc lập; Codex Master và người chỉnh tài liệu chưa tự kiểm.
- Phân lớp lại 38 lượt: **16 ok, 16 429, 3 từ chối subagent, 2 ra 2 ảnh (`art-008/pilot_sol` và `art-016`), 1 "Awaiting" thật sự 0 ảnh**. Mọi lượt 429 đều 0 ảnh; mọi lượt `ok` đều đúng 1 ảnh.
- **Hai cụm reset (quan sát phụ thuộc nhau):** 11 lượt 429 thuộc mốc reset khoảng `10:12:30Z`, 5 lượt thuộc mốc khoảng `15:12:30Z` (ngày 11-10; hai mốc cách nhau đúng 5 giờ, chỉ 2 mẫu nên không kết luận chu kỳ). Giờ là xấp xỉ suy ra từ mtime. Chỉ có 2 lần 429 "đầu tiên" là sự kiện tương đối độc lập; 14 lần còn lại là gọi tiếp khi đã bị chặn nên không độc lập, và không nên đếm như 16 mẫu độc lập.
- **Nguồn gốc câu reset chưa xác minh:** giờ reset lấy từ văn bản mà model trích trong phản hồi, không phải header API hay trường có cấu trúc của dịch vụ; chưa biết định dạng, đơn vị quota hay độ tin cậy.
- **Không có ngưỡng theo số lượt**: lượt 429 đầu tiên xảy ra ở n15/n60 = 8/8 (08:08) và 1/1 (13:30); một lượt 429 và một lượt `ok` có giờ bắt đầu suy ra cách nhau khoảng 0,77 s (ước tính từ mtime, không phải đo trực tiếp). Quy tắc đếm tốt nhất trong mẫu (≥10 lượt/15 phút hoặc ≥14/60 phút) chỉ bắt 2/16 lượt 429. Ngưỡng "6 lượt/15 phút" ở bản đầu không có cơ sở và đã bỏ.
- **Chờ đến giờ reset đã báo (ĐỀ XUẤT, hồi tố):** nếu cụ thể là chờ đến mốc reset được báo trong thông báo rồi mới chạy lại, thì trong mẫu này 14 lượt 429 sau (các lượt gọi tiếp khi đã bị chặn) và 5 lượt vốn ra ảnh sẽ bị bỏ qua. Con số là suy ra hồi tố từ số đếm của phiên nghiên cứu và giờ ước tính từ mtime; chưa được kiểm lại, và việc 5 lượt ra ảnh bị bỏ qua cho thấy cái giá của quy tắc này. Quy tắc dừng sau 429 (mục 4) là một đề xuất khác và chưa được đo riêng. Ngay cả giờ reset cũng không phải bức tường cứng (`pilot_sol` ra ảnh khoảng 75 phút trước mốc reset). Không có bằng chứng rằng giãn lượt hay chờ đúng mốc bảo đảm thành công.
- Prompt: cả 3 lượt có câu "FORBIDDEN to use invoke_subagent" đều từ chối. Câu "không subagent" nói chung có ở 94 % lượt 429 so với 31 % lượt `ok`, nhưng bị nhiễu bởi thời gian (prompt đổi theo thời gian, lượt `ok` chủ yếu sớm hơn): chỉ là tương quan, không nhân quả. Prompt dài hơn ở nhóm lỗi (~1730 so với ~1360 ký tự), cũng chỉ tương quan.
- Giới hạn: một tài khoản/model, các lượt chạy chồng nhau, đơn vị quota UNKNOWN.

### 10.6 Kết luận thực tế sau cả 4 phiên (tất cả ĐỀ XUẤT; không phải chính sách)
Không có bảo đảm "không bao giờ lỗi". Những điều nên làm được đề xuất: (1) mọi lượt ra ảnh phải đếm file mới, không tin `status`; (2) gặp 429 thì dừng và hỏi OWNER, không thử lại; (3) một lượt một lúc cho tới khi thí điểm có số đo; (4) brief đúng mục 3 (ref một nhân vật, không cấm cứng subagent); (5) kiểm sau gắn với SHA256 ảnh cuối và sửa các lỗ hổng ở 10.1 trước khi dùng làm cổng; (6) ra nhiều ảnh = sai lệch, mọi lượt tính vào ngân sách. Ngân sách, ngưỡng điểm, thí điểm và đường dự phòng vẫn chờ OWNER; phần còn lại cần thí điểm có số đo (2 lượt đã gợi ý, chưa duyệt).
