import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cliBridge, observeSessions, verifiedRoot } from "../cli-bridge.mjs";
import { bindSession, confirmHandoff, currentStatus, enqueue, readQueue, updateTask } from "../src/task-queue.ts";

test("the bridge allowlist contains the exact project roots and rejects unknown IDs", () => {
  const source = readFileSync(new URL("../cli-bridge.mjs", import.meta.url), "utf8");
  const match = source.match(/const projects = new Map\(\[([\s\S]*?)\]\);/);
  assert.ok(match, "project map must remain an explicit allowlist");
  const projects = new Map(JSON.parse("[" + match[1].replace(/,\s*$/, "") + "]"));
  assert.deepEqual([...projects], [
    ["lora", "G:\\AI-Workstation\\Projects\\LoRA"],
    ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
    ["auto", "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot"],
  ]);
  for (const project of ["unknown", "cotk", "cotk-restoration", "trainer", "C:\\Windows", "__proto__", "toString", "", null, undefined]) {
    assert.equal(projects.get(project), undefined);
    assert.equal(verifiedRoot(project), undefined);
  }
});

test("a handoff preserves older tasks and records no inferred result", async () => {
  const items = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() { return items.size; },
      key: (index) => [...items.keys()][index],
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, value),
    },
  });
  const task = enqueue("hoc", "sol-web", "Text only: `$(do-not-run)`");
  assert.equal(readQueue()[0].handedOffAt, undefined);
  const saved = await confirmHandoff(task.id);
  assert.ok(saved.handedOffAt);
  assert.equal((await confirmHandoff(task.id)).handedOffAt, saved.handedOffAt);
  assert.equal(currentStatus(saved), "queued");
  assert.deepEqual(saved.updates, []);
  const updated = await updateTask(task.id, "done", "Manual test evidence");
  assert.equal(updated.handedOffAt, saved.handedOffAt);
  assert.equal(readQueue()[0].body, task.body);
  await bindSession(task.id, "10000000-0000-4000-8000-000000000001", new Date().toISOString());
  assert.equal(readQueue()[0].sessionId, "10000000-0000-4000-8000-000000000001");
  assert.equal(readQueue()[0].updates.length, 1);
});

test("session observations match the exact checkout, CLI and liveness evidence", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-sessions-"));
  const root = join(home, "project");
  const other = join(home, "other-worktree");
  const claude = "10000000-0000-4000-8000-000000000001";
  const codex = "10000000-0000-4000-8000-000000000002";
  const desktop = "10000000-0000-4000-8000-000000000003";
  const options = { claudeHome: home, codexHome: home, processMatches: () => false };
  const sessions = join(home, "sessions");
  mkdirSync(sessions);
  writeFileSync(join(sessions, "123.json"), JSON.stringify({ sessionId: claude, cwd: root, pid: 123 }));
  const date = new Date();
  const day = join(sessions, String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"));
  mkdirSync(day, { recursive: true });
  for (const [id, source] of [[codex, "cli"], [desktop, "vscode"]]) {
    writeFileSync(join(day, id + ".jsonl"),
      JSON.stringify({ type: "session_meta", payload: { id, cwd: root, source } }) + "\n{}\n");
  }
  assert.equal(observeSessions(root, "claude", claude, options).state, "LAST SEEN");
  assert.equal(observeSessions(root, "claude", claude, { ...options, processMatches: () => true }).state, "ACTIVE VERIFIED");
  assert.equal(observeSessions(other, "claude", claude, options).state, "UNKNOWN");
  assert.equal(observeSessions(root, "codex", codex, options).state, "LAST SEEN");
  assert.equal(observeSessions(root, "codex", claude, options).state, "UNKNOWN");
  assert.equal(observeSessions(root, "codex", desktop, options).state, "UNKNOWN");
  assert.deepEqual(observeSessions(root, "codex", undefined, options).map(({ id }) => id), [codex]);
});

test("the bridge denies cross-origin, unknown clients, arbitrary paths and retired project launches", async () => {
  let handler;
  cliBridge().configureServer({ middlewares: { use: (_, callback) => { handler = callback; } } });
  const origin = "http://127.0.0.1:4173";
  const headers = { host: "127.0.0.1:4173", origin, "x-izu-cli": "1" };
  async function call(url, overrides = {}) {
    let code, body;
    await handler({ url, method: "POST", headers, socket: { remoteAddress: "127.0.0.1" }, ...overrides }, {
      writeHead: (status) => { code = status; },
      end: (data) => { body = JSON.parse(data); },
    });
    return { code, body };
  }
  assert.equal((await call("/open?project=hoc&client=codex", { headers: { ...headers, origin: "http://other" } })).code, 403);
  assert.equal((await call("/open?project=hoc&client=codex", { method: "GET" })).code, 403);
  assert.equal((await call("/open?project=hoc&client=codex", { socket: { remoteAddress: "192.0.2.1" } })).code, 403);
  assert.equal((await call("/open?project=hoc&client=powershell")).code, 400);
  assert.equal((await call("/open?project=C%3A%5CWindows&client=codex")).code, 409);
  for (const project of ["cotk", "cotk-restoration", "trainer"]) {
    assert.equal((await call("/open?project=" + project + "&client=claude")).code, 409);
    assert.deepEqual(await call("/status?project=" + project + "&client=claude"), { code: 200, body: { state: "UNKNOWN" } });
  }
});
