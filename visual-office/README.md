# Izu Office Work Board

Izu Office is a TypeScript and Vite Work Board that reads the local session watcher.
The app binds to Windows loopback and shows the last observed activity for each watched project.
The optional Windows runner uses [the Python Windows Job helper](../izu_office/windows_job.py)
to manage its process tree.

## Run on Windows

The **Izu Office** desktop shortcut opens `Open-VisualOffice.ps1`. It shows whether
the local server is running and lets you start it, open the board, or stop it.
Closing the control window leaves the server running. The control window uses the
existing launcher and disables both buttons if another process is using port 4173.

Run the launcher from the repository root with Node.js 22.18 or newer. The optional runner also needs Python 3.12 on `PATH`.

```powershell
# First run installs the locked packages in the ignored lab with scripts disabled.
.\visual-office\Start-VisualOffice.ps1 -Install

# Subsequent runs use the existing lab dependencies.
.\visual-office\Start-VisualOffice.ps1
```

Running the launcher again while Izu Office is up prints the URL and exits with success;
it copies nothing and leaves the server alone. A different process on port 4173, or an
explicit `-Install` / runner switch while the viewer is up, stops with a message instead.

On that second launch it also compares the staged runtime files (not tests, `node_modules`, outputs or
logs) with the lab by content, read-only. If a file differs or is missing it still prints the URL, then
lists the relative paths, says how to refresh the lab, and exits with code **3** (0 = match, 1 = failure).
The running server and the lab are never changed by this check.

Daily launch: `.\visual-office\Start-VisualOffice.ps1`, then open
[Izu Office on localhost](http://127.0.0.1:4173/). The Work Board opens by default,
including from old scene bookmarks. Use `?view=map` to open the signal flow map.
The explicit `?phase4a-runner` and
`?phase4a-smoke` entries open a separate runner page. Stop Vite
with Ctrl+C in its terminal. The script stages source and dependencies under
`runs/phase3a-lab/app`.

The board lists six built-in projects (`hoc`, `cotk`, `davinci`, `auto`, `ocr`, `izu`)
followed by any additional projects discovered through the Shared Brain index.
Select a project to inspect its last observed activity.
Its connection badge separates a quiet office from stale or unavailable data.
The [2D migration handoff](../specs/007-office-2d/handoff.md) records the transition to the board.

## Verify

Run these commands from the Izu Office repository root with the locked npm dependencies
available in `visual-office/`.

```powershell
npm.cmd --prefix .\visual-office run typecheck
npm.cmd --prefix .\visual-office test
npm.cmd --prefix .\visual-office run build
python -B -m unittest discover -s tests
```

The JavaScript tests cover watcher projection, the Work Board, entry routing, and the runner.
The Python tests exercise Windows process-tree cleanup with synthetic processes.

## History

On a fresh start, the launcher clears retired Pixi files and the old public asset directory
from an older staged lab. The design comparison, third-party attribution, and OfficeAI MIT
notice are preserved in Git history. To read the attribution and license at the last
revision before cleanup, run these commands from the repository root.

```powershell
git show d0586b93efd586020d2a197c81fd82467e0a0429:visual-office/THIRD_PARTY.md
git show d0586b93efd586020d2a197c81fd82467e0a0429:visual-office/public/OfficeAI-LICENSE.txt
```

## Chỉ xem (spec 005)

Mở ứng dụng qua `Start-VisualOffice.ps1` và truy cập `http://127.0.0.1:4173/`.
Bảng hiển thị hoạt động theo dõi ở chế độ chỉ đọc. Runner Codex có trang riêng tại
`?phase4a-runner`.

Trang đọc `GET /__izu/watch` trên loopback mỗi 3 giây khi tab đang mở.
Nhãn **Hoạt động gần đây** nghĩa là transcript Claude Code mới nhất được
ghi trong 120 giây, kể cả ở worktree đã đăng ký. **Đang chạy tác vụ**
nghĩa là watcher đang ghi nhận agent con hoặc lượt giao việc đang chạy.
Khi nguồn gián đoạn, phòng hiện **Chưa có dữ liệu** và ô chi tiết đánh
dấu bản ghi cuối nếu có. Chọn phòng để xem số agent con và lượt giao việc.

Sáu dự án mặc định nằm trong `watchRoots` của `session-watch.mjs`.
Watcher bổ sung dự án chỉ đọc từ chỉ mục Shared Brain khi có dữ liệu.

- Hốc List: `G:\AI-Workstation\Projects\Hoc-List` (chỉ đọc).
- COTK: `G:\AI-Workstation\Projects\COTK`.
- Davinci-Edit: `G:\AI-Workstation\LocalAI\Davinci-edit` (không phải Git checkout, chỉ theo dõi).
- Auto Bot: `G:\AI-Workstation\Projects\COTK-Auto-Bot`.
- OCR: `G:\AI-Workstation\Projects\OCR`.
- Izu Office: `G:\AI-Workstation\Izu Office`.

Runner Phase 4A chỉ nhận 2 gốc trong `cli-bridge.mjs` (`hoc`, `auto`); theo dõi một dự án
không biến nó thành đích chạy. LoRA đã hủy và không còn trên bảng.

## Phase 4A · Codex chạy nền

Khung giao việc đã bị gỡ (spec 005); luồng này vào bằng `?phase4a-runner` (fixture hoặc màn BLOCKED) và `?phase4a-smoke`. Chạy repo thật hiện ở trạng thái
**BLOCKED**. Codex CLI báo đã đăng nhập bằng ChatGPT. Probe Windows đọc
được file mẫu và bị từ chối ghi, nhưng chưa xác minh được cách ly hook
và tool của `codex exec` trong cùng luồng chạy nền.

Để thử luồng cục bộ, chạy `.\visual-office\Start-VisualOffice.ps1 -RunnerFixture`
và mở `http://127.0.0.1:4173/?phase4a-runner`. Chế độ này chỉ chạy chương trình fixture
cố định trong một Git root tổng hợp, không gọi Codex hay model. Windows Job
Object đóng cả cây khi dừng hoặc mất host. Backend xử lý một job, lưu
snapshot lọc dữ liệu trong `runs/phase3a-lab/runner-logs` và không tự chạy lại.
Kết thúc fixture không xác nhận task đã được nghiệm thu.
