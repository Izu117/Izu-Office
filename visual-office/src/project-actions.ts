import { rooms, type RoomConfig } from "./office-rooms.ts";
import { boardRooms } from "./board-model.ts";
import type { Connection, OfficeSnapshot } from "./office-snapshot.ts";

/**
 * Pure helpers behind the detail panel's copy buttons and the pending-gate pill. No DOM, no clipboard, no writes: the
 * page copies what these return. Paths match session-watch's watchRoots; brain names match shared-brain-reader.
 */
export const BRAIN_INDEX = "G:\\AI-Workstation\\SHARED_BRAIN\\BRAIN_INDEX.md";
const PROJECTS: Record<string, { root: string; brain: string }> = {
  hoc: { root: "G:\\AI-Workstation\\Projects\\Hoc-List", brain: "Hoc-List" },
  cotk: { root: "G:\\AI-Workstation\\Projects\\COTK", brain: "COTK" },
  davinci: { root: "G:\\AI-Workstation\\LocalAI\\Davinci-edit", brain: "Davinci-Edit" },
  auto: { root: "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot", brain: "COTK-Auto-Bot" },
  ocr: { root: "G:\\AI-Workstation\\Projects\\OCR", brain: "OCR" },
  izu: { root: "G:\\AI-Workstation\\Izu Office", brain: "Izu-Office" },
};

export const workspacePath = (projectId: string): string | null => PROJECTS[projectId]?.root ?? null;
export const brainName = (projectId: string): string | null => PROJECTS[projectId]?.brain ?? null;

/** The three-line session opening from HANDOVER_PROTOCOL.md, for this project's Shared Brain records. */
export function sessionStartPrompt(projectId: string): string | null {
  const name = brainName(projectId);
  if (!name) return null;
  return [
    `Đọc ${BRAIN_INDEX}, sau đó GLOBAL_RULES.md nếu cần.`,
    `Chỉ mở handoffs/${name}.md và projects/${name}.md của workspace hiện hành.`,
    "Giữ cổng Owner và cập nhật snapshot của dự án theo HANDOVER_PROTOCOL.md.",
  ].join("\n");
}

/** Board-order ids of the projects whose Shared Brain note lists at least one pending gate. */
export function pendingGateProjects(list: readonly RoomConfig[], snapshot: OfficeSnapshot | null): string[] {
  return boardRooms(list).filter((room) => (snapshot?.desks[room.watchKey!]?.sharedBrain?.gates?.length ?? 0) > 0).map((room) => room.id);
}

/** The pill navigates only on connected data: a stale, unavailable or not-yet-read snapshot never drives gate navigation. */
export const gatePillEnabled = (connection: Connection, pendingCount: number): boolean => connection === "connected" && pendingCount > 0;

/** The next project with pending gates after `currentId`, wrapping around; null when none has any. */
export function nextPendingGateProject(list: readonly RoomConfig[] = rooms, snapshot: OfficeSnapshot | null, currentId: string): string | null {
  const pending = new Set(pendingGateProjects(list, snapshot));
  if (!pending.size) return null;
  const order = boardRooms(list).map((room) => room.id);
  const start = order.indexOf(currentId);
  for (let step = 1; step <= order.length; step++) {
    const id = order[(start + step + order.length) % order.length];
    if (pending.has(id)) return id;
  }
  return null;
}
