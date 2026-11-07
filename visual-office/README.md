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

Phase 3B keeps the composer below the canvas. Pick a project and recipient,
then press **Giao việc** or Enter. Shift+Enter inserts a line break. The
recipient defaults to Claude Opus. Each submission gets a local task ID and
appears in **Nhật ký** with its dispatch status. Open it to copy the contract
for manual use in Claude Code or Codex CLI, or record progress and a result.
Tasks and manual updates survive a reload in the same browser. Existing
Phase 3A notes appear in the selected agent's details.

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
# Bàn giao CLI cá nhân

Mở ứng dụng qua `Start-VisualOffice.ps1` và truy cập `http://127.0.0.1:4173/`.
Chọn dự án và Claude Code hoặc Codex CLI, lưu task, rồi sao chép task contract
trong bảng chi tiết. **Mở trong CLI** mở Windows Terminal tại Git root đã
xác minh. Nhập `OPEN` trong terminal để chạy CLI tương ứng. Sau khi đọc
quy tắc repo và kiểm tra scope, tự dán và gửi contract. Chọn **Xác nhận đã
bàn giao** sau khi gửi. Xác nhận này là ghi tay, độc lập với kết quả task.

- COTK dùng worktree `COTK-Auto-Bot-wt-live-harden` theo điểm vào COTK.
- Hốc List dùng checkout `Hoc-List` và quy trình phê duyệt task của repo đó.
- AI Trainer lưu task và sao chép contract được. Himoe chưa có runner.

**Kiểm tra phiên CLI** chỉ chạy khi bấm. Nó đọc bản ghi phiên cục bộ của
Claude và metadata đầu file của tối đa 100 phiên Codex gần nhất trong
bảy ngày, đối chiếu đúng thư mục. Thời điểm hiển thị là lúc file đổi,
không xác nhận process còn sống hay task đã được xử lý. Trạng thái task
vẫn là `UNKNOWN` ở nguồn CLI. Dán diff và test evidence vào kết quả ghi
tay khi có. Bridge chỉ có trên Vite localhost, không nhận nội dung
contract hay đường dẫn tự nhập và không dùng API model.
