import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import * as watch from "../session-watch.mjs";

// Synthetic fixture shaped like the real records of the historical Claude -> OpenCode CLI background call
// (see runs/office-rooms/delegation-trace-receipt-2026-11-19.md): a Bash tool_use with run_in_background, a user
// tool_result whose toolUseResult carries backgroundTaskId, and later a user record with origin.kind "task-notification".
// No real transcript is used; the sentinels below must never reach a payload.
const { watchProjects, parseTranscriptTail } = watch;
const ROOTS = new Map([["lora", "lora-project"], ["hoc", "hoc-project"], ["auto", "auto-project"]]);
const SESSION = "20000000-0000-4000-8000-000000000002";
const COMMAND_SENTINEL = "COMMAND_SENTINEL_XYZ";
const SUMMARY_SENTINEL = "SUMMARY_SENTINEL_XYZ";
const PATH_SENTINEL = "C:\\\\fixture\\\\PATH_SENTINEL\\\\out.output";
const TASK = "bf0mxy123";
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.UTC(2026, 10, 13, 8, 28, 30);
const OPENCODE = `opencode-cli.exe run --model m --agent build --format json "${COMMAND_SENTINEL}"`;

const base = (at, extra) => ({ timestamp: iso(at), sessionId: SESSION, cwd: "C:\\fixture", version: "2.1.321", ...extra });
const launch = (id, at, { command = OPENCODE, background = true, name = "Bash" } = {}) =>
  base(at, { type: "assistant", message: { content: [{ type: "tool_use", id, name, input: { command, timeout: 600000, ...(background ? { run_in_background: true } : {}) } }] } });
const ack = (id, at, { taskId = TASK, isError = false } = {}) =>
  base(at, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: "" }] },
    toolUseResult: { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: true, ...(taskId ? { backgroundTaskId: taskId, backgroundCwdHint: "hint" } : {}) } });
const foregroundResult = (id, at) => base(at, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false }] }, toolUseResult: { stdout: "STDOUT_SENTINEL", stderr: "", interrupted: false } });
const note = (at, { taskId = TASK, toolUseId = "tu_bg", status = "completed" } = {}) =>
  base(at, { type: "user", origin: { kind: "task-notification", producer: "session-task", runId: "r1" },
    message: { role: "user", content: `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<output-file>${PATH_SENTINEL}</output-file>\n<status>${status}</status>\n<summary>${SUMMARY_SENTINEL}</summary>\n</task-notification>` } });
const filler = (at, n) => Array.from({ length: n }, (_, i) => base(at + i, { type: "assistant", message: { content: [{ type: "text", text: "x".repeat(180) }] } }));

function write(home, root, records, { name = "session.jsonl", mtime } = {}) {
  const dir = join(home, "projects", root.replace(/[^a-z0-9_-]/gi, "-"));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, records.map((record) => JSON.stringify(record) + "\n").join(""));
  const when = new Date(mtime ?? Date.parse(records.at(-1).timestamp));
  utimesSync(file, when, when);
}
const newLedger = (options) => watch.createDelegationLedger?.(options); // old watcher has no ledger: the tests then exercise old behaviour
const poll = (home, now, ledger, extra = {}) => watchProjects({ roots: ROOTS, claudeHome: home, now, ledger, ...extra });
const home = (tag) => mkdtempSync(join(tmpdir(), `izu-bg-${tag}-`));
const bgRecords = [launch("tu_bg", T0), ack("tu_bg", T0 + 3000)];

test("BG1: historical sequence — launch, ack, quiet parent, expiry, matching notification", () => {
  const h = home("seq"); const ledger = newLedger();
  write(h, "hoc-project", bgRecords);
  // Just after the acknowledgement the child is not known to be finished: still live, completion unconfirmed.
  let hoc = poll(h, T0 + 60000, ledger).projects.hoc;
  assert.equal(hoc.delegations[0].state, "running", "a background launch ack is not a result");
  assert.equal(hoc.delegations[0].outcome, "pending");
  assert.equal(hoc.delegations[0].background, true);
  assert.equal(hoc.delegations[0].acknowledgedAt, iso(T0 + 3000));
  assert.deepEqual(hoc.lastDelegation, { caller: "claude", cli: "OpenCode CLI", mode: "background", launchedAt: iso(T0), returnedAt: iso(T0 + 3000), notifiedAt: null, live: true, outcome: "pending", reportDelivery: "unverified" });
  // The 120 s boundary is inclusive: exactly 120 s after the last parent write it is still live.
  hoc = poll(h, T0 + 3000 + 120000, ledger).projects.hoc;
  assert.equal(hoc.delegations[0].state, "running");
  // One millisecond later a quiet parent proves neither success nor continued execution: not live, outcome unknown, still listed.
  hoc = poll(h, T0 + 3000 + 120001, ledger).projects.hoc;
  assert.equal(hoc.delegations[0].state, "ended");
  assert.equal(hoc.delegations[0].outcome, "unknown");
  assert.equal("ok" in hoc.delegations[0], false);
  assert.equal(hoc.lastDelegation.live, false);
  assert.equal(hoc.lastDelegation.outcome, "unknown");
  assert.equal(hoc.lastDelegation.mode, "background");
  // The matching terminal notification, 14.5 minutes later, still resolves it.
  write(h, "hoc-project", [...bgRecords, note(T0 + 875000)]);
  hoc = poll(h, T0 + 876000, ledger).projects.hoc;
  const done = hoc.delegations[0];
  assert.equal(done.state, "ended");
  assert.equal(done.outcome, "completed");
  assert.equal(done.ok, true);
  assert.equal(done.notifiedAt, iso(T0 + 875000));
  assert.equal("endedAt" in done, false, "a notice records when the parent was told, not when the child ended");
  assert.deepEqual(hoc.lastDelegation, { caller: "claude", cli: "OpenCode CLI", mode: "background", launchedAt: iso(T0), returnedAt: iso(T0 + 3000), notifiedAt: iso(T0 + 875000), live: false, outcome: "completed", reportDelivery: "unverified" });
});

test("BG2: a foreground tool result keeps its existing behaviour exactly", () => {
  const h = home("fg"); const ledger = newLedger();
  write(h, "hoc-project", [launch("tu_fg", T0, { command: "codex exec x", background: false }), foregroundResult("tu_fg", T0 + 5000)]);
  const hoc = poll(h, T0 + 6000, ledger).projects.hoc;
  assert.deepEqual(hoc.delegations, [{ id: "tu_fg", target: "sol", label: "đang xử lý", state: "ended", startedAt: iso(T0), ok: true, endedAt: iso(T0 + 5000) }]);
  assert.deepEqual(hoc.lastDelegation, { caller: "claude", cli: "Codex CLI", mode: "foreground", launchedAt: iso(T0), returnedAt: iso(T0 + 5000), notifiedAt: null, live: false, outcome: "completed", reportDelivery: "unverified" });
  // A foreground call without a result yet is still running, as before.
  write(h, "hoc-project", [launch("tu_fg", T0, { command: "agy x", background: false })]);
  const running = poll(h, T0 + 1000, ledger).projects.hoc;
  assert.equal(running.delegations[0].state, "running");
  assert.equal("outcome" in running.delegations[0], false);
  assert.equal(running.lastDelegation.cli, "Antigravity CLI");
  assert.equal(running.lastDelegation.live, true);
});

test("BG3: unrelated, mismatched, non-terminal and other-session notifications are ignored", () => {
  const h = home("ids"); const ledger = newLedger();
  write(h, "hoc-project", [...bgRecords, note(T0 + 10000, { taskId: "othertask" }), note(T0 + 20000, { toolUseId: "tu_other" }), note(T0 + 30000, { status: "running" })]);
  write(h, "hoc-project", [note(T0 + 40000)], { name: "other-session.jsonl" });   // same task id, different parent session
  const hoc = poll(h, T0 + 45000, ledger).projects.hoc;
  const bg = hoc.delegations.find((d) => d.id === "tu_bg");
  assert.equal(bg.state, "running");
  assert.equal(bg.outcome, "pending");
  assert.equal("notifiedAt" in bg, false);
  assert.equal(hoc.delegations.length, 1, "a stray notification never invents a delegation");
});

test("BG4: duplicate notifications are harmless; the first terminal notice wins", () => {
  const h = home("dup"); const ledger = newLedger();
  write(h, "hoc-project", [...bgRecords, note(T0 + 60000), note(T0 + 61000), note(T0 + 62000, { status: "failed" })]);
  const hoc = poll(h, T0 + 63000, ledger).projects.hoc;
  assert.equal(hoc.delegations.length, 1);
  assert.equal(hoc.delegations[0].outcome, "completed");
  assert.equal(hoc.delegations[0].notifiedAt, iso(T0 + 60000));
  const failed = home("failed");
  write(failed, "hoc-project", [...bgRecords, note(T0 + 60000, { status: "failed" })]);
  assert.equal(poll(failed, T0 + 61000, newLedger()).projects.hoc.delegations[0].ok, false);
  const killed = home("killed");
  write(killed, "hoc-project", [...bgRecords, note(T0 + 60000, { status: "killed" })]);
  assert.equal(poll(killed, T0 + 61000, newLedger()).projects.hoc.delegations[0].outcome, "killed");
});

test("BG5: a launch seen on an earlier poll resolves after it falls out of the transcript tail; a restarted watcher cannot correlate it", () => {
  const h = home("tail"); const ledger = newLedger();
  write(h, "hoc-project", bgRecords);
  assert.equal(poll(h, T0 + 60000, ledger).projects.hoc.delegations[0].state, "running");   // observed on this poll
  const later = [...bgRecords, ...filler(T0 + 100000, 120), note(T0 + 900000)];              // ~25 KiB between launch and notice
  write(h, "hoc-project", later);
  assert.ok(!parseTranscriptTail(later.slice(-8).map((r) => JSON.stringify(r)).join("\n")).delegations.some((d) => d.id === "tu_bg"));
  const resolved = poll(h, T0 + 901000, ledger, { readBytes: 4096 }).projects.hoc;
  assert.equal(resolved.delegations[0].id, "tu_bg");
  assert.equal(resolved.delegations[0].outcome, "completed");
  assert.equal(resolved.lastDelegation.outcome, "completed");
  // Restart: the in-memory record is gone and the launch is outside the tail, so nothing is fabricated.
  const restarted = poll(h, T0 + 901000, newLedger(), { readBytes: 4096 }).projects.hoc;
  assert.equal(restarted.delegations.length, 0);
  assert.equal("lastDelegation" in restarted, false);
  // Restart with the launch still inside the tail: the whole sequence is re-derived from the transcript alone.
  const rederived = poll(h, T0 + 901000, newLedger()).projects.hoc;
  assert.equal(rederived.delegations[0].outcome, "completed");
});

test("BG6: failed or uncorrelatable launches never count as live", () => {
  const failed = home("ackerr"); const ledger = newLedger();
  write(failed, "hoc-project", [launch("tu_bg", T0), ack("tu_bg", T0 + 2000, { isError: true, taskId: null })]);
  const hoc = poll(failed, T0 + 3000, ledger).projects.hoc;
  assert.equal(hoc.delegations[0].state, "ended");
  assert.equal(hoc.delegations[0].ok, false);
  const noId = home("noid");
  write(noId, "hoc-project", [launch("tu_bg", T0), ack("tu_bg", T0 + 2000, { taskId: null })]);
  const unknown = poll(noId, T0 + 3000, newLedger()).projects.hoc;
  assert.equal(unknown.delegations[0].state, "ended", "without a task id it can never be matched, so it is not live");
  assert.equal(unknown.delegations[0].outcome, "unknown");
});

test("BG7: the summary carries no command, prompt, output, path, task id or model; delegations never expose the task id", () => {
  const h = home("privacy");
  write(h, "hoc-project", [...bgRecords, note(T0 + 60000)]);
  const observed = poll(h, T0 + 61000, newLedger());
  const text = JSON.stringify(observed);
  for (const secret of [COMMAND_SENTINEL, SUMMARY_SENTINEL, "PATH_SENTINEL", TASK, "STDOUT_SENTINEL"]) assert.equal(text.includes(secret), false, secret);
  const summary = observed.projects.hoc.lastDelegation;
  assert.deepEqual(Object.keys(summary).sort(), ["caller", "cli", "launchedAt", "live", "mode", "notifiedAt", "outcome", "reportDelivery", "returnedAt"]);
  assert.equal(/model|flash|deepseek|opencode-go|path|command/i.test(JSON.stringify(summary)), false);
  assert.equal(summary.reportDelivery, "unverified");
  assert.equal("lastDelegation" in observed.projects.lora, false, "optional: absent when the project has no delegation");
});

test("BG8: existing consumers stay compatible and a pending background call counts only while live", () => {
  const h = home("compat"); const ledger = newLedger();
  write(h, "hoc-project", bgRecords);
  const live = officeSnapshot(poll(h, T0 + 60000, ledger), 0);
  assert.equal(live.desks.hoc.state, "running");
  assert.equal(live.desks.hoc.delegations, 1);
  const expired = officeSnapshot(poll(h, T0 + 3000 + 120001, ledger), 0);
  assert.notEqual(expired, null, "the added fields and states keep the payload valid");
  assert.equal(expired.desks.hoc.delegations, 0, "an expired background launch is no longer live");
  assert.equal(expired.desks.hoc.state === "running", false);
});

test("BG9: the ledger is bounded in count and age", () => {
  const h = home("bound"); const ledger = newLedger({ max: 2, ttlMs: 3600000 });
  const records = [];
  for (let i = 0; i < 3; i += 1) records.push(launch(`tu_${i}`, T0 + i * 1000), ack(`tu_${i}`, T0 + i * 1000 + 500, { taskId: `task${i}aaaa` }));
  write(h, "hoc-project", records);
  poll(h, T0 + 10000, ledger);
  assert.equal(ledger.size, 2, "oldest launch evicted beyond the cap");
  // The launches leave the tail (still re-derivable while they are inside it); only the memory keeps them now.
  write(h, "hoc-project", [...records, ...filler(T0 + 20000, 120)]);
  poll(h, T0 + 30000, ledger, { readBytes: 4096 });
  assert.equal(ledger.size, 2, "kept while inside the retention window");
  poll(h, T0 + 10000 + 3600000 + 1, ledger, { readBytes: 4096 });
  assert.equal(ledger.size, 0, "entries older than the retention window are dropped");
});
