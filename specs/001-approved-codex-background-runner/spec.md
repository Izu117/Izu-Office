# Approved Codex Read-Only Background Runner

## User story

Người dùng chọn một trong ba dự án, giao việc cho Sol trong chatbox, xem toàn bộ contract và quyền, rồi phê duyệt. Khi đã xác minh đủ điều kiện, một tiến trình Codex chạy nền không mở terminal. Tiến độ và kết quả về đúng task. Người dùng có thể dừng.

## In scope

- FR-001. Chỉ chạy sau khi người dùng duyệt task ID, project, Git root, prompt, model, READ-ONLY và timeout. Kiểm tra lại root. Approval sai task, hết hạn, bị từ chối hoặc thay đổi đầu vào phải bị từ chối.
- FR-002. Chỉ cho phép Codex qua ChatGPT subscription đã xác minh. Spawn argv, truyền prompt qua stdin, không shell, không bypass. Gate giữ BLOCKED đến khi có bằng chứng về read-only, cô lập hook/MCP/tool và vòng đời cây tiến trình trong chính đường chạy dự kiến.
- FR-003. Một tiến trình nền tối đa. Stop/timeout đóng cả cây. Restart không tự chạy lại và job mất dấu thành UNKNOWN. Không tự retry hoặc nâng quyền.
- FR-004. Nhận JSONL và stderr riêng. Lưu log cục bộ đã lọc, có giới hạn. Kết quả và usage nếu có phải gắn đúng task. COMPLETED cần exit code thành công và sự kiện kết thúc phù hợp. Nghiệm thu riêng.
- FR-005. Quan sát dashboard không tự gọi AI. Giữ visual UI, task storage, session metadata, ba phòng, roster và IMAO Phase 2.6.

## Out of scope

Claude/DeepSeek/Gemini runner, orchestration tự động, IMAO real-provider, quyền ghi, commit/merge tự động, multi-host/remote, billing mới.

## Acceptance

- SC-001. Fixture tái hiện phê duyệt đúng/sai, prompt bị đổi, root sai, Stop/timeout, restart không chạy lại, JSONL đúng task và không mở cửa sổ.
- SC-002. Probe tổng hợp chứng minh đọc được và ghi bị chặn. Chỉ probe thành công không mở gate chạy thật.
- SC-003. Build và regression đạt. Repo nghiệp vụ giữ nguyên. Quan sát và fixture dùng 0 quota.
- SC-004. Chuẩn bị contract pilot Hốc List. Chỉ người dùng được phê duyệt chạy từ UI sau khi tất cả gate đạt. Không coi SC-004 đã chạy thật nếu gate còn đóng.
