import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { rooms, watchKeys } from "../src/office-rooms.ts";
import { boardRooms, boardView, projectDetail } from "../src/board-model.ts";
import { handoffStatus, stateLine } from "../src/studio-live.ts";
import { createWatchFeed } from "../src/watch-feed.ts";

const room = (id) => rooms.find((item) => item.id === id);
const NOW = Date.parse("2026-11-19T07:40:00Z");
const payload = (patch = {}) => {
  const projects = Object.fromEntries([...watchKeys, "izu"].map((id) => [id, { claude: { active: false }, agents: [], delegations: [] }]));
  for (const [id, change] of Object.entries(patch)) Object.assign(projects[id], change);
  return { observedAt: "2026-11-19T07:39:55Z", projects };
};
const snap = (patch) => officeSnapshot(payload(patch), NOW);
const handoff = (over = {}) => ({ caller: "claude", cli: "OpenCode CLI", mode: "background", launchedAt: "2026-11-19T07:32:00Z", live: false, outcome: "completed", reportDelivery: "unverified", ...over });
const running = { agents: [{ state: "running" }] };

test("the board lists the three watched projects and never the unassigned workshop", () => {
  assert.deepEqual(boardRooms().map((item) => item.id), ["lora", "hoc", "auto"]);
  const view = boardView("connected", snap({}), NOW);
  assert.deepEqual(view.projects.map((item) => item.id), ["lora", "hoc", "auto"]);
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
  assert.equal(view.projects.find((item) => item.id === "lora").tone, "quiet");
  assert.equal(view.activeEmpty, null);
});

test("at most one latest handoff per project, with the shared status wording", () => {
  const live = snap({
    lora: { lastDelegation: handoff({ cli: "Antigravity CLI", launchedAt: "2026-11-19T06:10:00Z" }) },
    hoc: { lastDelegation: handoff({ live: true, outcome: "pending" }) },
    auto: { lastDelegation: handoff({ cli: "Codex CLI", outcome: "failed" }) },
  });
  const view = boardView("connected", live, NOW);
  assert.deepEqual(view.handoffs.map((item) => item.id), ["lora", "hoc", "auto"], "one row each");
  const byId = Object.fromEntries(view.handoffs.map((item) => [item.id, item]));
  assert.equal(byId.lora.route, "Claude → Antigravity CLI");
  assert.equal(byId.lora.status, "Đã báo hoàn tất");
  assert.equal(byId.lora.tone, "completed");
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
    lora: { lastDelegation: handoff({ cli: "Antigravity CLI", outcome: "failed" }) },
  });
  assert.equal(boardView.length <= 4, true, "signature: connection, snapshot, now, optional list; no selected room");
  const before = JSON.stringify(boardView("connected", live, NOW));
  const hoc = projectDetail(room("hoc"), "connected", live, NOW);
  const lora = projectDetail(room("lora"), "connected", live, NOW);
  assert.equal(JSON.stringify(boardView("connected", live, NOW)), before, "reading a detail changes nothing global");
  assert.equal(hoc.handoff.route, "Claude → OpenCode CLI");
  assert.equal(lora.handoff.route, "Claude → Antigravity CLI");
  assert.equal(lora.handoff.status, "Đã báo thất bại");
  assert.doesNotMatch(JSON.stringify(lora), /OpenCode/, "LoRA never shows Hốc List's handoff");
  assert.doesNotMatch(JSON.stringify(hoc), /Antigravity/, "Hốc List never shows LoRA's handoff");
  assert.deepEqual(hoc.rows.find(([term]) => term === "Agent con đang chạy"), ["Agent con đang chạy", "1"]);
  assert.deepEqual(lora.rows.find(([term]) => term === "Agent con đang chạy"), ["Agent con đang chạy", "0"]);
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
  const visible = boardView("connected", snap({ auto: { partial: ["transcripts"] }, lora: { lastDelegation: handoff() } }), NOW);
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
    payload({ hoc: running, auto: { delegations: [{ state: "running" }] }, lora: { lastDelegation: handoff() } }),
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
  assert.equal(live.handoffs[0].name, "LoRA");
  assert.equal(live.handoffs[0].status, "Đã báo hoàn tất");
  timers[0](); await new Promise((resolve) => setTimeout(resolve, 5));
  const stale = boardView(feed.connection, feed.snapshot, NOW);
  assert.equal(feed.connection, "stale");
  assert.deepEqual(stale.active, []);
  assert.equal(stale.handoffs[0].status, "Đã báo hoàn tất", "a settled outcome stays as last observed");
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
