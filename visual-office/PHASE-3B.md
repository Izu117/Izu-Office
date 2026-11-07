# Phase 3B — Chibi Office

Đối chiếu ảnh Văn phòng Chibi do người dùng gửi với ảnh Edge của Izu Office
Phase 3A có ô giao việc.

| Điểm nhìn | Ảnh mẫu Chibi | Izu Office Phase 3A | Quyết định cho Phase 3B |
| --- | --- | --- | --- |
| Tỷ lệ | Đầu và mặt lớn so với thân. Bàn và laptop đọc rõ từ xa. | Nhân vật và tên nhỏ so với ô sàn. | Atlas chibi đầu lớn, bàn laptop có mặt trước nổi, nhãn ngay cạnh nhân vật. |
| Chi tiết văn phòng | Cụm bàn, cây và bảng lớn. Nền ngoài khu làm việc rộng. | Bảng theo khu và vài vật dụng, nhiều mảng sàn tối. | Thêm bàn phối màu theo phòng, cây nhiều lớp, bảng điều phối và để sàn chiếm phần lớn canvas. |
| Màu và ánh sáng | Nền xanh sáng, vùng làm việc tách bằng thảm màu. | Nền xanh đen, sàn xám và chữ sáng. | Nền xanh phấn, ba khu cam, xanh bạc hà và tím. Thanh ứng dụng xanh đậm làm điểm neo. |
| Bố cục | Đội ngũ trái, scene giữa, nhật ký phải. | Scene trái, chi tiết và đội ngũ chung ở cột phải. | Ba cột riêng ở kích thước desktop, hai cột bên tự cuộn. |
| Sidebar nhân viên | Thẻ theo nhóm với chân dung, vai trò, trạng thái. | Danh sách tên và một chấm trạng thái. | Nhóm Điều phối, COTK, Hốc List và AI Trainer. Thẻ có chân dung từ atlas và số việc chờ. |
| Nhật ký | Dòng cập nhật theo thời gian và chi tiết cạnh scene. | Một mục việc mẫu cùng các ghi chú theo agent. | Nhật ký lấy sự kiện từ task đã lưu, phân biệt bản mô phỏng và cập nhật ghi tay. |
| Chatbox | Nằm ở đáy vùng văn phòng và luôn truy cập được. | Nằm dưới canvas và có thể rơi xuống dưới mép màn hình. | Hàng riêng dưới canvas, có dự án, người nhận, nội dung và nút Giao việc. |
| Nhận biết hoạt động | Nhãn sát nhân vật và thông tin bổ sung ở hai bên. | Chấm trên đầu, tên ở chân và chi tiết ở sidebar. | Nhãn trên sàn và thẻ nhân sự cập nhật theo trạng thái mô phỏng. Task cục bộ có trạng thái gửi riêng. |
| Chữ, biểu tượng, hiệu ứng | Chữ đậm, huy hiệu màu, mặt nhân vật và hiệu ứng nhỏ. | Chữ mono nhỏ, giao diện thiên về bảng kỹ thuật. | Chữ giao diện dễ đọc, huy hiệu nguồn gọn, đầu đội mũ hoặc vương miện và khung animation đi, gõ, review. |


## Kiểm tra công cụ hỗ trợ

- OpenCode CLI 2.2.5 từ OpenCode Desktop liệt kê
  `opencode-go/deepseek-v4.1-flash`. Metadata cục bộ trả các biến thể
  `low`, `high`, `max`. Integration Go có 0 kết nối. Credential đã lưu
  thuộc OpenCode Console. Lượt nghiên cứu này không gửi prompt qua Go.
- Hai trợ lý Codex nội bộ rà soát atlas OfficeAI và luồng hàng đợi ở chế độ
  chỉ đọc. Các điểm áp dụng gồm tên animation, lật hướng đi, độ lệch chân,
  tách dự án khỏi camera và giữ ghi chú Phase 3A.
- Antigravity xác nhận `gemini-3.8-flash-high` bằng `agy models`. Phiên
  headless dùng sandbox, chế độ plan và tắt credit dự phòng theo phiên.
  Gemini đọc ảnh PNG mô phỏng. Lượt nhận xét art và nhân vật hết thời gian
  sau khi trả kết quả một phần. Lượt UI/UX sau đó hoàn tất và chỉ ra chữ
  nhỏ cùng cây che nhãn AI Trainer. Bản cuối đã chỉnh hai điểm này.
  Phiên review không có subagent phù hợp được cấu hình, và không thấy
  công cụ tạo ảnh trong lượt headless. Atlas PNG được tạo cục bộ từ mã vẽ.
