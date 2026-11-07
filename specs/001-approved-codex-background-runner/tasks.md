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

### T007 · MCP isolation validation

- Both native binaries (0.165.0 and 0.167.0-alpha.3.2) resolve
  `node_repl` from user config and `cua_repl` from the bundled
  Unified Computer Use plugin. Hốc List and the inspected system path
  supplied no config files. No alternate named profile was selected.
- `mcp_servers={}` leaves both enabled. `mcp_servers.node_repl.enabled=false`
  works. Overriding the plugin-only `cua_repl` entry by name fails config
  loading. With hooks, plugins, remote plugins and automatic skill MCP
  dependency installation disabled for the invocation, the CLI lists
  only the disabled `node_repl` entry.
- An offline App Server fixture verified the effective flags and opened
  a thread without sending a turn. A disabled synthetic MCP remained
  visible as metadata but emitted no startup event and left no process
  marker. The enabled positive control emitted startup events and left
  its marker. The hook marker was absent with hooks disabled.
- An empty MCP layer in a temporary `CODEX_HOME` produced an empty
  thread registry on both binaries, but file-based login there was
  absent. No credentials were copied. MXC again denied write,
  out-of-scope reads and loopback TCP on the synthetic probe.
- **BLOCKED.** App Server fixture evidence does not qualify the runner's
  authenticated `codex exec` transport. Keep T007 and T008 open.
- Vite build, 8 visual tests and 53 IMAO tests passed. The existing
  runner fixture passed Stop, timeout and backend interruption with no
  surviving fixture process. No model turn was sent.

### T007 · Real exec smoke awaiting approval

- `Start-VisualOffice.ps1 -RealRunnerSmoke` enables one fixed task
  at `/?phase4a-smoke=1`. It targets a separate Git root containing
  only the committed synthetic README. Business roots stay blocked.
- Preflight resolved native Codex 0.165.0, verified ChatGPT login in
  the allowlisted child environment, verified the clean README root
  and read it under the named MXC read-only profile. The Windows Job
  host ran the exact native binary with `--version` as a no-model check.
- The UI shows the exact contract, root, model, 60-second timeout
  and quota warning. Edge reached AWAITING_APPROVAL without sending
  an approval. T007/T008 remain open pending real runtime evidence.
