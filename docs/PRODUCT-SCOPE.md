# Izu Office · phạm vi chính thức

Izu Office là văn phòng AI cá nhân cho một người dùng. Giao diện xem hằng ngày duy nhất là **Bảng giao việc** (Work Board),
chỉ đọc: dùng 0 model token, không có chat, không có khung giao việc và không tự phân công (auto-dispatch). Giao diện 2D/Chibi,
Studio và các scene cũ đã gỡ; bookmark cũ mở thẳng bảng. Riêng `?phase4a-runner` và `?phase4a-smoke` vẫn là các lối vào
runner tách biệt, chỉ mở khi gọi đích danh.

## Dữ liệu bảng đọc

- `GET /__izu/watch` trên loopback, 3 giây một lần khi tab đang mở: phiên Claude Code, agent con, lượt giao việc và
  thread Codex Desktop, chỉ lấy metadata từ transcript cục bộ. Với lệnh giao việc, watcher chỉ lấy nhãn `TASK:` đầu tiên
  (đã lọc bí mật và giới hạn độ dài), không lấy thân lệnh; không gửi nội dung prompt, lệnh hay output.
- Shared Brain (Packet 2, chỉ đọc): trạng thái router trong `ACTIVE_HANDOFF.md` và các mục giới hạn của
  `handoffs/<Project>.md` (cập nhật, cổng đang chờ, bước tiếp theo), đã lọc bí mật, email, UUID và đường dẫn riêng.
  Thiếu hay không đọc được Shared Brain thì bảng vẫn chạy với dữ liệu watcher.

## Dự án theo dõi và runner

Bảng theo dõi 6 dự án (`watchRoots` trong `visual-office/session-watch.mjs`):

| Khóa | Dự án | Thư mục | Runner Phase 4A |
| --- | --- | --- | --- |
| `hoc` | Hốc List | `G:\AI-Workstation\Projects\Hoc-List` | Có trong allowlist |
| `cotk` | COTK | `G:\AI-Workstation\Projects\COTK` | Không |
| `davinci` | Davinci-Edit | `G:\AI-Workstation\LocalAI\Davinci-edit` (không phải Git checkout) | Không |
| `auto` | Auto Bot | `G:\AI-Workstation\Projects\COTK-Auto-Bot` | Có trong allowlist |
| `ocr` | OCR | `G:\AI-Workstation\Projects\OCR` | Không |
| `izu` | Izu Office | `G:\AI-Workstation\Izu Office` | Không |

Allowlist runner Phase 4A (`projectRoots` trong `visual-office/cli-bridge.mjs`) chỉ có `hoc` và `auto`. Theo dõi một
dự án không biến nó thành đích chạy. Runner chỉ vào bằng `?phase4a-runner` / `?phase4a-smoke`; fixture chạy tổng hợp,
còn chạy Codex trên repo thật vẫn **BLOCKED** cho tới khi xác minh cách ly tool/hook. Mọi lượt chạy thật cần Owner duyệt.
Quy tắc chỉ đọc của Hốc List và cổng duyệt riêng của từng repo được giữ nguyên. LoRA đã hủy (2026-12-01) và không còn
trên bảng.

## Phân vai (OWNER 2026-11-29, theo `SHARED_BRAIN/GLOBAL_RULES.md`)

- **Coordinator:** Antigravity / Neon: khám phá, phản biện, brief bằng `graphify`, nghiệm thu tất định.
- **Lead Coder:** Claude Opus 5.5 `medium`.
- **Backend / Worker / Independent Review & Audit:** Codex `gpt-6.2-sol` `high`, tách khỏi người viết mã.
- Fable chỉ dành cho Owner. Một người viết cho mỗi task/worktree; không ủy quyền lồng nhau, không âm thầm đổi model.
  Gọi CLI Claude/Codex luôn có watchdog 5–10 phút.
- **ĐÃ NGỪNG (hết hạn 2026-12-01):** DeepSeek, OpenCode-Go, OpenCode CLI, Flash-01/02, `Flash#max`, `/delegate-code`,
  `/delegate-go`. Không gọi lại; việc đó chuyển cho Claude Opus hoặc Codex `gpt-6.2-sol`.

Routing này không cấp quyền cho lượt chạy trả phí, commit, push, merge hay deploy; mỗi việc đó cần Owner duyệt riêng.
Chi tiết dispatch: `AGENTS.md` và `docs/AI_WORKFLOW.md`.

## Backlog

Background runner cho agent khác, phối hợp nhiều agent, remote runner và mọi tính năng ghi từ bảng chỉ được xem xét
bằng feature spec riêng. Enterprise authorization, multi-tenant, cloud orchestration, agent thường trực và tự động
merge/deploy nằm ngoài phạm vi Personal MVP.

## Quy trình

Mỗi phase có spec, plan và tasks: phạm vi, file dự kiến, acceptance, test và điều kiện dừng. Sau triển khai, rà diff
và bằng chứng; chỉ báo PASS khi đã chạy kiểm tra. Ý tưởng ngoài phạm vi ghi vào backlog.

Spec Kit project-local (Specify 1.3.0, tích hợp Codex/PowerShell). Để chọn feature Phase 4A trong checkout mới, đặt
`$env:SPECIFY_FEATURE_DIRECTORY = 'specs/001-approved-codex-background-runner'` trước khi chạy script kiểm tra.
