import { isWatchPayload } from "./presence.ts";
import { watchKeys } from "./office-rooms.ts";

export type DeskState = "quiet" | "recent" | "running";
export type Desk = {
  state: DeskState;
  recent: boolean;
  workers: number | null;
  delegations: number;
};
export type OfficeSnapshot = { at: number; desks: Record<string, Desk> };
export type Connection = "connecting" | "connected" | "stale" | "unavailable";

/** One desk per watch key; rooms without a project have no key and never appear here. */
export function officeSnapshot(value: unknown, receivedAt: number, keys: readonly string[] = watchKeys): OfficeSnapshot | null {
  if (!isWatchPayload(value)) return null;
  const desks: Record<string, Desk> = {};

  for (const id of keys) {
    const project = value.projects[id];
    if (!project) return null;
    const { claude, agents, delegations } = project;
    if (agents !== undefined && (!Array.isArray(agents) ||
      agents.some((agent) => !["running", "ended", "stopped"].includes(agent?.state)))) return null;
    if (delegations.some((delegation) => !["running", "ended"].includes(delegation?.state))) return null;
    const workers = agents?.filter((agent) => agent.state === "running").length ?? null;
    const runningDelegations = delegations.filter((delegation) => delegation.state === "running").length;
    const state = workers || runningDelegations ? "running" : claude.active ? "recent" : "quiet";
    desks[id] = { state, recent: claude.active, workers, delegations: runningDelegations };
  }
  const at = typeof value.observedAt === "string" ? Date.parse(value.observedAt) : NaN;
  return { at: Number.isFinite(at) ? at : receivedAt, desks };
}
