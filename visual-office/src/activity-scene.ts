// Spec 006a: pure helpers for the living-office beats (no DOM, no Pixi) so they can be tested directly.
// Snapshots drive persistent worker status; fresh events drive one-shot visits and report-backs.
import type { WatchAgent, WatchPayload, WorkerStatus } from "./presence";

export type SceneWorker = { key: string; room: string; sessionId: string; agentId: string; status: WorkerStatus; startedAt: number };

/** Stable key for one child: project room, exact parent session, child id. */
export const workerKey = (room: string, sessionId: string, agentId: string) => room + "|" + sessionId + "|" + agentId;

const rank: Record<WorkerStatus, number> = { running: 0, pending: 1, completed: 2, failed: 2, killed: 2, unknown: 2 };
export const workerStatus = (agent: WatchAgent): WorkerStatus =>
  agent.state === "running" ? "running" : agent.outcome === null || agent.outcome === "pending" ? "pending" : agent.outcome;

const startOf = (agent: WatchAgent) => { const ms = Date.parse(agent.startedAt ?? ""); return Number.isFinite(ms) ? ms : 0; };
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Status-independent order (start time, then child id): when everyone fits, slots and looks are assigned in
 *  this order so a worker keeps its place and appearance when its status changes or the page reloads. */
export function stableOrder(rows: readonly SceneWorker[]): SceneWorker[] {
  return [...rows].sort((a, b) => a.startedAt - b.startedAt || byId(a.agentId, b.agentId) || byId(a.sessionId, b.sessionId));
}

/** Workers the scene should show, per room, in priority order. Delivered children are never shown from a
 *  snapshot: their only scene beat is the one-shot report-back, so a reload simply leaves them out. */
export function sceneWorkers(payload: WatchPayload, roomIds: readonly string[]): SceneWorker[] {
  const out: SceneWorker[] = [];
  for (const room of roomIds) {
    const agents = (payload.projects[room]?.agents ?? []).filter((agent) =>
      typeof agent?.agentId === "string" && typeof agent.parentSessionId === "string" && agent.delivery !== "delivered");
    const rows = agents.map((agent) => ({ agent, status: workerStatus(agent) }))
      .sort((a, b) => rank[a.status] - rank[b.status] || startOf(a.agent) - startOf(b.agent) || byId(a.agent.agentId, b.agent.agentId));
    for (const { agent, status } of rows) {
      out.push({ key: workerKey(room, agent.parentSessionId, agent.agentId), room, sessionId: agent.parentSessionId, agentId: agent.agentId, status, startedAt: startOf(agent) });
    }
  }
  return out;
}

/**
 * Slot assignment for one room. `wanted` is in priority order (running before stopped or ended). Held workers
 * (visibly reporting) keep their slot; the remaining slots go to the top of `wanted`. A worker that still
 * qualifies keeps its previous slot; one pushed out by a higher-priority newcomer gives its slot up.
 */
export function assignSlots(previous: ReadonlyMap<string, number>, wanted: readonly string[], held: ReadonlySet<string>,
  slots: number): { slots: Map<string, number>; overflow: number } {
  const next = new Map<string, number>();
  const heldShown = [...held].filter((key) => previous.has(key) && previous.get(key)! < slots);
  const qualifying = new Set([...heldShown, ...wanted.filter((key) => !held.has(key)).slice(0, Math.max(0, slots - heldShown.length))]);
  for (const [key, slot] of previous) if (qualifying.has(key) && slot < slots) next.set(key, slot);
  const used = new Set(next.values());
  for (const key of wanted) {
    if (next.has(key) || !qualifying.has(key)) continue;
    let free = 0;
    while (used.has(free)) free++;
    if (free >= slots) break;
    next.set(key, free);
    used.add(free);
  }
  return { slots: next, overflow: wanted.filter((key) => !next.has(key)).length };
}

export type VisitRequest = { room: string; sessionId: string; promptId: string };
export const visitKey = (visit: VisitRequest) => visit.room + "|" + visit.sessionId + "|" + visit.promptId;

/** One shared visitor. Visits are keyed by project, parent session and prompt: a repeat of the same prompt is
 *  dropped (while waiting, being served, or recently served); distinct prompts in one room each get a visit,
 *  in arrival order. The queue and the memory of served prompts are bounded. */
export class VisitQueue {
  private readonly waiting: VisitRequest[] = [];
  private readonly seen: string[] = [];
  private readonly limit: number;
  constructor(limit = 6) { this.limit = limit; }
  push(visit: VisitRequest): boolean {
    const key = visitKey(visit);
    if (this.seen.includes(key) || this.waiting.length >= this.limit) return false;
    this.seen.push(key);
    if (this.seen.length > 64) this.seen.shift();
    this.waiting.push(visit);
    return true;
  }
  next(): VisitRequest | undefined { return this.waiting.shift(); }
  get size(): number { return this.waiting.length; }
}

/** Status chip text and colour. Only a delivered "completed" report is ever green. */
export const CHIP: Record<WorkerStatus | "reporting" | "queued", { text: string; fill: number }> = {
  queued: { text: "Chờ báo cáo", fill: 0x5b6573 },
  running: { text: "Đang chạy", fill: 0x2f5fb8 },
  pending: { text: "Chờ kết quả", fill: 0xb7791f },
  completed: { text: "Đã xong", fill: 0x4f6475 },
  failed: { text: "Thất bại", fill: 0xb03a2e },
  killed: { text: "Đã dừng", fill: 0x6b7280 },
  unknown: { text: "Chưa rõ", fill: 0x6b7280 },
  reporting: { text: "Đang báo cáo", fill: 0x1f7a4f },
};
