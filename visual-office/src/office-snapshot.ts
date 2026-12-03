import { isWatchProject, watchProjectsOf } from "./presence.ts";
import { cleanModel } from "./model-name.mjs";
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
  brainHygiene?: BrainHygiene;
  /** Per-agent role summary for the flow map; absent when the watcher sent none or it was malformed. */
  roles?: Roles;
};
/**
 * Times are epoch ms. `dispatch` is Neon's latest Claude/Codex launch seen in its own transcript. `partial`: the
 * Antigravity home exists but could not be fully read, so a quiet Neon is unverified.
 */
/** `target` is "claude", "codex" or a dynamic lane id (EXTRA_ID); a dynamic label is "Giao việc <lane name>". */
export type NeonRole = { active: boolean; lastActivityAt?: number; startedAt?: number; focus?: string; dispatch?: { target: string; label: string; live: boolean; launchedAt?: number }; partial?: true };
/** `activity` is one of WORKER_ACTIVITIES; `startedAt` (epoch ms) is when the current run began; `model` an allowlisted model name. All optional. */
export type WorkerRole = { active: boolean; workers: number; lastActivityAt?: number; activity?: string; startedAt?: number; model?: string };
/** A dynamic agent lane (a non-sol Codex model or an office-agents.json CLI) on one project. */
export type ExtraRole = { id: string; name: string; short: string; role: string; active: boolean; model?: string; activity?: string; startedAt?: number; lastActivityAt?: number };
export type Roles = { neon: NeonRole; claude: WorkerRole; codex: WorkerRole; extras?: ExtraRole[] };
const MAX_ROLE_WORKERS = 999;
/** The only activity texts accepted for Claude and Codex (the watcher's fixed enum); anything else is dropped. */
export const WORKER_ACTIVITIES: readonly string[] = ["Đang đọc mã", "Đang sửa mã", "Đang chạy lệnh", "Đang gọi tác nhân", "Đang audit", "Đang xử lý"];
const NEON_FOCUS: readonly unknown[] = ["Đang điều phối", "Đang kiểm chứng", "Đang khảo sát", "Đang soạn thảo", "Đang xử lý"];
const DISPATCH_LABELS: Record<string, string> = { claude: "Giao việc Claude", codex: "Giao việc Codex" };
export const CORE_AGENT_IDS: readonly string[] = ["neon", "claude", "codex"];
/** Dynamic lane ids: lower-case words joined by "-" (model-gpt-6-2-astra, fable). */
export const EXTRA_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
const PROTOTYPE_KEYS = new Set(["constructor", "__proto__", "prototype", "toString", "valueOf", "hasOwnProperty"]);
// Lane names and roles: letters, digits, spaces and a few marks; never a path, markup or command syntax.
const LANE_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} ._·+()-]*$/u;
const MAX_EXTRAS = 8;
const laneText = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.length <= max && LANE_TEXT.test(value) ? value : null;
const isExtraId = (value: unknown): value is string => typeof value === "string" && EXTRA_ID.test(value) &&
  !CORE_AGENT_IDS.includes(value) && !PROTOTYPE_KEYS.has(value);
const dispatchLabel = (target: string, label: unknown): string | null => {
  if (Object.hasOwn(DISPATCH_LABELS, target)) return label === DISPATCH_LABELS[target] ? label : null;
  return isExtraId(target) && typeof label === "string" && label.startsWith("Giao việc ") && laneText(label.slice(10), 30) ? label : null;
};
const optionalModel = (value: unknown): { model?: string } => {
  const model = cleanModel(value);
  return model ? { model } : {};
};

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
  return { active: v.active, workers: v.workers as number, ...(last !== null ? { lastActivityAt: last } : {}), ...optionalActivity(v.activity), ...optionalTime(v.startedAt),
    ...optionalModel(v.model) };
}
/** One dynamic lane; null when any required field is malformed. Optional fields are dropped on their own. */
function extraRole(value: unknown): ExtraRole | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v) || !isExtraId(v.id) || typeof v.active !== "boolean") return null;
  const name = laneText(v.name, 48), short = laneText(v.short, 16), role = laneText(v.role, 24);
  if (!name || !short || !role) return null;
  const last = roleTime(v.lastActivity);
  return { id: v.id, name, short, role, active: v.active, ...optionalModel(v.model), ...optionalActivity(v.activity), ...optionalTime(v.startedAt),
    ...(typeof last === "number" ? { lastActivityAt: last } : {}) };
}
function extraRoles(value: unknown): ExtraRole[] {
  if (!Array.isArray(value)) return [];
  const out: ExtraRole[] = [];
  for (const item of value.slice(0, MAX_EXTRAS)) {
    const extra = extraRole(item);
    if (extra && !out.some((known) => known.id === extra.id)) out.push(extra);
  }
  return out;
}
function neonRole(value: unknown): NeonRole | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.active !== "boolean") return null;
  const last = roleTime(v.lastActivity);
  if (last === undefined) return null;
  const focus = typeof v.focus === "string" && NEON_FOCUS.includes(v.focus) ? v.focus : undefined;
  let dispatch: NeonRole["dispatch"];
  const d = v.dispatch as Record<string, unknown> | null | undefined;
  const label = d && typeof d === "object" && typeof d.target === "string" ? dispatchLabel(d.target, d.label) : null;
  if (d && label && typeof d.live === "boolean") {
    const launchedAt = roleTime(d.launchedAt);
    if (launchedAt !== undefined) dispatch = { target: d.target as string, label, live: d.live, ...(launchedAt !== null ? { launchedAt } : {}) };
  }
  return { active: v.active, ...(last !== null ? { lastActivityAt: last } : {}), ...optionalTime(v.startedAt), ...(focus ? { focus } : {}), ...(dispatch ? { dispatch } : {}),
    ...(v.partial === true ? { partial: true as const } : {}) };
}
/** Only what the flow map shows. Malformed roles are dropped on their own and never invalidate the snapshot. */
function roles(value: unknown): Roles | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const neon = neonRole(v.neon), claude = workerRole(v.claude), codex = workerRole(v.codex);
  if (!neon || !claude || !codex) return null;
  const extras = extraRoles(v.extras);
  return { neon, claude, codex, ...(extras.length ? { extras } : {}) };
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

const HYGIENE_LABELS = {
  fresh: "Khớp", stale: "Lệch commit", dirty: "Chưa commit",
  oversized: "Vượt 60 dòng", missing: "Thiếu handoff", unknown: "Chưa kiểm",
} as const;
const HYGIENE_ISSUES = ["missing", "oversized", "stale", "dirty", "unpushed"] as const;
type HygieneStatus = keyof typeof HYGIENE_LABELS;
type HygieneIssue = typeof HYGIENE_ISSUES[number];
export type BrainHygiene = {
  status: HygieneStatus;
  label: typeof HYGIENE_LABELS[HygieneStatus];
  issues: HygieneIssue[];
  handoffLines: number | null;
  headSha: string | null;
  dirtyCount: number | null;
  aheadCount: number | null;
};
const HYGIENE_FIELDS = ["status", "label", "issues", "handoffLines", "headSha", "dirtyCount", "aheadCount"] as const;
const hygieneCount = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
const hygieneIssue = (value: unknown): value is HygieneIssue => HYGIENE_ISSUES.some((issue) => issue === value);

function brainHygiene(value: unknown): BrainHygiene | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v) ||
      Object.keys(v).length !== HYGIENE_FIELDS.length || !HYGIENE_FIELDS.every((field) => Object.hasOwn(v, field))) return null;
  if (typeof v.status !== "string" || !Object.hasOwn(HYGIENE_LABELS, v.status)) return null;
  const status = v.status as HygieneStatus;
  const label = HYGIENE_LABELS[status];
  const { issues, handoffLines, headSha, dirtyCount, aheadCount } = v;
  if (v.label !== label || !Array.isArray(issues) || issues.length > HYGIENE_ISSUES.length ||
      ![...issues].every(hygieneIssue) || new Set(issues).size !== issues.length) return null;
  if (!hygieneCount(handoffLines) || !hygieneCount(dirtyCount) || !hygieneCount(aheadCount) ||
      (headSha !== null && (typeof headSha !== "string" || !/^[0-9a-f]{7,12}$/.test(headSha)))) return null;
  if (status === "unknown" || handoffLines === 0) {
    if (headSha !== null || dirtyCount !== null || aheadCount !== null) return null;
    if (status === "unknown") {
      if (handoffLines !== null || issues.length !== 0) return null;
    } else if (status !== "missing" || issues.length !== 1 || issues[0] !== "missing") return null;
  } else {
    if (headSha === null || dirtyCount === null ||
        issues.includes("missing") !== (handoffLines === null) ||
        issues.includes("oversized") !== (handoffLines !== null && handoffLines > 60) ||
        (issues.includes("stale") && handoffLines === null) ||
        issues.includes("dirty") !== (dirtyCount > 0) ||
        issues.includes("unpushed") !== (aheadCount !== null && aheadCount > 0)) return null;
    const primary = HYGIENE_ISSUES.find((issue) => issue !== "unpushed" && issues.includes(issue)) ?? "fresh";
    if (status !== primary) return null;
  }
  return { status, label, issues: [...issues], handoffLines, headSha, dirtyCount, aheadCount };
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
/**
 * A project discovered from the Shared Brain index (watch-only). `root` is present only when the watcher judged the workspace
 * path safe to show (an absolute drive path outside any user profile).
 */
export type CatalogEntry = { id: string; name: string; brain: string; root?: string };
/** `catalog` lists discovered projects that also have a valid desk; absent from older watchers. */
export type OfficeSnapshot = { at: number; desks: Record<string, Desk>; catalog?: CatalogEntry[] };
export type Connection = "connecting" | "connected" | "stale" | "unavailable";
const CATALOG_ID = /^[a-z0-9][a-z0-9-]{1,31}$/;
const CATALOG_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,47}$/u;
const CATALOG_BRAIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_CATALOG = 12;
/** An absolute drive path of plain characters, not under a user profile and without `..` (same rule as the watcher). */
export const safeWorkspace = (path: unknown): path is string => typeof path === "string" && /^[A-Za-z]:\\[A-Za-z0-9 ._()\\-]{1,200}$/.test(path) &&
  !/^[A-Za-z]:\\users(?:\\|$)/i.test(path) && !/\\\\|[. ](?:\\|$)/.test(path);

function catalogEntries(value: unknown, reserved: readonly string[]): CatalogEntry[] {
  if (!Array.isArray(value)) return [];
  const out: CatalogEntry[] = [];
  for (const item of value.slice(0, MAX_CATALOG)) {
    const v = item as Record<string, unknown> | null;
    if (!v || typeof v !== "object" || typeof v.id !== "string" || !CATALOG_ID.test(v.id) ||
      PROTOTYPE_KEYS.has(v.id) || reserved.includes(v.id) || out.some((known) => known.id === v.id)) continue;
    if (typeof v.name !== "string" || !CATALOG_NAME.test(v.name) || typeof v.brain !== "string" || !CATALOG_BRAIN.test(v.brain)) continue;
    out.push({ id: v.id, name: v.name, brain: v.brain, ...(safeWorkspace(v.root) ? { root: v.root } : {}) });
  }
  return out;
}

/** One desk per watch key; rooms without a project have no key and never appear here. Discovered projects are additive. */
export function officeSnapshot(value: unknown, receivedAt: number, keys: readonly string[] = watchKeys): OfficeSnapshot | null {
  const projects = watchProjectsOf(value);
  if (!projects) return null;
  const desks: Record<string, Desk> = {};

  for (const id of keys) {
    const desk = !PROTOTYPE_KEYS.has(id) && Object.hasOwn(projects, id) ? deskOf(projects[id]) : null;
    // Every required key must be present and well formed.
    if (!desk) return null;
    desks[id] = desk;
  }
  // A discovered project without a valid desk is left out on its own; it never invalidates the snapshot.
  const catalog = catalogEntries((value as { catalog?: unknown }).catalog, [...keys, "unassigned"]).filter((entry) => {
    const desk = Object.hasOwn(projects, entry.id) ? deskOf(projects[entry.id]) : null;
    if (desk) desks[entry.id] = desk;
    return Boolean(desk);
  });
  const at = parseIsoTimestamp((value as { observedAt?: unknown }).observedAt);
  return { at: Number.isFinite(at) ? at : receivedAt, desks, ...(catalog.length ? { catalog } : {}) };
}

function deskOf(project: unknown): Desk | null {
  if (!isWatchProject(project)) return null;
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
  const hygiene = brainHygiene((project as { brainHygiene?: unknown }).brainHygiene);
  const role = roles((project as { roles?: unknown }).roles);
  return { state, recent: claude.active, ...(Number.isFinite(lastActivity) ? { lastActivityAt: lastActivity } : {}), workers, delegations: runningDelegations,
    ...(last ? { lastDelegation: last } : {}),
    ...(brain ? { sharedBrain: brain } : {}),
    ...(hygiene ? { brainHygiene: hygiene } : {}),
    ...(role ? { roles: role } : {}),
    ...(partialDesk ? { partial: { agents: agentsFailed, transcripts: transcriptsFailed } } : {}),
    ...(atLeast.workers || atLeast.delegations ? { atLeast } : {}) };
}
