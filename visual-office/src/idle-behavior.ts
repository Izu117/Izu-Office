export interface IdleZone {
  id: string;
  position: { col: number; row: number };
  activity: "coffee" | "sitting" | "gaming" | "chatting" | "phone";
}

export interface IdleCallbacks {
  travel(id: string, zone: IdleZone, arrived: () => void): boolean;
  returnToDesk(id: string, arrived: () => void): boolean;
}

type Phase = "idle" | "walking" | "visiting" | "returning";
interface Agent {
  phase: Phase; nextAt: number; zone: IdleZone | null; previous: string | null;
  token: number; suspended: boolean; deadline: number; pending: boolean;
}

const STAGGER_MIN = 1_000, STAGGER_MAX = 6_000;
const DWELL_MIN = 3_000, DWELL_MAX = 6_000;
const REST_MIN = 4_000, REST_MAX = 10_000;
const RETURN_TIMEOUT = 10_000, RETRY = 1_000;

/** Pure timed scheduler for desk-to-lounge idle trips. */
export class IdleBehavior {
  private readonly ids: string[];
  private readonly zones: IdleZone[];
  private readonly callbacks: IdleCallbacks;
  private readonly random: () => number;
  private readonly agents = new Map<string, Agent>();
  private readonly occupied = new Map<string, string>();
  private now = 0;

  constructor(ids: readonly string[], zones: readonly IdleZone[], callbacks: IdleCallbacks, random: () => number = Math.random) {
    this.ids = [...new Set(ids)];
    this.zones = [...zones];
    this.callbacks = callbacks;
    this.random = random;
    this.ids.forEach((id, index) => this.agents.set(id, {
      phase: "idle", nextAt: STAGGER_MIN + index * 600 + this.sample() * 300, zone: null,
      previous: null, token: 0, suspended: false, deadline: 0, pending: false,
    }));
  }

  tick(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return;
    this.now += deltaMs;
    for (const id of this.ids) {
      const agent = this.agents.get(id)!;
      if (agent.suspended) continue;
      if (agent.deadline > 0 && this.now >= agent.deadline) {
        agent.token++;
        this.release(id, agent);
        agent.pending = false;
        agent.phase = "idle";
        agent.nextAt = this.now + RETRY;
      }
      if (this.now < agent.nextAt) continue;
      if (agent.phase === "idle") this.depart(id, agent);
      else if (agent.phase === "visiting" || (agent.phase === "returning" && !agent.pending)) this.sendHome(id, agent);
    }
  }

  suspend(id: string): void {
    const agent = this.agents.get(id);
    if (!agent) return;
    agent.suspended = true; agent.token++; agent.pending = false;
    this.release(id, agent); agent.phase = "idle"; agent.nextAt = 0;
  }

  resume(id: string): void {
    const agent = this.agents.get(id);
    if (!agent || !agent.suspended) return;
    agent.suspended = false; agent.token++; agent.phase = "idle";
    agent.nextAt = this.now + this.between(STAGGER_MIN, STAGGER_MAX);
  }

  private depart(id: string, agent: Agent): void {
    const available = this.zones.filter((zone) => !this.occupied.has(zone.id));
    const varying = available.filter((zone) => zone.id !== agent.previous);
    const choices = varying.length > 0 ? varying : this.zones.length === 1 ? available : [];
    if (choices.length === 0) { agent.nextAt = this.now + RETRY; return; }
    const zone = choices[Math.floor(this.sample() * choices.length)];
    const token = ++agent.token;
    agent.phase = "walking"; agent.zone = zone; agent.nextAt = Infinity;
    agent.deadline = this.now + 20000;
    this.occupied.set(zone.id, id);
    let ok = false;
    try { ok = this.callbacks.travel(id, zone, () => this.arrive(id, token)); } catch { ok = false; }
    if (agent.token !== token || agent.phase !== "walking") return;
    if (!ok) { this.release(id, agent); agent.phase = "idle"; agent.nextAt = this.now + this.between(REST_MIN, REST_MAX); }
  }

  private arrive(id: string, token: number): void {
    const agent = this.agents.get(id);
    if (!agent || agent.token !== token || agent.phase !== "walking") return;
    agent.phase = "visiting";
    agent.deadline = 0;
    agent.nextAt = this.now + this.between(DWELL_MIN, DWELL_MAX);
  }

  private sendHome(id: string, agent: Agent): void {
    if (agent.phase !== "visiting" && agent.phase !== "returning") return;
    const token = ++agent.token;
    agent.phase = "returning"; agent.pending = true; agent.nextAt = Infinity;
    if (agent.zone) agent.deadline = this.now + RETURN_TIMEOUT;
    let ok = false;
    try { ok = this.callbacks.returnToDesk(id, () => this.returned(id, token)); } catch { ok = false; }
    if (agent.token !== token || agent.phase !== "returning") return;
    if (!ok) { this.release(id, agent); agent.pending = false; agent.nextAt = this.now + RETRY; }
  }

  private returned(id: string, token: number): void {
    const agent = this.agents.get(id);
    if (!agent || agent.token !== token || agent.phase !== "returning") return;
    this.release(id, agent); agent.pending = false; agent.phase = "idle";
    agent.nextAt = this.now + this.between(REST_MIN, REST_MAX);
  }

  private release(id: string, agent: Agent): void {
    if (agent.zone) {
      if (this.occupied.get(agent.zone.id) === id) this.occupied.delete(agent.zone.id);
      agent.previous = agent.zone.id; agent.zone = null;
    }
    agent.deadline = 0;
  }

  private sample(): number {
    const value = this.random();
    return Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999_999) : 0;
  }

  private between(min: number, max: number): number {
    return min + this.sample() * (max - min);
  }
}
