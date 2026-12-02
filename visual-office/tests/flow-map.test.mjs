import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { watchKeys } from "../src/office-rooms.ts";
import { DEMO_BANNER, flowMapModel, linkIds } from "../src/flow-map-model.ts";
import { createFlowMap } from "../src/flow-map.ts";
import { routeFor, searchForView } from "../src/route.ts";

const NOW = Date.parse("2026-12-02T08:00:00Z");
const at = (ms) => new Date(ms).toISOString();
const quietRoles = () => ({ neon: { active: false }, claude: { active: false, workers: 0 }, codex: { active: false, workers: 0 } });
const payload = (patch = {}) => {
  const projects = Object.fromEntries(watchKeys.map((id) => [id, { claude: { active: false }, agents: [], delegations: [], roles: quietRoles() }]));
  for (const [id, change] of Object.entries(patch)) Object.assign(projects[id], change);
  return { observedAt: at(NOW - 2000), projects };
};
const snap = (patch) => officeSnapshot(payload(patch), NOW);
// Neon dispatches Opus into Hốc List and Codex into Izu Office; both workers are live.
const LIVE = {
  hoc: { claude: { active: true, lastActivity: at(NOW - 3000) }, roles: {
    neon: { active: true, lastActivity: at(NOW - 1000), focus: "Điều phối", dispatch: { target: "claude", label: "Sửa UI tầng 06", live: true } },
    claude: { active: true, workers: 1, lastActivity: at(NOW - 3000) }, codex: { active: false, workers: 0 } } },
  izu: { roles: {
    neon: { active: false, lastActivity: at(NOW - 5 * 60000), dispatch: { target: "codex", label: "Audit read-only", live: true } },
    claude: { active: false, workers: 0 }, codex: { active: true, workers: 1, lastActivity: at(NOW - 1000) } } },
  cotk: { roles: { ...quietRoles(), claude: { active: false, workers: 0, lastActivity: at(NOW - 10 * 60000) } } },
};
const link = (map, id) => map.links.find((item) => item.id === id);
const project = (map, id) => map.projects.find((item) => item.id === id);
const agent = (map, id) => map.agents.find((item) => item.id === id);

test("live routing: Neon → Opus 5.5 → Hốc List and Neon → Codex → Izu Office run, with their labels", () => {
  const map = flowMapModel("connected", snap(LIVE), NOW);
  assert.equal(map.isDemo, false);
  assert.deepEqual(map.agents.map((item) => [item.id, item.name, item.role]), [
    ["neon", "Antigravity · Neon", "Điều phối"], ["claude", "Claude · Opus 5.5", "Lead Coder"], ["codex", "Codex · gpt-6.2-sol", "Backend & Audit"]]);
  assert.deepEqual(map.projects.map((item) => item.id), ["hoc", "cotk", "davinci", "auto", "ocr", "izu"]);
  assert.deepEqual(link(map, "neon-claude"), { id: "neon-claude", from: "neon", to: "claude", state: "running", label: "Sửa UI tầng 06" });
  assert.deepEqual(link(map, "neon-codex"), { id: "neon-codex", from: "neon", to: "codex", state: "running", label: "Audit read-only" });
  assert.equal(link(map, "claude-hoc").state, "running");
  assert.equal(link(map, "neon-hoc").state, "running");
  assert.equal(link(map, "codex-izu").state, "running");
  assert.equal(link(map, "neon-izu").state, "recent", "Neon touched Izu Office 5 minutes ago");
  assert.equal(link(map, "claude-cotk").state, "recent");
  assert.equal(link(map, "claude-ocr").state, "quiet");
  assert.deepEqual(project(map, "hoc").activeAgents, ["neon", "claude"]);
  assert.equal(project(map, "hoc").shortStatus, "Neon · Opus đang chạy");
  assert.deepEqual(project(map, "izu").activeAgents, ["codex"]);
  assert.equal(project(map, "cotk").tone, "recent");
  assert.equal(project(map, "ocr").tone, "quiet");
  assert.deepEqual(map.agents.map((item) => item.tone), ["running", "running", "running"]);
  assert.equal(agent(map, "claude").count, 1);
  assert.equal(agent(map, "neon").focus, "Điều phối", "the active Neon conversation's focus line");
  assert.equal(agent(flowMapModel("stale", snap(LIVE), NOW), "neon").focus, undefined, "no live focus claim on stale data");
  assert.equal(map.summary, "2 dự án có luồng đang chạy");
  assert.deepEqual(map.links.map((item) => item.id), linkIds().map((item) => item.id), "the link set is fixed for the renderer");
  assert.equal(map.links.length, 20);
});

test("stale and unavailable never claim live: no agent, project or link is running", () => {
  for (const [connection, snapshot] of [["stale", snap(LIVE)], ["unavailable", snap(LIVE)], ["unavailable", null], ["connecting", null]]) {
    const map = flowMapModel(connection, snapshot, NOW);
    assert.equal(map.links.some((item) => item.state === "running"), false, connection);
    assert.equal(map.agents.some((item) => item.tone === "running"), false, connection);
    assert.equal(map.projects.some((item) => item.tone === "running" || item.activeAgents.length), false, connection);
    assert.equal(map.links.some((item) => item.label), false, "no live label");
  }
  const stale = flowMapModel("stale", snap(LIVE), NOW);
  assert.equal(link(stale, "claude-hoc").state, "recent", "last observed activity stays visible as calm, not live");
  assert.match(stale.summary, /không khẳng định/);
  assert.equal(project(stale, "hoc").tone, "unknown");
  assert.equal(flowMapModel("unavailable", null, NOW).summary, "Không đọc được dữ liệu");
});

test("demo mode is a fixed, clearly flagged preview that never reads the snapshot", () => {
  const a = flowMapModel("unavailable", null, NOW, { demo: true });
  const b = flowMapModel("connected", snap(LIVE), NOW + 99999, { demo: true });
  assert.equal(a.isDemo, true);
  assert.deepEqual({ ...a, connection: null }, { ...b, connection: null }, "deterministic and independent of real data");
  assert.equal(link(a, "neon-claude").label, "Đang sửa UI tầng 06");
  assert.equal(link(a, "claude-hoc").state, "running");
  assert.equal(link(a, "codex-izu").state, "running");
  assert.equal(project(a, "davinci").gateCount, 2);
  assert.match(a.summary, /^Xem thử/);
  assert.match(DEMO_BANNER, /không phải dữ liệu thật/);
  assert.equal(flowMapModel("connected", snap(LIVE), NOW).isDemo, false, "demo is off by default");
});

test("malformed roles are dropped on their own; the snapshot and the other projects stay valid", () => {
  const bad = [
    { neon: { active: "yes" }, claude: { active: false, workers: 0 }, codex: { active: false, workers: 0 } },
    { ...quietRoles(), claude: { active: true, workers: -1 } },
    { ...quietRoles(), neon: { active: true, dispatch: { target: "gemini", label: "x", live: true } } },
    { ...quietRoles(), neon: { active: true, focus: "x".repeat(81) } },
    { ...quietRoles(), codex: { active: true, workers: 1, lastActivity: "yesterday" } },
    "roles", [], null,
  ];
  for (const roles of bad) {
    const snapshot = snap({ ...LIVE, ocr: { roles } });
    assert.ok(snapshot, JSON.stringify(roles) + " never invalidates the snapshot");
    assert.equal("roles" in snapshot.desks.ocr, false, JSON.stringify(roles));
    assert.ok(snapshot.desks.hoc.roles, "other desks keep theirs");
    assert.equal(link(flowMapModel("connected", snapshot, NOW), "claude-hoc").state, "running");
  }
  // An older watcher without roles: Claude falls back to the desk's own activity, Neon and Codex stay quiet.
  const legacy = officeSnapshot({ observedAt: at(NOW), projects: Object.fromEntries(watchKeys.map((id) => [id, { claude: { active: id === "auto" }, agents: [], delegations: [] }])) }, NOW);
  const map = flowMapModel("connected", legacy, NOW);
  assert.equal(link(map, "claude-auto").state, "running");
  assert.equal(link(map, "neon-auto").state, "quiet");
});

test("gate count comes from the Shared Brain note; a partial desk with nothing seen is unknown, not quiet", () => {
  const note = { status: "Chờ", updatedAt: "2026-12-01", summary: [], gates: ["Cổng A", "Cổng B"], nextSteps: [] };
  const map = flowMapModel("connected", snap({ davinci: { sharedBrain: note }, auto: { partial: ["agents"] } }), NOW);
  assert.equal(project(map, "davinci").gateCount, 2);
  assert.equal(project(map, "hoc").gateCount, 0);
  assert.equal(project(map, "auto").tone, "unknown");
  assert.equal(project(map, "auto").shortStatus, "Chưa đọc đủ dữ liệu");
});

test("an unreadable Antigravity source makes a quiet Neon unknown (Chưa xác nhận), never Yên lặng", () => {
  const partialRoles = (roles = quietRoles()) => ({ ...roles, neon: { ...roles.neon, partial: true } });
  const snapshot = snap({ ocr: { roles: partialRoles() } });
  assert.equal(snapshot.desks.ocr.roles.neon.partial, true);
  assert.equal("partial" in snapshot.desks.ocr, false, "the desk SOURCES marker is untouched");
  const neon = agent(flowMapModel("connected", snapshot, NOW), "neon");
  assert.deepEqual([neon.tone, neon.statusText], ["unknown", "Chưa xác nhận"]);
  assert.equal(agent(flowMapModel("connected", snap(), NOW), "neon").statusText, "Yên lặng", "a fully read quiet Neon is quiet");
  const running = agent(flowMapModel("connected", snap({ ...LIVE, ocr: { roles: partialRoles() } }), NOW), "neon");
  assert.equal(running.tone, "running", "positive evidence still wins over a partial read");
});

test("?view=map routing: runner flags still win, legacy notices still apply, other parameters survive a switch", () => {
  assert.equal(routeFor("?view=map").view, "map");
  assert.deepEqual(routeFor("?view=map"), { page: "board", legacy: null, view: "map" });
  for (const search of ["", "?view=board", "?view=MAP", "?scene=board", "?view="]) assert.equal(routeFor(search).view, "board", search);
  assert.deepEqual(routeFor("?scene=v2&view=map"), { page: "board", legacy: "v2", view: "map" });
  assert.equal(routeFor("?view=map&phase4a-runner").page, "runner");
  assert.equal(routeFor("?phase4a-smoke&view=map").page, "runner");
  assert.equal(searchForView("", "map"), "?view=map");
  assert.equal(searchForView("?view=map", "board"), "");
  assert.equal(searchForView("?scene=v2&view=map", "board"), "?scene=v2");
});

// Minimal fake DOM: elements record their tag, attributes, children and text; any markup assignment throws.
function fakeDom() {
  const created = [];
  const make = (tag, ns = null) => {
    const node = {
      tag, ns, attrs: {}, children: [], parent: null, listeners: {}, _text: "",
      setAttribute(name, value) { this.attrs[name] = String(value); },
      getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
      removeAttribute(name) { delete this.attrs[name]; },
      append(...kids) { for (const kid of kids) { kid.parent = this; this.children.push(kid); } },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter((kid) => kid !== this); this.parent = null; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      get textContent() { return this.children.length ? this.children.map((kid) => kid.textContent).join("") : this._text; },
      set textContent(value) { this.children = []; this._text = String(value); },
      set innerHTML(_) { throw new Error("markup assignment"); },
      set outerHTML(_) { throw new Error("markup assignment"); },
      insertAdjacentHTML() { throw new Error("markup assignment"); },
    };
    created.push(node);
    return node;
  };
  const doc = {
    createElement: (tag) => make(tag),
    createElementNS: (ns, tag) => make(tag, ns),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parent: null }),
  };
  const find = (pred, root) => { const out = []; const walk = (n) => { if (pred(n)) out.push(n); for (const kid of n.children ?? []) walk(kid); }; walk(root); return out; };
  return { doc, created, find };
}

test("the renderer writes payload text through textContent only, and pulses exist only while a link runs", () => {
  const { doc, created, find } = fakeDom();
  const selected = [];
  const map = createFlowMap((id) => selected.push(id), doc);
  const hostile = "<img src=x onerror=alert(1)>";
  const xss = { ...LIVE, hoc: { ...LIVE.hoc, roles: { ...LIVE.hoc.roles, neon: { ...LIVE.hoc.roles.neon, dispatch: { target: "claude", label: hostile, live: true } } } } };
  map.render("connected", snap(xss), NOW, "hoc");
  assert.equal(created.some((node) => node.tag === "img" || node.tag === "script"), false, "no element is ever parsed out of data");
  const pill = find((n) => n.attrs?.class === "flow-pill" && n.attrs["data-from"] === "neon" && !("hidden" in n.attrs), map.root);
  assert.ok(pill.some((n) => n.textContent === hostile.slice(0, 23) + "…" && n.textContent.startsWith("<img src=x")), "the label is shown as literal text, capped at 24 chars");
  const svg = find((n) => n.tag === "svg", map.root)[0];
  assert.equal(svg.ns, "http://www.w3.org/2000/svg");
  const linkGroup = (id) => find((n) => n.attrs?.class === "flow-link" && n.attrs["data-from"] + "-" + n.attrs["data-to"] === id, svg)[0];
  const pulses = (id) => find((n) => n.attrs?.class === "flow-pulse", linkGroup(id));
  assert.equal(linkGroup("claude-hoc").attrs["data-state"], "running");
  assert.equal(pulses("claude-hoc").length, 1);
  assert.equal(find((n) => n.tag === "mpath", linkGroup("claude-hoc"))[0].attrs.href, "#flow-path-claude-hoc");
  assert.equal(pulses("claude-ocr").length, 0);
  map.render("connected", snap(xss), NOW + 3000, "hoc");
  assert.equal(pulses("claude-hoc").length, 1, "a poll keeps the same pulse (no restart, no duplicate)");
  map.render("stale", snap(xss), NOW, "hoc");
  assert.equal(svg.attrs["data-connection"], "stale");
  assert.equal(pulses("claude-hoc").length, 0, "stale removes every pulse at once");
  assert.equal(linkGroup("claude-hoc").attrs["data-state"], "recent");

  const node = (id) => find((n) => n.attrs?.class === "flow-node" && n.attrs["data-id"] === id, svg)[0];
  assert.equal(node("hoc").attrs["aria-pressed"], "true");
  node("izu").listeners.click();
  assert.deepEqual(selected, ["izu"], "clicking a project selects it");
  node("codex").listeners.click();
  assert.equal(svg.attrs["data-focus"], "codex");
  assert.equal(linkGroup("codex-izu").attrs["data-lit"], "true");
  assert.equal(linkGroup("claude-hoc").attrs["data-lit"], undefined);
  node("codex").listeners.click();
  assert.equal(svg.attrs["data-focus"], undefined, "a second click clears the agent focus");
  node("hoc").listeners.pointerenter();
  assert.equal(linkGroup("neon-hoc").attrs["data-hot"], "true");
  node("hoc").listeners.pointerleave();
  assert.equal(linkGroup("neon-hoc").attrs["data-hot"], undefined);

  const demo = find((n) => n.attrs?.class === "flow-demo", map.root)[0];
  const banner = find((n) => n.attrs?.class === "flow-banner", map.root)[0];
  assert.equal(demo.attrs["aria-pressed"], "false");
  assert.ok("hidden" in banner.attrs);
  demo.listeners.click();
  assert.equal(demo.attrs["aria-pressed"], "true");
  assert.equal("hidden" in banner.attrs, false);
  assert.equal(banner.textContent, DEMO_BANNER);
  assert.equal(svg.attrs["data-connection"], "demo");
  assert.equal(pulses("codex-izu").length, 1, "the preview animates even on stale data, under its banner");
});

test("reduced motion: no <animateMotion> pulse is created, and a live preference change adds or removes pulses", () => {
  const { doc, find } = fakeDom();
  const query = { matches: true, listeners: [], addEventListener(type, fn) { if (type === "change") this.listeners.push(fn); } };
  doc.defaultView = { matchMedia: (text) => { assert.equal(text, "(prefers-reduced-motion: reduce)"); return query; } };
  const map = createFlowMap(() => {}, doc);
  map.render("connected", snap(LIVE), NOW, "hoc");
  const motion = () => find((n) => n.tag === "animateMotion" || n.attrs?.class === "flow-pulse", map.root);
  assert.equal(motion().length, 0, "reduced motion: no pulse nodes at all");
  query.matches = false;
  for (const fn of query.listeners) fn({ matches: false });
  assert.ok(motion().length > 0, "motion allowed again: running links pulse");
  for (const fn of query.listeners) fn({ matches: true });
  assert.equal(motion().length, 0, "reduce turned on: every pulse is removed at once");
});

test("pill labels are capped at 24 characters and their box fits 8.2 px per character plus 28 px padding", () => {
  const { doc, find } = fakeDom();
  const map = createFlowMap(() => {}, doc);
  const long = "Một nhãn giao việc rất dài vượt quá giới hạn";
  map.render("connected", snap({ ...LIVE, hoc: { ...LIVE.hoc, roles: { ...LIVE.hoc.roles, neon: { ...LIVE.hoc.roles.neon, dispatch: { target: "claude", label: long, live: true } } } } }), NOW, "hoc");
  const pills = find((n) => n.attrs?.class === "flow-pill" && !("hidden" in n.attrs), map.root);
  assert.ok(pills.length >= 1);
  for (const pill of pills) {
    const [box, text] = pill.children;
    assert.ok(text.textContent.length <= 24, text.textContent);
    assert.equal(Number(box.attrs.width), Math.round(text.textContent.length * 8.2 + 28));
    assert.equal(Number(text.attrs.x) - Number(box.attrs.x), 14, "text starts half the padding inside the box");
  }
  assert.ok(pills.some((pill) => pill.children[1].textContent.endsWith("…")));
});

test("sources: no markup sinks in the map, motion respects reduced motion, and the switcher is accessible", () => {
  const renderer = readFileSync(new URL("../src/flow-map.ts", import.meta.url), "utf8");
  for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "requestAnimationFrame", "setInterval", "fetch("]) assert.equal(renderer.includes(sink), false, sink);
  const css = readFileSync(new URL("../src/flow-map.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const animated = css.match(/@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?animation\s*:[^;]*;\s*\}\s*\}/);
  assert.ok(animated, "the dash flow is declared only where motion is allowed");
  const guard = css.match(/@media \(prefers-reduced-motion: no-preference\)\s*\{((?:[^{}]*\{[^}]*\})*)\s*\}/)[1];
  assert.equal([...css.matchAll(/animation\s*:/g)].length, [...guard.matchAll(/animation\s*:/g)].length, "every animation declaration (dash flow, node halo) is inside the guard");
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.flow-pulse\s*\{\s*display:none/);
  assert.doesNotMatch(css, /(?<!text-)transform|transition/, "nothing is moved or tweened");
  for (const rule of css.match(/[^}]*:hover[^{]*\{[^}]*\}/g)) assert.doesNotMatch(rule, /width|height|padding|margin|stroke-width|font-weight|border-width/, "hover never resizes: " + rule.trim());
  const board = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(board, /<nav class="board-views" aria-label="Chế độ xem">/);
  assert.match(board, /data-view="board" aria-pressed="true">Bảng giao việc</);
  assert.match(board, /data-view="map" aria-pressed="false">Sơ đồ luồng</);
  assert.match(board, /history\.replaceState\(/);
  assert.equal(board.match(/createWatchFeed\(/g).length, 1, "both views share one poller");
});
