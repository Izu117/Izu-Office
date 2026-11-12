// Spec 005 step 3: turn the read-only /__izu/watch payload into character states and feed rows.
// Pure helpers (no DOM, no imports) so they can be tested directly; main.ts does the polling and rendering.
export type WatchDelegation = {
  id: string; target: "sol" | "deepseek" | "gemini"; label: string;
  state: "running" | "ended"; ok?: boolean; startedAt: string | null; endedAt?: string | null;
};
export type WatchPayload = {
  projects: Record<string, { claude: { active: boolean }; delegations: WatchDelegation[] }>;
};
export type Desired = Record<string, "working" | "idle">;
export type FeedRow = {
  id: string; project: string; target: WatchDelegation["target"]; label: string;
  outcome: "running" | "ended" | "failed"; at: string | null;
};

const running = (payload: WatchPayload, project: string, target: string) =>
  (payload.projects[project]?.delegations ?? []).some((item) => item.target === target && item.state === "running");

/** Which characters should be at their desk. Everyone else goes to the lounge through the idle scheduler. */
export function desiredStates(payload: WatchPayload, rooms: readonly { id: string; sol: string }[],
  workerIds: readonly string[]): Desired {
  const all = Object.values(payload.projects);
  const desired: Desired = { claude: all.some((project) => project.claude.active) ? "working" : "idle" };
  for (const room of rooms) desired[room.sol] = running(payload, room.id, "sol") ? "working" : "idle";
  desired.gemini = rooms.some((room) => running(payload, room.id, "gemini")) ? "working" : "idle";
  const busy = all.flatMap((project) => project.delegations).filter((item) => item.target === "deepseek" && item.state === "running").length;
  workerIds.forEach((id, index) => { desired[id] = index < busy ? "working" : "idle"; });
  return desired;
}

/** One Claude per project room, shown only while a Claude Code session for that project is active. */
export function claudePresence(payload: WatchPayload, rooms: readonly { id: string }[]): Record<string, boolean> {
  return Object.fromEntries(rooms.map((room) => ["claude-" + room.id, payload.projects[room.id]?.claude.active === true]));
}

const time = (value: string | null) => (value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0);

/** Recent delegations across all projects, newest first. Never carries more than the 80-char label. */
export function feedRows(payload: WatchPayload, limit = 12): FeedRow[] {
  return Object.entries(payload.projects)
    .flatMap(([project, data]) => data.delegations.map((item): FeedRow => ({
      id: item.id, project, target: item.target, label: item.label,
      outcome: item.state === "running" ? "running" : item.ok === false ? "failed" : "ended",
      at: item.state === "ended" && item.endedAt ? item.endedAt : item.startedAt,
    })))
    .sort((a, b) => time(b.at) - time(a.at))
    .slice(0, limit);
}

export function isWatchPayload(value: unknown): value is WatchPayload {
  const projects = (value as WatchPayload | null)?.projects;
  return Boolean(projects) && typeof projects === "object" && Object.values(projects).every((project) =>
    typeof project?.claude?.active === "boolean" && Array.isArray(project.delegations));
}
