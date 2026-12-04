import assert from "node:assert/strict";
import { test } from "node:test";
import { EXEC_LIVE_MS, SESSION_RECENT_MS } from "../codex-activity.mjs";
import { watchProjects, watchRoots } from "../session-watch.mjs";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { coreHealthy, iso, multiProjectWorktrees, multiProvider, parallelLanes, SENTINELS, shortRun, stalePartial, unicodeLanes } from "./fixtures/synthetic-watch-fixtures.mjs";

const ids = (lanes) => lanes.map((lane) => lane.id);
const statuses = (lanes) => lanes.map((lane) => lane.status);
const core = ["neon", "claude", "codex"];
const fixture = (t, make) => {
  const world = make();
  t.after(world.cleanup);
  const options = world.createOptions();
  return {
    ...world,
    poll: (now = world.now, overrides) => watchProjects({ ...options, now, ...overrides }),
    snapshot: (payload) => officeSnapshot(payload, world.now, [...options.roots.keys()]),
  };
};
const noLeak = (value) => {
  const json = JSON.stringify(value);
  for (const sentinel of SENTINELS) assert.ok(!json.includes(JSON.stringify(sentinel).slice(1, -1)), "private fixture text leaked");
};

test("lanes: core names, status, UTC times and legacy payload compatibility", (t) => {
  const w = fixture(t, coreHealthy);
  const wire = w.poll();
  const { izu, hoc, cotk } = wire.projects;
  assert.deepEqual(ids(izu.lanes), core);
  assert.deepEqual(izu.lanes, [
    { id: "neon", kind: "core", provider: "antigravity", name: "Antigravity · Neon", short: "Neon", role: "Điều phối", status: "running",
      active: true, activity: "Đang điều phối", startedAt: iso(w.now - 3000), lastActivity: iso(w.now - 3000) },
    { id: "claude", kind: "core", provider: "claude", name: "Claude · Sonnet", short: "Sonnet", role: "Lead Coder", status: "running",
      active: true, activity: "Đang đọc mã", workers: 0, model: "claude-sonnet-4-6", startedAt: iso(w.now - 1000), lastActivity: iso(w.now - 1000) },
    { id: "codex", kind: "core", provider: "codex", name: "Codex · gpt-6.2-sol", short: "Codex", role: "Backend & Audit", status: "running",
      active: true, activity: "Đang chạy lệnh", workers: 0, model: "gpt-6.2-sol", startedAt: iso(w.now - 2000), lastActivity: iso(w.now - 2000) },
  ]);
  assert.deepEqual(statuses(hoc.lanes), ["recent", "recent", "recent"]);
  assert.equal(hoc.lanes[1].name, "Claude · Opus");
  assert.ok(hoc.lanes.every((lane) => !lane.active && !Object.hasOwn(lane, "startedAt")));
  assert.deepEqual(statuses(cotk.lanes), ["quiet", "quiet", "quiet"]);
  assert.ok(cotk.lanes.every((lane) => !Object.hasOwn(lane, "lastActivity") && !Object.hasOwn(lane, "partial")));
  const snapshot = w.snapshot(wire);
  assert.deepEqual(ids(snapshot.desks.izu.lanes), core);
  assert.equal(snapshot.desks.izu.lanes[0].startedAt, w.now - 3000);
  assert.equal(snapshot.desks.hoc.lanes[1].lastActivityAt, w.now - 180_000);
  const legacyWire = { ...wire, projects: Object.fromEntries(Object.entries(wire.projects).map(([id, { lanes, ...project }]) => [id, project])) };
  const legacySnapshot = w.snapshot(legacyWire);
  assert.equal(legacySnapshot.desks.izu.lanes, undefined);
  for (const [id, { lanes, ...desk }] of Object.entries(snapshot.desks)) assert.deepEqual(desk, legacySnapshot.desks[id]);
  noLeak(wire);
  noLeak(snapshot);
});

test("lanes: a dynamic Codex model and a registry CLI retain independent identities", (t) => {
  const w = fixture(t, multiProvider);
  const wire = w.poll();
  const { lanes, roles } = wire.projects.izu;
  assert.deepEqual(ids(lanes), [...core, "fable", "model-gpt-6-2-astra"]);
  assert.deepEqual(lanes.slice(3).map(({ kind, provider, role, status }) => [kind, provider, role, status]), [
    ["external", "external", "Tác nhân ngoài", "running"], ["model", "codex", "Model động", "running"],
  ]);
  assert.equal(roles.extras[0].role, "Trợ lý");
  assert.equal(lanes[2].status, "quiet");
  assert.equal(lanes[4].model, "gpt-6.2-astra");
  const dispatch = { target: lanes[4].id, label: "Giao việc Astra 6.2", live: true, launchedAt: iso(w.now - 2000) };
  assert.deepEqual(lanes[0].dispatch, dispatch);
  assert.deepEqual(w.snapshot(wire).desks.izu.lanes[0].dispatch, { ...dispatch, launchedAt: w.now - 2000 });
  noLeak(wire);
});

test("lanes: running first, parallel slot order, then id order with eight extra lanes", (t) => {
  const w = fixture(t, parallelLanes);
  const wire = w.poll();
  const { lanes, roles } = wire.projects.izu;
  const ordered = ["codex-slot-2", "codex-slot-3", "alpha", "beta", "delta", "epsilon", "gamma", "theta"];
  assert.deepEqual(ids(lanes), [...core, ...ordered]);
  assert.equal(lanes[3].startedAt, iso(w.now - 4000));
  assert.equal(lanes[4].startedAt, iso(w.now - 3000));
  assert.ok(lanes.slice(3, 5).every((lane) => lane.kind === "parallel" && lane.role === "Luồng song song"));
  assert.deepEqual(ids(roles.extras), ordered);
  assert.deepEqual(ids(w.snapshot(wire).desks.izu.lanes), [...core, ...ordered]);
  const later = w.poll(w.now + EXEC_LIVE_MS + 1000).projects.izu.lanes.slice(3);
  assert.deepEqual(ids(later), ["alpha", "beta", "delta", "epsilon", "gamma", "model-gpt-6-2-astra", "theta", "zeta"]);
  assert.ok(later.every((lane) => lane.status === "recent"));
});

test("lanes: load NFD Vietnamese registry labels from disk and emit NFC names and dispatches", (t) => {
  const w = fixture(t, unicodeLanes);
  const wire = w.poll();
  const { lanes, roles } = wire.projects.izu;
  assert.equal(w.unicode.nfd.normalize("NFC"), w.unicode.nfc);
  assert.notEqual(w.unicode.name, w.unicode.name.normalize("NFC"));
  assert.equal(roles.extras[0].name, "Tổng hợp");
  assert.equal(lanes[3].name, "Tổng hợp");
  assert.equal(lanes[0].dispatch.label, "Giao việc Tổng hợp");
  assert.equal(wire.projects.hoc.lanes[0].status, "running");
  assert.equal(w.snapshot(wire).desks.izu.lanes[3].role, "Tác nhân ngoài");
  noLeak(wire);
});

test("lanes: a Codex run completed between polls is recent without an active timer", (t) => {
  const w = fixture(t, shortRun);
  const burst = w.burst;
  assert.equal(w.poll().projects.izu.lanes[2].status, "quiet");
  assert.ok(burst.startAt > w.now && burst.endAt < burst.nextPollAt);
  assert.ok(burst.endAt - burst.startAt < 3000);
  burst.write();
  const wire = w.poll(burst.nextPollAt);
  const lane = wire.projects.izu.lanes[2];
  assert.equal(lane.status, "recent");
  assert.equal(lane.active, false);
  assert.equal(lane.startedAt, undefined);
  assert.equal(lane.lastActivity, iso(burst.endAt));
  assert.equal(w.snapshot(wire).desks.izu.lanes[2].lastActivityAt, burst.endAt);
});

test("lanes: partial zeros are unknown, healthy stale lanes are quiet, positive evidence stays running", (t) => {
  const w = fixture(t, stalePartial);
  const wire = w.poll();
  assert.deepEqual(wire.projects.izu.partial, ["agents", "transcripts"]);
  assert.deepEqual(statuses(wire.projects.izu.lanes), ["unknown", "unknown", "unknown"]);
  assert.ok(wire.projects.izu.lanes.every((lane) => lane.partial === true && !Object.hasOwn(lane, "workers")));
  assert.deepEqual(statuses(wire.projects.hoc.lanes), ["unknown", "quiet", "quiet"]);
  assert.equal(wire.projects.hoc.lanes[1].lastActivity, iso(w.now - SESSION_RECENT_MS - 1000));
  assert.equal(wire.projects.hoc.lanes[1].model, undefined);
  assert.deepEqual(statuses(wire.projects.cotk.lanes), ["unknown", "running", "running"]);
  assert.equal(wire.projects.cotk.lanes[2].partial, true);
  assert.deepEqual(statuses(w.snapshot(wire).desks.izu.lanes), ["unknown", "unknown", "unknown"]);
  noLeak(wire);
  noLeak(w.snapshot(wire));
  const thrown = w.poll(w.now, { antigravity: () => { throw new Error("read failed"); } }).projects.hoc;
  assert.equal(thrown.roles.neon.partial, undefined);
  assert.equal(thrown.lanes[0].status, "unknown");
  assert.equal(thrown.lanes[0].partial, true);
});

test("lanes: watchers and snapshots isolate six core rooms, two catalog rooms and registered worktrees", (t) => {
  const w = fixture(t, multiProjectWorktrees);
  const wire = w.poll();
  const rooms = [...watchRoots.keys(), "fixture-studio", "fixture-tools"];
  assert.deepEqual(Object.keys(wire.projects), rooms);
  assert.deepEqual(Object.keys(w.snapshot(wire).desks), rooms);
  assert.deepEqual(wire.catalog.map(({ id }) => id), rooms.slice(-2));
  for (const project of Object.values(wire.projects)) {
    assert.deepEqual(ids(project.lanes.slice(0, 3)), core);
    assert.equal(project.claude.sessions, 4);
    assert.equal(project.lanes[0].status, "running");
  }
  const hoc = wire.projects.hoc.lanes;
  assert.equal(hoc[1].name, "Claude · Opus");
  assert.deepEqual(ids(hoc.slice(3)), ["codex-slot-2", "fable", "model-gpt-6-2-astra"]);
  for (const id of rooms.filter((id) => id !== "hoc")) assert.deepEqual(ids(wire.projects[id].lanes.slice(3)), ["model-o5-mini"]);
  noLeak(wire);
});

test("lanes: reject malformed lane items, preserve good siblings and drop only bad optional fields", (t) => {
  const w = fixture(t, multiProvider);
  const wire = w.poll();
  const [neon, claude, codex, external] = wire.projects.izu.lanes;
  wire.projects.izu.lanes = [
    { ...neon, name: SENTINELS[3] }, { ...neon, short: SENTINELS[1] }, { ...claude, role: SENTINELS[3] },
    { ...claude, id: "__proto__" }, { ...external, id: "constructor" }, { ...external, id: "prototype" },
    { ...neon, kind: "unknown" }, { ...neon, kind: { toString: 0 } }, { ...neon, provider: "other" },
    { ...neon, status: "partial" }, { ...neon, active: false }, { ...neon, ["__proto__"]: {} },
    { ...neon, startedAt: "2026-02-30T10:00:00Z", dispatch: { ...neon.dispatch, launchedAt: "2026-12-02" } },
    { ...neon, name: "Duplicate" },
    { ...claude, model: SENTINELS[2], activity: SENTINELS[0], workers: 1000, lastActivity: "2026-02-30T10:00:00Z", dispatch: neon.dispatch },
    { ...codex, workers: -1, startedAt: iso(w.now), partial: false },
    { ...external, short: "Tổng hợp".normalize("NFD"), role: external.role.normalize("NFD"), activity: "Đang chạy lệnh".normalize("NFD") },
  ];
  const desk = w.snapshot(wire).desks.izu;
  assert.deepEqual(ids(desk.lanes), [...core, "fable"]);
  assert.deepEqual(desk.lanes[0].dispatch, { target: "model-gpt-6-2-astra", live: true, label: "Giao việc Astra 6.2" });
  assert.equal(desk.lanes[0].startedAt, undefined);
  for (const key of ["model", "activity", "workers", "lastActivityAt", "dispatch"]) assert.equal(desk.lanes[1][key], undefined);
  for (const key of ["workers", "startedAt", "partial"]) assert.equal(desk.lanes[2][key], undefined);
  assert.equal(desk.lanes[3].short, "Tổng hợp");
  assert.equal(desk.lanes[3].activity, "Đang chạy lệnh");
  assert.equal(desk.lanes[3].role, "Tác nhân ngoài");
  const badDispatch = [SENTINELS[1], "Giao việc <img src=x>"];
  for (const label of badDispatch) {
    wire.projects.izu.lanes = [{ ...neon, dispatch: { ...neon.dispatch, label } }];
    assert.equal(w.snapshot(wire).desks.izu.lanes[0].dispatch, undefined);
  }
  wire.projects.izu.lanes = "bad collection";
  assert.equal(w.snapshot(wire).desks.izu.lanes, undefined);
  noLeak(desk);
});
