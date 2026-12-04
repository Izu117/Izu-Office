import { AGENTS, DEMO_BANNER, flowMapModel, isProjectLink, linkIds, timedText, formatElapsed, type AgentId, type AgentSpec, type FlowMap, type SlotMap } from "./flow-map-model.ts";
import { boardRooms } from "./board-model.ts";
import { focusIndex } from "./event-feed.ts";
import type { Connection, OfficeSnapshot } from "./office-snapshot.ts";

/**
 * The signal flow map (/?view=map): one SVG whose topology (agent lanes, projects, links) is built once per set of agent and
 * project ids, then updated by attribute only, so a 3-second poll never restarts a running beam. A new dynamic lane or a
 * newly discovered project rebuilds the topology and resizes the viewBox. Motion is pure CSS: three stacked copies of each
 * trace (glow, body, core, pathLength 100) carry one travelling dash from A to B; no SMIL, no per-frame script. They move
 * only while the link runs on connected (or preview) data, the map is shown (`data-motion="on"`) and motion is allowed by
 * system preference or explicit opt-in. Glow is optical only: wide translucent strokes, never an SVG blur filter.
 * Every dynamic string goes through textContent; this module never assigns markup. A narrow screen gets the same data as
 * a stacked HTML list (flow-map.css switches between the two).
 */
const SVG = "http://www.w3.org/2000/svg";
const W = 1180, H = 620;
type Box = { x: number; y: number; w: number; h: number };
type Point = [number, number];
const AGENT_BOX: Record<string, Box> = {
  neon: { x: 24, y: 262, w: 200, h: 112 },
  claude: { x: 330, y: 124, w: 220, h: 112 },
  codex: { x: 330, y: 384, w: 220, h: 112 },
};
// Trunks sit well left of the project column, so every agent → project link ends in a long straight run (~300 px) that
// holds its pill; the three agents enter a project 24 px apart, one pill height plus a gap.
const PROJECT = { x: 956, w: 200, h: 76, top: 60, step: 100 };
const TRUNK: Record<string, number> = { neon: 660, claude: 600, codex: 630 };
const ENTRY: Record<string, number> = { neon: -24, claude: 0, codex: 24 };
const HUB_X = 270;
// Dynamic lanes stack under Codex in the agent column. Neon reaches them from its bottom edge, the lowest lane on the
// leftmost riser, so no riser crosses another lane's run. Their project trunks sit between the agent column and the core
// trunks (left of every project pill), and they enter a project below Codex, 24 px apart, with the pill under the rail.
const LANE = { x: 330, w: 220, h: 112, top: 524, step: 136 };
const LANE_RISER = (slot: number) => 140 - 24 * slot;
const LANE_TRUNK = (slot: number) => 558 + 8 * slot;
const LANE_ENTRY = (slot: number) => 48 + 24 * slot;
const LANE_GAP = 24;
/** The "+N lane khác" badge under the last drawn lane. */
const OVERFLOW = { gap: 12, h: 28 };
// Pill sizing for Segoe UI Semibold: a generous per-character width plus padding, so the text always fits its box.
const MAX_PILL = 28;
const PILL_CHAR = 8.2;
const PILL_PAD = 28;
const PILL_H = 18;
const PILL_RAIL_GAP = 4;
/** Project pills end this far before the project card. */
const PILL_GAP = 14;
const MAX_FOCUS = 26;
// Per-character width estimates for card text that cannot be measured (16 px name, 13 px status).
const NAME_CHAR = 16;
const STATUS_CHAR = 7;
// The open-IDE line under the project status (11.5 px): capped with an ellipsis; the title and aria-label keep it whole.
const IDE_CHAR = 6.5;
const MAX_IDE = 24;
// Running-agent dots sit in a project card's bottom-right corner. A card this short shares that row with the open-IDE
// line, so the line is capped shorter while dots are drawn (three core agents at most: lanes make cards taller).
const DOT_STEP = 10;
const SHORT_CARD = PROJECT.h + LANE_GAP;
const MAX_IDE_BESIDE_DOTS = 18;
// Agent header: the role is capped beside its icon so it never reaches the running-count pill on the right.
const MAX_ROLE = 16;
const COUNT = { w: 24, h: 18, right: 10, top: 13 };
const AGENT_GLYPH: Record<string, (x: number, y: number) => string> = {
  neon: (x, y) => `M${x + 6},${y} L${x + 7.7},${y + 4.3} L${x + 12},${y + 6} L${x + 7.7},${y + 7.7} L${x + 6},${y + 12} L${x + 4.3},${y + 7.7} L${x},${y + 6} L${x + 4.3},${y + 4.3} Z`,
  claude: (x, y) => `M${x + 6},${y + 0.5} L${x + 11.5},${y + 6} L${x + 6},${y + 11.5} L${x + 0.5},${y + 6} Z M${x + 6},${y + 3.4} L${x + 3.4},${y + 6} L${x + 6},${y + 8.6} L${x + 8.6},${y + 6} Z`,
  codex: (x, y) => `M${x + 6},${y + 0.5} L${x + 11},${y + 3.3} L${x + 11},${y + 8.7} L${x + 6},${y + 11.5} L${x + 1},${y + 8.7} L${x + 1},${y + 3.3} Z M${x + 6},${y + 0.5} L${x + 6},${y + 6} M${x + 11},${y + 3.3} L${x + 6},${y + 6} L${x + 1},${y + 3.3}`,
  extra: (x, y) => `M${x + 7},${y + 0.5} L${x + 2.5},${y + 6.5} L${x + 6},${y + 6.5} L${x + 5},${y + 11.5} L${x + 9.5},${y + 5.5} L${x + 6},${y + 5.5} Z`,
};
export const MOTION_NOTE = "Windows đang tắt hiệu ứng chuyển động · Đang hiển thị chế độ tĩnh";
/** The three stacked beam layers, outermost first. */
export const BEAM_LAYERS = ["flow-beam-glow", "flow-beam-mid", "flow-beam-core"] as const;

/** An orthogonal polyline with rounded corners (quadratic joins), as SVG path data. */
export function orthoPath(points: Point[], radius = 12): string {
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1], [cx, cy] = points[i], [nx, ny] = points[i + 1];
    const r = Math.min(radius, Math.hypot(cx - px, cy - py) / 2, Math.hypot(nx - cx, ny - cy) / 2);
    const ax = cx - Math.sign(cx - px) * r, ay = cy - Math.sign(cy - py) * r;
    const bx = cx + Math.sign(nx - cx) * r, by = cy + Math.sign(ny - cy) * r;
    d += ` L${ax},${ay} Q${cx},${cy} ${bx},${by}`;
  }
  const last = points[points.length - 1];
  return d + ` L${last[0]},${last[1]}`;
}

/**
 * The canvas for `lanes` dynamic lanes and `projects` projects: each lane adds one 24 px entry to every project card (so the
 * project step and card height grow with it), and the height covers both columns. 0 lanes and up to 6 projects give the
 * original 1180 × 620 map.
 */
export type FlowLayout = { lanes: number; step: number; cardH: number; height: number };
export function flowLayout(lanes: number, projects: number): FlowLayout {
  const step = PROJECT.step + LANE_GAP * lanes;
  const cardH = PROJECT.h + LANE_GAP * lanes;
  const projectBottom = PROJECT.top + Math.max(0, projects - 1) * step - PROJECT.h / 2 + cardH;
  const laneBottom = lanes ? LANE.top + (lanes - 1) * LANE.step + LANE.h : 0;
  return { lanes, step, cardH, height: Math.max(H, projectBottom + 22, laneBottom + 24) };
}
const CORE_LAYOUT = flowLayout(0, 6);

/** A core agent's fixed box, or a dynamic lane's box in its slot. */
export const agentBox = (id: AgentId, slot?: number): Box => Object.hasOwn(AGENT_BOX, id) ? AGENT_BOX[id]
  : { x: LANE.x, y: LANE.top + (slot ?? 0) * LANE.step, w: LANE.w, h: LANE.h };

/**
 * Trace geometry for one link id: path data, its exact start (A) and end (B), and the pill anchor. Hub pills start at
 * the anchor (between the agent boxes); project pills end at it (just before the card), so they never reach a trunk. A hub
 * to a dynamic lane has no pill (`align: "none"`): its label still reaches the Neon focus line and the node's title.
 */
export function linkGeometry(from: AgentId, to: string, projectIndex: number, layout: FlowLayout = CORE_LAYOUT, slots: ReadonlyMap<string, number> = new Map()):
  { d: string; start: Point; end: Point; label: Point; align: "start" | "end" | "none" } {
  const fromSlot = slots.get(from);
  const a = agentBox(from, fromSlot);
  const sy = a.y + a.h / 2;
  const hub = (target: Box, dy: number, labelY: number) => {
    const points: Point[] = [[a.x + a.w + 2.5, sy + dy], [HUB_X, sy + dy], [HUB_X, target.y + target.h / 2], [target.x, target.y + target.h / 2]];
    return { d: orthoPath(points), start: points[0], end: points[3], label: [HUB_X + 12, labelY] as Point, align: "start" as const };
  };
  if (projectIndex < 0 && to === "claude") return hub(AGENT_BOX.claude, -18, 268);
  if (projectIndex < 0 && to === "codex") return hub(AGENT_BOX.codex, 18, 362);
  const toSlot = projectIndex < 0 ? slots.get(to) : undefined;
  if (toSlot !== undefined) {
    const target = agentBox(to, toSlot);
    const x = LANE_RISER(toSlot), ty = target.y + target.h / 2;
    const points: Point[] = [[x, a.y + a.h + 2.5], [x, ty], [target.x, ty]];
    return { d: orthoPath(points), start: points[0], end: points[2], label: [x, ty], align: "none" };
  }
  const offset = fromSlot === undefined && Object.hasOwn(ENTRY, from) ? ENTRY[from] : LANE_ENTRY(fromSlot ?? 0);
  const trunk = fromSlot === undefined && Object.hasOwn(TRUNK, from) ? TRUNK[from] : LANE_TRUNK(fromSlot ?? 0);
  const cy = PROJECT.top + projectIndex * layout.step + offset;
  const points: Point[] = [[a.x + a.w + 2.5, sy], [trunk, sy], [trunk, cy], [PROJECT.x, cy]];
  // Neon and Claude pills sit above their rail; Codex and every dynamic lane below theirs.
  const below = from === "codex" || fromSlot !== undefined;
  const pillY = cy + (below ? 1 : -1) * (PILL_H / 2 + PILL_RAIL_GAP);
  return { d: orthoPath(points), start: points[0], end: points[3], label: [PROJECT.x - PILL_GAP, pillY], align: "end" };
}

const cap = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text);
/** Label capped so the elapsed time (when known) always fits after it. */
const timedCap = (label: string, elapsedMs: number | undefined, max: number) => {
  const time = elapsedMs === undefined ? "" : formatElapsed(elapsedMs);
  return time ? timedText(cap(label, max - time.length - 3), elapsedMs) : cap(label, max);
};

export type FlowMapHandle = {
  root: HTMLElement;
  readonly demo: boolean;
  render(connection: Connection, snapshot: OfficeSnapshot | null, now: number, selected: string): void;
  /** Parks every beam now (the map is hidden or its data is not current) until the next render. */
  stopMotion(): void;
};

export type FlowMapOptions = {
  /** Starts with the "Bật tia sáng" opt-in already on (a choice the page restored; this module never stores it). */
  initialMotionOverride?: boolean;
  /** Called after each click on the opt-in toggle, with its new value. */
  onMotionOverrideChange?: (on: boolean) => void;
};

type ProjectSpec = { id: string; name: string };

export function createFlowMap(onSelectProject: (id: string) => void, doc: Document = document, onDemoChange?: (demo: boolean) => void, onOpenNeon?: () => void,
  { initialMotionOverride = false, onMotionOverrideChange }: FlowMapOptions = {}): FlowMapHandle {
  const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: Node[]): SVGElementTagNameMap[K] => {
    const node = doc.createElementNS(SVG, tag) as SVGElementTagNameMap[K];
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    node.append(...children);
    return node;
  };
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string, ...children: Node[]): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    node.append(...children);
    return node;
  };
  const setText = (node: Element, text: string) => { if (node.textContent !== text) node.textContent = text; };
  const setAttr = (node: Element, name: string, value: string) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
  const setHidden = (node: Element, hidden: boolean) => { if (hidden) setAttr(node, "hidden", ""); else node.removeAttribute("hidden"); };
  // Empties a container (no markup is parsed: an empty textContent only removes the children).
  const clear = (node: Element) => { node.textContent = ""; };

  let demo = false;
  let activeOnly = false;
  let focusAgent: AgentId | null = null;
  let hoverId: string | null = null;
  let last: { connection: Connection; snapshot: OfficeSnapshot | null; now: number; selected: string } | null = null;
  const win = doc.defaultView ?? (typeof window !== "undefined" ? window : undefined);
  const motionQuery = win?.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reducedMotion = Boolean(motionQuery?.matches);
  let motionOverride = initialMotionOverride;
  // Each drawn lane keeps its slot (place and hue) for as long as this renderer keeps drawing it.
  const slotMap: SlotMap = new Map();
  let baseHeight = H;
  // Switching views parks the map until its next render.
  let parked = false;

  const summary = html("span");
  const pill = html("p", { class: "flow-summary", role: "status", "data-state": "connecting" }, undefined, html("i", { "aria-hidden": "true" }), summary);
  const motionNote = html("p", { class: "flow-motion-note", role: "note" }, MOTION_NOTE);
  const motionButton = html("button", { type: "button", class: "flow-motion-toggle", "aria-pressed": "false" }, "Bật tia sáng");
  const motionControls = html("div", { class: "flow-motion-controls", hidden: "" }, undefined, motionNote, motionButton);
  const overflowChip = html("p", { class: "flow-overflow", role: "note", tabindex: "0", hidden: "" });
  const demoButton = html("button", { type: "button", class: "flow-demo", "aria-pressed": "false" }, "Xem thử luồng");
  const activeButton = html("button", { type: "button", class: "flow-active-filter", "aria-pressed": "false" }, "Chỉ đang chạy");
  const banner = html("p", { class: "flow-banner", role: "note", hidden: "" }, DEMO_BANNER);

  // SVG shell: kept across topology changes, so the motion and focus attributes on it persist.
  const canvas = svg("svg", { class: "flow-svg", viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Sơ đồ luồng: 3 agent và 6 dự án", "data-connection": "connecting", "data-motion": "off" });
  const defs = svg("defs", {}, svg("pattern", { id: "flow-grid", width: 28, height: 28, patternUnits: "userSpaceOnUse" },
    svg("path", { d: "M28,0 L0,0 0,28", class: "flow-grid-line" }), svg("circle", { cx: 0, cy: 0, r: 1.15, class: "flow-grid-dot" })));
  const grid = svg("rect", { x: 0, y: 0, width: W, height: H, fill: "url(#flow-grid)", class: "flow-grid" });
  canvas.append(defs, grid);

  const conduitLayer = svg("g", { class: "flow-conduits" });
  const beamLayer = svg("g", { class: "flow-beams" });
  const labelLayer = svg("g", { class: "flow-labels" });
  const nodeLayer = svg("g", { class: "flow-nodes" });
  // Neither a later conduit bed nor a pill can cover a running beam, including its widest glow.
  canvas.append(conduitLayer, beamLayer, nodeLayer, labelLayer);
  const overflowBox = svg("rect", { x: LANE.x, y: 0, width: LANE.w, height: OVERFLOW.h, rx: OVERFLOW.h / 2 });
  const overflowText = svg("text", { x: LANE.x + LANE.w / 2, y: 0, "text-anchor": "middle" });
  const overflowTitle = svg("title");
  // Lives in the node layer (re-attached by build), so pills still paint above it.
  const overflowBadge = svg("g", { class: "flow-overflow-badge", hidden: "", "aria-hidden": "true" }, overflowTitle, overflowBox, overflowText);

  type LinkView = { fromKey: string; toKey: string; groups: readonly SVGGElement[]; label: SVGGElement; labelText: SVGTextElement; labelBox: SVGRectElement; anchor: Point; align: "start" | "end" | "none" };
  const setLinkFlag = ({ groups }: LinkView, name: string, on: boolean) => {
    for (const group of groups) if (on) setAttr(group, name, "true"); else group.removeAttribute(name);
  };
  type NodeView = { group: SVGGElement; status: SVGTextElement; name: SVGTextElement; title: SVGTitleElement; focus?: SVGTextElement; count?: { badge: SVGGElement; text: SVGTextElement };
    extra?: { badge: SVGGElement; text: SVGTextElement; ide: SVGTextElement; dots: SVGGElement; box: Box; slots: ReadonlyMap<string, number> } };
  const links = new Map<string, LinkView>();
  const nodes = new Map<string, NodeView>();
  let agentIds: AgentId[] = [];

  // Narrow screens: agent strip, then one card per project (same data, plain HTML).
  const strip = html("ul", { class: "flow-strip", "aria-label": "Agent" });
  const chips = new Map<AgentId, { item: HTMLLIElement; title: HTMLElement; status: HTMLSpanElement; focus: HTMLSpanElement }>();
  const cards = html("div", { class: "flow-cards" });
  const cardsEmpty = html("p", { class: "flow-cards-empty", role: "note", hidden: "" }, "Không có luồng đang chạy");
  const cardViews = new Map<string, { button: HTMLButtonElement; name: HTMLElement; route: HTMLSpanElement; status: HTMLSpanElement; gate: HTMLSpanElement; ide: HTMLSpanElement }>();

  // Hover, keyboard focus and agent focus only flip attributes: no node moves or resizes.
  const openNeon = (trigger: SVGElement | HTMLButtonElement) => {
    if (!onOpenNeon) return;
    trigger.focus({ preventScroll: true });
    onOpenNeon();
  };
  const activate = (kind: string | null, id: string, trigger: SVGGElement) => {
    if (kind === "project") onSelectProject(id);
    else if (kind === "agent") {
      focusAgent = focusAgent === id ? null : id;
      paintFocus();
      if (id === "neon") openNeon(trigger);
    }
  };
  // Spotlight: the hovered (or keyboard-focused) node wins over the clicked agent; unrelated traces dim.
  function paintFocus(): void {
    const focus = hoverId ?? (focusAgent && "agent:" + focusAgent);
    if (focus) setAttr(canvas, "data-focus", focus.slice(focus.indexOf(":") + 1)); else canvas.removeAttribute("data-focus");
    for (const link of links.values()) {
      setLinkFlag(link, "data-lit", Boolean(focus && (link.fromKey === focus || link.toKey === focus)));
    }
    for (const id of agentIds) setAttr(nodes.get("agent:" + id)!.group, "aria-pressed", String(id === focusAgent));
  }

  let topology = "";
  const topologyKey = (agents: readonly AgentSpec[], projects: readonly ProjectSpec[]) =>
    agents.map((agent) => (agent.slot === undefined ? agent.id : `${agent.id}@${agent.slot}`)).join(",") + "|" + projects.map((project) => project.id).join(",");
  /** (Re)builds every lane, project, link, chip and card; only called when the set of agent or project ids changes. */
  function build(agents: readonly AgentSpec[], projects: readonly ProjectSpec[]): void {
    topology = topologyKey(agents, projects);
    const active = doc.activeElement;
    const oldNodes = [...nodes.keys()];
    const oldCards = [...cardViews.keys()];
    const nodeAt = oldNodes.findIndex((key) => nodes.get(key)!.group === active);
    const cardAt = oldCards.findIndex((key) => cardViews.get(key)!.button === active);
    const chipFocused = chips.get("neon")?.title === active && Boolean(active);
    for (const layer of [conduitLayer, beamLayer, labelLayer, nodeLayer, strip, cards]) clear(layer);
    links.clear(); nodes.clear(); chips.clear(); cardViews.clear();
    agentIds = agents.map((agent) => agent.id);
    if (focusAgent && !agentIds.includes(focusAgent)) focusAgent = null;
    hoverId = null;
    const slots = new Map(agents.flatMap((agent) => (agent.slot === undefined ? [] : [[agent.id, agent.slot] as [string, number]])));
    // Sticky slots can leave gaps, so the canvas is sized for the highest slot in use.
    const layout = flowLayout(Math.max(0, ...[...slots.values()].map((slot) => slot + 1)), projects.length);
    baseHeight = layout.height;
    const slotAttr = (id: string): Record<string, string> => (slots.has(id) ? { "data-slot": String(slots.get(id)) } : {});
    setAttr(canvas, "viewBox", `0 0 ${W} ${layout.height}`);
    setAttr(grid, "height", String(layout.height));
    setAttr(canvas, "aria-label", `Sơ đồ luồng: ${agents.length} agent và ${projects.length} dự án`);

    for (const link of linkIds(projects.map((project) => ({ ...project, watchKey: project.id })), agents)) {
      const { id, from, to } = link;
      const project = isProjectLink(link);
      const index = project ? projects.findIndex((room) => room.id === to) : -1;
      const { d, start, end, label: anchor, align } = linkGeometry(from, to, index, layout, slots);
      // Both groups use the same state attributes, and all paths stay mounted across polls.
      const attrs = { class: "flow-link", "data-from": from, "data-to": to, "data-state": "quiet", ...slotAttr(from), ...(!project && slots.has(to) ? { "data-hub": "true" } : {}) };
      const conduit = svg("g", attrs, svg("path", { d, class: "flow-bed" }), svg("path", { d, class: "flow-trace" }));
      const beam = svg("g", attrs, svg("path", { d, class: "flow-halo" }),
        ...BEAM_LAYERS.map((layer) => svg("path", { d, class: "flow-beam " + layer, pathLength: 100 })),
        svg("circle", { class: "flow-port flow-port-start", cx: start[0], cy: start[1], r: 3.5 }),
        svg("circle", { class: "flow-port flow-port-end", cx: end[0], cy: end[1], r: 4.5 }));
      conduitLayer.append(conduit);
      beamLayer.append(beam);
      const labelBox = svg("rect", { x: anchor[0], y: anchor[1] - PILL_H / 2, width: 0, height: PILL_H, rx: PILL_H / 2 });
      const labelText = svg("text", { x: anchor[0] + PILL_PAD / 2, y: anchor[1] + 4 });
      const label = svg("g", { class: "flow-pill", "data-from": from, "data-to": to, hidden: "", ...slotAttr(from) }, labelBox, labelText);
      labelLayer.append(label);
      links.set(id, { fromKey: "agent:" + from, toKey: (project ? "project:" : "agent:") + to, groups: [conduit, beam], label, labelText, labelBox, anchor, align });
    }

    // The halo ring always exists (only its opacity changes), so a running node never changes its bounding box.
    // Extruded 2.5D isometric-style bevels (2.5px, clear inside the 4px halo ring) & outer drop shadow.
    const nodeGroup = (kind: "agent" | "project", id: string, box: Box, label: string) => {
      const { x, y, w, h } = box;
      return svg("g", { class: "flow-node", "data-kind": kind, "data-id": id, "data-tone": "unknown", tabindex: 0, role: "button", "aria-pressed": "false", "aria-label": label, ...(kind === "agent" ? slotAttr(id) : {}) },
        svg("rect", { class: "flow-node-halo", x: x - 4, y: y - 4, width: w + 8, height: h + 8, rx: 9, "aria-hidden": "true" }),
        svg("rect", { class: "flow-node-box", x, y, width: w, height: h, rx: 6 }),
        svg("path", { class: "flow-node-drop", d: `M${x + 10},${y + h + 4.5} L${x + w + 4.5},${y + h + 4.5} L${x + w + 4.5},${y + 10} L${x + w + 7},${y + 12.5} L${x + w + 7},${y + h + 7} L${x + 12.5},${y + h + 7} Z`, "aria-hidden": "true" }),
        svg("path", { class: "flow-node-depth-b", d: `M${x + 4},${y + h} L${x + w - 1},${y + h} L${x + w + 2.5},${y + h + 2.5} L${x + 6.5},${y + h + 2.5} Z`, "aria-hidden": "true" }),
        svg("path", { class: "flow-node-depth-r", d: `M${x + w},${y + 4} L${x + w + 2.5},${y + 6.5} L${x + w + 2.5},${y + h + 2.5} L${x + w},${y + h - 1} Z`, "aria-hidden": "true" }),
        svg("path", { class: "flow-node-bevel", d: `M${x + 7},${y + 1.5} L${x + w - 7},${y + 1.5}`, "aria-hidden": "true" }));
    };
    for (const agent of agents) {
      const box = agentBox(agent.id, agent.slot);
      const group = nodeGroup("agent", agent.id, box, agent.name);
      const status = svg("text", { class: "flow-node-status", x: box.x + 22, y: box.y + 76 });
      // What the agent is doing: a fixed watcher label, capped to the box, so the box never resizes.
      const focus = svg("text", { class: "flow-node-focus", x: box.x + 22, y: box.y + 98 });
      const name = svg("text", { class: "flow-node-name", x: box.x + 22, y: box.y + 52 });
      const title = svg("title");
      const countX = box.x + box.w - COUNT.right - COUNT.w;
      const countText = svg("text", { x: countX + COUNT.w / 2, y: box.y + COUNT.top + 13, "text-anchor": "middle" });
      const count = svg("g", { class: "flow-agent-count", hidden: "", "aria-hidden": "true" },
        svg("rect", { x: countX, y: box.y + COUNT.top, width: COUNT.w, height: COUNT.h, rx: COUNT.h / 2 }), countText);
      const glyph = (AGENT_GLYPH[agent.id] ?? AGENT_GLYPH.extra)(box.x + 19, box.y + 15);
      group.append(
        title,
        svg("rect", { class: "flow-node-bar", x: box.x, y: box.y, width: 6, height: box.h, rx: 3 }),
        svg("path", { class: "flow-node-icon", d: glyph, "aria-hidden": "true" }),
        svg("text", { class: "flow-node-role", x: box.x + 36, y: box.y + 26 }, doc.createTextNode(cap(agent.role, MAX_ROLE))),
        name, status, focus, count);
      nodeLayer.append(group);
      nodes.set("agent:" + agent.id, { group, status, name, title, focus, count: { badge: count, text: countText } });
    }
    projects.forEach((room, i) => {
      const box = { x: PROJECT.x, y: PROJECT.top + i * layout.step - PROJECT.h / 2, w: PROJECT.w, h: layout.cardH };
      const group = nodeGroup("project", room.id, box, room.name);
      const status = svg("text", { class: "flow-node-status", x: box.x + 30, y: box.y + 56 });
      const name = svg("text", { class: "flow-node-name", x: box.x + 30, y: box.y + 30 });
      const title = svg("title");
      const badgeText = svg("text", { x: box.x + box.w - 34, y: box.y + 24, "text-anchor": "middle" });
      const badge = svg("g", { class: "flow-gate", hidden: "" }, svg("rect", { x: box.x + box.w - 60, y: box.y + 10, width: 52, height: 20, rx: 4 }), badgeText);
      // Third line, below the status and clear of the gate badge; it fits the card height of every layout.
      const ide = svg("text", { class: "flow-project-ide", x: box.x + 30, y: box.y + 72, hidden: "" });
      const accent = svg("rect", { class: "flow-node-accent", x: box.x, y: box.y, width: 4, height: box.h, rx: 2, "aria-hidden": "true" });
      const dots = svg("g", { class: "flow-project-dots", "aria-hidden": "true" });
      group.append(title, accent, svg("circle", { class: "flow-node-lamp", cx: box.x + 16, cy: box.y + 25, r: 5 }), name, status, badge, ide, dots);
      nodeLayer.append(group);
      nodes.set("project:" + room.id, { group, status, name, title, extra: { badge, text: badgeText, ide, dots, box, slots } });
    });
    nodeLayer.append(overflowBadge);
    for (const [key, view] of nodes) {
      const kind = view.group.getAttribute("data-kind");
      const id = view.group.getAttribute("data-id")!;
      if (key === "agent:neon" && onOpenNeon) view.group.setAttribute("aria-haspopup", "dialog");
      const touching = [...links.values()].filter((link) => link.fromKey === key || link.toKey === key);
      const enter = () => { for (const link of touching) setLinkFlag(link, "data-hot", true); hoverId = key; paintFocus(); };
      const leave = () => { for (const link of touching) setLinkFlag(link, "data-hot", false); if (hoverId === key) hoverId = null; paintFocus(); };
      view.group.addEventListener("pointerenter", enter);
      view.group.addEventListener("pointerleave", leave);
      view.group.addEventListener("focus", enter);
      view.group.addEventListener("blur", leave);
      view.group.addEventListener("click", () => activate(kind, id, view.group));
      view.group.addEventListener("keydown", (event) => {
        const key = (event as KeyboardEvent).key;
        if (key === "Enter" || key === " ") { event.preventDefault(); activate(kind, id, view.group); }
      });
    }

    for (const agent of agents) {
      const status = html("span", { class: "flow-chip-status" });
      const focus = html("span", { class: "flow-chip-focus", hidden: "" });
      let title: HTMLElement = html("strong", {}, agent.name);
      if (agent.id === "neon" && onOpenNeon) {
        const button = html("button", { type: "button", class: "neon-composer-chip", "aria-haspopup": "dialog" }, agent.name);
        button.addEventListener("click", () => openNeon(button));
        title = button;
      }
      const item = html("li", { class: "flow-chip", "data-agent": agent.id, "data-tone": "unknown", ...slotAttr(agent.id) }, undefined, title, html("span", { class: "flow-chip-role" }, agent.role), status, focus);
      strip.append(item);
      chips.set(agent.id, { item, title, status, focus });
    }
    for (const room of projects) {
      const route = html("span", { class: "flow-card-route" });
      const status = html("span", { class: "flow-card-status" });
      const gate = html("span", { class: "flow-card-gate", hidden: "" });
      const ide = html("span", { class: "flow-card-ide", hidden: "" });
      const name = html("strong", {}, room.name);
      const button = html("button", { type: "button", class: "flow-card", "data-project": room.id, "data-tone": "unknown", "aria-pressed": "false" }, undefined,
        html("span", { class: "flow-card-lamp", "aria-hidden": "true" }), name, status, route, gate, ide);
      button.addEventListener("click", () => onSelectProject(room.id));
      cards.append(button);
      cardViews.set(room.id, { button, name, route, status, gate, ide });
    }
    cards.append(cardsEmpty);
    paintFocus();
    if (nodeAt >= 0) {
      const keys = [...nodes.keys()];
      (nodes.get(keys[focusIndex(keys, oldNodes[nodeAt], nodeAt)])?.group ?? demoButton).focus({ preventScroll: true });
    } else if (cardAt >= 0) {
      const keys = [...cardViews.keys()];
      (cardViews.get(keys[focusIndex(keys, oldCards[cardAt], cardAt)])?.button ?? demoButton).focus({ preventScroll: true });
    } else if (chipFocused) {
      (chips.get("neon")?.title ?? demoButton).focus({ preventScroll: true });
    }
  }
  build(AGENTS, boardRooms());

  const root = html("div", { class: "flow-map-body" }, undefined,
    html("div", { class: "flow-toolbar" }, undefined, pill, overflowChip, motionControls, activeButton, demoButton), banner,
    html("div", { class: "flow-stage" }, undefined, canvas), strip, cards);

  // Beams run only while shown, current and allowed; the attribute alone starts or stops them (CSS).
  function paintMotion(): void {
    const connection = canvas.getAttribute("data-connection");
    const current = connection === "connected" || connection === "demo";
    if (motionOverride) setAttr(canvas, "data-motion-override", "true");
    else canvas.removeAttribute("data-motion-override");
    setAttr(canvas, "data-motion", !parked && !doc.hidden && current && (!reducedMotion || motionOverride) ? "on" : "off");
    setHidden(motionControls, !reducedMotion);
    setAttr(motionButton, "aria-pressed", String(motionOverride));
    setText(motionButton, motionOverride ? "Tắt tia sáng" : "Bật tia sáng");
    setText(motionNote, motionOverride ? "Đang bật tia sáng trong trang" : MOTION_NOTE);
  }
  motionQuery?.addEventListener?.("change", (event) => {
    reducedMotion = Boolean((event as MediaQueryListEvent).matches);
    paintMotion();
  });
  doc.addEventListener("visibilitychange", paintMotion);
  motionButton.addEventListener("click", () => {
    motionOverride = !motionOverride;
    paintMotion();
    onMotionOverrideChange?.(motionOverride);
  });
  paintMotion();

  /**
   * Under "Chỉ đang chạy" on current (or preview) data, only running cards stay; stale data hides nothing here. `focused` is
   * read before the caller changes any attribute that could hide a card; focus on a card being hidden moves first.
   */
  function syncCardsFilter(focused: Element | null): void {
    const connection = canvas.getAttribute("data-connection");
    const filtering = activeOnly && (connection === "connected" || connection === "demo");
    const buttons = [...cardViews.values()].map((view) => view.button);
    const hide = (button: HTMLButtonElement) => filtering && button.getAttribute("data-tone") !== "running";
    const shown = buttons.filter((button) => !hide(button));
    for (const button of shown) setHidden(button, false);
    if (buttons.some((button) => button === focused && hide(button))) (shown[0] ?? activeButton).focus({ preventScroll: true });
    for (const button of buttons) if (hide(button)) setHidden(button, true);
    setHidden(cardsEmpty, !filtering || shown.length > 0);
  }

  // A page-only view toggle, using attributes alone, so nothing is rebuilt and no choice is stored.
  activeButton.addEventListener("click", () => {
    const focused = doc.activeElement;
    activeOnly = !activeOnly;
    setAttr(activeButton, "aria-pressed", String(activeOnly));
    for (const target of [canvas, cards]) if (activeOnly) setAttr(target, "data-active-only", "true"); else target.removeAttribute("data-active-only");
    syncCardsFilter(focused);
  });

  demoButton.addEventListener("click", () => {
    demo = !demo;
    demoButton.setAttribute("aria-pressed", String(demo));
    setHidden(banner, !demo);
    onDemoChange?.(demo);
    if (last && !parked) paint(flowMapModel(last.connection, last.snapshot, last.now, { demo, slotMap }), last.selected);
  });

  function paint(map: FlowMap, selected: string): void {
    if (topologyKey(map.agents, map.projects) !== topology) build(map.agents, map.projects);
    const focused = doc.activeElement;
    paintOverflow(map);
    setAttr(canvas, "data-connection", map.isDemo ? "demo" : map.connection);
    setAttr(pill, "data-state", map.isDemo ? "demo" : map.connection);
    setText(summary, map.summary);
    paintMotion();
    for (const link of map.links) {
      const view = links.get(link.id);
      if (!view) continue;
      for (const group of view.groups) setAttr(group, "data-state", link.state);
      // The model sets watchdog only on a running link of connected (or preview) data.
      setLinkFlag(view, "data-watchdog", link.watchdog === true);
      const text = view.align !== "none" && link.state === "running" && link.label ? timedCap(link.label, link.elapsedMs, MAX_PILL) : "";
      setText(view.labelText, text);
      setHidden(view.label, !text);
      setAttr(view.label, "data-watchdog", String(Boolean(text && link.watchdog)));
      if (text) {
        const width = Math.round(text.length * PILL_CHAR + PILL_PAD);
        const x = view.align === "end" ? view.anchor[0] - width : view.anchor[0];
        setAttr(view.labelBox, "width", String(width));
        setAttr(view.labelBox, "x", String(x));
        setAttr(view.labelText, "x", String(x + PILL_PAD / 2));
      }
    }
    for (const agent of map.agents) {
      const view = nodes.get("agent:" + agent.id)!;
      const focus = agent.focus ? timedCap(agent.focus, agent.elapsedMs, MAX_FOCUS) : "";
      const watchdog = String(Boolean(focus && agent.watchdog));
      setAttr(view.group, "data-tone", agent.tone);
      setAttr(view.group, "data-watchdog", watchdog);
      const described = [`${agent.name}, ${agent.role}: ${agent.statusText}`, focus].filter(Boolean).join(". ");
      setAttr(view.group, "aria-label", described);
      setText(view.title, described);
      // A core agent's name follows the observed model; the box size never depends on it.
      fitText(view.name, cap(agent.name, 22), agentBox(agent.id).w - 36);
      setText(view.status, agent.statusText);
      setText(view.focus!, focus);
      setText(view.count!.text, agent.count ? String(agent.count) : "");
      setHidden(view.count!.badge, !agent.count);
      const chip = chips.get(agent.id)!;
      setText(chip.title, agent.name);
      setAttr(chip.item, "data-tone", agent.tone);
      setAttr(chip.item, "data-watchdog", watchdog);
      setText(chip.status, agent.statusText);
      setText(chip.focus, focus);
      setHidden(chip.focus, !focus);
    }
    const shortName = new Map(map.agents.map((agent) => [agent.id, agent.short]));
    for (const project of map.projects) {
      const view = nodes.get("project:" + project.id)!;
      const isSelected = String(project.id === selected);
      setAttr(view.group, "data-tone", project.tone);
      setAttr(view.group, "aria-pressed", isSelected);
      const gates = project.gateCount ? `${project.gateCount} cổng chờ` : "";
      const described = [project.name, project.shortStatus, gates, project.ideLabel].filter(Boolean).join(", ");
      setAttr(view.group, "aria-label", described);
      setText(view.title, described);
      fitText(view.name, cap(project.name, 20), PROJECT.w - 42);
      // The full status stays in the title and aria-label; the drawn line is squeezed to the card.
      fitText(view.status, project.shortStatus, PROJECT.w - 42, STATUS_CHAR);
      setText(view.extra!.text, project.gateCount ? `${project.gateCount} cổng` : "");
      setHidden(view.extra!.badge, !gates);
      setHidden(view.extra!.ide, !project.ideLabel);
      const besideDots = project.activeAgents.length > 0 && view.extra!.box.h < SHORT_CARD;
      fitText(view.extra!.ide, cap(project.ideLabel ?? "", besideDots ? MAX_IDE_BESIDE_DOTS : MAX_IDE), PROJECT.w - 38, IDE_CHAR);
      paintDots(view.extra!, project.activeAgents);
      const card = cardViews.get(project.id)!;
      setText(card.name, project.name);
      setAttr(card.button, "data-tone", project.tone);
      setAttr(card.button, "aria-pressed", isSelected);
      setText(card.status, project.shortStatus);
      const route = project.activeAgents.map((id) => shortName.get(id) ?? id);
      setText(card.route, route.length ? route.join(" + ") + " → " + project.name : "");
      setText(card.gate, gates);
      setHidden(card.gate, !gates);
      setText(card.ide, project.ideLabel ?? "");
      setHidden(card.ide, !project.ideLabel);
    }
    syncCardsFilter(focused);
  }

  /** One dot per agent running on a project, right to left from the card's corner; redrawn only when that set changes. */
  function paintDots({ dots, box, slots }: NonNullable<NodeView["extra"]>, active: readonly AgentId[]): void {
    const key = active.join(",");
    if ((dots.getAttribute("data-agents") ?? "") === key) return;
    setAttr(dots, "data-agents", key);
    clear(dots);
    dots.append(...active.map((id, i) => svg("circle", { cx: box.x + box.w - 14 - i * DOT_STEP, cy: box.y + box.h - 12, r: 3, "data-agent": id,
      ...(slots.has(id) ? { "data-slot": String(slots.get(id)) } : {}) })));
  }

  /** Lanes beyond the drawn ones: a badge under the agent column and a toolbar chip (also the narrow layout's). */
  function paintOverflow(map: FlowMap): void {
    const more = map.overflowLanes;
    const text = more ? `+${more.count} lane khác` : "";
    const lowest = Math.max(0, ...map.agents.map((agent) => agent.slot ?? 0));
    const y = LANE.top + lowest * LANE.step + LANE.h + OVERFLOW.gap;
    const height = more ? Math.max(baseHeight, y + OVERFLOW.h + OVERFLOW.gap) : baseHeight;
    setAttr(canvas, "viewBox", `0 0 ${W} ${height}`);
    setAttr(grid, "height", String(height));
    setHidden(overflowBadge, !more);
    setHidden(overflowChip, !more);
    setText(overflowChip, text);
    setText(overflowText, text);
    setText(overflowTitle, more?.summary ?? "");
    if (!more) {
      for (const [node, name] of [[overflowChip, "title"], [overflowChip, "aria-label"], [pill, "title"]] as const) node.removeAttribute(name);
      return;
    }
    setAttr(overflowBox, "y", String(y));
    setAttr(overflowText, "y", String(y + OVERFLOW.h / 2 + 4));
    setAttr(overflowChip, "title", more.summary);
    setAttr(overflowChip, "aria-label", more.summary);
    setAttr(pill, "title", more.summary);
  }

  /** Writes SVG text, compressed only when wider than `width`; `perChar` estimates it where it cannot be measured. */
  function fitText(node: SVGTextElement, text: string, width: number, perChar = NAME_CHAR): void {
    if (node.textContent === text) return;
    setText(node, text);
    node.removeAttribute("textLength");
    const natural = node.getComputedTextLength?.() || text.length * perChar;
    if (natural > width) {
      setAttr(node, "textLength", String(width));
      setAttr(node, "lengthAdjust", "spacingAndGlyphs");
    }
  }

  return {
    root,
    get demo() { return demo; },
    render(connection, snapshot, now, selected) {
      last = { connection, snapshot, now, selected };
      parked = false;
      paint(flowMapModel(connection, snapshot, now, { demo, slotMap }), selected);
    },
    stopMotion() {
      parked = true;
      paintMotion();
    },
  };
}
