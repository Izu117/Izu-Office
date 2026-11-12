import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { desiredStates, feedRows, isWatchPayload } from "../src/presence.ts";

const rooms = [{ id: "lora", sol: "sol-lab" }, { id: "hoc", sol: "sol-web" }, { id: "auto", sol: "sol-game" }];
const workers = ["deepseek-01", "deepseek-02"];
const empty = () => ({ projects: { lora: { claude: { active: false }, delegations: [] },
  hoc: { claude: { active: false }, delegations: [] }, auto: { claude: { active: false }, delegations: [] } } });
const item = (over) => ({ id: "t1", target: "sol", label: "x", state: "running", startedAt: "2026-11-11T03:00:00Z", ...over });

test("with no activity every character goes to the lounge", () => {
  const desired = desiredStates(empty(), rooms, workers);
  assert.ok(Object.values(desired).every((state) => state === "idle"));
  assert.deepEqual(Object.keys(desired).sort(), ["claude", "deepseek-01", "deepseek-02", "gemini", "sol-game", "sol-lab", "sol-web"]);
});

test("Claude works while any project is active; Sol works only in the room that delegates to it", () => {
  const payload = empty();
  payload.projects.hoc.claude.active = true;
  payload.projects.hoc.delegations = [item()];
  const desired = desiredStates(payload, rooms, workers);
  assert.equal(desired.claude, "working");
  assert.equal(desired["sol-web"], "working");
  assert.equal(desired["sol-lab"], "idle");
  assert.equal(desired["sol-game"], "idle");
});

test("an ended delegation leaves its target idle; gemini and DeepSeek workers follow running counts", () => {
  const payload = empty();
  payload.projects.lora.delegations = [item({ state: "ended", ok: true, endedAt: "2026-11-11T03:01:00Z" }),
    item({ id: "g", target: "gemini" }), item({ id: "d1", target: "deepseek" })];
  payload.projects.auto.delegations = [item({ id: "d2", target: "deepseek" }), item({ id: "d3", target: "deepseek" })];
  const desired = desiredStates(payload, rooms, workers);
  assert.equal(desired["sol-lab"], "idle");
  assert.equal(desired.gemini, "working");
  assert.equal(desired["deepseek-01"], "working");
  assert.equal(desired["deepseek-02"], "working");
  payload.projects.auto.delegations = [];
  assert.equal(desiredStates(payload, rooms, workers)["deepseek-02"], "idle");
});

test("two simultaneous projects give two independent feed rows, newest first, with honest outcomes", () => {
  const payload = empty();
  payload.projects.lora.delegations = [item({ id: "a", startedAt: "2026-11-11T03:00:00Z" })];
  payload.projects.auto.delegations = [item({ id: "b", target: "deepseek", state: "ended", ok: false,
    startedAt: "2026-11-11T03:01:00Z", endedAt: "2026-11-11T03:02:00Z" }),
  item({ id: "c", target: "gemini", state: "ended", startedAt: "2026-11-11T02:00:00Z", endedAt: "2026-11-11T02:05:00Z" })];
  const rows = feedRows(payload);
  assert.deepEqual(rows.map((row) => [row.id, row.project, row.outcome]), [["b", "auto", "failed"], ["a", "lora", "running"], ["c", "auto", "ended"]]);
  assert.equal(feedRows(payload, 1).length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["at", "id", "label", "outcome", "project", "target"]);
});

test("payload guard rejects anything that is not the watch shape", () => {
  assert.equal(isWatchPayload(empty()), true);
  for (const bad of [null, {}, { projects: null }, { projects: { lora: {} } }, { projects: { lora: { claude: { active: 1 }, delegations: [] } } }, "x"]) {
    assert.equal(isWatchPayload(bad), false);
  }
});

test("main.ts polls the watch endpoint with GET only and keeps the demo as fallback", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /fetch\("\/__izu\/watch"/);
  assert.doesNotMatch(main, /method:\s*"(POST|PUT|DELETE)"/);
  assert.match(main, /isWatchPayload/);
});

test("the Izu Office root (hub room) makes Claude work but never wakes a project Sol or Gemini", () => {
  const payload = empty();
  payload.projects.izu = { claude: { active: true }, delegations: [item(), item({ id: "g", target: "gemini" }), item({ id: "d", target: "deepseek" })] };
  assert.equal(isWatchPayload(payload), true);
  const desired = desiredStates(payload, rooms, workers);
  assert.equal(desired.claude, "working");
  assert.deepEqual(["sol-lab", "sol-web", "sol-game", "gemini"].map((id) => desired[id]), ["idle", "idle", "idle", "idle"]);
  assert.equal(desired["deepseek-01"], "working");
  assert.equal(feedRows(payload)[0].project, "izu");
});

test("per-project Claude is present only for the project with an active session", async () => {
  const { claudePresence } = await import("../src/presence.ts");
  const payload = empty();
  payload.projects.hoc.claude.active = true;
  payload.projects.izu = { claude: { active: true }, delegations: [] };
  assert.deepEqual(claudePresence(payload, rooms), { "claude-lora": false, "claude-hoc": true, "claude-auto": false });
});
