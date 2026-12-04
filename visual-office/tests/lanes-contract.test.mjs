import assert from "node:assert/strict";
import * as fs from "node:fs";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { EXEC_LIVE_MS, SESSION_RECENT_MS } from "../codex-activity.mjs";
import { createCursorActivity } from "../cursor-activity.mjs";
import { createProcessSensor } from "../process-sensor.mjs";
import { watchProjects, watchRoots } from "../session-watch.mjs";
import { boardView } from "../src/board-model.ts";
import { flowMapModel, WATCHDOG_MS } from "../src/flow-map-model.ts";
import { deskRoles, officeSnapshot, unverifiedLanes } from "../src/office-snapshot.ts";
import { activeRoles, roomState } from "../src/studio-live.ts";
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

test("lanes: live IDE presence stays quiet, while transcript and CLI runs reach lanes and legacy extras", async (t) => {
  const w = fixture(t, coreHealthy);
  const root = join(w.dir, "cursor"), cursorAppData = join(w.dir, "app-data");
  const storage = join(cursorAppData, "User", "workspaceStorage", "fake-hash");
  mkdirSync(storage, { recursive: true });
  const workspace = join(storage, "workspace.json");
  writeFileSync(workspace, JSON.stringify({ folder: "file:///G%3A/Synthetic/Idle" }));
  utimesSync(workspace, new Date(w.now), new Date(w.now));
  const db = join(storage, "state.vscdb");
  writeFileSync(db, "synthetic mtime fixture");
  utimesSync(db, new Date(w.now), new Date(w.now));
  const cursor = createCursorActivity({ root, cursorAppData });
  t.after(cursor.close);
  const processRow = (pid, app, args = "", at = w.now - WATCHDOG_MS - 1) => ({
    ProcessId: pid, Name: `${app}.exe`, CommandLine: `${app}.exe ${args}`, CreationDate: iso(at),
  });
  const onlyIdes = [processRow(1, "Cursor"), processRow(2, "Code", '--folder-uri="file:///G:/Synthetic/Idle"'),
    processRow(3, "Antigravity", '"G:\\Synthetic\\Idle"')];
  const interactive = processRow(4, "cursor-agent", '--workspace="G:\\Synthetic\\Idle"', w.now - 360_001);
  let records = [...onlyIdes, interactive];
  let now = w.now;
  const processSensor = createProcessSensor({ platform: "win32", clock: () => now, refreshMs: 1,
    exec: (_file, _args, _opts, done) => done(null, JSON.stringify(records)) });
  t.after(() => processSensor.close());
  const poll = () => w.poll(now, { cursor, processSensor });
  poll();
  await setImmediate();
  const wireIdle = poll();
  const ide = { open: true, ides: [
    { id: "antigravity", name: "Antigravity", label: "Đang mở IDE" },
    { id: "cursor", name: "Cursor", label: "Đang mở IDE" },
    { id: "vscode", name: "VS Code", label: "Đang mở IDE" },
  ] };
  const project = wireIdle.projects.cotk;
  assert.deepEqual(project.ide, ide);
  assert.equal(wireIdle.projects.hoc.ide, undefined);
  assert.deepEqual(ids(project.lanes), core);
  assert.ok(project.lanes.every((lane) => lane.status === "quiet" && !lane.active && !lane.startedAt));
  assert.equal(project.roles.extras, undefined);
  const idle = w.snapshot(wireIdle);
  const room = { id: "cotk", name: "Fixture", watchKey: "cotk" };
  assert.deepEqual(idle.desks.cotk.ide, ide);
  assert.equal(idle.desks.cotk.state, "quiet");
  assert.equal(roomState(room, "connected", idle), "quiet");
  assert.deepEqual(activeRoles(deskRoles(idle.desks.cotk)), []);
  assert.deepEqual(boardView("connected", idle, now, [room]).active, []);
  const map = flowMapModel("connected", idle, now, {}, [room]);
  assert.deepEqual(map.projects[0].activeAgents, []);
  assert.ok(map.agents.every((agent) => agent.count === 0 && !agent.watchdog));
  assert.ok(map.links.every((link) => link.state !== "running" && !link.watchdog));

  const transcriptDir = join(root, "projects", "G--Synthetic-Idle", "agent-transcripts");
  const transcript = join(transcriptDir, "synthetic.jsonl");
  mkdirSync(transcriptDir, { recursive: true });
  const rows = [
    { timestamp: iso(now - 200), type: "turn_start", cwd: String.raw`G:\Synthetic\Idle` },
    { timestamp: iso(now), type: "tool_call", name: "Edit", args: { command: SENTINELS.join(" ") } },
  ];
  const save = () => {
    writeFileSync(transcript, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    utimesSync(transcript, new Date(now), new Date(now));
    cursor.invalidate();
  };
  save();
  const running = poll();
  const lane = running.projects.cotk.lanes.find(({ id }) => id === "cursor");
  assert.deepEqual(lane, { id: "cursor", kind: "ide", provider: "cursor", name: "Cursor · Agent", short: "Cursor", role: "IDE Agent",
    status: "running", active: true, activity: "Đang sửa mã", startedAt: iso(now - 200), lastActivity: iso(now) });
  assert.deepEqual(running.projects.cotk.roles.extras, [lane]);
  assert.deepEqual(activeRoles(deskRoles(w.snapshot(running).desks.cotk)), [{ short: "Cursor", activity: "Đang sửa mã" }]);
  assert.equal(roomState(room, "connected", w.snapshot(running)), "running");
  noLeak(running);

  // The same old interactive process can settle a newer, attributed transcript turn upon exit.
  now += 10;
  records = onlyIdes;
  poll();
  await setImmediate();
  const endedOnExit = poll().projects.cotk.lanes.find(({ id }) => id === "cursor");
  assert.equal(endedOnExit.status, "recent");
  assert.equal(endedOnExit.startedAt, undefined);

  rows.push({ type: "turn_complete", timestamp: iso(now) });
  save();
  const recent = poll();
  const settled = recent.projects.cotk.lanes.find(({ id }) => id === "cursor");
  assert.equal(settled.status, "recent");
  assert.equal(settled.active, false);
  assert.equal(settled.startedAt, undefined);
  assert.deepEqual(recent.projects.cotk.roles.extras, [settled]);

  now += 10;
  records = [...onlyIdes, processRow(5, "cursor-agent", '-p PRIVATE_PROMPT --workspace="G:\\Synthetic\\Idle"', now - 5)];
  poll();
  await setImmediate();
  const cli = poll().projects.cotk.lanes.find(({ id }) => id === "cursor");
  assert.equal(cli.status, "running");
  assert.equal(cli.activity, "Đang chạy lệnh");
  assert.equal(cli.startedAt, iso(now - 5));
  now += 10;
  records = onlyIdes;
  poll();
  await setImmediate();
  assert.equal(poll().projects.cotk.lanes.find(({ id }) => id === "cursor").status, "recent");
  now += SESSION_RECENT_MS + 1;
  assert.equal(poll().projects.cotk.lanes.some(({ id }) => id === "cursor"), false);
});

test("lanes: Cursor EACCES emits canonical unknown health while ENOENT omits the lane", (t) => {
  const w = fixture(t, coreHealthy);
  const root = join(w.dir, "cursor"), projects = join(root, "projects");
  const absent = createCursorActivity({ root, cursorAppData: null });
  t.after(absent.close);
  assert.deepEqual(ids(w.poll(w.now, { cursor: absent }).projects.cotk.lanes), core);
  mkdirSync(projects, { recursive: true });
  const cursor = createCursorActivity({ root, cursorAppData: null, fs: { ...fs,
    realpathSync(path) {
      if (path === projects) throw Object.assign(new Error(SENTINELS[0]), { code: "EACCES" });
      return fs.realpathSync(path);
    },
  } });
  t.after(cursor.close);
  const wire = w.poll(w.now, { cursor });
  const lane = { id: "cursor", kind: "ide", provider: "cursor", name: "Cursor · Agent", short: "Cursor", role: "IDE Agent",
    status: "unknown", active: false, partial: true };
  assert.deepEqual(wire.projects.cotk.lanes.at(-1), lane);
  assert.equal(wire.projects.cotk.roles.extras, undefined);
  const snapshot = w.snapshot(wire);
  const desk = snapshot.desks.cotk;
  assert.deepEqual(desk.lanes.at(-1), lane);
  assert.deepEqual(unverifiedLanes(desk), ["cursor"]);
  assert.deepEqual(desk.partial, { agents: false, transcripts: false, cursor: true });
  const rooms = [{ id: "cotk", name: "Fixture", watchKey: "cotk" }];
  assert.equal(boardView("connected", snapshot, w.now, rooms).projects[0].label, "Chưa đọc đủ dữ liệu");
  const project = flowMapModel("connected", snapshot, w.now, {}, rooms).projects[0];
  assert.equal(project.tone, "unknown");
  assert.deepEqual(project.activeAgents, []);
  noLeak(wire);
  delete wire.projects.cotk.lanes.at(-1).partial;
  assert.deepEqual(ids(w.snapshot(wire).desks.cotk.lanes), core);
});

test("lanes: IDE presence and Cursor identities are allowlisted independently of core lane health", (t) => {
  const w = fixture(t, coreHealthy);
  const wire = w.poll(w.now, { cursor: () => ({ partial: true, projects: { cotk: {
    active: false, lastActivity: iso(w.now - 456), startedAt: iso(w.now - 2000), activity: "Đang đọc mã".normalize("NFD"),
  } } }) });
  const project = wire.projects.cotk;
  assert.ok(project.lanes.slice(0, 3).every((lane) => lane.status === "quiet" && !lane.partial));
  const recent = project.lanes.at(-1);
  assert.equal(recent.partial, true);
  assert.equal(recent.status, "recent");
  assert.equal(recent.activity, "Đang đọc mã");
  assert.equal(recent.startedAt, undefined);
  project.ide = { open: true, ides: [
    { id: "vscode", name: "VS Code", label: "Đang mở IDE".normalize("NFD"), raw: SENTINELS[0] },
    { id: "vscode", name: "VS Code", label: "Đang mở IDE" },
    { id: "cursor", name: SENTINELS[1], label: "Đang mở IDE" },
    { id: "antigravity", name: "Antigravity", label: "Đang chạy" },
    { id: "constructor", name: "X", label: "Đang mở IDE" }, null,
  ] };
  project.lanes.push({ ...recent, id: "other-cursor" });
  const snapshot = w.snapshot(wire);
  assert.deepEqual(snapshot.desks.cotk.ide, { open: true, ides: [{ id: "vscode", name: "VS Code", label: "Đang mở IDE" }] });
  assert.deepEqual(ids(snapshot.desks.cotk.lanes), [...core, "cursor"]);
  assert.equal(snapshot.desks.cotk.lanes.at(-1).startedAt, undefined);
  noLeak(snapshot);
  project.ide.open = 1;
  assert.equal(w.snapshot(wire).desks.cotk.ide, undefined);
});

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
  const withCursor = w.poll(w.now, { cursor: () => ({ projects: { izu: { active: true, lastActivity: iso(w.now), startedAt: iso(w.now) } } }) }).projects.izu;
  const sorted = [...ordered.slice(0, 4), "cursor", ...ordered.slice(4, -1)];
  assert.deepEqual(ids(withCursor.lanes), [...core, ...sorted]);
  assert.deepEqual(ids(withCursor.roles.extras), sorted);
  const recent = w.poll(w.now, { cursor: () => ({ projects: { izu: { active: false, lastActivity: iso(w.now) } } }) }).projects.izu;
  assert.deepEqual(ids(recent.lanes), [...core, ...ordered]);
  assert.deepEqual(ids(recent.roles.extras), ordered);
  assert.ok(recent.lanes.slice(3).every((lane) => lane.status === "running"));
  const partial = w.poll(w.now, { cursor: () => ({ projects: {}, partial: true }) });
  assert.deepEqual(ids(partial.projects.izu.roles.extras), ordered);
  assert.deepEqual(ids(w.snapshot(partial).desks.izu.lanes), [...core, ...ordered, "cursor"]);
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

test("lanes: antigravity dynamic model lanes pass snapshot, flow map and strict provider checks", async (t) => {
  const w = fixture(t, coreHealthy);
  const now = w.now;
  const proc = { target: "model-gemini-4-hydrogen-xhigh", mode: "headless", model: "gemini-4-hydrogen-xhigh", pid: 77, startedAtMs: now - 4000 };
  const processSensor = {
    read: () => ({ available: true, stale: false, checkedAt: now, byProject: new Map([["izu", { claude: [], codex: [], extras: [proc] }]]), seenExit: new Map() }),
    canConfirm: () => true,
  };
  const antigravity = () => ({
    projects: {
      izu: {
        active: true,
        lastActivity: iso(now - 4000),
        startedAt: iso(now - 4000),
        focus: "Đang điều phối",
        dispatch: {
          target: "model-gemini-4-hydrogen-xhigh",
          label: "Giao việc Hydrogen",
          live: true,
          launchedAt: iso(now - 4000),
          agent: {
            id: "model-gemini-4-hydrogen-xhigh",
            name: "Hydrogen 4 (XHigh)",
            short: "Hydrogen",
            role: "Model động",
            provider: "antigravity",
            model: "gemini-4-hydrogen-xhigh",
          },
        },
      },
    },
  });
  const wire = w.poll(now, { processSensor, antigravity });
  const modelLane = wire.projects.izu.lanes.find(({ id }) => id === "model-gemini-4-hydrogen-xhigh");
  assert.deepEqual(modelLane, {
    id: "model-gemini-4-hydrogen-xhigh",
    kind: "model",
    provider: "antigravity",
    name: "Hydrogen 4 (XHigh)",
    short: "Hydrogen",
    role: "Model động",
    status: "running",
    active: true,
    model: "gemini-4-hydrogen-xhigh",
    activity: "Đang xử lý",
    startedAt: iso(now - 4000),
    lastActivity: iso(now - 4000),
  });
  assert.deepEqual(Object.keys(wire.projects.izu.roles.extras[0]).sort(), ["active", "activity", "id", "lastActivity", "model", "name", "role", "short", "startedAt"]);

  const snapshot = w.snapshot(wire);
  assert.equal(snapshot.desks.izu.lanes.find(({ id }) => id === "model-gemini-4-hydrogen-xhigh")?.provider, "antigravity");
  const map = flowMapModel("connected", snapshot, now);
  assert.equal(map.agents.find(({ id }) => id === "model-gemini-4-hydrogen-xhigh")?.name, "Hydrogen 4 (XHigh)");
  assert.equal(map.links.find(({ id }) => id === "neon-model-gemini-4-hydrogen-xhigh")?.state, "running");

  // Spoofed providers remain rejected.
  const [neon, claude, codex] = wire.projects.izu.lanes;
  wire.projects.izu.lanes = [
    neon, claude, codex, modelLane,
    { ...modelLane, id: "model-spoof-claude", provider: "claude" },
    { ...modelLane, id: "model-spoof-external", provider: "external" },
    { ...codex, provider: "antigravity" },
  ];
  assert.deepEqual(ids(w.snapshot(wire).desks.izu.lanes), ["neon", "claude", "codex", "model-gemini-4-hydrogen-xhigh"]);
});
