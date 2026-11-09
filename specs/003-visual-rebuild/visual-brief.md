# Visual brief · Gate 1

## Concept A · Cozy Chibi Office

Warm oak, cream daylight, plants and pastel textiles. Use rounded furniture silhouettes, room-specific rugs and short labels to make the office feel inhabited. Claude anchors the scene with a raised coordination table. Keep the Hốc List checklist wall, LoRA monitors and Auto terminal bank legible behind it. Protect walking space around the coffee bar, sofa and shared worker bench.

Proposed palette: cream `#FFF4DE`, oak `#B8734D`, sage `#A8C39F`, lavender `#AB91CF`, coral `#ED986E`, slate `#374357`.

## Concept B · Premium Pixel Studio

Deep-blue chrome, ivory floor, orange fixtures and jade task lights. Use distinctive low partitions to identify LoRA, Hốc List and Auto. Keep the central meeting table compact, retain the worker bench in the foreground and keep the arcade, sofa, coffee and review wall in the same office. Reserve cyan highlights for interactive surfaces and avoid hiding feet or labels behind glass.

Proposed palette: midnight `#102849`, ivory `#F2E5D2`, orange `#E4873B`, jade `#36BFAF`, slate `#536E92`, cyan `#73DDEA`.

## Shared production rules

- Gemini A inspected the owner reference and three stills from the Living Office recording at 5, 15 and 28 seconds. Give each room a distinct rug or low partition and reserve clear aisles between the central desk, shared worker bench, coffee bar, sofa and arcade. The concept files are 1376 × 768. The desktop layout in production should be verified at the target viewport sizes.
- Use the existing OfficeAI 2:1 isometric grid and world-space sort order. Separate floor and rugs, back walls, props, characters and overlay labels. Treat concept lighting as a guide and produce shadows and front occluders as separate layers.
- Start from the existing 96×96 sprite cells and the bottom-center feet anchor. Test the character silhouette at actual zoom before finalizing. Keep height and anchor constant across idle, walk, sit, work, coffee and gaming frames. The character study establishes role cues and palette.
- Claude uses copper and gold, Sol cobalt and goggles, DeepSeek-01 teal and a notebook, DeepSeek-02 sky blue and headphones, and Gemini plum and a headset. Names and live status stay in UI layers. Indicator dots in the concept are illustrative.
- Preserve the desktop rails and bottom composer, with Vietnamese labels rendered by the app. Keep focal aisles, chairs and interactions aligned to valid grid cells. Avoid using the flattened concept as a scene background.

## Nhật ký công việc dạng hội thoại

- Nhóm theo task. Mỗi lượt hiển thị avatar, tên người gửi, người nhận, giờ và phòng dự án. Một sự kiện giao việc có thể đọc như “Claude → Sol · Nhờ Sol kiểm tra phần giao diện Hốc List”, kèm liên kết tới task.
- Tách rõ giao việc, xác nhận đã nhận, cập nhật tiến độ và báo kết quả. Chỉ hiển thị xác nhận từ agent khi có sự kiện tương ứng đã được xác minh. Task còn trong hàng đợi hiển thị “Đã lưu — chưa gửi AI”. Gắn nhãn Demo, Thủ công hoặc CLI theo nguồn.
- Giữ chatbox giao việc ở đáy. Nhật ký chỉ trình bày lại các sự kiện có sẵn, không gọi model để viết lời thoại.

## Inventory after concept approval

Five character sheets, pose frames, portraits and atlases. Floor and rug tiles, walls and low partitions, desk variants, chairs, laptops and monitors, storage and plants. Coffee machine and cups, sofa and side table, arcade cabinet, meeting table and review boards. Separate shadows, depth anchors and simple collision footprints. Record authoring provenance and license or usage terms for each selected asset.

Earlier ChatGPT ImageGen studies are comparison material. Gate 1 requires two original JPEG, PNG or WebP concepts from the Antigravity CLI built-in image-generator and independent review. Production exports and integration require the owner's choice.
