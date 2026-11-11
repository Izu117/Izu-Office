# Izu Office Visual Prototype

Phase 3A is a browser-only isometric prototype. The three rooms, six characters
and their tasks use synthetic data. The prototype binds to Windows loopback and
uses local assets. It has no IMAO, transcript, model or provider connection.

## Run on Windows

From the Izu Office repository root, use Node.js 22.18 or newer.

```powershell
# First run installs the locked packages in the ignored lab with scripts disabled.
.\visual-office\Start-VisualOffice.ps1 -Install

# Subsequent runs use the existing lab dependencies.
.\visual-office\Start-VisualOffice.ps1
```

Open [Izu Office on localhost](http://127.0.0.1:4173/). Stop Vite with Ctrl+C
in its terminal. The script stages source and dependencies under
`runs/phase3a-lab/app`.

Select a room tab to move the camera, or choose **Toàn cảnh** to reset. Drag
to pan and use the wheel or the +/− controls to zoom. Click a character or its
row to see its role and task. The four demo buttons change that character's
state. **Đi bộ** walks to the other position and returns to **Sẵn sàng** on
arrival. The preview state resets on refresh.

Spec 005 (viewer-only office) removed task assignment: there is no composer,
task queue, CLI launcher or in-app DeepSeek run, and the app has no assignment feature (only the untouched spec 001 Codex runner remains, reachable at `?phase4a-runner`).
Data already saved in the browser by older versions is left untouched but no
longer read. Live session data comes in later steps of spec 005.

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
duyệt bởi bản cũ được giữ nguyên nhưng không còn được đọc. Nhật ký bên phải
hiện hoạt động mô phỏng; dữ liệu phiên thật sẽ nối vào ở các bước sau của
spec 005. `cli-bridge.mjs` chỉ còn giữ danh sách gốc dự án đã xác minh và
`observeSessions` (đọc chỉ-đọc), không còn endpoint nào.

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
