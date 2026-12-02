import { isWatchPayload } from "./presence.ts";
import { watchKeys } from "./office-rooms.ts";
import { parseIsoTimestamp } from "./telemetry-time.mjs";

/** The source names a watch payload may mark as failed; anything else is treated as every source failing. */
const SOURCES: readonly unknown[] = ["agents", "transcripts"];

/** "partial": a source could not be read and nothing positive was seen, so quiet is not verified. */
export type DeskState = "quiet" | "recent" | "running" | "partial";
export type Desk = {
  state: DeskState;
  recent: boolean;
  /** Epoch ms of the newest observed Claude transcript write, straight from the source; absent when none or unparsable. */
  lastActivityAt?: number;
  /** null = unknown (no agent data, or the agent source failed and saw nothing). */
  workers: number | null;
  /** null = the transcript source failed and saw nothing, so zero is not verified. */
  delegations: number | null;
  /** Present only when a source failed. */
  partial?: { agents: boolean; transcripts: boolean };
  /** Present only when a positive count came from a healthy source while another contributing source failed: the count is a lower bound. */
  atLeast?: { workers: boolean; delegations: boolean };
  /** The project's newest delegation, as supplied by the watcher (merged `lastDelegation` contract); absent when none or malformed. */
  lastDelegation?: Handoff;
  /** Read-only Shared Brain note for this project (Packet 2); absent when none or malformed. */
  sharedBrain?: BrainNote;
  /** Per-agent role summary for the flow map; absent when the watcher sent none or it was malformed. */
  roles?: Roles;
};
/**
 * Times are epoch ms. `dispatch` is Neon's latest Claude/Codex launch seen in its own transcript. `partial`: the
 * Antigravity home exists but could not be fully read, so a quiet Neon is unverified.
 */
export type NeonRole = { active: boolean; lastActivityAt?: number; startedAt?: number; focus?: string; dispatch?: { target: "claude" | "codex"; label: string; live: boolean; launchedAt?: number }; partial?: true };
/** `activity` is one of WORKER_ACTIVITIES; `startedAt` (epoch ms) is when the current run began. Both optional. */
export type WorkerRole = { active: boolean; workers: number; lastActivityAt?: number; activity?: string; startedAt?: number };
export type Roles = { neon: NeonRole; claude: WorkerRole; codex: WorkerRole };
const MAX_ROLE_WORKERS = 999;
/** The only activity texts accepted for Claude and Codex (the watcher's fixed enum); anything else is dropped. */
export const WORKER_ACTIVITIES: readonly string[] = ["Đang đọc mã", "Đang sửa mã", "Đang chạy lệnh", "Đang gọi tác nhân", "Đang audit", "Đang xử lý"];
const NEON_FOCUS: readonly unknown[] = ["Đang điều phối", "Đang kiểm chứng", "Đang khảo sát", "Đang soạn thảo", "Đang xử lý"];
const DISPATCH_LABELS = { claude: "Giao việc Claude", codex: "Giao việc Codex" } as const;

/** Optional fields added later: a malformed value is dropped on its own and never invalidates its role. */
const optionalTime = (value: unknown): { startedAt?: number } => {
  const ms = roleTime(value);
  return typeof ms === "number" ? { startedAt: ms } : {};
};
const optionalActivity = (value: unknown): { activity?: string } =>
  typeof value === "string" && WORKER_ACTIVITIES.includes(value) ? { activity: value } : {};

/** null = absent; undefined = malformed. */
const roleTime = (value: unknown): number | null | undefined => {
  if (value === undefined) return null;
  const ms = parseIsoTimestamp(value);
  return Number.isFinite(ms) ? ms : undefined;
};
function workerRole(value: unknown): WorkerRole | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.active !== "boolean") return null;
  if (!Number.isInteger(v.workers) || (v.workers as number) < 0 || (v.workers as number) > MAX_ROLE_WORKERS) return null;
  const last = roleTime(v.lastActivity);
  if (last === undefined) return null;
  return { active: v.active, workers: v.workers as number, ...(last !== null ? { lastActivityAt: last } : {}), ...optionalActivity(v.activity), ...optionalTime(v.startedAt) };
}
function neonRole(value: unknown): NeonRole | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.active !== "boolean") return null;
  const last = roleTime(v.lastActivity);
  if (last === undefined) return null;
  const focus = typeof v.focus === "string" && NEON_FOCUS.includes(v.focus) ? v.focus : undefined;
  let dispatch: NeonRole["dispatch"];
  const d = v.dispatch as Record<string, unknown> | null | undefined;
  if (d && typeof d === "object" && (d.target === "claude" || d.target === "codex") && d.label === DISPATCH_LABELS[d.target] && typeof d.live === "boolean") {
    const launchedAt = roleTime(d.launchedAt);
    if (launchedAt !== undefined) dispatch = { target: d.target, label: DISPATCH_LABELS[d.target], live: d.live, ...(launchedAt !== null ? { launchedAt } : {}) };
  }
  return { active: v.active, ...(last !== null ? { lastActivityAt: last } : {}), ...optionalTime(v.startedAt), ...(focus ? { focus } : {}), ...(dispatch ? { dispatch } : {}),
    ...(v.partial === true ? { partial: true as const } : {}) };
}
/** Only what the flow map shows. Malformed roles are dropped on their own and never invalidate the snapshot. */
function roles(value: unknown): Roles | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const neon = neonRole(v.neon), claude = workerRole(v.claude), codex = workerRole(v.codex);
  return neon && claude && codex ? { neon, claude, codex } : null;
}
/**
 * `updatedAt` is a date (YYYY-MM-DD, from the handoff header) or a full ISO time (file mtime). `gates` and `nextSteps` are
 * null when no handoff was recognized (unknown), and [] only when a recognized handoff lists none.
 */
export type BrainNote = { status: string | null; updatedAt: string | null; summary: string[]; gates: string[] | null; nextSteps: string[] | null };
const MAX_BRAIN_TEXT = 240;
const MAX_BRAIN_ITEMS = 3;
const BRAIN_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

const brainText = (value: unknown): string | null | undefined =>
  value === null || value === undefined ? null : typeof value === "string" && value.trim() && value.length <= MAX_BRAIN_TEXT ? value.trim() : undefined;
/** undefined = malformed; null = unknown (absent or null), kept apart from a verified empty list. */
const brainList = (value: unknown): string[] | null | undefined => {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_BRAIN_ITEMS) return undefined;
  const list = value.map(brainText);
  return list.every((item): item is string => typeof item === "string") ? list : undefined;
};

/** Only what the detail panel shows. A malformed note is dropped on its own and never invalidates the snapshot. */
function brainNote(value: unknown): BrainNote | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const status = brainText(v.status);
  const updatedAt = brainText(v.updatedAt);
  const listed = brainList(v.summary);
  const gates = brainList(v.gates);
  const nextSteps = brainList(v.nextSteps);
  if (status === undefined || updatedAt === undefined || listed === undefined || gates === undefined || nextSteps === undefined) return null;
  const summary = listed ?? [];
  if (updatedAt !== null && (!BRAIN_DATE.test(updatedAt) || !Number.isFinite(Date.parse(updatedAt)))) return null;
  if (!status && !updatedAt && !summary.length && !gates?.length && !nextSteps?.length) return null;
  return { status, updatedAt, summary, gates, nextSteps };
}
export type HandoffOutcome = "pending" | "completed" | "failed" | "killed" | "unknown";
export type Handoff = { cli: string; mode: "foreground" | "background"; launchedAt: number; live: boolean; outcome: HandoffOutcome };
const HANDOFF_OUTCOMES: readonly unknown[] = ["pending", "completed", "failed", "killed", "unknown"];
const CLI_LABELS: readonly unknown[] = ["Codex CLI", "OpenCode CLI", "Antigravity CLI"];

/** Only what the strip shows. A malformed summary is dropped on its own and never invalidates the snapshot. */
function handoff(value: unknown): Handoff | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || v.caller !== "claude") return null;
  const cli = v.cli;
  const launchedAt = roleTime(v.launchedAt);
  if (typeof cli !== "string" || !CLI_LABELS.includes(cli) || typeof launchedAt !== "number") return null;
  if (v.mode !== "foreground" && v.mode !== "background") return null;
  if (!HANDOFF_OUTCOMES.includes(v.outcome)) return null;
  // Live means a pending task the watcher still has evidence for; any settled outcome is not live.
  return { cli, mode: v.mode, launchedAt, outcome: v.outcome as HandoffOutcome, live: v.live === true && v.outcome === "pending" };
}
export type OfficeSnapshot = { at: number; desks: Record<string, Desk> };
export type Connection = "connecting" | "connected" | "stale" | "unavailable";

/** One desk per watch key; rooms without a project have no key and never appear here. */
export function officeSnapshot(value: unknown, receivedAt: number, keys: readonly string[] = watchKeys): OfficeSnapshot | null {
  if (!isWatchPayload(value)) return null;
  const desks: Record<string, Desk> = {};

  for (const id of keys) {
    const project = value.projects[id];
    if (!project) return null;
    const { claude, agents, delegations, partial } = project;
    // A malformed marker is treated as every source failing, never as healthy.
    const failed: readonly unknown[] = partial === undefined ? []
      : Array.isArray(partial) && partial.every((source) => SOURCES.includes(source)) ? partial : SOURCES;
    const agentsFailed = failed.includes("agents");
    const transcriptsFailed = failed.includes("transcripts");
    if (agents !== undefined && (!Array.isArray(agents) ||
      agents.some((agent) => !["running", "ended", "stopped"].includes(agent?.state)))) return null;
    if (delegations.some((delegation) => !["running", "ended"].includes(delegation?.state))) return null;
    const seenWorkers = agents?.filter((agent) => agent.state === "running").length ?? null;
    const seenDelegations = delegations.filter((delegation) => delegation.state === "running").length;
    // Positive activity from a healthy source always shows; only an unverified zero becomes unknown.
    const workers = seenWorkers === 0 && agentsFailed ? null : seenWorkers;
    const runningDelegations = seenDelegations === 0 && transcriptsFailed ? null : seenDelegations;
    const partialDesk = agentsFailed || transcriptsFailed;
    const atLeast = { workers: Boolean(seenWorkers) && agentsFailed, delegations: seenDelegations > 0 && transcriptsFailed };
    const state: DeskState = seenWorkers || seenDelegations ? "running" : claude.active ? "recent" : partialDesk ? "partial" : "quiet";
    const lastActivity = parseIsoTimestamp(claude.lastActivity);
    const last = handoff((project as { lastDelegation?: unknown }).lastDelegation);
    const brain = brainNote((project as { sharedBrain?: unknown }).sharedBrain);
    const role = roles((project as { roles?: unknown }).roles);
    desks[id] = { state, recent: claude.active, ...(Number.isFinite(lastActivity) ? { lastActivityAt: lastActivity } : {}), workers, delegations: runningDelegations,
      ...(last ? { lastDelegation: last } : {}),
      ...(brain ? { sharedBrain: brain } : {}),
      ...(role ? { roles: role } : {}),
      ...(partialDesk ? { partial: { agents: agentsFailed, transcripts: transcriptsFailed } } : {}),
      ...(atLeast.workers || atLeast.delegations ? { atLeast } : {}) };
  }
  const at = parseIsoTimestamp(value.observedAt);
  return { at: Number.isFinite(at) ? at : receivedAt, desks };
}
