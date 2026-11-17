# Izu Office Visual Prototype

Izu Office is a viewer-only local office. The 2D office is the default view. Scene V2
(the painted backdrop) and Scene V1 stay available by flag. The app binds to
Windows loopback and uses local assets. The 2D view reads the watcher from
startup. The chibi scenes start with demo activity and then read the same watcher
(see "Chỉ xem" below). The viewer has no model or provider connection.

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

Daily launch: `.\visual-office\Start-VisualOffice.ps1`, then open
[Izu Office on localhost](http://127.0.0.1:4173/). That URL shows the 2D office;
`/?scene=2d` is the same view, `/?scene=v2` opens the painted Scene V2 and
`/?scene=v1` opens the old scene. `?phase4a-runner` and `?phase4a-smoke` keep
precedence over every scene flag. Stop Vite
with Ctrl+C in its terminal. The script stages source and dependencies under
`runs/phase3a-lab/app`.

The [2D office](http://127.0.0.1:4173/) has fixed desks for the
three projects and Izu Office. Select a desk to inspect its last observed activity.
Its connection badge separates a quiet office from stale or unavailable data.
See the [2D quickstart](../specs/007-office-2d/quickstart.md) and the
[migration handoff](../specs/007-office-2d/handoff.md) for live verification and
the status of each renderer.

Scene V2 controls: select a room tab to move the camera (each room is framed
from a focus point in `scene.json`, falling back to the room's seat centre),
choose **Toàn cảnh** to reset, and use the +/− buttons to zoom. Dragging to pan
and the mouse wheel are Scene V1 controls (`/?scene=v1`). Click a character or its
row to see its role and task. The four demo buttons change that character's
state. **Đi bộ** walks to the other position and returns to **Sẵn sàng** on
arrival. The preview state resets on refresh.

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

The JavaScript tests cover project and desk placement, an A* route in both
directions for all six characters, and projection round-trips. Browser QA
requires WebGL. The current prototype uses in-memory demo state and a single
desktop/mobile layout.

See [third-party attribution](THIRD_PARTY.md) for the pinned renderer and art.

## Chỉ xem (spec 005)

Mở ứng dụng qua `Start-VisualOffice.ps1` và truy cập `http://127.0.0.1:4173/`.
Văn phòng chỉ để xem: không có khung giao việc, hàng đợi, nút mở CLI hay
chạy DeepSeek trong app, và app không có tính năng giao việc (chỉ còn runner Codex của spec 001, vào bằng `?phase4a-runner`). Dữ liệu đã lưu trong trình
duyệt bởi bản cũ được giữ nguyên nhưng không còn được đọc. `cli-bridge.mjs` chỉ còn giữ danh
sách gốc dự án đã xác minh và `observeSessions` (đọc chỉ-đọc).

Theo dõi phiên thật: dev server có endpoint chỉ-đọc `GET /__izu/watch`
(loopback, host `127.0.0.1:4173`). Trang gọi nó mỗi 3 giây. Một dự án được coi
là đang hoạt động nếu transcript Claude Code mới nhất của nó (gồm các Git
worktree đã đăng ký) được ghi trong 120 giây gần nhất. Khi đó Claude của dự án
hiện trong phòng của nó (Scene V2: `Claude · LoRA`, `Claude · Hốc List`,
`Claude · Auto`) và biến mất khi hết hoạt động. Nhật ký bên phải hiện các lần
giao việc thật khi có; trước lần gọi thành công đầu tiên (hoặc nếu endpoint
lỗi) trang giữ dữ liệu mô phỏng / bản xem cuối. Endpoint trả trạng thái hoạt động, thời điểm và nhãn
giao việc ngắn đã được che bí mật (tối đa 80 ký tự); không trả lệnh gốc,
đường dẫn hay nội dung prompt. Dự án không hoạt
động là trạng thái bình thường.

- LoRA dùng checkout `G:\AI-Workstation\Projects\LoRA` của `LoRA-training`.
- Hốc List dùng checkout `G:\AI-Workstation\Projects\Hoc-List` (chỉ đọc).
- Auto dùng checkout `G:\AI-Workstation\Projects\COTK-Auto-Bot`.

Nhóm DeepSeek trong sidebar chỉ là hiển thị mô phỏng (**Chưa kết nối**).
Đổi `deepSeekPool.count` trong `src/demo.ts` thành 1, 2, 4 hoặc 8 để đổi
số worker hiển thị.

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
