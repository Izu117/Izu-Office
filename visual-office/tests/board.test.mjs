import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { rooms, watchKeys } from "../src/office-rooms.ts";
import { SESSION_EVENTS_MAX, boardRooms, boardTelemetry, boardView, createSessionTelemetry, matchesProject, projectDetail, projectStats, rememberEvents } from "../src/board-model.ts";
import { createEventFeed } from "../src/event-feed.ts";
import { flowMapModel } from "../src/flow-map-model.ts";
import { isEditableTarget, resolveShortcut } from "../src/shortcuts.ts";
import { handoffStatus, stateLine } from "../src/studio-live.ts";
import { createWatchFeed } from "../src/watch-feed.ts";

const room = (id) => rooms.find((item) => item.id === id);
const NOW = Date.parse("2026-11-19T07:40:00Z");
const payload = (patch = {}) => {
  const projects = Object.fromEntries(watchKeys.map((id) => [id, { claude: { active: false }, agents: [], delegations: [] }]));
  for (const [id, change] of Object.entries(patch)) Object.assign(projects[id], change);
  return { observedAt: "2026-11-19T07:39:55Z", projects };
};
const snap = (patch) => officeSnapshot(payload(patch), NOW);
const handoff = (over = {}) => ({ caller: "claude", cli: "OpenCode CLI", mode: "background", launchedAt: "2026-11-19T07:32:00Z", live: false, outcome: "completed", reportDelivery: "unverified", ...over });
const running = { agents: [{ state: "running" }] };
const neonDispatch = (over = {}) => ({ target: "claude", label: "Giao việc Claude", live: true, launchedAt: "2026-11-19T07:33:00Z", ...over });
const liveRoles = (dispatch = neonDispatch()) => ({
  neon: { active: true, focus: "Đang kiểm chứng", dispatch },
  claude: { active: true, workers: 0, model: "claude-sonnet-5-5", activity: "Đang chạy lệnh" },
  codex: { active: false, workers: 0 },
});

test("the board lists the six watched projects and never the unassigned workshop", () => {
  const six = ["hoc", "cotk", "davinci", "auto", "ocr", "izu"];
  assert.deepEqual(boardRooms().map((item) => item.id), six);
  const view = boardView("connected", snap({}), NOW);
  assert.deepEqual(view.projects.map((item) => item.id), six);
  assert.deepEqual(view.projects.map((item) => item.name), ["Hốc List", "COTK", "Davinci-Edit", "Auto Bot", "OCR", "Izu Office"]);
  assert.equal(view.projects.some((item) => item.name === room("unassigned").name), false);
  assert.equal(projectDetail(room("unassigned"), "connected", snap({}), NOW), null, "the workshop has no detail");
});

test("two active projects: each shows its own counts through the existing state line", () => {
  const live = snap({ hoc: { agents: [{ state: "running" }, { state: "running" }], delegations: [{ state: "running" }] }, auto: { delegations: [{ state: "running" }] } });
  const view = boardView("connected", live, NOW);
  assert.deepEqual(view.active.map((item) => item.id), ["hoc", "auto"]);
  assert.equal(view.activeSummary, "2 dự án đang chạy");
  assert.equal(view.active[0].label, stateLine(room("hoc"), "connected", live), "same wording as the shared state line");
  assert.equal(view.active[0].label, "2 agent con · 1 giao việc đang chạy");
  assert.equal(view.active[1].label, "1 giao việc đang chạy");
  assert.doesNotMatch(view.active[1].label, /agent/i, "a delegation-only run is never called a worker");
  assert.equal(view.projects.find((item) => item.id === "cotk").tone, "quiet");
  assert.equal(view.activeEmpty, null);
});

test("the board and detail show live roles, the Neon handoff, and its additional delegation count", () => {
  const snapshot = snap({ izu: { roles: liveRoles() } });
  const view = boardView("connected", snapshot, NOW);
  const detail = projectDetail(room("izu"), "connected", snapshot, NOW);
  assert.deepEqual(view.active.map(({ id, label }) => [id, label]), [["izu", "Neon · Sonnet đang chạy"]]);
  assert.equal(detail.label, view.active[0].label);
  assert.equal(detail.tone, "running");
  assert.deepEqual(detail.rows[0], ["Agent đang chạy", "Neon (Đang kiểm chứng) · Sonnet (Đang chạy lệnh)"]);
  assert.deepEqual(view.handoffs, [{ id: "izu", name: "Izu Office", route: "Neon → Claude", launched: "14:33", status: "Đang chạy", tone: "running" }]);
  assert.deepEqual(detail.handoff, view.handoffs[0]);
  assert.equal(Object.fromEntries(detail.rows)["Giao việc đang chạy"], "1");

  for (const [patch, expected] of [
    [{ partial: ["transcripts"] }, "Ít nhất 1"],
    [{ delegations: [{ state: "running" }] }, "2"],
    [{ delegations: [{ state: "running" }], partial: ["transcripts"] }, "Ít nhất 2"],
  ]) {
    const detail = projectDetail(room("izu"), "connected", snap({ izu: { ...patch, roles: liveRoles() } }), NOW);
    assert.equal(Object.fromEntries(detail.rows)["Giao việc đang chạy"], expected);
  }
});

test("inactive connections keep role activity unconfirmed and label the Neon count as last observed", () => {
  const snapshot = snap({ izu: { roles: liveRoles() } });
  for (const connection of ["stale", "unavailable", "connecting"]) {
    const view = boardView(connection, snapshot, NOW);
    const detail = projectDetail(room("izu"), connection, snapshot, NOW);
    assert.deepEqual(view.active, []);
    assert.equal(detail.tone, "unknown");
    assert.equal(Object.hasOwn(Object.fromEntries(detail.rows), "Agent đang chạy"), false);
    assert.equal(view.handoffs[0].status, "Chưa rõ trạng thái hiện tại");
    assert.equal(view.handoffs[0].tone, "unknown");
    assert.deepEqual(detail.handoff, view.handoffs[0]);
    assert.equal(Object.fromEntries(detail.rows)["Giao việc đang chạy"], "Chưa rõ (lần đọc cuối: 1)");
  }
});

test("a live or newer Neon dispatch can take precedence over the latest Claude handoff", () => {
  const older = "2026-11-19T07:31:00Z";
  const tied = "2026-11-19T07:32:00Z";
  const legacyLive = handoff({ live: true, outcome: "pending" });
  for (const [dispatch, lastDelegation, route, tone] of [
    [neonDispatch({ launchedAt: older }), handoff(), "Neon → Claude", "running"],
    [neonDispatch({ launchedAt: older }), legacyLive, "Claude → OpenCode CLI", "running"],
    [neonDispatch({ launchedAt: tied }), legacyLive, "Claude → OpenCode CLI", "running"],
    [neonDispatch({ target: "codex", label: "Giao việc Codex", live: false }), legacyLive, "Neon → Codex", "completed"],
  ]) {
    const snapshot = snap({ izu: { roles: liveRoles(dispatch), lastDelegation } });
    const [row, ...rest] = boardView("connected", snapshot, NOW).handoffs;
    assert.deepEqual(rest, []);
    assert.equal(row.route, route);
    assert.equal(row.tone, tone);
    const detail = projectDetail(room("izu"), "connected", snapshot, NOW);
    assert.deepEqual(detail.handoff, row);
    if (tone === "completed") {
      assert.equal(row.status, "Đã giao việc");
      assert.equal(Object.fromEntries(detail.rows)["Giao việc đang chạy"], "0");
    }
  }
});

test("detail lists core roles before validated extras and resolves dynamic handoff names", () => {
  const extra = { id: "reviewer", name: "Independent Reviewer", short: "Reviewer", role: "Audit", active: true, activity: "Đang audit" };
  const dispatch = neonDispatch({ target: "reviewer", label: "Giao việc Review", launchedAt: undefined });
  const roles = {
    neon: { active: true, focus: "<raw focus>", dispatch },
    claude: { active: true, workers: 0, activity: "<raw activity>" },
    codex: { active: true, workers: 0 },
    extras: [extra, { ...extra, id: "inactive", short: "Inactive", active: false }],
  };
  const detail = (roles) => projectDetail(room("izu"), "connected", snap({ izu: { roles } }), NOW);
  assert.deepEqual(detail(roles).rows[0], ["Agent đang chạy", "Neon · Claude · Codex · Reviewer (Đang audit)"]);
  assert.equal(detail(roles).handoff.route, "Neon → Independent Reviewer");
  assert.equal(detail(roles).handoff.launched, "—");
  assert.equal(detail({ ...roles, extras: [] }).handoff.route, "Neon → Review");
});

test("at most one latest handoff per project, with the shared status wording", () => {
  const live = snap({
    cotk: { lastDelegation: handoff({ cli: "Antigravity CLI", launchedAt: "2026-11-19T06:10:00Z" }) },
    hoc: { lastDelegation: handoff({ live: true, outcome: "pending" }) },
    auto: { lastDelegation: handoff({ cli: "Codex CLI", outcome: "failed" }) },
  });
  const view = boardView("connected", live, NOW);
  assert.deepEqual(view.handoffs.map((item) => item.id), ["hoc", "cotk", "auto"], "one row each");
  const byId = Object.fromEntries(view.handoffs.map((item) => [item.id, item]));
  assert.equal(byId.cotk.route, "Claude → Antigravity CLI");
  assert.equal(byId.cotk.status, "Đã báo hoàn tất");
  assert.equal(byId.cotk.tone, "completed");
  assert.equal(byId.hoc.status, "Đang chạy");
  assert.equal(byId.hoc.tone, "running");
  assert.equal(byId.auto.status, "Đã báo thất bại");
  assert.equal(byId.auto.tone, "failed");
  assert.match(byId.hoc.launched, /^\d{2}:\d{2}$/, "launch time in the viewer's GMT+7 format");
  for (const item of view.handoffs) {
    assert.equal(item.status, handoffStatus(live.desks[item.id].lastDelegation, "connected"), "the row uses the shared status wording");
  }
  const dropped = boardView("connected", snap({ hoc: { lastDelegation: { caller: "claude", cli: "x", mode: "background", launchedAt: "never", outcome: "completed" } } }), NOW);
  assert.deepEqual(dropped.handoffs, [], "a malformed summary is dropped, never invents a row");
});

test("selection is independent: it is not an input to the lists, and a detail never carries another project's data", () => {
  const live = snap({
    hoc: { ...running, lastDelegation: handoff({ cli: "OpenCode CLI" }) },
    cotk: { lastDelegation: handoff({ cli: "Antigravity CLI", outcome: "failed" }) },
  });
  assert.equal(boardView.length <= 4, true, "signature: connection, snapshot, now, optional list; no selected room");
  const before = JSON.stringify(boardView("connected", live, NOW));
  const hoc = projectDetail(room("hoc"), "connected", live, NOW);
  const cotk = projectDetail(room("cotk"), "connected", live, NOW);
  assert.equal(JSON.stringify(boardView("connected", live, NOW)), before, "reading a detail changes nothing global");
  assert.equal(hoc.handoff.route, "Claude → OpenCode CLI");
  assert.equal(cotk.handoff.route, "Claude → Antigravity CLI");
  assert.equal(cotk.handoff.status, "Đã báo thất bại");
  assert.doesNotMatch(JSON.stringify(cotk), /OpenCode/, "COTK never shows Hốc List's handoff");
  assert.doesNotMatch(JSON.stringify(hoc), /Antigravity/, "Hốc List never shows COTK's handoff");
  assert.deepEqual(hoc.rows.find(([term]) => term === "Agent con đang chạy"), ["Agent con đang chạy", "1"]);
  assert.deepEqual(cotk.rows.find(([term]) => term === "Agent con đang chạy"), ["Agent con đang chạy", "0"]);
  const none = projectDetail(room("auto"), "connected", live, NOW);
  assert.equal(none.handoff, null);
  assert.deepEqual(none.rows[0], ["Giao việc gần nhất", "Chưa có"], "a project with no handoff says so, and borrows none");
});

test("empty, partial, stale and unavailable states never claim live activity", () => {
  const empty = boardView("connected", snap({}), NOW);
  assert.deepEqual([empty.active, empty.handoffs], [[], []]);
  assert.equal(empty.notice, null);
  assert.equal(empty.activeSummary, "Không có dự án đang chạy");
  assert.equal(empty.activeEmpty, "Không có dự án nào đang chạy");
  assert.equal(empty.handoffEmpty, "Chưa có lượt giao việc nào");

  const partial = boardView("connected", snap({ hoc: { agents: [], partial: ["agents"] } }), NOW);
  assert.equal(partial.projects.find((item) => item.id === "hoc").label, "Chưa đọc đủ dữ liệu");
  assert.equal(partial.projects.find((item) => item.id === "hoc").tone, "unknown", "not quiet");
  assert.match(partial.notice, /chưa đọc đủ/);
  assert.match(partial.activeEmpty, /chưa đọc đủ/);

  const live = snap({ hoc: { ...running, lastDelegation: handoff({ live: true, outcome: "pending" }) }, auto: running });
  assert.equal(boardView("connected", live, NOW).active.length, 2);
  const stale = boardView("stale", live, NOW);
  assert.deepEqual(stale.active, [], "no live claim on stale data");
  assert.equal(stale.projects.every((item) => item.tone !== "running"), true);
  assert.equal(stale.activeSummary, "Chưa xác nhận");
  assert.match(stale.notice, /Dữ liệu đã cũ/);
  assert.equal(stale.handoffs[0].status, "Chưa rõ trạng thái hiện tại");
  assert.equal(stale.handoffs[0].tone, "unknown");
  assert.match(stale.sync, /^Đồng bộ lúc /, "the last read stays labeled");
  assert.equal(projectDetail(room("hoc"), "stale", live, NOW).tone, "unknown");

  for (const connection of ["unavailable", "connecting"]) {
    const none = boardView(connection, null, NOW);
    assert.deepEqual([none.active, none.handoffs], [[], []]);
    assert.equal(none.activeSummary, "Chưa xác nhận");
    assert.equal(none.handoffEmpty, "Chưa nhận dữ liệu");
    assert.equal(none.sync, "Chưa nhận dữ liệu.");
  }
  assert.equal(boardView("unavailable", null, NOW).activeEmpty, "Không đọc được dữ liệu");
});

test("a recent desk with an incomplete source is not asserted as zero activity", () => {
  // Recent (Claude wrote lately) + agents source failed + no worker seen: the desk state is "recent", not "partial".
  const recentPartial = snap({ hoc: { claude: { active: true, lastActivity: "2026-11-19T07:39:00Z" }, agents: [], partial: ["agents"] } });
  assert.equal(recentPartial.desks.hoc.state, "recent");
  const view = boardView("connected", recentPartial, NOW);
  assert.match(view.notice, /chưa đọc đủ/, "the notice follows the partial flag, not the desk state");
  assert.equal(view.activeSummary, "Chưa thấy dự án đang chạy");
  assert.match(view.activeEmpty, /^Chưa thấy dự án đang chạy/);
  assert.deepEqual(view.active, []);
  assert.equal(view.projects.find((item) => item.id === "hoc").label, "Hoạt động gần đây", "verified activity stays visible");
  assert.equal(view.projects.find((item) => item.id === "hoc").tone, "recent");

  // A transcript source that is incomplete cannot prove "no handoff".
  const transcripts = boardView("connected", snap({ auto: { claude: { active: true }, partial: ["transcripts"] } }), NOW);
  assert.equal(transcripts.handoffEmpty, "Chưa ghi nhận lượt giao việc");
  assert.equal(boardView("connected", snap({ hoc: { partial: ["agents"] } }), NOW).handoffEmpty, "Chưa có lượt giao việc nào", "an agents-only failure says nothing about handoffs");
  const visible = boardView("connected", snap({ auto: { partial: ["transcripts"] }, cotk: { lastDelegation: handoff() } }), NOW);
  assert.equal(visible.handoffEmpty, null, "a visible handoff is kept");
  assert.equal(visible.handoffs.length, 1);
});

test("a running desk with an incomplete source keeps its live card and shows the notice", () => {
  const live = snap({ hoc: { agents: [{ state: "running" }], delegations: [], partial: ["transcripts"] } });
  assert.equal(live.desks.hoc.state, "running");
  const view = boardView("connected", live, NOW);
  assert.deepEqual(view.active.map((item) => item.id), ["hoc"], "verified activity stays");
  assert.equal(view.activeSummary, "1 dự án đang chạy");
  assert.equal(view.active[0].label, "1 agent con đang chạy");
  assert.equal(view.projects.find((item) => item.id === "hoc").tone, "running");
  assert.match(view.notice, /chưa đọc đủ/);
  assert.equal(view.activeEmpty, null);
  assert.equal(view.handoffEmpty, "Chưa ghi nhận lượt giao việc");
  assert.equal(boardView("stale", live, NOW).notice.startsWith("Dữ liệu đã cũ"), true, "stale still wins over partial");
});

test("fixture sequence through the real feed: two active, a completed handoff, then stale", async () => {
  const bodies = [
    payload({ hoc: running, auto: { delegations: [{ state: "running" }] }, cotk: { lastDelegation: handoff() } }),
    new Error("down"),
  ];
  let changes = 0; const timers = [];
  const feed = createWatchFeed(() => { changes += 1; }, {
    fetchImpl: async () => { const next = bodies.shift(); if (next instanceof Error) throw next; return { ok: true, status: 200, json: async () => next }; },
    now: () => NOW, doc: { hidden: false, addEventListener() {} }, every: (run) => timers.push(run),
  });
  feed.start(); await new Promise((resolve) => setTimeout(resolve, 5));
  const live = boardView(feed.connection, feed.snapshot, NOW);
  assert.equal(feed.connection, "connected");
  assert.deepEqual(live.active.map((item) => item.id), ["hoc", "auto"]);
  assert.equal(live.handoffs[0].name, "COTK");
  assert.equal(live.handoffs[0].status, "Đã báo hoàn tất");
  timers[0](); await new Promise((resolve) => setTimeout(resolve, 5));
  const stale = boardView(feed.connection, feed.snapshot, NOW);
  assert.equal(feed.connection, "stale");
  assert.deepEqual(stale.active, []);
  assert.equal(stale.handoffs[0].status, "Đã báo hoàn tất", "a settled outcome stays as last observed");
});

const note = (over = {}) => ({ status: "Đang làm", updatedAt: "2026-11-19", summary: ["Tóm tắt"], gates: ["Cổng A"], nextSteps: ["Bước 1"], ...over });

test("Shared Brain notes flow watcher payload → snapshot → detail, each project only its own, a malformed one dropped alone", () => {
  const live = snap({
    hoc: { sharedBrain: note({ status: "<b>Hốc</b> & <script>x</script>", gates: ["[link](http://x) <i>raw</i>"] }) },
    cotk: { sharedBrain: note({ gates: "junk" }) },
    auto: { sharedBrain: note({ updatedAt: "yesterday" }) },
    ocr: { sharedBrain: note({ status: null, updatedAt: null, summary: [], gates: null, nextSteps: null }) },
    izu: { sharedBrain: note({ status: "Router only", updatedAt: null, summary: [], gates: null, nextSteps: null }) },
  });
  assert.ok(live, "a malformed note never invalidates the snapshot");
  const hoc = projectDetail(room("hoc"), "connected", live, NOW).brain;
  assert.equal(hoc.status, "<b>Hốc</b> & <script>x</script>", "markup stays plain text, unparsed");
  assert.deepEqual(hoc.gates, ["[link](http://x) <i>raw</i>"]);
  assert.equal(hoc.updated, "19/11/2026");
  for (const id of ["cotk", "auto", "ocr"]) assert.equal(projectDetail(room(id), "connected", live, NOW).brain, null, id + " has no valid note");
  assert.equal(projectDetail(room("davinci"), "connected", live, NOW).brain, null);
  const izu = projectDetail(room("izu"), "connected", live, NOW).brain;
  assert.deepEqual(izu, { status: "Router only", updated: null, gates: null, nextSteps: null }, "no handoff: lists unknown, router status kept");
  assert.deepEqual(projectDetail(room("hoc"), "connected", snap({ hoc: { sharedBrain: note({ gates: [] }) } }), NOW).brain.gates, [], "a verified empty list stays []");
  assert.doesNotMatch(JSON.stringify(projectDetail(room("izu"), "connected", live, NOW)), /Hốc|Cổng A/, "Izu Office never shows Hốc List's note");
  assert.equal(JSON.stringify(boardView("connected", live, NOW)).includes("Cổng A"), false, "notes never reach the global lists");
});

test("poll-time updates: the selected project's detail follows its own rows as they change or disappear", async () => {
  const bodies = [
    payload({ hoc: { ...running, lastDelegation: handoff(), sharedBrain: note() }, cotk: { sharedBrain: note({ status: "COTK" }) } }),
    payload({ hoc: { sharedBrain: note({ status: "Đã xong", gates: [] }) }, cotk: { sharedBrain: note({ status: "COTK" }) } }),
    payload({ cotk: { sharedBrain: note({ status: "COTK" }) } }),
  ];
  const timers = [];
  const feed = createWatchFeed(() => {}, {
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => bodies.shift() }),
    now: () => NOW, doc: { hidden: false, addEventListener() {} }, every: (run) => timers.push(run),
  });
  const detail = () => projectDetail(room("hoc"), feed.connection, feed.snapshot, NOW);
  feed.start(); await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(detail().handoff.route, "Claude → OpenCode CLI");
  assert.deepEqual(detail().brain.gates, ["Cổng A"]);
  timers[0](); await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(detail().id, "hoc", "the selection survives the poll");
  assert.equal(detail().handoff, null, "a vanished row is not kept from the previous poll");
  assert.deepEqual([detail().brain.status, detail().brain.gates], ["Đã xong", []]);
  timers[0](); await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(detail().brain, null, "a vanished note is not carried over");
  assert.equal(projectDetail(room("cotk"), feed.connection, feed.snapshot, NOW).brain.status, "COTK");
});

test("the board is the only view, read-only, one poller, and the pulse respects reduced motion", () => {
  const entry = readFileSync(new URL("../src/entry.ts", import.meta.url), "utf8");
  assert.match(entry, /routeFor\(location\.search\)\.page === "runner"[\s\S]*import\("\.\/runner-page"\)[\s\S]*import\("\.\/office-board"\)/);
  assert.doesNotMatch(entry, /office-2d|office-studio/, "no retired view is routed");

  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  for (const bad of ["__proto", "/@fs/", "simulat", "fixture", "setInterval", "fetch(", "method:", "POST", "innerHTML +=", "localStorage"]) assert.equal(source.includes(bad), false, bad);
  assert.equal(source.match(/createWatchFeed\(/g).length, 1);
  assert.equal(source.match(/\.innerHTML\s*=/g).length, 1, "only the static shell uses innerHTML; payload text goes through textContent");

  const header = source.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0];
  assert.ok(header, "the board has a header");
  assert.doesNotMatch(header, /<a\b[^>]*href=["'][^"']*[?&]scene=(?:2d|v1|v2|studio)\b/, "the header links to no retired view");
  assert.doesNotMatch(header, /Văn phòng 2D|Mở Studio/);
  assert.match(source, /mountLegacyNotice\(main, routeFor\(location\.search\)\.legacy/, "the notice is mounted once at load");
  const paint = source.slice(source.indexOf("function paintView"), source.indexOf("function paintDetail"));
  assert.doesNotMatch(paint, /legacy|Notice\(/i, "a poll never touches the legacy notice");
  assert.match(source, /focused[\s\S]*\.focus\(\{ preventScroll: true \}\)/, "a rebuilt table gives focus back to the same project");

  const css = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  const animations = [...css.matchAll(/animation\s*:/g)];
  assert.equal(animations.length, 1, "one animation: the pulse");
  const guarded = css.match(/@media \(prefers-reduced-motion: no-preference\)\s*\{[^}]*animation\s*:[^}]*\}/);
  assert.ok(guarded, "the pulse is declared only where motion is allowed");
  assert.equal(css.includes("transition"), false);
});

const openIde = (...ids) => ({ open: true, ides: ids.map((id) => ({ id, name: { cursor: "Cursor", vscode: "VS Code" }[id], label: "Đang mở IDE" })) });
const cursorLane = { id: "cursor", kind: "ide", provider: "cursor", name: "Cursor · Agent", short: "Cursor", role: "IDE Agent",
  status: "running", active: true, activity: "Đang sửa mã", startedAt: "2026-11-19T07:39:00Z", lastActivity: "2026-11-19T07:39:50Z" };

test("an open IDE on a quiet project is shown as presence only, never as running", () => {
  const snapshot = snap({ izu: { ide: openIde("cursor", "vscode") } });
  const view = boardView("connected", snapshot, NOW);
  const izu = view.projects.find((item) => item.id === "izu");
  assert.equal(izu.ideLabel, "Mở IDE · Cursor, VS Code");
  assert.equal(izu.tone, "quiet");
  assert.deepEqual(view.active, []);
  assert.equal(view.activeSummary, "Không có dự án đang chạy");
  assert.deepEqual({ ...view, projects: view.projects.map(({ ideLabel, ...rest }) => rest) }, boardView("connected", snap({}), NOW), "nothing else changes");
  const detail = projectDetail(room("izu"), "connected", snapshot, NOW);
  assert.equal(Object.fromEntries(detail.rows)["IDE đang mở"], "Cursor · VS Code");
  assert.equal(detail.tone, "quiet");
  assert.equal(Object.hasOwn(Object.fromEntries(detail.rows), "Agent đang chạy"), false);
  assert.equal(view.projects.filter((item) => "ideLabel" in item).length, 1, "no other project borrows it");
});

test("data that is not current hides the open IDE", () => {
  const snapshot = snap({ izu: { ide: openIde("cursor") } });
  for (const connection of ["stale", "unavailable", "connecting"]) {
    assert.equal(boardView(connection, snapshot, NOW).projects.some((item) => "ideLabel" in item), false, connection);
    assert.equal(projectDetail(room("izu"), connection, snapshot, NOW).rows.some(([term]) => term === "IDE đang mở"), false, connection);
  }
});

test("a running Cursor lane makes the project active on the board", () => {
  const view = boardView("connected", snap({ izu: { lanes: [cursorLane], ide: openIde("cursor") } }), NOW);
  assert.deepEqual(view.active.map(({ id, label }) => [id, label]), [["izu", "Cursor đang chạy"]]);
  assert.equal(view.projects.find((item) => item.id === "izu").tone, "running");
});

test("the IDE pill is static, neutral and written as text", () => {
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(source, /setText\(ide, project\.ideLabel \?\? ""\)/);
  const css = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  const rules = css.match(/\.board-ide-pill[^{]*\{[^}]*\}/g);
  assert.ok(rules.some((rule) => /\[hidden\][^{]*\{ display:none; \}/.test(rule)));
  assert.doesNotMatch(rules.join(""), /green|amber|shadow|animation/);
});

const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString();
const timedRoles = (claudeSeconds, codexSeconds) => ({
  neon: { active: false },
  claude: { active: claudeSeconds !== undefined, workers: 0, model: "claude-sonnet-5-5", activity: "Đang sửa mã", ...(claudeSeconds !== undefined ? { startedAt: ago(claudeSeconds) } : {}) },
  codex: { active: codexSeconds !== undefined, workers: 0, ...(codexSeconds !== undefined ? { startedAt: ago(codexSeconds) } : {}) },
});
const event = (key, secondsAgo, over = {}) => ({ key, at: NOW - secondsAgo * 1000, projectId: "izu", text: "x", demo: false, ...over });
const finished = [
  event("claude-izu|run|0123456789ab|1", 30),
  event("codex-izu|stop", 90),
  event("izu|delegation|2026-11-19T07:30:00Z|completed", 200),
  event("izu|delegation|2026-11-19T07:31:00Z|completed", 90, { text: "Claude → Codex CLI · Izu Office · giao việc hoàn tất" }),
  event("izu|delegation|2026-11-19T07:32:00Z|failed", 300),
  event("claude-izu|start", 310),
  event("seed|claude-izu", 320, { seed: true }),
  event("demo|0", 40, { demo: true }),
  event("claude-hoc|stop", 50, { projectId: "hoc" }),
];

test("telemetry: counts running projects and lanes, and flags a run from exactly five minutes", () => {
  const snapshot = snap({ hoc: { roles: timedRoles(299) }, izu: { roles: timedRoles(60, 300) }, auto: running });
  const { kpis, activeCards } = boardTelemetry("connected", snapshot, NOW);
  assert.deepEqual(activeCards.map((card) => card.id), ["izu", "hoc", "auto"], "overdue first, then the longest run, then untimed");
  assert.deepEqual([...activeCards.map((card) => card.id)].sort(), boardView("connected", snapshot, NOW).active.map((item) => item.id).sort());
  assert.deepEqual([kpis.runningProjects, kpis.totalProjects, kpis.runningLanes, kpis.watchdogCount, kpis.overdueProjectId], [3, 6, 3, 1, "izu"]);
  assert.deepEqual(kpis.providerBreakdown, [{ hueKey: "claude", short: "Sonnet", count: 2 }, { hueKey: "codex", short: "Codex", count: 1 }]);
  const [izu, hoc, auto] = activeCards;
  assert.deepEqual([izu.maxElapsedMs, izu.watchdog, izu.watchdogPct], [300_000, true, 100]);
  assert.deepEqual(izu.lanes.map((lane) => [lane.short, lane.elapsedText, lane.watchdog]), [["Sonnet", "01:00", false], ["Codex", "05:00", true]]);
  assert.deepEqual([hoc.maxElapsedMs, hoc.watchdog, hoc.watchdogPct], [299_000, false, 100], "the rail may round up; only 300 s is overdue");
  assert.deepEqual(auto, { id: "auto", name: "Auto Bot", label: "1 agent con đang chạy", watchdog: false, watchdogPct: 0, lanes: [] }, "no role summary: no invented lane or timer");
  assert.equal(boardTelemetry("connected", snapshot, NOW + 1000).kpis.watchdogCount, 2);
});

test("telemetry: Neon runs are timed by the same watchdog rule as the flow map", () => {
  const roles = { ...timedRoles(), neon: { active: true, focus: "Đang kiểm chứng", startedAt: ago(400) } };
  const snapshot = snap({ izu: { roles } });
  assert.equal(boardTelemetry("connected", snapshot, NOW).activeCards[0].lanes[0].watchdog, true);
  assert.equal(flowMapModel("connected", snapshot, NOW).links.find((link) => link.id === "neon-izu").watchdog, true);
});

test("telemetry: data that is not current clears every live number, and keeps the session count", () => {
  const snapshot = snap({ izu: { roles: timedRoles(600, 600) } });
  for (const [connection, data] of [["stale", snapshot], ["unavailable", snapshot], ["connecting", snapshot], ["unavailable", null], ["connected", null]]) {
    const { kpis, activeCards } = boardTelemetry(connection, data, NOW, rooms, finished);
    assert.deepEqual(activeCards, [], connection);
    assert.deepEqual(kpis, { runningProjects: 0, totalProjects: 6, runningLanes: 0, watchdogCount: 0, overdueProjectId: null, sessionCompleted: 4, providerBreakdown: [] });
  }
});

test("session history: finishes from the real feed survive its short list, once each and never from the preview", () => {
  const feed = createEventFeed();
  let history = [];
  for (let i = 0; i < 24; i++) {
    const at = NOW + i * 3000;
    feed.observe("connected", officeSnapshot({ ...payload(i % 2 ? { izu: { roles: timedRoles(10) } } : { izu: { roles: timedRoles() } }), observedAt: new Date(at).toISOString() }, at));
    history = rememberEvents(history, feed.events());
  }
  const count = (events) => boardTelemetry("connected", null, NOW, rooms, events).kpis.sessionCompleted;
  assert.equal(count(history), 11, "every stop seen");
  assert.ok(count(feed.events()) < 11, "the listed feed alone forgets older finishes");
  assert.deepEqual(rememberEvents(history, feed.events()), history, "a repeated poll adds nothing");
  assert.deepEqual(rememberEvents([], [event("demo|0", 1, { demo: true })]), []);
  assert.equal(rememberEvents(history, [], 5).length, 5, "bounded");
});

test("session history: evicting a finish from the sparkline leaves both completion totals monotonic", () => {
  const session = createSessionTelemetry();
  const stop = event("codex-izu|stop", 600);
  const count = () => [
    boardTelemetry("stale", null, NOW, rooms, session).kpis.sessionCompleted,
    projectStats(room("izu"), "stale", null, NOW, session).sessionRuns,
  ];
  session.observe([stop, stop, event("claude-izu|stop", 601, { demo: true }), event("claude-izu|stop", 602, { seed: true })]);
  assert.deepEqual(count(), [1, 1]);
  session.observe(Array.from({ length: SESSION_EVENTS_MAX }, (_, i) => event("codex-izu|start", i)));
  assert.equal(session.events.length, SESSION_EVENTS_MAX);
  assert.ok(!session.events.includes(stop));
  session.observe([stop]);
  assert.deepEqual(count(), [1, 1], "replaying an evicted finish does not increment either counter");
  session.observe([event("codex-izu|stop", 0)]);
  assert.deepEqual(count(), [2, 2]);
});

test("session history: each lane or delegation matches at most one same-target finish", () => {
  const codex = event("codex-izu|stop", 90);
  const claude = event("claude-izu|stop", 90);
  const first = finished[3];
  const second = { ...first, key: "izu|delegation|2026-11-19T07:32:00Z|completed" };
  const other = { ...first, key: "izu|delegation|2026-11-19T07:33:00Z|completed", text: "Claude → OpenCode CLI · Izu Office · giao việc hoàn tất" };
  const count = (history) => boardTelemetry("connected", null, NOW, rooms, history).kpis.sessionCompleted;
  assert.equal(count([codex, claude]), 2, "two lanes at one timestamp");
  assert.equal(count([first, second]), 2, "two delegations to one target at one timestamp");
  assert.equal(count([claude, first]), 2, "a same-project finish on another lane is separate");
  assert.equal(count([codex, claude, first, second, other]), 4);

  const session = createSessionTelemetry();
  const buffered = event("codex-izu|run|0123456789ab|2", 90);
  session.observe([first]);
  assert.equal(count(session), 1);
  session.observe([buffered]);
  assert.equal(count(session), 1, "a matching buffered finish can arrive on a later poll");
  session.observe([second, other, claude, buffered]);
  assert.equal(count(session), 4);

  const feed = createEventFeed();
  feed.observe("connected", snap({ izu: { roles: timedRoles(undefined, 90), lastDelegation: handoff({ cli: "Codex CLI", live: true, outcome: "pending" }) } }));
  feed.observe("connected", officeSnapshot({
    ...payload({ izu: { roles: timedRoles(), lastDelegation: handoff({ cli: "Codex CLI" }) } }),
    observedAt: new Date(NOW).toISOString(),
  }, NOW));
  assert.ok(feed.events().some((event) => event.key === "codex-izu|stop"));
  assert.ok(feed.events().some((event) => event.key.endsWith("|completed")));
  assert.equal(count(feed.events()), 1, "the real feed emits both reports for the same Codex finish");
});

test("project stats: running, recent and quiet lanes including the Hydrogen model lane and Cursor", () => {
  const lane = (id, kind, provider, short, role, over) => ({ id, kind, provider, name: short, short, role, status: "quiet", active: false, ...over });
  const hydrogen = lane("model-gemini-4-hydrogen-xhigh", "model", "antigravity", "Hydrogen", "Model động",
    { status: "running", active: true, model: "gemini-4-hydrogen-xhigh", activity: "Đang xử lý", startedAt: ago(125) });
  const lanes = [
    lane("neon", "core", "antigravity", "Neon", "Điều phối", { status: "recent", lastActivity: ago(120) }),
    lane("claude", "core", "claude", "Claude", "Lead Coder", { lastActivity: ago(3600) }),
    lane("codex", "core", "codex", "Codex", "Backend & Audit", { status: "unknown", partial: true }),
    hydrogen,
    { ...cursorLane, startedAt: ago(30) },
  ];
  const snapshot = snap({ izu: { lanes } });
  const stats = projectStats(room("izu"), "connected", snapshot, NOW);
  assert.deepEqual(stats.lanes.map((item) => [item.short, item.hueKey, item.status]), [
    ["Neon", "neon", "recent"], ["Claude", "claude", "quiet"], ["Codex", "codex", "unknown"], ["Hydrogen", "extra", "running"], ["Cursor", "extra", "running"]]);
  assert.deepEqual([stats.runningCount, stats.recentCount], [2, 1]);
  const found = stats.lanes.find((item) => item.short === "Hydrogen");
  assert.deepEqual([found.model, found.activity, found.elapsedText, found.watchdog], ["gemini-4-hydrogen-xhigh", "Đang xử lý", "02:05", false]);

  for (const connection of ["stale", "unavailable", "connecting"]) {
    const old = projectStats(room("izu"), connection, snapshot, NOW);
    assert.deepEqual([old.runningCount, old.recentCount, old.sparkBuckets.reduce((a, b) => a + b)], [0, 0, 0], connection);
    assert.ok(old.lanes.every((item) => item.status === "unknown" && !item.elapsedText && !item.activity && !item.watchdog));
  }
  assert.equal(projectStats(room("unassigned"), "connected", snapshot, NOW), null);
  assert.deepEqual(projectStats(room("izu"), "connected", null, NOW).lanes, []);
});

test("project stats: fifteen one-minute buckets from this project's real events plus its live runs", () => {
  const events = [event("a|start", 0), event("b|stop", 59), event("c|stop", 60), event("d|stop", 14 * 60 + 59),
    event("e|stop", 15 * 60), event("future|start", -5), event("f|stop", 0, { projectId: "hoc" }), event("demo|1", 0, { demo: true })];
  const quiet = projectStats(room("izu"), "connected", snap({}), NOW, events);
  assert.deepEqual(quiet.sparkBuckets, [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 3]);
  assert.deepEqual([quiet.sparkMax, quiet.sessionRuns], [3, 4]);
  const snapshot = snap({ izu: { roles: timedRoles(150, 3600) } });
  assert.deepEqual(projectStats(room("izu"), "connected", snapshot, NOW).sparkBuckets, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2]);
  assert.deepEqual(projectStats(room("izu"), "stale", snapshot, NOW, events).sparkBuckets, quiet.sparkBuckets, "stale data adds no live run");
  assert.deepEqual(projectStats(room("izu"), "connected", snap({}), NOW).sparkMax, 1);
});

test("project stats: disconnected sparkbars keep history and Board timers share the one-minute clock tolerance", () => {
  const snapshot = snap({ izu: { roles: timedRoles(-60, -86_400) } });
  const events = [event("slight|start", -60), event("future|start", -61)];
  const live = projectStats(room("izu"), "connected", snapshot, NOW, events);
  assert.equal(live.live, true);
  assert.deepEqual(live.sparkBuckets, [...Array(14).fill(0), 2]);
  assert.deepEqual(live.lanes.filter((lane) => lane.status === "running").map((lane) => lane.elapsedText), ["00:00", undefined]);
  const [card] = boardTelemetry("connected", snapshot, NOW).activeCards;
  assert.deepEqual(card.lanes.map((lane) => [lane.elapsedText, lane.watchdog]), [["00:00", false], [undefined, false]]);
  for (const connection of ["stale", "unavailable", "connecting"]) {
    const history = projectStats(room("izu"), connection, snapshot, NOW, events);
    assert.equal(history.live, false, connection);
    assert.deepEqual(history.sparkBuckets, [...Array(14).fill(0), 1], connection);
  }
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(source, /setData\(bar, "active", String\(count > 0 && stats\.live\)\)/);
  assert.match(source, /setData\(bar, "history", String\(count > 0 && !stats\.live\)\)/);
});

test("the project filter ignores case and Vietnamese diacritics; its / shortcut never steals typing", () => {
  assert.equal(matchesProject("Hốc List", " hoc "), true);
  assert.equal(matchesProject("Đo đạc", "do dac"), true);
  assert.equal(matchesProject("COTK", ""), true);
  assert.equal(matchesProject("COTK", "izu"), false);
  const state = { composerOpen: false, projectIds: ["hoc", "cotk"] };
  assert.deepEqual(resolveShortcut({ key: "/" }, state), { kind: "focus-filter" });
  assert.equal(resolveShortcut({ key: "/" }, { ...state, composerOpen: true }), null);
  const input = { tagName: "INPUT" };
  assert.equal(isEditableTarget(input), true);
  for (const key of ["/", "1", "2", "n"]) assert.equal(resolveShortcut({ key, target: input }, state), null, key);
  for (const patch of [{ ctrlKey: true }, { repeat: true }, { isComposing: true }]) assert.equal(resolveShortcut({ key: "/", ...patch }, state), null);
  assert.deepEqual(resolveShortcut({ key: "2" }, state), { kind: "select-project", projectId: "cotk" });
});

test("the / shortcut defers filter focus until keyup", () => {
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  const shortcuts = source.slice(source.indexOf("// Single-key shortcuts"), source.indexOf("// Live run/gate badge"));
  const keyupStart = shortcuts.indexOf('document.addEventListener("keyup"');
  const keydown = shortcuts.slice(0, keyupStart);
  const keyup = shortcuts.slice(keyupStart);
  assert.doesNotMatch(keydown, /filterInput\.focus\(/);
  assert.match(keydown, /event\.preventDefault\(\);[\s\S]*?action\.kind === "focus-filter"\) pendingFilterKey = true;/);
  assert.match(keyup, /if \(pendingFilterKey && event\.key === "\/"\) \{\s*pendingFilterKey = false;\s*if \(document\.querySelector\("\.neon-composer\[open\]"\) === null && view !== "map"\) \{\s*filterInput\.focus\(\{ preventScroll: true \}\);/);
});

test("keyboard and card selection recover visible sidebar buttons through the filter", () => {
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(source, /if \(navButtons\.get\(id\)\?\.hidden\) clearFilter\(\);[\s\S]*?selected = id;/);
  assert.match(source, /event\.key !== "Escape"[^\n]*\n\s*event\.preventDefault\(\);\s*clearFilter\(\);\s*roomButtonForFocus\(selected\)\?\.focus\(\);/);
  assert.match(source, /if \(button && !button\.hidden\) return button;[\s\S]*?\.find\(\(roomButton\) => roomButton && !roomButton\.hidden\)/);
  const cards = source.slice(source.indexOf("function paintCards"), source.indexOf("function paintDots"));
  assert.match(cards, /\?\? roomButtonForFocus\(focused\) \?\? activeBox\.querySelector<HTMLButtonElement>\("\.board-live-open"\) \?\? filterInput/);
});

test("board styles keep stale light text and both themes' filter and history marks readable", () => {
  const css = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /^main\[data-connection="stale"\][^{]*\{[^}]*opacity:\s*0?\.\d+/m);
  assert.match(css, /\.board-filter-input \{[^}]*border:1px solid var\(--dot\)/);
  assert.match(css, /\.board-stat-lane\[data-status="unknown"\] \.board-stat-pill \{ color:var\(--amber\);/);
  assert.match(css, /\.board-spark-bar\[data-history="true"\] \{ background:var\(--recent\); border:1px solid var\(--recent-rule\);/);
  const luminance = (hex) => {
    const [r, g, b] = hex.match(/../g).map((byte) => {
      const s = parseInt(byte, 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [...css.matchAll(/body\.office-board \{([^}]*)\}/g)].map((match) => match[1]);
  const contrast = (palette, foreground, background) => {
    const color = (name) => luminance(palette.match(new RegExp(`--${name}:#([0-9a-f]{6})`))[1]);
    const [lower, higher] = [color(foreground), color(background)].sort((a, b) => a - b);
    return (higher + 0.05) / (lower + 0.05);
  };
  for (const palette of [light, dark]) {
    assert.ok(contrast(palette, "dot", "surface") >= 3);
    assert.ok(contrast(palette, "recent-rule", "paper") >= 3);
  }
  assert.ok(contrast(light, "quiet", "surface") >= 4.5);
  assert.ok(contrast(light, "amber", "surface") >= 4.5);
});

test("board styles stack the KPI tiles and let long labels wrap on narrow screens", () => {
  const css = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  assert.match(css, /@media \(max-width:480px\) \{\s*\.board-kpi-strip \{ grid-template-columns:minmax\(0, 1fr\); \}/);
  for (const selector of ["board-kpi-value", "board-kpi-note", "board-agent-pill", "board-live strong", "board-lane-chip", "board-room-name"]) {
    assert.match(css, new RegExp(`\\.${selector} \\{[^}]*min-width:0;[^}]*overflow-wrap:anywhere;`));
  }
  assert.match(css, /\.board-live-top \{[^}]*flex-wrap:wrap/);
  assert.match(css, /\.board-live-open \{[^}]*min-width:0;[^}]*max-width:100%/);
  assert.match(css, /\.board-rooms button \{ width:auto; max-width:100%;/);
  assert.match(css, /\.board-detail h3 \{[^}]*overflow-wrap:anywhere;/);
});

test("telemetry transitions live only in motion-craft.css, mirrored for the opt-in", () => {
  const css = readFileSync(new URL("../src/motion-craft.css", import.meta.url), "utf8");
  for (const selector of [".board-kpi-tile", ".board-live", ".board-lane-chip", ".board-live-rail > span", ".board-spark-bar"]) {
    assert.equal(css.split(selector + ",").length + css.split(selector + ")").length - 2, 2, selector);
  }
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  assert.match(source, /if \(action\.kind === "focus-filter" && view === "map"\) return;/, "an invisible filter does not consume the key");
});

test("compact 2.5D board shell: 3-icon copy toolbar, collapsible tech drawer, and horizontal agent deck", () => {
  const source = readFileSync(new URL("../src/office-board.ts", import.meta.url), "utf8");
  for (const needle of [
    'title="Copy lệnh mở phiên"',
    'title="Copy đường dẫn"',
    'title="Copy lệnh compact-all"',
    "<span>Mở phiên</span>",
    "<span>Thư mục</span>",
    "<span>Compact</span>",
    'class="board-sr-only" role="status" aria-live="polite"',
    'class: "board-tech-drawer"',
    'class: "board-detail-signals"',
    'class: "board-brain-more"',
    "agentGlyph(",
    "sameProject",
  ]) {
    assert.ok(source.includes(needle), needle);
  }
  const writeStatsFn = source.slice(source.indexOf("function writeStats"), source.indexOf("/**\n * Runs after paintDetail"));
  assert.doesNotMatch(writeStatsFn, /new RegExp\(/, "lane.short must never be compiled into a RegExp");
  const css = readFileSync(new URL("../src/office-board.css", import.meta.url), "utf8");
  assert.match(css, /\.board-actions \{ display:grid; grid-template-columns:repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.board-stats-lanes \{ display:grid; grid-template-columns:repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /--shadow-deck:/);
});
