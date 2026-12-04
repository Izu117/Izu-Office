import { rooms, roomsFor, watchKeys, type RoomConfig } from "./office-rooms.ts";
import { boardRooms, ideLabelOf, openIdes } from "./board-model.ts";
import { deskRoles, unverifiedLanes, type Connection, type Desk, type OfficeSnapshot } from "./office-snapshot.ts";

/**
 * Pure projection of the watcher snapshot for the signal flow map (/?view=map): the three core agent hubs plus any running or
 * recent dynamic lanes (non-sol Codex models, office-agents.json CLIs), the watched projects (the six rooms plus any the
 * watcher discovered) and the directed links between them. No DOM. Only a connected snapshot can mark anything "running";
 * the preview scenario is generated here, flagged `isDemo`, and never mixes with real data.
 */
export type CoreAgentId = "neon" | "claude" | "codex";
/** A core id or a dynamic lane id from the watcher (validated by office-snapshot.ts). */
export type AgentId = string;
export type FlowTone = "running" | "recent" | "quiet" | "unknown";
export type LinkState = "running" | "recent" | "quiet";
/**
 * A running link's (or agent's) timer: `elapsedMs` since its run began (clamped >= 0) and `watchdog` once that reaches
 * WATCHDOG_MS. Both are present only when the start time is known.
 */
export type Timer = { elapsedMs?: number; watchdog?: boolean };
/** One agent column entry. `slot` (0..MAX_EXTRA_LANES-1) is set on dynamic lanes only and picks their hue. */
export type AgentSpec = { id: AgentId; name: string; short: string; role: string; slot?: number; model?: string };
/**
 * `focus` (live or preview, running only): what the agent is doing, taken from its longest-running labelled link
 * (project links first, then hub links). Always a fixed watcher label, never free text.
 */
export type FlowAgent = AgentSpec & { tone: FlowTone; count: number; statusText: string; focus?: string } & Timer;
/** `ideLabel` (current data only): an open workspace. Display only; it never changes tone, agents, links or the summary. */
export type FlowProject = { id: string; name: string; tone: FlowTone; activeAgents: AgentId[]; gateCount: number; shortStatus: string; ideLabel?: string };
export type FlowLink = { id: string; from: AgentId; to: string; state: LinkState; label?: string } & Timer;
export type FlowMap = {
  isDemo: boolean;
  connection: Connection;
  /** One line for the toolbar pill. */
  summary: string;
  agents: FlowAgent[];
  projects: FlowProject[];
  /** The links of linkIds(projects, agents), in that order, so a renderer can build them once per topology. */
  links: FlowLink[];
  /** Running or recent dynamic lanes beyond MAX_EXTRA_LANES; absent when every one is drawn. */
  overflowLanes?: FlowOverflow;
};
/** `running` is 0 whenever the data cannot support a live claim. `summary` is the one-line tooltip. */
export type FlowOverflow = { count: number; running: number; names: string[]; summary: string };
/** Lane id → drawn slot, owned by one renderer so a lane keeps its place and hue while it stays drawn. */
export type SlotMap = Map<string, number>;

export const AGENTS: readonly (AgentSpec & { id: CoreAgentId })[] = [
  { id: "neon", name: "Antigravity · Neon", short: "Neon", role: "Điều phối" },
  { id: "claude", name: "Claude · Sonnet", short: "Sonnet", role: "Lead Coder" },
  { id: "codex", name: "Codex · gpt-6.2-sol", short: "Codex", role: "Backend & Audit" },
];
/** At most this many dynamic lanes are drawn (8 agents in all), sorted by id. */
export const MAX_EXTRA_LANES = 5;
/** Activity older than this is quiet rather than recent. */
export const RECENT_MS = 15 * 60 * 1000;
export const DEMO_BANNER = "Chế độ xem thử mô phỏng — không phải dữ liệu thật";
/** A run this long (5 minutes) gets the amber watchdog accent. */
export const WATCHDOG_MS = 5 * 60 * 1000;

/** Compact elapsed time: "MM:SS" under an hour, "60p+" from an hour on. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds >= 3600) return "60p+";
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
/** One pill or focus line: the label, then the elapsed time when known ("Đang sửa mã · 01:24"). */
export const timedText = (label: string, elapsedMs?: number): string => (elapsedMs === undefined ? label : `${label} · ${formatElapsed(elapsedMs)}`);

type Run = { label?: string; startedAt?: number };
/** A running link's label and timer; nothing when there is no label to show. */
function annotate(run: Run | undefined, now: number): { label?: string } & Timer {
  if (!run?.label) return {};
  if (run.startedAt === undefined) return { label: run.label };
  const elapsedMs = Math.max(0, now - run.startedAt);
  return { label: run.label, elapsedMs, watchdog: elapsedMs >= WATCHDOG_MS };
}

const RANK: Record<FlowTone, number> = { unknown: -1, quiet: 0, recent: 1, running: 2 };
const strongest = (states: LinkState[]): LinkState => states.reduce<LinkState>((best, s) => (RANK[s] > RANK[best] ? s : best), "quiet");
const linkId = (from: AgentId, to: string) => `${from}-${to}`;
export const projectLinkId = (from: AgentId, to: string) =>
  AGENTS.some((agent) => agent.id === from) && watchKeys.includes(to) ? linkId(from, to) : `${from}:${to}`;
export const isProjectLink = ({ id, from, to }: Pick<FlowLink, "id" | "from" | "to">) => id === projectLinkId(from, to);

/** Hub links first (Neon → each other agent), then every agent → each project in board order. */
export function linkIds(list: readonly RoomConfig[] = rooms, agents: readonly { id: AgentId }[] = AGENTS): { id: string; from: AgentId; to: string }[] {
  const hubs = agents.filter((agent) => agent.id !== "neon").map((agent) => ({ id: linkId("neon", agent.id), from: "neon", to: agent.id }));
  return [...hubs, ...boardRooms(list).flatMap((room) => agents.map((agent) => ({ id: projectLinkId(agent.id, room.id), from: agent.id, to: room.id })))];
}

const fresh = (lastAt: number | undefined, now: number) => lastAt !== undefined && now - lastAt >= 0 && now - lastAt <= RECENT_MS;
const byRecency = (active: boolean, lastAt: number | undefined, now: number): LinkState => (active ? "running" : fresh(lastAt, now) ? "recent" : "quiet");

const titleCase = (word: string) => word[0].toUpperCase() + word.slice(1).toLowerCase();

/** "claude-opus-5-5" → "Opus 5.5", CLI alias "opus" → "Opus"; any other allowlisted model is shown as is. */
const claudeModelName = (model: string) => {
  const match = /^claude-([a-z]+)-(\d+)-(\d+)(?:$|-)/i.exec(model);
  if (match) return `${titleCase(match[1])} ${match[2]}.${match[3]}`;
  return /^(opus|sonnet|haiku)$/i.test(model) ? titleCase(model) : model;
};

/** The short label: the model family when it is one Claude ships, else a bounded fallback that never echoes unknown text. */
const claudeModelShort = (model: string) => {
  const family = /^(?:claude-)?(opus|sonnet|haiku)(?:$|-)/i.exec(model);
  return family ? titleCase(family[1]) : "Claude";
};

/**
 * Places lanes in slots. Without `slotMap` the slots follow the given order. With it, a drawn lane keeps its slot, a lane
 * no longer drawn frees it, a newcomer takes the lowest free one, and the result is in slot order.
 */
function placeLanes(shown: AgentSpec[], slotMap?: SlotMap): AgentSpec[] {
  if (!slotMap) return shown.map((spec, slot) => ({ ...spec, slot }));
  const ids = new Set(shown.map((spec) => spec.id));
  for (const id of [...slotMap.keys()]) if (!ids.has(id)) slotMap.delete(id);
  const used = new Set(slotMap.values());
  let free = 0;
  for (const { id } of shown) {
    if (slotMap.has(id)) continue;
    while (used.has(free)) free++;
    slotMap.set(id, free);
    used.add(free);
  }
  return shown.map((spec) => ({ ...spec, slot: slotMap.get(spec.id)! })).sort((a, b) => a.slot - b.slot);
}

/**
 * The agent column (the three core agents, Claude and Codex named after the newest model the watcher observed, then up to
 * MAX_EXTRA_LANES dynamic lanes running or active within RECENT_MS on any listed project) and the lanes left over.
 * Running lanes are drawn first; among equals a lane that already holds a slot stays.
 */
function roster(snapshot: OfficeSnapshot | null, now: number, list: readonly RoomConfig[], slotMap?: SlotMap): { specs: AgentSpec[]; overflow: AgentSpec[]; running: Set<string> } {
  const desks = boardRooms(list).map((room) => snapshot?.desks[room.watchKey!]).filter((desk): desk is Desk => Boolean(desk));
  /** Running roles win, then recently active ones; an old idle room never names the agent, and an undated model is the last resort. */
  const newestModel = (role: "claude" | "codex") => {
    const items = desks.flatMap((desk) => deskRoles(desk)?.[role] ?? []);
    const isActive = (item: (typeof items)[number]) => item.active || (role === "claude" && item.workers > 0);
    const newest = (list: typeof items) => list.filter((item) => item.model).sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0]?.model;
    const active = items.filter(isActive);
    return newest(active) ?? newest(items.filter((item) => !isActive(item) && fresh(item.lastActivityAt, now)))
      ?? (active.length ? undefined : newest(items.filter((item) => item.lastActivityAt === undefined)));
  };
  const claude = newestModel("claude");
  const codex = newestModel("codex");
  const core = AGENTS.map((agent): AgentSpec => agent.id === "claude" && claude ? { ...agent, name: "Claude · " + claudeModelName(claude), short: claudeModelShort(claude), model: claude }
    : agent.id === "codex" && codex ? { ...agent, name: "Codex · " + codex, model: codex } : { ...agent });
  const extras = new Map<string, AgentSpec>();
  const running = new Set<string>();
  for (const desk of desks) {
    for (const extra of deskRoles(desk)?.extras ?? []) {
      if (extra.active) running.add(extra.id);
      if (extras.has(extra.id) || !(extra.active || fresh(extra.lastActivityAt, now))) continue;
      extras.set(extra.id, { id: extra.id, name: extra.name, short: extra.short, role: extra.role, ...(extra.model ? { model: extra.model } : {}) });
    }
  }
  const ranked = [...extras.values()].sort((a, b) => Number(running.has(b.id)) - Number(running.has(a.id)) ||
    Number(slotMap?.has(b.id) ?? false) - Number(slotMap?.has(a.id) ?? false) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { specs: [...core, ...placeLanes(ranked.slice(0, MAX_EXTRA_LANES), slotMap)], overflow: ranked.slice(MAX_EXTRA_LANES), running };
}

/** The agent column only; see roster(). */
export function flowAgents(snapshot: OfficeSnapshot | null, now: number, list: readonly RoomConfig[] = roomsFor(snapshot), slotMap?: SlotMap): AgentSpec[] {
  return roster(snapshot, now, list, slotMap).specs;
}

function overflowOf(lanes: readonly AgentSpec[], running: ReadonlySet<string>, live: boolean): FlowOverflow | undefined {
  if (!lanes.length) return undefined;
  const names = lanes.map((lane) => lane.name);
  const active = live ? lanes.filter((lane) => running.has(lane.id)).length : 0;
  return { count: lanes.length, running: active, names, summary: `+${lanes.length} lane khác ngoài sơ đồ${active ? ` (${active} đang chạy)` : ""}: ${names.join(", ")}` };
}

/** Each agent's state on one project. Without a role summary (older watcher) only Claude is known, from the desk itself. */
function deskStates(desk: Desk, agents: readonly AgentSpec[], now: number): Record<AgentId, LinkState> {
  const roles = deskRoles(desk);
  const out: Record<AgentId, LinkState> = {};
  for (const { id } of agents) {
    if (!roles) out[id] = id === "claude" ? byRecency(desk.recent, desk.lastActivityAt, now) : "quiet";
    else if (id === "neon") out[id] = byRecency(roles.neon.active, roles.neon.lastActivityAt, now);
    else if (id === "claude") out[id] = byRecency(roles.claude.active || roles.claude.workers > 0, roles.claude.lastActivityAt, now);
    else if (id === "codex") out[id] = byRecency(roles.codex.active, roles.codex.lastActivityAt, now);
    else {
      const extra = roles.extras?.find((item) => item.id === id);
      out[id] = extra ? byRecency(extra.active, extra.lastActivityAt, now) : "quiet";
    }
  }
  return out;
}

/** Each agent's activity label and run start on one project (validated watcher fields only). */
function deskRuns(desk: Desk): Record<AgentId, Run> {
  const roles = deskRoles(desk);
  if (!roles) return {};
  const dispatch = roles.neon.dispatch;
  const out: Record<AgentId, Run> = {
    neon: { label: roles.neon.focus, startedAt: roles.neon.startedAt ?? (dispatch?.live ? dispatch.launchedAt : undefined) },
    claude: { label: roles.claude.activity, startedAt: roles.claude.startedAt },
    codex: { label: roles.codex.activity, startedAt: roles.codex.startedAt },
  };
  for (const extra of roles.extras ?? []) out[extra.id] = { label: extra.activity, startedAt: extra.startedAt };
  return out;
}

const projectStatus = (tone: FlowTone, active: AgentId[], partial: boolean, agents: readonly AgentSpec[]): string =>
  tone === "running" ? (active.length >= 3 ? `${active.length} agent đang chạy` : `${active.map((id) => agents.find((agent) => agent.id === id)?.short ?? id).join(" · ")} đang chạy`)
    : tone === "recent" ? "Hoạt động gần đây" : tone === "quiet" ? "Yên lặng"
    : partial ? "Chưa đọc đủ dữ liệu" : "Chưa xác nhận";
const agentStatus = (tone: FlowTone, count: number): string =>
  tone === "running" ? (count ? `Đang chạy · ${count} dự án` : "Đang chạy") : tone === "recent" ? "Hoạt động gần đây" : tone === "quiet" ? "Yên lặng" : "Chưa xác nhận";

/** The agent's focus: its longest-running labelled link, project links before hub links. */
function agentFocus(id: AgentId, links: FlowLink[]): { focus?: string } & Timer {
  const labelled = links.filter((link) => link.from === id && link.state === "running" && link.label);
  const projects = labelled.filter(isProjectLink);
  const pool = projects.length ? projects : labelled;
  const best = pool.reduce<FlowLink | null>((top, link) => (!top || (link.elapsedMs ?? -1) > (top.elapsedMs ?? -1) ? link : top), null);
  if (!best) return {};
  return { focus: best.label, ...(best.elapsedMs !== undefined ? { elapsedMs: best.elapsedMs, watchdog: Boolean(best.watchdog) } : {}) };
}

function assemble(isDemo: boolean, connection: Connection, summary: string, specs: readonly AgentSpec[], projects: FlowProject[], links: FlowLink[], unverified: ReadonlySet<AgentId> = new Set()): FlowMap {
  const agents = specs.map((spec): FlowAgent => {
    const { id } = spec;
    const own = links.filter((link) => link.from === id || (!isProjectLink(link) && link.to === id));
    const count = projects.filter((project) => project.activeAgents.includes(id)).length;
    const best = strongest(own.map((link) => link.state));
    // An unreadable source (a partial Neon, or any unverified lane of this agent) cannot confirm it is quiet.
    const tone: FlowTone = connection !== "connected" && !isDemo ? "unknown" : unverified.has(id) && best === "quiet" ? "unknown" : best;
    return { ...spec, tone, count, statusText: agentStatus(tone, count), ...(tone === "running" ? agentFocus(id, links) : {}) };
  });
  return { isDemo, connection, summary, agents, projects, links };
}

/** The preview's dynamic lane: a second Codex model next to Sol. */
export const DEMO_LANE: AgentSpec = { id: "model-gpt-6-2-astra", name: "Astra 6.2", short: "Astra", role: "Model động", model: "gpt-6.2-astra", slot: 0 };

/**
 * The preview scenario: fixed, deterministic, and never derived from the snapshot. Opus edits Hốc List for 01:45 (normal),
 * Codex audits Izu Office for 06:12 (past the 5-minute watchdog) and the dynamic Astra 6.2 lane reads OCR for 00:48.
 */
function demoMap(connection: Connection, list: readonly RoomConfig[]): FlowMap {
  const EDIT = 105_000, AUDIT = 372_000, READ = 48_000;
  const specs: AgentSpec[] = [...AGENTS.map((agent) => ({ ...agent })), DEMO_LANE];
  const astra = DEMO_LANE.id;
  const timer = (label: string, elapsedMs: number) => ({ label, elapsedMs, watchdog: elapsedMs >= WATCHDOG_MS });
  const scenario: Record<string, { states: Record<AgentId, LinkState>; runs?: Record<AgentId, ReturnType<typeof timer>>; gates?: number }> = {
    hoc: { states: { claude: "running", neon: "recent" }, runs: { claude: timer("Đang sửa mã", EDIT) } },
    izu: { states: { codex: "running", neon: "recent" }, runs: { codex: timer("Đang audit", AUDIT) } },
    ocr: { states: { [astra]: "running", neon: "recent" }, runs: { [astra]: timer("Đang đọc mã", READ) } },
    cotk: { states: { claude: "recent" } },
    davinci: { states: { neon: "recent" }, gates: 2 },
  };
  const hubs: FlowLink[] = [
    { id: linkId("neon", "claude"), from: "neon", to: "claude", state: "running", ...timer("Giao việc Claude", EDIT) },
    { id: linkId("neon", "codex"), from: "neon", to: "codex", state: "running", ...timer("Giao việc Codex", AUDIT) },
    { id: linkId("neon", astra), from: "neon", to: astra, state: "running", ...timer("Giao việc Astra 6.2", READ) },
  ];
  const links: FlowLink[] = [...hubs];
  const projects = boardRooms(list).map((room) => {
    const plan = scenario[room.id] ?? { states: {} };
    const states = specs.map((agent) => plan.states[agent.id] ?? "quiet");
    specs.forEach((agent, i) => links.push({ id: projectLinkId(agent.id, room.id), from: agent.id, to: room.id, state: states[i], ...(plan.runs?.[agent.id] ?? {}) }));
    const active = specs.filter((_, i) => states[i] === "running").map((agent) => agent.id);
    const tone = strongest(states);
    return { id: room.id, name: room.name, tone, activeAgents: active, gateCount: plan.gates ?? 0, shortStatus: projectStatus(tone, active, false, specs) };
  });
  const running = projects.filter((project) => project.tone === "running").length;
  return assemble(true, connection, `Xem thử · ${running} dự án có luồng đang chạy`, specs, projects, links);
}

/** `list` defaults to the six rooms plus the snapshot's discovered projects; the preview always uses the fixed rooms. */
export function flowMapModel(connection: Connection, snapshot: OfficeSnapshot | null, now: number, { demo = false, slotMap }: { demo?: boolean; slotMap?: SlotMap } = {}, list?: readonly RoomConfig[]): FlowMap {
  if (demo) return demoMap(connection, list ?? rooms);
  const roomList = list ?? roomsFor(snapshot);
  const live = connection === "connected" && snapshot !== null;
  const { specs, overflow, running: runningLanes } = roster(snapshot, now, roomList, slotMap);
  const overflowIds = new Set(overflow.map((lane) => lane.id));
  const ids = new Set(specs.map((agent) => agent.id));
  const dispatches = new Map<AgentId, LinkState[]>();
  const labels = new Map<AgentId, { live: boolean; label: string; startedAt?: number }>();
  const links: FlowLink[] = [];
  const unverified = new Set<AgentId>();
  const projects = boardRooms(roomList).map((room): FlowProject => {
    const desk = snapshot?.desks[room.watchKey!];
    const gateCount = desk?.sharedBrain?.gates?.length ?? 0;
    // Last observed states; a stale read keeps only "it was active", never "it is running".
    const seen = desk ? deskStates(desk, specs, now) : {};
    const states = specs.map((agent) => (!live && seen[agent.id] === "running" ? "recent" : seen[agent.id] ?? "quiet"));
    const runs = desk ? deskRuns(desk) : {};
    // Only a running link carries a label and timer, so stale data never shows a live claim.
    specs.forEach((agent, i) => links.push({ id: projectLinkId(agent.id, room.id), from: agent.id, to: room.id, state: states[i],
      ...(states[i] === "running" ? annotate(runs[agent.id], now) : {}) }));
    const roles = deskRoles(desk);
    const dispatch = roles?.neon.dispatch;
    if (dispatch && dispatch.target !== "neon" && ids.has(dispatch.target)) {
      dispatches.set(dispatch.target, [...(dispatches.get(dispatch.target) ?? []), dispatch.live && live ? "running" : "recent"]);
      const known = labels.get(dispatch.target);
      if (!known || (dispatch.live && !known.live)) labels.set(dispatch.target, { live: dispatch.live, label: dispatch.label, startedAt: dispatch.launchedAt });
    }
    const active = live ? specs.filter((_, i) => states[i] === "running").map((agent) => agent.id) : [];
    const lost = unverifiedLanes(desk);
    if (live) for (const id of lost) unverified.add(id);
    const partial = Boolean(desk?.partial) || lost.length > 0;
    const best = strongest(states);
    // A running lane that did not fit the column still keeps its project from reading as quiet.
    const undrawn = live ? (roles?.extras ?? []).filter((extra) => extra.active && overflowIds.has(extra.id)).length : 0;
    const tone: FlowTone = !live || !desk ? "unknown" : undrawn ? "running" : best === "quiet" && partial ? "unknown" : best;
    const status = projectStatus(tone, active, partial, specs);
    const shortStatus = !undrawn ? status : active.length ? `${status} · +${undrawn} lane khác` : `+${undrawn} lane khác đang chạy`;
    return { id: room.id, name: room.name, tone, activeAgents: active, gateCount, shortStatus, ...ideLabelOf(openIdes(live ? connection : "connecting", desk)) };
  });
  const hubs: FlowLink[] = specs.filter((agent) => agent.id !== "neon").map(({ id: target }) => {
    const state = strongest(dispatches.get(target) ?? []);
    return { id: linkId("neon", target), from: "neon", to: target, state, ...(state === "running" ? annotate(labels.get(target), now) : {}) };
  });
  if (live && boardRooms(roomList).some((room) => deskRoles(snapshot?.desks[room.watchKey!])?.neon.partial)) unverified.add("neon");
  const running = projects.filter((project) => project.tone === "running").length;
  const summary = connection === "stale" ? "Dữ liệu đã cũ · không khẳng định luồng đang chạy"
    : connection === "unavailable" ? "Không đọc được dữ liệu"
    : !live ? "Đang đợi dữ liệu"
    : running ? `${running} dự án có luồng đang chạy` : "Không có luồng đang chạy";
  const hidden = overflowOf(overflow, runningLanes, live);
  return { ...assemble(false, connection, summary, specs, projects, [...hubs, ...links], unverified), ...(hidden ? { overflowLanes: hidden } : {}) };
}
