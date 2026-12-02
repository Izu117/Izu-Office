import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { rooms, watchKeys } from "../src/office-rooms.ts";
import { createEventFeed, demoEvents, eventId, FEED_MAX, focusIndex, visibleEvents } from "../src/event-feed.ts";
import { brainName, gatePillEnabled, nextPendingGateProject, pendingGateProjects, sessionStartPrompt, workspacePath } from "../src/project-actions.ts";
import { resolveTheme, searchForTheme, THEME_KEY } from "../src/theme.ts";
import { COMET, createFlowMap } from "../src/flow-map.ts";

const NOW = Date.parse("2026-12-02T05:41:00Z"); // 12:41 GMT+7
const at = (ms) => new Date(ms).toISOString();
const quietRoles = () => ({ neon: { active: false }, claude: { active: false, workers: 0 }, codex: { active: false, workers: 0 } });
const snap = (patch = {}, observed = NOW) => {
  const projects = Object.fromEntries(watchKeys.map((id) => [id, { claude: { active: false }, agents: [], delegations: [], roles: quietRoles() }]));
  for (const [id, change] of Object.entries(patch)) Object.assign(projects[id], change);
  return officeSnapshot({ observedAt: at(observed), projects }, observed);
};
const running = (who) => ({ roles: { ...quietRoles(), [who]: who === "neon" ? { active: true } : { active: true, workers: 1 } } });
const delegation = (outcome, live, launched = NOW - 60000, cli = "codex") => ({ lastDelegation: { caller: "claude", cli, mode: "background", launchedAt: at(launched), outcome, live } });

// ---------- event-feed.ts ----------
test("event feed: the first connected snapshot is a baseline; start and finish transitions are recorded newest first", () => {
  const feed = createEventFeed();
  feed.observe("connected", snap({ hoc: running("claude") }));
  assert.deepEqual(feed.events(), [], "no events from the baseline");
  feed.observe("connected", snap({ hoc: running("claude"), izu: running("codex") }, NOW + 3000));
  feed.observe("connected", snap({ izu: running("codex") }, NOW + 60000));
  const events = feed.events();
  assert.deepEqual(events.map((e) => e.text), ["Opus · Hốc List · vừa xong", "Codex · Izu Office · đang chạy"]);
  assert.deepEqual(events.map((e) => e.projectId), ["hoc", "izu"]);
  assert.equal(events[0].at, NOW + 60000, "stamped with the snapshot's observed time");
  assert.ok(events.every((e) => e.demo === false));
  feed.observe("connected", snap({ izu: running("codex"), hoc: running("neon") }, NOW + 63000));
  assert.equal(feed.events()[0].text, "Neon · Hốc List · đang chạy");
});

test("event feed: unchanged polls add nothing, and stale or unavailable reads never add events", () => {
  const feed = createEventFeed();
  feed.observe("connected", snap());
  feed.observe("connected", snap({ ocr: running("claude") }, NOW + 3000));
  for (let i = 2; i < 6; i++) feed.observe("connected", snap({ ocr: running("claude") }, NOW + i * 3000));
  assert.equal(feed.events().length, 1, "repeated identical polls never duplicate");
  feed.observe("stale", snap({}, NOW + 30000));
  feed.observe("unavailable", null);
  feed.observe("connecting", null);
  assert.equal(feed.events().length, 1, "no event while the data is not current");
  // Reconnecting with the state last seen adds nothing.
  feed.observe("connected", snap({ ocr: running("claude") }, NOW + 40000));
  assert.equal(feed.events().length, 1);
});

test("event feed: delegations (new live, completed, failed) and Neon dispatches are recorded once", () => {
  const feed = createEventFeed();
  feed.observe("connected", snap());
  feed.observe("connected", snap({ cotk: delegation("pending", true) }, NOW + 3000));
  feed.observe("connected", snap({ cotk: delegation("pending", true) }, NOW + 6000));
  feed.observe("connected", snap({ cotk: delegation("completed", false) }, NOW + 9000));
  feed.observe("connected", snap({ cotk: delegation("failed", false, NOW + 8000) }, NOW + 12000));
  const dispatch = { roles: { ...quietRoles(), neon: { active: true, dispatch: { target: "claude", label: "Sửa UI", live: true } } } };
  feed.observe("connected", snap({ cotk: delegation("failed", false, NOW + 8000), davinci: dispatch }, NOW + 15000));
  feed.observe("connected", snap({ cotk: delegation("failed", false, NOW + 8000), davinci: dispatch }, NOW + 18000));
  const texts = feed.events().map((e) => e.text);
  assert.deepEqual(texts, [
    "Neon → Opus · Davinci-Edit · giao việc mới",
    "Neon · Davinci-Edit · đang chạy",
    "Claude → codex · COTK · giao việc thất bại",
    "Claude → codex · COTK · giao việc hoàn tất",
    "Claude → codex · COTK · giao việc mới",
  ]);
});

test("event feed: capped at 8, newest first", () => {
  const feed = createEventFeed();
  feed.observe("connected", snap());
  for (let i = 1; i <= 12; i++) feed.observe("connected", snap(i % 2 ? { auto: running("codex") } : {}, NOW + i * 3000));
  const events = feed.events();
  assert.equal(events.length, FEED_MAX);
  assert.equal(FEED_MAX, 8);
  assert.equal(events[0].at, NOW + 36000);
  assert.ok(events.every((e, i) => i === 0 || events[i - 1].at > e.at));
});

test("event feed: preview events are flagged demo, fixed, and never touch the real history", () => {
  const feed = createEventFeed();
  feed.observe("connected", snap());
  feed.observe("connected", snap({ hoc: running("claude") }, NOW + 3000));
  const before = feed.events();
  const demo = demoEvents(NOW);
  assert.ok(demo.length >= 5 && demo.length <= FEED_MAX);
  assert.ok(demo.every((e) => e.demo === true));
  assert.deepEqual(demoEvents(NOW), demo, "deterministic");
  assert.deepEqual(feed.events(), before, "the real list is unchanged by the preview");
  assert.ok(feed.events().every((e) => !e.demo));
  feed.events().push({ text: "tampered" });
  assert.deepEqual(feed.events(), before, "callers get a copy");
});

test("event feed: hostile watcher text stays literal text in the event", () => {
  const feed = createEventFeed();
  const hostile = "<img src=x onerror=1>";
  feed.observe("connected", snap());
  feed.observe("connected", snap({ izu: delegation("pending", true, NOW, hostile) }, NOW + 3000));
  assert.equal(feed.events()[0].text, `Claude → ${hostile} · Izu Office · giao việc mới`);
});

test("event feed: a partial source keeps its last observed state, so connected -> partial -> connected adds no event", () => {
  const neonPartial = { roles: { ...quietRoles(), neon: { active: false, partial: true } } };
  const dispatch = { target: "codex", label: "Giao việc Codex", live: true, launchedAt: at(NOW) };
  const live = {
    hoc: running("claude"),
    izu: { roles: { ...quietRoles(), neon: { active: true, dispatch } } },
    cotk: delegation("pending", true),
    ocr: running("codex"),
  };
  const feed = createEventFeed();
  feed.observe("connected", snap(live));
  // Agents unreadable for Hốc List and OCR, transcripts for COTK, the Antigravity home for Izu: everything reads as gone.
  feed.observe("connected", snap({ hoc: { partial: ["agents"] }, ocr: { partial: ["agents"] }, cotk: { partial: ["transcripts"] }, izu: neonPartial }, NOW + 3000));
  feed.observe("connected", snap({ hoc: { partial: ["agents", "transcripts"] }, ocr: { partial: ["agents"] }, cotk: { partial: ["transcripts"] }, izu: neonPartial }, NOW + 6000));
  feed.observe("connected", snap(live, NOW + 9000));
  assert.deepEqual(feed.events(), [], "no spurious vừa xong / đang chạy / giao việc mới");
  // A healthy poll that really shows the change still records it.
  feed.observe("connected", snap({ ...live, hoc: {} }, NOW + 12000));
  assert.deepEqual(feed.events().map((e) => e.text), ["Opus · Hốc List · vừa xong"]);
  // A positive reading under a partial source is held too, then recorded once the source is healthy.
  feed.observe("connected", snap({ ...live, hoc: { ...running("claude"), partial: ["agents"] } }, NOW + 15000));
  assert.equal(feed.events().length, 1);
  feed.observe("connected", snap({ ...live, hoc: running("claude") }, NOW + 18000));
  assert.equal(feed.events()[0].text, "Opus · Hốc List · đang chạy");
});

test("event feed: two consecutive live Neon dispatches with different launch times are two events", () => {
  const neon = (launched) => ({ roles: { ...quietRoles(), neon: { active: true, dispatch: { target: "codex", label: "Giao việc Codex", live: true, launchedAt: at(launched) } } } });
  const feed = createEventFeed();
  feed.observe("connected", snap());
  feed.observe("connected", snap({ izu: neon(NOW) }, NOW + 3000));
  feed.observe("connected", snap({ izu: neon(NOW) }, NOW + 6000));
  feed.observe("connected", snap({ izu: neon(NOW + 5000) }, NOW + 9000));
  const dispatches = feed.events().filter((e) => e.text === "Neon → Codex · Izu Office · giao việc mới");
  assert.equal(dispatches.length, 2);
  assert.deepEqual(dispatches.map((e) => e.at), [NOW + 9000, NOW + 3000]);
  assert.notEqual(dispatches[0].key, dispatches[1].key);
});

test("office snapshot: a Neon dispatch's launchedAt becomes epoch ms; a malformed one drops only the Neon role", () => {
  const withDispatch = (launchedAt) => snap({ izu: { roles: { ...quietRoles(), neon: { active: true, dispatch: { target: "codex", label: "Giao việc Codex", live: true, launchedAt } } } } });
  assert.equal(withDispatch(at(NOW)).desks.izu.roles.neon.dispatch.launchedAt, NOW);
  assert.equal("launchedAt" in withDispatch(undefined).desks.izu.roles.neon.dispatch, false, "absent stays absent");
  for (const bad of ["not a date", 42]) assert.equal(withDispatch(bad).desks.izu.roles, undefined, String(bad));
});

test("event feed: the preview list shows only on the map with the preview on; focus follows the same event", () => {
  const real = [{ key: "r", at: NOW, projectId: "hoc", text: "x", demo: false }];
  assert.deepEqual(visibleEvents("board", true, real, NOW), real, "board view always shows the real session");
  assert.deepEqual(visibleEvents("board", false, real, NOW), real);
  assert.deepEqual(visibleEvents("map", false, real, NOW), real);
  assert.deepEqual(visibleEvents("map", true, real, NOW), demoEvents(NOW));
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  const setView = source.slice(source.indexOf("function setView"), source.indexOf("function paintMap"));
  assert.match(setView, /paintEvents\(\);/, "switching view repaints the event list at once");

  assert.equal(eventId(real[0]), `r@${NOW}`);
  assert.equal(focusIndex(["a", "b", "c"], "b", 1), 1, "unchanged");
  assert.equal(focusIndex(["n", "a", "b", "c"], "b", 1), 2, "a new event on top: focus stays on the same event");
  assert.equal(focusIndex(["a", "c"], "b", 1), 1, "removed: the row now in its place");
  assert.equal(focusIndex(["a"], "c", 2), 0, "removed from the end: the last row");
  assert.equal(focusIndex([], "a", 0), -1, "empty list");
  const paint = source.slice(source.indexOf("function paintEvents"), source.indexOf("// One page, two layouts"));
  assert.match(paint, /document\.activeElement/);
  assert.match(paint, /eventId: row\.id/);
  assert.match(paint, /\.focus\(\{ preventScroll: true \}\)/);
});

// ---------- project-actions.ts ----------
const EXPECTED = {
  hoc: ["G:\\AI-Workstation\\Projects\\Hoc-List", "Hoc-List"],
  cotk: ["G:\\AI-Workstation\\Projects\\COTK", "COTK"],
  davinci: ["G:\\AI-Workstation\\LocalAI\\Davinci-edit", "Davinci-Edit"],
  auto: ["G:\\AI-Workstation\\Projects\\COTK-Auto-Bot", "COTK-Auto-Bot"],
  ocr: ["G:\\AI-Workstation\\Projects\\OCR", "OCR"],
  izu: ["G:\\AI-Workstation\\Izu Office", "Izu-Office"],
};

test("project actions: exact three-line session prompt and workspace path for all six projects", () => {
  for (const [id, [root, brain]] of Object.entries(EXPECTED)) {
    assert.equal(workspacePath(id), root, id);
    assert.equal(brainName(id), brain, id);
    assert.equal(sessionStartPrompt(id), [
      "Đọc G:\\AI-Workstation\\SHARED_BRAIN\\BRAIN_INDEX.md, sau đó GLOBAL_RULES.md nếu cần.",
      `Chỉ mở handoffs/${brain}.md và projects/${brain}.md của workspace hiện hành.`,
      "Giữ cổng Owner và cập nhật snapshot của dự án theo HANDOVER_PROTOCOL.md.",
    ].join("\n"), id);
    assert.equal(sessionStartPrompt(id).split("\n").length, 3);
  }
  assert.equal(workspacePath("unassigned"), null);
  assert.equal(sessionStartPrompt("nope"), null);
  // Paths agree with the watcher's roots.
  const watch = readFileSync(new URL("../session-watch.mjs", import.meta.url), "utf8");
  for (const [id, [root]] of Object.entries(EXPECTED)) assert.ok(watch.includes(`["${id}", "${root.replace(/\\/g, "\\\\")}"]`), id);
});

test("project actions: nextPendingGateProject cycles through projects with gates and handles none", () => {
  const note = (gates) => ({ sharedBrain: { status: "x", updatedAt: "2026-12-01", summary: [], gates, nextSteps: [] } });
  const snapshot = snap({ cotk: note(["A"]), ocr: note(["B", "C"]), auto: note([]) });
  assert.deepEqual(pendingGateProjects(rooms, snapshot), ["cotk", "ocr"]);
  assert.equal(nextPendingGateProject(rooms, snapshot, "hoc"), "cotk");
  assert.equal(nextPendingGateProject(rooms, snapshot, "cotk"), "ocr");
  assert.equal(nextPendingGateProject(rooms, snapshot, "ocr"), "cotk", "wraps around");
  assert.equal(nextPendingGateProject(rooms, snapshot, "izu"), "cotk");
  assert.equal(nextPendingGateProject(rooms, snap({ ocr: note(["B"]) }), "ocr"), "ocr", "a single pending project stays selected");
  assert.equal(nextPendingGateProject(rooms, snap(), "hoc"), null, "no gates anywhere");
  assert.equal(nextPendingGateProject(rooms, null, "hoc"), null, "no snapshot");
  assert.deepEqual(pendingGateProjects(rooms, null), []);
});

test("project actions: the gate pill navigates only on connected data; the copy result is dropped after a project switch", () => {
  assert.equal(gatePillEnabled("connected", 2), true);
  assert.equal(gatePillEnabled("connected", 0), false);
  for (const connection of ["stale", "unavailable", "connecting"]) assert.equal(gatePillEnabled(connection, 2), false, connection);
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(source, /gatesPill\.disabled = !gatePillEnabled\(feed\.connection, count\);/);
  const click = source.slice(source.indexOf('gatesPill.addEventListener("click"'), source.indexOf("// Copy helpers"));
  assert.match(click, /if \(!gatePillEnabled\(feed\.connection, [^)]*\)\.length\)\) return;/, "a click on stale data is ignored");
  const copy = source.slice(source.indexOf("for (const button of copyButtons) button.addEventListener"), source.indexOf("// Recent events"));
  assert.ok(copy.indexOf("const project = selected;") < copy.indexOf("await writeClipboard"), "the project is captured before the write");
  assert.ok(copy.indexOf("if (project !== selected) return;") > copy.indexOf("await writeClipboard"), "and checked after it resolves");
  assert.ok(copy.indexOf("if (project !== selected) return;") < copy.indexOf('button.dataset.copyState = done'));
  assert.match(source, /function select\(id: string\): void \{\r?\n  if \(id !== selected\) for \(const button of copyButtons\) resetCopy\(button\);/, "a switch clears Đã chép at once");
});

// ---------- theme.ts ----------
test("theme: ?theme= wins, then the saved choice, then light", () => {
  assert.equal(resolveTheme("?theme=dark", "light"), "dark");
  assert.equal(resolveTheme("?theme=light", "dark"), "light");
  assert.equal(resolveTheme("?view=map&theme=dark", null), "dark");
  assert.equal(resolveTheme("", "dark"), "dark");
  assert.equal(resolveTheme("?theme=purple", "dark"), "dark", "an unknown value falls through");
  assert.equal(resolveTheme("", null), "light");
  assert.equal(resolveTheme("", "neon"), "light");
  assert.equal(THEME_KEY, "izu-office-theme");
  assert.equal(searchForTheme("?view=map", "dark"), "?view=map", "a URL without an override is left alone");
  assert.equal(searchForTheme("?theme=dark&view=map", "light"), "?theme=light&view=map");
});

test("theme: the dark palette is the approved forest-slate set, and every hard-coded light colour became a token", () => {
  const board = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  const map = readFileSync(new URL("../src/flow-map.css", import.meta.url), "utf8");
  const dark = board.match(/:root\[data-theme="dark"\] body\.office-board \{([^}]*)\}/)[1];
  for (const pair of ["--paper:#0c1211", "--surface:#121a18", "--ink:#e7f0eb", "--quiet:#8da097", "--rule:#24332f", "--active:#172b24",
    "--amber:#f3c96b", "--stale:#d4a34a", "--blue:#7cc0ff", "--green:#34d399", "--grid-line:#1a2623", "--grid-dot:#283a35",
    "--warn-bg:#221c10", "--warn-rule:#5e471b", "--hover:#182420"]) assert.ok(dark.includes(pair), pair);
  const darkMap = map.match(/:root\[data-theme="dark"\] \.office-board \{([^}]*)\}/)[1];
  for (const pair of ["--neon:#d49a2a", "--neon-hi:#f5b841", "--claude:#2d8a64", "--claude-hi:#34d399", "--codex:#4b7da8", "--codex-hi:#60a5fa", "--halo:.24"]) assert.ok(darkMap.includes(pair), pair);
  // Outside the token blocks (and the fixed connection lamps), no rule carries a literal colour.
  const rules = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/[^{}]*\{[^{}]*--[a-z-]+:[^{}]*\}/g, "").replace(/\.board-connection\[[^}]*\}/g, "");
  for (const css of [board, map]) assert.doesNotMatch(rules(css), /#[0-9a-f]{3,6}\b/i);
  for (const css of [board, map]) assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /purple|violet|#a855f7|#8b5cf6|#ec4899/i);
});

// ---------- flow-map.ts ----------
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
  const doc = { createElement: (tag) => make(tag), createElementNS: (ns, tag) => make(tag, ns), createTextNode: (text) => ({ nodeType: 3, textContent: String(text), parent: null }) };
  const find = (pred, root) => { const out = []; const walk = (n) => { if (pred(n)) out.push(n); for (const kid of n.children ?? []) walk(kid); }; walk(root); return out; };
  return { doc, created, find };
}
const LIVE = { hoc: running("claude"), izu: running("codex") };

test("flow map: every link has a halo path with the trace's own geometry, under the trace, with no blur filter", () => {
  const { doc, created, find } = fakeDom();
  const map = createFlowMap(() => {}, doc);
  const groups = find((n) => n.attrs?.class === "flow-link", map.root);
  assert.equal(groups.length, 20);
  for (const group of groups) {
    const classes = group.children.map((kid) => kid.attrs.class);
    assert.deepEqual(classes.slice(0, 3), ["flow-bed", "flow-halo", "flow-trace"]);
    assert.equal(group.children[1].attrs.d, group.children[2].attrs.d);
  }
  assert.equal(created.some((n) => /filter|feGaussianBlur/i.test(n.tag)), false);
  const css = readFileSync(new URL("../src/flow-map.css", import.meta.url), "utf8");
  assert.match(css, /\.flow-halo \{[^}]*stroke-width:7;[^}]*stroke-linecap:round/);
  assert.doesNotMatch(css + readFileSync(new URL("../src/flow-map.ts", import.meta.url), "utf8"), /feGaussianBlur|filter\s*:|blur\(/);
  assert.match(css, /--halo:\.15/);
});

test("flow map: a running link on connected data carries a 3-bead tapered comet; stale and reduced motion carry none", () => {
  const { doc, find } = fakeDom();
  const query = { matches: false, listeners: [], addEventListener(type, fn) { if (type === "change") this.listeners.push(fn); } };
  doc.defaultView = { matchMedia: () => query };
  const map = createFlowMap(() => {}, doc);
  const group = (id) => find((n) => n.attrs?.class === "flow-link" && n.attrs["data-from"] + "-" + n.attrs["data-to"] === id, map.root)[0];
  const motion = () => find((n) => n.tag === "animateMotion" || n.attrs?.class === "flow-pulse" || n.attrs?.class === "flow-bead", map.root);

  map.render("connected", snap(LIVE), NOW, "hoc");
  const beads = find((n) => n.attrs?.class === "flow-bead", group("claude-hoc"));
  assert.deepEqual(beads.map((b) => [Number(b.attrs.r), Number(b.attrs.opacity)]), [[3.4, 1], [2.5, 0.58], [1.7, 0.26]]);
  const anim = beads.map((b) => b.children[0]);
  assert.deepEqual(anim.map((a) => a.attrs.begin), ["0s", "0.06s", "0.12s"]);
  assert.ok(anim.every((a) => a.tag === "animateMotion" && a.attrs.dur === anim[0].attrs.dur && a.children[0].attrs.href === "#flow-path-claude-hoc"));
  assert.deepEqual(COMET.map((b) => b.lag), ["0s", "0.06s", "0.12s"]);
  assert.equal(find((n) => n.attrs?.class === "flow-bead", group("claude-ocr")).length, 0, "quiet links carry none");
  map.render("connected", snap(LIVE), NOW + 3000, "hoc");
  assert.equal(find((n) => n.attrs?.class === "flow-bead", group("claude-hoc")).length, 3, "a poll never duplicates beads");

  for (const connection of ["stale", "unavailable"]) {
    map.render(connection, snap(LIVE), NOW, "hoc");
    assert.equal(motion().length, 0, connection + ": no comet, no animateMotion");
  }
  map.render("connected", snap(LIVE), NOW, "hoc");
  assert.ok(motion().length > 0);
  for (const fn of query.listeners) fn({ matches: true });
  assert.equal(motion().length, 0, "reduced motion removes every bead at once");
  map.render("connected", snap(LIVE), NOW + 3000, "hoc");
  assert.equal(motion().length, 0, "and later polls create none");
});

test("flow map: stopMotion removes every comet while hidden and keeps them off until the next render", () => {
  const { doc, find } = fakeDom();
  const query = { matches: false, listeners: [], addEventListener(type, fn) { if (type === "change") this.listeners.push(fn); } };
  doc.defaultView = { matchMedia: () => query };
  const map = createFlowMap(() => {}, doc);
  const motion = () => find((n) => n.tag === "animateMotion" || n.attrs?.class === "flow-pulse", map.root);
  map.render("connected", snap(LIVE), NOW, "hoc");
  assert.ok(motion().length > 0);
  map.stopMotion();
  assert.equal(motion().length, 0, "leaving the map (or stale data while hidden) removes every animateMotion");
  for (const fn of query.listeners) fn({ matches: false });
  assert.equal(motion().length, 0, "a motion-preference change while hidden creates none");
  map.render("connected", snap(LIVE), NOW + 3000, "hoc");
  assert.ok(motion().length > 0, "back on the map with connected data: comets return");
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(source, /if \(view === "map"\) flowMap\.render\(.*\);\r?\n  else flowMap\.stopMotion\(\);/);
});

test("theme: dark completed text keeps >= 4.5:1 on paper and surface, even faded for stale data", () => {
  const board = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  const dark = board.match(/:root\[data-theme="dark"\] body\.office-board \{([^}]*)\}/)[1];
  const token = (name) => dark.match(new RegExp(`--${name}:(#[0-9a-f]{6})`))[1];
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const fade = Number(board.match(/:root\[data-theme="dark"\] main\[data-connection="stale"\] \.board-latest, :root\[data-theme="dark"\] main\[data-connection="stale"\] \.board-detail-body \{ opacity:([.\d]+); \}/)[1]);
  assert.ok(fade >= 0.9, "dark stale fade " + fade);
  assert.equal(token("blue"), "#7cc0ff");
  for (const bg of [token("paper"), token("surface"), token("active")]) {
    const back = rgb(bg);
    const faded = rgb(token("blue")).map((v, i) => v * fade + back[i] * (1 - fade));
    assert.ok(ratio(faded, back) >= 4.5, `completed on ${bg}: ${ratio(faded, back).toFixed(2)}`);
    assert.ok(ratio(rgb(token("blue")), back) > 5, bg);
  }
});

test("flow map: running nodes have a fixed halo ring; hover spotlights connected traces and dims the rest by attribute only", () => {
  const { doc, find } = fakeDom();
  const changes = [];
  const map = createFlowMap(() => {}, doc, (demo) => changes.push(demo));
  map.render("connected", snap(LIVE), NOW, "hoc");
  const svg = find((n) => n.tag === "svg", map.root)[0];
  const node = (id) => find((n) => n.attrs?.class === "flow-node" && n.attrs["data-id"] === id, svg)[0];
  const group = (id) => find((n) => n.attrs?.class === "flow-link" && n.attrs["data-from"] + "-" + n.attrs["data-to"] === id, svg)[0];
  for (const id of ["neon", "claude", "codex", "hoc", "izu"]) {
    const [halo, box] = node(id).children;
    assert.equal(halo.attrs.class, "flow-node-halo");
    assert.equal(box.attrs.class, "flow-node-box");
    assert.equal(Number(halo.attrs.width), Number(box.attrs.width) + 8, "the ring is always there, so the box never grows");
  }
  const before = JSON.stringify(find((n) => n.attrs?.class === "flow-node", svg).map((n) => n.children.map((kid) => [kid.attrs.x, kid.attrs.y, kid.attrs.width, kid.attrs.height])));
  node("izu").listeners.pointerenter();
  assert.equal(svg.attrs["data-focus"], "izu");
  assert.equal(group("codex-izu").attrs["data-lit"], "true");
  assert.equal(group("claude-hoc").attrs["data-lit"], undefined);
  const after = JSON.stringify(find((n) => n.attrs?.class === "flow-node", svg).map((n) => n.children.map((kid) => [kid.attrs.x, kid.attrs.y, kid.attrs.width, kid.attrs.height])));
  assert.equal(after, before, "hover changes no geometry");
  node("izu").listeners.pointerleave();
  assert.equal(svg.attrs["data-focus"], undefined);
  node("claude").listeners.focus();
  assert.equal(svg.attrs["data-focus"], "claude", "keyboard focus spotlights too");
  node("claude").listeners.blur();
  node("codex").listeners.click();
  node("hoc").listeners.pointerenter();
  assert.equal(svg.attrs["data-focus"], "hoc", "hover wins while it lasts");
  node("hoc").listeners.pointerleave();
  assert.equal(svg.attrs["data-focus"], "codex", "then the clicked agent focus returns");

  const css = readFileSync(new URL("../src/flow-map.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.flow-svg\[data-focus\] \.flow-link \{ opacity:\.14; \}/);
  assert.match(css, /@keyframes flow-halo \{ 50% \{ opacity:[.\d]+; \} \}/);
  assert.doesNotMatch(css, /scale\(/);

  const demo = find((n) => n.attrs?.class === "flow-demo", map.root)[0];
  assert.equal(map.demo, false);
  demo.listeners.click();
  assert.equal(map.demo, true);
  demo.listeners.click();
  assert.deepEqual(changes, [true, false], "the page hears every preview toggle");
});

test("board page: events, gate pill and copy actions render through textContent, with no new stored state", () => {
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.equal(source.match(/\.innerHTML\s*=/g).length, 1, "still only the static shell");
  const events = source.slice(source.indexOf("function paintEvents"), source.indexOf("// One page, two layouts"));
  assert.match(events, /el\("span", \{ class: "board-event-text", text: row\.text \}\)/);
  assert.doesNotMatch(events, /innerHTML|insertAdjacentHTML/);
  assert.match(source, /setText\(gatesPill,/);
  assert.match(source, /navigator\.clipboard\.writeText\(text\)/);
  assert.match(source, /Chưa ghi nhận chuyển trạng thái mới trong phiên này\./);
  assert.match(source, /Copy lệnh mở phiên/);
  assert.match(source, /Copy đường dẫn/);
  assert.match(source, /data-theme-choice="light" aria-pressed="true">Sáng</);
  assert.match(source, /data-theme-choice="dark" aria-pressed="false">Tối</);
  const feed = readFileSync(new URL("../src/event-feed.ts", import.meta.url), "utf8");
  for (const sink of ["localStorage", "sessionStorage", "fetch(", "document", "innerHTML"]) assert.equal(feed.includes(sink), false, sink);
  const actions = readFileSync(new URL("../src/project-actions.ts", import.meta.url), "utf8");
  for (const sink of ["localStorage", "fetch(", "document.", "innerHTML", "navigator"]) assert.equal(actions.includes(sink), false, sink);
});
