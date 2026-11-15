export interface PixelPoint { x: number; y: number }
export interface Overlay { file: string; x: number; y: number; w: number; h: number }
export interface ScenePoint extends PixelPoint { id: string; via: string; overlay?: Overlay }
export interface Seat extends ScenePoint {
  agent: string | null; room: string; face: "ne" | "nw" | "se" | "sw";
}
export interface RestSpot extends ScenePoint { pose: "sit" | "stand"; agents?: string[] }
export interface SceneData {
  image: { file: string; w: number; h: number };
  seats: Seat[];
  rest: RestSpot[];
  cast: Record<string, string>;
  nodes: Record<string, [number, number]>;
  edges: [string, string][];
  occluders: { polygon: [number, number][]; baseY: number }[];
  /** Ground footprints of furniture; no graph edge may cross one (checked by tests). */
  blockers?: { id: string; polygon: [number, number][] }[];
  /** Optional camera focus per room id (backdrop px); falls back to the room's seat centroid. */
  focus?: Record<string, PixelPoint>;
  /** Spec 006a: visitor and subagent beats (optional, additive). */
  activity?: SceneActivity;
}
export type XY = [number, number];
export interface ActivityRoom {
  /** Where the visitor stops to hand off, and the polyline from the entry to it (entry and approach excluded). */
  approach: XY; route: XY[];
  /** Where a worker stands to report to its Claude, reached from its slot through reportVia. */
  report: XY; reportVia?: XY[];
  slots: XY[]; overflow: XY;
}
export interface SceneActivity {
  visitor: string; workers: string[]; entry: XY; rooms: Record<string, ActivityRoom>;
}

// Reused results keep facing changes allocation-free in the ticker.
const facings = {
  front: [{ strip: "front", mirror: false }, { strip: "front", mirror: true }],
  back: [{ strip: "back", mirror: false }, { strip: "back", mirror: true }],
} as const;
export function walkFacing(dx: number, dy: number): { readonly strip: "front" | "back"; readonly mirror: boolean } {
  return dy >= 0 ? facings.front[dx < 0 ? 1 : 0] : facings.back[dx > 0 ? 1 : 0];
}
export function frameAt(elapsedMs: number): number {
  return ((Math.floor(elapsedMs / 125) % 4) + 4) % 4;
}

function requireScene(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error("Invalid scene: " + message);
}

/** Validated, undirected waypoint graph; all distances are backdrop pixels. */
export class SceneV2 {
  readonly data: SceneData;
  private readonly graph = new Map<string, Map<string, number>>();

  constructor(input: unknown) {
    const value = typeof input === "string" ? JSON.parse(input) : input;
    requireScene(value && typeof value === "object", "expected object");
    const data = value as SceneData;
    requireScene(data.image && typeof data.image.file === "string" && data.image.file.length > 0
      && Number.isFinite(data.image.w) && data.image.w > 0
      && Number.isFinite(data.image.h) && data.image.h > 0, "image");
    const inside = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y)
      && x >= 0 && y >= 0 && x < data.image.w && y < data.image.h;
    requireScene(data.nodes && typeof data.nodes === "object" && !Array.isArray(data.nodes), "nodes");
    for (const [name, point] of Object.entries(data.nodes)) {
      requireScene(name && Array.isArray(point) && point.length === 2 && inside(point[0], point[1]), "node " + name);
      this.graph.set(name, new Map());
    }
    requireScene(this.graph.size > 0 && Array.isArray(data.edges), "graph");
    for (const edge of data.edges) {
      requireScene(Array.isArray(edge) && edge.length === 2
        && this.graph.has(edge[0]) && this.graph.has(edge[1]), "edge");
      const [a, b] = edge;
      const length = Math.hypot(data.nodes[a][0] - data.nodes[b][0], data.nodes[a][1] - data.nodes[b][1]);
      this.graph.get(a)!.set(b, length);
      this.graph.get(b)!.set(a, length);
    }
    const seen = new Set<string>();
    const visit = (node: string) => {
      if (seen.has(node)) return;
      seen.add(node);
      for (const next of this.graph.get(node)!.keys()) visit(next);
    };
    visit(this.graph.keys().next().value!);
    requireScene(seen.size === this.graph.size, "disconnected graph");
    requireScene(Array.isArray(data.seats) && Array.isArray(data.rest), "seats/rest");
    requireScene(data.cast && typeof data.cast === "object" && !Array.isArray(data.cast), "cast");
    for (const character of Object.values(data.cast)) {
      requireScene(typeof character === "string" && character.length > 0, "cast character");
    }
    const ids = new Set<string>(), agents = new Set<string>();
    for (const point of [...data.seats, ...data.rest]) {
      requireScene(point && typeof point.id === "string" && point.id.length > 0 && !ids.has(point.id), "unique point ids");
      ids.add(point.id);
      requireScene(inside(point.x, point.y), "point " + point.id);
      requireScene(this.graph.has(point.via), "unknown via for " + point.id);
      if (point.overlay !== undefined) {
        const overlay = point.overlay;
        requireScene(overlay && typeof overlay.file === "string" && overlay.file.length > 0
          && inside(overlay.x, overlay.y) && Number.isFinite(overlay.w) && overlay.w > 0
          && Number.isFinite(overlay.h) && overlay.h > 0
          && overlay.x + overlay.w <= data.image.w && overlay.y + overlay.h <= data.image.h,
        "overlay " + point.id);
      }
    }
    for (const seat of data.seats) {
      requireScene(typeof seat.room === "string" && ["ne", "nw", "se", "sw"].includes(seat.face), "seat " + seat.id);
      requireScene(seat.agent === null || (typeof seat.agent === "string" && seat.agent.length > 0
        && !agents.has(seat.agent)), "one seat per agent");
      if (seat.agent !== null) {
        agents.add(seat.agent);
        requireScene(Object.hasOwn(data.cast, seat.agent), "missing cast for " + seat.agent);
      }
    }
    for (const rest of data.rest) {
      requireScene(rest.pose === "sit" || rest.pose === "stand", "rest pose");
      requireScene(rest.agents === undefined || (Array.isArray(rest.agents)
        && rest.agents.every((id) => typeof id === "string" && id.length > 0)), "rest agents");
    }
    requireScene(Array.isArray(data.occluders), "occluders");
    for (const occluder of data.occluders) {
      requireScene(occluder && Number.isFinite(occluder.baseY) && occluder.baseY >= 0
        && occluder.baseY < data.image.h && Array.isArray(occluder.polygon)
        && occluder.polygon.length >= 3, "occluder");
      for (const point of occluder.polygon) {
        requireScene(Array.isArray(point) && point.length === 2 && inside(point[0], point[1]), "occluder polygon");
      }
    }
    if (data.blockers !== undefined) {
      requireScene(Array.isArray(data.blockers), "blockers");
      for (const blocker of data.blockers) {
        requireScene(blocker && typeof blocker.id === "string" && Array.isArray(blocker.polygon)
          && blocker.polygon.length >= 3, "blocker");
        for (const point of blocker.polygon) {
          requireScene(Array.isArray(point) && point.length === 2 && inside(point[0], point[1]), "blocker " + blocker.id);
        }
      }
    }
    if (data.focus !== undefined) {
      requireScene(data.focus !== null && typeof data.focus === "object", "focus");
      for (const [room, point] of Object.entries(data.focus)) {
        requireScene(point && inside(point.x, point.y), "focus " + room);
      }
    }
    if (data.activity !== undefined) {
      const activity = data.activity;
      const xy = (p: unknown, what: string) => requireScene(Array.isArray(p) && p.length === 2 && inside(p[0], p[1]), what);
      requireScene(activity && typeof activity.visitor === "string" && Array.isArray(activity.workers)
        && activity.workers.length > 0 && activity.workers.every((id) => typeof id === "string"), "activity cast");
      xy(activity.entry, "activity entry");
      requireScene(activity.rooms && typeof activity.rooms === "object", "activity rooms");
      for (const [room, spec] of Object.entries(activity.rooms)) {
        xy(spec?.approach, "activity approach " + room);
        xy(spec.report, "activity report " + room);
        xy(spec.overflow, "activity overflow " + room);
        requireScene(Array.isArray(spec.route) && Array.isArray(spec.slots) && spec.slots.length > 0
          && (spec.reportVia === undefined || Array.isArray(spec.reportVia)), "activity lists " + room);
        for (const point of [...spec.route, ...spec.slots, ...(spec.reportVia ?? [])]) xy(point, "activity point " + room);
      }
    }
    this.data = data;
  }

  shortestPath(from: string, to: string): string[] {
    requireScene(this.graph.has(from) && this.graph.has(to), "unknown route node");
    const remaining = new Set(this.graph.keys());
    const distances = new Map<string, number>([[from, 0]]);
    const previous = new Map<string, string>();
    while (remaining.size) {
      let current: string | undefined, best = Infinity;
      for (const node of remaining) {
        const distance = distances.get(node) ?? Infinity;
        if (distance < best) { current = node; best = distance; }
      }
      if (current === undefined) throw new Error("Unreachable scene node");
      if (current === to) break;
      remaining.delete(current);
      for (const [next, length] of this.graph.get(current)!) {
        if (remaining.has(next) && best + length < (distances.get(next) ?? Infinity)) {
          distances.set(next, best + length);
          previous.set(next, current);
        }
      }
    }
    const path = [to];
    while (path[0] !== from) path.unshift(previous.get(path[0])!);
    return path;
  }

  route(from: ScenePoint, to: ScenePoint): PixelPoint[] {
    return [{ x: from.x, y: from.y }, ...this.shortestPath(from.via, to.via).map((node) => {
      const [x, y] = this.data.nodes[node];
      return { x, y };
    }), { x: to.x, y: to.y }];
  }

  seatForAgent(id: string): Seat | undefined { return this.data.seats.find((seat) => seat.agent === id); }
  restSpots(): readonly RestSpot[] { return this.data.rest; }
  restSpotFor(agentId: string, occupied: ReadonlySet<string> | ReadonlyMap<string, string>): RestSpot | undefined {
    return this.data.rest.find((spot) => !occupied.has(spot.id) && spot.overlay && spot.agents?.includes(agentId))
      // No painted sitting figure for this agent: only standing spots, never a stool or sofa seat.
      ?? this.data.rest.find((spot) => !occupied.has(spot.id) && !spot.overlay && spot.pose === "stand");
  }

  fitCamera(viewW: number, viewH: number): { scale: number; x: number; y: number } {
    requireScene(Number.isFinite(viewW) && Number.isFinite(viewH) && viewW > 24 && viewH > 24, "viewport");
    const scale = Math.min((viewW - 24) / this.data.image.w, (viewH - 24) / this.data.image.h, 2);
    return { scale, x: (viewW - this.data.image.w * scale) / 2, y: (viewH - this.data.image.h * scale) / 2 };
  }
}
