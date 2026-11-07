# Izu Office · phạm vi chính thức

Izu Office là văn phòng AI cá nhân cho một người dùng. Giao diện Chibi 2.5D hiện có chatbox, ba phòng, task cục bộ, roster, animation demo, activity feed và bàn giao Claude/Codex CLI do người dùng xác nhận. Session metadata chỉ là dấu vết quan sát. Phase 2.6 của IMAO giữ chế độ synthetic/mock. Phase 4A hiện chạy fixture nền, còn Codex trên repo thật bị chặn.

| Phòng | Git root được phép |
| --- | --- |
| LoRA | `G:\AI-Workstation\Projects\AI_Anime` · LoRA-training |
| Hốc List | `G:\AI-Workstation\Projects\Hoc-List` |
| Auto | `G:\AI-Workstation\Projects\COTK-Auto-Bot-wt-live-harden` |

Xác minh lại Git root trước khi chạy. AI Trainer, Himoe và COTK Restoration nằm ngoài danh sách phòng. Giữ task lịch sử và quyền riêng từng repo.

- Claude Opus Medium là Master Orchestrator, lập kế hoạch và audit quan trọng khi cần.
- Codex Sol là Technical Lead, phụ trách engineering và đề xuất phân công.
- DeepSeek-01/02 là nhóm dùng chung, mặc định tối đa hai phân công đồng thời, cấu hình hiển thị 1/2/4/8. OpenCode Go chưa kết nối. Hốc List giữ giới hạn chỉ đọc.
- Gemini review visual/UI/marketing, có thể dùng Impeccable khi được tích hợp hợp lệ. Quyền sửa repo cần được cấp riêng theo chính sách dự án.

Người dùng giao task, xem contract và quyền, phê duyệt thao tác thực thi rồi xem log và kết quả. Mở dashboard, quan sát và fixture dùng 0 model token. Lượt chạy thật chỉ dùng phương thức subscription được xác minh và phê duyệt. Nghiệm thu cần bằng chứng riêng về scope, kết quả và tests.

## Backlog

Claude, DeepSeek và Gemini background runner, phối hợp nhiều agent và remote runner chỉ được xem xét bằng feature spec riêng. Enterprise authorization, multi-tenant, cloud orchestration, Kubernetes, Hyper-V runner, API billing mới, agent thường trực và tự động merge/deploy nằm ngoài phạm vi Personal MVP.

## Quy trình

Mỗi phase cần spec, plan và tasks với phạm vi, file dự kiến, acceptance, test và điều kiện dừng. Sau triển khai, rà diff và bằng chứng. Ghi ý tưởng ngoài phạm vi vào backlog, báo yêu cầu chưa đạt và dừng sau phase hiện tại.

Spec Kit project-local được scaffold bằng Specify 1.3.0 và tích hợp Codex/PowerShell. Chạy skill từ Codex. Feature pointer là state cục bộ. Không cần workflow dispatch tự động.

Để chọn feature Phase 4A trong checkout mới, đặt
`$env:SPECIFY_FEATURE_DIRECTORY = 'specs/001-approved-codex-background-runner'`
trước khi chạy script kiểm tra hoặc mở Codex cho feature này.
