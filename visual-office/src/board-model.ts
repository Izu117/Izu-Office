import { rooms, type RoomConfig } from "./office-rooms.ts";
import { activityTime } from "./claude-activity.ts";
import { deskRoles, type BrainHygiene, type Connection, type Desk, type OfficeSnapshot } from "./office-snapshot.ts";
import { activeRoles, connectionText, deskFacts, handoffStatus, roomState, stateLine, syncText, type RoomState } from "./studio-live.ts";

/**
 * Pure projection of the watcher snapshot for the work board (/?scene=board). No DOM or data collection.
 * The global lists never depend on which project is selected.
 */
export type Tone = "running" | "recent" | "quiet" | "unknown";
/** `ideLabel`: an open workspace on current data. Display only; it never counts as activity. */
export type BoardProject = { id: string; name: string; label: string; tone: Tone; ideLabel?: string };
export type BoardActive = { id: string; name: string; label: string };
export type HandoffTone = "running" | "completed" | "failed" | "unknown";
export type BoardHandoff = { id: string; name: string; route: string; launched: string; status: string; tone: HandoffTone };
export type BoardView = {
  connection: Connection;
  connectionLabel: string;
  sync: string;
  /** One line when the data is not current or not complete; null when connected and complete. */
  notice: string | null;
  projects: BoardProject[];
  /** Only a connected snapshot can list an active project. */
  active: BoardActive[];
  activeSummary: string;
  activeEmpty: string | null;
  handoffs: BoardHandoff[];
  handoffEmpty: string | null;
};

const toneOf = (state: RoomState): Tone => (state === "running" ? "running" : state === "recent" ? "recent" : state === "quiet" ? "quiet" : "unknown");

/** The rooms that are projects. The unassigned workshop has no project and never appears on the board. */
export const boardRooms = (list: readonly RoomConfig[] = rooms): RoomConfig[] => list.filter((room) => room.watchKey);

/** Names of the IDEs holding this project open; empty unless the data is current. */
export const openIdes = (connection: Connection, desk: Desk | undefined): string[] =>
  connection === "connected" && desk?.ide?.open === true ? desk.ide.ides.map((item) => item.name) : [];
export const ideLabelOf = (names: readonly string[]): { ideLabel?: string } => (names.length ? { ideLabel: "Mở IDE · " + names.join(", ") } : {});

function projectHandoff(room: RoomConfig, desk: Desk | undefined, connection: Connection, now: number): BoardHandoff | null {
  const last = desk?.lastDelegation;
  const roles = deskRoles(desk);
  const dispatch = roles?.neon.dispatch;
  if (dispatch && (!last || (dispatch.live && !last.live) || (dispatch.launchedAt !== undefined && dispatch.launchedAt > last.launchedAt))) {
    const target = roles?.extras?.find((extra) => extra.id === dispatch.target)?.name ?? dispatch.label.replace(/^Giao việc /, "");
    return {
      id: room.id, name: room.name, route: `Neon → ${target}`,
      launched: dispatch.launchedAt === undefined ? "—" : activityTime(dispatch.launchedAt, now),
      status: dispatch.live ? (connection === "connected" ? "Đang chạy" : "Chưa rõ trạng thái hiện tại") : "Đã giao việc",
      tone: dispatch.live ? (connection === "connected" ? "running" : "unknown") : "completed",
    };
  }
  if (!last) return null;
  const tone: HandoffTone = last.live ? (connection === "connected" ? "running" : "unknown")
    : last.outcome === "completed" ? "completed" : last.outcome === "failed" || last.outcome === "killed" ? "failed" : "unknown";
  return { id: room.id, name: room.name, route: `Claude → ${last.cli}`, launched: activityTime(last.launchedAt, now), status: handoffStatus(last, connection), tone };
}

export function boardView(connection: Connection, snapshot: OfficeSnapshot | null, now: number, list: readonly RoomConfig[] = rooms): BoardView {
  const watched = boardRooms(list);
  const states = watched.map((room) => roomState(room, connection, snapshot));
  const projects = watched.map((room, i): BoardProject => ({ id: room.id, name: room.name, label: stateLine(room, connection, snapshot), tone: toneOf(states[i]),
    ...ideLabelOf(openIdes(connection, snapshot?.desks[room.watchKey!])) }));
  const active = watched.flatMap((room, i) => (states[i] === "running" ? [{ id: room.id, name: room.name, label: stateLine(room, connection, snapshot) }] : []));
  // Incomplete sources come from the desks' own partial flags, whatever the desk state: a recent or running desk can still have a failed source.
  const flags = watched.map((room) => snapshot?.desks[room.watchKey!]?.partial);
  const partial = connection === "connected" && flags.some(Boolean);
  const transcriptsIncomplete = flags.some((flag) => flag?.transcripts === true);

  const notice = connection === "stale" ? "Dữ liệu đã cũ: hiển thị lần đọc cuối, không khẳng định dự án nào đang chạy."
    : connection === "unavailable" ? "Không đọc được dữ liệu."
    : connection === "connecting" ? "Đang đợi dữ liệu."
    : partial ? "Một số nguồn chưa đọc đủ: hoạt động có thể chưa đầy đủ."
    : null;

  const live = connection === "connected" && snapshot !== null;
  // With an incomplete source, an empty list means "not seen", never zero.
  const activeSummary = !live ? "Chưa xác nhận" : active.length ? `${active.length} dự án đang chạy` : partial ? "Chưa thấy dự án đang chạy" : "Không có dự án đang chạy";
  const activeEmpty = active.length ? null
    : !live ? (connection === "connecting" ? "Đang đợi dữ liệu" : connection === "stale" ? "Dữ liệu đã cũ, chưa xác nhận dự án nào đang chạy" : "Không đọc được dữ liệu")
    : partial ? "Chưa thấy dự án đang chạy; một số nguồn chưa đọc đủ"
    : "Không có dự án nào đang chạy";

  const handoffs = watched.map((room) => projectHandoff(room, snapshot?.desks[room.watchKey!], connection, now))
    .filter((handoff) => handoff !== null);
  const handoffEmpty = handoffs.length ? null : !snapshot ? "Chưa nhận dữ liệu" : transcriptsIncomplete ? "Chưa ghi nhận lượt giao việc" : "Chưa có lượt giao việc nào";

  return { connection, connectionLabel: connectionText[connection], sync: syncText(snapshot), notice, projects, active, activeSummary, activeEmpty, handoffs, handoffEmpty };
}

/**
 * The Shared Brain block of the detail panel; null when the watcher sent neither a note nor hygiene for this project. `gates` and
 * `nextSteps` are null when no handoff was recognized (shown as no data), [] when the handoff lists none.
 */
export type BrainDetail = {
  status: string | null; updated: string | null; gates: string[] | null; nextSteps: string[] | null;
  hygiene?: BrainHygiene; hygieneStale?: boolean;
};
export type ProjectDetail = { id: string; name: string; label: string; tone: Tone; handoff: BoardHandoff | null; rows: [string, string][]; brain: BrainDetail | null };

/** A handoff header date reads as dd/MM/yyyy; a file time uses the board's GMT+7 activity format. */
function brainUpdated(value: string | null, now: number): string | null {
  if (!value) return null;
  const date = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return date ? `${date[3]}/${date[2]}/${date[1]}` : activityTime(Date.parse(value), now);
}

/** The selected project's own desk only. Another project's data never reaches this function. */
export function projectDetail(room: RoomConfig, connection: Connection, snapshot: OfficeSnapshot | null, now: number): ProjectDetail | null {
  const facts = deskFacts(room, snapshot, now, connection);
  if (!facts) return null;
  const desk = snapshot?.desks[room.watchKey!];
  const handoff = projectHandoff(room, desk, connection, now);
  const rows: [string, string][] = [
    ...(handoff ? ([["Tuyến giao việc", handoff.route], ["Khởi chạy", handoff.launched], ["Trạng thái giao việc", handoff.status]] as [string, string][]) : [["Giao việc gần nhất", "Chưa có"] as [string, string]]),
    ["Agent con đang chạy", facts.workers],
    ["Giao việc đang chạy", facts.delegations],
    ["Hoạt động Claude gần nhất", facts.claude],
    ["Dữ liệu", facts.sync],
  ];
  if (connection === "connected") {
    const summary = activeRoles(deskRoles(desk)).map(({ short, activity }) => activity ? `${short} (${activity})` : short).join(" · ");
    if (summary) rows.unshift(["Agent đang chạy", summary]);
  }
  const ides = openIdes(connection, desk);
  if (ides.length) rows.push(["IDE đang mở", ides.join(" · ")]);
  const note = desk?.sharedBrain;
  const hygiene = desk?.brainHygiene;
  const brain = note || hygiene ? {
    status: note ? note.status ?? note.summary[0] ?? "Chưa ghi trạng thái" : null,
    updated: brainUpdated(note?.updatedAt ?? null, now),
    gates: note?.gates ?? null,
    nextSteps: note?.nextSteps ?? null,
    ...(hygiene ? { hygiene, hygieneStale: connection === "stale" || connection === "unavailable" } : {}),
  } : null;
  return { id: room.id, name: room.name, label: stateLine(room, connection, snapshot), tone: toneOf(roomState(room, connection, snapshot)), handoff, rows, brain };
}
