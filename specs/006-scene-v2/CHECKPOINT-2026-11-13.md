# Checkpoint 2026-11-13 · Izu Office (viewer-only office, scene v2)

Dành cho một phiên/tài khoản Claude khác tiếp quản. Đọc hết mục 1 và 2 trước khi làm gì. Viết bởi Claude Sonnet 5.5 (Team Lead) cuối phiên 2026-11-12/13. Mọi con số dưới đây là đo được trong phiên này; chỗ nào chưa kiểm ghi rõ "CHƯA KIỂM".

## 1. Tóm tắt trạng thái (đọc trước)

- Repo: `G:\AI-Workstation\Izu Office`, GitHub `Izu117/Izu-Office` (private). `main` = `cbe8ddc` (sau PR #29). Không có PR nào đang mở. Không có CI.
- Sản phẩm: văn phòng chỉ xem (spec 005). Cảnh PixiJS "scene v2" (`?scene=v2`) hiển thị Claude và các AI làm việc ở 3 phòng dự án (LoRA, Hốc List, Auto) + phòng điều phối (Izu Office), dữ liệu thật từ transcript Claude Code (`/__izu/watch`). Không giao việc, không gọi AI trong app.
- Kiểm gần nhất trên `main`: `node --test --test-isolation=none visual-office/tests/*.test.mjs` = 115 test, 114 đạt, 0 lỗi, 1 bỏ qua (test cần Vite, chỉ chạy trong bản lab). `npm run typecheck` (tsc --noEmit) = 0 lỗi (chạy trong bản lab, xem mục 4).
- Xem thử: `http://127.0.0.1:4173/?scene=v2` (server dev Vite trong bản lab `runs/phase3a-lab/app`; nếu không mở được thì chạy `visual-office/Start-VisualOffice.ps1` từ PowerShell).
- OWNER (Izu117) đã xem trên màn 2K thật và nhận xét ở các điểm: cảnh nét hơn, mép trên/dưới từng bị cắt, nhân vật đi bộ từng bị "mini" (đã sửa), panel hai bên từng giật. Các sửa đã merge.

### Việc còn mở (theo thứ tự tôi đề xuất)
1. Kiểm với phiên thật của LoRA, Hốc List, Auto. Mới chỉ kiểm bằng dữ liệu giả lập (xem mục 4). Cần OWNER mở một cửa sổ Claude Code trong thư mục dự án đó.
2. Xoá 19 nhánh remote đã merge. Hệ thống phân quyền của Claude Code (auto mode classifier) đã CHẶN lệnh `git push origin --delete ...`; không lách. OWNER phải tự chạy hoặc thêm quy tắc cho phép. Danh sách: `codex/activate-deepseek codex/ds-config-outside-repo codex/ds-deny-skill codex/ds-skill-verified codex/fix-stale-running codex/floor-tiles codex/izu-room codex/living-office-animation codex/remove-unused-sprites codex/room-claudes codex/routing-codex-master codex/scene-path-invariants codex/scene-v2-sharp-bilinear codex/spec-005-step1-remove-assignment codex/spec-005-step2-session-watch codex/spec-005-step3-bind-scene codex/spec-005-viewer codex/typecheck codex/visual-pass-2` (cộng các nhánh sau PR #13 mà tôi chưa liệt kê: `codex/path-blockers codex/walker-scale codex/claude-room-label codex/panel-copy codex/scene-edge-fade codex/rail-toggle codex/walker-scale-restore codex/rest-pose-standing codex/claude-stool`). KHÔNG xoá `codex/visual-rebuild-concepts` (worktree Codex của OWNER ở `~/.codex/worktrees/living-office-motion`). Kiểm lại bằng `git branch -r --merged origin/main` trước khi xoá.
3. Ba Claude phòng dự án (`claude-lora/hoc/auto`) chỉ đứng, nghỉ thì đứng ở máy arcade; chưa có hình ngồi riêng. Muốn thêm phải làm theo quy trình agy (mục 5), cần OWNER nói ngân sách bằng số.
4. Mảnh che (occluder) cho bàn làm việc, vách, cây: CHƯA làm và tôi khuyên KHÔNG làm (xem mục 7).
5. Spec 005 A7 nửa sau: Sol hiện khi một lệnh `codex exec` thật chạy từ gốc Izu Office. Phòng điều phối không có ghế Sol; lệnh chỉ hiện trong nhật ký. CHƯA KIỂM bằng lệnh thật (gọi trả phí, cần OWNER OK).

## 2. Quy tắc làm việc với OWNER (bắt buộc)

- OWNER viết tiếng Việt, thường rất ngắn. Trả lời tiếng Việt, ngắn, kết luận trước, mỗi tin chỉ hỏi MỘT quyết định. OWNER dễ bực khi tôi tự làm theo ý mình hoặc dài dòng. Khi OWNER bực ("ĐM...") hãy nhận lỗi ngắn, nói đúng điều đã sai, rồi làm đúng.
- Commit, push, merge CHỈ khi OWNER nói rõ ("Commit và mở PR", "merge"). Mỗi PR: tạo nhánh từ `origin/main`, commit, push, `gh pr create`, báo OWNER, chờ chữ "merge" rồi `gh pr merge N --merge` (repo dùng merge commit; không squash).
- Tải file cần OWNER OK từng file (tên, nguồn, dung lượng). Gọi mô hình trả phí / benchmark / deploy cần OWNER cho phép. Quota Claude/Codex khan hiếm: giảm chuyển giao thừa.
- KHÔNG đụng HIMOE, không trộn môi trường IZU và HIMOE. Không đổi cấu hình toàn cục/dùng chung. Không `--auto` để qua phê duyệt. Không bao giờ thêm `#max` vào lệnh DeepSeek theo luật cũ trong AGENTS.md; luật mới nhất (docs/AI_WORKFLOW.md 2026-11-12, do OWNER thêm) cho phép Flash `#max` với coding đã duyệt — ĐỌC `AGENTS.md`, `CLAUDE.md`, `docs/AI_WORKFLOW.md` TRƯỚC khi giao việc.
- Không in bí mật. Một lần công cụ đã in nhầm mật khẩu trong `~/.config/opencode/service.json`; không lặp lại.
- Các file này là của OWNER, đang SỬA/MỚI chưa commit: `AGENTS.md`, `docs/PRODUCT-SCOPE.md` (đã sửa), `CLAUDE.md`, `docs/AI_WORKFLOW.md`, `.claude/` (mới), `visual-office/public/static/props/dais.png`, `plant_small.png`. KHÔNG commit, KHÔNG revert, KHÔNG `git add -A`. Luôn `git add` từng file cụ thể. Chuyển nhánh sạch được vì các file này không xung đột; nếu `git checkout main` báo "Aborting" thì tạo nhánh từ `origin/main` thay vì main cục bộ.
- Git identity: máy chưa cấu hình `user.name/email`. Tôi dùng `git -c user.name="$(git log -1 --format=%an)" -c user.email="$(git log -1 --format=%ae)" commit ...`, không đổi cấu hình. Cuối commit thêm `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; cuối mô tả PR thêm dòng `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Routing hiện hành (AGENTS.md, mới nhất): Codex Sol 6.1 High = Master (leo thang kỹ thuật). Claude Sonnet Medium = Team Lead + coder chính. DeepSeek Flash 01/02 = thợ code tự chủ (mỗi thợ một task, file không chồng, worktree riêng nếu song song). Opus = cố vấn khi cần (tool `advisor`). Antigravity Image/Vision = tạo ảnh/chấm ảnh. Fable = chỉ OWNER gọi. DeepSeek Pro ngoài định tuyến mặc định. Một chủ sở hữu triển khai cho mỗi task; không giao lồng nhau; không im lặng đổi model; không thử lại mù.

## 3. Lịch sử PR (tất cả đã merge vào main)

| PR | Nội dung | Ghi chú |
|---|---|---|
| #1 đến #10 | Các đợt hình ảnh/phòng trước (ngoài phiên này) | xem `runs/checkpoint-2026-11-10.md` |
| #11 | Scene v2 (nền liền + `scene.json`) sau cờ `?scene=v2` | |
| #12 | Định tuyến: Sol master, Sonnet coder, Fable kiểm toán | |
| #13 | Spec 005 bước 1: bỏ giao việc (composer, mở CLI, task queue, bridge DeepSeek trong app); cập nhật AGENTS/PRODUCT-SCOPE; ghi định dạng transcript Claude Code vào spec | |
| #14 | Spec 005 bước 2 và 3: `session-watch.mjs` (endpoint chỉ đọc `/__izu/watch`), `presence.ts`, gắn vào cảnh và nhật ký; cộng commit nhận diện lệnh ủy quyền theo dạng thật (biến shell, `cd &&`, PowerShell) | bước 2 do DeepSeek Pro viết |
| #15 | Sharp-bilinear cho nền trên màn 2K (`sharp-scale.ts`, `BackdropScene.prescaleBackdrop`) | Flash 01 viết, đo Laplacian 135 lên 320 offline |
| #16 | `typescript` 5.9.3 ghim + `tsconfig.json` + `npm run typecheck` (Fable B1) | 0 lỗi |
| #17 | `tests/scene-paths.test.mjs`: bất biến đồ thị đường đi | Flash 01 viết |
| #18 | Xoá `public/static/sprites/agents/` (không ai tham chiếu) (Fable B4) | |
| #19 | Gốc theo dõi thứ tư `izu` (Izu Office) ở phòng điều phối, tách khỏi allowlist runner | xem mục 6 |
| #20 | Mỗi phòng một Claude (`claude-lora/hoc/auto`) hiện khi có phiên đang hoạt động | dùng bộ đi bộ có sẵn, không cần vẽ |
| #21 | 16 vùng chắn đồ nội thất (`blockers`) trong `scene.json` + test không cạnh nào xuyên; dời Claude Hốc List (610,478) | vẽ bằng mắt, sai số vài chục px |
| #22 | Thu nhỏ người đi bộ 0,42 | SAI: xem #27 |
| #23 | Rê chuột lên Claude phòng hiện nhãn "Claude · <phòng>" | |
| #24 | Chữ panel: DeepSeek không còn "Chưa kết nối", tiêu đề nhóm gọn, chân panel "Trực tiếp" | |
| #25 | Dải mờ 40 px ở mép trên và dưới nền (ảnh gốc bị cắt ở hai mép) | `EDGE_FADE_PX` |
| #26 | Hai panel bên trượt vào/ra bằng nút (bỏ hover gây giật), nhớ trạng thái trong localStorage | `rail-toggle.ts` |
| #27 | Khôi phục người đi bộ về 0,5 (111 px) | người đứng cắt từ concept cao 112 px |
| #28 | Nhân vật không có hình ngồi vẽ sẵn chỉ chọn chỗ nghỉ ĐỨNG | sửa lỗi Claude đứng trên ghế đẩu |
| #29 | Hình Claude ngồi ghế đẩu quầy cà phê (`actors/claude_stool.png`) | quy trình agy, xem mục 5 |

## 4. Cách chạy, kiểm và xem

- Repo `visual-office` KHÔNG có `node_modules`. Bản chạy được nằm ở `runs/phase3a-lab/app` (gitignored, có `node_modules`). `visual-office/Start-VisualOffice.ps1` chép nguồn (`package.json`, `package-lock.json`, `tsconfig.json`, `index.html`, `src`, `public`, `tests`, các `.mjs` ở gốc) sang lab rồi chạy Vite cổng 4173. Tôi chép tay: `cp -r visual-office/src runs/phase3a-lab/app/src` (xoá `src` cũ trước), chép `public/static/scene/...` khi đổi dữ liệu cảnh, `session-watch.mjs` khi đổi plugin (plugin Vite chỉ nạp lúc khởi động: phải khởi động lại server, dùng `taskkill //PID <pid> //F` rồi `npx vite --host 127.0.0.1 --port 4173 --strictPort` trong lab).
- Test: từ gốc repo, `node --test --test-isolation=none visual-office/tests/*.test.mjs`. Test TypeScript dùng `stripTypeScriptTypes`. `removed-routes.test.mjs` bị bỏ qua trong repo (cần Vite); chạy được trong lab.
- Typecheck: sau khi chép `src` và `tsconfig.json` vào lab, `cd runs/phase3a-lab/app && npx tsc --noEmit`.
- Endpoint kiểm sống (0 token): `curl -H "Host: 127.0.0.1:4173" http://127.0.0.1:4173/__izu/watch` (chỉ in `claude.active` và số delegation; không in cả payload). Server từ chối Host/Origin sai và mọi method khác GET.
- Trình duyệt tích hợp (pane) bị ẩn khi tôi dùng: KHÔNG chạy khung hình, nên hoạt ảnh đi bộ chỉ thấy rất chậm và polling `/__izu/watch` bị bỏ qua. Mẹo đã dùng: `Object.defineProperty(document,'hidden',{get:()=>false,configurable:true})` rồi đợi 25 giây; để giả lập phiên LoRA/Hốc List/Auto hoạt động, thay `window.fetch` trong trang cho URL chứa `__izu/watch` rồi đặt `projects.<id>.claude.active=true` trước khi trả về. Đây là giả lập, KHÔNG phải kiểm bằng phiên thật. Bấm nút "Nghỉ" trong panel Chi tiết (`#state-actions`) để cho nhân vật đi nghỉ.
- Cạm bẫy khi sửa file bằng script: file nguồn dùng CRLF; chuỗi có `\` trong heredoc/Python/`sed` hay mất escape (lỗi đã gặp ở `G:\AI-Workstation\...` và regex `[\\/]`). Dùng công cụ Edit, hoặc script Node đọc file, chuẩn hoá về LF để thay rồi ghi lại đúng kiểu xuống dòng. Edit/Bash chạy song song có thể chạy lệnh test TRƯỚC khi Edit áp dụng: chạy lại.
- Thông báo "background command completed" của lệnh `... &` chỉ là lớp vỏ thoát, KHÔNG phải tiến trình thật xong. Chờ bằng Monitor trên file `exit.txt`.

## 5. Quy trình tạo ảnh chuẩn (ĐÃ SAI MỘT LẦN, đừng lặp lại)

OWNER đã nổi giận vì tôi tự dùng ComfyUI theo ý mình. Quy trình chuẩn trong repo:
- Đọc `specs/003-visual-rebuild/antigravity-brief-guide.md` (khung brief), `AGENTS.md` mục "Gemini visual/design work" và `specs/006-scene-v2/audit-and-plan.md` mục 7 (Sổ tay điều phối).
- Tạo ảnh = Antigravity `agy`, 1 lượt gọi ngoài ra đúng 1 sản phẩm. OWNER phải nói NGÂN SÁCH bằng số lượt gọi ngoài trước lượt trả phí đầu (lần này OWNER đồng ý đề xuất 3: 1 tạo, 1 chấm, 1 chấm lại). Tối đa một lần làm lại, sau khi đổi một điều kiện liên quan. Không thử lại mù.
- Mẫu prompt chạy tốt: "vẽ lại đúng ref.jpg, chỉ đổi X" với đúng 1 ảnh tham chiếu; mở đầu cấm shell/subagent; nền `#FF00FF` 16:9; `OUTPUT: exactly ONE image`. Lệnh: `agy --model gemini-3.8-flash-high --mode accept-edits --sandbox --settings '{"useG1Credits":false}' --output-format stream-json --print-timeout 5m -p "$(cat prompt.txt)"`, chạy từ thư mục NGOÀI repo (đã dùng `C:\Users\admin\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\IzuOffice\art-016\...`) chỉ chứa ảnh tham chiếu. Ảnh nằm ở `~/.gemini/antigravity-cli/brain/<conversation_id>/`. `agy` thường gọi `invoke_subagent` và có thể ra 2 ảnh hoặc 0 ảnh; ghi lại số thực.
- Sau mỗi ảnh: kiểm cục bộ 0 token (kích thước, tách nền hồng, viền, một nhân vật, ghép lên cảnh để so cỡ). Chấm điểm bằng `agy` Vision (không phải tôi tự chọn bằng mắt) theo bảng cố định: style, scale, seating/pose, identity, cleanliness, mỗi mục 1 đến 10 kèm 3 điểm yếu; ảnh vào là ảnh cắt cảnh "trước/sau" cùng khung. Ghi sổ: lệnh, conversation id, thời gian, số ảnh, SHA256.
- Kết quả lần này (PR #29): gen 159 s ra 2 ảnh; chấm 33/50 (style 7, scale 7, seating 7, identity 9, clean 3); dọn cục bộ; chấm lại 36/50 (8, 7, 6, 9, 6); lọc nét thừa lần cuối KHÔNG chấm lại (hết ngân sách). Sổ và ảnh ở `runs/art-016/agy/` (gitignored): `ledger.log`, `prompt.txt`, `ref.jpg`, `events.jsonl`, `gen1_a.jpg`, `gen1_b.jpg`, `scene_compare*.jpg`, `final_crop.jpg`.
- ComfyUI cục bộ (RTX 5070 Ti, `G:\AI-Workstation\Projects\LoRA`, `02_start_comfyui.ps1` gọi từ PowerShell, tắt bằng `07_stop_comfyui.ps1`) chỉ là đường DỰ PHÒNG khi `agy` hỏng và cần OWNER OK. Dự án LoRA có luật riêng (một lệnh GPU một lúc). 6 ảnh ComfyUI nháp ở `runs/art-016/*.png` đã bị bỏ, không dùng.

## 6. Kiến trúc và dữ liệu (đọc khi sửa)

- Cảnh v2: `visual-office/src/vendor/office-ai/renderer/BackdropScene.ts` (PixiJS 8.16; tên "vendor" gây hiểu nhầm, mã đã sửa nặng). Dữ liệu: `visual-office/public/static/scene/scene.json` (không gian logic 1376×768, `image.pixelScale` 1). Gồm `seats`, `rest` (chỗ nghỉ có `pose` sit/stand và `overlay` + `agents`), `nodes`/`edges` (đồ thị điểm mốc), `occluders` (6 mảnh che: sofa, bàn trà, đèn x3, arcade; mask ở không gian world), `blockers` (16 vùng chắn, chỉ để test), `cast`.
- `SceneV2` (`src/scene-v2.ts`): kiểm hợp lệ, `shortestPath` (Dijkstra), `route`, `restSpotFor`. Chọn chỗ nghỉ: ưu tiên chỗ có hình vẽ dành cho agent (`overlay` + `agents` chứa id), nếu không thì chỗ ĐỨNG chưa vẽ đầu tiên (không bao giờ ghế ngồi). Claude → `stool-2` (hình `claude_stool.png`); Sol/Gemini → sofa, quầy; DeepSeek, Claude phòng dự án → chỗ đứng (arcade, máy nước...).
- Nhân vật đi bộ: `WalkerSprite.ts` + `walk/walk.json` (dải 4 khung nhân 2, `scale` 0,5 = ~111 px; test cho phép 0,35 đến 0,5). Người đứng cắt từ concept cao 112 px, người ngồi ~72 px: ĐỪNG thu nhỏ nữa (lỗi PR #22).
- Claude từng phòng: ghế `claude-lora/hoc/auto` trong `seats` (không có overlay), tạo trong `BackdropScene.init` qua tiền tố `claude-`, ẩn mặc định, `setPresence(id, present)`; `presence.ts#claudePresence` ánh xạ từ payload. Không bấm chọn được, không vào danh sách nhân viên; rê chuột hiện "Claude · <phòng>".
- Presence/nhật ký: `src/presence.ts` (`desiredStates`, `feedRows`, `claudePresence`, `isWatchPayload`), `src/main.ts` (`applyWatch`, `startWatch` poll 3 s, bỏ qua khi `document.hidden`). Claude phòng điều phối làm việc nếu BẤT KỲ dự án nào (kể cả `izu`) hoạt động; Sol của phòng làm việc nếu có lệnh `codex exec` đang chạy trong phòng đó; Gemini nếu có `agy` chạy; DeepSeek theo số `opencode run` đang chạy.
- Endpoint: `visual-office/session-watch.mjs`. `watchRoots` = `projectRoots` (ba dự án) + `izu` (`G:\AI-Workstation\Izu Office`). Chỉ GET, chỉ loopback, đúng Host `127.0.0.1:4173`, Origin vắng hoặc đúng. Đọc 256 KiB cuối của 5 transcript mới nhất mỗi dự án, "active" nếu mtime trong 120 s. Nhận diện ủy quyền: `codex exec`, `opencode run` (kể cả đường dẫn `opencode-cli.exe`, biến shell `"$OC" run`, `cd ... &&`, `timeout N`, PowerShell `& $oc run`), `agy`. Bỏ thân heredoc. Nhãn = dòng `TASK:` đầu tiên (cắt 80 ký tự, che bí mật) nếu có, không thì "đang xử lý". KHÔNG bao giờ trả lệnh/prompt/stdout. Định dạng transcript Claude Code (v2.1.321) đã ghi trong `specs/005-viewer-only-office/spec.md`.
- QUAN TRỌNG: `izu` KHÔNG nằm trong `cli-bridge.mjs` `projects` (allowlist của Codex runner spec 001). Giữ nguyên để runner không thể nhắm vào repo này; `tests/cli.test.mjs` khoá đúng ba gốc.
- Panel: `src/rail-toggle.ts` + CSS trong `style.css` (`body.scene-v2 .rail...`). Mặc định đóng, nút ở mép. Chữ: `main.ts`, `demo.ts`, `index.html`.
- Nền: `room_empty.jpg` 1376×768 (mép trên/dưới bị cắt trong ảnh gốc, nên có dải mờ). Phóng ảnh: sharp-bilinear tiền phóng nguyên 2x rồi lọc tuyến tính khi vẽ. `room_empty_2x.jpg` (ESRGAN) vẫn trong repo nhưng KHÔNG dùng (OWNER thấy xấu và gây lỗi tàng hình 2026-11-11).

## 7. Quyết định và lý do (đừng làm lại việc đã loại)

- Mảnh che cho bàn/vách/cây: ĐÃ ĐÁNH GIÁ, không làm. Mảnh che là ảnh phòng trống phủ lên nhân vật; phủ vùng bàn sẽ xoá luôn người ngồi (người ngồi cắt từ ảnh khác). Chỉ ít điểm đi chồng lên vật (cạnh `wg-wn`, `steps-w5`). Bằng chứng: `runs/` ảnh mô phỏng (scratchpad, không còn). Nếu OWNER yêu cầu, phải cắt đa giác tránh từng người ngồi, vẽ bằng mắt, rủi ro cao.
- Đường đi: đồ thị 23 nút/24 cạnh; đường vòng tới 3,3 lần đường thẳng phần lớn do bàn/sofa chắn thật, không phải lỗi. Test (`scene-paths.test.mjs`) khoá số đo hiện tại để không xấu đi, không cải thiện thêm. Chỉ 2 cạnh được phép xuyên mảnh che (`w9-w10`, `w9-w11`: đi sau arcade/đèn, chủ ý). Cạnh nối ghế→điểm mốc (stub) chưa kiểm va chạm.
- Không làm LoRA training cho độ nét (hoãn): tốn công, dự án LoRA có luật riêng, độ mờ là do hiển thị nên sharp-bilinear đã giải quyết rẻ.
- Dùng bộ đi bộ có sẵn thay vì vẽ cho Claude phòng dự án; vì vậy chúng chỉ đứng.
- Thang đo thẩm mỹ: OWNER mới là người duyệt bằng mắt. Tôi chỉ đưa số liệu và ảnh; không tự tuyên bố "đẹp".

## 8. Lỗi/cạm bẫy đã gặp (để khỏi lặp)

1. Tôi thu nhỏ người đi bộ dựa trên người NGỒI (72 px) thay vì người ĐỨNG (112 px) → Claude "mini" (PR #22, sửa ở #27). Luôn đối chiếu đúng loại tư thế.
2. Tôi chọn ComfyUI thay vì quy trình agy chuẩn và tự chọn ảnh bằng mắt → OWNER bực. Luôn đọc quy trình trong repo/AGENTS.md trước khi chọn công cụ; hỏi nếu không chắc.
3. `restSpotFor` từng rơi về ghế đẩu ngồi chưa vẽ → người đứng trên ghế (PR #28).
4. Mảnh che mask là con của sprite nền bị co khi nền vẽ ở 2x → nhân vật tàng hình (sửa trước phiên này, `main` a7c687f từng mang lỗi).
5. Test khoá hằng số trình bày (R1 của Fable) vỡ mỗi khi chỉnh mắt nhìn: tôi nới thành khoảng cho `scale`; còn nhiều test khoá hằng số khác (alpha ánh sáng, toạ độ nhãn).
6. Hầu hết "kiểm" của tôi trên trình duyệt là trạng thái đầu/cuối vì pane ẩn. Độ mượt hoạt ảnh trượt panel, hoạt ảnh đi bộ và hình trên màn 2K thật CHỈ OWNER xem được.
7. Hệ thống phân quyền chặn xoá nhánh remote; một lệnh đọc transcript lớn từng in thông tin nhạy cảm: cẩn thận khi grep/đọc `~/.claude`, `~/.config/opencode`.

## 9. Chưa xác minh (không giả định)

- Claude phòng dự án với phiên thật (mới giả lập).
- Hoạt ảnh đi bộ và trượt panel mượt trên màn 2K; cỡ chữ nhãn trên 2K; bố cục hai panel ở cửa sổ lớn.
- Sol làm việc ở phòng điều phối; một `codex exec` thật từ gốc Izu Office.
- Bản lọc cuối của `claude_stool.png` chưa được `agy` chấm lại.
- Ổn định định dạng transcript Claude Code qua các phiên bản (mới thấy 2.1.321).
- Hiệu năng/khung hình (FPS) chưa đo.

## 10. Nơi tìm bằng chứng

- `specs/005-viewer-only-office/spec.md` (quyết định 005, A7, định dạng transcript), `specs/006-scene-v2/audit-and-plan.md` (kiểm toán Fable, sổ tay điều phối, nhật ký tiến độ đến 2026-11-11), `specs/003-visual-rebuild/antigravity-brief-guide.md`.
- `runs/` (gitignored, chỉ có trên máy này): `art-016/` (hình Claude ngồi: agy + ledger), `art-014/art-015` (dải đi bộ), `ds-*` (hợp đồng và đầu ra các lượt DeepSeek), `deepseek-unlock-20261111/`, `checkpoint-2026-11-10.md`, `handoff-codex-2026-11-11.md`.
- Bộ nhớ riêng của tài khoản Claude trước (không chuyển được sang tài khoản khác): `C:\Users\admin\.claude\projects\G--AI-Workstation-Izu-Office\memory\`.
