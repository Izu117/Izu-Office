import { isWatchPayload } from "./presence.ts";

export const projectIds = ["lora", "hoc", "auto", "izu"] as const;
export type ProjectId = typeof projectIds[number];
export type DeskState = "quiet" | "recent" | "running";
export type Desk = {
  state: DeskState;
  recent: boolean;
  workers: number | null;
  delegations: number;
};
export type OfficeSnapshot = { at: number; desks: Record<ProjectId, Desk> };
export type Connection = "connecting" | "connected" | "stale" | "unavailable";

export function officeSnapshot(value: unknown, receivedAt: number): OfficeSnapshot | null {
  if (!isWatchPayload(value)) return null;
  const desks = {} as Record<ProjectId, Desk>;

  for (const id of projectIds) {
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
