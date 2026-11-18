# Izu Office Visual Prototype

Izu Office is a viewer-only 2D office that reads the local watcher from startup.
The app binds to Windows loopback and uses local assets. Each room shows its
current activity in text below the floor plan.

## Run on Windows

From the Izu Office repository root, use Node.js 22.18 or newer.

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
[Izu Office on localhost](http://127.0.0.1:4173/). Old scene bookmarks also open
2D. The explicit `?phase4a-runner` and `?phase4a-smoke` entries open a separate
runner page. Stop Vite
with Ctrl+C in its terminal. The script stages source and dependencies under
`runs/phase3a-lab/app`.

The [2D office](http://127.0.0.1:4173/) has fixed desks for the
three projects and Izu Office. Select a desk to inspect its last observed activity.
Its connection badge separates a quiet office from stale or unavailable data.
See the [2D quickstart](../specs/007-office-2d/quickstart.md) and the
[migration handoff](../specs/007-office-2d/handoff.md) for live verification and
the status of each renderer.

Spec 005 (viewer-only office) removed task assignment: there is no composer,
task queue, CLI launcher or in-app DeepSeek run, and the app has no assignment feature (only the untouched spec 001 Codex runner remains, reachable at `?phase4a-runner`).
Data already saved in the browser by older versions is left untouched but no
longer read. Live presence is described under "Chỉ xem".

See [the reference comparison](PHASE-3B.md) for the design changes.

## Verify

After staging, run these commands from the Izu Office repository root.

```powershell
npm.cmd --prefix .\runs\phase3a-lab\app test
npm.cmd --prefix .\runs\phase3a-lab\app run build
python -B -m unittest discover -s tests
```

The JavaScript tests cover watcher projection, 2D entry routing and the runner.
The chibi source remains in the repository for reference. The viewer and
runner load neither the chibi renderer nor its art, and the build excludes
the old public asset directory.

See [third-party attribution](THIRD_PARTY.md) for the historical renderer and art.

## Chỉ xem (spec 005)

Mở ứng dụng qua `Start-VisualOffice.ps1` và truy cập `http://127.0.0.1:4173/`.
Văn phòng chỉ để xem: không có khung giao việc, hàng đợi, nút mở CLI hay
chạy DeepSeek trong app, và app không có tính năng giao việc (chỉ còn runner Codex của spec 001, vào bằng `?phase4a-runner`). Dữ liệu đã lưu trong trình
duyệt bởi bản cũ được giữ nguyên nhưng không còn được đọc. `cli-bridge.mjs` chỉ còn giữ danh
sách gốc dự án đã xác minh và `observeSessions` (đọc chỉ-đọc).

Trang đọc `GET /__izu/watch` trên loopback mỗi 3 giây khi tab đang mở.
Nhãn **Hoạt động gần đây** nghĩa là transcript Claude Code mới nhất được
ghi trong 120 giây, kể cả ở worktree đã đăng ký. **Đang chạy tác vụ**
nghĩa là watcher đang ghi nhận agent con hoặc lượt giao việc đang chạy.
Khi nguồn gián đoạn, phòng hiện **Chưa có dữ liệu** và ô chi tiết đánh
dấu bản ghi cuối nếu có. Chọn phòng để xem số agent con và lượt giao việc.

- LoRA dùng checkout `G:\AI-Workstation\Projects\LoRA` của `LoRA-training`.
- Hốc List dùng checkout `G:\AI-Workstation\Projects\Hoc-List` (chỉ đọc).
- Auto dùng checkout `G:\AI-Workstation\Projects\COTK-Auto-Bot`.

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
