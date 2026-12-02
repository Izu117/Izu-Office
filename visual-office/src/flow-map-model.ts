import { rooms, type RoomConfig } from "./office-rooms.ts";
import { boardRooms } from "./board-model.ts";
import type { Connection, Desk, OfficeSnapshot } from "./office-snapshot.ts";

/**
 * Pure projection of the watcher snapshot for the signal flow map (/?view=map): three agent hubs, the six watched projects
 * and the fixed set of directed links between them. No DOM. Only a connected snapshot can mark anything "running"; the
 * preview scenario is generated here, flagged `isDemo`, and never mixes with real data.
 */
export type AgentId = "neon" | "claude" | "codex";
export type FlowTone = "running" | "recent" | "quiet" | "unknown";
export type LinkState = "running" | "recent" | "quiet";
/** `focus` (Neon only, live data only): the newest sanitized focus line of an active Neon conversation. */
export type FlowAgent = { id: AgentId; name: string; role: string; tone: FlowTone; count: number; statusText: string; focus?: string };
export type FlowProject = { id: string; name: string; tone: FlowTone; activeAgents: AgentId[]; gateCount: number; shortStatus: string };
export type FlowLink = { id: string; from: AgentId; to: string; state: LinkState; label?: string };
export type FlowMap = {
  isDemo: boolean;
  connection: Connection;
  /** One line for the toolbar pill. */
  summary: string;
  agents: FlowAgent[];
  projects: FlowProject[];
  /** Always the same links in the same order (see linkIds), so a renderer can build them once. */
  links: FlowLink[];
};

export const AGENTS: readonly { id: AgentId; name: string; short: string; role: string }[] = [
  { id: "neon", name: "Antigravity · Neon", short: "Neon", role: "Điều phối" },
  { id: "claude", name: "Claude · Opus 5.5", short: "Opus", role: "Lead Coder" },
  { id: "codex", name: "Codex · gpt-6.2-sol", short: "Codex", role: "Backend & Audit" },
];
/** Activity older than this is quiet rather than recent. */
export const RECENT_MS = 15 * 60 * 1000;
export const DEMO_BANNER = "Chế độ xem thử mô phỏng — không phải dữ liệu thật";

const RANK: Record<FlowTone, number> = { unknown: -1, quiet: 0, recent: 1, running: 2 };
const strongest = (states: LinkState[]): LinkState => states.reduce<LinkState>((best, s) => (RANK[s] > RANK[best] ? s : best), "quiet");
const linkId = (from: AgentId, to: string) => `${from}-${to}`;

/** Hub links first (Neon → Claude, Neon → Codex), then Neon, Claude, Codex → each project in board order. */
export function linkIds(list: readonly RoomConfig[] = rooms): { id: string; from: AgentId; to: string }[] {
  const hubs = [{ id: linkId("neon", "claude"), from: "neon" as const, to: "claude" }, { id: linkId("neon", "codex"), from: "neon" as const, to: "codex" }];
  return [...hubs, ...boardRooms(list).flatMap((room) => AGENTS.map((agent) => ({ id: linkId(agent.id, room.id), from: agent.id, to: room.id })))];
}

const byRecency = (active: boolean, lastAt: number | undefined, now: number): LinkState =>
  active ? "running" : lastAt !== undefined && now - lastAt >= 0 && now - lastAt <= RECENT_MS ? "recent" : "quiet";

/** Each agent's state on one project. Without a role summary (older watcher) only Claude is known, from the desk itself. */
function deskStates(desk: Desk, now: number): Record<AgentId, LinkState> {
  const roles = desk.roles;
  if (!roles) return { neon: "quiet", claude: byRecency(desk.recent, desk.lastActivityAt, now), codex: "quiet" };
  return {
    neon: byRecency(roles.neon.active, roles.neon.lastActivityAt, now),
    claude: byRecency(roles.claude.active || roles.claude.workers > 0, roles.claude.lastActivityAt, now),
    codex: byRecency(roles.codex.active, roles.codex.lastActivityAt, now),
  };
}

const shortNames = (ids: AgentId[]) => ids.map((id) => AGENTS.find((agent) => agent.id === id)!.short).join(" · ");
const projectStatus = (tone: FlowTone, active: AgentId[], partial: boolean): string =>
  tone === "running" ? (active.length >= 3 ? "3 agent đang chạy" : `${shortNames(active)} đang chạy`) : tone === "recent" ? "Hoạt động gần đây" : tone === "quiet" ? "Yên lặng"
    : partial ? "Chưa đọc đủ dữ liệu" : "Chưa xác nhận";
const agentStatus = (tone: FlowTone, count: number): string =>
  tone === "running" ? (count ? `Đang chạy · ${count} dự án` : "Đang chạy") : tone === "recent" ? "Hoạt động gần đây" : tone === "quiet" ? "Yên lặng" : "Chưa xác nhận";

function assemble(isDemo: boolean, connection: Connection, summary: string, projects: FlowProject[], links: FlowLink[], neonFocus?: string, neonPartial = false): FlowMap {
  const agents = AGENTS.map(({ id, name, role }): FlowAgent => {
    const own = links.filter((link) => link.from === id || link.to === id);
    const count = projects.filter((project) => project.activeAgents.includes(id)).length;
    const best = strongest(own.map((link) => link.state));
    // An unreadable Antigravity source cannot confirm a quiet Neon.
    const tone: FlowTone = connection !== "connected" && !isDemo ? "unknown" : id === "neon" && neonPartial && best === "quiet" ? "unknown" : best;
    return { id, name, role, tone, count, statusText: agentStatus(tone, count), ...(id === "neon" && neonFocus ? { focus: neonFocus } : {}) };
  });
  return { isDemo, connection, summary, agents, projects, links };
}

/** The preview scenario: fixed, deterministic, and never derived from the snapshot. */
function demoMap(connection: Connection, list: readonly RoomConfig[]): FlowMap {
  const scenario: Record<string, { states: Partial<Record<AgentId, LinkState>>; gates?: number }> = {
    hoc: { states: { claude: "running", neon: "recent" } },
    izu: { states: { codex: "running", neon: "recent" } },
    cotk: { states: { claude: "recent" } },
    davinci: { states: { neon: "recent" }, gates: 2 },
  };
  const hubs: FlowLink[] = [
    { id: linkId("neon", "claude"), from: "neon", to: "claude", state: "running", label: "Đang sửa UI tầng 06" },
    { id: linkId("neon", "codex"), from: "neon", to: "codex", state: "running", label: "Audit read-only" },
  ];
  const links: FlowLink[] = [...hubs];
  const projects = boardRooms(list).map((room) => {
    const plan = scenario[room.id] ?? { states: {} };
    const states = AGENTS.map((agent) => plan.states[agent.id] ?? "quiet");
    AGENTS.forEach((agent, i) => links.push({ id: linkId(agent.id, room.id), from: agent.id, to: room.id, state: states[i] }));
    const active = AGENTS.filter((_, i) => states[i] === "running").map((agent) => agent.id);
    const tone = strongest(states);
    return { id: room.id, name: room.name, tone, activeAgents: active, gateCount: plan.gates ?? 0, shortStatus: projectStatus(tone, active, false) };
  });
  const running = projects.filter((project) => project.tone === "running").length;
  return assemble(true, connection, `Xem thử · ${running} dự án có luồng đang chạy`, projects, links, "Điều phối Hốc List và Izu Office");
}

export function flowMapModel(connection: Connection, snapshot: OfficeSnapshot | null, now: number, { demo = false }: { demo?: boolean } = {}, list: readonly RoomConfig[] = rooms): FlowMap {
  if (demo) return demoMap(connection, list);
  const live = connection === "connected" && snapshot !== null;
  const dispatches = { claude: [] as LinkState[], codex: [] as LinkState[] };
  const labels: Partial<Record<"claude" | "codex", { live: boolean; label: string }>> = {};
  const links: FlowLink[] = [];
  const projects = boardRooms(list).map((room): FlowProject => {
    const desk = snapshot?.desks[room.watchKey!];
    const gateCount = desk?.sharedBrain?.gates?.length ?? 0;
    // Last observed states; a stale read keeps only "it was active", never "it is running".
    const seen: Record<AgentId, LinkState> = desk ? deskStates(desk, now) : { neon: "quiet", claude: "quiet", codex: "quiet" };
    const states = AGENTS.map((agent) => (!live && seen[agent.id] === "running" ? "recent" : seen[agent.id]));
    AGENTS.forEach((agent, i) => links.push({ id: linkId(agent.id, room.id), from: agent.id, to: room.id, state: states[i] }));
    const dispatch = desk?.roles?.neon.dispatch;
    if (dispatch) {
      dispatches[dispatch.target].push(dispatch.live && live ? "running" : "recent");
      const known = labels[dispatch.target];
      if (!known || (dispatch.live && !known.live)) labels[dispatch.target] = { live: dispatch.live, label: dispatch.label };
    }
    const active = live ? AGENTS.filter((_, i) => states[i] === "running").map((agent) => agent.id) : [];
    const partial = Boolean(desk?.partial);
    const best = strongest(states);
    const tone: FlowTone = !live || !desk ? "unknown" : best === "quiet" && partial ? "unknown" : best;
    return { id: room.id, name: room.name, tone, activeAgents: active, gateCount, shortStatus: projectStatus(tone, active, partial) };
  });
  const hubs: FlowLink[] = (["claude", "codex"] as const).map((target) => {
    const state = strongest(dispatches[target]);
    const label = state === "running" ? labels[target]?.label : undefined;
    return { id: linkId("neon", target), from: "neon", to: target, state, ...(label ? { label } : {}) };
  });
  let neonFocus: { at: number; text: string } | undefined;
  let neonPartial = false;
  if (live) for (const room of boardRooms(list)) {
    const neon = snapshot?.desks[room.watchKey!]?.roles?.neon;
    if (neon?.partial) neonPartial = true;
    if (neon?.active && neon.focus && (!neonFocus || (neon.lastActivityAt ?? 0) > neonFocus.at)) neonFocus = { at: neon.lastActivityAt ?? 0, text: neon.focus };
  }
  const running = projects.filter((project) => project.tone === "running").length;
  const summary = connection === "stale" ? "Dữ liệu đã cũ · không khẳng định luồng đang chạy"
    : connection === "unavailable" ? "Không đọc được dữ liệu"
    : !live ? "Đang đợi dữ liệu"
    : running ? `${running} dự án có luồng đang chạy` : "Không có luồng đang chạy";
  return assemble(false, connection, summary, projects, [...hubs, ...links], neonFocus?.text, neonPartial);
}
