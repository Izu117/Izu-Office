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

## Bàn giao CLI cá nhân

Mở ứng dụng qua `Start-VisualOffice.ps1` và truy cập `http://127.0.0.1:4173/`.
Chọn dự án và Claude Code hoặc Codex CLI, rồi bấm **Giao việc · Mở CLI**.
Ứng dụng lưu task, sao chép contract và mở Windows Terminal tại Git root đã
xác minh. Nếu clipboard từ chối, quay lại bảng chi tiết để sao chép contract.
Nhập `OPEN` trong terminal để chạy CLI tương ứng. Sau khi đọc quy tắc repo
và kiểm tra scope, tự dán và gửi contract. Chọn **Xác nhận đã bàn giao**
sau khi gửi. Xác nhận này là ghi tay, độc lập với kết quả task.

- LoRA dùng checkout `G:\AI-Workstation\Projects\LoRA` của `LoRA-training`.
- Hốc List dùng checkout `G:\AI-Workstation\Projects\Hoc-List` (chỉ đọc).
- Auto dùng checkout `G:\AI-Workstation\Projects\COTK-Auto-Bot`.

Task của các mã dự án đã ngừng sử dụng vẫn xem được trong nhật ký với nhãn
**Dự án cũ · ngoài phạm vi**. Mã dự án và dữ liệu đã lưu được giữ nguyên.
Các task này không mở CLI, kiểm tra phiên hay tính vào số việc của ba phòng.

**Kiểm tra phiên CLI** đọc tối đa 100 file gần nhất cho mỗi lần tra, và
giới hạn Codex ở bảy ngày. Danh sách chỉ hiển thị phiên có metadata trùng
Git root. Chọn **Gắn phiên** để kiểm lại và lưu ID trong task.
`ACTIVE VERIFIED` yêu cầu bản ghi Claude tương tác khớp tiến trình
`claude`, PID và thời điểm tạo tiến trình. `LAST SEEN` là dấu vết file.
`UNKNOWN` là chưa kiểm tra hoặc thiếu bằng chứng. Codex chỉ có bằng chứng
dạng file trong bản này. Cả ba nhãn đều độc lập với nghiệm thu task.
Bridge chỉ có trên Vite localhost và không nhận văn bản contract.

## Nhóm DeepSeek dùng chung

Chọn một worker trong sidebar để lưu hoặc bỏ phân công đọc và đối chiếu
cho LoRA, Hốc List hoặc Auto. Phân công cục bộ chiếm một trong hai slot
đồng thời. Trạng thái worker vẫn là **Chưa kết nối** và quy tắc riêng của
từng repo vẫn áp dụng. Không có thao tác mở CLI từ bảng worker.

Đổi `deepSeekPool.count` trong `src/demo.ts` thành 1, 2, 4 hoặc 8 để đổi
số worker hiển thị. Giới hạn phân công `maxActive` là cấu hình riêng.

## Phase 4A · Codex chạy nền

Task giao cho Sol mở bản phê duyệt. Chạy repo thật hiện ở trạng thái
**BLOCKED**. Codex CLI báo đã đăng nhập bằng ChatGPT. Probe Windows đọc
được file mẫu và bị từ chối ghi, nhưng chưa xác minh được cách ly hook
và tool của `codex exec` trong cùng luồng chạy nền.

Để thử luồng cục bộ, chạy `.\visual-office\Start-VisualOffice.ps1 -RunnerFixture`
và giao một task tổng hợp cho Sol. Chế độ này chỉ chạy chương trình fixture
cố định trong một Git root tổng hợp, không gọi Codex hay model. Windows Job
Object đóng cả cây khi dừng hoặc mất host. Backend xử lý một job, lưu
snapshot lọc dữ liệu trong `runs/phase3a-lab/runner-logs` và không tự chạy lại.
Kết thúc fixture không xác nhận task đã được nghiệm thu.
