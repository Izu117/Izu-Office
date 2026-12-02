import { AGENTS, DEMO_BANNER, flowMapModel, linkIds, timedText, formatElapsed, type AgentId, type FlowMap } from "./flow-map-model.ts";
import { boardRooms } from "./board-model.ts";
import type { Connection, OfficeSnapshot } from "./office-snapshot.ts";

/**
 * The signal flow map (/?view=map): one SVG built once, then updated by attribute only, so a 3-second poll never restarts
 * a running beam. Motion is pure CSS: three stacked copies of each trace (glow, body, core, pathLength 100) carry one
 * travelling dash from A to B; no SMIL, no per-frame script. They move only while the link runs on connected (or
 * preview) data, the map is shown (`data-motion="on"`) and motion is allowed by system preference or explicit opt-in.
 * Glow is optical only: wide translucent strokes, never an SVG blur filter.
 * Every dynamic string goes through textContent; this module never assigns markup. A narrow screen gets the same data as
 * a stacked HTML list (flow-map.css switches between the two).
 */
const SVG = "http://www.w3.org/2000/svg";
const W = 1180, H = 620;
type Box = { x: number; y: number; w: number; h: number };
type Point = [number, number];
const AGENT_BOX: Record<AgentId, Box> = {
  neon: { x: 24, y: 262, w: 200, h: 112 },
  claude: { x: 330, y: 124, w: 220, h: 112 },
  codex: { x: 330, y: 384, w: 220, h: 112 },
};
// Trunks sit well left of the project column, so every agent → project link ends in a long straight run (~300 px) that
// holds its pill; the three agents enter a project 24 px apart, one pill height plus a gap.
const PROJECT = { x: 956, w: 200, h: 76, top: 60, step: 100 };
const TRUNK: Record<AgentId, number> = { neon: 660, claude: 600, codex: 630 };
const ENTRY: Record<AgentId, number> = { neon: -24, claude: 0, codex: 24 };
const HUB_X = 270;
// Pill sizing for Segoe UI Semibold: a generous per-character width plus padding, so the text always fits its box.
const MAX_PILL = 28;
const PILL_CHAR = 8.2;
const PILL_PAD = 28;
const PILL_H = 18;
const PILL_RAIL_GAP = 4;
/** Project pills end this far before the project card. */
const PILL_GAP = 14;
const MAX_FOCUS = 26;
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
 * Trace geometry for one link id: path data, its exact start (A) and end (B), and the pill anchor. Hub pills start at
 * the anchor (between the agent boxes); project pills end at it (just before the card), so they never reach a trunk.
 */
export function linkGeometry(from: AgentId, to: string, projectIndex: number): { d: string; start: Point; end: Point; label: Point; align: "start" | "end" } {
  const a = AGENT_BOX[from];
  const sy = a.y + a.h / 2;
  const hub = (target: Box, dy: number, labelY: number) => {
    const points: Point[] = [[a.x + a.w, sy + dy], [HUB_X, sy + dy], [HUB_X, target.y + target.h / 2], [target.x, target.y + target.h / 2]];
    return { d: orthoPath(points), start: points[0], end: points[3], label: [HUB_X + 12, labelY] as Point, align: "start" as const };
  };
  if (to === "claude") return hub(AGENT_BOX.claude, -18, 268);
  if (to === "codex") return hub(AGENT_BOX.codex, 18, 362);
  const cy = PROJECT.top + projectIndex * PROJECT.step + ENTRY[from];
  const points: Point[] = [[a.x + a.w, sy], [TRUNK[from], sy], [TRUNK[from], cy], [PROJECT.x, cy]];
  const pillY = cy + (from === "codex" ? 1 : -1) * (PILL_H / 2 + PILL_RAIL_GAP);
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

  let demo = false;
  let focusAgent: AgentId | null = null;
  let hoverId: string | null = null;
  let last: { connection: Connection; snapshot: OfficeSnapshot | null; now: number; selected: string } | null = null;
  const win = doc.defaultView ?? (typeof window !== "undefined" ? window : undefined);
  const motionQuery = win?.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reducedMotion = Boolean(motionQuery?.matches);
  let motionOverride = initialMotionOverride;
  // Switching views parks the map until its next render.
  let parked = false;

  const summary = html("span");
  const pill = html("p", { class: "flow-summary", role: "status", "data-state": "connecting" }, undefined, html("i", { "aria-hidden": "true" }), summary);
  const motionNote = html("p", { class: "flow-motion-note", role: "note" }, MOTION_NOTE);
  const motionButton = html("button", { type: "button", class: "flow-motion-toggle", "aria-pressed": "false" }, "Bật tia sáng");
  const motionControls = html("div", { class: "flow-motion-controls", hidden: "" }, undefined, motionNote, motionButton);
  const demoButton = html("button", { type: "button", class: "flow-demo", "aria-pressed": "false" }, "Xem thử luồng");
  const banner = html("p", { class: "flow-banner", role: "note", hidden: "" }, DEMO_BANNER);

  // SVG topology.
  const projects = boardRooms();
  const canvas = svg("svg", { class: "flow-svg", viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Sơ đồ luồng: 3 agent và 6 dự án", "data-connection": "connecting", "data-motion": "off" });
  const defs = svg("defs", {}, svg("pattern", { id: "flow-grid", width: 20, height: 20, patternUnits: "userSpaceOnUse" },
    svg("path", { d: "M20,0 L0,0 0,20", class: "flow-grid-line" }), svg("circle", { cx: 0, cy: 0, r: 1.1, class: "flow-grid-dot" })));
  canvas.append(defs, svg("rect", { x: 0, y: 0, width: W, height: H, fill: "url(#flow-grid)", class: "flow-grid" }));

  const conduitLayer = svg("g", { class: "flow-conduits" });
  const beamLayer = svg("g", { class: "flow-beams" });
  const labelLayer = svg("g", { class: "flow-labels" });
  const nodeLayer = svg("g", { class: "flow-nodes" });
  // Neither a later conduit bed nor a pill can cover a running beam, including its widest glow.
  canvas.append(conduitLayer, labelLayer, beamLayer, nodeLayer);

  type LinkView = { from: AgentId; to: string; groups: readonly SVGGElement[]; label: SVGGElement; labelText: SVGTextElement; labelBox: SVGRectElement; anchor: Point; align: "start" | "end" };
  const setLinkFlag = ({ groups }: LinkView, name: string, on: boolean) => {
    for (const group of groups) if (on) setAttr(group, name, "true"); else group.removeAttribute(name);
  };
  const links = new Map<string, LinkView>();
  for (const { id, from, to } of linkIds()) {
    const index = projects.findIndex((room) => room.id === to);
    const { d, start, end, label: anchor, align } = linkGeometry(from, to, index);
    // Both groups use the same state attributes, and all paths stay mounted across polls.
    const attrs = { class: "flow-link", "data-from": from, "data-to": to, "data-state": "quiet" };
    const conduit = svg("g", attrs, svg("path", { d, class: "flow-bed" }), svg("path", { d, class: "flow-trace" }));
    const beam = svg("g", attrs, svg("path", { d, class: "flow-halo" }),
      ...BEAM_LAYERS.map((layer) => svg("path", { d, class: "flow-beam " + layer, pathLength: 100 })),
      svg("circle", { class: "flow-port flow-port-start", cx: start[0], cy: start[1], r: 3.5 }),
      svg("circle", { class: "flow-port flow-port-end", cx: end[0], cy: end[1], r: 4.5 }));
    conduitLayer.append(conduit);
    beamLayer.append(beam);
    const labelBox = svg("rect", { x: anchor[0], y: anchor[1] - PILL_H / 2, width: 0, height: PILL_H, rx: PILL_H / 2 });
    const labelText = svg("text", { x: anchor[0] + PILL_PAD / 2, y: anchor[1] + 4 });
    const label = svg("g", { class: "flow-pill", "data-from": from, "data-to": to, hidden: "" }, labelBox, labelText);
    labelLayer.append(label);
    links.set(id, { from, to, groups: [conduit, beam], label, labelText, labelBox, anchor, align });
  }

  type NodeView = { group: SVGGElement; status: SVGTextElement; title?: SVGTitleElement; focus?: SVGTextElement; extra?: { badge: SVGGElement; text: SVGTextElement } };
  const nodes = new Map<string, NodeView>();
  const connected = (id: string) => [...links.values()].filter((link) => link.from === id || link.to === id);
  // The halo ring always exists (only its opacity changes), so a running node never changes its bounding box.
  const nodeGroup = (kind: "agent" | "project", id: string, box: Box, label: string) =>
    svg("g", { class: "flow-node", "data-kind": kind, "data-id": id, "data-tone": "unknown", tabindex: 0, role: "button", "aria-pressed": "false", "aria-label": label },
      svg("rect", { class: "flow-node-halo", x: box.x - 4, y: box.y - 4, width: box.w + 8, height: box.h + 8, rx: 9, "aria-hidden": "true" }),
      svg("rect", { class: "flow-node-box", x: box.x, y: box.y, width: box.w, height: box.h, rx: 6 }));
  for (const agent of AGENTS) {
    const box = AGENT_BOX[agent.id];
    const group = nodeGroup("agent", agent.id, box, agent.name);
    const status = svg("text", { class: "flow-node-status", x: box.x + 22, y: box.y + 76 });
    // What the agent is doing: a fixed watcher label, capped to the box, so the box never resizes.
    const focus = svg("text", { class: "flow-node-focus", x: box.x + 22, y: box.y + 98 });
    const title = svg("title");
    group.append(
      title,
      svg("rect", { class: "flow-node-bar", x: box.x, y: box.y, width: 6, height: box.h, rx: 3 }),
      svg("text", { class: "flow-node-role", x: box.x + 22, y: box.y + 26 }, doc.createTextNode(agent.role)),
      svg("text", { class: "flow-node-name", x: box.x + 22, y: box.y + 52 }, doc.createTextNode(agent.name)),
      status, focus);
    nodeLayer.append(group);
    nodes.set(agent.id, { group, status, title, focus });
  }
  projects.forEach((room, i) => {
    const box = { x: PROJECT.x, y: PROJECT.top + i * PROJECT.step - PROJECT.h / 2, w: PROJECT.w, h: PROJECT.h };
    const group = nodeGroup("project", room.id, box, room.name);
    const status = svg("text", { class: "flow-node-status", x: box.x + 30, y: box.y + 56 });
    const badgeText = svg("text", { x: box.x + box.w - 34, y: box.y + 24, "text-anchor": "middle" });
    const badge = svg("g", { class: "flow-gate", hidden: "" }, svg("rect", { x: box.x + box.w - 60, y: box.y + 10, width: 52, height: 20, rx: 4 }), badgeText);
    group.append(
      svg("circle", { class: "flow-node-lamp", cx: box.x + 16, cy: box.y + 25, r: 5 }),
      svg("text", { class: "flow-node-name", x: box.x + 30, y: box.y + 30 }, doc.createTextNode(room.name)),
      status, badge);
    nodeLayer.append(group);
    nodes.set(room.id, { group, status, extra: { badge, text: badgeText } });
  });

  // Hover, keyboard focus and agent focus only flip attributes: no node moves or resizes.
  const openNeon = (trigger: SVGElement | HTMLButtonElement) => {
    if (!onOpenNeon) return;
    trigger.focus({ preventScroll: true });
    onOpenNeon();
  };
  const activate = (kind: string | null, id: string, trigger: SVGGElement) => {
    if (kind === "project") onSelectProject(id);
    else if (kind === "agent") {
      focusAgent = focusAgent === id ? null : (id as AgentId);
      paintFocus();
      if (id === "neon") openNeon(trigger);
    }
  };
  for (const [id, view] of nodes) {
    const kind = view.group.getAttribute("data-kind");
    if (id === "neon" && onOpenNeon) view.group.setAttribute("aria-haspopup", "dialog");
    const touching = connected(id);
    const enter = () => { for (const link of touching) setLinkFlag(link, "data-hot", true); hoverId = id; paintFocus(); };
    const leave = () => { for (const link of touching) setLinkFlag(link, "data-hot", false); if (hoverId === id) hoverId = null; paintFocus(); };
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
  // Spotlight: the hovered (or keyboard-focused) node wins over the clicked agent; unrelated traces dim.
  function paintFocus(): void {
    const focus = hoverId ?? focusAgent;
    if (focus) setAttr(canvas, "data-focus", focus); else canvas.removeAttribute("data-focus");
    for (const link of links.values()) {
      setLinkFlag(link, "data-lit", Boolean(focus && (link.from === focus || link.to === focus)));
    }
    for (const agent of AGENTS) setAttr(nodes.get(agent.id)!.group, "aria-pressed", String(agent.id === focusAgent));
  }

  // Narrow screens: agent strip, then one card per project (same data, plain HTML).
  const strip = html("ul", { class: "flow-strip", "aria-label": "Agent" });
  const chips = new Map<AgentId, { item: HTMLLIElement; status: HTMLSpanElement; focus: HTMLSpanElement }>();
  for (const agent of AGENTS) {
    const status = html("span", { class: "flow-chip-status" });
    const focus = html("span", { class: "flow-chip-focus", hidden: "" });
    let title: HTMLElement = html("strong", {}, agent.name);
    if (agent.id === "neon" && onOpenNeon) {
      const button = html("button", { type: "button", class: "neon-composer-chip", "aria-haspopup": "dialog" }, agent.name);
      button.addEventListener("click", () => openNeon(button));
      title = button;
    }
    const item = html("li", { class: "flow-chip", "data-agent": agent.id, "data-tone": "unknown" }, undefined, title, html("span", { class: "flow-chip-role" }, agent.role), status, focus);
    strip.append(item);
    chips.set(agent.id, { item, status, focus });
  }
  const cards = html("div", { class: "flow-cards" });
  const cardViews = new Map<string, { button: HTMLButtonElement; route: HTMLSpanElement; status: HTMLSpanElement; gate: HTMLSpanElement }>();
  for (const room of projects) {
    const route = html("span", { class: "flow-card-route" });
    const status = html("span", { class: "flow-card-status" });
    const gate = html("span", { class: "flow-card-gate", hidden: "" });
    const button = html("button", { type: "button", class: "flow-card", "data-project": room.id, "data-tone": "unknown", "aria-pressed": "false" }, undefined,
      html("span", { class: "flow-card-lamp", "aria-hidden": "true" }), html("strong", {}, room.name), status, route, gate);
    button.addEventListener("click", () => onSelectProject(room.id));
    cards.append(button);
    cardViews.set(room.id, { button, route, status, gate });
  }

  const root = html("div", { class: "flow-map-body" }, undefined,
    html("div", { class: "flow-toolbar" }, undefined, pill, motionControls, demoButton), banner,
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

  demoButton.addEventListener("click", () => {
    demo = !demo;
    demoButton.setAttribute("aria-pressed", String(demo));
    setHidden(banner, !demo);
    onDemoChange?.(demo);
    if (last && !parked) paint(flowMapModel(last.connection, last.snapshot, last.now, { demo }), last.selected);
  });

  function paint(map: FlowMap, selected: string): void {
    setAttr(canvas, "data-connection", map.isDemo ? "demo" : map.connection);
    setAttr(pill, "data-state", map.isDemo ? "demo" : map.connection);
    setText(summary, map.summary);
    paintMotion();
    for (const link of map.links) {
      const view = links.get(link.id);
      if (!view) continue;
      for (const group of view.groups) setAttr(group, "data-state", link.state);
      const text = link.state === "running" && link.label ? timedCap(link.label, link.elapsedMs, MAX_PILL) : "";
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
      const view = nodes.get(agent.id)!;
      const focus = agent.focus ? timedCap(agent.focus, agent.elapsedMs, MAX_FOCUS) : "";
      const watchdog = String(Boolean(focus && agent.watchdog));
      setAttr(view.group, "data-tone", agent.tone);
      setAttr(view.group, "data-watchdog", watchdog);
      const described = [`${agent.name}, ${agent.role}: ${agent.statusText}`, focus].filter(Boolean).join(". ");
      setAttr(view.group, "aria-label", described);
      setText(view.title!, described);
      setText(view.status, agent.statusText);
      setText(view.focus!, focus);
      const chip = chips.get(agent.id)!;
      setAttr(chip.item, "data-tone", agent.tone);
      setAttr(chip.item, "data-watchdog", watchdog);
      setText(chip.status, agent.statusText);
      setText(chip.focus, focus);
      setHidden(chip.focus, !focus);
    }
    for (const project of map.projects) {
      const view = nodes.get(project.id)!;
      const isSelected = String(project.id === selected);
      setAttr(view.group, "data-tone", project.tone);
      setAttr(view.group, "aria-pressed", isSelected);
      const gates = project.gateCount ? `${project.gateCount} cổng chờ` : "";
      setAttr(view.group, "aria-label", [project.name, project.shortStatus, gates].filter(Boolean).join(", "));
      setText(view.status, project.shortStatus);
      setText(view.extra!.text, project.gateCount ? `${project.gateCount} cổng` : "");
      setHidden(view.extra!.badge, !gates);
      const card = cardViews.get(project.id)!;
      setAttr(card.button, "data-tone", project.tone);
      setAttr(card.button, "aria-pressed", isSelected);
      setText(card.status, project.shortStatus);
      const route = project.activeAgents.map((id) => AGENTS.find((agent) => agent.id === id)!.short);
      setText(card.route, route.length ? route.join(" + ") + " → " + project.name : "");
      setText(card.gate, gates);
      setHidden(card.gate, !gates);
    }
  }

  return {
    root,
    get demo() { return demo; },
    render(connection, snapshot, now, selected) {
      last = { connection, snapshot, now, selected };
      parked = false;
      paint(flowMapModel(connection, snapshot, now, { demo }), selected);
    },
    stopMotion() {
      parked = true;
      paintMotion();
    },
  };
}
