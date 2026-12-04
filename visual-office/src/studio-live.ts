import { deskRoles, type Connection, type Desk, type DeskState, type Handoff, type OfficeSnapshot, type Roles } from "./office-snapshot.ts";
import type { RoomConfig } from "./office-rooms.ts";
import { claudeActivityText } from "./claude-activity.ts";

/** Shared wording of the watcher snapshot for the work board (the filename is kept to avoid churn). No DOM, no selection: a room's state depends only on its own desk. */
export type RoomState = DeskState | "unknown" | "unassigned";

export const connectionText: Record<Connection, string> = {
  connecting: "Đang kết nối",
  connected: "Đã kết nối",
  stale: "Dữ liệu đã cũ",
  unavailable: "Không đọc được dữ liệu",
};
const stateText: Record<Exclude<DeskState, "running">, string> = {
  quiet: "Yên tĩnh",
  recent: "Hoạt động gần đây",
  partial: "Chưa đọc đủ dữ liệu",
};

/** Active roles in display order, using the same model families and activity labels as the flow map. */
export function activeRoles(roles: Roles | undefined): { short: string; activity?: string }[] {
  if (!roles) return [];
  const { neon, claude, codex, extras } = roles;
  const active: { short: string; activity?: string }[] = [];
  if (neon.active) active.push({ short: "Neon", activity: neon.focus });
  if (claude.active || claude.workers > 0) {
    const family = /^(?:claude-)?(opus|sonnet|haiku)(?:$|-)/i.exec(claude.model ?? "")?.[1];
    const short = family ? family[0].toUpperCase() + family.slice(1).toLowerCase() : "Claude";
    active.push({ short, activity: claude.activity });
  }
  if (codex.active) active.push({ short: "Codex", activity: codex.activity });
  for (const { active: running, short, activity } of extras ?? []) {
    if (running) active.push({ short, activity });
  }
  return active;
}

/** An unassigned room never reads the watcher; only a connected snapshot can show activity. */
export function roomState(room: RoomConfig, connection: Connection, snapshot: OfficeSnapshot | null): RoomState {
  if (!room.watchKey) return "unassigned";
  const desk = snapshot?.desks[room.watchKey];
  if (connection !== "connected" || !desk) return "unknown";
  return desk.state === "running" || activeRoles(deskRoles(desk)).length ? "running" : desk.state;
}

const count = (value: number, atLeast: boolean | undefined) => (atLeast ? "Ít nhất " : "") + value;

/** "N agent con đang chạy", "N giao việc đang chạy" or both. A delegation-only run never says agent. */
function runningLine(desk: Desk): string {
  const parts: string[] = [];
  if (desk.workers) parts.push(`${count(desk.workers, desk.atLeast?.workers)} agent con`);
  if (desk.delegations) parts.push(`${count(desk.delegations, desk.atLeast?.delegations)} giao việc`);
  return parts.length ? parts.join(" · ") + " đang chạy" : "Đang chạy tác vụ";
}

export function stateLine(room: RoomConfig, connection: Connection, snapshot: OfficeSnapshot | null): string {
  const state = roomState(room, connection, snapshot);
  if (state === "unassigned") return "Chưa chọn dự án";
  if (state === "unknown") return connection === "stale" ? "Dữ liệu đã cũ" : connection === "connecting" ? "Đang đợi dữ liệu" : "Không đọc được dữ liệu";
  if (state !== "running") return stateText[state];
  const desk = snapshot!.desks[room.watchKey!];
  if (desk.state === "running") return runningLine(desk);
  const roles = activeRoles(deskRoles(desk));
  return (roles.length >= 3 ? `${roles.length} agent` : roles.map(({ short }) => short).join(" · ")) + " đang chạy";
}

const formatTime = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export type DeskFacts = { claude: string; workers: string; delegations: string; sync: string };

/** "Đồng bộ lúc HH:mm:ss (GMT+7)" for a snapshot, or the empty wording. */
export function syncText(snapshot: OfficeSnapshot | null): string {
  return snapshot ? `Đồng bộ lúc ${formatTime.format(snapshot.at)} (GMT+7)` : "Chưa nhận dữ liệu.";
}

/** The selected project's facts; null for a room without a project. */
export function deskFacts(room: RoomConfig, snapshot: OfficeSnapshot | null, now: number, connection: Connection = "connected"): DeskFacts | null {
  if (!room.watchKey) return null;
  const desk = snapshot?.desks[room.watchKey];
  return {
    claude: claudeActivityText(desk, now),
    workers: desk ? (desk.workers === null ? (desk.partial?.agents ? "Không đọc được" : "—") : count(desk.workers, desk.atLeast?.workers)) : "—",
    delegations: desk ? delegationCount(desk, connection) : "—",
    sync: syncText(snapshot),
  };
}

function delegationCount(desk: Desk, connection: Connection): string {
  const neon = deskRoles(desk)?.neon.dispatch?.live ? 1 : 0;
  const value = desk.delegations === null
    ? (neon ? "Ít nhất 1" : "Không đọc được")
    : count(desk.delegations + neon, desk.atLeast?.delegations);
  return neon && connection !== "connected" ? `Chưa rõ (lần đọc cuối: ${value})` : value;
}

/** The one wording of a handoff's status. "Đang chạy" needs a connected snapshot with live:true; stale data never claims live. */
export function handoffStatus(last: Handoff, connection: Connection): string {
  const background = last.mode === "background";
  return last.live ? (connection === "connected" ? "Đang chạy" : "Chưa rõ trạng thái hiện tại")
    : last.outcome === "completed" ? (background ? "Đã báo hoàn tất" : "Đã hoàn tất")
    : last.outcome === "failed" ? (background ? "Đã báo thất bại" : "Thất bại")
    : last.outcome === "killed" ? (background ? "Đã báo bị dừng" : "Đã dừng")
    : "Chưa rõ kết quả";
}
