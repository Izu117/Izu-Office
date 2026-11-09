import { agents, deepSeekPool, rooms } from "./demo.ts";

type Assignment = { project: string; task: string };
const key = "izu-office:deepseek-pool:v1";
const workers = new Set(agents.filter((agent) => agent.room === "pool").map((agent) => agent.id));

export function readAssignments(): Record<string, Assignment> {
  const data = JSON.parse(localStorage.getItem(key) ?? "{}");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Dữ liệu nhóm không hợp lệ.");
  return data;
}

export async function setAssignment(id: string, assignment: Assignment | null): Promise<void> {
  if (!workers.has(id) || (assignment && (!rooms.some((room) => room.id === assignment.project)
    || !assignment.task.trim() || assignment.task.length > 2000))) throw new Error("Phân công không hợp lệ.");
  const save = () => {
    const assignments = readAssignments();
    if (assignment) {
      const occupied = [...workers].filter((worker) => worker !== id && assignments[worker]).length;
      if (occupied >= deepSeekPool.maxActive) throw new Error("Nhóm đã đạt giới hạn phân công đồng thời.");
      assignments[id] = assignment;
    } else {
      delete assignments[id];
    }
    localStorage.setItem(key, JSON.stringify(assignments));
  };
  if (navigator.locks) await navigator.locks.request(key, save);
  else save();
}
