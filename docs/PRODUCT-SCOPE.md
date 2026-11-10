# Izu Office · phạm vi chính thức

Izu Office là văn phòng AI cá nhân cho một người dùng. Giao diện Chibi 2.5D hiện có chatbox, ba phòng, task cục bộ, roster, animation demo, activity feed và bàn giao Claude/Codex CLI do người dùng xác nhận. Session metadata chỉ là dấu vết quan sát. Phase 2.6 của IMAO giữ chế độ synthetic/mock. Phase 4A hiện chạy fixture nền, còn Codex trên repo thật bị chặn.

> Root mapping cần được xác minh trước khi mở CLI. Allowlist trong
> cli-bridge.mjs được sửa (IZU-ROOTS-004, nhánh codex/visual-rebuild-concepts)
> sang Projects/LoRA và Projects/COTK-Auto-Bot; chỉ có hiệu lực khi nhánh đó
> được merge. Bảng dưới là đích hiện hành, không tự cấp quyền chạy.

| Phòng | Git root được phép |
| --- | --- |
| LoRA | `G:\AI-Workstation\Projects\LoRA` · LoRA-training |
| Hốc List | `G:\AI-Workstation\Projects\Hoc-List` |
| Auto | `G:\AI-Workstation\Projects\COTK-Auto-Bot` |

Xác minh lại Git root trước khi chạy. AI Trainer, Himoe và COTK Restoration nằm ngoài danh sách phòng. Giữ task lịch sử và quyền riêng từng repo.

- Claude Sonnet (mức Medium) là người điều phối chính, lập kế hoạch và kiểm toán cuối cùng (Master Orchestrator, Planner, Final Auditor), thực hiện audit độc lập. Claude Opus là cố vấn chiến lược có điều kiện (kiến trúc ảnh hưởng lớn, quyết định nhạy cảm về bảo mật, bất đồng chưa giải quyết), không phải bước review bắt buộc. Codex Sol High là Technical Lead, phụ trách code phức tạp, tests, debug, triển khai, refactor, kiến trúc và tích hợp. Thay đổi rủi ro cao cần Claude review trước khi Sol thực thi theo quyền đã duyệt.
- DeepSeek V4.1 Flash (biến thể mặc định; `#max` CLI chấp nhận nhưng lợi ích chưa đo) là worker phân tích mặc định cho nghiên cứu, phân tích log, kiểm tra file, review độc lập và việc nhẹ, chỉ đọc. DeepSeek V4 Pro (`opencode-go/deepseek-v4-pro`, có trong danh mục cục bộ, chưa gọi) dành cho phân tích độc lập khó; hai slot DeepSeek là slot logic, không phải hai nhóm quota riêng. DeepSeek-01/02 là nhóm dùng chung, mặc định tối đa hai phân công đồng thời, cấu hình hiển thị 1/2/4/8. Codex Luna High là worker việc thường và dự phòng khi DeepSeek không khả dụng; Codex Terra Medium/High dành cho computer use/GUI. Luna và Terra CHƯA XÁC MINH (UNVERIFIED) đến khi xác minh kết nối, model ID chính xác và quyền thực thi.
- Định tuyến: đội nhỏ nhất và đường đi ngắn nhất đã xác minh. Dùng công cụ cục bộ, script và test trước; mặc định một worker chính; không ủy quyền vòng tròn, không đồng thuận nhiều agent tự động, không thử lại mù (chẩn đoán, đổi điều kiện liên quan, tối đa thử lại một lần); chỉ chạy song song khi việc độc lập và ở worktree riêng. Sol chỉ giao việc xuống Terra hoặc Luna khi nêu được lý do kỹ thuật và không làm trung gian thuần túy. Contract task bằng tiếng Anh ngắn gọn: TASK / PROJECT / OWNER / OBJECTIVE / CURRENT_STATE / RELEVANT_INPUTS / ALLOWED_ACTIONS / CONSTRAINTS / ACCEPTANCE_CRITERIA / VERIFICATION / EXPECTED_OUTPUT, bỏ trường không liên quan.
- Claude Code điều phối tuyến Claude -> OpenCode CLI -> DeepSeek -> Claude ngoài runtime Izu Office. Không thêm wrapper hay framework điều phối; không cài thêm OpenCode CLI. Khi tuyến trực tiếp vượt qua xác minh, không dùng wrapper cũ `Invoke-GoWorker.ps1` cho phân công mới; giữ log lịch sử, biên nhận và file rollback. Runtime Izu Office tự phân công DeepSeek/Luna/Gemini vẫn ngoài phạm vi, cần feature spec riêng và phê duyệt.
- ĐÃ XÁC MINH ngày 2026-11-09 bằng kiểm tra cục bộ chỉ đọc: có executable `C:\Users\admin\AppData\Local\Programs\ai.opencode.desktop\resources\opencode-cli.exe`, chưa có trên PATH. Runtime `--version` in `opencode v2.2.5`; dùng giá trị này thay cho metadata file 1.4.4. `opencode run` hỗ trợ `--model/-m provider/model#variant`, `--agent`, `--format json`, `--file`, `--session`, `--auto`; danh mục có `opencode-go/deepseek-v4.1-flash`.
- CHƯA XÁC MINH: lợi ích của `#max` so với Flash mặc định (CLI chấp nhận; mỗi loại một mẫu, không phân biệt được); kết nối/model/quyền thực thi Luna; model ID và quyền của Terra, Luna, hành vi DeepSeek V4 Pro và Antigravity Visual Inspector. Mọi lượt thử hoặc benchmark DeepSeek tiếp theo cần OWNER phê duyệt riêng trước mọi lượt gọi trả phí.
- KÍCH HOẠT (quyết định của OWNER 2026-11-10): tuyến DeepSeek chỉ đọc ĐANG HOẠT ĐỘNG cho Flash (`opencode-go/deepseek-v4.1-flash`, biến thể mặc định, không dùng `#max`) qua đúng hai kênh: chạy trong app Izu Office (người dùng bấm, cầu `/__izu/ds`, agent `izu-ro` chặn mọi công cụ, trần 180 giây, có hủy, tối đa 2 lượt song song) và Claude Code -> OpenCode CLI trực tiếp với agent chặn hết tương đương. Gate và bằng chứng: kênh chạy (spec 004 D4, chạy thật); model chính xác (đã chạy); quyền tối thiểu (ép bash/read/skill: 0 sự kiện công cụ được thực thi, `skill` bị từ chối `Permission denied`, canary không lộ); telemetry (token ở `step_finish`; cost báo 0). Quyền dùng quota: OWNER cấp qua chỉ thị bật tuyến, cho lượt người dùng chủ động và phân công thông thường theo quy tắc định tuyến. Chưa đặt hạn mức số lượt gọi nên mức dùng hiển thị theo từng lượt. Benchmark, vòng lặp, chạy tự động hoặc nền, V4 Pro, so sánh `#max` và mọi quyền ghi vẫn cần OWNER phê duyệt riêng.
- Khi gọi: truyền đường dẫn file và ngữ cảnh có mục tiêu, không truyền cả thư mục; một worker khi đủ; tránh vòng Claude -> Codex -> DeepSeek không có lý do kỹ thuật. Không tự động thử lại, thử lại vô hạn hay âm thầm hạ model. Không dùng `--auto` để vượt phê duyệt, không chỉ dựa vào `--agent plan` để cách ly. Không kế thừa giới hạn cũ 200 KB đầu vào hay 1800 giây mỗi job nếu chưa có lý do được kiểm chứng độc lập; mỗi lượt vẫn phải có cơ chế hủy tiến trình rõ ràng, trần được ghi theo từng task đã duyệt, báo lỗi và lưu stdout, stderr, exit code, sự kiện JSON. Giữ các gate phê duyệt, hạn chế truy cập dữ liệu và giới hạn chỉ đọc của Hốc List; không đưa thông tin xác thực vào log hay đầu ra.
- Gemini phụ trách visual/design, review visual/UI/marketing, có thể dùng Impeccable khi được tích hợp hợp lệ. Quyền sửa repo cần được cấp riêng theo chính sách dự án. Giữ quy trình giao việc qua Sol, Gemini chỉ trả findings; tạo ảnh chỉ qua Antigravity và ngân sách lượt gọi đã duyệt; phân tích ảnh không thay thế tạo ảnh, và không chạy cả Inspector lẫn Designer nếu quy trình không cần cả hai.
- Quota Claude và worker bên ngoài được tính riêng. Quan sát và fixture trong Izu Office dùng 0 model token. Bỏ wrapper không đồng nghĩa tăng chất lượng model hay giảm token suy luận. Mức tiết kiệm và mức sử dụng thực tế vẫn UNKNOWN đến khi đo từ telemetry; không nêu phần trăm.
- Chính sách chỉ áp dụng cho Izu Office. Áp dụng toàn cục (dự án khác, `~/.claude`, `~/.config/opencode`, cấu hình toàn cục của agent khác) cần OWNER cho phép riêng, rõ ràng và contract từng dự án.
Người dùng giao task, xem contract và quyền, phê duyệt thao tác thực thi rồi xem log và kết quả. Mở dashboard, quan sát và fixture dùng 0 model token. Lượt chạy thật chỉ dùng phương thức subscription được xác minh và phê duyệt. Nghiệm thu cần bằng chứng riêng về scope, kết quả và tests.

## Backlog

Claude, DeepSeek và Gemini background runner, phối hợp nhiều agent và remote runner chỉ được xem xét bằng feature spec riêng. Enterprise authorization, multi-tenant, cloud orchestration, Kubernetes, Hyper-V runner, API billing mới, agent thường trực và tự động merge/deploy nằm ngoài phạm vi Personal MVP.

## Quy trình

Mỗi phase cần spec, plan và tasks với phạm vi, file dự kiến, acceptance, test và điều kiện dừng. Sau triển khai, rà diff và bằng chứng. Ghi ý tưởng ngoài phạm vi vào backlog, báo yêu cầu chưa đạt và dừng sau phase hiện tại.

Spec Kit project-local được scaffold bằng Specify 1.3.0 và tích hợp Codex/PowerShell. Chạy skill từ Codex. Feature pointer là state cục bộ. Không cần workflow dispatch tự động.

Để chọn feature Phase 4A trong checkout mới, đặt
`$env:SPECIFY_FEATURE_DIRECTORY = 'specs/001-approved-codex-background-runner'`
trước khi chạy script kiểm tra hoặc mở Codex cho feature này.
