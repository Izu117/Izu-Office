import { isWatchPayload } from "./presence.ts";
import { watchKeys } from "./office-rooms.ts";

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
};
export type HandoffOutcome = "pending" | "completed" | "failed" | "killed" | "unknown";
export type Handoff = { cli: string; mode: "foreground" | "background"; launchedAt: number; live: boolean; outcome: HandoffOutcome };
const HANDOFF_OUTCOMES: readonly unknown[] = ["pending", "completed", "failed", "killed", "unknown"];
const MAX_CLI = 40;

/** Only what the strip shows. A malformed summary is dropped on its own and never invalidates the snapshot. */
function handoff(value: unknown): Handoff | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || v.caller !== "claude") return null;
  const cli = typeof v.cli === "string" ? v.cli.trim() : "";
  const launchedAt = typeof v.launchedAt === "string" ? Date.parse(v.launchedAt) : NaN;
  if (!cli || cli.length > MAX_CLI || !Number.isFinite(launchedAt)) return null;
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
    const lastActivity = typeof claude.lastActivity === "string" ? Date.parse(claude.lastActivity) : NaN;
    const last = handoff((project as { lastDelegation?: unknown }).lastDelegation);
    desks[id] = { state, recent: claude.active, ...(Number.isFinite(lastActivity) ? { lastActivityAt: lastActivity } : {}), workers, delegations: runningDelegations,
      ...(last ? { lastDelegation: last } : {}),
      ...(partialDesk ? { partial: { agents: agentsFailed, transcripts: transcriptsFailed } } : {}),
      ...(atLeast.workers || atLeast.delegations ? { atLeast } : {}) };
  }
  const at = typeof value.observedAt === "string" ? Date.parse(value.observedAt) : NaN;
  return { at: Number.isFinite(at) ? at : receivedAt, desks };
}
