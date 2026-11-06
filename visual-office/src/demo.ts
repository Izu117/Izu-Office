export const rooms = [
  { id: "cotk", number: "01", name: "COTK", label: "GAME STUDIO", color: "#ffae83", focus: { col: 9.7, row: 2.7 } },
  { id: "hoc", number: "02", name: "Hốc List", label: "WEB & DESIGN", color: "#68e4c3", focus: { col: 2.8, row: 9.5 } },
  { id: "trainer", number: "03", name: "AI Trainer", label: "RESEARCH LAB", color: "#bcb3ff", focus: { col: 9.6, row: 9.5 } },
] as const;

export const agents = [
  { id: "claude", name: "Claude Opus", short: "Claude", role: "Master Orchestrator", room: "hub", tier: "expert", state: "reviewing", desk: [3, 2], rest: [4, 4], task: "Duyệt phạm vi ba luồng công việc", detail: "Kiểm tra phạm vi demo và thứ tự xử lý giữa các khu." },
  { id: "sol-game", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "cotk", tier: "middle", state: "working", desk: [9, 2], rest: [11, 4], task: "Kiểm tra vòng lặp chiến đấu", detail: "Chạy lại kịch bản combat trong bản đồ fixture." },
  { id: "deepseek", name: "DeepSeek", short: "DeepSeek", role: "Engineering Worker", room: "cotk", tier: "junior", state: "idle", desk: [11, 2], rest: [8, 4], task: "Đối chiếu bộ test va chạm", detail: "Rà các trường hợp va chạm ở cạnh và góc bản đồ." },
  { id: "sol-web", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "hoc", tier: "middle", state: "working", desk: [2, 8], rest: [5, 10], task: "Hoàn thiện bộ lọc danh sách", detail: "So sánh kết quả tìm kiếm với dữ liệu mẫu." },
  { id: "gemini", name: "Gemini", short: "Gemini", role: "Marketing · Visual QA", room: "hoc", tier: "senior", state: "reviewing", desk: [4, 8], rest: [2, 11], task: "Review bố cục theo Impeccable", detail: "Rà phân cấp thị giác, độ tương phản và bố cục di động." },
  { id: "sol-lab", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "trainer", tier: "middle", state: "idle", desk: [9, 8], rest: [10, 10], task: "Chuẩn bị fixture benchmark", detail: "So sánh các lượt benchmark tổng hợp. Himoe chưa kết nối." },
] as const;

export const stateNames = {
  idle: "Sẵn sàng",
  walking: "Đang đi",
  working: "Đang làm",
  reviewing: "Đang review",
};
export type DemoState = keyof typeof stateNames;
