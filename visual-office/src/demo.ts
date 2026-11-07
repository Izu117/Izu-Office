export const rooms = [
  { id: "lora", number: "01", name: "LoRA", color: "#6656b6", focus: { col: 9.6, row: 9.5 }, sol: "sol-lab" },
  { id: "hoc", number: "02", name: "Hốc List", color: "#197c71", focus: { col: 2.8, row: 9.5 }, sol: "sol-web" },
  { id: "auto", number: "03", name: "Auto", color: "#b95428", focus: { col: 9.7, row: 2.7 }, sol: "sol-game" },
] as const;

export const agents = [
  { id: "claude", name: "Claude Opus", short: "Claude", role: "Master Orchestrator", room: "hub", tier: "expert", state: "reviewing", desk: [3, 2], rest: [4, 4], task: "Duyệt phạm vi ba luồng công việc", detail: "Kiểm tra phạm vi demo và thứ tự xử lý giữa các khu." },
  { id: "sol-game", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "auto", tier: "middle", state: "working", desk: [9, 2], rest: [11, 4], task: "Rà luồng Auto Bot", detail: "Đối chiếu các bước xử lý trong kịch bản mô phỏng." },
  { id: "deepseek", name: "DeepSeek", short: "DeepSeek", role: "Engineering Worker", room: "auto", tier: "junior", state: "idle", desk: [11, 2], rest: [8, 4], task: "Đối chiếu fixture Auto Bot", detail: "Rà các trường hợp biên trên dữ liệu tổng hợp." },
  { id: "sol-web", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "hoc", tier: "middle", state: "working", desk: [2, 8], rest: [5, 10], task: "Hoàn thiện bộ lọc danh sách", detail: "So sánh kết quả tìm kiếm với dữ liệu mẫu." },
  { id: "gemini", name: "Gemini", short: "Gemini", role: "Marketing · Visual QA", room: "hoc", tier: "senior", state: "reviewing", desk: [4, 8], rest: [2, 11], task: "Review bố cục theo Impeccable", detail: "Rà phân cấp thị giác, độ tương phản và bố cục di động." },
  { id: "sol-lab", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "lora", tier: "middle", state: "idle", desk: [9, 8], rest: [10, 10], task: "Rà manifest LoRA mẫu", detail: "Đối chiếu nhãn và trường bắt buộc trên fixture tổng hợp." },
] as const;

export const stateNames = {
  idle: "Sẵn sàng",
  walking: "Đang đi",
  working: "Đang làm",
  reviewing: "Đang review",
};
export type DemoState = keyof typeof stateNames;
