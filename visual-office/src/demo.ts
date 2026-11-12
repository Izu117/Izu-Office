export const rooms = [
  { id: "lora", number: "01", name: "LoRA", color: "#6656b6", focus: { col: 9.6, row: 9.5 }, sol: "sol-lab" },
  { id: "hoc", number: "02", name: "Hốc List", color: "#197c71", focus: { col: 2.8, row: 9.5 }, sol: "sol-web" },
  { id: "auto", number: "03", name: "Auto", color: "#b95428", focus: { col: 9.7, row: 2.7 }, sol: "sol-game" },
] as const;

const staff = [
  { id: "claude", name: "Claude Opus", short: "Claude", role: "Master Orchestrator", room: "hub", tier: "expert", state: "reviewing", desk: [3, 2], rest: [4, 4], task: "Duyệt phạm vi ba luồng công việc", detail: "Kiểm tra phạm vi demo và thứ tự xử lý giữa các khu." },
  { id: "sol-game", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "auto", tier: "middle", state: "working", desk: [9, 2], rest: [11, 4], task: "Rà luồng Auto Bot", detail: "Đối chiếu các bước xử lý trong kịch bản mô phỏng." },
  { id: "sol-web", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "hoc", tier: "middle", state: "working", desk: [2, 8], rest: [5, 10], task: "Hoàn thiện bộ lọc danh sách", detail: "So sánh kết quả tìm kiếm với dữ liệu mẫu." },
  { id: "gemini", name: "Gemini", short: "Gemini", role: "Marketing · Visual QA", room: "hoc", tier: "senior", state: "reviewing", desk: [4, 8], rest: [2, 11], task: "Review bố cục theo Impeccable", detail: "Rà phân cấp thị giác, độ tương phản và bố cục di động." },
  { id: "sol-lab", name: "Codex Sol", short: "Sol", role: "Technical Lead", room: "lora", tier: "middle", state: "idle", desk: [9, 8], rest: [10, 10], task: "Rà manifest LoRA mẫu", detail: "Đối chiếu nhãn và trường bắt buộc trên fixture tổng hợp." },
] as const;

export const deepSeekPool = { count: 2, maxActive: 2 } as const satisfies {
  count: 1 | 2 | 4 | 8;
  maxActive: number;
};

const workerSlots = [
  [[7, 9], [5, 4]], [[4, 12], [1, 6]], [[2, 1], [1, 2]], [[5, 0], [6, 1]],
  [[3, 4], [3, 6]], [[7, 3], [8, 4]], [[10, 3], [10, 5]], [[10, 7], [10, 9]],
] as const;

export function createWorkers(count: 1 | 2 | 4 | 8) {
  return workerSlots.slice(0, count).map(([desk, rest], index) => {
    const number = String(index + 1).padStart(2, "0");
    return {
      id: "deepseek-" + number, name: "DeepSeek-" + number, short: "DeepSeek-" + number,
      role: "Engineering Worker", room: "pool", tier: "junior", state: "idle", desk, rest,
      task: "Chưa phân công", detail: "Nhận việc qua OpenCode khi Claude Code ủy quyền.",
      avatar: index % 2 === 0 ? "mint" : "sky",
    } as const;
  });
}

export const agents = [...staff, ...createWorkers(deepSeekPool.count)];

export const stateNames = {
  idle: "Sẵn sàng",
  walking: "Đang đi",
  working: "Đang làm",
  reviewing: "Đang review",
};
export type DemoState = keyof typeof stateNames;
