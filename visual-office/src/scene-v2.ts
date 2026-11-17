export interface PixelPoint { x: number; y: number }
export interface Overlay { file: string; x: number; y: number; w: number; h: number }
export interface ScenePoint extends PixelPoint { id: string; via: string; overlay?: Overlay }
export interface Seat extends ScenePoint {
  agent: string | null; room: string; face: "ne" | "nw" | "se" | "sw";
  /** Walks other than this seat's own stay out of this box above the seat: [half width, height] in backdrop px,
   *  so a figure walking past never has its torso hidden behind the one standing here. */
  keepout?: [number, number];
}
export type Facing = "ne" | "nw" | "se" | "sw";
/** `turnMs`: the walker stops in its walking view, feet planted, and turns to `face` after this many ms. */
export interface RestSpot extends ScenePoint { pose: "sit" | "stand"; agents?: string[]; face?: Facing; turnMs?: number }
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
  /** Painted floor limits. `front` is the polyline of the floor's front-right edge: feet stay FLOOR_MARGIN above it. */
  floor?: { front: [number, number][] };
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

const SMOOTH_DEVIATION = 60;
/** Feet stay this far inside the painted floor edge, and this far from a figure standing at its seat. */
const FLOOR_MARGIN = 14;
const ANCHOR_CLEAR = 28;
const SMOOTH_PROBES = [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]] as const;
function pointInPolygon(polygon: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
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
      requireScene(seat.keepout === undefined || (Array.isArray(seat.keepout) && seat.keepout.length === 2
        && seat.keepout.every((n) => Number.isFinite(n) && n > 0)), "keepout " + seat.id);
      requireScene(seat.agent === null || (typeof seat.agent === "string" && seat.agent.length > 0
        && !agents.has(seat.agent)), "one seat per agent");
      if (seat.agent !== null) {
        agents.add(seat.agent);
        requireScene(Object.hasOwn(data.cast, seat.agent), "missing cast for " + seat.agent);
      }
    }
    for (const rest of data.rest) {
      requireScene(rest.pose === "sit" || rest.pose === "stand", "rest pose");
      requireScene(rest.face === undefined || ["ne", "nw", "se", "sw"].includes(rest.face), "rest face " + rest.id);
      requireScene(rest.turnMs === undefined || (Number.isFinite(rest.turnMs) && rest.turnMs > 0 && rest.face !== undefined), "rest turnMs " + rest.id);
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
    if (data.floor !== undefined) {
      requireScene(data.floor && Array.isArray(data.floor.front) && data.floor.front.length >= 2
        && data.floor.front.every((p) => Array.isArray(p) && p.length === 2 && inside(p[0], p[1])), "floor");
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
    return this.smooth([{ x: from.x, y: from.y }, ...this.shortestPath(from.via, to.via).map((node) => {
      const [x, y] = this.data.nodes[node];
      return { x, y };
    }), { x: to.x, y: to.y }], new Set([from.id, to.id]));
  }

  /** A body stands behind an occluder (and is hidden by it) while its feet are above `baseY` inside its polygon. */
  hiddenAt(x: number, y: number): boolean {
    return this.data.occluders.some((o) => y < o.baseY && pointInPolygon(o.polygon, x, y));
  }

  /** True while a pair of feet at (x, y) stays at least `margin` px inside the painted floor's front edge. */
  onFloor(x: number, y: number, margin = FLOOR_MARGIN): boolean {
    const edge = this.data.floor?.front;
    if (!edge) return true;
    for (let i = 1; i < edge.length; i++) {
      const [ax, ay] = edge[i - 1], [bx, by] = edge[i];
      if (x < Math.min(ax, bx) || x > Math.max(ax, bx) || ax === bx) continue;
      return y <= ay + (by - ay) * (x - ax) / (bx - ax) - margin;
    }
    return true;
  }

  /** Straight walk from a to b that keeps 6 px off every blocker and occluder polygon, stays on the painted floor
   *  and keeps ANCHOR_CLEAR px from the figures standing at their seats (the `ignore`d ones are the walk's own). */
  clearLine(a: PixelPoint, b: PixelPoint, ignore?: ReadonlySet<string>): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3));
    for (let i = 0; i <= steps; i++) {
      const x = a.x + (b.x - a.x) * i / steps, y = a.y + (b.y - a.y) * i / steps;
      if (!this.onFloor(x, y)) return false;
      for (const seat of this.data.seats) {
        if (ignore?.has(seat.id)) continue;
        if (Math.hypot(x - seat.x, y - seat.y) < ANCHOR_CLEAR) return false;
        if (seat.keepout && Math.abs(x - seat.x) < seat.keepout[0] && y < seat.y && y > seat.y - seat.keepout[1]) return false;
      }
      // Furniture footprints (blockers) and painted furniture that can hide a body (occluders): both stay off limits.
      const shapes = [...(this.data.blockers ?? []), ...this.data.occluders];
      for (const shape of shapes) {
        for (const [ox, oy] of SMOOTH_PROBES) if (pointInPolygon(shape.polygon, x + ox, y + oy)) return false;
      }
    }
    return true;
  }

  /** Walls are not blockers, so a shortcut may only replace waypoints that lie within SMOOTH_DEVIATION of it. */
  private nearPath(path: PixelPoint[], i: number, j: number): boolean {
    const a = path[i], b = path[j];
    const length2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    for (let k = i + 1; k < j; k++) {
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((path[k].x - a.x) * (b.x - a.x) + (path[k].y - a.y) * (b.y - a.y)) / length2));
      if (Math.hypot(path[k].x - (a.x + (b.x - a.x) * t), path[k].y - (a.y + (b.y - a.y) * t)) > SMOOTH_DEVIATION) return false;
    }
    return true;
  }

  /** Shortest walk over the waypoints using only the original legs and clear shortcuts (no zigzag or overshoot). */
  private smooth(path: PixelPoint[], ignore?: ReadonlySet<string>): PixelPoint[] {
    if (path.length < 3) return path;
    const last = path.length - 1;
    const best = new Array<number>(path.length).fill(Infinity);
    const from = new Array<number>(path.length).fill(-1);
    best[0] = 0;
    for (let j = 1; j <= last; j++) {
      for (let i = j - 1; i >= 0; i--) {
        if (i < j - 1 && !(this.nearPath(path, i, j) && this.clearLine(path[i], path[j], ignore))) continue;
        const cost = best[i] + Math.hypot(path[j].x - path[i].x, path[j].y - path[i].y);
        if (cost < best[j] - 1e-9) { best[j] = cost; from[j] = i; }
      }
    }
    const out = [path[last]];
    for (let k = last; from[k] > 0; k = from[k]) out.unshift(path[from[k]]);
    out.unshift(path[0]);
    return out;
  }

  /** Route to `to` from a position in the middle of a walk. `behind` and `ahead` are the two ends of the segment
   *  being walked (a graph node, or a seat/rest point, which connects through its own `via` node); the shorter way
   *  home wins, and the path starts exactly at `here` so the actor never snaps. */
  routeFrom(here: PixelPoint, behind: PixelPoint, ahead: PixelPoint, to: ScenePoint): PixelPoint[] {
    const at = (p: PixelPoint) => {
      const node = Object.entries(this.data.nodes).find(([, [x, y]]) => x === p.x && y === p.y);
      if (node) return { node: node[0], lead: [] as PixelPoint[] };
      const point = [...this.data.seats, ...this.data.rest].find((item) => item.x === p.x && item.y === p.y);
      requireScene(point, "route segment end");
      return { node: point.via, lead: [{ x: p.x, y: p.y }] };
    };
    const length = (points: PixelPoint[]) => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);
    let best: PixelPoint[] | undefined;
    for (const end of [behind, ahead]) {
      const { node, lead } = at(end);
      if (lead.length && lead[0].x === to.x && lead[0].y === to.y) { // the walk had only just left `to`
        const direct = [{ x: here.x, y: here.y }, { x: to.x, y: to.y }];
        if (!best || length(direct) < length(best)) best = direct;
        continue;
      }
      const tail = this.shortestPath(node, to.via).map((id) => { const [x, y] = this.data.nodes[id]; return { x, y }; });
      const candidate = [{ x: here.x, y: here.y }, ...lead, ...tail, { x: to.x, y: to.y }];
      if (!best || length(candidate) < length(best)) best = candidate;
    }
    return this.smooth(best!, new Set([to.id]));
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
