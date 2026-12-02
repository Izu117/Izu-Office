import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observeSessions, verifiedRoot, verifyGitRoot } from "../cli-bridge.mjs";
import { watchRoots } from "../session-watch.mjs";

test("the bridge allowlist contains the exact project roots and rejects unknown IDs", () => {
  const source = readFileSync(new URL("../cli-bridge.mjs", import.meta.url), "utf8");
  const match = source.match(/const projects = new Map\(\[([\s\S]*?)\]\);/);
  assert.ok(match, "project map must remain an explicit allowlist");
  const projects = new Map(JSON.parse("[" + match[1].replace(/,\s*$/, "") + "]"));
  assert.deepEqual([...projects], [
    ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
    ["auto", "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot"],
  ]);
  // Watch-only board projects, cancelled LoRA and the Izu Office checkout itself are not runner targets.
  for (const project of ["cotk", "davinci", "ocr", "izu", "unknown", "lora", "cotk-restoration", "trainer", "C:\\Windows", "__proto__", "toString", "", null, undefined]) {
    assert.equal(projects.get(project), undefined);
    assert.equal(verifiedRoot(project), undefined);
  }
});

test("watch-only projects are rejected by verifiedRoot even when their folder is a real Git top level", (t) => {
  if (process.platform !== "win32") { t.skip("verifyGitRoot is Windows-only"); return; }
  const watchOnly = ["cotk", "davinci", "ocr", "izu"];
  for (const project of watchOnly) assert.ok(watchRoots.has(project), project + " is watched");
  // A synthetic repository proves the Git check alone would pass; only the allowlist refuses.
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "izu-git-top-")));
  execFileSync("git.exe", ["-C", repo, "init", "--quiet", "--template="], { stdio: "ignore", windowsHide: true });
  assert.equal(verifyGitRoot(repo), repo, "the synthetic folder is its own Git top level");
  // The real roots on this machine: any that is a Git top level (e.g. the Izu Office checkout) is still refused.
  for (const project of watchOnly) {
    const isGitTop = verifyGitRoot(watchRoots.get(project)) !== undefined;
    assert.equal(verifiedRoot(project), undefined, `${project} (Git top level: ${isGitTop}) is not a runner target`);
  }
  assert.ok(verifyGitRoot(watchRoots.get("izu")), "the Izu Office checkout itself is a real Git top level");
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
