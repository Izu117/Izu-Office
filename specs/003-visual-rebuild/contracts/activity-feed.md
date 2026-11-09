# Activity feed UI contract

One group per task ID. Render avatar, actor, recipient, time, room and task link. Use neutral fallback for missing actors or legacy project labels without guessing a mapping. Keep Demo, Thủ công and CLI visibly distinct. Creation in the queue shows “Đã lưu — chưa gửi AI”. User-confirmed handoff and snapshots remain their own events. Only an existing verified explicit acknowledgment for the same task may show “Đã nhận”. Do not fabricate replies, start agents or request model-generated text. Preserve keyboard and submit behavior of the bottom composer.
