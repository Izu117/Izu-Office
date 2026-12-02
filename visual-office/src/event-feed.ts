import { rooms, type RoomConfig } from "./office-rooms.ts";
import { boardRooms } from "./board-model.ts";
import { AGENTS, flowMapModel, type AgentId } from "./flow-map-model.ts";
import type { Connection, OfficeSnapshot } from "./office-snapshot.ts";

/**
 * Recent state changes seen by this page, in memory only (newest first, at most FEED_MAX). It diffs consecutive connected
 * snapshots: a stale or unavailable read never adds an event, and the first connected snapshot is only a baseline. The
 * preview scenario has its own fixed list, flagged `demo`, that never touches the real one. No DOM, no storage, no writes.
 */
export const FEED_MAX = 8;
export type FeedEvent = { key: string; at: number; projectId: string; text: string; demo: boolean };

type Seen = { running: Set<string>; delegations: Map<string, string>; dispatches: Map<string, string> };
/** Per source, what a partial read could not verify this poll: running link ids, and project ids for delegations/dispatches. */
type Held = { links: Set<string>; delegations: Set<string>; dispatches: Set<string> };
const short = (id: AgentId) => AGENTS.find((agent) => agent.id === id)!.short;
const SETTLED: Record<string, string> = { completed: "giao việc hoàn tất", failed: "giao việc thất bại", killed: "giao việc bị dừng" };

function seen(snapshot: OfficeSnapshot, list: readonly RoomConfig[]): { next: Seen; held: Held } {
  const map = flowMapModel("connected", snapshot, snapshot.at, {}, list);
  // Agent → project links only; the Neon → Opus/Codex hubs are reported through their dispatch.
  const running = new Set(map.links.filter((link) => link.state === "running" && link.to !== "claude" && link.to !== "codex").map((link) => link.id));
  const delegations = new Map<string, string>();
  const dispatches = new Map<string, string>();
  const held: Held = { links: new Set(), delegations: new Set(), dispatches: new Set() };
  for (const room of boardRooms(list)) {
    const desk = snapshot.desks[room.watchKey!];
    const last = desk?.lastDelegation;
    if (last) delegations.set(room.id, `${last.cli}|${last.launchedAt}|${last.live ? "live" : last.outcome}`);
    const dispatch = desk?.roles?.neon.dispatch;
    if (dispatch?.live) dispatches.set(room.id, `${dispatch.target}|${dispatch.label}|${dispatch.launchedAt ?? ""}`);
    if (desk?.partial?.agents) for (const agent of ["claude", "codex"]) held.links.add(`${agent}-${room.id}`);
    if (desk?.partial?.transcripts) held.delegations.add(room.id);
    if (desk?.roles?.neon.partial) { held.links.add(`neon-${room.id}`); held.dispatches.add(room.id); }
  }
  return { next: { running, delegations, dispatches }, held };
}

/** A source read as partial keeps its last observed state, so an unreadable poll is never a start or finish. */
function carry(prev: Seen, next: Seen, held: Held): void {
  for (const id of held.links) if (prev.running.has(id)) next.running.add(id); else next.running.delete(id);
  const keep = (before: Map<string, string>, after: Map<string, string>, ids: Set<string>) => {
    for (const id of ids) { const value = before.get(id); if (value === undefined) after.delete(id); else after.set(id, value); }
  };
  keep(prev.delegations, next.delegations, held.delegations);
  keep(prev.dispatches, next.dispatches, held.dispatches);
}

export type EventFeed = {
  /** Feed one poll result. Only a connected snapshot is diffed. */
  observe(connection: Connection, snapshot: OfficeSnapshot | null): void;
  /** Real events, newest first. */
  events(): FeedEvent[];
};

export function createEventFeed(list: readonly RoomConfig[] = rooms): EventFeed {
  const watched = boardRooms(list);
  const names = new Map(watched.map((room) => [room.id, room.name]));
  let prev: Seen | null = null;
  let events: FeedEvent[] = [];

  const push = (at: number, projectId: string, key: string, text: string) => {
    // A flapping source never repeats the newest line for the same project and change.
    if (events[0]?.key === key) return;
    events = [{ key, at, projectId, text, demo: false }, ...events].slice(0, FEED_MAX);
  };

  return {
    observe(connection, snapshot) {
      if (connection !== "connected" || !snapshot) return;
      const { next, held } = seen(snapshot, list);
      if (prev) {
        carry(prev, next, held);
        const at = snapshot.at;
        const linkName = (id: string) => { const [from, ...rest] = id.split("-"); return { from: from as AgentId, to: rest.join("-") }; };
        for (const id of next.running) if (!prev.running.has(id)) {
          const { from, to } = linkName(id);
          push(at, to, id + "|start", `${short(from)} · ${names.get(to)} · đang chạy`);
        }
        for (const id of prev.running) if (!next.running.has(id)) {
          const { from, to } = linkName(id);
          push(at, to, id + "|stop", `${short(from)} · ${names.get(to)} · vừa xong`);
        }
        for (const [projectId, value] of next.delegations) {
          const before = prev.delegations.get(projectId);
          if (before === value) continue;
          const [cli, launchedAt, state] = value.split("|");
          const isNew = !before || before.split("|")[1] !== launchedAt;
          const text = state === "live" ? (isNew ? "giao việc mới" : null) : SETTLED[state] ?? null;
          if (text) push(at, projectId, `${projectId}|delegation|${launchedAt}|${state}`, `Claude → ${cli} · ${names.get(projectId)} · ${text}`);
        }
        for (const [projectId, value] of next.dispatches) {
          if (prev.dispatches.get(projectId) === value) continue;
          const target = value.split("|")[0] as AgentId;
          push(at, projectId, `${projectId}|dispatch|${value}`, `Neon → ${short(target)} · ${names.get(projectId)} · giao việc mới`);
        }
      }
      prev = next;
    },
    events: () => events.slice(),
  };
}

/** The preview's fixed events, matching the flow map's preview scenario, timed back from when the preview was opened. */
export function demoEvents(since: number): FeedEvent[] {
  const minute = 60_000;
  const rows: [number, string, string][] = [
    [0, "izu", "Codex · Izu Office · đang chạy"],
    [1, "izu", "Neon → Codex · Izu Office · giao việc mới"],
    [2, "hoc", "Opus · Hốc List · đang chạy"],
    [3, "hoc", "Neon → Opus · Hốc List · giao việc mới"],
    [6, "cotk", "Opus · COTK · vừa xong"],
  ];
  return rows.map(([ago, projectId, text], i) => ({ key: "demo|" + i, at: since - ago * minute, projectId, text, demo: true }));
}

/** The list the panel shows: the preview's fixed events only on the map with the preview on; the real session otherwise. */
export function visibleEvents(view: "board" | "map", demo: boolean, real: FeedEvent[], demoSince: number): FeedEvent[] {
  return view === "map" && demo ? demoEvents(demoSince) : real;
}

/** A row's identity across repaints: the same change can recur later, so its time is part of it. */
export const eventId = (event: FeedEvent) => `${event.key}@${event.at}`;

/**
 * Where focus goes after the list is rebuilt: the same event if it is still listed, else the row now at the focused
 * row's old position (or the last row). -1 when the list is empty.
 */
export function focusIndex(nextIds: readonly string[], focusedId: string, focusedIndex: number): number {
  const same = nextIds.indexOf(focusedId);
  if (same >= 0) return same;
  return nextIds.length ? Math.min(Math.max(focusedIndex, 0), nextIds.length - 1) : -1;
}
