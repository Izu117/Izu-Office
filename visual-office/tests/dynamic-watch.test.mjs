import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentActivity } from "../agent-activity.mjs";
import { analyzeCommand, readAntigravityActivity } from "../antigravity-activity.mjs";
import { projectRoots } from "../cli-bridge.mjs";
import { cleanModel, CodexActivity, EXEC_LIVE_MS, modelLane } from "../codex-activity.mjs";
import { createOfficeAgents, parseOfficeAgents, parseTranscriptTail, watchProjects, watchRoots } from "../session-watch.mjs";
import { discoverBrainProjects, parseBrainIndex, safeWorkspace } from "../shared-brain-reader.mjs";
import { boardView, projectDetail } from "../src/board-model.ts";
import { flowMapModel, projectLinkId } from "../src/flow-map-model.ts";
import { rooms } from "../src/office-rooms.ts";
import { officeSnapshot } from "../src/office-snapshot.ts";

// Synthetic fixtures only: every home is a fresh folder under os.tmpdir(); the real ~/.claude, ~/.codex, ~/.gemini and
// Shared Brain are never read. Every free-text field carries a marker that must never reach the payload.
const T = Date.parse("2026-12-02T10:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const line = (record) => JSON.stringify(record) + "\n";
const SECRET = "EXEC_PROMPT_SECRET";
const ROOT = "proj-exec";
const EXEC = "0a1b2c3d-0000-4000-8000-0000000000e1";
const EXEC2 = "0a1b2c3d-0000-4000-8000-0000000000e2";
const REGISTRY = parseOfficeAgents(JSON.stringify({ agents: [
  { id: "fable", name: "Fable", short: "Fable", role: "Tác nhân ngoài", commandMatch: ["fable"], logDir: "" },
  { id: "kryptonite", name: "Kryptonite", short: "Kryptonite", role: "Tác nhân ngoài", commandMatch: ["kryptonite"] },
] }));

function world(initialBytes, t) {
  const claudeHome = mkdtempSync(join(tmpdir(), "izu-dyn-claude-"));
  const codexHome = mkdtempSync(join(tmpdir(), "izu-dyn-codex-"));
  t?.after(() => {
    rmSync(claudeHome, { recursive: true });
    rmSync(codexHome, { recursive: true });
  });
  const activity = new AgentActivity();
  const codex = new CodexActivity(activity, { home: codexHome, initialBytes });
  const day = new Date(T);
  const dir = join(codexHome, "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0"));
  mkdirSync(dir, { recursive: true });
  const roots = new Map([["p0", ROOT]]);
  return {
    claudeHome, dir,
    poll: (now, extra = {}) => watchProjects({ roots, claudeHome, now, activity, codex, listWorktrees: () => [], ...extra }),
  };
}

// A `codex exec` rollout: session_meta (originator codex_exec, source exec), then appended records.
function execRollout(w, id, { originator = "codex_exec", source = "exec", threadSource, createdAt = T } = {}) {
  const file = join(w.dir, `rollout-2026-12-02T17-00-00-${id}.jsonl`);
  writeFileSync(file, line({ timestamp: iso(createdAt), type: "session_meta", payload: { id, cwd: ROOT, originator, source, thread_source: threadSource, instructions: SECRET } }));
  return {
    file,
    add(at, ...records) { appendFileSync(file, records.map((r) => line({ timestamp: iso(at), ...r })).join("")); utimesSync(file, new Date(at), new Date(at)); },
  };
}
const context = (model) => ({ type: "turn_context", payload: { cwd: ROOT, model, effort: "high", user_instructions: SECRET } });
const started = (turn) => ({ type: "event_msg", payload: { type: "task_started", turn_id: turn } });
const complete = (turn) => ({ type: "event_msg", payload: { type: "task_complete", turn_id: turn, last_agent_message: SECRET } });
const aborted = (turn) => ({ type: "event_msg", payload: { type: "turn_aborted", turn_id: turn, reason: SECRET } });
const tool = (name) => ({ type: "response_item", payload: { type: "function_call", name, arguments: JSON.stringify({ command: SECRET }) } });
const parentRollout = (w, id) => execRollout(w, id, { originator: "Codex Desktop", source: "vscode", threadSource: "user" });
const toolUse = (command, id = "tool-fixture") => ({ type: "tool_use", id, name: "Bash", input: { command } });

function writeClaude(w, at, parts, ...records) {
  const dir = join(w.claudeHome, "projects", ROOT);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "10000000-0000-4000-8000-0000000000c1.jsonl");
  writeFileSync(file, [{ type: "assistant", timestamp: iso(at), message: { content: parts } }, ...records].map(line).join(""));
  utimesSync(file, new Date(at), new Date(at));
}

function neonLaunch(command, at) {
  return ({ roots, now, activeMs, agents }) => {
    const cwd = "C:\\fixture\\proj-neon";
    const text = line({ type: "PLANNER_RESPONSE", created_at: iso(at),
      tool_calls: [{ name: "run_command", args: { Cwd: cwd, CommandLine: command } }] });
    return readAntigravityActivity({ roots: new Map([...roots.keys()].map((id) => [id, cwd])), now, activeMs, agents, root: "fixture-home", io: {
      readdir: () => [{ name: "c", isDirectory: () => true }],
      stat: () => ({ mtimeMs: at, size: text.length }),
      readTail: () => ({ text, fromStart: true }),
    } });
  };
}

test("modelLane: deterministic slug id, clean name and fixed dispatch label; free text is refused", () => {
  assert.deepEqual(modelLane("gpt-6.2-astra"), { id: "model-gpt-6-2-astra", name: "Astra 6.2", short: "Astra", role: "Model động", model: "gpt-6.2-astra", label: "Giao việc Astra 6.2" });
  assert.equal(modelLane("o5-mini").name, "Codex · o5-mini");
  assert.equal(modelLane("o5-mini").label, "Giao việc o5-mini");
  assert.equal(modelLane("a_").id, "model-a");
  for (const bad of [null, "", "x", "rm -rf /", "C:\\Users\\x", "gpt 6", "a".repeat(41), "<script>",
    "sk-secret1234", "PK_secret1234", "ghp_synthetic", "xoxb-synthetic", "akia-example", "a".repeat(32), "234-model", "aaaaaaa1-abcd-1234-abcd-100000000000"]) {
    assert.equal(modelLane(bad), null, String(bad));
  }
});

test("cleanModel rejects AWS key and identity shapes without separators", () => {
  for (const value of ["AKIAIOSFODNN7EXAMPLE", "asiAiosfodnn7example", "AIDAIOSFODNN7EXAMPLE", "AROAIOSFODNN7EXAMPLE"]) {
    assert.equal(cleanModel(value), null);
  }
});

test("a long model stays running from a Codex rollout through the snapshot and flow map", (t) => {
  const w = world(undefined, t);
  const model = "gpt-6.2-longreasoningmodel";
  const id = "model-gpt-6-2-longreasoningmodel";
  execRollout(w, EXEC).add(T + 1000, context(model), started("turn"));
  const now = T + 2000;
  const roots = new Map([...watchRoots.keys()].map((key) => [key, key === "izu" ? ROOT : "fixture-" + key]));
  const raw = w.poll(now, { roots });
  const [extra] = raw.projects.izu.roles.extras;
  assert.equal(extra.model, model);
  assert.ok(extra.short.length <= 16);
  const snapshot = officeSnapshot(raw, now);
  assert.equal(snapshot.desks.izu.roles.extras.find((lane) => lane.id === id)?.active, true);
  const map = flowMapModel("connected", snapshot, now);
  assert.equal(map.agents.find((lane) => lane.id === id)?.tone, "running");
  assert.equal(map.links.find((link) => link.id === id + ":izu")?.state, "running");
  const [{ agent }] = analyzeCommand("codex exec -m " + model).dispatches;
  assert.equal(agent.short, extra.short, "Neon uses the same short name");
});

test("codex exec with gpt-6.2-astra: a dynamic lane runs with its model, a fixed activity and start; nothing else leaks", () => {
  const w = world();
  const exec = execRollout(w, EXEC);
  exec.add(T + 1000, context("gpt-6.2-astra"), started("turn-a"));
  exec.add(T + 2000, tool("shell_command"));
  const out = w.poll(T + 3000);
  const roles = out.projects.p0.roles;
  assert.deepEqual(roles.extras, [{ id: "model-gpt-6-2-astra", name: "Astra 6.2", short: "Astra", role: "Model động", active: true, model: "gpt-6.2-astra",
    activity: "Đang chạy lệnh", startedAt: iso(T + 1000), lastActivity: iso(T + 2000) }]);
  assert.equal(roles.codex.active, false, "a distinct model never lights the core Codex lane");
  assert.deepEqual(out.projects.p0.agents, [], "an exec rollout is never a subagent");
  assert.equal(out.projects.p0.lastPrompt, null, "and never a human prompt");
  assert.doesNotMatch(JSON.stringify(out), new RegExp(SECRET + "|shell_command|" + EXEC));
});

test("codex exec with gpt-6.2-sol (or no model) reports into the core Codex lane with its model", () => {
  const w = world();
  const exec = execRollout(w, EXEC);
  exec.add(T + 1000, context("gpt-6.2-sol"), started("turn-s"), tool("apply_patch"));
  const { codex, extras } = w.poll(T + 2000).projects.p0.roles;
  assert.deepEqual(codex, { active: true, workers: 0, lastActivity: iso(T + 1000), activity: "Đang sửa mã", startedAt: iso(T + 1000), model: "gpt-6.2-sol" });
  assert.equal(extras, undefined);
  const bare = world();
  execRollout(bare, EXEC2).add(T + 1000, started("turn-x"));
  const role = bare.poll(T + 2000).projects.p0.roles;
  assert.equal(role.codex.active, true);
  assert.equal("model" in role.codex, false, "no model claimed when none was observed");
  assert.equal("extras" in role, false);
});

test("concurrent Sol rollouts reach the snapshot, Flow Map, Work Board and Project Detail", (t) => {
  const w = world(undefined, t);
  const model = "gpt-6.2-sol";
  const roots = new Map([...watchRoots.keys()].map((key) => [key, key === "izu" ? ROOT : "fixture-" + key]));
  const first = execRollout(w, EXEC);
  first.add(T + 1000, context(model), started(EXEC), tool("apply_patch"));
  const before = w.poll(T + 2000, { roots }).projects.izu.roles;
  assert.equal(Object.hasOwn(before, "extras"), false);

  const second = execRollout(w, EXEC2, { createdAt: T + 4000 });
  second.add(T + 5000, context(model), started(EXEC2));
  second.add(T + 6000, tool("shell_command"));
  const now = T + 8000;
  const raw = w.poll(now, { roots });
  const { codex, extras } = raw.projects.izu.roles;
  const slot = { id: "codex-slot-2", name: "Codex · Sol 2", short: "Sol 2", role: "Luồng song song", active: true, model,
    activity: "Đang chạy lệnh", startedAt: iso(T + 5000), lastActivity: iso(T + 6000) };
  assert.deepEqual(codex, before.codex, "the first rollout keeps the core card and its own timing");
  assert.deepEqual(extras, [slot]);
  assert.doesNotMatch(JSON.stringify(raw), new RegExp(`${SECRET}|shell_command|${EXEC}|${EXEC2}`));

  const snapshot = officeSnapshot(raw, now);
  const { startedAt, lastActivity, ...identity } = slot;
  assert.deepEqual(snapshot.desks.izu.roles.extras, [{ ...identity, startedAt: Date.parse(startedAt), lastActivityAt: Date.parse(lastActivity) }]);
  const map = flowMapModel("connected", snapshot, now);
  for (const [id, label, elapsedMs] of [["codex", "Đang sửa mã", 7000], [slot.id, slot.activity, 3000]]) {
    const card = map.agents.find((item) => item.id === id);
    assert.deepEqual([card?.tone, card?.focus, card?.elapsedMs], ["running", label, elapsedMs]);
    const link = map.links.find((item) => item.id === projectLinkId(id, "izu"));
    assert.deepEqual([link?.state, link?.label, link?.elapsedMs], ["running", label, elapsedMs]);
  }
  const room = rooms.find((item) => item.id === "izu");
  const board = boardView("connected", snapshot, now);
  assert.equal(board.active.find((item) => item.id === room.id)?.label, "Codex · Sol 2 đang chạy");
  const detail = projectDetail(room, "connected", snapshot, now);
  assert.equal(Object.fromEntries(detail.rows)["Agent đang chạy"], "Codex (Đang sửa mã) · Sol 2 (Đang chạy lệnh)");

  second.add(T + 9000, complete(EXEC2));
  const afterSecond = w.poll(T + 10000, { roots }).projects.izu.roles;
  assert.equal(afterSecond.codex.active, true);
  assert.equal(afterSecond.codex.startedAt, iso(T + 1000));
  assert.equal(afterSecond.codex.activity, "Đang sửa mã");
  assert.equal(Object.hasOwn(afterSecond, "extras"), false);

  second.add(T + 11000, started("turn-2"), tool("shell_command"));
  assert.equal(w.poll(T + 12000, { roots }).projects.izu.roles.extras[0].startedAt, iso(T + 11000));
  first.add(T + 13000, complete(EXEC));
  const afterFirst = w.poll(T + 14000, { roots }).projects.izu.roles;
  assert.equal(afterFirst.codex.active, true);
  assert.equal(afterFirst.codex.startedAt, iso(T + 11000));
  assert.equal(afterFirst.codex.activity, "Đang chạy lệnh");
  assert.equal(afterFirst.codex.model, model);
  assert.equal(Object.hasOwn(afterFirst, "extras"), false);
});

test("three concurrent core rollouts use the creation-time tie-break and omit unknown models", (t) => {
  const w = world(undefined, t);
  const first = execRollout(w, EXEC, { createdAt: T });
  first.add(T + 2000, context("gpt-6.2-sol"), started(EXEC), tool("apply_patch"));
  const second = execRollout(w, EXEC2, { createdAt: T + 1000 });
  second.add(T + 2000, started(EXEC2), tool("shell_command"));
  second.add(T + 4000, tool("shell_command"));
  execRollout(w, "0a1b2c3d-0000-4000-8000-0000000000e3").add(T + 3000, started("third"), tool("read_file"));
  const roles = w.poll(T + 5000).projects.p0.roles;
  assert.equal(roles.codex.activity, "Đang sửa mã");
  assert.deepEqual(roles.extras.map(({ id, activity, startedAt }) => [id, activity, startedAt]), [
    ["codex-slot-2", "Đang chạy lệnh", iso(T + 2000)], ["codex-slot-3", "Đang đọc mã", iso(T + 3000)],
  ]);
  assert.ok(roles.extras.every((item) => !Object.hasOwn(item, "model")));
});

test("deep-reasoning liveness: an open turn stays running up to EXEC_LIVE_MS of silence, and stops at once on task_complete or turn_aborted", () => {
  assert.equal(EXEC_LIVE_MS, 600_000);
  const w = world();
  const exec = execRollout(w, EXEC);
  exec.add(T, context("gpt-6.2-astra"), started("turn-1"));
  const lane = (now) => w.poll(now).projects.p0.roles.extras?.[0];
  assert.equal(lane(T + 300_000).active, true, "5 silent minutes: still reasoning");
  assert.equal(lane(T + 600_000).active, true, "exactly the watchdog ceiling");
  const late = lane(T + 600_001);
  assert.equal(late.active, false, "past the ceiling: recent, not running");
  assert.equal("activity" in late || "startedAt" in late, false);
  exec.add(T + 700_000, started("turn-2"));
  assert.equal(lane(T + 700_500).active, true, "a new turn runs again");
  // Polls are 3 s apart in the page; the rollout scan itself is cached for 1.5 s.
  exec.add(T + 701_000, complete("turn-2"));
  assert.equal(lane(T + 703_500).active, false, "task_complete ends it on the next poll, not after the 10-minute ceiling");
  exec.add(T + 704_000, started("turn-3"));
  assert.equal(lane(T + 706_500).active, true);
  exec.add(T + 707_000, aborted("turn-3"));
  assert.equal(lane(T + 709_500).active, false, "turn_aborted ends it on the next poll");
  assert.equal(lane(T + 707_000 + 15 * 60_000 + 1), undefined, "idle past 15 minutes: the lane disappears");
});

test("a truncated tail without task_started keeps the safe mtime rule and claims no start", () => {
  const w = world(512);
  const exec = execRollout(w, EXEC);
  exec.add(T, started("turn-old"), context("gpt-6.2-astra"));
  exec.add(T + 1000, ...Array.from({ length: 20 }, () => ({ type: "event_msg", payload: { type: "agent_reasoning", text: SECRET.repeat(4) } })));
  exec.add(T + 2000, context("gpt-6.2-astra"));
  const now = T + 2000 + 60_000;
  const fresh = w.poll(now).projects.p0.roles.extras[0];
  assert.equal(fresh.active, true, "written within activeMs");
  assert.equal("startedAt" in fresh, false, "the start fell outside the read window");
  assert.equal(w.poll(T + 2000 + 120_001).projects.p0.roles.extras[0].active, false, "no open turn in view: plain recency only");
});

const processGroup = (overrides = {}) => ({ codex: [], claude: [], extras: [], ...overrides });
const processInfo = (target, mode, model = null) => ({ target, mode, model, pid: 42, startedAtMs: T });
const samples = () => {
  let state = {};
  return {
    read: ({ now }) => ({ available: true, stale: false, checkedAt: now, byProject: new Map(), seenExit: new Map(), ...state }),
    set: (next) => { state = next; },
  };
};
const forProject = (group) => new Map([["p0", processGroup(group)]]);

test("parallel Sol slots skip registry ids and stay within the extra lane cap", (t) => {
  const w = world(undefined, t);
  const processSensor = samples();
  const collision = "codex-slot-2";
  const registry = parseOfficeAgents(JSON.stringify({ agents: [{ id: collision, name: "External CLI", commandMatch: ["external-cli"] }] }));
  const external = processInfo(collision, "cli");
  const codex = Array.from({ length: 10 }, (_, i) => ({ ...processInfo("codex", "exec"), pid: 100 + i, startedAtMs: T + i }));
  const roles = () => w.poll(T + 1000, { processSensor, agents: () => registry }).projects.p0.roles;

  processSensor.set({ byProject: forProject({ codex: codex.slice(0, 2), extras: [external] }) });
  const mixed = roles().extras;
  assert.equal(mixed.find((item) => item.id === collision)?.name, "External CLI");
  assert.equal(mixed.find((item) => item.id === "codex-slot-3")?.startedAt, iso(T + 1));

  processSensor.set({ byProject: forProject({ codex: [...codex].reverse() }) });
  const capped = roles();
  assert.equal(capped.codex.startedAt, iso(T));
  assert.deepEqual(capped.extras.map(({ id, startedAt }) => [id, startedAt]),
    Array.from({ length: 8 }, (_, i) => [`codex-slot-${i + 3}`, iso(T + i + 1)]));
});

test("process-only Codex and registry agents start immediately, and keep their recent state after exit", (t) => {
  const w = world(undefined, t);
  const processSensor = samples();
  const codex = processInfo("codex", "exec", "gpt-6.2-astra");
  const fable = processInfo("fable", "cli");
  processSensor.set({ byProject: forProject({ codex: [codex], extras: [fable] }) });
  const roles = (now) => w.poll(now, { processSensor, agents: () => REGISTRY }).projects.p0.roles;
  const live = roles(T + 1000);
  assert.equal(live.codex.active, false);
  assert.deepEqual(live.extras.map((lane) => [lane.id, lane.active, lane.startedAt]), [["fable", true, iso(T)], [modelLane(codex.model).id, true, iso(T)]]);
  processSensor.set({ seenExit: forProject({ codex: [{ ...codex, exitedAtMs: T + 1500 }], extras: [{ ...fable, exitedAtMs: T + 1500 }] }) });
  assert.deepEqual(roles(T + 1500).extras.map((lane) => [lane.active, lane.lastActivity]), [[false, iso(T + 1500)], [false, iso(T + 1500)]]);
});

test("interactive Codex with a live process obeys idle and end-of-turn state; a killed exec settles without completion", (t) => {
  const w = world(undefined, t);
  const processSensor = samples();
  const cli = processInfo("codex", "cli");
  processSensor.set({ byProject: forProject({ codex: [cli] }) });
  const roles = (now) => w.poll(now, { processSensor }).projects.p0.roles;
  assert.equal(roles(T).codex.startedAt, iso(T), "process exists before its rollout");
  const r = execRollout(w, EXEC, { originator: "codex_cli_rs", source: "cli" });
  r.add(T + 1500);
  assert.equal(roles(T + 1500).codex.active, false, "prompt with no turn stays idle");
  r.add(T + 1510, started(EXEC));
  assert.equal(roles(T + 1510).codex.startedAt, iso(T + 1510));
  r.add(T + 1520, complete(EXEC));
  assert.equal(roles(T + 1520).codex.active, false, "the shell can stay open after its turn ended");
  assert.equal(roles(T + 16 * 60_000).codex.active, false, "the same idle shell stays quiet after the recent window");

  const exec = processInfo("codex", "exec");
  const daemon = execRollout(w, EXEC2);
  daemon.add(T + 1600, started(EXEC2));
  processSensor.set({ byProject: forProject({ codex: [exec] }) });
  assert.equal(roles(T + 3000).codex.active, true);
  processSensor.set({ seenExit: forProject({ codex: [{ ...exec, exitedAtMs: T + 3100 }] }) });
  assert.equal(roles(T + 3100).codex.active, false, "seen exit settles even inside the spawn grace");
  processSensor.set({ stale: true });
  assert.equal(roles(T + 3200).codex.active, true, "stale sample is never proof of absence");
  processSensor.set({});
  assert.equal(roles(T + 3600).codex.active, false, "missing process settles even without an observed exit");
});

test("a surviving Codex exec keeps only its own rollout running", (t) => {
  const w = world(undefined, t);
  const processSensor = samples();
  let canConfirm = true;
  processSensor.canConfirm = () => canConfirm;
  const model = "gpt-6.2-sol";
  const oldProc = processInfo("codex", "exec", model);
  const newProc = { ...oldProc, pid: 43, startedAtMs: T + 5000 };
  const oldTurn = T + 100;
  const newTurn = T + 5100;
  execRollout(w, EXEC).add(oldTurn, context(model), started(EXEC));
  execRollout(w, EXEC2, { createdAt: newProc.startedAtMs }).add(newTurn, context(model), started(EXEC2));
  const roles = (now) => w.poll(now, { processSensor }).projects.p0.roles;

  processSensor.set({ byProject: forProject({ codex: [oldProc, newProc] }) });
  const concurrent = roles(newTurn);
  assert.equal(concurrent.codex.startedAt, iso(oldTurn));
  assert.equal(concurrent.extras.find((lane) => lane.id === "codex-slot-2")?.startedAt, iso(newTurn));

  const byProject = forProject({ codex: [oldProc] });
  processSensor.set({ byProject });
  const one = roles(newTurn + 2000);
  assert.equal(one.codex.startedAt, iso(oldTurn), "the newer unclaimed rollout settles after spawn grace");
  assert.equal(Object.hasOwn(one, "extras"), false);

  canConfirm = false;
  processSensor.set({ byProject, seenExit: forProject({ codex: [{ ...newProc, exitedAtMs: newTurn + 100 }] }) });
  const exited = roles(newTurn + 100);
  assert.equal(exited.codex.startedAt, iso(oldTurn), "the matching exit settles before grace even with ambiguous absences");
  assert.equal(Object.hasOwn(exited, "extras"), false);
});

test("CLI absence leaves Desktop parents open and settles Neon dispatches only after grace or a matching exit", (t) => {
  const w = world(undefined, t);
  const processSensor = samples();
  const at = T + 10;
  const dispatch = (command, now) => w.poll(now, { processSensor, antigravity: neonLaunch(command, at), agents: () => REGISTRY }).projects.p0.roles;
  assert.equal(dispatch("codex exec go", at + 2999).neon.dispatch.live, true);
  assert.equal(dispatch("codex exec go", at + 3000).neon.dispatch.live, false);
  processSensor.set({ seenExit: forProject({ codex: [{ ...processInfo("codex", "exec", "gpt-6.2-astra"), exitedAtMs: at + 500 }] }) });
  assert.equal(dispatch("codex exec -m gpt-6.2-astra go", at + 500).neon.dispatch.live, false);
  assert.equal(dispatch("codex exec go", at + 500).neon.dispatch.live, true, "another model's exit does not settle Sol");
  assert.equal(dispatch("fable go", at + 3000).extras.find((lane) => lane.id === "fable").active, false);
  assert.equal(dispatch("claude -p go", at + 3000).neon.dispatch.live, false);
  const parent = parentRollout(w, EXEC);
  parent.add(at + 4000, started(EXEC));
  const desktop = dispatch("codex exec go", at + 5000);
  assert.equal(desktop.codex.active, true);
  assert.equal(desktop.neon.dispatch.live, true);
});

test("Codex Desktop parent turns count as sessions; a turn that spawned subagents is left to those children", () => {
  const w = world();
  const parent = execRollout(w, EXEC, { originator: "Codex Desktop", source: "vscode" });
  // Rewrite the meta line as a Desktop parent (thread_source user).
  writeFileSync(parent.file, line({ timestamp: iso(T), type: "session_meta", payload: { id: EXEC, cwd: ROOT, originator: "Codex Desktop", source: "vscode", thread_source: "user" } }));
  parent.add(T + 1000, context("gpt-6.2-sol"), started("parent-turn"));
  const codex = w.poll(T + 200_000).projects.p0.roles.codex;
  assert.equal(codex.active, true, "a long Desktop turn without children stays live");
  assert.equal(codex.model, "gpt-6.2-sol");
});

test("model names are allowlisted: free-text or oversized models are dropped, the session still counts", () => {
  const w = world();
  execRollout(w, EXEC).add(T + 1000, context("gpt 6 " + SECRET), started("turn"));
  const out = w.poll(T + 2000);
  assert.equal(out.projects.p0.roles.codex.active, true);
  assert.equal("model" in out.projects.p0.roles.codex, false);
  assert.doesNotMatch(JSON.stringify(out), new RegExp(SECRET));
});

test("Claude transcript: the newest allowlisted model becomes roles.claude.model; registry CLIs become dynamic lanes", () => {
  const w = world();
  const dir = join(w.claudeHome, "projects", ROOT.replace(/[^a-z0-9_-]/gi, "-"));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "10000000-0000-4000-8000-0000000000c1.jsonl");
  const assistant = (at, model, parts) => ({ type: "assistant", timestamp: iso(at), message: { model, content: parts } });
  writeFileSync(file, [
    assistant(T, "claude-sonnet-5-5", []),
    assistant(T + 1000, "claude-opus-5-5", [{ type: "tool_use", id: "tu-f", name: "Bash", input: { command: `cd G:/x && fable run "${SECRET}"` } }]),
    assistant(T + 1500, "<synthetic>", []),
  ].map(line).join(""));
  utimesSync(file, new Date(T + 1500), new Date(T + 1500));
  const agents = () => REGISTRY;
  let roles = w.poll(T + 2000, { agents }).projects.p0.roles;
  assert.equal(roles.claude.model, "claude-opus-5-5", "the synthetic marker is not a model");
  assert.deepEqual(roles.extras, [{ id: "fable", name: "Fable", short: "Fable", role: "Tác nhân ngoài", active: true, activity: "Đang chạy lệnh", startedAt: iso(T + 1000), lastActivity: iso(T + 1500) }]);
  appendFileSync(file, line({ type: "user", timestamp: iso(T + 3000), message: { content: [{ type: "tool_result", tool_use_id: "tu-f", content: SECRET }] } }));
  utimesSync(file, new Date(T + 3000), new Date(T + 3000));
  roles = w.poll(T + 4000, { agents }).projects.p0.roles;
  assert.equal(roles.extras[0].active, false, "its tool call returned: recent");
  assert.equal(w.poll(T + 3000 + 16 * 60_000, { agents }).projects.p0.roles.extras, undefined, "zero idle clutter");
  assert.equal(w.poll(T + 4000).projects.p0.roles.extras, undefined, "without a registry nothing is matched");
  assert.doesNotMatch(JSON.stringify(roles), new RegExp(SECRET + "|fable run"));
  // The pure parser: echo or a mention is not a launch.
  const parsed = parseTranscriptTail([assistant(T, "m1", [{ type: "tool_use", id: "e", name: "Bash", input: { command: "echo fable kryptonite" } }])].map(line).join(""), { fromStart: true, agents: REGISTRY });
  assert.deepEqual(parsed.externals, []);
});

test("office-agents.json: strict validation, a malformed or oversized file is [] and never throws", () => {
  const registry = new URL("../office-agents.json", import.meta.url);
  if (existsSync(registry)) {
    const shipped = parseOfficeAgents(readFileSync(registry, "utf8"));
    assert.deepEqual(shipped.map((agent) => agent.id), ["fable", "deepseek", "kryptonite"]);
    assert.deepEqual(shipped[1].commandMatch, ["deepseek", "opencode", "opencode-cli"]);
  }
  for (const bad of ["", "{", "null", "[]", '{"agents":{}}', '{"agents":"x"}']) assert.deepEqual(parseOfficeAgents(bad), [], bad);
  const parsed = parseOfficeAgents(JSON.stringify({ agents: [
    { id: "claude", name: "X", commandMatch: ["x1"] },
    { id: "model-x", name: "X", commandMatch: ["x2"] },
    { id: "Bad_Id", name: "X", commandMatch: ["x3"] },
    { id: "nocmd", name: "No command" },
    { id: "shell", name: "Shell", commandMatch: ["bash", "codex", "claude", "git"] },
    { id: "markup", name: "<img src=x>", commandMatch: ["x4"] },
    { id: "path", name: "C:\\Users\\bob", commandMatch: ["x5"] },
    { id: "ok", name: "Ok Agent", commandMatch: ["OkCli", "ok cli", "../x"], logDir: "..\\up" },
    { id: "ok", name: "Duplicate", commandMatch: ["dup"] },
    { id: "logs", name: "Logs", commandMatch: ["logs"], logDir: "D:\\agent\\logs" },
  ] }));
  assert.deepEqual(parsed, [
    { id: "ok", name: "Ok Agent", short: "Ok Agent", role: "Tác nhân ngoài", commandMatch: ["okcli"], logDir: "" },
    { id: "logs", name: "Logs", short: "Logs", role: "Tác nhân ngoài", commandMatch: ["logs"], logDir: "D:\\agent\\logs" },
  ]);
  const dir = mkdtempSync(join(tmpdir(), "izu-dyn-agents-"));
  const big = join(dir, "big.json");
  writeFileSync(big, JSON.stringify({ agents: [{ id: "big", name: "Big", commandMatch: ["big"] }], pad: "x".repeat(17 * 1024) }));
  assert.deepEqual(createOfficeAgents({ file: big })(T), [], "over 16 KiB");
  assert.deepEqual(createOfficeAgents({ file: join(dir, "missing.json") })(T), []);
  const small = join(dir, "small.json");
  const body = JSON.stringify({ agents: [{ id: "small", name: "Small", commandMatch: ["small"] }] });
  writeFileSync(small, body.padEnd(16 * 1024), "utf8");
  const load = createOfficeAgents({ file: small, ttlMs: 1000 });
  assert.equal(load(T)[0].id, "small");
  writeFileSync(small, "{broken");
  assert.equal(load(T + 500)[0].id, "small", "cached within the TTL");
  utimesSync(small, new Date(T + 5000), new Date(T + 5000));
  assert.deepEqual(load(T + 2000), [], "re-read on change; malformed is []");
});

test("Neon dispatch: codex exec -m <non-sol> targets its model lane; a registry CLI targets its id; sol stays Codex", () => {
  const cwd = "G:\\fixture\\proj";
  const target = (command) => analyzeCommand(command, cwd, REGISTRY).dispatches.map(({ target, label }) => [target, label ?? null]);
  assert.deepEqual(target(`codex exec -m gpt-6.2-astra "TASK: ${SECRET}"`), [["model-gpt-6-2-astra", "Giao việc Astra 6.2"]]);
  assert.deepEqual(target(`codex exec --model=gpt-6.2-astra -s read-only "${SECRET}"`), [["model-gpt-6-2-astra", "Giao việc Astra 6.2"]]);
  assert.deepEqual(target(`codex exec -m gpt-6.2-sol "${SECRET}"`), [["codex", null]]);
  assert.deepEqual(target(`codex exec -m "bad model ${SECRET}" "x"`), [["codex", null]], "an invalid model never becomes a lane");
  assert.deepEqual(target(`& "C:\\tools\\kryptonite.exe" run "${SECRET}"`), [["kryptonite", "Giao việc Kryptonite"]]);
  assert.deepEqual(target("kryptonite --help"), []);
  assert.deepEqual(analyzeCommand("kryptonite run", cwd).dispatches, [], "without the registry nothing matches");
});

test("escaped double quotes keep model options inside the prompt", () => {
  for (const escape of ["\\", "\x60"]) {
    const prompt = '"TASK: ' + escape + '"text -m gpt-6.2-astra text' + escape + '""';
    assert.equal(analyzeCommand("codex exec " + prompt).dispatches[0]?.target, "codex");
    assert.equal(analyzeCommand("codex exec -m gpt-6.2-orion " + prompt).dispatches[0]?.target, "model-gpt-6-2-orion");
  }
});

test("quoted heredoc markers preserve the following command, while real heredoc bodies stay hidden", () => {
  for (const [command, expected] of [
    ['echo "<<EOF"; fable run', ["fable"]],
    ["echo '<<EOF'; fable run", ["fable"]],
    ["cat <<'EOF'\nfable run\nEOF", []],
  ]) {
    const transcript = line({ type: "assistant", timestamp: iso(T), message: { content: [toolUse(command)] } });
    const parsed = parseTranscriptTail(transcript, { fromStart: true, agents: REGISTRY });
    assert.deepEqual(parsed.externals.map(({ agent }) => agent), expected);
    assert.deepEqual(analyzeCommand(command, null, REGISTRY).dispatches.map(({ target }) => target), expected);
  }
});

test("watcher: a Neon dispatch to a dynamic lane becomes roles.extras; the payload keeps only the fixed target and label", () => {
  const root = "C:\\fixture\\proj-neon";
  const text = line({ type: "PLANNER_RESPONSE", created_at: iso(T - 5000), content: SECRET,
    tool_calls: [{ name: "run_command", args: { Cwd: root, CommandLine: `codex exec -m gpt-6.2-astra "TASK: ${SECRET}"` } }] });
  const antigravity = ({ roots, now, activeMs, agents }) => readAntigravityActivity({ roots, now, activeMs, agents, root: "fixture-home", io: {
    readdir: () => [{ name: "c", isDirectory: () => true }], stat: () => ({ mtimeMs: T - 5000, size: text.length }), readTail: () => ({ text, fromStart: true }),
  } });
  const out = watchProjects({ roots: new Map([["p0", root]]), claudeHome: mkdtempSync(join(tmpdir(), "izu-dyn-neon-")), now: T, activity: new AgentActivity(),
    listWorktrees: () => [], antigravity, agents: () => REGISTRY });
  const roles = out.projects.p0.roles;
  assert.deepEqual(roles.neon.dispatch, { target: "model-gpt-6-2-astra", label: "Giao việc Astra 6.2", live: true, launchedAt: iso(T - 5000) });
  assert.deepEqual(roles.extras, [{ id: "model-gpt-6-2-astra", name: "Astra 6.2", short: "Astra", role: "Model động", active: true, model: "gpt-6.2-astra",
    activity: "Đang xử lý", startedAt: iso(T - 5000), lastActivity: iso(T - 5000) }]);
  assert.doesNotMatch(JSON.stringify(out), new RegExp(SECRET + "|codex exec|proj-neon"));
});

test("Codex option parsing stops at -- and secret-shaped values are absent across watcher roles", (t) => {
  const uuid = "aaaaaaa1-abcd-1234-abcd-100000000000";
  const secret = "sk-secret1234";
  const cwd = "C:\\fixture\\project";
  assert.deepEqual(analyzeCommand(`codex exec -- -m ${uuid} -C D:/elsewhere --help`, cwd).dispatches, [{ target: "codex", dir: cwd }]);
  for (const [command, forbidden] of [[`codex exec -- -m ${uuid}`, uuid], [`codex exec -m ${secret}`, secret]]) {
    const w = world(undefined, t);
    execRollout(w, EXEC).add(T + 1000, context(forbidden), started("turn"));
    writeClaude(w, T + 1000, [toolUse(command)], { type: "assistant", timestamp: iso(T + 1500), message: { model: forbidden, content: [] } });
    const roles = w.poll(T + 2000, { antigravity: neonLaunch(command, T) }).projects.p0.roles;
    assert.equal(roles.neon.dispatch.target, "codex");
    assert.equal(roles.extras, undefined);
    assert.equal("model" in roles.codex || "model" in roles.claude, false);
    assert.ok(!JSON.stringify(roles).includes(forbidden));
  }
});

test("a verified exec or Desktop completion settles the matching Neon dispatch, even at the launch timestamp", (t) => {
  for (const rollout of [execRollout, parentRollout]) {
    const w = world(undefined, t);
    const session = rollout(w, EXEC);
    const antigravity = neonLaunch("codex exec -m gpt-6.2-astra", T + 3000);
    session.add(T + 1000, context("gpt-6.2-astra"), started("before"), complete("before"));
    const poll = (now) => w.poll(now, { antigravity }).projects.p0.roles;
    assert.equal(poll(T + 3000).extras[0].active, true, "an earlier completion does not settle the new launch");
    session.add(T + 3000, started("current"), complete("current"));
    const finished = poll(T + 6000);
    assert.equal(finished.extras[0].active, false);
    assert.equal(finished.neon.dispatch.live, false);
    assert.equal(finished.codex.active, false);
  }
});

test("default and Sol completions settle Neon at launch unless a newer matching rollout is still running", (t) => {
  for (const [command, model] of [["codex exec", null], ["codex exec -m gpt-6.2-sol", "gpt-6.2-sol"]]) {
    const w = world(undefined, t);
    const session = execRollout(w, EXEC);
    const newer = execRollout(w, EXEC2);
    const antigravity = neonLaunch(command, T + 3000);
    const live = (now) => w.poll(now, { antigravity }).projects.p0.roles.neon.dispatch.live;
    session.add(T + 2000, ...(model ? [context(model)] : []), started("before"), complete("before"));
    execRollout(w, "0a1b2c3d-0000-4000-8000-0000000000e3").add(T + 3500, context("gpt-6.2-astra"), started("other"), complete("other"));
    assert.equal(live(T + 3600), true, "older and nonmatching completions leave the dispatch live");
    newer.add(T + 4000, context(model), started("newer"));
    session.add(T + 3000, started("current"), complete("current"));
    assert.equal(live(T + 5500), true, "a newer matching rollout is still open");
    newer.add(T + 5000, complete("newer"));
    assert.equal(live(T + 7500), false);
    assert.equal(w.poll(T + 7500, { antigravity: neonLaunch(command, T + 5000) }).projects.p0.roles.neon.dispatch.live, false,
      "a completion exactly at launch settles the dispatch");
  }
});

test("Claude routes explicit non-Sol Codex models to dynamic lanes and ignores options after --", (t) => {
  const w = world(undefined, t);
  writeClaude(w, T + 1000, [
    toolUse('codex exec --model=gpt-6.2-astra "fixture"', "astra"),
    toolUse("codex exec -m gpt-6.1-sol fixture", "other"),
    toolUse("echo 'a; fable --quiet' && echo \"b | codex exec -m sample-model\"", "echo"),
  ]);
  const agents = () => REGISTRY;
  const launched = w.poll(T + 2000, { agents }).projects.p0;
  assert.deepEqual(launched.delegations, []);
  assert.equal(launched.roles.codex.active, false);
  assert.deepEqual(launched.roles.extras.map(({ model, active }) => [model, active]), [["gpt-6.1-sol", true], ["gpt-6.2-astra", true]]);
  writeClaude(w, T + 3000, [
    toolUse("codex exec -- -m gpt-6.2-astra", "positional"),
    toolUse("codex exec -m gpt-6.2-sol fixture", "sol"),
    toolUse("codex exec -m sk-secret1234 fixture", "unidentified"),
  ]);
  const core = w.poll(T + 4000, { agents }).projects.p0;
  assert.deepEqual(core.delegations.map(({ target }) => target), ["sol", "sol"]);
  assert.equal(core.roles.extras, undefined);
});

test("logDir liveness requires a project launch without a newer completion", (t) => {
  const w = world(undefined, t);
  const log = join(w.claudeHome, "fable.log");
  writeFileSync(log, SECRET);
  utimesSync(log, new Date(T + 180_000), new Date(T + 180_000));
  const agents = () => [{ ...REGISTRY[0], logDir: w.claudeHome }];
  writeClaude(w, T, [toolUse("echo 'a; fable'")]);
  assert.equal(w.poll(T + 180_000, { agents }).projects.p0.roles.extras, undefined);
  writeClaude(w, T, [toolUse("fable run fixture")]);
  assert.equal(w.poll(T + 180_000, { agents }).projects.p0.roles.extras[0].active, true);
  writeClaude(w, T + 1000, [toolUse("fable run fixture")], { type: "user", timestamp: iso(T + 2000),
    message: { content: [{ type: "tool_result", tool_use_id: "tool-fixture", content: SECRET }] } });
  assert.equal(w.poll(T + 184_000, { agents }).projects.p0.roles.extras[0].active, false, "even a recent write cannot revive a completed project launch");
});

test("Codex rebase keeps a verified completion until another start, and shrinking clears a cached model", (t) => {
  const w = world(undefined, t);
  const session = execRollout(w, EXEC);
  const meta = readFileSync(session.file);
  session.add(T + 1000, context("gpt-6.2-astra"), started("turn"));
  session.add(T + 2000, complete("turn"));
  const roles = (now) => w.poll(now).projects.p0.roles;
  assert.equal(roles(T + 3000).extras[0].active, false);
  session.add(T + 5000, { type: "event_msg", payload: { type: "agent_reasoning", text: "x".repeat(1024 * 1024) } }, tool("shell_command"));
  assert.equal(roles(T + 7000).extras[0].active, false);
  session.add(T + 9000, started("again"));
  assert.equal(roles(T + 11000).extras[0].active, true);
  writeFileSync(session.file, meta);
  session.add(T + 13000, started("after-shrink"), context("sk-secret1234"));
  const reset = roles(T + 15000);
  assert.equal(reset.codex.active, true);
  assert.equal(reset.codex.model, undefined);
  assert.equal(reset.extras, undefined);
});

test("a Desktop parent is covered by a running child only and survives the newest-parent window while open", (t) => {
  const w = world(undefined, t);
  const parent = parentRollout(w, EXEC);
  parent.add(T, context("gpt-6.2-astra"), started("parent"));
  const child = execRollout(w, EXEC2, { originator: "Codex Desktop" });
  writeFileSync(child.file, line({ timestamp: iso(T + 1000), type: "session_meta", payload: { id: EXEC2, cwd: ROOT,
    originator: "Codex Desktop", thread_source: "subagent", source: { subagent: { thread_spawn: { parent_thread_id: EXEC, agent_path: "/root/fixture" } } } } }));
  child.add(T + 1000, started("child"));
  assert.equal(w.poll(T + 2000).projects.p0.roles.extras[0].active, false);
  child.add(T + 4000, complete("child"));
  assert.equal(w.poll(T + 6000).projects.p0.roles.extras[0].active, true, "the parent is still on its open turn");

  const old = world(undefined, t);
  parentRollout(old, EXEC).add(T, context("gpt-6.2-astra"), { type: "event_msg", payload: {
    type: "task_started", turn_id: EXEC, turn_attribution: { turn_trigger: "composer" },
  } });
  assert.equal(old.poll(T + 2000).projects.p0.roles.extras[0].active, true);
  for (let i = 1; i <= 7; i++) parentRollout(old, `0a1b2c3d-0000-4000-8000-00000000000${i}`).add(T + 4000 + i, complete("newer"));
  const retained = old.poll(T + 6000).projects.p0;
  assert.equal(retained.roles.extras[0].active, true);
  assert.equal(retained.lastPrompt.promptId, "codex-" + EXEC);
});

const INDEX = `# Shared Brain

| Workspace dưới \`G:\\AI-Workstation\\Projects\\\` | Snapshot | Thẻ dự án |
| --- | --- | --- |
| \`COTK\` | [COTK](handoffs/COTK.md) | [COTK](projects/COTK.md) |
| \`Hoc-List-wt\\food-tower-v2\` hoặc \`Hoc-List\` (gốc chỉ đọc) | [Hoc-List](handoffs/Hoc-List.md) | [Hoc-List](projects/Hoc-List.md) |
| \`LoRA\` | [LoRA](handoffs/LoRA.md) | [LoRA](projects/LoRA.md) |
| \`Ode To Heroes\` | [Ode-To-Heroes](handoffs/Ode-To-Heroes.md) | [Ode-To-Heroes](projects/Ode-To-Heroes.md) |
| \`..\` | [Escape](handoffs/Escape.md) | x |
| \`Evil<script>\` | [Evil](handoffs/Evil.md) | x |
| \`G:\\AI-Workstation\\LocalAI\\Davinci-edit\` (ngoài \`Projects\\\`) | [Davinci-Edit](handoffs/Davinci-Edit.md) | x |
| \`G:\\AI-Workstation\\Izu Office\` (ngoài \`Projects\\\`) | [Izu-Office](handoffs/Izu-Office.md) | x |
`;

test("BRAIN_INDEX.md discovery: core rows keep their keys, missing workspaces drop out, Ode To Heroes is found", () => {
  const parsed = parseBrainIndex(INDEX, "G:\\AI-Workstation\\Projects");
  assert.deepEqual(parsed.map(({ id, core }) => [id, Boolean(core)]), [
    ["cotk", true], ["hoc", true], ["lora", false], ["ode-to-heroes", false], ["davinci", true], ["izu", true]]);
  assert.deepEqual(parsed.find((item) => item.id === "ode-to-heroes"),
    { id: "ode-to-heroes", name: "Ode To Heroes", root: "G:\\AI-Workstation\\Projects\\Ode To Heroes", brain: "Ode-To-Heroes" });
  const brain = mkdtempSync(join(tmpdir(), "izu-dyn-brain-"));
  writeFileSync(join(brain, "BRAIN_INDEX.md"), INDEX);
  const present = new Set(["G:\\AI-Workstation\\Projects\\Ode To Heroes"]);
  const found = discoverBrainProjects({ root: brain, exists: (path) => present.has(path) });
  assert.deepEqual(found.map((item) => item.id), ["cotk", "hoc", "ode-to-heroes", "davinci", "izu"], "LoRA's folder is gone, so it is skipped");
  assert.deepEqual(discoverBrainProjects({ root: join(brain, "missing") }), [], "an unreadable index never throws");
  const many = "| a | b |\n" + Array.from({ length: 20 }, (_, i) => `| \`P${i}\` | [P${i}](handoffs/P${i}.md) |`).join("\n");
  writeFileSync(join(brain, "BRAIN_INDEX.md"), many);
  assert.equal(discoverBrainProjects({ root: brain, exists: () => true }).length, 12, "capped at 12");
  assert.equal(safeWorkspace("G:\\AI-Workstation\\Projects\\Ode To Heroes"), true);
  for (const bad of ["C:\\Users\\bob\\x", "c:\\users", "G:\\a\\..\\b", "\\\\server\\share", "G:/a", "G:\\a<b"]) assert.equal(safeWorkspace(bad), false, bad);
});

test("watchProjects: discovery extends only the default live roots, adds a catalog and Shared Brain names; runners stay hoc/auto", () => {
  const discover = () => [
    { id: "hoc", name: "Hoc-List", root: "G:\\AI-Workstation\\Projects\\Hoc-List", brain: "Hoc-List", core: true },
    { id: "ode-to-heroes", name: "Ode To Heroes", root: "G:\\AI-Workstation\\Projects\\Ode To Heroes", brain: "Ode-To-Heroes" },
    { id: "private", name: "Private", root: "C:\\Users\\bob\\Private", brain: "Private" },
    { id: "escape", name: "Escape", root: "G:\\fixture\\..\\Escape", brain: "Escape" },
    { id: "dupe", name: "Dupe", root: "G:\\AI-Workstation\\Projects\\COTK", brain: "Dupe" },
  ];
  const asked = [];
  const sharedBrain = (now, names) => { asked.push(names ? [...names.keys()] : null); return { available: true, projects: { "ode-to-heroes": { status: "Đang làm", updatedAt: null, summary: [], gates: null, nextSteps: null } } }; };
  const base = { claudeHome: mkdtempSync(join(tmpdir(), "izu-dyn-disc-")), now: T, activity: new AgentActivity(), listWorktrees: () => [], discover, sharedBrain };
  const live = watchProjects(base);
  assert.deepEqual(Object.keys(live.projects), [...watchRoots.keys(), "ode-to-heroes"]);
  assert.deepEqual(live.catalog, [
    { id: "ode-to-heroes", name: "Ode To Heroes", brain: "Ode-To-Heroes", root: "G:\\AI-Workstation\\Projects\\Ode To Heroes" },
  ], "unsafe roots are excluded before watching");
  assert.equal(live.projects["ode-to-heroes"].sharedBrain.status, "Đang làm");
  assert.equal(asked[0].at(-1), "ode-to-heroes");
  assert.doesNotMatch(JSON.stringify(live), /Users\\\\bob/);
  const injected = watchProjects({ ...base, roots: new Map([["p0", "proj-x"]]) });
  assert.deepEqual(Object.keys(injected.projects), ["p0"], "injected roots are never extended");
  assert.equal("catalog" in injected, false);
  assert.deepEqual([...projectRoots.keys()], ["hoc", "auto"], "discovered projects are watch-only");
});

test("discovery skips retired router rows and rejects traversal and profile paths before checking existence", (t) => {
  const root = mkdtempSync(join(tmpdir(), "izu-dyn-discovery-"));
  t.after(() => rmSync(root, { recursive: true }));
  const roots = ["C:/Users/fixture/Private", "C:/Users./fixture/Private", "~/Private", "/home/fixture/Private", "/Users/fixture/Private", "G:/fixture/../Escape"];
  const extra = roots.map((path, i) => `| \`${path}\` | [P${i}](handoffs/P${i}.md) | x |`).join("\n");
  writeFileSync(join(root, "BRAIN_INDEX.md"), INDEX + extra);
  writeFileSync(join(root, "ACTIVE_HANDOFF.md"),
    "| LoRA | [LoRA](handoffs/LoRA.md) | **ĐÃ HỦY** |\n| Ode To Heroes | [Ode-To-Heroes](handoffs/Ode-To-Heroes.md) | Retired |");
  const checked = [];
  const found = discoverBrainProjects({ root, exists: (path) => { checked.push(path); return true; } });
  assert.deepEqual(checked, []);
  assert.deepEqual(found.map(({ id }) => id), ["cotk", "hoc", "davinci", "izu"]);
});
