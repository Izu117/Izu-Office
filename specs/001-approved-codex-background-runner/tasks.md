# Tasks · Approved Codex Read-Only Background Runner

- [x] T001 Chốt constitution, scope, spec, plan và điều kiện dừng (FR-005).
- [x] T002 Kiểm tra deny sai task, sai root, prompt thay đổi, approval bị từ chối và restart qua endpoint regression (FR-001, FR-003, SC-001).
- [x] T003 Kiểm tra fixture Windows, JSONL, Stop/timeout và dashboard thụ động theo evidence thực tế (FR-003–005, SC-001/003).
- [x] T004 Xác minh login và probe read-only tổng hợp, ghi giới hạn (FR-002, SC-002).
- [x] T005 Build, regression và kiểm tra diff/repo nghiệp vụ (FR-005, SC-003).
- [x] T006 Chuẩn bị contract Hốc List trong feature folder (SC-004).
- [ ] T007 Gate chạy thật: xác minh cách ly hook/MCP/tool và vòng đời Codex nền. Giữ BLOCKED nếu thiếu (FR-002/003, SC-004).
- [ ] T008 Sau T007, pilot thật chỉ từ phê duyệt của người dùng trên UI (FR-001–004, SC-004).

## Evidence

- Vite build, 8 visual tests and 53 IMAO tests passed. Edge reran the
  fixture lifecycle and recorded no provider requests. Windowless evidence
  (`MainWindowHandle=0`) is from the unchanged Phase 4A runtime baseline.
- Backend interruption during RUNNING yielded UNKNOWN with zero remaining
  fixture processes and no replay. HEAD, status and tracked diff
  fingerprints matched for all three business repositories.
- Codex CLI 0.165.0 reported ChatGPT login. The Windows probe read a
  sentinel and hit PermissionError on write. Hook/MCP/tool isolation for
  the real background transport is still unverified. No pilot was sent.
