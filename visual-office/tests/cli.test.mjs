import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observeSessions, verifiedRoot } from "../cli-bridge.mjs";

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

test("no assignment endpoint remains: the retired bridges are gone and the dev server registers only the runner", async () => {
  const config = readFileSync(new URL("../vite.config.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(config, /cliBridge|deepseekBridge|deepseek-bridge/);
  const bridge = readFileSync(new URL("../cli-bridge.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(bridge, /__izu\/cli|spawn|Open-ProjectCli|configureServer/);
  const { backgroundRunner } = await import("../background-runner.mjs");
  const paths = [];
  backgroundRunner(verifiedRoot, () => undefined).configureServer({ middlewares: { use: (path) => { paths.push(path); } } });
  assert.ok(paths.length > 0);
  for (const path of paths) assert.doesNotMatch(path, /^\/__izu\/(cli|ds)/);
  for (const gone of ["deepseek-bridge.mjs", "Open-ProjectCli.ps1", "src/task-queue.ts", "src/worker-pool.ts"]) {
    assert.equal(existsSync(new URL("../" + gone, import.meta.url)), false, gone + " must stay removed");
  }
});
