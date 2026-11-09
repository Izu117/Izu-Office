# Plan · Approved Codex Read-Only Background Runner

Baseline thực tế: `8ddd20b`, nối tiếp `fe5504c`. Reuse Vite localhost, bridge xác minh Git root, task store và Windows Job từ IMAO. Core IMAO giữ nguyên.

## File dự kiến

- Project-local: `.specify/`, `.agents/skills/speckit-*/`, `docs/PRODUCT-SCOPE.md` và feature folder này.
- Phase 4A: `visual-office/background-runner.mjs`, `runner-host.py`, `Start-VisualOffice.ps1`, `cli-bridge.mjs`, `vite.config.mjs`, `index.html`, `src/main.ts`, `src/runner-ui.ts`, `README.md` và test runner trong `visual-office/tests/`. Baseline đã có các file runtime này. Chỉ sửa khi test hoặc gate cho thấy thiếu sót.

## Gate và test

1. Soát spec và constitution trước khi sửa runtime. Chạy test endpoint với input giả và test Windows lifecycle trên fixture.
2. Kiểm tra CLI phiên bản thực tế, login, probe read-only. Chỉ nối transport Codex sau khi xác minh được hook/MCP/tool isolation và vòng đời của chính tiến trình Codex. Fixture không thay thế bằng chứng này.
3. Build, visual tests và 53 IMAO regression; kiểm tra diff, working tree nghiệp vụ và log kiểm thử. Chuẩn bị pilot bằng văn bản.

**Dừng** ở fixture và pilot chưa gửi nếu bất kỳ gate nào còn thiếu. Rollback bằng quay lại commit baseline trong checkout Izu Office, giữ dữ liệu cục bộ và các repo nghiệp vụ.
