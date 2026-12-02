import { AGENTS, DEMO_BANNER, flowMapModel, linkIds, type AgentId, type FlowMap } from "./flow-map-model.ts";
import { boardRooms } from "./board-model.ts";
import type { Connection, OfficeSnapshot } from "./office-snapshot.ts";

/**
 * The signal flow map (/?view=map): one SVG built once, then updated by attribute only, so a 3-second poll never restarts
 * a running pulse. Motion is CSS (dash flow) plus SMIL <animateMotion> along the exact trace (never created under
 * prefers-reduced-motion: reduce); no per-frame script.
 * Glow is optical only: a wide translucent halo stroke under each trace, never an SVG blur filter. A running link carries a
 * three-bead tapered comet, and only while the data is connected (or the preview is on).
 * Every dynamic string goes through textContent; this module never assigns markup. A narrow screen gets the same data as
 * a stacked HTML list (flow-map.css switches between the two).
 */
const SVG = "http://www.w3.org/2000/svg";
const W = 1000, H = 620;
type Box = { x: number; y: number; w: number; h: number };
const AGENT_BOX: Record<AgentId, Box> = {
  neon: { x: 24, y: 262, w: 200, h: 96 },
  claude: { x: 330, y: 132, w: 220, h: 96 },
  codex: { x: 330, y: 392, w: 220, h: 96 },
};
const PROJECT = { x: 776, w: 200, h: 76, top: 60, step: 100 };
const TRUNK: Record<AgentId, number> = { neon: 690, claude: 620, codex: 655 };
const ENTRY: Record<AgentId, number> = { neon: -18, claude: 0, codex: 18 };
// Pill sizing for Segoe UI Semibold: a generous per-character width plus padding, so the text always fits its box.
const MAX_PILL = 24;
const PILL_CHAR = 8.2;
const PILL_PAD = 28;
/** Comet beads, lead first: radius, opacity and how far (s) each trails the lead along the trace. */
export const COMET: readonly { r: number; opacity: number; lag: string }[] = [
  { r: 3.4, opacity: 1, lag: "0s" },
  { r: 2.5, opacity: 0.58, lag: "0.06s" },
  { r: 1.7, opacity: 0.26, lag: "0.12s" },
];

/** An orthogonal polyline with rounded corners (quadratic joins), as SVG path data. */
export function orthoPath(points: [number, number][], radius = 12): string {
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

/** Trace geometry for one link id; the label anchor is where a running link's pill sits. */
export function linkGeometry(from: AgentId, to: string, projectIndex: number): { d: string; label: [number, number] } {
  const a = AGENT_BOX[from];
  if (to === "claude") return { d: orthoPath([[a.x + a.w, 292], [270, 292], [270, 180], [330, 180]]), label: [280, 255] };
  if (to === "codex") return { d: orthoPath([[a.x + a.w, 328], [270, 328], [270, 440], [330, 440]]), label: [280, 365] };
  const cy = PROJECT.top + projectIndex * PROJECT.step + ENTRY[from];
  const sy = a.y + a.h / 2;
  return { d: orthoPath([[a.x + a.w, sy], [TRUNK[from], sy], [TRUNK[from], cy], [PROJECT.x, cy]]), label: [TRUNK[from] + 8, cy] };
}

const cap = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text);

export type FlowMapHandle = {
  root: HTMLElement;
  readonly demo: boolean;
  render(connection: Connection, snapshot: OfficeSnapshot | null, now: number, selected: string): void;
  /** Removes every comet now and creates none until the next render (the map is hidden or its data is not current). */
  stopMotion(): void;
};

export function createFlowMap(onSelectProject: (id: string) => void, doc: Document = document, onDemoChange?: (demo: boolean) => void): FlowMapHandle {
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

  let demo = false;
  let focusAgent: AgentId | null = null;
  let hoverId: string | null = null;
  let last: { connection: Connection; snapshot: OfficeSnapshot | null; now: number; selected: string } | null = null;
  // Reduced motion: no <animateMotion> pulse is created at all, and a live preference change repaints at once.
  const win = doc.defaultView ?? (typeof window !== "undefined" ? window : undefined);
  const motionQuery = win?.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reducedMotion = Boolean(motionQuery?.matches);
  // Parked: the page hid the map (or its data went stale while hidden), so no comet runs until the next render.
  let parked = false;
  motionQuery?.addEventListener?.("change", (event) => {
    reducedMotion = Boolean((event as MediaQueryListEvent).matches);
    if (last && !parked) paint(flowMapModel(last.connection, last.snapshot, last.now, { demo }), last.selected);
  });

  // Toolbar: live summary and the preview toggle (off by default).
  const summary = html("span");
  const pill = html("p", { class: "flow-summary", role: "status", "data-state": "connecting" }, undefined, html("i", { "aria-hidden": "true" }), summary);
  const demoButton = html("button", { type: "button", class: "flow-demo", "aria-pressed": "false" }, "Xem thử luồng");
  const banner = html("p", { class: "flow-banner", role: "note", hidden: "" }, DEMO_BANNER);

  // SVG topology.
  const projects = boardRooms();
  const canvas = svg("svg", { class: "flow-svg", viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Sơ đồ luồng: 3 agent và 6 dự án", "data-connection": "connecting" });
  const defs = svg("defs", {}, svg("pattern", { id: "flow-grid", width: 20, height: 20, patternUnits: "userSpaceOnUse" },
    svg("path", { d: "M20,0 L0,0 0,20", class: "flow-grid-line" }), svg("circle", { cx: 0, cy: 0, r: 1.1, class: "flow-grid-dot" })));
  canvas.append(defs, svg("rect", { x: 0, y: 0, width: W, height: H, fill: "url(#flow-grid)", class: "flow-grid" }));

  const linkLayer = svg("g", { class: "flow-links" });
  const labelLayer = svg("g", { class: "flow-labels" });
  const nodeLayer = svg("g", { class: "flow-nodes" });
  canvas.append(linkLayer, nodeLayer, labelLayer);

  type LinkView = { id: string; from: AgentId; to: string; group: SVGGElement; path: SVGPathElement; pulse: SVGGElement | null; label: SVGGElement; labelText: SVGTextElement; labelBox: SVGRectElement; anchor: [number, number] };
  const links = new Map<string, LinkView>();
  for (const { id, from, to } of linkIds()) {
    const index = projects.findIndex((room) => room.id === to);
    const { d, label: anchor } = linkGeometry(from, to, index);
    const path = svg("path", { id: "flow-path-" + id, d, class: "flow-trace" });
    // Bed, then the halo (a wide translucent copy of the trace, shown only when running or lit), then the trace itself.
    const group = svg("g", { class: "flow-link", "data-from": from, "data-to": to, "data-state": "quiet" },
      svg("path", { d, class: "flow-bed" }), svg("path", { d, class: "flow-halo" }), path);
    linkLayer.append(group);
    const labelBox = svg("rect", { x: anchor[0], y: anchor[1] - 11, width: 0, height: 22, rx: 11 });
    const labelText = svg("text", { x: anchor[0] + PILL_PAD / 2, y: anchor[1] + 4 });
    const label = svg("g", { class: "flow-pill", "data-from": from, hidden: "" }, labelBox, labelText);
    labelLayer.append(label);
    links.set(id, { id, from, to, group, path, pulse: null, label, labelText, labelBox, anchor });
  }

  type NodeView = { group: SVGGElement; status: SVGTextElement; title?: SVGTitleElement; extra?: { badge: SVGGElement; text: SVGTextElement } };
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
    const title = svg("title");
    group.append(
      title,
      svg("rect", { class: "flow-node-bar", x: box.x, y: box.y, width: 6, height: box.h, rx: 3 }),
      svg("text", { class: "flow-node-role", x: box.x + 22, y: box.y + 26 }, doc.createTextNode(agent.role)),
      svg("text", { class: "flow-node-name", x: box.x + 22, y: box.y + 52 }, doc.createTextNode(agent.name)),
      status);
    nodeLayer.append(group);
    nodes.set(agent.id, { group, status, title });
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
  const activate = (kind: string | null, id: string | null) => {
    if (!id) return;
    if (kind === "project") onSelectProject(id);
    else if (kind === "agent") { focusAgent = focusAgent === id ? null : (id as AgentId); paintFocus(); }
  };
  for (const [id, view] of nodes) {
    const kind = view.group.getAttribute("data-kind");
    const touching = connected(id);
    const enter = () => { for (const link of touching) link.group.setAttribute("data-hot", "true"); hoverId = id; paintFocus(); };
    const leave = () => { for (const link of touching) link.group.removeAttribute("data-hot"); if (hoverId === id) hoverId = null; paintFocus(); };
    view.group.addEventListener("pointerenter", enter);
    view.group.addEventListener("pointerleave", leave);
    view.group.addEventListener("focus", enter);
    view.group.addEventListener("blur", leave);
    view.group.addEventListener("click", () => activate(kind, id));
    view.group.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      if (key === "Enter" || key === " ") { event.preventDefault(); activate(kind, id); }
    });
  }
  // Spotlight: the hovered (or keyboard-focused) node wins over the clicked agent; unrelated traces dim.
  function paintFocus(): void {
    const focus = hoverId ?? focusAgent;
    if (focus) setAttr(canvas, "data-focus", focus); else canvas.removeAttribute("data-focus");
    for (const link of links.values()) {
      if (focus && (link.from === focus || link.to === focus)) link.group.setAttribute("data-lit", "true");
      else link.group.removeAttribute("data-lit");
    }
    for (const agent of AGENTS) setAttr(nodes.get(agent.id)!.group, "aria-pressed", String(agent.id === focusAgent));
  }

  // Narrow screens: agent strip, then one card per project (same data, plain HTML).
  const strip = html("ul", { class: "flow-strip", "aria-label": "Agent" });
  const chips = new Map<AgentId, { item: HTMLLIElement; status: HTMLSpanElement; focus: HTMLSpanElement }>();
  for (const agent of AGENTS) {
    const status = html("span", { class: "flow-chip-status" });
    const focus = html("span", { class: "flow-chip-focus", hidden: "" });
    const item = html("li", { class: "flow-chip", "data-agent": agent.id, "data-tone": "unknown" }, undefined, html("strong", {}, agent.name), html("span", { class: "flow-chip-role" }, agent.role), status, focus);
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
    html("div", { class: "flow-toolbar" }, undefined, pill, demoButton), banner,
    html("div", { class: "flow-stage" }, undefined, canvas), strip, cards);

  demoButton.addEventListener("click", () => {
    demo = !demo;
    demoButton.setAttribute("aria-pressed", String(demo));
    if (demo) banner.removeAttribute("hidden"); else banner.setAttribute("hidden", "");
    onDemoChange?.(demo);
    if (last && !parked) paint(flowMapModel(last.connection, last.snapshot, last.now, { demo }), last.selected);
  });

  function paint(map: FlowMap, selected: string): void {
    const motion = map.isDemo ? "demo" : map.connection;
    setAttr(canvas, "data-connection", motion);
    setAttr(pill, "data-state", map.isDemo ? "demo" : map.connection);
    setText(summary, map.summary);
    for (const link of map.links) {
      const view = links.get(link.id);
      if (!view) continue;
      setAttr(view.group, "data-state", link.state);
      // A comet exists only while its link runs on connected (or preview) data and motion is allowed; stale, quiet or
      // reduced motion removes every bead at once.
      const pulse = link.state === "running" && (motion === "connected" || motion === "demo") && !reducedMotion;
      if (pulse && !view.pulse) {
        const dur = view.to === "claude" || view.to === "codex" ? "1.6s" : "2.4s";
        view.pulse = svg("g", { class: "flow-pulse" }, ...COMET.map((bead) =>
          svg("circle", { class: "flow-bead", r: bead.r, opacity: bead.opacity },
            svg("animateMotion", { dur, begin: bead.lag, repeatCount: "indefinite", calcMode: "linear" },
              svg("mpath", { href: "#flow-path-" + view.id })))));
        view.group.append(view.pulse);
      } else if (!pulse && view.pulse) {
        view.pulse.remove();
        view.pulse = null;
      }
      const text = link.state === "running" && link.label ? cap(link.label, MAX_PILL) : "";
      setText(view.labelText, text);
      if (text) {
        view.label.removeAttribute("hidden");
        setAttr(view.labelBox, "width", String(Math.round(text.length * PILL_CHAR + PILL_PAD)));
      } else view.label.setAttribute("hidden", "");
    }
    for (const agent of map.agents) {
      const view = nodes.get(agent.id)!;
      setAttr(view.group, "data-tone", agent.tone);
      const described = [`${agent.name}, ${agent.role}: ${agent.statusText}`, agent.focus].filter(Boolean).join(". ");
      setAttr(view.group, "aria-label", described);
      setText(view.title!, described);
      setText(view.status, agent.statusText);
      const chip = chips.get(agent.id)!;
      setAttr(chip.item, "data-tone", agent.tone);
      setText(chip.status, agent.statusText);
      setText(chip.focus, agent.focus ?? "");
      if (agent.focus) chip.focus.removeAttribute("hidden"); else chip.focus.setAttribute("hidden", "");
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
      if (gates) view.extra!.badge.removeAttribute("hidden"); else view.extra!.badge.setAttribute("hidden", "");
      const card = cardViews.get(project.id)!;
      setAttr(card.button, "data-tone", project.tone);
      setAttr(card.button, "aria-pressed", isSelected);
      setText(card.status, project.shortStatus);
      const route = project.activeAgents.map((id) => AGENTS.find((agent) => agent.id === id)!.short);
      setText(card.route, route.length ? route.join(" + ") + " → " + project.name : "");
      setText(card.gate, gates);
      if (gates) card.gate.removeAttribute("hidden"); else card.gate.setAttribute("hidden", "");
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
      for (const view of links.values()) if (view.pulse) { view.pulse.remove(); view.pulse = null; }
    },
  };
}
